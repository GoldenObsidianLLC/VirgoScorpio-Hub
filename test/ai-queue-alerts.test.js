'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createAIQueueAlertEvaluator, getAIQueueAlertConfig, createAITaskQueueMonitor
} = require('../packages/observability/src/ai-queue-metrics');

test('alert thresholds are disabled unless explicitly configured', () => {
  assert.deepEqual(getAIQueueAlertConfig({}), {
    pending: null, oldest_pending_age_seconds: null, failed_last_24h: null, cooldownMs: 300_000
  });
  assert.deepEqual(getAIQueueAlertConfig({
    VIRGOSCORPIO_HUB_AI_QUEUE_ALERT_PENDING_THRESHOLD: '25',
    VIRGOSCORPIO_HUB_AI_QUEUE_ALERT_OLDEST_PENDING_AGE_SECONDS: '120',
    VIRGOSCORPIO_HUB_AI_QUEUE_ALERT_FAILED_LAST_24H_THRESHOLD: '4',
    VIRGOSCORPIO_HUB_AI_QUEUE_ALERT_COOLDOWN_MS: '60000'
  }), { pending: 25, oldest_pending_age_seconds: 120, failed_last_24h: 4, cooldownMs: 60_000 });
});

test('alert configuration rejects malformed and unbounded thresholds', () => {
  for (const value of ['0', '-1', '1.5', 'not-a-number', '1000001']) {
    assert.throws(() => getAIQueueAlertConfig({
      VIRGOSCORPIO_HUB_AI_QUEUE_ALERT_PENDING_THRESHOLD: value
    }), RangeError);
  }
  assert.throws(() => getAIQueueAlertConfig({
    VIRGOSCORPIO_HUB_AI_QUEUE_ALERT_COOLDOWN_MS: '86400001'
  }), RangeError);
});

test('alert evaluator emits threshold crossings, applies cooldown, and reports recovery', () => {
  let now = 10_000;
  const records = [];
  const logger = { emit(level, event, fields) { records.push({ level, event, fields }); } };
  const evaluator = createAIQueueAlertEvaluator({
    alertConfig: { pending: 10, oldest_pending_age_seconds: null, failed_last_24h: 2, cooldownMs: 5_000 },
    clock: () => now
  });
  const snapshot = (pending, failedLast24h = 0) => ({ pending, failedLast24h });
  assert.deepEqual(evaluator.evaluate(snapshot(10), logger), ['pending']);
  assert.equal(records[0].event, 'virgoscorpio_hub.ai_queue.alert_triggered');
  assert.deepEqual(records[0].fields, {
    component: 'ai', operation: 'queue_alert', signal: 'pending',
    observed: 10, threshold: 10, cooldownMs: 5_000, outcome: 'alert'
  });
  now += 4_999;
  assert.deepEqual(evaluator.evaluate(snapshot(12), logger), []);
  now += 1;
  assert.deepEqual(evaluator.evaluate(snapshot(12, 2), logger), ['pending', 'failed_last_24h']);
  assert.equal(records.filter(record => record.event.endsWith('alert_triggered')).length, 3);
  now += 1;
  assert.deepEqual(evaluator.evaluate(snapshot(0, 0), logger), ['pending:recovered', 'failed_last_24h:recovered']);
  assert.equal(records.filter(record => record.event.endsWith('alert_recovered')).length, 2);
});

test('queue monitor evaluates configured alerts from the same bounded snapshot', async () => {
  const records = [];
  const monitor = createAITaskQueueMonitor({
    alertConfig: { pending: 3, oldest_pending_age_seconds: 60, failed_last_24h: null, cooldownMs: 30_000 },
    clock: () => 1_000
  });
  const snapshot = await monitor.sample({
    pool: { query: async () => ({ rows: [{ pending: '3', processing: '1', failed_last_24h: '0', oldest_pending_age_seconds: '75' }] }) },
    logger: { emit(level, event, fields) { records.push({ level, event, fields }); } }
  });
  assert.equal(snapshot.pending, 3);
  assert.deepEqual(records.filter(record => record.event.endsWith('alert_triggered')).map(record => record.fields.signal),
    ['pending', 'oldest_pending_age_seconds']);
});

test('alert evaluator validates direct configuration and clock output', () => {
  assert.throws(() => createAIQueueAlertEvaluator({ alertConfig: { pending: 0 } }), RangeError);
  const evaluator = createAIQueueAlertEvaluator({ clock: () => Number.NaN });
  assert.throws(() => evaluator.evaluate({ pending: 0 }, { emit() {} }), /finite number/);
});