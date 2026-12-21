'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const {
  createAITaskWorkerHeartbeatStore,
  validateWorkerIdentity,
  validateStatus,
  validateStaleAfterMs
} = require('../packages/db/src/ai-task-worker-heartbeat');

const identity = () => ({
  workerId: 'vsh-ai-test-worker',
  instanceId: randomUUID(),
  serviceVersion: '0.6.2'
});

test('AI worker heartbeat store validates its PostgreSQL dependency', () => {
  assert.throws(() => createAITaskWorkerHeartbeatStore(), /PostgreSQL pool/);
  assert.throws(() => createAITaskWorkerHeartbeatStore({ pool: {} }), /PostgreSQL pool/);
});

test('AI worker heartbeat identity and status contracts reject unsafe values', () => {
  assert.throws(() => validateWorkerIdentity({ ...identity(), workerId: 'bad worker id' }), /workerId/);
  assert.throws(() => validateWorkerIdentity({ ...identity(), instanceId: 'not-a-uuid' }), /instanceId/);
  assert.throws(() => validateWorkerIdentity({ ...identity(), serviceVersion: 'version with spaces' }), /serviceVersion/);
  assert.throws(() => validateStatus('paused'), /Unsupported/);
  assert.throws(() => validateStaleAfterMs(999), /staleAfterMs/);
  assert.throws(() => validateStaleAfterMs(3_600_001), /staleAfterMs/);
});

test('AI worker heartbeat store checks the complete migration schema', async () => {
  const queries = [];
  const store = createAITaskWorkerHeartbeatStore({ pool: { async query(sql) {
    queries.push(sql);
    return { rows: [{ heartbeat_table: 'ai_task_worker_heartbeats', heartbeat_columns: true }] };
  } } });
  assert.equal(await store.isAvailable(), true);
  assert.match(queries[0], /to_regclass\('ai_task_worker_heartbeats'\)/);
  assert.match(queries[0], /count\(\*\)=7/);
});

test('AI worker heartbeat upsert persists only validated identity and lifecycle status', async () => {
  const args = [];
  const row = { ...identity(), status: 'running' };
  const store = createAITaskWorkerHeartbeatStore({ pool: { async query(sql, values) {
    args.push({ sql, values });
    return { rows: [{
      worker_id: values[0], instance_id: values[1], service_version: values[2], status: values[3],
      started_at: new Date(0), last_seen_at: new Date(1), stopped_at: null
    }] };
  } } });
  const result = await store.upsert({ ...row, status: 'running' });
  assert.equal(result.workerId, row.workerId);
  assert.equal(result.instanceId, row.instanceId);
  assert.equal(result.status, 'running');
  assert.equal(result.stale, false);
  assert.match(args[0].sql, /ON CONFLICT \(worker_id, instance_id\) DO UPDATE/);
  assert.deepEqual(args[0].values, [row.workerId, row.instanceId, row.serviceVersion, 'running']);
  await assert.rejects(store.upsert({ ...row, status: 'paused' }), /Unsupported/);
});

test('AI worker heartbeat pruning is bounded and uses a parameterized stale cutoff', async () => {
  let captured;
  const store = createAITaskWorkerHeartbeatStore({ pool: { async query(sql, values) {
    captured = { sql, values };
    return { rowCount: 3, rows: [] };
  } } });
  assert.equal(await store.pruneStale({ staleAfterMs: 90_000, limit: 10 }), 3);
  assert.match(captured.sql, /DELETE FROM ai_task_worker_heartbeats/);
  assert.match(captured.sql, /LIMIT \$2/);
  assert.deepEqual(captured.values, [90_000, 10]);
  await assert.rejects(store.pruneStale({ staleAfterMs: 90_000, limit: 1_001 }), /limit/);
});

test('AI worker heartbeat listing maps stale state and bounds returned rows', async () => {
  let captured;
  const store = createAITaskWorkerHeartbeatStore({ pool: { async query(sql, values) {
    captured = { sql, values };
    return { rows: [{
      worker_id: 'vsh-ai-1', instance_id: randomUUID(), service_version: '0.6.2',
      status: 'running', is_stale: true, started_at: new Date(0), last_seen_at: new Date(1),
      stopped_at: null, total_count: 501
    }] };
  } } });
  const result = await store.list({ staleAfterMs: 90_000, limit: 500 });
  assert.equal(result.totalCount, 501);
  assert.equal(result.truncated, true);
  assert.equal(result.workers[0].stale, true);
  assert.equal(result.workers[0].status, 'running');
  assert.deepEqual(captured.values, [90_000, 500]);
  await assert.rejects(store.list({ staleAfterMs: 90_000, limit: 501 }), /limit/);
});
