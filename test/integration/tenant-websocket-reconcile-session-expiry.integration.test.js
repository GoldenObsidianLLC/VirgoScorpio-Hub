'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const WebSocket = require('ws');
const { randomUUID } = require('node:crypto');
const { createPostgresPool, createPostgresStore } = require('../../packages/db/src/postgres-store');
const { createIdentityService, hashPassword } = require('../../packages/auth/src/service');
const { createApiServer } = require('../../apps/api/src/server');
const { createRealtimeHub } = require('../../packages/realtime/src/event-hub');
const { createMemoryPresenceAdapter, createPresenceService } = require('../../packages/realtime/src/presence');

const enabled = Boolean(
  process.env.DATABASE_URL &&
  process.env.VIRGOSCORPIO_HUB_RUN_POSTGRES_INTEGRATION === 'true'
);

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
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
      headers: { authorization: 'Bearer ' + token, origin }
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
      const chunks = [];
      response.on('data', chunk => chunks.push(Buffer.from(chunk)));
      response.on('end', () => {
        const detail = Buffer.concat(chunks).toString('utf8');
        const error = new Error('WebSocket upgrade rejected with ' + response.statusCode + ': ' + detail);
        error.statusCode = response.statusCode;
        if (!settled) { settled = true; reject(error); }
      });
      response.resume();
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
      resolve(JSON.parse(data.toString()));
    }
    socket.waiters.push(onMessage);
  });
}

