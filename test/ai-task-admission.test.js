'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { isAIQueueAdmissionEnabled, createAITaskAdmissionService } = require('../apps/api/src/ai-task-admission');

const SITE = '11111111-1111-4111-8111-111111111111';
const ACTOR = '33333333-3333-4333-8333-333333333333';
const TASK = '55555555-5555-4555-8555-555555555555';
const input = {
  actor: { user: { id: ACTOR } },
  siteId: SITE,
  taskType: 'content_assist',
  payload: { text: 'Make this clearer', operation: 'make-clearer', tone: 'clear and professional', dataClassification: 'public' },
  inputChars: 17,
  requestId: 'request-1234',
  idempotencyKey: 'request-key-123456'
};

function createHarness({ replay = false, reserveError = null, queueStore = null } = {}) {
  const state = { transactionCalls: 0, authorized: [], governed: [], reservations: [], queueCalls: [] };
  const queryable = { transaction: true };
  const queue = queueStore || {
    async createAndEnqueue(options) {
      state.queueCalls.push(options);
      return {
        task: { id: TASK, siteId: SITE, actorId: ACTOR, taskType: 'content_assist', status: 'queued' },
        queue: { taskId: TASK },
        idempotentReplay: replay
      };
    }
  };
  const service = createAITaskAdmissionService({
    pool: { connect() {} },
    async withTransaction(pool, callback) {
      state.transactionCalls += 1;
      return callback(queryable);
    },
    async getQueueStore() { return queue; },
    async authorizeCapability(options) { state.authorized.push(options); },
    async authorizeRequest(options) {
      state.governed.push(options);
      return { provider: 'mock', classification: 'public' };
    },
    async reserveUsage(options) {
      state.reservations.push(options);
      if (reserveError) throw reserveError;
    }
  });
  return { service, state, queryable };
}

test('durable AI admission requires both explicit admission and worker gates, plus production approval', () => {
  assert.equal(isAIQueueAdmissionEnabled({}), false);
  assert.equal(isAIQueueAdmissionEnabled({
    VIRGOSCORPIO_HUB_AI_QUEUE_ADMISSION_ENABLED: 'true'
  }), false);
  assert.equal(isAIQueueAdmissionEnabled({
    VIRGOSCORPIO_HUB_AI_QUEUE_ADMISSION_ENABLED: 'true',
    VIRGOSCORPIO_HUB_AI_QUEUE_WORKER_ENABLED: 'true'
  }), true);
  assert.equal(isAIQueueAdmissionEnabled({
    NODE_ENV: 'production',
    VIRGOSCORPIO_HUB_AI_QUEUE_ADMISSION_ENABLED: 'true',
    VIRGOSCORPIO_HUB_AI_QUEUE_WORKER_ENABLED: 'true'
  }), false);
  assert.equal(isAIQueueAdmissionEnabled({
    NODE_ENV: 'production',
    VIRGOSCORPIO_HUB_AI_QUEUE_ADMISSION_ENABLED: 'true',
    VIRGOSCORPIO_HUB_AI_QUEUE_WORKER_ENABLED: 'true',
    VIRGOSCORPIO_HUB_WORKER_APPROVED: 'true'
  }), true);
});

test('new durable AI admission authorizes, queues, and reserves quota in one transaction', async () => {
  const { service, state, queryable } = createHarness();
  const result = await service.admit(input);
  assert.equal(result.idempotentReplay, false);
  assert.equal(state.transactionCalls, 1);
  assert.equal(state.authorized.length, 1);
  assert.equal(state.authorized[0].queryable, queryable);
  assert.equal(state.authorized[0].capability, 'ai:use');
  assert.equal(state.governed[0].queryable, queryable);
  assert.equal(state.queueCalls[0].queryable, queryable);
  assert.match(state.queueCalls[0].requestFingerprint, /^[a-f0-9]{64}$/);
  assert.equal(state.reservations.length, 1);
  assert.equal(state.reservations[0].queryable, queryable);
});

test('an exact idempotent replay reauthorizes but does not reserve quota again', async () => {
  const { service, state } = createHarness({ replay: true });
  const result = await service.admit(input);
  assert.equal(result.idempotentReplay, true);
  assert.equal(state.transactionCalls, 1);
  assert.equal(state.authorized.length, 1);
  assert.equal(state.governed.length, 1);
  assert.equal(state.queueCalls.length, 1);
  assert.equal(state.reservations.length, 0);
});

test('quota failure propagates so the enclosing transaction rolls back the queue admission', async () => {
  const failure = Object.assign(new Error('quota exceeded'), { statusCode: 429 });
  const { service, state } = createHarness({ reserveError: failure });
  await assert.rejects(service.admit(input), error => error === failure);
  assert.equal(state.queueCalls.length, 1);
  assert.equal(state.reservations.length, 1);
});

test('durable admission rejects actors without a persistent user identity', async () => {
  const { service, state } = createHarness();
  await assert.rejects(
    service.admit({ ...input, actor: { user: {} } }),
    { code: 'ERR_VIRGOSCORPIO_HUB_AI_TASK_ACTOR_REQUIRED', statusCode: 401 }
  );
  assert.equal(state.transactionCalls, 0);
  assert.equal(state.queueCalls.length, 0);
});

test('durable admission fails closed when encrypted queue storage is unavailable', async () => {
  const unavailable = createAITaskAdmissionService({
    pool: { connect() {} },
    async withTransaction() { assert.fail('Unavailable queue must fail before opening a transaction.'); },
    async getQueueStore() { return null; },
    async authorizeCapability() {},
    async authorizeRequest() {},
    async reserveUsage() {}
  });
  await assert.rejects(
    unavailable.admit(input),
    { code: 'ERR_VIRGOSCORPIO_HUB_AI_QUEUE_UNAVAILABLE', statusCode: 503 }
  );
});
