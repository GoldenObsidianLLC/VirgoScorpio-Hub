'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const {
  DATABASE_URL_ENV,
  REVIEW_DATABASE_URL_ENV,
  EVIDENCE_ROOT_ENV,
  MAX_MANIFEST_BYTES,
  parseCommand,
  normalizeManifest,
  loadManifest,
  hashEvidenceArtifact,
  main
} = require('../scripts/reconcile-ai-provider-usage');
const {
  SUBMIT_SQL,
  APPROVE_SQL,
  APPLY_SQL
} = require('../packages/db/src/ai-provider-budget-evidence-store');

const TASK_ID = '22222222-2222-4222-8222-222222222222';
const SITE_ID = '11111111-1111-4111-8111-111111111111';
const PROPOSAL_ID = '44444444-4444-4444-8444-444444444444';
const OPERATOR_URL = 'postgresql://usage_operator:secret@127.0.0.1:5432/virgoscorpio_hub';
const REVIEWER_URL = 'postgresql://usage_reviewer:secret@127.0.0.1:5432/virgoscorpio_hub';

function manifest(overrides = {}) {
  return {
    taskId: TASK_ID,
    attempt: 1,
    siteId: SITE_ID,
    profileId: 'budget-primary',
    provider: 'openai-compatible',
    model: 'budget-model',
    protocol: 'chat-completions',
    operation: 'content_assist',
    currency: 'USD',
    providerAccountRef: 'provider-account-test',
    providerEventId: 'provider-event-1',
    invoiceLineId: null,
    evidenceType: 'provider_usage_export',
    billingPeriodStart: '2026-12-01',
    billingPeriodEnd: '2026-12-31',
    evidenceSourceRef: 'https://provider.example/exports/2026-12',
    evidenceRetrievedAt: '2026-12-28T23:00:00.000Z',
    evidenceFile: 'account-1/provider-usage.csv',
    inputTokens: 100,
    outputTokens: 50,
    cachedInputTokens: 20,
    ...overrides
  };
}

async function fixture(overrides = {}) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'vs-hub-ai-usage-'));
  const root = path.join(directory, 'evidence');
  await fs.mkdir(path.join(root, 'account-1'), { recursive: true });
  const evidenceBytes = Buffer.from('provider_event_id,input_tokens,output_tokens,cached_input_tokens\nprovider-event-1,100,50,20\n');
  await fs.writeFile(path.join(root, 'account-1', 'provider-usage.csv'), evidenceBytes);
  const value = manifest(overrides);
  const manifestPath = path.join(directory, 'evidence-manifest.json');
  await fs.writeFile(manifestPath, JSON.stringify(value), { mode: 0o600 });
  return { directory, root, manifestPath, evidenceBytes, value };
}

function fakePoolFactory({ outcome = 'reconciled', canExecute = true } = {}) {
  const state = { poolOptions: null, poolConfig: null, queries: [], transactions: [], ended: false, released: false };
  const decisions = {
    submit: {
      proposal_id: PROPOSAL_ID, task_id: TASK_ID, attempt: 1,
      submitter_id: 'ai_usage_operator', submitted_at: '2026-12-29T12:00:00.000Z'
    },
    approve: {
      approval_id: '55555555-5555-4555-8555-555555555555',
      proposal_id: PROPOSAL_ID, reviewer_id: 'ai_usage_reviewer',
      approved_at: '2026-12-29T12:01:00.000Z', expires_at: '2026-12-29T12:31:00.000Z'
    },
    apply: {
      proposal_id: PROPOSAL_ID, submitter_id: 'ai_usage_operator', reviewer_id: 'ai_usage_reviewer',
      event_id: '33333333-3333-4333-8333-333333333333',
      reservation_found: true, outcome,
      reservation_status: outcome === 'reconciled' ? 'reconciled' : 'quarantined',
      duplicate: outcome === 'duplicate', estimated_cost_micros: '1200',
      per_task_overrun: true, daily_overrun: true, reason: 'Evidence decision recorded.'
    }
  };
  const pool = {
    async query(sql, params) {
      state.queries.push({ sql, params });
      assert.match(sql, /to_regclass/);
      assert.match(sql, /has_function_privilege/);
      return { rows: [{
        proposals_table: 'ai_provider_budget_usage_evidence_proposals',
        approvals_table: 'ai_provider_budget_usage_evidence_approvals',
        consumptions_table: 'ai_provider_budget_usage_evidence_consumptions',
        claims_table: 'ai_provider_budget_usage_evidence_application_claims',
        core_function: 'reconcile_ai_provider_budget_usage_evidence',
        submit_function: 'submit_ai_provider_budget_usage_evidence',
        approve_function: 'approve_ai_provider_budget_usage_evidence',
        apply_function: 'apply_ai_provider_budget_usage_evidence_approval',
        can_submit: canExecute,
        can_approve: canExecute,
        can_apply: canExecute
      }] };
    },
    async connect() {
      return {
        async query(sql, params) {
          state.transactions.push(sql);
          const action = sql === SUBMIT_SQL ? 'submit'
            : sql === APPROVE_SQL ? 'approve'
              : sql === APPLY_SQL ? 'apply' : null;
          if (!action) {
            if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql)) return { rows: [] };
            throw new Error('Unexpected SQL: ' + sql);
          }
          state.queries.push({ sql, params });
          return { rows: [decisions[action]] };
        },
        release() { state.released = true; }
      };
    },
    async end() { state.ended = true; }
  };
  const factory = (options, poolConfig) => {
    state.poolOptions = options;
    state.poolConfig = poolConfig;
    return pool;
  };
  return { factory, state };
}

