'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { getReadinessConfig, main } = require('../scripts/check-ai-task-worker-readiness');

function createPoolFactory(rows, totalCount = rows.length, available = true) {
  return () => ({
    async query(sql) {
      if (sql.includes('to_regclass')) return { rows: [{ heartbeat_table: available ? 'ai_task_worker_heartbeats' : null, heartbeat_columns: available }] };
      if (sql.includes('FROM ai_task_worker_heartbeats')) return { rows: rows.map(row => ({ ...row, total_count: totalCount })) };
      throw new Error('Unexpected readiness query.');
    },
    async end() {}
  });
}
const worker = (workerId, status = 'running', stale = false, instanceId = '11111111-1111-4111-8111-111111111111') => ({
  worker_id: workerId, instance_id: instanceId, service_version: '0.6.2', status, is_stale: stale,
  started_at: new Date(0), last_seen_at: new Date(1), stopped_at: null
});

test('readiness config validates worker identity and expected instance count', () => {
  assert.deepEqual(getReadinessConfig({}), { workerId: null, expectedInstances: 1, staleAfterMs: 90_000 });
  assert.equal(getReadinessConfig({ VIRGOSCORPIO_HUB_AI_WORKER_EXPECTED_INSTANCES: '2' }).expectedInstances, 2);
  assert.throws(() => getReadinessConfig({ VIRGOSCORPIO_HUB_AI_WORKER_READINESS_ID: 'bad id' }), /safe/);
  assert.throws(() => getReadinessConfig({ VIRGOSCORPIO_HUB_AI_WORKER_EXPECTED_INSTANCES: '0' }), /between/);
});

test('readiness succeeds when expected fresh running instances are present', async () => {
  const output = [];
  const result = await main({ DATABASE_URL: 'postgres://unused', VIRGOSCORPIO_HUB_AI_WORKER_EXPECTED_INSTANCES: '2' },
    { log: value => output.push(value) }, createPoolFactory([worker('a'), worker('b', 'running', false, '22222222-2222-4222-8222-222222222222')]));
  assert.equal(result.status, 'ready'); assert.equal(result.activeWorkerCount, 2); assert.equal(result.exitCode, 0);
  assert.match(output[0], /\"status\":\"ready\"/);
});

test('readiness scopes observations to an optional logical worker ID', async () => {
  const result = await main({ DATABASE_URL: 'postgres://unused', VIRGOSCORPIO_HUB_AI_WORKER_READINESS_ID: 'a' },
    { log() {} }, createPoolFactory([worker('b')]));
  assert.equal(result.status, 'not_ready'); assert.equal(result.exitCode, 1);
});

test('readiness fails when workers are absent, stale, failed, or below the expected count', async () => {
  for (const rows of [[], [worker('a', 'running', true)], [worker('a', 'failed')]]) {
    const result = await main({ DATABASE_URL: 'postgres://unused' }, { log() {} }, createPoolFactory(rows));
    assert.equal(result.status, 'not_ready'); assert.equal(result.exitCode, 1);
  }
});

test('readiness fails closed when heartbeat schema is unavailable or results are truncated', async () => {
  await assert.rejects(main({ DATABASE_URL: 'postgres://unused' }, { log() {} }, createPoolFactory([], 0, false)),
    error => error.code === 'ERR_VIRGOSCORPIO_HUB_AI_WORKER_HEARTBEAT_SCHEMA_NOT_READY');
  const result = await main({ DATABASE_URL: 'postgres://unused' }, { log() {} }, createPoolFactory([worker('a')], 501));
  assert.equal(result.status, 'not_ready'); assert.equal(result.exitCode, 1);
});

test('readiness requires a database URL', async () => {
  await assert.rejects(main({}, { log() {} }, () => { throw new Error('pool should not be created'); }),
    error => error.code === 'ERR_VIRGOSCORPIO_HUB_AI_WORKER_READINESS_DATABASE_REQUIRED');
});