test('F1.103 regression: WebSocket reconciliation denies replay after session expiry', {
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
  let releaseSync = null;
  const syncStarted = deferred();
  let syncCalls = 0;

  const env = {
    ...process.env,
    NODE_ENV: 'test',
    DATABASE_URL: process.env.DATABASE_URL,
    VIRGOSCORPIO_HUB_REALTIME_ENABLED: 'true',
    VIRGOSCORPIO_HUB_PRESENCE_STORE: 'memory',
    RATE_LIMIT_MAX_REQUESTS: '1000',
    REQUIRE_VERIFIED_EMAIL: 'false',
    AI_PROVIDER: 'mock'
  };
  delete env.VIRGOSCORPIO_HUB_API_TOKEN;

  const contentStore = {
    ...nativeStore,
    supportsTransactionQueryables: nativeStore.supportsTransactionQueryables,
    getById: options => nativeStore.getById(options),
    async getCollaborationSync(options) {
      syncCalls += 1;
      if (syncCalls === 2) {
        syncStarted.resolve();
        await new Promise(resolve => { releaseSync = resolve; });
      }
      return nativeStore.getCollaborationSync(options);
    }
  };

  const identity = createIdentityService({ pool, env });
  const sessionAuthorizationChecks = [];
  const expiredSessionCheckObserved = deferred();
  const checkSessionActive = async ({ userId, sessionId }) => {
    const active = await identity.isSessionActive({ userId, sessionId });
    sessionAuthorizationChecks.push({ userId, sessionId, active });
    if (!active) expiredSessionCheckObserved.resolve({ userId, sessionId });
    return active;
  };
  const realtimeHub = createRealtimeHub({
    authorizeSubscribe: async ({ principal, sessionId, siteId, topic }) => {
      if (!principal?.id || !sessionId) return false;
      if (topic === 'presence') {
        if (!(await checkSessionActive({ userId: principal.id, sessionId }))) return false;
        return Boolean(await identity.authorizeSite(principal.id, siteId, 'content:read'));
      }
      const match = /^document:([0-9a-f-]{36})$/i.exec(topic);
      if (!match) return false;
      const document = await nativeStore.getById({ siteId, id: match[1] }).catch(() => null);
      if (!document || document.content_type !== 'page' || document.status !== 'draft') return false;
      if (!(await checkSessionActive({ userId: principal.id, sessionId }))) return false;
      if (await identity.authorizeSite(principal.id, siteId, 'content:edit')) return true;
      return document.created_by === principal.id &&
        Boolean(await identity.authorizeSite(principal.id, siteId, 'content:edit:own'));
    }
  });
  const presenceService = createPresenceService({ adapter: createMemoryPresenceAdapter() });

  t.after(async () => {
    if (releaseSync) releaseSync();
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
    ['tenant-ws-expiry-' + randomUUID().slice(0, 10), 'Tenant WebSocket Session Expiry Site']
  );
  const siteId = siteResult.rows[0].id;
  siteIds.push(siteId);

  const roleResult = await pool.query(
    'INSERT INTO roles(slug,label,capabilities) VALUES($1,$2,$3::jsonb) RETURNING id',
    [
      'tenant-ws-expiry-' + randomUUID().slice(0, 10),
      'Tenant WebSocket Snapshot Reader',
      JSON.stringify(['content:read', 'content:edit'])
    ]
  );
  const roleId = roleResult.rows[0].id;
  roleIds.push(roleId);

  const password = 'Tenant-WebSocket-Expiry-Password-2026';
  const userResult = await pool.query(
    "INSERT INTO users(email,display_name,password_hash,status) VALUES($1,$2,$3,'active') RETURNING id,email",
    [
      'tenant-ws-expiry-' + randomUUID() + '@example.test',
      'Tenant WebSocket Snapshot Reader',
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
    title: 'F1.103 WebSocket session-expiry fixture',
    slug: 'tenant-ws-expiry-' + randomUUID().slice(0, 12),
    locale: 'en',
    contentType: 'page',
    authorId: userId,
    document: {
      schemaVersion: 1,
      documentId: 'f1-103-websocket-expiry',
      type: 'page',
      title: 'F1.103 WebSocket session-expiry fixture',
      children: []
    },
    note: 'F1.103 pre-fix WebSocket reconciliation session-expiry characterization'
  });

  const login = await identity.login({
    email: userResult.rows[0].email,
    password,
    ip: '127.0.0.1',
    userAgent: 'f1-103-websocket-expiry'
  });
  assert.equal(login.mfaRequired, false);
  // login() returns the opaque bearer token and expiry, not the database session ID.
  // Resolve the exact server-side row through the same authentication path used by the WebSocket upgrade.
  const authenticatedSession = await identity.authenticate(login.token);
  assert.ok(authenticatedSession?.sessionId, 'the issued bearer token resolves to a persisted session ID');
  assert.equal(authenticatedSession.user.id, userId);
  const sessionId = authenticatedSession.sessionId;

  const serverLogs = [];
  server = createApiServer({
    env,
    pool,
    contentStore,
    identityService: identity,
    realtimeHub,
    presenceService,
    realtimeHeartbeatMs: 60_000,
    logger: { error: record => serverLogs.push(record), warn: record => serverLogs.push(record), info() {}, debug() {} }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });

  const origin = 'http://127.0.0.1:' + server.address().port;
  const wsUrl = 'ws://127.0.0.1:' + server.address().port +
    '/api/v1/sites/' + siteId + '/realtime/ws';
  try {
    socket = await connectWebSocket(wsUrl, origin, login.token);
  } catch (error) {
    error.message += '; structured server events=' + JSON.stringify(serverLogs);
    throw error;
  }
  assert.equal((await nextMessage(socket)).type, 'connection.ready');

  socket.send(JSON.stringify({
    type: 'document.join',
    contentId: draft.id,
    afterSequence: 0
  }));
  assert.equal((await nextMessage(socket)).type, 'document.joined');
  assert.equal(syncCalls, 1, 'join performs its initial canonical sync');

  // Positive control: an active session receives the next committed operation
  // through the live document subscription before any natural expiry occurs.
  const activeTitle = 'F1.103 active-session control ' + randomUUID();
  const activeOperation = {
    schemaVersion: 1,
    opId: randomUUID(),
    clientId: 'f1-103-active-session-control',
    baseSequence: 0,
    type: 'document.set_title',
    payload: { title: activeTitle }
  };
  const activeAppend = await nativeStore.applyCollaborationOperation({
    siteId,
    contentId: draft.id,
    actorId: userId,
    operation: activeOperation
  });
  assert.equal(activeAppend.sequence, 1);
  await server.virgoScorpioHub.realtimeHub.publish({
    siteId,
    topic: 'document:' + draft.id,
    payload: {
      kind: 'document.operation',
      sequence: 1,
      originConnectionId: null,
      operation: activeOperation
    }
  });
  const activeDelivery = await withTimeout(nextMessage(socket), 'the active-session operation control');
  assert.equal(activeDelivery.type, 'document.operation');
  assert.equal(activeDelivery.sequence, 1);
  assert.equal(activeDelivery.operation.payload.title, activeTitle);
  assert.equal(socket.messages.length, 0, 'the active-session positive control leaves no buffered WebSocket frames');

  const secretTitle = 'F1.103 post-expiry confidential collaboration content ' + randomUUID();
  const operation = {
    schemaVersion: 1,
    opId: randomUUID(),
    clientId: 'f1-103-expiry-characterization',
    baseSequence: 1,
    type: 'document.set_title',
    payload: { title: secretTitle }
  };
  const append = await nativeStore.applyCollaborationOperation({
    siteId,
    contentId: draft.id,
    actorId: userId,
    operation
  });
  assert.equal(append.sequence, 2);

  // Sequence 4 deliberately leaves a gap after the socket's sequence 1.
  // The database sync must replay sequence 2, and we pause that actual query
  // after the incoming event already passed hub subscription authorization.
  await server.virgoScorpioHub.realtimeHub.publish({
    siteId,
    topic: 'document:' + draft.id,
    payload: {
      kind: 'document.operation',
      sequence: 4,
      originConnectionId: null,
      operation: {
        ...operation,
        opId: randomUUID(),
        baseSequence: 3,
        payload: { title: 'Sequence-gap trigger' }
      }
    }
  });
  await withTimeout(syncStarted.promise, 'the deferred collaboration replay query');

  const expired = await pool.query(
    "UPDATE auth_sessions SET expires_at=now()-interval '1 second' WHERE id=$1 RETURNING id",
    [sessionId]
  );
  assert.equal(expired.rowCount, 1, 'the exact session used by the WebSocket is updated in PostgreSQL');
  assert.equal(
    await identity.isSessionActive({ userId, sessionId }),
    false,
    'the same authenticated session is expired in PostgreSQL while reconciliation is pending'
  );
  assert.equal(socket.messages.length, 0, 'no protected frame may arrive while the replay read is paused and the session is expired');

  const checksBeforeResume = sessionAuthorizationChecks.length;
  releaseSync();
  releaseSync = null;

  // The store promise resolving only schedules the async reconciliation
  // continuation. Wait for the authorization callback itself before inspecting
  // the observed checks; otherwise the assertion can race that microtask.
  await withTimeout(
    expiredSessionCheckObserved.promise,
    'post-read authorization to observe the expired session'
  );
  // Verify the gateway made a fresh session decision after the read. The
  // direct isSessionActive assertion above does not authorize the socket.
  const postReadChecks = sessionAuthorizationChecks.slice(checksBeforeResume);
  assert.ok(
    postReadChecks.some(check => check.sessionId === sessionId && check.active === false),
    'post-read reauthorization must observe the expired PostgreSQL session; checks=' + JSON.stringify(postReadChecks)
  );

  // Reconciliation must revalidate the live session after its awaited
  // PostgreSQL read, then deny before sending any protected replay data.
  const denied = await withTimeout(nextMessage(socket), 'the generic denial after session expiry');
  assert.equal(denied.type, 'document.error');
  assert.equal(denied.contentId, draft.id);
  assert.equal(denied.code, 'ERR_VIRGOSCORPIO_HUB_REALTIME_FORBIDDEN');
  assert.equal(socket.readyState, WebSocket.OPEN, 'the denial is scoped to the expired document subscription');
  await assert.rejects(
    nextMessage(socket, 250),
    /Timed out waiting for WebSocket message/,
    'no replay operation or snapshot is delivered after the generic denial'
  );
  assert.equal(
    socket.messages.some(message => message.toString().includes(secretTitle)),
    false,
    'the confidential replay payload is never queued for delivery'
  );
});
