'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { createPostgresPool } = require('../../packages/db/src/postgres-store');
const { createAITaskWorkerHeartbeatStore } = require('../../packages/db/src/ai-task-worker-heartbeat');

const enabled = Boolean(
  process.env.DATABASE_URL &&
  process.env.VIRGOSCORPIO_HUB_RUN_POSTGRES_INTEGRATION === 'true'
);

test('AI worker heartbeat persists lifecycle, detects stale instances, and prunes bounded history', {
  skip: !enabled
}, async t => {
  const pool = createPostgresPool({
    DATABASE_URL: process.env.DATABASE_URL,
    DATABASE_POOL_MAX: '2'
  });
  const workerId = 'ai-heartbeat-' + randomUUID().slice(0, 12);
  const instanceId = randomUUID();
  const store = createAITaskWorkerHeartbeatStore({ pool });

  t.after(async () => {
    await pool.query(
      'DELETE FROM ai_task_worker_heartbeats WHERE worker_id=$1 AND instance_id=$2::uuid',
      [workerId, instanceId]
    ).catch(() => {});
    await pool.end();
  });

  assert.equal(await store.isAvailable(), true);
  await store.upsert({ workerId, instanceId, serviceVersion: '0.6.2', status: 'starting' });
  await store.upsert({ workerId, instanceId, serviceVersion: '0.6.2', status: 'running' });

  let snapshot = await store.list({ staleAfterMs: 60_000 });
  let worker = snapshot.workers.find(item => item.workerId === workerId);
  assert.ok(worker);
  assert.equal(worker.status, 'running');
  assert.equal(worker.stale, false);

  await pool.query(
    `UPDATE ai_task_worker_heartbeats
     SET last_seen_at=now() - interval '10 minutes'
     WHERE worker_id=$1 AND instance_id=$2::uuid`,
    [workerId, instanceId]
  );
  snapshot = await store.list({ staleAfterMs: 60_000 });
  worker = snapshot.workers.find(item => item.workerId === workerId);
  assert.equal(worker.stale, true);

  const pruned = await store.pruneStale({ staleAfterMs: 60_000, limit: 10 });
  assert.ok(pruned >= 1);
  snapshot = await store.list({ staleAfterMs: 60_000 });
  assert.equal(snapshot.workers.some(item => item.workerId === workerId), false);

  await store.upsert({ workerId, instanceId, serviceVersion: '0.6.2', status: 'stopped' });
  snapshot = await store.list({ staleAfterMs: 60_000 });
  worker = snapshot.workers.find(item => item.workerId === workerId);
  assert.equal(worker.status, 'stopped');
  assert.ok(worker.stoppedAt);
});
