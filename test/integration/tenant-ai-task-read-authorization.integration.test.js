'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { createPostgresPool, createPostgresStore } = require('../../packages/db/src/postgres-store');
const { createAITaskStore } = require('../../packages/db/src/ai-task-store');
const { createIdentityService, hashPassword } = require('../../packages/auth/src/service');
const { createApiServer } = require('../../apps/api/src/server');

const enabled = Boolean(
  process.env.DATABASE_URL &&
  process.env.VIRGOSCORPIO_HUB_RUN_POSTGRES_INTEGRATION === 'true'
);

async function captureStaleTaskRead({
  pool, base, siteId, userId, roleId, headers, path, responseField,
  setAuthorizeSiteInterceptor
}) {
  const roleSnapshot = await pool.query(
    'SELECT capabilities FROM roles WHERE id=$1',
    [roleId]
  );
  assert.equal(roleSnapshot.rowCount, 1);
  const originalCapabilities = roleSnapshot.rows[0].capabilities;
  assert.ok(originalCapabilities.includes('ai:use'));

  let matchingAuthorizations = 0;
  let preflightCompleted;
  let resumePreflight;
  let revocationClient = null;
  let revocationOpen = false;
  let requestPromise = null;
  let requestOutcome = null;
  const preflight = new Promise(resolve => { preflightCompleted = resolve; });
  const preflightBarrier = new Promise(resolve => { resumePreflight = resolve; });

  setAuthorizeSiteInterceptor(async args => {
    if (args[0] !== userId || args[1] !== siteId || args[2] !== 'ai:use') return;
    matchingAuthorizations += 1;
    if (matchingAuthorizations !== 1) return;
    preflightCompleted();
    await preflightBarrier;
  });

  try {
    requestPromise = fetch(base + path, { headers })
      .then(async response => ({ status: response.status, payload: await response.json() }));

    const preflightObserved = await Promise.race([
      preflight.then(() => true),
      new Promise(resolve => setTimeout(() => resolve(false), 5000))
    ]);
    assert.equal(preflightObserved, true, 'the route must reach its request-entry ai:use authorization');

    revocationClient = await pool.connect();
    await revocationClient.query('BEGIN');
    revocationOpen = true;
    await revocationClient.query('SELECT id FROM roles WHERE id=$1 FOR UPDATE', [roleId]);
    await revocationClient.query(
      'UPDATE roles SET capabilities=capabilities-$2 WHERE id=$1',
      [roleId, 'ai:use']
    );

    // Release the request while the independent role revocation is uncommitted.
    // A transaction-bound final check must wait for this role row; the current
    // implementation is expected to complete the metadata SELECT without waiting.
    resumePreflight();
    const earlyOutcome = await Promise.race([
      requestPromise,
      new Promise(resolve => setTimeout(() => resolve(null), 500))
    ]);

    await revocationClient.query('COMMIT');
    revocationOpen = false;
    requestOutcome = earlyOutcome || await requestPromise;

    assert.ok(earlyOutcome, 'the current task metadata SELECT does not wait on the role revocation');
    assert.equal(requestOutcome.status, 200, 'the pre-fix route returns the stale authorized response');
    assert.ok(Object.hasOwn(requestOutcome.payload, responseField));
    return requestOutcome;
  } finally {
    resumePreflight();
    setAuthorizeSiteInterceptor(null);
    if (revocationOpen) await revocationClient.query('ROLLBACK').catch(() => {});
    if (requestPromise && !requestOutcome) requestOutcome = await requestPromise.catch(() => null);
    if (revocationClient) revocationClient.release();
    await pool.query(
      'UPDATE roles SET capabilities=$2::jsonb WHERE id=$1',
      [roleId, JSON.stringify(originalCapabilities)]
    ).catch(() => {});
  }
}

