'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createAITaskQueueWorker, retryDelayMs } = require('../packages/ai/src/queue-worker');

const task = {
  id: '22222222-2222-4222-8222-222222222222',
  siteId: '11111111-1111-4111-8111-111111111111',
  actorId: '33333333-3333-4333-8333-333333333333',
  taskType: 'page_draft',
  status: 'queued'
};
const job = {
  task,
  payload: { prompt: 'Create a draft' },
  workerId: 'worker-test',
  claimToken: '44444444-4444-4444-8444-444444444444',
  attempt: 1,
  maxAttempts: 4
};

function queueStore(overrides = {}) {
  const calls = [];
  return {
    calls,
    async reapAmbiguousLeases() { calls.push('reap-ambiguous'); return 0; },
    async reapExhaustedLeases() { calls.push('reap'); return 0; },
    async claimBatch() { calls.push('claim'); return [job]; },
    async renewLease() { calls.push('renew'); return true; },
    async markClaimExecuting(input) { calls.push({ executionStarted: input }); return true; },
    async startClaim(input) { calls.push({ start: input }); return { status: 'running' }; },
    async completeClaim(input) { calls.push({ complete: input }); return { status: 'succeeded' }; },
    async failClaim(input) { calls.push({ fail: input }); return { retried: input.retryable }; },
    async blockClaim(input) { calls.push({ block: input }); return { blocked: true }; },
    ...overrides
  };
}

test('AI queue worker quarantines ambiguous expired leases before claiming new work', async () => {
  const calls = [];
  const errors = [];
  const store = queueStore({
    async reapAmbiguousLeases() { calls.push('ambiguous'); return 2; },
    async reapExhaustedLeases() { calls.push('exhausted'); return 1; },
    async claimBatch() { calls.push('claim'); return []; }
  });
  const worker = createAITaskQueueWorker({
    queueStore: store,
    workerId: 'worker-test',
    resolveProvider: async () => ({ provider: 'mock', model: 'mock-v1' }),
    authorizeTask: async () => ({}),
    handler: async () => ({}),
    onError: event => errors.push(event)
  });
  const batch = await worker.runOnce();
  assert.deepEqual(calls, ['ambiguous', 'exhausted', 'claim']);
  assert.equal(batch.ambiguous, 2);
  assert.equal(batch.exhausted, 1);
  assert.deepEqual(errors, [{
    errorCode: 'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_OUTCOME_UNKNOWN',
    ambiguousReaped: 2
  }]);
});

test('AI queue worker does not reap or claim tasks while the operator control is paused', async () => {
  const store = queueStore();
  const worker = createAITaskQueueWorker({
    queueStore: store,
    workerId: 'worker-test',
    shouldPause: async () => true,
    resolveProvider: async () => ({ provider: 'mock', model: 'mock-v1' }),
    authorizeTask: async () => ({}),
    handler: async () => ({})
  });
  const batch = await worker.runOnce();
  assert.equal(batch.paused, true);
  assert.equal(batch.claimed, 0);
  assert.equal(batch.exhausted, 0);
  assert.deepEqual(store.calls, []);
});

test('AI queue worker fails closed when pause state cannot be read', async () => {
  const store = queueStore();
  const worker = createAITaskQueueWorker({
    queueStore: store,
    workerId: 'worker-test',
    shouldPause: async () => { throw new Error('control database unavailable'); },
    resolveProvider: async () => ({ provider: 'mock', model: 'mock-v1' }),
    authorizeTask: async () => ({}),
    handler: async () => ({})
  });
  await assert.rejects(worker.runOnce(), /control database unavailable/);
  assert.deepEqual(store.calls, []);
});

