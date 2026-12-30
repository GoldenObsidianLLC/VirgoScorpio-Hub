'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  SUBMIT_SQL,
  APPROVE_SQL,
  APPLY_SQL,
  createAIProviderBudgetEvidenceStore,
  normalizeEvidenceSubmission,
  normalizeProposalManifest,
  normalizeProposalId,
  normalizeConfirmation
} = require('../packages/db/src/ai-provider-budget-evidence-store');

const SITE_ID = '11111111-1111-4111-8111-111111111111';
const TASK_ID = '22222222-2222-4222-8222-222222222222';
const PROPOSAL_ID = '44444444-4444-4444-8444-444444444444';
const APPROVAL_ID = '55555555-5555-4555-8555-555555555555';

function manifest(overrides = {}) {
  return {
    taskId: TASK_ID, attempt: 1, siteId: SITE_ID, profileId: 'budget-primary',
    provider: 'openai-compatible', model: 'budget-model', protocol: 'chat-completions',
    operation: 'content_assist', currency: 'USD', providerAccountRef: 'provider-account-test',
    providerEventId: 'provider-event-1', invoiceLineId: null, evidenceType: 'provider_usage_export',
    billingPeriodStart: '2026-12-01', billingPeriodEnd: '2026-12-31',
    evidenceSourceRef: 'https://provider.example/exports/2026-12',
    evidenceRetrievedAt: '2026-12-28T23:00:00.000Z', evidenceFile: 'account-1/provider-usage.csv',
    inputTokens: 100, outputTokens: 50, cachedInputTokens: 20, ...overrides
  };
}

function submission(overrides = {}) {
  return {
    ...manifest(),
    contentSha256: 'a'.repeat(64),
    ...overrides
  };
}

function poolFixture({ available = true, action = 'apply', claimsTable = true } = {}) {
  const calls = [];
  const pool = {
    calls,
    async query(sql, params) {
      calls.push({ scope: 'pool', sql, params });
      return { rows: [{
        proposals_table: available ? 'ai_provider_budget_usage_evidence_proposals' : null,
        approvals_table: available ? 'ai_provider_budget_usage_evidence_approvals' : null,
        consumptions_table: available ? 'ai_provider_budget_usage_evidence_consumptions' : null,
        claims_table: available && claimsTable ? 'ai_provider_budget_usage_evidence_application_claims' : null,
        core_function: available ? 'reconcile_ai_provider_budget_usage_evidence' : null,
        submit_function: available ? 'submit_ai_provider_budget_usage_evidence' : null,
        approve_function: available ? 'approve_ai_provider_budget_usage_evidence' : null,
        apply_function: available ? 'apply_ai_provider_budget_usage_evidence_approval' : null,
        can_submit: available && (action === 'submit' || action === 'apply'),
        can_approve: available && action === 'approve',
        can_apply: available && action === 'apply'
      }] };
    },
    async connect() {
      return {
        async query(sql, params) {
          calls.push({ scope: 'client', sql, params });
          if (['COMMIT', 'BEGIN', 'ROLLBACK'].includes(sql)) return { rows: [] };
          if (sql === SUBMIT_SQL) return { rows: [{
            proposal_id: PROPOSAL_ID, task_id: TASK_ID, attempt: 1,
            submitter_id: 'ai_usage_operator', submitted_at: '2026-12-29T12:00:00.000Z'
          }] };
          if (sql === APPROVE_SQL) return { rows: [{
            approval_id: APPROVAL_ID, proposal_id: PROPOSAL_ID, reviewer_id: 'ai_usage_reviewer',
            approved_at: '2026-12-29T12:01:00.000Z', expires_at: '2026-12-29T12:31:00.000Z'
          }] };
          if (sql === APPLY_SQL) return { rows: [{
            proposal_id: PROPOSAL_ID, submitter_id: 'ai_usage_operator', reviewer_id: 'ai_usage_reviewer',
            event_id: '33333333-3333-4333-8333-333333333333',
            reservation_found: true, outcome: 'reconciled', reservation_status: 'reconciled',
            duplicate: false, estimated_cost_micros: '1200',
            per_task_overrun: true, daily_overrun: false, reason: 'Evidence reconciled.'
          }] };
          throw new Error('Unexpected SQL: ' + sql);
        },
        release() { calls.push({ scope: 'client', sql: 'RELEASE' }); }
      };
    }
  };
  return pool;
}

