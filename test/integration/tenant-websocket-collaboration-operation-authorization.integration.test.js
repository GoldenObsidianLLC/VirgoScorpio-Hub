'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const WebSocket = require('ws');
const { randomUUID } = require('node:crypto');
const { createPostgresPool, createPostgresStore } = require('../../packages/db/src/postgres-store');
const { createIdentityService, hashPassword } = require('../../packages/auth/src/service');
const { createApiServer } = require('../../apps/api/src/server');
const { createRealtimeHub } = require('../../packages/realtime/src/event-hub');

const enabled = Boolean(
  process.env.DATABASE_URL &&
  process.env.VIRGOSCORPIO_HUB_RUN_POSTGRES_INTEGRATION === 'true'
);

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function withTimeout(promise, label, timeoutMs = 5_000) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('Timed out waiting for ' + label + '.')), timeoutMs);
    })
  ]).finally(() => clearTimeout(timer));
}

function connectWebSocket(url, origin, token) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url, {
      headers: {
        authorization: 'Bearer ' + token,
        origin
      }
    });
    socket.messages = [];
    socket.waiters = [];
    socket.on('message', data => {
      const waiter = socket.waiters.shift();
      if (waiter) waiter(data);
      else socket.messages.push(data);
    });
    let settled = false;
    socket.once('open', () => {
      settled = true;
      resolve(socket);
    });
    socket.once('unexpected-response', (_request, response) => {
      const error = new Error('WebSocket upgrade rejected with ' + response.statusCode);
      error.statusCode = response.statusCode;
      response.resume();
      if (!settled) {
        settled = true;
        reject(error);
      }
    });
    socket.once('error', error => {
      if (!settled) {
        settled = true;
        reject(error);
      }
    });
  });
}

function nextMessage(socket, timeoutMs = 5_000) {
  if (socket.messages.length) {
    return Promise.resolve(JSON.parse(socket.messages.shift().toString()));
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      const index = socket.waiters.indexOf(onMessage);
      if (index >= 0) socket.waiters.splice(index, 1);
      reject(new Error('Timed out waiting for WebSocket message.'));
    }, timeoutMs);
    function onMessage(data) {
      clearTimeout(timer);
      try {
        resolve(JSON.parse(data.toString()));
      } catch (error) {
        reject(error);
      }
    }
    socket.waiters.push(onMessage);
  });
}