test('AI queue worker starts and completes a leased task with provider metadata', async () => {
  const store = queueStore();
  const worker = createAITaskQueueWorker({
    queueStore: store,
    workerId: 'worker-test',
    leaseMs: 300,
    resolveProvider: async () => ({ provider: 'mock', model: 'mock-v1' }),
    authorizeTask: async ({ task: currentTask, provider, markClaimExecuting }) => ({
      siteId: currentTask.siteId, actorId: currentTask.actorId, provider,
      executionStarted: await markClaimExecuting()
    }),
    handler: async ({ payload, provider }) => ({ proposal: payload.prompt, provider: provider.provider })
  });
  const batch = await worker.runOnce();
  assert.equal(batch.claimed, 1);
  assert.equal(batch.outcomes[0].ok, true);
  assert.equal(store.calls.some(call => call.start?.provider === 'mock'), true);
  assert.equal(store.calls.some(call => call.complete?.result?.proposal === 'Create a draft'), true);
});

test('AI queue worker records provider attempt start and success without exposing task payloads', async () => {
  const store = queueStore();
  const events = [];
  const worker = createAITaskQueueWorker({
    queueStore: store,
    workerId: 'worker-test',
    leaseMs: 300,
    resolveProvider: async () => ({ provider: 'mock', model: 'mock-v1' }),
    authorizeTask: async ({ task: currentTask, provider, markClaimExecuting }) => ({
      siteId: currentTask.siteId, actorId: currentTask.actorId, provider,
      executionStarted: await markClaimExecuting()
    }),
    handler: async () => ({ result: 'safe' }),
    onProviderAttempt: event => events.push(event)
  });

  const result = await worker.processOne(job);
  assert.equal(result.ok, true);
  assert.deepEqual(events.map(event => event.state), ['started', 'succeeded']);
  assert.equal(events[0].provider, 'mock');
  assert.equal(events[0].model, 'mock-v1');
  assert.equal(events[0].attempt, 1);
  assert.equal(Object.hasOwn(events[0], 'payload'), false);
  assert.equal(Object.hasOwn(events[0], 'prompt'), false);
});

test('AI queue worker marks adapter-shaped HTTP failures as unknown without changing retry policy', async () => {
  const store = queueStore();
  const events = [];
  const worker = createAITaskQueueWorker({
    queueStore: store,
    workerId: 'worker-test',
    leaseMs: 300,
    resolveProvider: async () => ({ provider: 'mock', model: 'mock-v1' }),
    authorizeTask: async ({ task: currentTask, provider, markClaimExecuting }) => ({
      siteId: currentTask.siteId, actorId: currentTask.actorId, provider,
      executionStarted: await markClaimExecuting()
    }),
    handler: async () => {
      throw Object.assign(new Error('provider request failed with HTTP 503'), {
        code: 'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_HTTP', status: 503
      });
    },
    onProviderAttempt: event => events.push(event)
  });

  const result = await worker.processOne(job);
  assert.equal(result.retried, false);
  assert.equal(events.at(-1).state, 'unknown');
  assert.equal(events.at(-1).errorCode, 'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_HTTP');
  const failure = store.calls.find(call => call.fail);
  assert.equal(failure.fail.retryable, false);
});

test('AI queue worker does not retry provider failures after handler dispatch, even when the error looks transient', async () => {
  const store = queueStore();
  const worker = createAITaskQueueWorker({
    queueStore: store,
    workerId: 'worker-test',
    leaseMs: 300,
    resolveProvider: async () => ({ provider: 'mock', model: 'mock-v1' }),
    authorizeTask: async ({ task: currentTask, provider, markClaimExecuting }) => ({
      siteId: currentTask.siteId, actorId: currentTask.actorId, provider,
      executionStarted: await markClaimExecuting()
    }),
    handler: async () => { throw Object.assign(new Error('busy'), { code: 'ERR_PROVIDER_BUSY', statusCode: 503 }); }
  });
  const batch = await worker.runOnce();
  assert.equal(batch.outcomes[0].retried, false);
  const failure = store.calls.find(call => call.fail);
  assert.equal(failure.fail.retryable, false);
  assert.equal(failure.fail.errorCode, 'ERR_PROVIDER_BUSY');
});

