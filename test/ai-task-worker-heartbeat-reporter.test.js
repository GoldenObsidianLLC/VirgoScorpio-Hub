'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createAIWorkerHeartbeatReporter } = require('../apps/worker/src/ai-task-worker-heartbeat');

function createHarness() {
  const writes = [];
  const events = [];
  const failures = new Set();
  let timerCallback;
  const reporter = createAIWorkerHeartbeatReporter({
    store: { async upsert(record) {
      writes.push(record);
      if (failures.has(record.status)) throw Object.assign(new Error('database unavailable'), { code: '08006' });
      return record;
    } },
    workerId: 'vsh-ai-unit',
    instanceId: '11111111-1111-4111-8111-111111111111',
    serviceVersion: '0.6.2',
    intervalMs: 1_000,
    logger: { emit(...args) { events.push(args); } },
    setIntervalFn(callback) { timerCallback = callback; return { unref() {} }; },
    clearIntervalFn() {}
  });
  return {
    reporter, writes, events,
    failStatus: status => failures.add(status),
    tickTimer: () => timerCallback?.()
  };
}

test('AI worker heartbeat reporter registers starting/running states and stops cleanly', async () => {
  const { reporter, writes } = createHarness();
  await reporter.start();
  assert.deepEqual(writes.map(row => row.status), ['starting', 'running']);
  assert.equal(reporter.status, 'running');
  await reporter.setStatus('draining');
  await reporter.stop('stopped');
  assert.deepEqual(writes.map(row => row.status), ['starting', 'running', 'draining', 'stopped']);
});

test('AI worker heartbeat reporter records failed termination', async () => {
  const { reporter, writes } = createHarness();
  await reporter.start();
  await reporter.stop('failed');
  assert.equal(writes.at(-1).status, 'failed');
});

test('AI worker heartbeat reporter logs periodic persistence failures without throwing', async () => {
  const { reporter, events, failStatus, tickTimer } = createHarness();
  await reporter.start();
  failStatus('running');
  tickTimer();
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(events.some(event => event[1] === 'virgoscorpio_hub.ai_worker.heartbeat_failed'));
  await reporter.stop('stopped');
});

test('AI worker heartbeat reporter validates interval and lifecycle transitions', async () => {
  const { reporter } = createHarness();
  await assert.rejects(reporter.setStatus('paused'), /Unsupported/);
  assert.throws(() => createAIWorkerHeartbeatReporter({
    store: { async upsert() {} }, workerId: 'worker',
    instanceId: '11111111-1111-4111-8111-111111111111', serviceVersion: '0.6.2',
    intervalMs: 999, logger: { emit() {} }
  }), /interval/);
});

test('AI worker heartbeat reporter fails closed when initial heartbeat persistence is unavailable', async () => {
  const { reporter, failStatus, writes } = createHarness();
  failStatus('starting');
  await assert.rejects(reporter.start(), /database unavailable/);
  assert.deepEqual(writes.map(row => row.status), ['starting']);
});
