'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  assertAIQueueSchemaAvailable, assertAIWorkerHeartbeatSchemaAvailable,
  assertAIWorkerControlSchemaAvailable, createAIWorkerRuntime
} = require('../apps/worker/src/ai-task-worker');

test('AI worker refuses to start when the queue execution-control schema is unavailable', async () => {
  await assert.rejects(
    assertAIQueueSchemaAvailable({ async isAvailable() { return false; } }),
    error => error.code === 'ERR_VIRGOSCORPIO_HUB_AI_QUEUE_SCHEMA_NOT_READY'
  );
});

test('AI worker accepts a queue store only after its schema readiness check succeeds', async () => {
  const queueStore = { async isAvailable() { return true; } };
  assert.equal(await assertAIQueueSchemaAvailable(queueStore), queueStore);
});

test('AI worker refuses to start when the heartbeat schema is unavailable', async () => {
  await assert.rejects(
    assertAIWorkerHeartbeatSchemaAvailable({ async isAvailable() { return false; } }),
    error => error.code === 'ERR_VIRGOSCORPIO_HUB_AI_WORKER_HEARTBEAT_SCHEMA_NOT_READY'
  );
});

test('AI worker accepts heartbeat storage only after the migration check succeeds', async () => {
  const store = { async isAvailable() { return true; } };
  assert.equal(await assertAIWorkerHeartbeatSchemaAvailable(store), store);
});

test('AI worker refuses to start when the operator control schema is unavailable', async () => {
  await assert.rejects(
    assertAIWorkerControlSchemaAvailable({ async isAvailable() { return false; } }),
    error => error.code === 'ERR_VIRGOSCORPIO_HUB_AI_WORKER_CONTROL_SCHEMA_NOT_READY'
  );
});

test('AI worker accepts the control store only after its schema readiness check succeeds', async () => {
  const store = { async isAvailable() { return true; } };
  assert.equal(await assertAIWorkerControlSchemaAvailable(store), store);
});

test('AI execution authorization selects the first policy-eligible candidate and binds it in the same transaction', async () => {
  const { createAITaskExecutionAuthorizer } = require('../apps/worker/src/ai-task-execution-authorization');
  const statements = [];
  const client = {
    async query(sql, values) {
      statements.push({ sql, values });
      if (sql.startsWith('SELECT id FROM sites')) return { rows: [{ id: values[0] }] };
      if (sql.startsWith('SELECT r.capabilities')) return { rows: [{ capabilities: ['ai:use'] }] };
      if (sql.startsWith('SELECT site_id,enabled')) return { rows: [{
        site_id: '11111111-1111-4111-8111-111111111111',
        enabled: true,
        allow_external_content: false,
        allowed_providers: ['openai-compatible', 'mock'],
        max_data_classification: 'confidential',
        require_human_review: false
      }] };
      return { rows: [], rowCount: 1 };
    },
    release() {}
  };
  const pool = { async connect() { return client; } };
  const authorizer = createAITaskExecutionAuthorizer({
    pool,
    globalAllowedProviders: new Set(['openai-compatible', 'mock']),
    allowExternalContent: false
  });
  let boundCandidate = null;
  let boundQueryable = null;
  const authorization = await authorizer.authorize({
    task: {
      siteId: '11111111-1111-4111-8111-111111111111',
      actorId: '33333333-3333-4333-8333-333333333333'
    },
    payload: { prompt: 'private prompt' },
    candidates: [
      { provider: 'openai-compatible', model: 'external-v1', profileId: 'external-primary' },
      { provider: 'mock', model: 'mock-v1', profileId: 'local-safe' }
    ],
    markClaimExecuting: async (queryable, candidate) => {
      boundQueryable = queryable;
      boundCandidate = candidate;
      return true;
    }
  });

  assert.equal(authorization.provider, 'mock');
  assert.equal(authorization.model, 'mock-v1');
  assert.equal(authorization.profileId, 'local-safe');
  assert.equal(authorization.executionStarted, true);
  assert.equal(boundQueryable, client);
  assert.equal(boundCandidate.profileId, 'local-safe');
  assert.equal(statements[0].sql, 'BEGIN');
  assert.equal(statements.at(-1).sql, 'COMMIT');
});

test('AI task handler dispatches only through the profile selected by execution authorization', async () => {
  const { createAITaskHandler } = require('../apps/worker/src/ai-task-handler');
  const calls = [];
  const service = id => ({
    async generatePageDraft() { calls.push(id); return { id }; },
    async assistContent() { calls.push(id); return { id }; },
    async generateSeo() { calls.push(id); return { id }; },
    async translate() { calls.push(id); return { id }; }
  });
  const handler = createAITaskHandler({
    aiServices: new Map([
      ['profile-a', service('profile-a')],
      ['profile-b', service('profile-b')]
    ])
  });
  const result = await handler({
    task: {
      taskType: 'translate',
      siteId: '11111111-1111-4111-8111-111111111111',
      actorId: '33333333-3333-4333-8333-333333333333'
    },
    payload: { text: 'hello', targetLanguage: 'French' },
    authorization: {
      siteId: '11111111-1111-4111-8111-111111111111',
      actorId: '33333333-3333-4333-8333-333333333333',
      provider: 'mock',
      model: 'mock-v1',
      profileId: 'profile-b'
    }
  });
  assert.deepEqual(result, { id: 'profile-b' });
  assert.deepEqual(calls, ['profile-b']);
});

test('AI worker requires profile and task-route configuration to be supplied together', () => {
  const pool = { async query() {}, async connect() {} };
  const queueStore = {
    async claimBatch() {}, async startClaim() {}, async renewLease() {},
    async completeClaim() {}, async failClaim() {}, async blockClaim() {},
    async markClaimExecuting() {}, async reapAmbiguousLeases() {}
  };
  const controlStore = { async get() { return { paused: true }; } };
  assert.throws(() => createAIWorkerRuntime({
    pool,
    queueStore,
    controlStore,
    env: {
      VIRGOSCORPIO_HUB_AI_QUEUE_WORKER_ENABLED: 'true',
      AI_PROVIDER_PROFILES_JSON: JSON.stringify([
        { id: 'local-safe', adapter: 'mock', model: 'mock-v1' }
      ])
    }
  }), error => error.code === 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG');
});

test('AI worker constructs the profile service registry from validated deployment configuration', () => {
  const pool = { async query() {}, async connect() {} };
  const queueStore = {
    async claimBatch() {}, async startClaim() {}, async renewLease() {},
    async completeClaim() {}, async failClaim() {}, async blockClaim() {},
    async markClaimExecuting() {}, async reapAmbiguousLeases() {}
  };
  const controlStore = { async get() { return { paused: true }; } };
  const runtime = createAIWorkerRuntime({
    pool,
    queueStore,
    controlStore,
    env: {
      VIRGOSCORPIO_HUB_AI_QUEUE_WORKER_ENABLED: 'true',
      AI_PROVIDER_PROFILES_JSON: JSON.stringify([
        { id: 'local-safe', adapter: 'mock', model: 'mock-v1' }
      ]),
      AI_TASK_PROVIDER_ROUTES_JSON: JSON.stringify({
        page_draft: ['local-safe'],
        content_assist: ['local-safe'],
        seo: ['local-safe'],
        translate: ['local-safe']
      })
    }
  });
  assert.equal(typeof runtime.worker.processOne, 'function');
});