test('AI queue worker does not treat positive Retry-After as replay authorization after dispatch', async () => {
  const store = queueStore();
  let handlerCalls = 0;
  const worker = createAITaskQueueWorker({
    queueStore: store,
    workerId: 'worker-test',
    leaseMs: 300,
    resolveProvider: async () => ({ provider: 'mock', model: 'mock-v1' }),
    authorizeTask: async ({ task: currentTask, provider, markClaimExecuting }) => ({
      siteId: currentTask.siteId, actorId: currentTask.actorId, provider,
      executionStarted: await markClaimExecuting()
    }),
    handler: async () => {
      handlerCalls += 1;
      throw Object.assign(new Error('provider rate limited'), {
        code: 'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_HTTP',
        status: 429,
        statusCode: 429,
        retryAfter: '30',
        retryAfterSeconds: 30,
        headers: { 'retry-after': '30' }
      });
    }
  });

  const batch = await worker.runOnce();
  assert.equal(handlerCalls, 1);
  assert.equal(batch.outcomes.length, 1);
  assert.equal(batch.outcomes[0].retried, false);
  const failures = store.calls.filter(call => call && typeof call === 'object' && call.fail);
  assert.equal(failures.length, 1);
  assert.equal(failures[0].fail.retryable, false);
  assert.equal(failures[0].fail.errorCode, 'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_HTTP');
  assert.equal(failures[0].fail.retryAfter, undefined);
  assert.equal(failures[0].fail.retryAfterSeconds, undefined);
});

test('AI queue worker still retries transient failures before provider handler dispatch', async () => {
  const store = queueStore();
  const worker = createAITaskQueueWorker({
    queueStore: store,
    workerId: 'worker-test',
    leaseMs: 300,
    resolveProvider: async () => {
      throw Object.assign(new Error('provider configuration service unavailable'), {
        code: 'ERR_PROVIDER_LOOKUP', statusCode: 503
      });
    },
    authorizeTask: async () => { throw new Error('authorization must not run'); },
    handler: async () => { throw new Error('provider must not be called'); }
  });
  const result = await worker.processOne(job);
  assert.equal(result.retried, true);
  const failure = store.calls.find(call => call.fail);
  assert.equal(failure.fail.retryable, true);
  assert.equal(failure.fail.errorCode, 'ERR_PROVIDER_LOOKUP');
});

test('AI queue worker does not retry after a provider succeeds but result persistence fails', async () => {
  const store = queueStore({
    async completeClaim() {
      throw Object.assign(new Error('database unavailable after provider success'), { code: 'ECONNRESET' });
    }
  });
  const events = [];
  const worker = createAITaskQueueWorker({
    queueStore: store,
    workerId: 'worker-test',
    leaseMs: 300,
    resolveProvider: async () => ({ provider: 'mock', model: 'mock-v1' }),
    authorizeTask: async ({ task: currentTask, provider, markClaimExecuting }) => ({
      siteId: currentTask.siteId, actorId: currentTask.actorId, provider,
      executionStarted: await markClaimExecuting()
    }),
    handler: async () => ({ result: 'provider-success' }),
    onProviderAttempt: event => events.push(event)
  });
  const result = await worker.processOne(job);
  assert.equal(result.retried, false);
  assert.deepEqual(events.map(event => event.state), ['started', 'succeeded']);
  const failure = store.calls.find(call => call.fail);
  assert.equal(failure.fail.retryable, false);
});

test('AI queue worker aborts in-flight provider work after cancellation revokes its lease', async () => {
  let renewalResolve;
  const store = queueStore({
    async renewLease() {
      return new Promise(resolve => { renewalResolve = resolve; });
    }
  });
  const worker = createAITaskQueueWorker({
    queueStore: store,
    workerId: 'worker-test',
    leaseMs: 60,
    resolveProvider: async () => ({ provider: 'mock', model: 'mock-v1' }),
    authorizeTask: async ({ task: currentTask, provider, markClaimExecuting }) => ({
      siteId: currentTask.siteId, actorId: currentTask.actorId, provider,
      executionStarted: await markClaimExecuting()
    }),
    handler: async ({ signal }) => new Promise((resolve, reject) => {
      const abort = () => reject(signal.reason);
      if (signal.aborted) abort();
      else signal.addEventListener('abort', abort, { once: true });
    })
  });
  const pending = worker.processOne(job);
  await new Promise(resolve => setTimeout(resolve, 30));
  renewalResolve(false);
  const result = await pending;
  assert.equal(result.leaseLost, true);
  assert.equal(store.calls.some(call => call.fail), false);
  assert.equal(store.calls.some(call => call.complete), false);
});