test('F1.102 characterization: WebSocket append can commit after content:edit revocation wins', {
  skip: !enabled
}, async t => {
  const pool = createPostgresPool({
    DATABASE_URL: process.env.DATABASE_URL,
    DATABASE_POOL_MAX: '10'
  });
  const nativeStore = createPostgresStore({ pool });
  const siteIds = [];
  const userIds = [];
  const roleIds = [];
  let server = null;
  let socket = null;
  let siteId = null;
  let pageId = null;
  let gateArmed = false;
  const documentReauthorizationEntered = deferred();
  const releaseDocumentReauthorization = deferred();
  const appendStarted = deferred();
  const appendCompleted = deferred();
  const publications = [];
  const appendCalls = [];

  const env = {
    ...process.env,
    NODE_ENV: 'test',
    DATABASE_URL: process.env.DATABASE_URL,
    VIRGOSCORPIO_HUB_REALTIME_ENABLED: 'true',
    VIRGOSCORPIO_HUB_PRESENCE_STORE: 'memory',
    RATE_LIMIT_MAX_REQUESTS: '1000',
    REQUIRE_VERIFIED_EMAIL: 'false'
  };
  delete env.VIRGOSCORPIO_HUB_API_TOKEN;

  let identity = null;
  const baseHub = createRealtimeHub({
    authorizeSubscribe: async ({ principal, sessionId, siteId: scopeSiteId, topic }) => {
      if (!identity || !sessionId || principal?.isDeveloper) return false;
      if (!(await identity.isSessionActive({ userId: principal.id, sessionId }))) return false;
      if (topic === 'presence') {
        return identity.authorizeSite(principal.id, scopeSiteId, 'content:read');
      }
      const match = /^document:([0-9a-f-]{36})$/i.exec(topic);
      if (!match) return false;
      const document = await nativeStore.getById({ siteId: scopeSiteId, id: match[1] }).catch(() => null);
      if (!document || document.content_type !== 'page' || document.status !== 'draft') return false;
      if (await identity.authorizeSite(principal.id, scopeSiteId, 'content:edit')) return true;
      return document.created_by === principal.id &&
        Boolean(await identity.authorizeSite(principal.id, scopeSiteId, 'content:edit:own'));
    }
  });

  // Delay document-topic reauthorization only after the underlying hub has
  // returned true. Invalidation closes the live subscriptions during this
  // pause, but the pre-fix gateway trusts the stale result and keeps writing.
  const realtimeHub = {
    subscribe: input => baseHub.subscribe(input),
    publish: input => baseHub.publish(input),
    async reauthorize(subscription) {
      const allowed = await baseHub.reauthorize(subscription);
      if (allowed && gateArmed && subscription?.topic === 'document:' + pageId) {
        gateArmed = false;
        documentReauthorizationEntered.resolve(subscription);
        await releaseDocumentReauthorization.promise;
      }
      return allowed;
    },
    invalidateAuthorization: scope => baseHub.invalidateAuthorization(scope),
    close: () => baseHub.close(),
    get subscriberCount() { return baseHub.subscriberCount; }
  };

  identity = createIdentityService({
    pool,
    env,
    onAuthorizationChange: async change => {
      await realtimeHub.invalidateAuthorization(change);
    }
  });

  const contentStore = {
    ...nativeStore,
    supportsTransactionQueryables: nativeStore.supportsTransactionQueryables,
    getById: options => nativeStore.getById(options),
    getCollaborationSync: options => nativeStore.getCollaborationSync(options),
    async applyCollaborationOperation(options) {
      appendCalls.push(options);
      appendStarted.resolve(options);
      try {
        const result = await nativeStore.applyCollaborationOperation(options);
        appendCompleted.resolve(result);
        return result;
      } catch (error) {
        appendCompleted.reject(error);
        throw error;
      }
    }
  };

  t.after(async () => {
    gateArmed = false;
    releaseDocumentReauthorization.resolve();
    if (socket && socket.readyState !== WebSocket.CLOSED) {
      try { socket.close(); } catch {}
    }
    if (server) {
      if (server.listening) await new Promise(resolve => server.close(resolve));
      await server.virgoScorpioHub.close().catch(() => {});
    }
    if (siteIds.length) {
      await pool.query('DELETE FROM sites WHERE id=ANY($1::uuid[])', [siteIds]).catch(() => {});
    }
    if (userIds.length) {
      await pool.query('DELETE FROM auth_sessions WHERE user_id=ANY($1::uuid[])', [userIds]).catch(() => {});
      await pool.query('DELETE FROM users WHERE id=ANY($1::uuid[])', [userIds]).catch(() => {});
    }
    if (roleIds.length) {
      await pool.query('DELETE FROM roles WHERE id=ANY($1::uuid[])', [roleIds]).catch(() => {});
    }
    await pool.end();
  });

  const siteResult = await pool.query(
    'INSERT INTO sites(slug,name) VALUES($1,$2) RETURNING id',
    ['tenant-ws-revoke-' + randomUUID().slice(0, 10), 'Tenant WebSocket Revocation Site']
  );
  siteId = siteResult.rows[0].id;
  siteIds.push(siteId);

  const roleResult = await pool.query(
    'INSERT INTO roles(slug,label,capabilities) VALUES($1,$2,$3::jsonb) RETURNING id',
    [
      'tenant-ws-revoke-' + randomUUID().slice(0, 10),
      'Tenant WebSocket Collaboration Editor',
      JSON.stringify(['content:read', 'content:edit'])
    ]
  );
  const roleId = roleResult.rows[0].id;
  roleIds.push(roleId);

  const password = 'Tenant-WebSocket-Revocation-Password-2026';
  const userResult = await pool.query(
    "INSERT INTO users(email,display_name,password_hash,status) VALUES($1,$2,$3,'active') RETURNING id,email",
    [
      'tenant-ws-revoke-' + randomUUID() + '@example.test',
      'Tenant WebSocket Collaboration Editor',
      await hashPassword(password)
    ]
  );
  const userId = userResult.rows[0].id;
  userIds.push(userId);

  await pool.query(
    'INSERT INTO site_memberships(site_id,user_id,role_id) VALUES($1,$2,$3)',
    [siteId, userId, roleId]
  );

  const draft = await nativeStore.saveDraft({
    siteId,
    title: 'F1.102 WebSocket revocation fixture',
    slug: 'tenant-ws-revoke-' + randomUUID().slice(0, 12),
    locale: 'en',
    contentType: 'page',
    authorId: userId,
    document: {
      schemaVersion: 1,
      documentId: 'f1-102-websocket-operation-write',
      type: 'page',
      title: 'F1.102 WebSocket revocation fixture',
      children: []
    },
    note: 'F1.102 pre-fix WebSocket collaboration authorization characterization'
  });
  pageId = draft.id;

  const login = await identity.login({
    email: userResult.rows[0].email,
    password,
    ip: '127.0.0.1',
    userAgent: 'f1-102-websocket-revocation'
  });
  assert.equal(login.mfaRequired, false);

  const publisher = async input => {
    const persisted = await pool.query(
      'SELECT sequence FROM content_collaboration_documents WHERE content_id=$1',
      [input.contentId]
    );
    publications.push({
      ...input,
      committedSequence: Number(persisted.rows[0]?.sequence || 0)
    });
    return { degraded: false };
  };

  server = createApiServer({
    env,
    pool,
    contentStore,
    identityService: identity,
    realtimeHub,
    publishDocumentOperation: publisher,
    logger: { error() {} }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });

  const origin = 'http://127.0.0.1:' + server.address().port;
  const wsUrl = 'ws://127.0.0.1:' + server.address().port +
    '/api/v1/sites/' + siteId + '/realtime/ws';
  socket = await connectWebSocket(wsUrl, origin, login.token);
  assert.equal((await nextMessage(socket)).type, 'connection.ready');

  socket.send(JSON.stringify({
    type: 'document.join',
    contentId: pageId,
    afterSequence: 0
  }));
  const joined = await nextMessage(socket);
  assert.equal(joined.type, 'document.joined');

  const operation = {
    schemaVersion: 1,
    opId: randomUUID(),
    clientId: 'f1-102-websocket-client',
    baseSequence: joined.sequence,
    type: 'document.set_title',
    payload: { title: 'Committed after capability revocation' }
  };

  gateArmed = true;
  socket.send(JSON.stringify({
    type: 'document.operation',
    contentId: pageId,
    operation
  }));

  await withTimeout(documentReauthorizationEntered.promise, 'document subscription reauthorization');

  const beforeRevocation = await pool.query(
    'SELECT capabilities FROM roles WHERE id=$1',
    [roleId]
  );
  assert.ok(beforeRevocation.rows[0].capabilities.includes('content:edit'));

  // The document grant and hub reauthorization have already returned true.
  // Commit a role-capability revocation, then deliver the same invalidation
  // event used by production authorization-change callbacks.
  await pool.query(
    'UPDATE roles SET capabilities=capabilities-$2 WHERE id=$1',
    [roleId, 'content:edit']
  );
  assert.equal(await identity.authorizeSite(userId, siteId, 'content:edit'), false);
  const invalidation = await realtimeHub.invalidateAuthorization({
    siteId,
    principalId: userId
  });
  assert.ok(invalidation.revoked >= 1, 'revocation invalidates the principal realtime subscriptions');

  releaseDocumentReauthorization.resolve();
  await withTimeout(appendStarted.promise, 'the pre-fix WebSocket append');
  const result = await withTimeout(appendCompleted.promise, 'the durable collaboration append');

  assert.equal(appendCalls.length, 1, 'the pre-fix WebSocket gateway reaches the store after revocation');
  assert.equal(result.operation.opId, operation.opId);

  const sync = await nativeStore.getCollaborationSync({
    siteId,
    contentId: pageId,
    afterSequence: 0
  });
  const persisted = sync.operations.find(item =>
    (item.appliedOperation || item.operation)?.opId === operation.opId
  );
  assert.ok(persisted, 'the operation remains durably persisted after content:edit revocation');
  assert.equal(publications.length, 1, 'the stale write reaches the post-commit publisher');
  assert.equal(publications[0].committedSequence, result.sequence);
});