test('operator evidence CLI accepts only explicit submit, approve and apply arguments', () => {
  assert.deepEqual(parseCommand([
    'submit', '--manifest', 'evidence.json', '--confirm-task', TASK_ID, '--confirm-attempt', '1'
  ]), {
    action: 'submit', proposalId: null, manifestPath: 'evidence.json',
    confirmTaskId: TASK_ID, confirmAttempt: 1
  });
  assert.deepEqual(parseCommand([
    'approve', '--proposal', PROPOSAL_ID, '--manifest', 'evidence.json',
    '--confirm-task', TASK_ID, '--confirm-attempt', '1'
  ]), {
    action: 'approve', proposalId: PROPOSAL_ID, manifestPath: 'evidence.json',
    confirmTaskId: TASK_ID, confirmAttempt: 1
  });
  assert.deepEqual(parseCommand([
    'apply', '--proposal', PROPOSAL_ID, '--confirm-task', TASK_ID, '--confirm-attempt', '1000'
  ]), {
    action: 'apply', proposalId: PROPOSAL_ID, manifestPath: null,
    confirmTaskId: TASK_ID, confirmAttempt: 1000
  });
  for (const argv of [
    [], ['status'], ['apply'], ['submit'], ['submit', '--manifest', 'x'],
    ['submit', '--manifest', 'x', '--confirm-task', TASK_ID],
    ['submit', '--manifest', 'x', '--confirm-task', TASK_ID, '--confirm-attempt', '0'],
    ['submit', '--manifest', 'a', '--manifest', 'b', '--confirm-task', TASK_ID, '--confirm-attempt', '1'],
    ['submit', '--manifest', 'a', '--confirm-task', TASK_ID, '--confirm-attempt', '1', '--proposal', PROPOSAL_ID],
    ['approve', '--proposal', PROPOSAL_ID, '--manifest', 'x', '--confirm-task', TASK_ID, '--confirm-attempt', '1001'],
    ['approve', '--manifest', 'x', '--confirm-task', TASK_ID, '--confirm-attempt', '1'],
    ['approve', '--proposal', 'not-a-uuid', '--manifest', 'x', '--confirm-task', TASK_ID, '--confirm-attempt', '1'],
    ['apply', '--proposal', PROPOSAL_ID, '--manifest', 'x', '--confirm-task', TASK_ID, '--confirm-attempt', '1'],
    ['apply', '--proposal', PROPOSAL_ID, '--confirm-task', TASK_ID, '--confirm-attempt', '1', '--force', 'true']
  ]) {
    assert.throws(() => parseCommand(argv), error =>
      error.code === 'ERR_VIRGOSCORPIO_HUB_AI_USAGE_RECONCILIATION_USAGE');
  }
});