test('AI queue worker never dispatches a provider when cancellation wins the execution fence', async () => {
  const store = queueStore({ async markClaimExecuting(input) {
    this.calls.push({ executionFence: input });
    return false;
  } });
  let handlerCalled = false;
  const worker = createAITaskQueueWorker({
    queueStore: store,
    workerId: 'worker-test',
    leaseMs: 300,
    resolveProvider: async () => ({ provider: 'mock', model: 'mock-v1' }),
    authorizeTask: async ({ task: currentTask, provider, markClaimExecuting }) => {
      const executionStarted = await markClaimExecuting();
      if (!executionStarted) {
        throw Object.assign(new Error('cancelled before provider dispatch'), {
          code: 'ERR_VIRGOSCORPIO_HUB_AI_QUEUE_LEASE_LOST', statusCode: 409
        });
      }
      return { siteId: currentTask.siteId, actorId: currentTask.actorId, provider, executionStarted };
    },
    handler: async () => { handlerCalled = true; return {}; }
  });
  const result = await worker.processOne(job);
  assert.equal(result.leaseLost, true);
  assert.equal(handlerCalled, false);
  assert.equal(store.calls.some(call => call.block || call.fail || call.complete), false);
});

test('AI queue worker blocks denied execution before provider dispatch without retrying', async () => {
  const store = queueStore();
  let handlerCalled = false;
  const worker = createAITaskQueueWorker({
    queueStore: store,
    workerId: 'worker-test',
    leaseMs: 300,
    resolveProvider: async () => ({ provider: 'mock', model: 'mock-v1' }),
    authorizeTask: async () => {
      throw Object.assign(new Error('membership revoked'), {
        code: 'ERR_VIRGOSCORPIO_HUB_AI_TASK_FORBIDDEN', statusCode: 403
      });
    },
    handler: async () => { handlerCalled = true; return {}; }
  });

  const result = await worker.processOne(job);
  assert.equal(result.blocked, true);
  assert.equal(handlerCalled, false);
  assert.equal(store.calls.some(call => call.block?.errorCode === 'ERR_VIRGOSCORPIO_HUB_AI_TASK_FORBIDDEN'), true);
  assert.equal(store.calls.some(call => call.fail), false);
  assert.equal(store.calls.some(call => call.complete), false);
});

test('AI queue worker treats provider 4xx as provider failure rather than authorization block', async () => {
  const store = queueStore();
  const worker = createAITaskQueueWorker({
    queueStore: store,
    workerId: 'worker-test',
    leaseMs: 300,
    resolveProvider: async () => ({ provider: 'mock', model: 'mock-v1' }),
    authorizeTask: async ({ task: currentTask, provider, markClaimExecuting }) => ({
      siteId: currentTask.siteId, actorId: currentTask.actorId, provider,
      executionStarted: await markClaimExecuting()
    }),
    handler: async () => {
      throw Object.assign(new Error('provider rejected request'), {
        code: 'ERR_PROVIDER_REJECTED', statusCode: 400
      });
    }
  });

  const result = await worker.processOne(job);
  assert.equal(result.retried, false);
  assert.equal(store.calls.some(call => call.fail?.errorCode === 'ERR_PROVIDER_REJECTED'), true);
  assert.equal(store.calls.some(call => call.block), false);
});

