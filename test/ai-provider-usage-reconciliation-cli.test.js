'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const {
  DATABASE_URL_ENV,
  EVIDENCE_ROOT_ENV,
  MAX_MANIFEST_BYTES,
  parseCommand,
  normalizeManifest,
  loadManifest,
  hashEvidenceArtifact,
  main
} = require('../scripts/reconcile-ai-provider-usage');

const TASK_ID = '22222222-2222-4222-8222-222222222222';
const SITE_ID = '11111111-1111-4111-8111-111111111111';
const OPERATOR_URL = 'postgresql://usage_operator:secret@127.0.0.1:5432/virgoscorpio_hub';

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
  const state = { poolOptions: null, queries: [], transactions: [], ended: false, released: false };
  const row = {
    event_id: '33333333-3333-4333-8333-333333333333',
    reservation_found: true,
    outcome,
    reservation_status: outcome === 'reconciled' ? 'reconciled' : 'quarantined',
    duplicate: outcome === 'duplicate',
    estimated_cost_micros: '1200',
    per_task_overrun: true,
    daily_overrun: true,
    reason: 'Evidence decision recorded.'
  };
  const pool = {
    async query(sql, params) {
      state.queries.push({ sql, params });
      assert.match(sql, /to_regclass/);
      assert.match(sql, /has_function_privilege/);
      return { rows: [{
        evidence_table: 'ai_provider_budget_usage_evidence_events',
        reconcile_function: 'reconcile_ai_provider_budget_usage_evidence',
        can_execute: canExecute
      }] };
    },
    async connect() {
      return {
        async query(sql, params) {
          state.transactions.push(sql);
          if (sql.startsWith('SELECT * FROM public.reconcile_ai_provider_usage')) {
            throw new Error('Unexpected alternate function name.');
          }
          if (sql.startsWith('SELECT * FROM public.reconcile_ai_provider_budget_usage_evidence')) {
            state.queries.push({ sql, params });
            return { rows: [row] };
          }
          return { rows: [] };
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

test('operator usage CLI accepts only explicit manifest and exact task/attempt confirmation', () => {
  assert.deepEqual(parseCommand([
    'apply', '--manifest', 'evidence.json', '--confirm-task', TASK_ID, '--confirm-attempt', '1'
  ]), {
    manifestPath: 'evidence.json',
    confirmTaskId: TASK_ID,
    confirmAttempt: 1
  });
  assert.equal(parseCommand(['apply', '--manifest', 'evidence.json', '--confirm-task', TASK_ID, '--confirm-attempt', '1000']).confirmAttempt, 1000);
  for (const argv of [
    [], ['status'], ['apply'], ['apply', '--manifest', 'evidence.json'],
    ['apply', '--manifest', 'evidence.json', '--confirm-task', TASK_ID],
    ['apply', '--manifest', 'evidence.json', '--confirm-task', TASK_ID, '--confirm-attempt', '0'],
    ['apply', '--manifest', 'a', '--manifest', 'b', '--confirm-task', TASK_ID, '--confirm-attempt', '1'],
    ['apply', '--manifest', 'a', '--confirm-task', TASK_ID, '--confirm-attempt', '1', '--force', 'true'],
    ['apply', '--manifest', 'a', '--confirm-task', TASK_ID, '--confirm-attempt', '1001']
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
      error.code === "ERR_VIRGOSCORPIO_HUB_AI_USAGE_RECONCILIATION_MANIFEST");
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

test('operator usage CLI never falls back to the API/worker DATABASE_URL', async () => {
  let poolCreated = false;
  await assert.rejects(main(
    ['apply', '--manifest', 'evidence.json', '--confirm-task', TASK_ID, '--confirm-attempt', '1'],
    { DATABASE_URL: OPERATOR_URL },
    () => { poolCreated = true; }
  ), error => error.code === 'ERR_VIRGOSCORPIO_HUB_AI_USAGE_RECONCILIATION_DATABASE_REQUIRED');
  assert.equal(poolCreated, false);
  assert.equal(DATABASE_URL_ENV, 'VIRGOSCORPIO_HUB_AI_USAGE_RECONCILIATION_DATABASE_URL');
  assert.equal(EVIDENCE_ROOT_ENV, 'VIRGOSCORPIO_HUB_AI_USAGE_EVIDENCE_ROOT');
});

test('operator usage CLI verifies manifest confirmation, hashes evidence, and calls only the restricted DB function', async () => {
  const data = await fixture();
  const fake = fakePoolFactory();
  const logged = [];
  try {
    const output = await main([
      'apply', '--manifest', data.manifestPath, '--confirm-task', TASK_ID, '--confirm-attempt', '1'
    ], {
      DATABASE_URL: 'postgresql://application:wrong@127.0.0.1:5432/hub',
      [DATABASE_URL_ENV]: OPERATOR_URL,
      [EVIDENCE_ROOT_ENV]: data.root,
      DATABASE_POOL_MAX: '20'
    }, fake.factory, { log: value => logged.push(value) });
    assert.equal(output.decision.outcome, 'reconciled');
    assert.equal(output.evidenceBytes, data.evidenceBytes.length);
    assert.equal(output.evidenceSha256, createHash('sha256').update(data.evidenceBytes).digest('hex'));
    assert.equal(fake.state.poolOptions.DATABASE_URL, OPERATOR_URL);
    assert.equal(fake.state.poolOptions.DATABASE_POOL_MAX, '1');
    assert.deepEqual(fake.state.poolConfig, { applicationName: 'virgoscorpio-hub-ai-usage-reconciliation' });
    assert.equal(fake.state.queries.length, 2);
    assert.equal(fake.state.queries[1].params[17], output.evidenceSha256);
    assert.deepEqual(fake.state.transactions, ['BEGIN', fake.state.transactions[1], 'COMMIT']);
    assert.match(fake.state.transactions[1], /^SELECT \* FROM public\.reconcile_ai_provider_budget_usage_evidence\(/);
    assert.equal(fake.state.released, true);
    assert.equal(fake.state.ended, true);
    assert.equal(logged.length, 1);
    assert.equal(logged[0].includes(OPERATOR_URL), false);
    assert.equal(logged[0].includes('provider-usage.csv'), false);
  } finally {
    await fs.rm(data.directory, { recursive: true, force: true });
  }
});

test('task/attempt confirmation mismatch and missing operator EXECUTE privilege fail before mutation', async () => {
  const data = await fixture();
  const fake = fakePoolFactory({ canExecute: false });
  let poolCreated = false;
  try {
    await assert.rejects(main([
      'apply', '--manifest', data.manifestPath, '--confirm-task', SITE_ID, '--confirm-attempt', '1'
    ], {
      [DATABASE_URL_ENV]: OPERATOR_URL,
      [EVIDENCE_ROOT_ENV]: data.root
    }, () => { poolCreated = true; }), error =>
      error.code === 'ERR_VIRGOSCORPIO_HUB_AI_USAGE_RECONCILIATION_CONFIRMATION');
    assert.equal(poolCreated, false);

    await assert.rejects(main([
      'apply', '--manifest', data.manifestPath, '--confirm-task', TASK_ID, '--confirm-attempt', '1'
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
