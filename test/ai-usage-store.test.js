'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const {
  recordAIProviderExecution,
  normalizeReportedUsage,
  assertAIProviderUsageSchemaAvailable
} = require('../packages/db/src/ai-usage-store');

const SITE_ID = '11111111-1111-4111-8111-111111111111';
const ACTOR_ID = '22222222-2222-4222-8222-222222222222';
const TASK_ID = '33333333-3333-4333-8333-333333333333';
const REQUEST_ID = '44444444-4444-4444-8444-444444444444';

function queryable({ insertRows = [{ id: 'audit-row-1' }], taskDate = '2026-12-24' } = {}) {
  const calls = [];
  return {
    calls,
    async query(sql, values = []) {
      calls.push({ sql, values });
      if (sql.includes('SELECT created_at::date::text')) return { rows: taskDate ? [{ usage_date: taskDate }] : [] };
      if (sql.includes('INSERT INTO ai_run_audit')) return { rows: insertRows };
      if (sql.includes('INSERT INTO ai_usage_daily')) return { rows: [] };
      throw new Error('Unexpected SQL in AI usage-store test: ' + sql);
    }
  };
}

const event = {
  siteId: SITE_ID,
  actorId: ACTOR_ID,
  requestId: REQUEST_ID,
  taskId: TASK_ID,
  attempt: 2,
  provider: 'openai-compatible',
  model: 'deployment/model-v1',
  profileId: 'primary-prod',
  protocol: 'openai-responses',
  action: 'page_draft',
  status: 'succeeded',
  providerOutcome: 'succeeded',
  latencyMs: 1200,
  inputChars: 300,
  outputChars: 800,
  usage: {
    inputTokens: 90,
    outputTokens: 40,
    totalTokens: 130,
    cachedInputTokens: 12,
    reasoningTokens: 8,
    toolUseTokens: 0,
    rawResponse: 'must-not-be-stored'
  }
};

test('provider execution persistence stores bounded reported usage and aggregates by admission date', async () => {
  const db = queryable();
  const result = await recordAIProviderExecution(db, event);
  assert.equal(result.inserted, true);
  assert.equal(result.usageReported, true);
  assert.equal(result.usageDate, '2026-12-24');
  assert.equal(db.calls.length, 3);
  assert.match(db.calls[0].sql, /SELECT created_at::date/);
  assert.match(db.calls[1].sql, /INSERT INTO ai_run_audit/);
  assert.match(db.calls[1].sql, /reported_input_tokens/);
  assert.equal(db.calls[1].values[0], SITE_ID);
  assert.equal(db.calls[1].values[10], REQUEST_ID);
  assert.equal(db.calls[1].values[11], TASK_ID);
  assert.equal(db.calls[1].values[12], 2);
  assert.equal(db.calls[1].values[13], 'succeeded');
  assert.equal(db.calls[1].values[16], true);
  assert.deepEqual(db.calls[1].values.slice(17), [90, 40, 130, 12, 8, 0]);
  assert.match(db.calls[2].sql, /ON CONFLICT \(site_id, usage_date\) DO UPDATE/);
  assert.deepEqual(db.calls[2].values, [SITE_ID, '2026-12-24', 90, 40, 130, 12, 8, 0]);
  assert.equal(JSON.stringify(db.calls).includes('must-not-be-stored'), false);
});

test('provider execution persistence is idempotent for the same durable task attempt', async () => {
  const db = queryable({ insertRows: [] });
  const result = await recordAIProviderExecution(db, event);
  assert.equal(result.inserted, false);
  assert.equal(db.calls.length, 2);
  assert.match(db.calls[0].sql, /SELECT created_at::date/);
  assert.equal(db.calls.some(call => call.sql.includes('INSERT INTO ai_usage_daily')), false);
});