test('AI queue worker records exhausted/non-retryable failure as terminal', async () => {
  const store = queueStore();
  const worker = createAITaskQueueWorker({
    queueStore: store,
    workerId: 'worker-test',
    leaseMs: 300,
    resolveProvider: async () => ({ provider: 'mock', model: 'mock-v1' }),
    authorizeTask: async ({ task: currentTask, provider, markClaimExecuting }) => ({
      siteId: currentTask.siteId, actorId: currentTask.actorId, provider,
      executionStarted: await markClaimExecuting()
    }),
    handler: async () => { throw Object.assign(new Error('provider failed'), { code: 'ERR_PROVIDER_FAILURE' }); }
  });
  const result = await worker.processOne(job);
  assert.equal(result.retried, false);
  const failure = store.calls.find(call => call.fail);
  assert.equal(failure.fail.retryable, false);
});

test('AI queue worker validates contracts and uses deterministic bounded backoff', () => {
  assert.equal(retryDelayMs(1), 1000);
  assert.equal(retryDelayMs(3), 4000);
  assert.equal(retryDelayMs(20), 300000);
  assert.throws(() => createAITaskQueueWorker({}), /queueStore/);
  assert.throws(() => createAITaskQueueWorker({
    queueStore: queueStore(),
    resolveProvider: async () => ({ provider: 'mock', model: 'mock-v1' }),
    handler: async () => ({})
  }), /authorizeTask/);
});

test('AI queue worker aborts provider work on worker shutdown without marking the claim complete or failed', async () => {
  const store = queueStore();
  const worker = createAITaskQueueWorker({
    queueStore: store,
    workerId: 'worker-test',
    leaseMs: 300,
    resolveProvider: async () => ({ provider: 'mock', model: 'mock-v1' }),
    authorizeTask: async ({ task: currentTask, provider, markClaimExecuting }) => ({
      siteId: currentTask.siteId, actorId: currentTask.actorId, provider,
      executionStarted: await markClaimExecuting()
    }),
    handler: async ({ signal }) => new Promise((resolve, reject) => {
      const abort = () => reject(signal.reason);
      if (signal.aborted) abort();
      else signal.addEventListener('abort', abort, { once: true });
    })
  });
  const controller = new AbortController();
  const pending = worker.processOne(job, { signal: controller.signal });
  await new Promise(resolve => setTimeout(resolve, 20));
  controller.abort(new Error('shutdown'));
  const result = await pending;
  assert.equal(result.aborted, true);
  assert.equal(store.calls.some(call => call.fail), false);
  assert.equal(store.calls.some(call => call.complete), false);
});

test('AI queue worker does not retry unknown programming errors by default', async () => {
  const store = queueStore();
  const worker = createAITaskQueueWorker({
    queueStore: store,
    workerId: 'worker-test',
    leaseMs: 300,
    resolveProvider: async () => ({ provider: 'mock', model: 'mock-v1' }),
    authorizeTask: async ({ task: currentTask, provider, markClaimExecuting }) => ({
      siteId: currentTask.siteId, actorId: currentTask.actorId, provider,
      executionStarted: await markClaimExecuting()
    }),
    handler: async () => { throw new TypeError('unexpected shape'); }
  });
  const result = await worker.processOne(job);
  assert.equal(result.retried, false);
  const failure = store.calls.find(call => call.fail);
  assert.equal(failure.fail.retryable, false);
  assert.equal(failure.fail.errorCode, 'ERR_VIRGOSCORPIO_HUB_AI_FAILURE');
});

test('AI queue worker binds the authorized candidate inside the authorization transaction', async () => {
  const store = queueStore();
  const candidates = [
    { provider: 'openai-compatible', model: 'external-model', profileId: 'external-primary' },
    { provider: 'mock', model: 'mock-v1', profileId: 'local-safe' }
  ];
  const queryable = { async query() { return { rows: [], rowCount: 1 }; } };
  const events = [];
  let handledProvider = null;
  const worker = createAITaskQueueWorker({
    queueStore: store,
    workerId: 'worker-test',
    leaseMs: 300,
    resolveProvider: async () => candidates,
    authorizeTask: async ({ task: currentTask, candidates: available, markClaimExecuting }) => {
      const selected = available[1];
      const executionStarted = await markClaimExecuting(queryable, selected);
      return {
        siteId: currentTask.siteId,
        actorId: currentTask.actorId,
        provider: selected.provider,
        model: selected.model,
        profileId: selected.profileId,
        executionStarted
      };
    },
    handler: async ({ provider }) => {
      handledProvider = provider.profileId;
      return { selected: provider.profileId };
    },
    onProviderAttempt: event => events.push(event)
  });

  const result = await worker.processOne(job);
  assert.equal(result.ok, true);
  assert.equal(handledProvider, 'local-safe');
  assert.deepEqual(events.map(event => event.profileId), ['local-safe', 'local-safe']);
  const start = store.calls.find(call => call.start);
  const execution = store.calls.find(call => call.executionStarted);
  assert.equal(start.start.provider, 'mock');
  assert.equal(start.start.model, 'mock-v1');
  assert.equal(start.start.queryable, queryable);
  assert.equal(execution.executionStarted.queryable, queryable);
  assert.equal(store.calls.some(call => call.start?.provider === 'openai-compatible'), false);
});

