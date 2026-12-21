'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID, randomBytes } = require('node:crypto');
const { createPostgresPool } = require('../../packages/db/src/postgres-store');
const { withTransaction } = require('../../packages/db/src/transaction');
const { hashPassword } = require('../../packages/auth/src/service');
const { assertSiteCapabilityInTransaction } = require('../../packages/community/src/workflows');
const { assertAIRequestAllowed } = require('../../packages/ai/src/governance');
const { validateAITaskPayload, getAITaskInputChars } = require('../../packages/ai/src/task-contracts');
const { createAITaskQueueStore } = require('../../packages/db/src/ai-task-queue');
const { createAITaskWorkerControlStore } = require('../../packages/db/src/ai-task-worker-control');
const { createAITaskAdmissionService } = require('../../apps/api/src/ai-task-admission');

const enabled = Boolean(
  process.env.DATABASE_URL &&
  process.env.VIRGOSCORPIO_HUB_RUN_POSTGRES_INTEGRATION === 'true'
);

function fail(statusCode, code, message) {
  return Object.assign(new Error(message), { statusCode, code });
}

test('durable AI admission atomically reserves quota and bypasses quota on exact replay', {
  skip: !enabled
}, async t => {
  const pool = createPostgresPool({
    DATABASE_URL: process.env.DATABASE_URL,
    DATABASE_POOL_MAX: '6'
  });
  const siteIds = [];
  const userIds = [];
  const roleIds = [];

  t.after(async () => {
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
    ['ai-admission-' + randomUUID().slice(0, 12), 'AI Admission Integration']
  );
  const siteId = siteResult.rows[0].id;
  siteIds.push(siteId);

  const roleResult = await pool.query(
    'INSERT INTO roles(slug,label,capabilities) VALUES($1,$2,$3::jsonb) RETURNING id',
    ['ai-admission-' + randomUUID().slice(0, 12), 'AI Admission Role', JSON.stringify(['ai:use'])]
  );
  const roleId = roleResult.rows[0].id;
  roleIds.push(roleId);

  const userResult = await pool.query(
    "INSERT INTO users(email,display_name,password_hash,status) VALUES($1,$2,$3,'active') RETURNING id",
    [
      'ai-admission-' + randomUUID() + '@example.test',
      'AI Admission Actor',
      await hashPassword('AI-Admission-Integration-Test-Password-2026')
    ]
  );
  const actorId = userResult.rows[0].id;
  userIds.push(actorId);
  const actor = { user: { id: actorId } };

  await pool.query(
    'INSERT INTO site_memberships(site_id,user_id,role_id) VALUES($1,$2,$3)',
    [siteId, actorId, roleId]
  );
  await pool.query(
    `INSERT INTO site_ai_policies(
       site_id,enabled,allow_external_content,allowed_providers,max_data_classification,
       daily_request_limit,daily_input_chars_limit,require_human_review
     ) VALUES($1,true,false,'["mock"]'::jsonb,'public',1,1000,true)
     ON CONFLICT(site_id) DO UPDATE SET
       enabled=true,allow_external_content=false,allowed_providers='["mock"]'::jsonb,
       max_data_classification='public',daily_request_limit=1,
       daily_input_chars_limit=1000,require_human_review=true`,
    [siteId]
  );

  const encryptionKey = randomBytes(32).toString('base64url');
  const queueStore = createAITaskQueueStore({ pool, encryptionKey });
  const admission = createAITaskAdmissionService({
    pool,
    withTransaction,
    getQueueStore: async () => queueStore,
    authorizeCapability: ({ queryable, actor: principal, siteId: selectedSite, capability }) =>
      assertSiteCapabilityInTransaction(
        queryable, { actor: principal, fail }, selectedSite, principal.user.id, capability
      ),
    authorizeRequest: async ({ queryable, siteId: selectedSite, payload }) => {
      const result = await queryable.query(
        'SELECT enabled,allow_external_content,allowed_providers,max_data_classification,daily_request_limit,daily_input_chars_limit,require_human_review FROM site_ai_policies WHERE site_id=$1 FOR SHARE',
        [selectedSite]
      );
      const policy = result.rows[0] || null;
      const decision = assertAIRequestAllowed({
        policy,
        provider: 'mock',
        globalAllowedProviders: new Set(['mock']),
        allowExternalContent: false,
        body: payload,
        fail
      });
      return { ...decision, policy, model: 'integration-mock-model' };
    },
    reserveUsage: async ({ queryable, siteId: selectedSite, inputChars, governance }) => {
      const result = await queryable.query(
        `INSERT INTO ai_usage_daily(site_id,usage_date,requests,input_chars)
         VALUES($1,current_date,1,$2)
         ON CONFLICT(site_id,usage_date) DO UPDATE
           SET requests=ai_usage_daily.requests+1,
               input_chars=ai_usage_daily.input_chars+EXCLUDED.input_chars,
               updated_at=now()
         WHERE ai_usage_daily.requests < $3
           AND ai_usage_daily.input_chars + EXCLUDED.input_chars <= $4
         RETURNING requests,input_chars`,
        [
          selectedSite, inputChars,
          governance.policy.daily_request_limit,
          Number(governance.policy.daily_input_chars_limit)
        ]
      );
      if (!result.rows[0]) {
        throw fail(429, 'ERR_VIRGOSCORPIO_HUB_AI_DAILY_BUDGET_EXCEEDED', 'Daily AI quota exceeded.');
      }
      return result.rows[0];
    }
  });

  const payload = validateAITaskPayload('content_assist', { text: 'Summarize this short document.' });
  const input = {
    actor, siteId, taskType: 'content_assist', payload,
    inputChars: getAITaskInputChars('content_assist', payload),
    requestId: randomUUID(),
    idempotencyKey: 'integration-key-' + randomUUID().slice(0, 12)
  };

  const first = await admission.admit(input);
  assert.equal(first.idempotentReplay, false);
  assert.equal(first.task.status, 'queued');

  await t.test('completed encrypted results are retrievable only by the matching actor and site', async () => {
    const workerId = 'ai-admission-result-integration';
    const claimToken = randomUUID();
    await withTransaction(pool, async queryable => {
      const claim = await queryable.query(
        "UPDATE ai_task_queue SET locked_by=$2,claim_token=$3,lease_expires_at=now()+interval '1 minute',attempts=attempts+1 WHERE task_id=$1 RETURNING task_id",
        [first.task.id, workerId, claimToken]
      );
      assert.equal(claim.rows[0].task_id, first.task.id);
      const started = await queryable.query(
        "UPDATE ai_tasks SET status='running',started_at=now(),updated_at=now() WHERE id=$1 AND site_id=$2 AND actor_id=$3 AND status='queued' RETURNING id",
        [first.task.id, siteId, actorId]
      );
      assert.equal(started.rows[0].id, first.task.id);
    });
    await queueStore.completeClaim({
      taskId: first.task.id, siteId, workerId, claimToken,
      result: { suggestion: 'review this generated content' }, latencyMs: 7
    });

    const result = await queueStore.getResult({ taskId: first.task.id, siteId, actorId });
    assert.deepEqual(result.result, { suggestion: 'review this generated content' });
    assert.equal(result.outputChars, JSON.stringify(result.result).length);
    assert.equal(await queueStore.getResult({ taskId: first.task.id, siteId, actorId: randomUUID() }), null);
    assert.equal(await queueStore.getResult({ taskId: first.task.id, siteId: randomUUID(), actorId }), null);
  });

  await t.test('encrypted task results can be re-encrypted with a new active key without losing retrievability', async () => {
    const nextKey = randomBytes(32).toString('base64url');
    const rotatedStore = createAITaskQueueStore({
      pool, encryptionKey: nextKey, encryptionKeyId: 'rotation-2026-12',
      decryptionKeys: { legacy: encryptionKey }, legacyKeyId: 'legacy'
    });
    const queuedForRotation = await queueStore.createAndEnqueue({
      siteId, requestId: 'rotation-input-' + randomUUID(), taskType: 'page_draft',
      payload: { prompt: 'rotate this queued input' }
    });
    const rotation = await rotatedStore.rotateEncryptionKeys({ limit: 10 });
    assert.equal(rotation.rotated, 2);
    assert.equal(rotation.activeKeyId, 'rotation-2026-12');
    const stored = await pool.query(
      'SELECT task_id,payload_key_id,result_key_id FROM ai_task_queue WHERE task_id=ANY($1::uuid[]) ORDER BY task_id',
      [[first.task.id, queuedForRotation.task.id]]
    );
    assert.equal(stored.rows.length, 2);
    const resultEnvelope = stored.rows.find(row => row.task_id === first.task.id);
    const inputEnvelope = stored.rows.find(row => row.task_id === queuedForRotation.task.id);
    assert.equal(resultEnvelope.result_key_id, 'rotation-2026-12');
    assert.equal(inputEnvelope.payload_key_id, 'rotation-2026-12');
    const workerControl = createAITaskWorkerControlStore({ pool });
    await workerControl.setPaused({ paused: false, reason: 'integration key rotation claim check' });
    let claimed;
    try {
      claimed = await rotatedStore.claimBatch({ workerId: 'ai-key-rotation-check', batchSize: 1, leaseMs: 30000 });
    } finally {
      await workerControl.setPaused({ paused: true, reason: 'integration key rotation claim check complete' });
    }
    assert.equal(claimed.length, 1);
    assert.equal(claimed[0].task.id, queuedForRotation.task.id);
    assert.deepEqual(claimed[0].payload, { prompt: 'rotate this queued input' });
    const result = await rotatedStore.getResult({ taskId: first.task.id, siteId, actorId });
    assert.deepEqual(result.result, { suggestion: 'review this generated content' });
    const secondPass = await rotatedStore.rotateEncryptionKeys({ limit: 10 });
    assert.equal(secondPass.scanned, 0);
    assert.equal(secondPass.rotated, 0);
  });
  await t.test('exact replay returns the original task without a second quota charge', async () => {
    const replay = await admission.admit({ ...input, requestId: randomUUID() });
    assert.equal(replay.idempotentReplay, true);
    assert.equal(replay.task.id, first.task.id);
    const usage = await pool.query(
      'SELECT requests,input_chars FROM ai_usage_daily WHERE site_id=$1 AND usage_date=current_date',
      [siteId]
    );
    assert.equal(Number(usage.rows[0].requests), 1);
    assert.equal(Number(usage.rows[0].input_chars), input.inputChars);
  });

  await t.test('reusing the key for different normalized input is rejected without a quota charge', async () => {
    const differentPayload = validateAITaskPayload('content_assist', { text: 'Different content.' });
    await assert.rejects(
      admission.admit({
        ...input, payload: differentPayload,
        inputChars: getAITaskInputChars('content_assist', differentPayload)
      }),
      error => error.statusCode === 409 && error.code === 'ERR_VIRGOSCORPIO_HUB_AI_IDEMPOTENCY_CONFLICT'
    );
  });

  await t.test('quota exhaustion rolls back the newly inserted task and encrypted queue row', async () => {
    const anotherPayload = validateAITaskPayload('content_assist', { text: 'Another request.' });
    await assert.rejects(
      admission.admit({
        ...input,
        payload: anotherPayload,
        inputChars: getAITaskInputChars('content_assist', anotherPayload),
        idempotencyKey: 'integration-key-' + randomUUID().slice(0, 12),
        requestId: randomUUID()
      }),
      error => error.statusCode === 429 && error.code === 'ERR_VIRGOSCORPIO_HUB_AI_DAILY_BUDGET_EXCEEDED'
    );
    const counts = await pool.query(
      `SELECT
         (SELECT count(*)::integer FROM ai_tasks WHERE site_id=$1 AND actor_id=$2) AS tasks,
         (SELECT count(*)::integer FROM ai_task_queue q JOIN ai_tasks t ON t.id=q.task_id WHERE t.site_id=$1 AND t.actor_id=$2) AS queued`,
      [siteId, actorId]
    );
    assert.equal(counts.rows[0].tasks, 1);
    assert.equal(counts.rows[0].queued, 1);
  });

  await t.test('queued and running cancellation revoke leases and prevent post-cancel completion', async () => {
    const queuedTask = await queueStore.createAndEnqueue({
      siteId, actorId,
      requestId: 'cancel-queued-' + randomUUID(), taskType: 'page_draft', inputChars: 0,
      payload: { prompt: 'cancel before claim' },
      idempotencyKey: 'cancel-queued-' + randomUUID(), requestFingerprint: 'a'.repeat(64)
    });
    const queuedTaskId = queuedTask.task.id;
    const queued = await queueStore.cancelTask({ taskId: queuedTaskId, siteId, actorId });
    assert.deepEqual(queued, {
      taskId: queuedTaskId, status: 'cancelled', cancelled: true,
      executionStarted: false, abortRequested: false
    });

    const runningTask = await queueStore.createAndEnqueue({
      siteId, actorId,
      requestId: 'cancel-running-' + randomUUID(), taskType: 'page_draft', inputChars: 0,
      payload: { prompt: 'cancel after dispatch fence' },
      idempotencyKey: 'cancel-running-' + randomUUID(), requestFingerprint: 'b'.repeat(64)
    });
    const runningTaskId = runningTask.task.id;
    const workerId = 'ai-cancel-integration';
    const claimToken = randomUUID();
    await withTransaction(pool, async queryable => {
      await queryable.query(
        "UPDATE ai_task_queue SET locked_by=$2,claim_token=$3,lease_expires_at=now()+interval '1 minute' WHERE task_id=$1",
        [runningTaskId, workerId, claimToken]
      );
      await queryable.query(
        "UPDATE ai_tasks SET status='running',started_at=now(),updated_at=now() WHERE id=$1 AND status='queued'",
        [runningTaskId]
      );
    });
    assert.equal(await queueStore.markClaimExecuting({ taskId: runningTaskId, siteId, workerId, claimToken }), true);
    const running = await queueStore.cancelTask({ taskId: runningTaskId, siteId, actorId });
    assert.deepEqual(running, {
      taskId: runningTaskId, status: 'cancelled', cancelled: true,
      executionStarted: true, abortRequested: true
    });
    assert.equal(await queueStore.renewLease({ taskId: runningTaskId, workerId, claimToken }), false);
    await assert.rejects(queueStore.completeClaim({
      taskId: runningTaskId, siteId, workerId, claimToken,
      result: { shouldNotPersist: true }, latencyMs: 1
    }), error => error.code === 'ERR_VIRGOSCORPIO_HUB_AI_QUEUE_LEASE_LOST');

    const rows = await pool.query(
      'SELECT t.status,q.payload_ciphertext,q.claim_token FROM ai_tasks t JOIN ai_task_queue q ON q.task_id=t.id WHERE t.id=ANY($1::uuid[]) ORDER BY t.id',
      [[queuedTaskId, runningTaskId]]
    );
    assert.equal(rows.rows.length, 2);
    for (const row of rows.rows) {
      assert.equal(row.status, 'cancelled');
      assert.equal(row.payload_ciphertext, null);
      assert.equal(row.claim_token, null);
    }
  });
});