test('provider execution without reported usage never invents token counts or daily totals', async () => {
  const db = queryable();
  const result = await recordAIProviderExecution(db, { ...event, providerOutcome: 'unknown', usage: null });
  assert.equal(result.usageReported, false);
  assert.equal(db.calls.length, 1);
  assert.equal(db.calls[0].values[13], 'unknown');
  assert.equal(db.calls[0].values[16], false);
  assert.deepEqual(db.calls[0].values.slice(17), [null, null, null, null, null, null]);
});

test('reported usage rejects invalid counts without deriving a total', async () => {
  assert.deepEqual(normalizeReportedUsage({
    inputTokens: 10,
    outputTokens: '5',
    totalTokens: null,
    cachedInputTokens: -1
  }), {
    inputTokens: 10,
    outputTokens: null,
    totalTokens: null,
    cachedInputTokens: null,
    reasoningTokens: null,
    toolUseTokens: null
  });
  const db = queryable();
  await recordAIProviderExecution(db, {
    ...event,
    taskId: null,
    usageDate: '2026-12-24',
    usage: { inputTokens: 10, outputTokens: '5' }
  });
  assert.deepEqual(db.calls[1].values, [SITE_ID, '2026-12-24', 10, 0, 0, 0, 0, 0]);
});

test('provider execution rejects invalid identity, status, dates, and unbounded counters before database writes', async () => {
  const db = queryable();
  await assert.rejects(recordAIProviderExecution(db, { ...event, siteId: 'not-a-uuid' }), /siteId must be a UUID/);
  await assert.rejects(recordAIProviderExecution(db, { ...event, status: 'unknown' }), /status must be succeeded/);
  await assert.rejects(recordAIProviderExecution(db, { ...event, usageDate: '2026-02-30' }), /valid calendar date/);
  await assert.rejects(recordAIProviderExecution(db, { ...event, inputChars: Number.MAX_SAFE_INTEGER }), /inputChars is outside/);
  assert.equal(db.calls.length, 0);
});

test('provider usage schema readiness requires all additive audit and daily aggregate columns', async () => {
  let calls = 0;
  const ready = await assertAIProviderUsageSchemaAvailable({
    async query(sql, values) {
      calls += 1;
      assert.match(sql, /information_schema\.columns/);
      assert.equal(values[0].length, 13);
      assert.equal(values[1].length, 7);
      return { rows: [{ audit_columns: '13', daily_columns: '7', task_attempt_index: true }] };
    }
  });
  assert.equal(ready, true);
  assert.equal(calls, 1);

  await assert.rejects(() => assertAIProviderUsageSchemaAvailable({
    async query() { return { rows: [{ audit_columns: '11', daily_columns: '7', task_attempt_index: true }] }; }
  }), { code: 'ERR_VIRGOSCORPIO_HUB_AI_USAGE_SCHEMA_NOT_READY' });
});

test('provider usage migration is additive, constrained, and idempotent', () => {
  const sql = readFileSync(path.join(__dirname, '../database/migrations/0030_ai_provider_usage_reporting.sql'), 'utf8');
  assert.match(sql, /ADD COLUMN IF NOT EXISTS request_id uuid/);
  assert.match(sql, /task_id uuid REFERENCES ai_tasks\(id\) ON DELETE SET NULL/);
  assert.match(sql, /provider_outcome IN \('unknown', 'succeeded'\)/);
  assert.match(sql, /reported_input_tokens bigint/);
  assert.match(sql, /usage_reported_calls bigint NOT NULL DEFAULT 0/);
  assert.match(sql, /CHECK \([\s\S]*reported_input_tokens IS NULL OR reported_input_tokens >= 0/);
  assert.match(sql, /CREATE UNIQUE INDEX IF NOT EXISTS ai_run_audit_task_attempt_uidx/);
  assert.match(sql, /ON ai_run_audit\(task_id, attempt\)\s+WHERE task_id IS NOT NULL/);
  assert.doesNotMatch(sql, /\bDROP\s+(?:TABLE|COLUMN|INDEX)\b/i);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS/g);
});