test('operator usage manifest requires exact identity, authoritative record reference and complete counters', () => {
  assert.equal(normalizeManifest(manifest()).taskId, TASK_ID);
  for (const overrides of [
    { unrecognized: true },
    { providerEventId: null, invoiceLineId: null },
    { providerAccountRef: 'contains spaces' },
    { billingPeriodStart: '2026-02-30' },
    { billingPeriodEnd: '2026-11-30' },
    { cachedInputTokens: 101 },
    { inputTokens: null },
    { evidenceRetrievedAt: '2027-01-01T00:00:00.000Z' },
    { evidenceFile: '../outside.csv' },
    { evidenceFile: 'C:/outside.csv' }
  ]) {
    assert.throws(() => normalizeManifest(manifest(overrides)));
  }
});

test('operator usage manifest rejects duplicate JSON keys before normalization', async () => {
  const data = await fixture();
  try {
    const json = JSON.stringify(data.value);
    const duplicated = json.replace('"taskId":"' + TASK_ID + '",', '"taskId":"' + TASK_ID + '","taskId":"' + TASK_ID + '",');
    assert.notEqual(duplicated, json);
    await fs.writeFile(data.manifestPath, duplicated);
    await assert.rejects(loadManifest(data.manifestPath), error =>
      error.code === 'ERR_VIRGOSCORPIO_HUB_AI_USAGE_RECONCILIATION_MANIFEST');
  } finally {
    await fs.rm(data.directory, { recursive: true, force: true });
  }
});

test('operator manifest reads are descriptor-bound and reject non-regular or oversized files', async () => {
  const data = await fixture();
  try {
    const loaded = await loadManifest(data.manifestPath);
    assert.equal(loaded.taskId, TASK_ID);
    const oversizedPath = path.join(data.directory, 'oversized-manifest.json');
    await fs.writeFile(oversizedPath, Buffer.alloc(MAX_MANIFEST_BYTES + 1, 0x20));
    await assert.rejects(loadManifest(oversizedPath), error =>
      error.code === 'ERR_VIRGOSCORPIO_HUB_AI_USAGE_RECONCILIATION_FILE');
    const directoryPath = path.join(data.directory, 'manifest-directory');
    await fs.mkdir(directoryPath);
    await assert.rejects(loadManifest(directoryPath), error =>
      error.code === 'ERR_VIRGOSCORPIO_HUB_AI_USAGE_RECONCILIATION_FILE');
  } finally {
    await fs.rm(data.directory, { recursive: true, force: true });
  }
});

test('operator usage manifest rejects symlink aliases', async t => {
  const data = await fixture();
  try {
    const symlinkPath = path.join(data.directory, 'manifest-link.json');
    try {
      await fs.symlink(data.manifestPath, symlinkPath, 'file');
    } catch (error) {
      if (process.platform === 'win32') {
        t.skip('The current Windows account does not permit creating symlink fixtures.');
        return;
      }
      throw error;
    }
    await assert.rejects(loadManifest(symlinkPath), error =>
      error.code === 'ERR_VIRGOSCORPIO_HUB_AI_USAGE_RECONCILIATION_FILE');
  } finally {
    await fs.rm(data.directory, { recursive: true, force: true });
  }
});

test('evidence artifact hashing is bounded to the configured root and hashes exact file bytes', async () => {
  const data = await fixture();
  try {
    const result = await hashEvidenceArtifact(data.root, data.value.evidenceFile);
    assert.equal(result.bytes, data.evidenceBytes.length);
    assert.equal(result.contentSha256, createHash('sha256').update(data.evidenceBytes).digest('hex'));
    await assert.rejects(hashEvidenceArtifact(data.root, '../evidence-manifest.json'), error =>
      error.code === 'ERR_VIRGOSCORPIO_HUB_AI_USAGE_RECONCILIATION_PATH');
    await assert.rejects(hashEvidenceArtifact(data.root, 'missing.csv'), error =>
      error.code === 'ERR_VIRGOSCORPIO_HUB_AI_USAGE_RECONCILIATION_FILE');
    await assert.rejects(hashEvidenceArtifact(data.root, 'account-1'), error =>
      error.code === 'ERR_VIRGOSCORPIO_HUB_AI_USAGE_RECONCILIATION_FILE');

    const symlinkPath = path.join(data.root, 'account-1', 'provider-usage-link.csv');
    await fs.symlink(path.join(data.root, 'account-1', 'provider-usage.csv'), symlinkPath, 'file');
    await assert.rejects(hashEvidenceArtifact(data.root, 'account-1/provider-usage-link.csv'), error =>
      error.code === 'ERR_VIRGOSCORPIO_HUB_AI_USAGE_RECONCILIATION_FILE');
  } finally {
    await fs.rm(data.directory, { recursive: true, force: true });
  }
});

