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

test('AI budget reservations happen before the durable execution fence and allow only pre-fence budget fallback', async () => {
  const { createAITaskExecutionAuthorizer } = require('../apps/worker/src/ai-task-execution-authorization');
  const client = {
    async query(sql, values) {
      if (sql.startsWith('SELECT id FROM sites')) return { rows: [{ id: values[0] }] };
      if (sql.startsWith('SELECT r.capabilities')) return { rows: [{ capabilities: ['ai:use'] }] };
      if (sql.startsWith('SELECT site_id,enabled')) return { rows: [{
        site_id: '11111111-1111-4111-8111-111111111111',
        enabled: true, allow_external_content: true,
        allowed_providers: ['openai-compatible', 'mock'],
        max_data_classification: 'confidential', require_human_review: false
      }] };
      return { rows: [], rowCount: 1 };
    },
    release() {}
  };
  const order = [];
  const authorizer = createAITaskExecutionAuthorizer({
    pool: { async connect() { return client; } },
    globalAllowedProviders: new Set(['openai-compatible', 'mock']),
    allowExternalContent: true,
    reserveBudget: async ({ queryable, candidate, attempt }) => {
      assert.equal(queryable, client);
      assert.equal(attempt, 3);
      order.push('reserve:' + candidate.profileId);
      if (candidate.profileId === 'external-primary') {
        throw Object.assign(new Error('Budget exhausted.'), {
          code: 'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_BUDGET_EXCEEDED', statusCode: 429
        });
      }
    }
  });
  const authorization = await authorizer.authorize({
    task: {
      siteId: '11111111-1111-4111-8111-111111111111',
      actorId: '33333333-3333-4333-8333-333333333333'
    },
    payload: { prompt: 'private prompt' },
    attempt: 3,
    candidates: [
      { provider: 'openai-compatible', model: 'external-v1', profileId: 'external-primary' },
      { provider: 'mock', model: 'mock-v1', profileId: 'local-safe' }
    ],
    markClaimExecuting: async (_queryable, candidate) => {
      order.push('fence:' + candidate.profileId);
      return true;
    }
  });
  assert.equal(authorization.profileId, 'local-safe');
  assert.deepEqual(order, [
    'reserve:external-primary',
    'reserve:local-safe',
    'fence:local-safe'
  ]);
});

