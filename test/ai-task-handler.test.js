'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { validateAITaskPayload } = require('../packages/ai/src/task-contracts');
const { createAITaskHandler } = require('../apps/worker/src/ai-task-handler');
const { isAIQueueWorkerEnabled, createAIWorkerRuntime } = require('../apps/worker/src/ai-task-worker');

const SITE = '11111111-1111-4111-8111-111111111111';
const ACTOR = '33333333-3333-4333-8333-333333333333';

test('AI task payload validation accepts the four explicit task contracts', () => {
  assert.equal(validateAITaskPayload('page_draft', { prompt: 'Draft', siteContext: '' }).prompt, 'Draft');
  assert.equal(validateAITaskPayload('content_assist', { text: 'Hello' }).text, 'Hello');
  assert.equal(validateAITaskPayload('seo', { title: 'Title', content: 'Body' }).title, 'Title');
  assert.equal(validateAITaskPayload('translate', { text: 'Hello', targetLanguage: 'French' }).targetLanguage, 'French');
});

test('AI task payload defaults normalize to the same effective request semantics', () => {
  const omitted = validateAITaskPayload('content_assist', { text: 'Hello' });
  const explicit = validateAITaskPayload('content_assist', {
    text: 'Hello', operation: 'make-clearer',
    tone: 'clear and professional', dataClassification: 'public'
  });
  assert.deepEqual(omitted, explicit);
  assert.deepEqual(validateAITaskPayload('page_draft', { prompt: 'Draft this page' }), {
    prompt: 'Draft this page', siteContext: '', dataClassification: 'public'
  });
});

test('AI task payload validation rejects unknown fields, malformed types and invalid classifications', () => {
  const invalid = [
    ['unknown', {}],
    ['page_draft', { prompt: 'Draft', handler: 'arbitrary' }],
    ['page_draft', { prompt: '' }],
    ['page_draft', { prompt: 'Draft', dataClassification: 'top-secret' }],
    ['content_assist', { text: 'Hello', operation: 'execute' }],
    ['seo', { title: 'Title', content: 42 }],
    ['translate', { text: 'Hello', targetLanguage: 'F\nrench' }],
    ['translate', { text: 'Hello', targetLanguage: 'F' }]
  ];
  for (const [taskType, payload] of invalid) {
    assert.throws(() => validateAITaskPayload(taskType, payload), {
      code: 'ERR_VIRGOSCORPIO_HUB_AI_TASK_PAYLOAD_INVALID'
    });
  }
});

test('AI task handler dispatches only the declared task type to its matching service method', async () => {
  const calls = [];
  const aiService = Object.fromEntries([
    'generatePageDraft', 'assistContent', 'generateSeo', 'translate'
  ].map(name => [name, async input => { calls.push({ name, input }); return { ok: true }; }]));
  const handler = createAITaskHandler({ aiService });
  const task = { taskType: 'content_assist', siteId: SITE, actorId: ACTOR };
  const authorization = { siteId: SITE, actorId: ACTOR };
  const onUsage = event => calls.push({ name: 'usage', input: event });
  const result = await handler({
    task, payload: { text: 'Hello', operation: 'proofread' }, authorization, onUsage
  });
  assert.deepEqual(result, { ok: true });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].name, 'assistContent');
  assert.equal(calls[0].input.actor, ACTOR);
  assert.equal(calls[0].input.operation, 'proofread');
  assert.equal(calls[0].input.onUsage, onUsage);
});

test('AI task handler rejects mismatched authorization before service dispatch', async () => {
  let called = false;
  const aiService = Object.fromEntries([
    'generatePageDraft', 'assistContent', 'generateSeo', 'translate'
  ].map(name => [name, async () => { called = true; return {}; }]));
  const handler = createAITaskHandler({ aiService });
  await assert.rejects(() => handler({
    task: { taskType: 'page_draft', siteId: SITE, actorId: ACTOR },
    payload: { prompt: 'Draft' },
    authorization: { siteId: SITE, actorId: '44444444-4444-4444-8444-444444444444' }
  }), { statusCode: 403 });
  assert.equal(called, false);
});

test('AI queue worker remains disabled unless explicitly enabled', () => {
  assert.equal(isAIQueueWorkerEnabled({}), false);
  assert.equal(isAIQueueWorkerEnabled({ VIRGOSCORPIO_HUB_AI_QUEUE_WORKER_ENABLED: 'false' }), false);
  assert.equal(isAIQueueWorkerEnabled({ VIRGOSCORPIO_HUB_AI_QUEUE_WORKER_ENABLED: 'true' }), true);
  const pool = { query() {}, connect() {} };
  const logger = { info() {}, warn() {}, error() {} };
  assert.throws(() => createAIWorkerRuntime({
    pool, env: {}, logger
  }), { code: 'ERR_VIRGOSCORPIO_HUB_AI_QUEUE_WORKER_DISABLED' });
  assert.throws(() => createAIWorkerRuntime({
    pool,
    env: {
      NODE_ENV: 'production',
      VIRGOSCORPIO_HUB_AI_QUEUE_WORKER_ENABLED: 'true'
    },
    logger
  }), { code: 'ERR_VIRGOSCORPIO_HUB_AI_WORKER_NOT_APPROVED' });
});
