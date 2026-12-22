'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID, randomBytes } = require('node:crypto');
const { createPostgresPool } = require('../../packages/db/src/postgres-store');
const { createAITaskWorkerControlStore } = require('../../packages/db/src/ai-task-worker-control');
const { createAITaskQueueStore } = require('../../packages/db/src/ai-task-queue');

const enabled = Boolean(
  process.env.DATABASE_URL &&
  process.env.VIRGOSCORPIO_HUB_RUN_POSTGRES_INTEGRATION === 'true'
);

test('AI worker pause/resume is audited and serializes with concurrent claim admission', {
  skip: !enabled
}, async t => {
  const pool = createPostgresPool({ DATABASE_URL: process.env.DATABASE_URL, DATABASE_POOL_MAX: '3' });
  const store = createAITaskWorkerControlStore({ pool });
  const queue = createAITaskQueueStore({ pool, encryptionKey: randomBytes(32).toString('base64url') });
  let initial = null;
  let siteId = null;
  let operatorPool = null;
  let operatorRoleCreated = false;
  let workerRoleCreated = false;
  const suffix = randomUUID().replace(/-/g, '').slice(0, 24);
  const operatorRole = 'ai_worker_ops_' + suffix;
  const workerRole = 'ai_worker_read_' + suffix;
  const operatorPassword = randomBytes(32).toString('base64url');

  t.after(async () => {
    if (operatorPool) await operatorPool.end().catch(() => {});
    if (siteId) {
      await pool.query(
        'DELETE FROM ai_task_queue WHERE task_id IN (SELECT id FROM ai_tasks WHERE site_id=$1)',
        [siteId]
      ).catch(() => {});
      await pool.query('DELETE FROM ai_tasks WHERE site_id=$1', [siteId]).catch(() => {});
      await pool.query('DELETE FROM sites WHERE id=$1', [siteId]).catch(() => {});
    }
    if (initial) {
      await store.setPaused({ paused: initial.paused, reason: 'integration test cleanup' }).catch(() => {});
    }
    if (operatorRoleCreated) {
      await pool.query('REVOKE EXECUTE ON FUNCTION public.set_ai_task_worker_paused(boolean,text) FROM "' + operatorRole + '"').catch(() => {});
      await pool.query('REVOKE SELECT ON public.ai_task_worker_control, public.ai_task_worker_control_events FROM "' + operatorRole + '"').catch(() => {});
      await pool.query('REVOKE USAGE ON SCHEMA public FROM "' + operatorRole + '"').catch(() => {});
      await pool.query('DROP ROLE IF EXISTS "' + operatorRole + '"').catch(() => {});
    }
    if (workerRoleCreated) {
      await pool.query('REVOKE USAGE ON SCHEMA public FROM "' + workerRole + '"').catch(() => {});
      await pool.query('DROP ROLE IF EXISTS "' + workerRole + '"').catch(() => {});
    }
    await pool.end();
  });

  initial = await store.get();
  assert.equal(await store.isAvailable(), true);
  await pool.query('CREATE ROLE "' + workerRole + '" NOLOGIN');
  workerRoleCreated = true;
  await pool.query("CREATE ROLE \"" + operatorRole + "\" LOGIN PASSWORD '" + operatorPassword + "'");
  operatorRoleCreated = true;
  await pool.query('GRANT USAGE ON SCHEMA public TO "' + workerRole + '", "' + operatorRole + '"');
  await pool.query('GRANT SELECT ON public.ai_task_worker_control, public.ai_task_worker_control_events TO "' + operatorRole + '"');
  await pool.query('GRANT EXECUTE ON FUNCTION public.set_ai_task_worker_paused(boolean,text) TO "' + operatorRole + '"');
  const privileges = await pool.query(
    'SELECT has_table_privilege($1,\'public.ai_task_worker_control\',\'SELECT\') AS worker_read, ' +
    'has_table_privilege($1,\'public.ai_task_worker_control\',\'UPDATE\') AS worker_write, ' +
    'has_table_privilege($1,\'public.ai_task_worker_control_events\',\'SELECT\') AS worker_history, ' +
    'has_table_privilege($2,\'public.ai_task_worker_control\',\'UPDATE\') AS operator_write, ' +
    'has_table_privilege($2,\'public.ai_task_worker_control_events\',\'INSERT\') AS operator_insert, ' +
    'has_function_privilege($1,\'public.set_ai_task_worker_paused(boolean,text)\',\'EXECUTE\') AS worker_execute, ' +
    'has_function_privilege($2,\'public.set_ai_task_worker_paused(boolean,text)\',\'EXECUTE\') AS operator_execute',
    [workerRole, operatorRole]
  );
  assert.deepEqual(privileges.rows[0], {
    worker_read: true, worker_write: false, worker_history: false, worker_execute: false,
    operator_write: false, operator_insert: false, operator_execute: true
  });
  const operatorUrl = new URL(process.env.DATABASE_URL);
  operatorUrl.username = operatorRole;
  operatorUrl.password = operatorPassword;
  operatorPool = createPostgresPool({ DATABASE_URL: operatorUrl.toString(), DATABASE_POOL_MAX: '1' });
  const operatorStore = createAITaskWorkerControlStore({ pool: operatorPool });
  const identityCheck = await operatorStore.setPaused({ paused: initial.paused, reason: 'integration operator identity check' });
  assert.equal(identityCheck.updatedBy, operatorRole);
  const siteResult = await pool.query(
    'INSERT INTO sites(slug,name) VALUES($1,$2) RETURNING id',
    ['ai-worker-control-' + randomUUID().slice(0, 12), 'AI Worker Control Integration']
  );
  siteId = siteResult.rows[0].id;
  const task = await queue.createAndEnqueue({
    siteId,
    requestId: randomUUID(),
    taskType: 'page_draft',
    inputChars: 20,
    payload: { prompt: 'control integration task' },
    maxAttempts: 2
  });

  await store.setPaused({ paused: false, reason: 'integration test resume' });

  // Hold the same shared transaction lock used by claimBatch. The operator's
  // exclusive lock must wait, then commit the pause before future claims pass.
  const inFlightClaimGate = pool.query(
    'WITH control_lock AS MATERIALIZED (' +
    ' SELECT pg_advisory_xact_lock_shared(57493100, 2)' +
    '), control AS MATERIALIZED (' +
    ' SELECT c.paused FROM public.ai_task_worker_control c CROSS JOIN control_lock WHERE c.control_id=1' +
    ') SELECT pg_sleep(0.35), paused FROM control'
  );
  await new Promise(resolve => setTimeout(resolve, 30));
  let pauseSettled = false;
  const pausePromise = store.setPaused({ paused: true, reason: 'integration test pause' })
    .then(result => { pauseSettled = true; return result; });
  await new Promise(resolve => setTimeout(resolve, 60));
  assert.equal(pauseSettled, false, 'pause must wait for the in-flight claim transaction');
  await inFlightClaimGate;
  const paused = await pausePromise;
  assert.equal(paused.paused, true);

  const status = await store.get();
  assert.equal(status.paused, true);
  assert.equal(status.updatedBy.length > 0, true);
  assert.deepEqual(await queue.claimBatch({ workerId: 'control-integration', batchSize: 1 }), []);

  const events = await store.listEvents({ limit: 10 });
  const controlledEvents = events.filter(event =>
    ['integration test resume', 'integration test pause'].includes(event.reason)
  );
  assert.equal(controlledEvents.length, 2);
  assert.ok(controlledEvents.every(event => event.operatorId === status.updatedBy));

  await store.setPaused({ paused: false, reason: 'integration test resume verified' });
  const resumedClaims = await queue.claimBatch({ workerId: 'control-integration', batchSize: 1 });
  assert.equal(resumedClaims.length, 1);
  assert.equal(resumedClaims[0].task.id, task.task.id);
  // Once the execution fence is committed, an expired lease must never be
  // reclaimed for a second provider dispatch. It is quarantined as unknown.
  assert.equal(await queue.markClaimExecuting({
    taskId: task.task.id, siteId, workerId: 'control-integration',
    claimToken: resumedClaims[0].claimToken
  }), true);
  await pool.query(
    "UPDATE ai_task_queue SET lease_expires_at=now()-interval '1 second' WHERE task_id=$1",
    [task.task.id]
  );
  assert.equal(await queue.reapAmbiguousLeases({ limit: 10 }), 1);
  const quarantined = await pool.query(
    'SELECT t.status,t.error_code,q.payload_ciphertext,q.claim_token ' +
    'FROM ai_tasks t JOIN ai_task_queue q ON q.task_id=t.id WHERE t.id=$1',
    [task.task.id]
  );
  assert.deepEqual(quarantined.rows[0], {
    status: 'failed',
    error_code: 'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_OUTCOME_UNKNOWN',
    payload_ciphertext: null,
    claim_token: null
  });
  assert.deepEqual(await queue.claimBatch({ workerId: 'control-integration', batchSize: 1 }), []);
});