test('all budget-denied candidates fail before the execution fence', async () => {
  const { createAITaskExecutionAuthorizer } = require('../apps/worker/src/ai-task-execution-authorization');
  const client = {
    async query(sql, values) {
      if (sql.startsWith('SELECT id FROM sites')) return { rows: [{ id: values[0] }] };
      if (sql.startsWith('SELECT r.capabilities')) return { rows: [{ capabilities: ['ai:use'] }] };
      if (sql.startsWith('SELECT site_id,enabled')) return { rows: [{
        site_id: '11111111-1111-4111-8111-111111111111',
        enabled: true, allow_external_content: true,
        allowed_providers: ['openai-compatible'],
        max_data_classification: 'confidential', require_human_review: false
      }] };
      return { rows: [], rowCount: 1 };
    },
    release() {}
  };
  let fenceCalls = 0;
  const authorizer = createAITaskExecutionAuthorizer({
    pool: { async connect() { return client; } },
    globalAllowedProviders: new Set(['openai-compatible']),
    allowExternalContent: true,
    reserveBudget: async () => {
      throw Object.assign(new Error('Budget exhausted.'), {
        code: 'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_BUDGET_EXCEEDED', statusCode: 429
      });
    }
  });
  await assert.rejects(() => authorizer.authorize({
    task: {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      siteId: '11111111-1111-4111-8111-111111111111',
      actorId: '33333333-3333-4333-8333-333333333333',
      taskType: 'content_assist'
    },
    payload: { prompt: 'private prompt' },
    attempt: 2,
    candidates: [{ provider: 'openai-compatible', model: 'external-v1', profileId: 'external-primary' }],
    markClaimExecuting: async () => { fenceCalls += 1; return true; }
  }), { code: 'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_BUDGET_EXCEEDED' });
  assert.equal(fenceCalls, 0);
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

test('worker startup enforces exact deployment-owned data-processing policy for every external profile', () => {
  const endpointBaseUrl = 'http://127.0.0.1:8000/v1';
  const profile = {
    id: 'gateway-primary', adapter: 'openai-compatible',
    model: 'pinned-gateway-model', baseUrl: endpointBaseUrl
  };
  const policy = {
    version: 1,
    policy: {
      allowedProcessingRegions: ['local'], allowedStorageRegions: [],
      maxRetentionDays: 0, allowTrainingUse: false
    },
    entries: [{
      scope: 'worker', profileId: profile.id, provider: 'openai-compatible',
      model: profile.model, protocol: 'openai-chat-completions', endpointBaseUrl,
      processingRegions: ['local'], storageRegions: [], retentionDays: 0,
      trainingUse: false, sourceUrl: 'https://docs.vendor.example/privacy',
      verifiedAt: '2026-12-01'
    }]
  };
  const runtime = createAIWorkerRuntime({
    pool: { async query() {}, async connect() {} },
    queueStore: {
      async claimBatch() {}, async startClaim() {}, async renewLease() {},
      async completeClaim() {}, async failClaim() {}, async blockClaim() {},
      async markClaimExecuting() {}, async reapAmbiguousLeases() {}
    },
    controlStore: { async get() { return { paused: true }; } },
    env: {
      VIRGOSCORPIO_HUB_AI_QUEUE_WORKER_ENABLED: 'true',
      AI_ALLOWED_PROVIDERS: 'openai-compatible',
      AI_PROVIDER_PROFILES_JSON: JSON.stringify([profile]),
      AI_TASK_PROVIDER_ROUTES_JSON: JSON.stringify({
        page_draft: ['gateway-primary'], content_assist: ['gateway-primary'],
        seo: ['gateway-primary'], translate: ['gateway-primary']
      }),
      AI_DATA_PROCESSING_POLICY_REQUIRED: 'true',
      AI_DATA_PROCESSING_POLICY_JSON: JSON.stringify(policy)
    }
  });
  assert.equal(runtime.aiDataProcessingPolicy.required, true);
  assert.equal(runtime.aiDataProcessingPolicy.get('gateway-primary').endpointBaseUrl, endpointBaseUrl);
});

test('worker startup fails closed when required data-processing evidence is missing', () => {
  const profile = {
    id: 'gateway-primary', adapter: 'openai-compatible',
    model: 'pinned-gateway-model', baseUrl: 'http://127.0.0.1:8000/v1'
  };
  assert.throws(() => createAIWorkerRuntime({
    pool: { async query() {}, async connect() {} },
    queueStore: {
      async claimBatch() {}, async startClaim() {}, async renewLease() {},
      async completeClaim() {}, async failClaim() {}, async blockClaim() {},
      async markClaimExecuting() {}, async reapAmbiguousLeases() {}
    },
    controlStore: { async get() { return { paused: true }; } },
    env: {
      VIRGOSCORPIO_HUB_AI_QUEUE_WORKER_ENABLED: 'true',
      AI_ALLOWED_PROVIDERS: 'openai-compatible',
      AI_PROVIDER_PROFILES_JSON: JSON.stringify([profile]),
      AI_TASK_PROVIDER_ROUTES_JSON: JSON.stringify({
        page_draft: ['gateway-primary'], content_assist: ['gateway-primary'],
        seo: ['gateway-primary'], translate: ['gateway-primary']
      }),
      AI_DATA_PROCESSING_POLICY_REQUIRED: 'true'
    }
  }), error => error.code === 'ERR_VIRGOSCORPIO_HUB_AI_DATA_PROCESSING_POLICY_REQUIRED');
});

test('worker filters an unhealthy provider before the execution-start fence and selects the next healthy candidate', async () => {
  const siteId = '11111111-1111-4111-8111-111111111111';
  const actorId = '33333333-3333-4333-8333-333333333333';
  const taskId = '44444444-4444-4444-8444-444444444444';
  const requestId = '55555555-5555-4555-8555-555555555555';
  const sitePolicy = {
    site_id: siteId,
    enabled: true,
    allow_external_content: false,
    allowed_providers: ['openai-compatible', 'mock'],
    max_data_classification: 'confidential',
    daily_request_limit: 100,
    daily_input_chars_limit: 100_000,
    require_human_review: false
  };
  const pool = {
    async query() { return { rows: [], rowCount: 1 }; },
    async connect() {
      return {
        async query(sql) {
          if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') {
            return { rows: [], rowCount: 1 };
          }
          if (sql.startsWith('SELECT id FROM sites')) return { rows: [{ id: siteId }] };
          if (sql.startsWith('SELECT r.capabilities')) return { rows: [{ capabilities: ['ai:use'] }] };
          if (sql.startsWith('SELECT site_id,enabled')) return { rows: [sitePolicy] };
          if (sql.startsWith('INSERT INTO ai_run_audit')) return { rows: [{ id: taskId }], rowCount: 1 };
          return { rows: [], rowCount: 1 };
        },
        release() {}
      };
    }
  };
  const dispatches = [];
  const healthRequests = [];
  const queueStore = {
    async claimBatch() { return []; },
    async startClaim({ provider, model }) { dispatches.push({ provider, model }); },
    async markClaimExecuting() { return true; },
    async renewLease() { return true; },
    async completeClaim({ result }) { return result; },
    async failClaim() { return { retried: false }; },
    async blockClaim() { return { blocked: true }; },
    async reapAmbiguousLeases() { return 0 }
  };
  const runtime = createAIWorkerRuntime({
    pool,
    queueStore,
    controlStore: { async get() { return { paused: false }; } },
    fetchImpl: async (url, options) => {
      healthRequests.push({ url, options });
      return { status: 503 };
    },
    env: {
      VIRGOSCORPIO_HUB_AI_QUEUE_WORKER_ENABLED: 'true',
      AI_ALLOWED_PROVIDERS: 'openai-compatible,mock',
      AI_PROVIDER_PROFILES_JSON: JSON.stringify([
        {
          id: 'gateway-primary',
          adapter: 'openai-compatible',
          model: 'pinned-gateway-model',
          baseUrl: 'http://127.0.0.1:1/v1',
          healthProbe: { path: '/health', intervalMs: 30_000, timeoutMs: 1_000 }
        },
        { id: 'mock-local', adapter: 'mock', model: 'mock-v1' }
      ]),
      AI_TASK_PROVIDER_ROUTES_JSON: JSON.stringify({
        content_assist: ['gateway-primary', 'mock-local']
      })
    }
  });

  const outcome = await runtime.worker.processOne({
    task: {
      id: taskId,
      requestId,
      siteId,
      actorId,
      taskType: 'content_assist',
      inputChars: 5
    },
    payload: { text: 'hello', operation: 'proofread', tone: 'clear and professional' },
    claimToken: 'claim-token',
    attempt: 1
  });

  assert.equal(outcome.ok, true);
  assert.deepEqual(dispatches, [{
    provider: 'mock',
    model: 'virgoscorpio_hub-deterministic-mock'
  }]);
  assert.equal(healthRequests.length, 1);
  assert.equal(healthRequests[0].url, 'http://127.0.0.1:1/health');
  assert.equal(healthRequests[0].options.method, 'GET');
  assert.equal(healthRequests[0].options.headers.authorization, undefined);
});

test('worker startup requires a matching model catalog for configured external profiles', () => {
  const pool = {
    async query() { return { rows: [] }; },
    async connect() { return { async query() { return { rows: [] }; }, release() {} }; }
  };
  const env = {
    VIRGOSCORPIO_HUB_AI_QUEUE_WORKER_ENABLED: 'true',
    AI_ALLOWED_PROVIDERS: 'openai-compatible',
    AI_MODEL_CATALOG_REQUIRED: 'true',
    AI_PROVIDER_PROFILES_JSON: JSON.stringify([{
      id: 'gateway-primary',
      adapter: 'openai-compatible',
      model: 'pinned-gateway-model',
      baseUrl: 'http://127.0.0.1:1/v1'
    }]),
    AI_TASK_PROVIDER_ROUTES_JSON: JSON.stringify({
      content_assist: ['gateway-primary']
    })
  };

  assert.throws(() => createAIWorkerRuntime({ pool, env }), {
    code: 'ERR_VIRGOSCORPIO_HUB_AI_MODEL_CATALOG_REQUIRED'
  });
});

test('worker startup requires current exact pricing for every configured external profile when enabled', () => {
  const { parseAIProviderDeploymentConfig } = require('../packages/ai/src/provider-profiles');
  const { createAIProviderFromProfile } = require('../packages/ai/src/provider-factory');
  const { createAIService } = require('../packages/ai/src/service');
  const profileJson = JSON.stringify([{
    id: 'gateway-primary',
    adapter: 'openai-compatible',
    model: 'pinned-gateway-model',
    baseUrl: 'http://127.0.0.1:1/v1'
  }]);
  const routesJson = JSON.stringify({ content_assist: ['gateway-primary'] });
  const baseEnv = {
    VIRGOSCORPIO_HUB_AI_QUEUE_WORKER_ENABLED: 'true',
    AI_ALLOWED_PROVIDERS: 'openai-compatible',
    AI_PROVIDER_PROFILES_JSON: profileJson,
    AI_TASK_PROVIDER_ROUTES_JSON: routesJson
  };
  const parsed = parseAIProviderDeploymentConfig({ profilesJson: profileJson, routesJson });
  const provider = createAIProviderFromProfile(parsed.profiles[0], baseEnv);
  const info = createAIService({ provider, env: baseEnv }).providerInfo();
  const pool = {
    async query() { return { rows: [] }; },
    async connect() { return { async query() { return { rows: [] }; }, release() {} }; }
  };

  assert.throws(() => createAIWorkerRuntime({
    pool, env: { ...baseEnv, AI_PROVIDER_PRICING_REQUIRED: 'true' }
  }), { code: 'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_PRICING_REQUIRED' });

  const pricingEntry = {
    scope: 'worker',
    profileId: 'gateway-primary',
    provider: info.provider,
    model: info.model,
    protocol: info.protocol,
    currency: 'USD',
    inputPerMillion: '0.150000',
    outputPerMillion: '0.600000',
    sourceUrl: 'https://docs.vendor.example/pricing',
    verifiedAt: new Date().toISOString().slice(0, 10)
  };
  const runtime = createAIWorkerRuntime({
    pool,
    env: {
      ...baseEnv,
      AI_PROVIDER_PRICING_REQUIRED: 'true',
      AI_PROVIDER_PRICING_JSON: JSON.stringify({
        version: 1, maxAgeDays: 365, entries: [pricingEntry]
      })
    },
    queueStore: {
      async claimBatch() { return []; },
      async startClaim() { return true; },
      async markClaimExecuting() { return true; },
      async renewLease() { return true; },
      async completeClaim() { return true; },
      async failClaim() { return { retried: false }; },
      async blockClaim() { return { blocked: true }; },
      async reapAmbiguousLeases() { return 0; }
    },
    controlStore: { async get() { return { paused: false }; } }
  });
  assert.equal(runtime.aiProviderPricingCatalog.configured, true);
  assert.equal(runtime.aiProviderPricingCatalog.get('gateway-primary').currency, 'USD');
});

test('worker startup requires fresh operations ownership evidence for each external profile when enabled', () => {
  const { parseAIProviderDeploymentConfig } = require('../packages/ai/src/provider-profiles');
  const { createAIProviderFromProfile } = require('../packages/ai/src/provider-factory');
  const { createAIService } = require('../packages/ai/src/service');
  const profileJson = JSON.stringify([{
    id: 'gateway-primary',
    adapter: 'openai-compatible',
    model: 'pinned-gateway-model',
    baseUrl: 'http://127.0.0.1:1/v1'
  }]);
  const routesJson = JSON.stringify({ content_assist: ['gateway-primary'] });
  const baseEnv = {
    VIRGOSCORPIO_HUB_AI_QUEUE_WORKER_ENABLED: 'true',
    AI_ALLOWED_PROVIDERS: 'openai-compatible',
    AI_PROVIDER_PROFILES_JSON: profileJson,
    AI_TASK_PROVIDER_ROUTES_JSON: routesJson
  };
  const parsed = parseAIProviderDeploymentConfig({ profilesJson: profileJson, routesJson });
  const provider = createAIProviderFromProfile(parsed.profiles[0], baseEnv);
  const deployment = createAIService({ provider, env: baseEnv }).deploymentInfo();
  const pool = {
    async query() { return { rows: [] }; },
    async connect() { return { async query() { return { rows: [] }; }, release() {} }; }
  };

  assert.throws(() => createAIWorkerRuntime({
    pool, env: { ...baseEnv, AI_PROVIDER_OPERATIONS_POLICY_REQUIRED: 'true' }
  }), { code: 'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_OPERATIONS_POLICY_REQUIRED' });

  const entry = {
    scope: 'worker',
    profileId: 'gateway-primary',
    provider: deployment.provider,
    model: deployment.model,
    protocol: deployment.protocol,
    endpointBaseUrl: deployment.endpointBaseUrl,
    serviceOwnerTeam: 'platform-ai',
    onCallTeam: 'platform-oncall',
    costOwnerTeam: 'finops-ai',
    dataOwnerTeam: 'data-governance',
    alertRoute: 'ai-provider-alerts',
    runbookUrl: 'https://ops.example/runbooks/ai-provider',
    incidentResponseUrl: 'https://ops.example/incidents/ai',
    rollbackUrl: 'https://ops.example/runbooks/ai-rollback',
    dashboardUrl: 'https://ops.example/dashboards/ai-provider',
    alertingEvidenceUrl: 'https://ops.example/evidence/ai-alert-test',
    verifiedAt: new Date().toISOString().slice(0, 10)
  };
  const runtime = createAIWorkerRuntime({
    pool,
    env: {
      ...baseEnv,
      AI_PROVIDER_OPERATIONS_POLICY_REQUIRED: 'true',
      AI_PROVIDER_OPERATIONS_POLICY_JSON: JSON.stringify({
        version: 1, maxAgeDays: 365, entries: [entry]
      })
    },
    queueStore: {
      async claimBatch() { return []; },
      async startClaim() { return true; },
      async markClaimExecuting() { return true; },
      async renewLease() { return true; },
      async completeClaim() { return true; },
      async failClaim() { return { retried: false }; },
      async blockClaim() { return { blocked: true }; },
      async reapAmbiguousLeases() { return 0; }
    },
    controlStore: { async get() { return { paused: false }; } }
  });
  assert.equal(runtime.aiProviderOperationsPolicy.configured, true);
  assert.equal(runtime.aiProviderOperationsPolicy.get('gateway-primary').serviceOwnerTeam, 'platform-ai');
});

test('worker accepts one shared catalog entry when its exact profile identity and capabilities match', () => {
  const { parseAIProviderDeploymentConfig } = require('../packages/ai/src/provider-profiles');
  const { createAIProviderFromProfile } = require('../packages/ai/src/provider-factory');
  const { createAIService } = require('../packages/ai/src/service');
  const profileJson = JSON.stringify([{
    id: 'gateway-primary',
    adapter: 'openai-compatible',
    model: 'pinned-gateway-model',
    baseUrl: 'http://127.0.0.1:1/v1'
  }]);
  const routesJson = JSON.stringify({ content_assist: ['gateway-primary'] });
  const baseEnv = {
    VIRGOSCORPIO_HUB_AI_QUEUE_WORKER_ENABLED: 'true',
    AI_ALLOWED_PROVIDERS: 'openai-compatible',
    AI_PROVIDER_PROFILES_JSON: profileJson,
    AI_TASK_PROVIDER_ROUTES_JSON: routesJson
  };
  const parsed = parseAIProviderDeploymentConfig({
    profilesJson: profileJson,
    routesJson
  });
  const provider = createAIProviderFromProfile(parsed.profiles[0], baseEnv);
  const info = createAIService({ provider, env: baseEnv }).providerInfo();
  const catalogEntry = {
    scope: 'worker',
    profileId: 'gateway-primary',
    provider: info.provider,
    model: info.model,
    protocol: info.protocol,
    verifiedAt: '2026-12-23',
    sourceUrl: 'https://docs.vendor.example/models/pinned-gateway-model',
    capabilities: info.capabilities,
    metadataCapabilities: info.metadataCapabilities
  };
  const env = {
    ...baseEnv,
    AI_MODEL_CATALOG_REQUIRED: 'true',
    AI_MODEL_CATALOG_JSON: JSON.stringify({ version: 1, entries: [catalogEntry] })
  };
  const pool = {
    async query() { return { rows: [] }; },
    async connect() { return { async query() { return { rows: [] }; }, release() {} }; }
  };
  const queueStore = {
    async claimBatch() { return []; },
    async startClaim() { return true; },
    async markClaimExecuting() { return true; },
    async renewLease() { return true; },
    async completeClaim() { return true; },
    async failClaim() { return { retried: false }; },
    async blockClaim() { return { blocked: true }; },
    async reapAmbiguousLeases() { return 0; }
  };
  const runtime = createAIWorkerRuntime({
    pool,
    env,
    queueStore,
    controlStore: { async get() { return { paused: false }; } }
  });

  assert.equal(runtime.aiModelCatalog.configured, true);
  assert.equal(runtime.aiModelCatalog.get('gateway-primary').model, 'pinned-gateway-model');
});


test('worker startup binds effective endpoint request options into the required model catalog', () => {
  const { parseAIProviderDeploymentConfig } = require('../packages/ai/src/provider-profiles');
  const { createAIProviderFromProfile } = require('../packages/ai/src/provider-factory');
  const { createAIService } = require('../packages/ai/src/service');
  const profile = {
    id: 'minimax-us-m4',
    adapter: 'openai-compatible',
    model: 'MiniMax-M4',
    baseUrl: 'https://api-us.minimax.io/v1',
    credentialEnv: 'MINIMAX_US_API_KEY',
    requestOptions: {
      includeResponseFormat: false,
      includeTemperature: false
    }
  };
  const profilesJson = JSON.stringify([profile]);
  const routesJson = JSON.stringify({ content_assist: ['minimax-us-m4'] });
  const baseEnv = {
    VIRGOSCORPIO_HUB_AI_QUEUE_WORKER_ENABLED: 'true',
    AI_ALLOWED_PROVIDERS: 'openai-compatible',
    AI_PROVIDER_ENDPOINT_ALLOWLIST: 'https://api-us.minimax.io',
    MINIMAX_US_API_KEY: 'worker-test-profile-secret',
    AI_PROVIDER_PROFILES_JSON: profilesJson,
    AI_TASK_PROVIDER_ROUTES_JSON: routesJson
  };
  const parsed = parseAIProviderDeploymentConfig({ profilesJson, routesJson });
  const provider = createAIProviderFromProfile(parsed.profiles[0], baseEnv);
  const info = createAIService({ provider, env: baseEnv }).providerInfo();
  const requestOptions = {
    includeResponseFormat: false,
    includeTemperature: false
  };
  assert.deepEqual(info.requestOptions, requestOptions);

  const entry = {
    scope: 'worker',
    profileId: 'minimax-us-m4',
    provider: info.provider,
    model: info.model,
    protocol: info.protocol,
    verifiedAt: new Date().toISOString().slice(0, 10),
    sourceUrl: 'https://platform.minimax.io/docs/api-reference/text-openai-api',
    capabilities: info.capabilities,
    metadataCapabilities: info.metadataCapabilities,
    requestOptions
  };
  const pool = {
    async query() { return { rows: [] }; },
    async connect() { return { async query() { return { rows: [] }; }, release() {} }; }
  };
  const queueStore = {
    async claimBatch() { return []; },
    async startClaim() { return true; },
    async markClaimExecuting() { return true; },
    async renewLease() { return true; },
    async completeClaim() { return true; },
    async failClaim() { return { retried: false }; },
    async blockClaim() { return { blocked: true }; },
    async reapAmbiguousLeases() { return 0; }
  };
  const controlStore = { async get() { return { paused: false }; } };
  const createRuntime = catalogEntry => createAIWorkerRuntime({
    pool,
    queueStore,
    controlStore,
    env: {
      ...baseEnv,
      AI_MODEL_CATALOG_REQUIRED: 'true',
      AI_MODEL_CATALOG_JSON: JSON.stringify({ version: 1, entries: [catalogEntry] })
    }
  });

  assert.throws(
    () => createRuntime({ ...entry, requestOptions: undefined }),
    /requestOptions must exactly match the effective provider request options/
  );
  assert.throws(
    () => createRuntime({ ...entry, requestOptions: { includeTemperature: false } }),
    /requestOptions must exactly match the effective provider request options/
  );

  const runtime = createRuntime(entry);
  assert.equal(runtime.aiModelCatalog.configured, true);
  assert.deepEqual(runtime.aiModelCatalog.get('minimax-us-m4').requestOptions, requestOptions);
});