test('provider usage evidence normalizers require complete identity, account correlation and exact manifest keys', () => {
  assert.equal(normalizeEvidenceSubmission(submission()).taskId, TASK_ID);
  assert.equal(normalizeProposalManifest(manifest(), 'a'.repeat(64)).taskId, TASK_ID);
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
  assert.throws(() => normalizeProposalManifest({ ...manifest(), addedField: true }, 'a'.repeat(64)));
  assert.throws(() => normalizeProposalManifest(manifest({ cachedInputTokens: 101 }), 'a'.repeat(64)));
  assert.throws(() => normalizeProposalId('not-a-uuid'));
  assert.throws(() => normalizeConfirmation(TASK_ID, 1001));
});

test('provider evidence store checks action-specific EXECUTE privileges and migration tables without DML', async () => {
  const operator = poolFixture({ action: 'apply' });
  const operatorStore = createAIProviderBudgetEvidenceStore({ pool: operator });
  assert.equal(await operatorStore.isAvailable('submit'), true);
  assert.equal(await operatorStore.isAvailable('apply'), true);
  assert.equal(await operatorStore.isAvailable('approve'), false);

  const reviewer = createAIProviderBudgetEvidenceStore({ pool: poolFixture({ action: 'approve' }) });
  assert.equal(await reviewer.isAvailable('approve'), true);
  assert.equal(await reviewer.isAvailable('submit'), false);

  const denied = createAIProviderBudgetEvidenceStore({ pool: poolFixture({ available: false }) });
  assert.equal(await denied.isAvailable('apply'), false);
  const missingClaimLedger = createAIProviderBudgetEvidenceStore({
    pool: poolFixture({ action: 'submit', claimsTable: false })
  });
  assert.equal(await missingClaimLedger.isAvailable('submit'), false);
  assert.match(operator.calls[0].sql, /has_function_privilege/);
  assert.doesNotMatch(operator.calls[0].sql, /INSERT|UPDATE|DELETE/i);
});

test('provider evidence submit, approve and apply each call one least-privilege function transactionally', async () => {
  const proposalPool = poolFixture({ action: 'submit' });
  const proposalStore = createAIProviderBudgetEvidenceStore({ pool: proposalPool });
  const proposal = await proposalStore.submit({ manifest: manifest(), contentSha256: 'a'.repeat(64) });
  assert.equal(proposal.proposalId, PROPOSAL_ID);
  const submitCall = proposalPool.calls.find(call => call.scope === 'client' && call.sql === SUBMIT_SQL);
  assert.ok(submitCall);
  assert.equal(submitCall.params.length, 2);
  assert.deepEqual(JSON.parse(submitCall.params[0]), manifest());
  assert.equal(submitCall.params[1], 'a'.repeat(64));
  assert.deepEqual(proposalPool.calls.filter(call => call.scope === 'client').map(call => call.sql),
    ['BEGIN', SUBMIT_SQL, 'COMMIT', 'RELEASE']);

  const reviewerPool = poolFixture({ action: 'approve' });
  const reviewerStore = createAIProviderBudgetEvidenceStore({ pool: reviewerPool });
  const approval = await reviewerStore.approve({
    proposalId: PROPOSAL_ID, manifest: manifest(), contentSha256: 'a'.repeat(64)
  });
  assert.equal(approval.approvalId, APPROVAL_ID);
  const approveCall = reviewerPool.calls.find(call => call.scope === 'client' && call.sql === APPROVE_SQL);
  assert.ok(approveCall);
  assert.equal(approveCall.params[0], PROPOSAL_ID);
  assert.deepEqual(JSON.parse(approveCall.params[1]), manifest());
  assert.equal(approveCall.params[2], 'a'.repeat(64));

  const applyPool = poolFixture({ action: 'apply' });
  const applyStore = createAIProviderBudgetEvidenceStore({ pool: applyPool });
  const decision = await applyStore.apply({ proposalId: PROPOSAL_ID, confirmTaskId: TASK_ID, confirmAttempt: 1 });
  assert.equal(decision.outcome, 'reconciled');
  assert.equal(decision.submitterId, 'ai_usage_operator');
  assert.equal(decision.reviewerId, 'ai_usage_reviewer');
  const applyCall = applyPool.calls.find(call => call.scope === 'client' && call.sql === APPLY_SQL);
  assert.ok(applyCall);
  assert.deepEqual(applyCall.params, [PROPOSAL_ID, TASK_ID, 1]);
  assert.deepEqual(applyPool.calls.filter(call => call.scope === 'client').map(call => call.sql),
    ['BEGIN', APPLY_SQL, 'COMMIT', 'RELEASE']);
});