test('operator and reviewer CLIs require their own database URLs and never fall back to API/worker DATABASE_URL', async t => {
  let poolCreated = false;
  const poolFactory = () => { poolCreated = true; };
  await assert.rejects(main(
    ['submit', '--manifest', 'evidence.json', '--confirm-task', TASK_ID, '--confirm-attempt', '1'],
    { DATABASE_URL: OPERATOR_URL }, poolFactory
  ), error => error.code === 'ERR_VIRGOSCORPIO_HUB_AI_USAGE_RECONCILIATION_DATABASE_REQUIRED');
  await assert.rejects(main(
    ['approve', '--proposal', PROPOSAL_ID, '--manifest', 'evidence.json',
      '--confirm-task', TASK_ID, '--confirm-attempt', '1'],
    { [DATABASE_URL_ENV]: OPERATOR_URL }, poolFactory
  ), error => error.code === 'ERR_VIRGOSCORPIO_HUB_AI_USAGE_RECONCILIATION_DATABASE_REQUIRED');
  await assert.rejects(main(
    ['apply', '--proposal', PROPOSAL_ID, '--confirm-task', TASK_ID, '--confirm-attempt', '1'],
    { DATABASE_URL: OPERATOR_URL }, poolFactory
  ), error => error.code === 'ERR_VIRGOSCORPIO_HUB_AI_USAGE_RECONCILIATION_DATABASE_REQUIRED');
  assert.equal(poolCreated, false);
  assert.equal(DATABASE_URL_ENV, 'VIRGOSCORPIO_HUB_AI_USAGE_RECONCILIATION_DATABASE_URL');
  assert.equal(REVIEW_DATABASE_URL_ENV, 'VIRGOSCORPIO_HUB_AI_USAGE_REVIEW_DATABASE_URL');
  assert.equal(EVIDENCE_ROOT_ENV, 'VIRGOSCORPIO_HUB_AI_USAGE_EVIDENCE_ROOT');
  assert.equal(t.name, 'operator and reviewer CLIs require their own database URLs and never fall back to API/worker DATABASE_URL');
});