test('AI queue worker records normalized provider usage after a successful execution', async () => {
  const store = queueStore();
  const executions = [];
  const worker = createAITaskQueueWorker({
    queueStore: store,
    workerId: 'worker-test',
    leaseMs: 300,
    resolveProvider: async () => ({ provider: 'mock', model: 'mock-v1', profileId: 'primary', protocol: 'mock' }),
    authorizeTask: async ({ task: currentTask, provider, markClaimExecuting }) => ({
      siteId: currentTask.siteId, actorId: currentTask.actorId, provider,
      executionStarted: await markClaimExecuting()
    }),
    handler: async ({ onUsage }) => {
      onUsage({
        provider: 'mock',
        model: 'mock-v1',
        profileId: 'primary',
        protocol: 'mock',
        usage: { inputTokens: 12, outputTokens: 5, totalTokens: 17, raw: 'must-not-persist' },
        rawResponse: 'must-not-persist'
      });
      return { result: 'safe' };
    },
    onProviderExecution: event => executions.push(event)
  });

  const result = await worker.processOne(job);
  assert.equal(result.ok, true);
  assert.equal(executions.length, 1);
  assert.equal(executions[0].status, 'succeeded');
  assert.equal(executions[0].providerOutcome, 'succeeded');
  assert.equal(executions[0].provider, 'mock');
  assert.equal(executions[0].model, 'mock-v1');
  assert.equal(executions[0].profileId, 'primary');
  assert.equal(executions[0].attempt, 1);
  assert.deepEqual(executions[0].usage, {
    inputTokens: 12, outputTokens: 5, totalTokens: 17
  });
  assert.equal(JSON.stringify(executions[0]).includes('must-not-persist'), false);
  assert.equal(Object.hasOwn(executions[0], 'payload'), false);
});

test('AI queue worker preserves provider usage when output validation fails after dispatch', async () => {
  const store = queueStore();
  const executions = [];
  const worker = createAITaskQueueWorker({
    queueStore: store,
    workerId: 'worker-test',
    leaseMs: 300,
    resolveProvider: async () => ({ provider: 'mock', model: 'mock-v1' }),
    authorizeTask: async ({ task: currentTask, provider, markClaimExecuting }) => ({
      siteId: currentTask.siteId, actorId: currentTask.actorId, provider,
      executionStarted: await markClaimExecuting()
    }),
    handler: async ({ onUsage }) => {
      onUsage({
        provider: 'mock', model: 'mock-v1',
        usage: { inputTokens: 9, outputTokens: 2, totalTokens: 11 }
      });
      throw Object.assign(new Error('generated result failed schema validation'), {
        code: 'ERR_VIRGOSCORPIO_HUB_AI_SCHEMA'
      });
    },
    onProviderExecution: event => executions.push(event)
  });

  const result = await worker.processOne(job);
  assert.equal(result.retried, false);
  assert.equal(executions.length, 1);
  assert.equal(executions[0].status, 'failed');
  assert.equal(executions[0].providerOutcome, 'succeeded');
  assert.equal(executions[0].usage.totalTokens, 11);
  assert.equal(executions[0].errorCode, 'ERR_VIRGOSCORPIO_HUB_AI_SCHEMA');
});
