'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { getWorkerHeartbeatStaleAfterMs, main } = require('../scripts/inspect-ai-task-worker-health');

function createPoolFactory(rows, totalCount = rows.length) {
  return () => ({
    async query(sql) {
      if (sql.includes('to_regclass')) {
        return { rows: [{ heartbeat_table: 'ai_task_worker_heartbeats', heartbeat_columns: true }] };
      }
      if (sql.includes('FROM ai_task_worker_heartbeats')) {
        return { rows: rows.map(row => ({ ...row, total_count: totalCount })) };
      }
      throw new Error('Unexpected health query.');
    },
    async end() {}
  });
}

const worker = (status, stale = false) => ({
  worker_id: 'vsh-ai-test', instance_id: '11111111-1111-4111-8111-111111111111',
  service_version: '0.6.2', status, is_stale: stale,
  started_at: new Date(0), last_seen_at: new Date(1), stopped_at: null
});

test('worker health stale threshold defaults to three heartbeat intervals and accepts explicit override', () => {
  assert.equal(getWorkerHeartbeatStaleAfterMs({}), 90_000);
  assert.equal(getWorkerHeartbeatStaleAfterMs({
    VIRGOSCORPIO_HUB_AI_WORKER_HEARTBEAT_INTERVAL_MS: '10000'
  }), 30_000);
  assert.equal(getWorkerHeartbeatStaleAfterMs({
    VIRGOSCORPIO_HUB_AI_WORKER_HEARTBEAT_INTERVAL_MS: '10000',
    VIRGOSCORPIO_HUB_AI_WORKER_HEARTBEAT_STALE_AFTER_MS: '45000'
  }), 45_000);
  assert.throws(() => getWorkerHeartbeatStaleAfterMs({
    VIRGOSCORPIO_HUB_AI_WORKER_HEARTBEAT_STALE_AFTER_MS: '999'
  }), /between/);
});

test('worker health inspector reports healthy active instances without assuming a replica count', async () => {
  const output = [];
  const result = await main({ DATABASE_URL: 'postgres://unused' }, { log: value => output.push(value) },
    createPoolFactory([worker('running')]));
  assert.equal(result.status, 'ok');
  assert.equal(result.activeWorkerCount, 1);
  assert.equal(result.exitCode, 0);
  assert.match(output[0], /"status": "ok"/);
});

test('worker health inspector reports stale instances as degraded', async () => {
  const result = await main({ DATABASE_URL: 'postgres://unused' }, { log() {} },
    createPoolFactory([worker('running', true)]));
  assert.equal(result.status, 'degraded');
  assert.equal(result.staleWorkerCount, 1);
  assert.equal(result.exitCode, 1);
});

test('worker health inspector reports no running workers as informational', async () => {
  const result = await main({ DATABASE_URL: 'postgres://unused' }, { log() {} }, createPoolFactory([]));
  assert.equal(result.status, 'not_running');
  assert.equal(result.exitCode, 0);
});

test('worker health inspector degrades when the bounded result is truncated', async () => {
  const result = await main({ DATABASE_URL: 'postgres://unused' }, { log() {} },
    createPoolFactory([worker('running')], 501));
  assert.equal(result.truncated, true);
  assert.equal(result.status, 'degraded');
  assert.equal(result.exitCode, 1);
});

test('worker health inspector requires a database URL', async () => {
  await assert.rejects(main({}, { log() {} }, () => { throw new Error('pool should not be created'); }),
    error => error.code === 'ERR_VIRGOSCORPIO_HUB_AI_WORKER_HEALTH_DATABASE_REQUIRED');
});

test('worker health inspector treats failed worker instances as degraded', async () => {
  const result = await main({ DATABASE_URL: 'postgres://unused' }, { log() {} },
    createPoolFactory([worker('failed')]));
  assert.equal(result.status, 'degraded');
  assert.equal(result.failedWorkerCount, 1);
  assert.equal(result.exitCode, 1);
});