test('submit stage stores an immutable proposal through the operator-only database function', async () => {
  const data = await fixture();
  const fake = fakePoolFactory();
  const logged = [];
  try {
    const output = await main([
      'submit', '--manifest', data.manifestPath, '--confirm-task', TASK_ID, '--confirm-attempt', '1'
    ], {
      DATABASE_URL: 'postgresql://application:wrong@127.0.0.1:5432/hub',
      [DATABASE_URL_ENV]: OPERATOR_URL,
      [EVIDENCE_ROOT_ENV]: data.root,
      DATABASE_POOL_MAX: '20'
    }, fake.factory, { log: value => logged.push(value) });
    assert.equal(output.action, 'submit');
    assert.equal(output.proposal.proposalId, PROPOSAL_ID);
    assert.equal(output.evidenceBytes, data.evidenceBytes.length);
    assert.equal(output.evidenceSha256, createHash('sha256').update(data.evidenceBytes).digest('hex'));
    assert.equal(fake.state.poolOptions.DATABASE_URL, OPERATOR_URL);
    assert.equal(fake.state.poolOptions.DATABASE_POOL_MAX, '1');
    assert.deepEqual(fake.state.poolConfig, { applicationName: 'virgoscorpio-hub-ai-usage-reconciliation' });
    assert.equal(fake.state.queries.length, 2);
    assert.match(fake.state.transactions[1], /^SELECT \* FROM public\.submit_ai_provider_budget_usage_evidence\(/);
    assert.equal(fake.state.queries[1].params[1], output.evidenceSha256);
    assert.deepEqual(fake.state.transactions, ['BEGIN', fake.state.transactions[1], 'COMMIT']);
    assert.equal(fake.state.released, true);
    assert.equal(fake.state.ended, true);
    assert.equal(logged.length, 1);
    assert.equal(logged[0].includes(OPERATOR_URL), false);
    assert.equal(logged[0].includes('provider-usage.csv'), false);
  } finally {
    await fs.rm(data.directory, { recursive: true, force: true });
  }
});

test('review stage uses a separate reviewer URL and re-verifies the exact manifest and artifact digest', async () => {
  const data = await fixture();
  const fake = fakePoolFactory();
  try {
    const output = await main([
      'approve', '--proposal', PROPOSAL_ID, '--manifest', data.manifestPath,
      '--confirm-task', TASK_ID, '--confirm-attempt', '1'
    ], {
      [REVIEW_DATABASE_URL_ENV]: REVIEWER_URL,
      [EVIDENCE_ROOT_ENV]: data.root
    }, fake.factory, { log() {} });
    assert.equal(output.action, 'approve');
    assert.equal(output.approval.approvalId, '55555555-5555-4555-8555-555555555555');
    assert.equal(output.approval.reviewerId, 'ai_usage_reviewer');
    assert.equal(fake.state.poolOptions.DATABASE_URL, REVIEWER_URL);
    assert.deepEqual(fake.state.poolConfig, { applicationName: 'virgoscorpio-hub-ai-usage-review' });
    assert.match(fake.state.transactions[1], /^SELECT \* FROM public\.approve_ai_provider_budget_usage_evidence\(/);
    assert.equal(fake.state.queries[1].params[0], PROPOSAL_ID);
    assert.equal(fake.state.queries[1].params[2], createHash('sha256').update(data.evidenceBytes).digest('hex'));
    assert.equal(fake.state.ended, true);
  } finally {
    await fs.rm(data.directory, { recursive: true, force: true });
  }
});

test('apply stage consumes one approved proposal and does not need to re-read the artifact', async () => {
  const fake = fakePoolFactory();
  const output = await main([
    'apply', '--proposal', PROPOSAL_ID, '--confirm-task', TASK_ID, '--confirm-attempt', '1'
  ], {
    [DATABASE_URL_ENV]: OPERATOR_URL,
    DATABASE_POOL_MAX: '20'
  }, fake.factory, { log() {} });
  assert.equal(output.action, 'apply');
  assert.equal(output.decision.outcome, 'reconciled');
  assert.equal(output.decision.submitterId, 'ai_usage_operator');
  assert.equal(output.decision.reviewerId, 'ai_usage_reviewer');
  assert.equal(fake.state.poolOptions.DATABASE_URL, OPERATOR_URL);
  assert.deepEqual(fake.state.poolConfig, { applicationName: 'virgoscorpio-hub-ai-usage-reconciliation' });
  assert.match(fake.state.transactions[1], /^SELECT \* FROM public\.apply_ai_provider_budget_usage_evidence_approval\(/);
  assert.deepEqual(fake.state.queries[1].params, [PROPOSAL_ID, TASK_ID, 1]);
  assert.equal(fake.state.ended, true);
});

test('mismatched confirmation and missing action-specific EXECUTE privilege fail before mutation', async () => {
  const data = await fixture();
  const fake = fakePoolFactory({ canExecute: false });
  let poolCreated = false;
  try {
    await assert.rejects(main([
      'submit', '--manifest', data.manifestPath, '--confirm-task', SITE_ID, '--confirm-attempt', '1'
    ], {
      [DATABASE_URL_ENV]: OPERATOR_URL,
      [EVIDENCE_ROOT_ENV]: data.root
    }, () => { poolCreated = true; }), error =>
      error.code === 'ERR_VIRGOSCORPIO_HUB_AI_USAGE_RECONCILIATION_CONFIRMATION');
    assert.equal(poolCreated, false);

    await assert.rejects(main([
      'submit', '--manifest', data.manifestPath, '--confirm-task', TASK_ID, '--confirm-attempt', '1'
    ], {
      [DATABASE_URL_ENV]: OPERATOR_URL,
      [EVIDENCE_ROOT_ENV]: data.root
    }, fake.factory), error =>
      error.code === 'ERR_VIRGOSCORPIO_HUB_AI_USAGE_RECONCILIATION_SCHEMA_NOT_READY');
    assert.equal(fake.state.transactions.length, 0);
    assert.equal(fake.state.ended, true);
  } finally {
    await fs.rm(data.directory, { recursive: true, force: true });
  }
});