test('tenant authorization: AI task history and detail reads expose the pre-fix ai:use revocation race', {
  skip: !enabled
}, async t => {
  const pool = createPostgresPool({
    DATABASE_URL: process.env.DATABASE_URL,
    DATABASE_POOL_MAX: '8'
  });
  const store = createPostgresStore({ pool });
  const taskStore = createAITaskStore({ pool });
  const siteIds = [];
  const userIds = [];
  const roleIds = [];
  let server = null;
  let authorizeSiteInterceptor = null;
  const env = {
    ...process.env,
    NODE_ENV: 'test',
    DATABASE_URL: process.env.DATABASE_URL,
    RATE_LIMIT_MAX_REQUESTS: '1000',
    REQUIRE_VERIFIED_EMAIL: 'false',
    AI_PROVIDER: 'mock'
  };
  delete env.VIRGOSCORPIO_HUB_API_TOKEN;

  const identity = createIdentityService({ pool, env });
  const apiIdentity = {
    ...identity,
    authorizeSite: async (...args) => {
      const allowed = await identity.authorizeSite(...args);
      if (authorizeSiteInterceptor) await authorizeSiteInterceptor(args, allowed);
      return allowed;
    }
  };

  t.after(async () => {
    authorizeSiteInterceptor = null;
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
    ['tenant-ai-read-' + randomUUID().slice(0, 10), 'Tenant AI Task Read Site']
  );
  const siteId = siteResult.rows[0].id;
  siteIds.push(siteId);

  const makeRole = async (label, capabilities) => {
    const result = await pool.query(
      'INSERT INTO roles(slug,label,capabilities) VALUES($1,$2,$3::jsonb) RETURNING id',
      [
        'tenant-ai-' + randomUUID().slice(0, 12),
        label,
        JSON.stringify(capabilities)
      ]
    );
    roleIds.push(result.rows[0].id);
    return result.rows[0].id;
  };
  const aiUseRoleId = await makeRole('Tenant AI Use Reader', ['ai:use']);
  const managerRoleId = await makeRole('Tenant AI Site Manager', ['site:manage']);
  const deniedRoleId = await makeRole('Tenant AI Non-User', ['content:read']);

  const password = 'Tenant-AI-Task-Read-Password-2026';
  const makeUser = async label => {
    const result = await pool.query(
      "INSERT INTO users(email,display_name,password_hash,status) VALUES($1,$2,$3,'active') RETURNING id,email",
      [
        label.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-' + randomUUID() + '@example.test',
        label,
        await hashPassword(password)
      ]
    );
    userIds.push(result.rows[0].id);
    return result.rows[0];
  };
  const reader = await makeUser('Tenant AI Task Reader');
  const manager = await makeUser('Tenant AI Task Manager');
  const denied = await makeUser('Tenant AI Task Denied');

  await pool.query(
    'INSERT INTO site_memberships(site_id,user_id,role_id) VALUES($1,$2,$3),($1,$4,$5),($1,$6,$7)',
    [siteId, reader.id, aiUseRoleId, manager.id, managerRoleId, denied.id, deniedRoleId]
  );

  const readerTask = await taskStore.create({
    siteId,
    actorId: reader.id,
    requestId: 'ai-task-read-' + randomUUID(),
    taskType: 'page_draft',
    inputChars: 42
  });
  await taskStore.start({
    taskId: readerTask.id,
    siteId,
    provider: 'mock',
    model: 'tenant-read-test'
  });

  const managerTask = await taskStore.create({
    siteId,
    actorId: manager.id,
    requestId: 'ai-task-manager-' + randomUUID(),
    taskType: 'seo',
    inputChars: 18
  });

  const readerSession = await identity.login({
    email: reader.email, password, ip: '127.0.0.1', userAgent: 'f1-96-ai-reader'
  });
  const managerSession = await identity.login({
    email: manager.email, password, ip: '127.0.0.1', userAgent: 'f1-96-ai-manager'
  });
  const deniedSession = await identity.login({
    email: denied.email, password, ip: '127.0.0.1', userAgent: 'f1-96-ai-denied'
  });
  assert.equal(readerSession.mfaRequired, false);
  assert.equal(managerSession.mfaRequired, false);
  assert.equal(deniedSession.mfaRequired, false);

  server = createApiServer({
    env,
    pool,
    contentStore: store,
    identityService: apiIdentity,
    logger: { error() {} }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });

  const base = 'http://127.0.0.1:' + server.address().port;
  const readerHeaders = {
    authorization: 'Bearer ' + readerSession.token,
    'x-virgoscorpio-hub-site-id': siteId
  };
  const managerHeaders = {
    authorization: 'Bearer ' + managerSession.token,
    'x-virgoscorpio-hub-site-id': siteId
  };
  const deniedHeaders = {
    authorization: 'Bearer ' + deniedSession.token,
    'x-virgoscorpio-hub-site-id': siteId
  };
  const listPath = '/api/v1/ai/tasks?siteId=' + encodeURIComponent(siteId);
  const detailPath = '/api/v1/ai/tasks/' + readerTask.id + '?siteId=' + encodeURIComponent(siteId);

  const fullReadList = await fetch(base + listPath, { headers: readerHeaders });
  assert.equal(fullReadList.status, 200);
  const fullListPayload = await fullReadList.json();
  assert.ok(fullListPayload.tasks.some(task => task.id === readerTask.id));

  const fullReadDetail = await fetch(base + detailPath, { headers: readerHeaders });
  assert.equal(fullReadDetail.status, 200);
  assert.equal((await fullReadDetail.json()).task.id, readerTask.id);

  const inheritedManagerList = await fetch(base + listPath, { headers: managerHeaders });
  assert.equal(inheritedManagerList.status, 200);
  assert.ok((await inheritedManagerList.json()).tasks.some(task => task.id === managerTask.id));

  const inheritedManagerDetail = await fetch(
    base + '/api/v1/ai/tasks/' + managerTask.id + '?siteId=' + encodeURIComponent(siteId),
    { headers: managerHeaders }
  );
  assert.equal(inheritedManagerDetail.status, 200);
  assert.equal((await inheritedManagerDetail.json()).task.id, managerTask.id);

  const deniedList = await fetch(base + listPath, { headers: deniedHeaders });
  assert.equal(deniedList.status, 403);
  const deniedDetail = await fetch(
    base + '/api/v1/ai/tasks/' + readerTask.id + '?siteId=' + encodeURIComponent(siteId),
    { headers: deniedHeaders }
  );
  assert.equal(deniedDetail.status, 403);

  await t.test('GET /api/v1/ai/tasks returns task metadata after ai:use revocation commits', async () => {
    const response = await captureStaleTaskRead({
      pool, base, siteId, userId: reader.id, roleId: aiUseRoleId,
      headers: readerHeaders, path: listPath, responseField: 'tasks',
      setAuthorizeSiteInterceptor: interceptor => { authorizeSiteInterceptor = interceptor; }
    });
    assert.ok(response.payload.tasks.some(task => task.id === readerTask.id));
  });

  await t.test('GET /api/v1/ai/tasks/:id returns task metadata after ai:use revocation commits', async () => {
    const response = await captureStaleTaskRead({
      pool, base, siteId, userId: reader.id, roleId: aiUseRoleId,
      headers: readerHeaders, path: detailPath, responseField: 'task',
      setAuthorizeSiteInterceptor: interceptor => { authorizeSiteInterceptor = interceptor; }
    });
    assert.equal(response.payload.task.id, readerTask.id);
  });
});
