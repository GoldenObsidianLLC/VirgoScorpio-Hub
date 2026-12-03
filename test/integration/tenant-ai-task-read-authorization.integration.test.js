'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { createPostgresPool, createPostgresStore } = require('../../packages/db/src/postgres-store');
const { createAITaskStore } = require('../../packages/db/src/ai-task-store');
const { createIdentityService, hashPassword } = require('../../packages/auth/src/service');
const { createApiServer } = require('../../apps/api/src/server');
const { assertCapabilityRevocationBlocksRead } = require('../helpers/tenant-read-authorization');
const { waitForDatabaseWriteLock } = require('../helpers/postgres-locks');

const enabled = Boolean(
  process.env.DATABASE_URL &&
  process.env.VIRGOSCORPIO_HUB_RUN_POSTGRES_INTEGRATION === 'true'
);

test('tenant authorization: AI generation and task reads respect ai:use revocation', {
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

  const aiProviderCalls = [];
  const aiService = {
    providerInfo() {
      return { provider: 'mock', model: 'f1-98-revocation-test', mock: true, publishToolsEnabled: false };
    },
    async assistContent({ text }) {
      aiProviderCalls.push(text);
      return { text, status: 'suggestion', saved: false };
    }
  };

  server = createApiServer({
    env,
    pool,
    contentStore: store,
    identityService: apiIdentity,
    aiService,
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

  await t.test('GET /api/v1/ai/tasks waits for ai:use revocation and returns 403', async () => {
    await assertCapabilityRevocationBlocksRead({
      pool, base, siteId, userId: reader.id, roleId: aiUseRoleId,
      headers: readerHeaders, path: listPath, capability: 'ai:use', responseField: 'tasks',
      setAuthorizeSiteInterceptor: interceptor => { authorizeSiteInterceptor = interceptor; }
    });
  });

  await t.test('GET /api/v1/ai/tasks/:id waits for ai:use revocation and returns 403', async () => {
    await assertCapabilityRevocationBlocksRead({
      pool, base, siteId, userId: reader.id, roleId: aiUseRoleId,
      headers: readerHeaders, path: detailPath, capability: 'ai:use', responseField: 'task',
      setAuthorizeSiteInterceptor: interceptor => { authorizeSiteInterceptor = interceptor; }
    });
  });

  await t.test('POST /api/v1/ai/content-assist revalidates ai:use before admission side effects', async () => {
    aiProviderCalls.length = 0;
    let preflightObservedResolve;
    let resumePreflight;
    let revocationOpen = false;
    let requestOutcome = null;
    let preflightIntercepted = false;
    const preflightObserved = new Promise(resolve => { preflightObservedResolve = resolve; });
    const preflightBarrier = new Promise(resolve => { resumePreflight = resolve; });
    const tasksBefore = await pool.query(
      'SELECT count(*)::int AS count FROM ai_tasks WHERE site_id=$1 AND actor_id=$2',
      [siteId, reader.id],
    );
    const usageBefore = await pool.query(
      'SELECT COALESCE(requests,0)::int AS requests FROM ai_usage_daily WHERE site_id=$1 AND usage_date=current_date',
      [siteId],
    );
    const auditBefore = await pool.query(
      'SELECT count(*)::int AS count FROM ai_run_audit WHERE site_id=$1 AND actor_id=$2',
      [siteId, reader.id],
    );
    const revocationClient = await pool.connect();
    let requestPromise;

    authorizeSiteInterceptor = async (args, allowed) => {
      if (!preflightIntercepted && allowed && args[0] === reader.id && args[1] === siteId && args[2] === 'ai:use') {
        preflightIntercepted = true;
        preflightObservedResolve();
        await preflightBarrier;
      }
    };

    try {
      requestPromise = fetch(base + '/api/v1/ai/content-assist', {
        method: 'POST',
        headers: { ...readerHeaders, 'content-type': 'application/json' },
        body: JSON.stringify({
          siteId,
          text: 'F1.98 revocation-boundary characterization input',
          operation: 'make-clearer',
          dataClassification: 'public'
        })
      }).then(async response => ({ status: response.status, payload: await response.json() }));

      const preflightSeen = await Promise.race([
        preflightObserved.then(() => true),
        new Promise(resolve => setTimeout(() => resolve(false), 5000))
      ]);
      assert.equal(preflightSeen, true, 'the request must first pass its real request-time ai:use authorization');

      await revocationClient.query('BEGIN');
      revocationOpen = true;
      await revocationClient.query('SELECT id FROM sites WHERE id=$1 FOR UPDATE', [siteId]);
      await revocationClient.query('SELECT id FROM roles WHERE id=$1 FOR UPDATE', [aiUseRoleId]);
      await revocationClient.query(
        "UPDATE roles SET capabilities=capabilities-'ai:use' WHERE id=$1",
        [aiUseRoleId],
      );

      // Resume only after revocation is staged but not committed.
      resumePreflight();
      const lockObserved = await waitForDatabaseWriteLock(
        revocationClient,
        'FOR KEY SHARE',
        5000,
        { relationName: 'sites' },
      );
      assert.equal(lockObserved, true, 'the post-preflight AI admission path must encounter the in-flight site revocation lock');
      assert.equal(aiProviderCalls.length, 0, 'provider work must not begin while the site revocation lock is uncommitted');

      await revocationClient.query('COMMIT');
      revocationOpen = false;
      requestOutcome = await requestPromise;

      assert.equal(requestOutcome.status, 403, 'revocation must be observed before governed AI admission');
      assert.equal(aiProviderCalls.length, 0, 'a request revoked before admission must never invoke the provider');
      const tasksAfter = await pool.query(
        'SELECT count(*)::int AS count FROM ai_tasks WHERE site_id=$1 AND actor_id=$2',
        [siteId, reader.id],
      );
      const usageAfter = await pool.query(
        'SELECT COALESCE(requests,0)::int AS requests FROM ai_usage_daily WHERE site_id=$1 AND usage_date=current_date',
        [siteId],
      );
      const auditAfter = await pool.query(
        'SELECT count(*)::int AS count FROM ai_run_audit WHERE site_id=$1 AND actor_id=$2',
        [siteId, reader.id],
      );
      assert.equal(tasksAfter.rows[0].count, tasksBefore.rows[0].count, 'revoked admission must not create an AI task');
      assert.equal((usageAfter.rows[0]?.requests || 0), (usageBefore.rows[0]?.requests || 0), 'revoked admission must not reserve daily quota');
      assert.equal(auditAfter.rows[0].count, auditBefore.rows[0].count, 'revoked admission must not produce an AI run audit');
      const revokedRole = await pool.query('SELECT capabilities FROM roles WHERE id=$1', [aiUseRoleId]);
      assert.equal(revokedRole.rows[0].capabilities.includes('ai:use'), false);
    } finally {
      resumePreflight();
      authorizeSiteInterceptor = null;
      if (revocationOpen) await revocationClient.query('ROLLBACK').catch(() => {});
      if (requestPromise && !requestOutcome) await requestPromise.catch(() => null);
      revocationClient.release();
      await pool.query(
        'UPDATE roles SET capabilities=$2::jsonb WHERE id=$1',
        [aiUseRoleId, JSON.stringify(['ai:use'])],
      ).catch(() => {});
    }
  });

  await t.test('POST /api/v1/ai/content-assist succeeds while ai:use remains active', async () => {
    aiProviderCalls.length = 0;
    const tasksBefore = await pool.query(
      'SELECT count(*)::int AS count FROM ai_tasks WHERE site_id=$1 AND actor_id=$2',
      [siteId, reader.id],
    );
    const usageBefore = await pool.query(
      'SELECT COALESCE(requests,0)::int AS requests FROM ai_usage_daily WHERE site_id=$1 AND usage_date=current_date',
      [siteId],
    );
    const auditBefore = await pool.query(
      'SELECT count(*)::int AS count FROM ai_run_audit WHERE site_id=$1 AND actor_id=$2',
      [siteId, reader.id],
    );
    const response = await fetch(base + '/api/v1/ai/content-assist', {
      method: 'POST',
      headers: { ...readerHeaders, 'content-type': 'application/json' },
      body: JSON.stringify({
        siteId,
        text: 'F1.98 active-capability positive control',
        operation: 'make-clearer',
        dataClassification: 'public'
      })
    });
    assert.equal(response.status, 200);
    assert.equal(aiProviderCalls.length, 1);
    const tasksAfter = await pool.query(
      'SELECT count(*)::int AS count FROM ai_tasks WHERE site_id=$1 AND actor_id=$2',
      [siteId, reader.id],
    );
    const usageAfter = await pool.query(
      'SELECT COALESCE(requests,0)::int AS requests FROM ai_usage_daily WHERE site_id=$1 AND usage_date=current_date',
      [siteId],
    );
    const auditAfter = await pool.query(
      'SELECT count(*)::int AS count FROM ai_run_audit WHERE site_id=$1 AND actor_id=$2',
      [siteId, reader.id],
    );
    assert.equal(tasksAfter.rows[0].count, tasksBefore.rows[0].count + 1);
    assert.equal((usageAfter.rows[0]?.requests || 0), (usageBefore.rows[0]?.requests || 0) + 1);
    assert.equal(auditAfter.rows[0].count, auditBefore.rows[0].count + 1);
  });
});
