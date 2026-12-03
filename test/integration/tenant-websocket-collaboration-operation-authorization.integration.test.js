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

function nextMessage(socket, timeoutMs = 5_000, label = 'WebSocket message') {
  if (socket.messages.length) {
    return Promise.resolve(JSON.parse(socket.messages.shift().toString()));
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      const index = socket.waiters.indexOf(onMessage);
      if (index >= 0) socket.waiters.splice(index, 1);
      reject(new Error('Timed out waiting for ' + label + '.'));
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

test('F1.102 regression: WebSocket collaboration writes revalidate edit authorization transactionally', {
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
  let ownSocket = null;
  let siteId = null;
  let pageId = null;
  let gateArmed = false;
  const documentReauthorizationEntered = deferred();
  const releaseDocumentReauthorization = deferred();
  const appendStarted = deferred();
  const appendCompleted = deferred();
  const publications = [];
  const appendCalls = [];
  const contentQueryables = [];
  const sessionQueryables = [];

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

  const baseIdentity = createIdentityService({
    pool,
    env,
    onAuthorizationChange: async change => {
      await realtimeHub.invalidateAuthorization(change);
    }
  });
  identity = Object.freeze({
    ...baseIdentity,
    async isSessionActive(input, queryable) {
      if (queryable) sessionQueryables.push(queryable);
      return baseIdentity.isSessionActive(input, queryable);
    }
  });

  const contentStore = {
    ...nativeStore,
    supportsTransactionQueryables: nativeStore.supportsTransactionQueryables,
    getById: options => {
      if (options.queryable) contentQueryables.push(options.queryable);
      return nativeStore.getById(options);
    },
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
    if (ownSocket && ownSocket.readyState !== WebSocket.CLOSED) {
      try { ownSocket.close(); } catch {}
    }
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

  const ownRoleResult = await pool.query(
    'INSERT INTO roles(slug,label,capabilities) VALUES($1,$2,$3::jsonb) RETURNING id',
    [
      'tenant-ws-own-' + randomUUID().slice(0, 10),
      'Tenant WebSocket Own-Content Editor',
      JSON.stringify(['content:read', 'content:edit:own'])
    ]
  );
  const ownRoleId = ownRoleResult.rows[0].id;
  roleIds.push(ownRoleId);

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

  const ownUserResult = await pool.query(
    "INSERT INTO users(email,display_name,password_hash,status) VALUES($1,$2,$3,'active') RETURNING id,email",
    [
      'tenant-ws-own-' + randomUUID() + '@example.test',
      'Tenant WebSocket Own-Content Editor',
      await hashPassword(password)
    ]
  );
  const ownUserId = ownUserResult.rows[0].id;
  userIds.push(ownUserId);
  await pool.query(
    'INSERT INTO site_memberships(site_id,user_id,role_id) VALUES($1,$2,$3)',
    [siteId, ownUserId, ownRoleId]
  );
  const ownDraft = await nativeStore.saveDraft({
    siteId,
    title: 'F1.102 WebSocket own-content fixture',
    slug: 'tenant-ws-own-' + randomUUID().slice(0, 12),
    locale: 'en',
    contentType: 'page',
    authorId: ownUserId,
    document: {
      schemaVersion: 1,
      documentId: 'f1-102-websocket-own-content-write',
      type: 'page',
      title: 'F1.102 WebSocket own-content fixture',
      children: []
    },
    note: 'F1.102 owner-only WebSocket write fixture'
  });
  const ownLogin = await identity.login({
    email: ownUserResult.rows[0].email,
    password,
    ip: '127.0.0.1',
    userAgent: 'f1-102-websocket-own-content'
  });
  assert.equal(ownLogin.mfaRequired, false);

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
  assert.equal((await nextMessage(socket, 5_000, 'site-wide connection.ready')).type, 'connection.ready');

  socket.send(JSON.stringify({
    type: 'document.join',
    contentId: pageId,
    afterSequence: 0
  }));
  const joined = await nextMessage(socket, 5_000, 'site-wide document.joined');
  assert.equal(joined.type, 'document.joined');

  const positiveOperation = {
    schemaVersion: 1,
    opId: randomUUID(),
    clientId: 'f1-102-websocket-client',
    baseSequence: joined.sequence,
    type: 'document.set_title',
    payload: { title: 'Authorized WebSocket collaboration write' }
  };
  socket.send(JSON.stringify({
    type: 'document.operation',
    contentId: pageId,
    operation: positiveOperation
  }));
  const positiveAck = await withTimeout(nextMessage(socket, 5_000, 'site-wide operation acknowledgement'), 'authorized WebSocket write acknowledgement');
  assert.equal(positiveAck.type, 'document.operation.ack');
  assert.equal(positiveAck.operationId, positiveOperation.opId);
  assert.equal(positiveAck.sequence, 1);
  assert.equal(appendCalls.length, 1, 'the authorized positive control reaches the native append exactly once');
  const transactionQueryable = appendCalls[0].queryable;
  assert.ok(transactionQueryable, 'the native WebSocket append receives its caller-owned transaction queryable');
  assert.notStrictEqual(transactionQueryable, pool, 'the callback owns the transaction rather than opening a nested pool transaction');
  assert.ok(contentQueryables.includes(transactionQueryable), 'the page lock and append share the same PostgreSQL queryable');
  assert.ok(sessionQueryables.includes(transactionQueryable), 'active-session validation shares the append transaction queryable');
  assert.equal(publications.length, 1);
  assert.equal(publications[0].committedSequence, 1, "the positive publisher runs after the durable append commits");

  ownSocket = await connectWebSocket(wsUrl, origin, ownLogin.token);
  assert.equal((await nextMessage(ownSocket, 5_000, 'owner-only connection.ready')).type, 'connection.ready');
  ownSocket.send(JSON.stringify({
    type: 'document.join',
    contentId: ownDraft.id,
    afterSequence: 0
  }));
  const ownJoined = await nextMessage(ownSocket, 5_000, 'owner-only document.joined');
  assert.equal(ownJoined.type, 'document.joined', 'content:edit:own can join its own draft');
  const ownOperation = {
    schemaVersion: 1,
    opId: randomUUID(),
    clientId: 'f1-102-websocket-own-client',
    baseSequence: ownJoined.sequence,
    type: 'document.set_title',
    payload: { title: 'Authorized owner-only WebSocket collaboration write' }
  };
  ownSocket.send(JSON.stringify({ type: 'document.operation', contentId: ownDraft.id, operation: ownOperation }));
  const ownAck = await withTimeout(nextMessage(ownSocket, 5_000, 'owner-only operation acknowledgement'), 'owner-only WebSocket write acknowledgement');
  assert.equal(ownAck.type, 'document.operation.ack');
  assert.equal(ownAck.sequence, 1);
  assert.equal(appendCalls.length, 2);
  const ownTransactionQueryable = appendCalls[1].queryable;
  assert.ok(ownTransactionQueryable);
  assert.ok(contentQueryables.includes(ownTransactionQueryable), 'owner-only page lock and append share one queryable');
  assert.ok(sessionQueryables.includes(ownTransactionQueryable), 'owner-only active-session validation shares the append transaction queryable');
  assert.equal(publications.length, 2);
  assert.equal(publications[1].contentId, ownDraft.id);
  assert.equal(publications[1].committedSequence, 1);

  // A creator-only editor cannot join another member draft.
  ownSocket.send(JSON.stringify({
    type: 'document.join',
    contentId: pageId,
    afterSequence: 1
  }));
  const foreignJoin = await nextMessage(ownSocket, 5_000, 'foreign-owner document.error');
  assert.equal(foreignJoin.type, 'document.error');
  assert.equal(foreignJoin.code, 'ERR_VIRGOSCORPIO_HUB_REALTIME_FORBIDDEN');

  // Reusing an accepted opId returns the existing acknowledgement without
  // publishing another event or applying another durable document update.
  ownSocket.send(JSON.stringify({ type: 'document.operation', contentId: ownDraft.id, operation: ownOperation }));
  const duplicateAck = await withTimeout(nextMessage(ownSocket, 5_000, 'duplicate owner-only operation acknowledgement'), 'duplicate owner-only operation acknowledgement');
  assert.equal(duplicateAck.type, 'document.operation.ack');
  assert.equal(duplicateAck.duplicate, true);
  assert.equal(duplicateAck.sequence, 1);
  assert.equal(appendCalls.length, 3);
  assert.equal(publications.length, 2, "duplicate operation does not publish a second event");


  const beforePage = await pool.query(
    'SELECT version,lock_version FROM content_items WHERE id=$1 AND site_id=$2',
    [pageId, siteId]
  );
  const beforeSequence = await pool.query(
    'SELECT sequence FROM content_collaboration_documents WHERE content_id=$1',
    [pageId]
  );
  const beforeRevisions = await pool.query(
    'SELECT count(*)::int AS count FROM content_revisions WHERE content_id=$1',
    [pageId]
  );
  const beforeOperations = await pool.query(
    'SELECT count(*)::int AS count FROM content_collaboration_operations WHERE content_id=$1',
    [pageId]
  );
  const beforeKeys = await pool.query(
    'SELECT count(*)::int AS count FROM content_collaboration_operation_keys WHERE content_id=$1',
    [pageId]
  );
  const publicationCount = publications.length;
  const revokedOperation = {
    schemaVersion: 1,
    opId: randomUUID(),
    clientId: 'f1-102-websocket-client',
    baseSequence: positiveAck.sequence,
    type: 'document.set_title',
    payload: { title: 'Must not be written after content edit revocation' }
  };

  gateArmed = true;
  socket.send(JSON.stringify({
    type: 'document.operation',
    contentId: pageId,
    operation: revokedOperation
  }));
  await withTimeout(documentReauthorizationEntered.promise, 'document subscription reauthorization');

  const beforeRevocation = await pool.query(
    'SELECT capabilities FROM roles WHERE id=$1',
    [roleId]
  );
  assert.ok(beforeRevocation.rows[0].capabilities.includes('content:edit'));

  // The hub reauthorization has returned true, but the WebSocket append has
  // not yet crossed the definitive transaction-bound authorization boundary.
  await pool.query(
    'UPDATE roles SET capabilities=capabilities-$2 WHERE id=$1',
    [roleId, 'content:edit']
  );
  assert.equal(await identity.authorizeSite(userId, siteId, 'content:edit'), false);
  // Keep this in-flight connection open so the transaction-time authorization
  // boundary, rather than hub teardown, must deny the operation after the
  // earlier successful reauthorization goes stale. Realtime invalidation
  // closing subscriptions is covered by the existing realtime test suite.

  releaseDocumentReauthorization.resolve();
  const denial = await withTimeout(nextMessage(socket, 5_000, 'revoked operation document.error'), 'denied WebSocket operation response');
  assert.equal(denial.type, 'document.error');
  assert.equal(denial.code, 'ERR_VIRGOSCORPIO_HUB_REALTIME_FORBIDDEN');
  assert.equal(appendCalls.length, 3, 'the revoked operation never reaches the PostgreSQL append store');
  assert.equal(publications.length, publicationCount, 'the revoked write produces no realtime publication');

  const afterPage = await pool.query(
    'SELECT version,lock_version FROM content_items WHERE id=$1 AND site_id=$2',
    [pageId, siteId]
  );
  const afterSequence = await pool.query(
    'SELECT sequence FROM content_collaboration_documents WHERE content_id=$1',
    [pageId]
  );
  const afterRevisions = await pool.query(
    'SELECT count(*)::int AS count FROM content_revisions WHERE content_id=$1',
    [pageId]
  );
  const afterOperations = await pool.query(
    'SELECT count(*)::int AS count FROM content_collaboration_operations WHERE content_id=$1',
    [pageId]
  );
  const afterKeys = await pool.query(
    'SELECT count(*)::int AS count FROM content_collaboration_operation_keys WHERE content_id=$1',
    [pageId]
  );
  assert.deepEqual(afterPage.rows[0], beforePage.rows[0]);
  assert.deepEqual(afterSequence.rows[0], beforeSequence.rows[0]);
  assert.equal(afterRevisions.rows[0].count, beforeRevisions.rows[0].count);
  assert.equal(afterOperations.rows[0].count, beforeOperations.rows[0].count);
  assert.equal(afterKeys.rows[0].count, beforeKeys.rows[0].count);
  const sync = await nativeStore.getCollaborationSync({ siteId, contentId: pageId, afterSequence: 0 });
  assert.deepEqual(sync.operations.map(item => (item.appliedOperation || item.operation)?.opId), [positiveOperation.opId]);
  assert.equal(publications[0].committedSequence, 1);
  const revokedCapability = await pool.query(
    'SELECT capabilities FROM roles WHERE id=$1',
    [roleId]
  );
  assert.equal(revokedCapability.rows[0].capabilities.includes('content:edit'), false);
});
