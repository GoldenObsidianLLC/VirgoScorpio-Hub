'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createAITaskQueueWorker } = require('../packages/ai/src/queue-worker');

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

function queueStore() {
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
    async blockClaim(input) { calls.push({ block: input }); return { blocked: true }; }
  };
}

test('AI queue worker does not treat positive Retry-After as replay authorization after dispatch', async () => {
  const store = queueStore();
  let handlerCalls = 0;
  const worker = createAITaskQueueWorker({
    queueStore: store,
    workerId: 'worker-test',
    leaseMs: 300,
    resolveProvider: async () => ({ provider: 'mock', model: 'mock-v1' }),
    authorizeTask: async ({ task: currentTask, provider, markClaimExecuting }) => ({
      siteId: currentTask.siteId,
      actorId: currentTask.actorId,
      provider,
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
