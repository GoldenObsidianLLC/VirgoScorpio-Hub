'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { reserveAIProviderBudget } = require('../packages/db/src/ai-provider-budget-store');

const SITE_ID = '11111111-1111-4111-8111-111111111111';
const TASK_ID = '22222222-2222-4222-8222-222222222222';
const VERIFIED_AT = new Date().toISOString().slice(0, 10);

function reservation(overrides = {}) {
  return {
    siteId: SITE_ID, taskId: TASK_ID, attempt: 1, profileId: 'gateway-primary',
    provider: 'openai-compatible', model: 'pinned-model', protocol: 'chat-completions',
    operation: 'content_assist', currency: 'USD', reservedCostMicros: '100',
    maxCostPerTaskMicros: '1000', maxCostPerSiteDayMicros: '1000',
    providerAccountRef: 'provider-account-test', pricingVersion: 1,
    pricingVerifiedAt: VERIFIED_AT, pricingSourceUrl: 'https://provider.example/pricing',
    inputRateMicros: '150000', outputRateMicros: '600000', cachedInputRateMicros: '250000',
    ...overrides
  };
}

function queryable(existing = null) {
  const calls = [];
  return {
    calls,
    async query(sql, params = []) {
      calls.push({ sql, params });
      if (sql.includes('FROM ai_provider_budget_daily') && sql.includes('FOR UPDATE')) return { rows: [{
        site_id: SITE_ID, usage_date: VERIFIED_AT, currency: 'USD',
        daily_limit_micros: '1000', reserved_cost_micros: '0', actual_cost_micros: '0'
      }] };
      if (sql.includes('FROM ai_provider_budget_reservations WHERE task_id=$1 AND attempt=$2')) {
        return { rows: existing ? [existing] : [] };
      }
      if (sql.includes('FROM ai_provider_budget_reservations WHERE task_id=$1 FOR UPDATE')) return { rows: [] };
      if (sql.startsWith('INSERT INTO ai_provider_budget_reservations')) return { rows: [{ task_id: TASK_ID }] };
      return { rows: [] };
    }
  };
}

function existingReservation(overrides = {}) {
  return {
    site_id: SITE_ID, usage_date: VERIFIED_AT, profile_id: 'gateway-primary',
    provider: 'openai-compatible', model: 'pinned-model', protocol: 'chat-completions',
    operation: 'content_assist', currency: 'USD', reserved_cost_micros: '100',
    max_cost_per_task_micros: '1000', max_cost_per_site_day_micros: '1000', status: 'quarantined',
    actual_cost_micros: null, provider_account_ref: 'provider-account-test', pricing_version: 1,
    pricing_verified_at: VERIFIED_AT, pricing_source_url: 'https://provider.example/pricing',
    input_rate_micros: '150000', output_rate_micros: '600000', cached_input_rate_micros: '250000',
    ...overrides
  };
}

test('budget reservation persists the exact pricing and provider account snapshot', async () => {
  const db = queryable();
  const result = await reserveAIProviderBudget(db, reservation());
  assert.equal(result.inserted, true);
  assert.equal(result.dispatchAllowed, true);
  const insert = db.calls.find(call => call.sql.startsWith('INSERT INTO ai_provider_budget_reservations'));
  assert.ok(insert);
  assert.match(insert.sql, /provider_account_ref,pricing_version,pricing_verified_at,pricing_source_url/);
  assert.match(insert.sql, /input_rate_micros,output_rate_micros,cached_input_rate_micros,status/);
  assert.deepEqual(insert.params.slice(13), [
    'provider-account-test', 1, VERIFIED_AT, 'https://provider.example/pricing',
    '150000', '600000', '250000'
  ]);
});

test('budget reservation rejects malformed or missing pricing snapshots before database access', async () => {
  for (const overrides of [
    { pricingVersion: undefined },
    { pricingVerifiedAt: '2026-02-30' },
    { pricingSourceUrl: 'http://provider.example/pricing' },
    { inputRateMicros: '-1' },
    { outputRateMicros: '1e6' },
  ]) {
    const db = queryable();
    await assert.rejects(reserveAIProviderBudget(db, reservation(overrides)), TypeError);
    assert.equal(db.calls.length, 0);
  }
});

test('reservation idempotency compares the pinned pricing/account snapshot and never redispatches', async () => {
  const db = queryable(existingReservation());
  const result = await reserveAIProviderBudget(db, reservation());
  assert.equal(result.inserted, false);
  assert.equal(result.dispatchAllowed, false);
  assert.equal(db.calls.some(call => call.sql.startsWith('INSERT INTO ai_provider_budget_reservations')), false);

  const conflictDb = queryable(existingReservation({ input_rate_micros: '150001' }));
  await assert.rejects(reserveAIProviderBudget(conflictDb, reservation()), error =>
    error.code === 'ERR_VIRGOSCORPIO_HUB_AI_BUDGET_RESERVATION_CONFLICT' && error.statusCode === 409);
});
