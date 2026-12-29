'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  RECONCILE_SQL,
  createAIProviderBudgetEvidenceStore,
  normalizeEvidenceSubmission
} = require('../packages/db/src/ai-provider-budget-evidence-store');

const SITE_ID = '11111111-1111-4111-8111-111111111111';
const TASK_ID = '22222222-2222-4222-8222-222222222222';

function submission(overrides = {}) {
  return {
    taskId: TASK_ID, attempt: 1, siteId: SITE_ID, profileId: 'budget-primary',
    provider: 'openai-compatible', model: 'budget-model', protocol: 'chat-completions',
    operation: 'content_assist', currency: 'USD', providerAccountRef: 'provider-account-test',
    providerEventId: 'provider-event-1', invoiceLineId: null, evidenceType: 'provider_usage_export',
    billingPeriodStart: '2026-12-01', billingPeriodEnd: '2026-12-31',
    evidenceSourceRef: 'https://provider.example/exports/2026-12',
    evidenceRetrievedAt: '2026-12-28T23:00:00.000Z', contentSha256: 'a'.repeat(64),
    inputTokens: 100, outputTokens: 50, cachedInputTokens: 20, ...overrides
  };
}

function poolFixture({ available = true } = {}) {
  const calls = [];
  const pool = {
    calls,
    async query(sql, params) {
      calls.push({ scope: 'pool', sql, params });
      return { rows: [{
        evidence_table: available ? 'ai_provider_budget_usage_evidence_events' : null,
        reconcile_function: available ? 'reconcile_ai_provider_budget_usage_evidence' : null,
        can_execute: available
      }] };
    },
    async connect() {
      return {
        async query(sql, params) {
          calls.push({ scope: 'client', sql, params });
          if (sql === 'COMMIT' || sql === 'BEGIN' || sql === 'ROLLBACK') return { rows: [] };
          return { rows: [{
            event_id: '33333333-3333-4333-8333-333333333333',
            reservation_found: true, outcome: 'reconciled', reservation_status: 'reconciled',
            duplicate: false, estimated_cost_micros: '1200',
            per_task_overrun: true, daily_overrun: false, reason: 'Evidence reconciled.'
          }] };
        },
        release() { calls.push({ scope: 'client', sql: 'RELEASE' }); }
      };
    }
  };
  return pool;
}

test('provider usage evidence store requires complete identity, account correlation and pinned artifact digest', () => {
  assert.equal(normalizeEvidenceSubmission(submission()).taskId, TASK_ID);
  for (const overrides of [
    { providerEventId: null, invoiceLineId: null },
    { providerAccountRef: null },
    { contentSha256: 'z'.repeat(64) },
    { cachedInputTokens: 101 },
    { provider: 'bad provider' },
    { evidenceSourceRef: 'http://provider.example/export' }
  ]) {
    assert.throws(() => normalizeEvidenceSubmission(submission(overrides)));
  }
  assert.match(RECONCILE_SQL, /^SELECT \* FROM public\.reconcile_ai_provider_budget_usage_evidence\(/);
  assert.equal((RECONCILE_SQL.match(/\$\d+/g) || []).length, 21);
});

test('provider usage evidence store checks migration and explicit EXECUTE privilege without table DML', async () => {
  const allowed = poolFixture();
  const store = createAIProviderBudgetEvidenceStore({ pool: allowed });
  assert.equal(await store.isAvailable(), true);
  const denied = createAIProviderBudgetEvidenceStore({ pool: poolFixture({ available: false }) });
  assert.equal(await denied.isAvailable(), false);
  assert.match(allowed.calls[0].sql, /has_function_privilege/);
  assert.doesNotMatch(allowed.calls[0].sql, /INSERT|UPDATE|DELETE/i);
});

test('provider usage evidence store executes one transactional function call with ordered normalized parameters', async () => {
  const pool = poolFixture();
  const store = createAIProviderBudgetEvidenceStore({ pool });
  const result = await store.reconcile(submission());
  assert.equal(result.outcome, 'reconciled');
  assert.equal(result.estimatedCostMicros, '1200');
  const query = pool.calls.find(call => call.scope === 'client' && call.sql === RECONCILE_SQL);
  assert.ok(query);
  assert.equal(query.params.length, 21);
  assert.equal(query.params[17], 'a'.repeat(64));
  assert.deepEqual(pool.calls.filter(call => call.scope === 'client').map(call => call.sql),
    ['BEGIN', RECONCILE_SQL, 'COMMIT', 'RELEASE']);
});
