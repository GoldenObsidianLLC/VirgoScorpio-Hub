'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createAITaskSubmissionRouteHandlers } = require('../apps/api/src/ai-task-submission-routes');

const SITE = '11111111-1111-4111-8111-111111111111';
const ACTOR = '33333333-3333-4333-8333-333333333333';
const TASK = '55555555-5555-4555-8555-555555555555';

function routeFailure(statusCode, code, message) {
  return Object.assign(new Error(message), { statusCode, code });
}

function createHarness({ admission = null, body = null, siteId = SITE } = {}) {
  const state = { reads: [], ensure: [], admissions: [] };
  const handler = createAITaskSubmissionRouteHandlers({
    async readJson(req, maxBytes) {
      state.reads.push(maxBytes);
      return body || req.body;
    },
    async ensureSiteCapability(actor, url, requestBody, req) {
      state.ensure.push({ actorId: actor.user?.id, siteId: requestBody.siteId || url.searchParams.get('siteId') });
      return siteId;
    },
    async admit(input) {
      state.admissions.push(input);
      return admission || {
        task: {
          id: TASK, siteId: SITE, actorId: ACTOR, requestId: 'request-1234',
          taskType: 'content_assist', status: 'queued', provider: null, model: null,
          inputChars: 18, outputChars: 0, latencyMs: null, errorCode: null,
          version: 1, createdAt: '2026-12-20T00:00:00.000Z',
          startedAt: null, completedAt: null, updatedAt: '2026-12-20T00:00:00.000Z'
        },
        idempotentReplay: false
      };
    },
    sendJson(res, statusCode, payload) {
      res.statusCode = statusCode;
      res.payload = payload;
      return true;
    },
    fail: routeFailure
  });

  async function call(path = '/api/v1/ai/tasks?siteId=' + SITE, {
    method = 'POST',
    requestBody = { taskType: 'content_assist', payload: { text: 'Make this clearer' } },
    headers = { 'idempotency-key': 'request-key-123456' }
  } = {}) {
    const req = { method, headers, body: requestBody };
    const res = {};
    const url = new URL(path, 'http://localhost');
    const handled = await handler.handle({
      req, res, url, actor: { user: { id: ACTOR } }, requestId: 'request-1234'
    });
    return { handled, res };
  }

  return { call, state };
}

test('AI task submission returns 202 and the sanitized queued task', async () => {
  const { call, state } = createHarness();
  const response = await call();
  assert.equal(response.handled, true);
  assert.equal(response.res.statusCode, 202);
  assert.equal(response.res.payload.task.id, TASK);
  assert.equal(response.res.payload.idempotentReplay, false);
  assert.equal(response.res.payload.humanReviewRequired, true);
  assert.equal(Object.hasOwn(response.res.payload.task, 'actorId'), false);
  assert.equal(Object.hasOwn(response.res.payload.task, 'requestFingerprint'), false);
  assert.equal(state.admissions.length, 1);
  assert.equal(state.admissions[0].taskType, 'content_assist');
  assert.equal(state.admissions[0].payload.operation, 'make-clearer');
  assert.equal(state.admissions[0].payload.tone, 'clear and professional');
  assert.equal(state.admissions[0].inputChars, 17);
  assert.equal(state.admissions[0].idempotencyKey, 'request-key-123456');
  assert.equal(state.reads[0], 160 * 1024);
});

test('matching idempotent replay returns 200', async () => {
  const { call } = createHarness({
    admission: {
      task: {
        id: TASK, siteId: SITE, requestId: 'request-original', taskType: 'content_assist',
        status: 'running', inputChars: 18, version: 2,
        createdAt: '2026-12-20T00:00:00.000Z'
      },
      idempotentReplay: true
    }
  });
  const response = await call();
  assert.equal(response.res.statusCode, 200);
  assert.equal(response.res.payload.idempotentReplay, true);
});

test('submission requires a well-formed Idempotency-Key header', async t => {
  const { call, state } = createHarness();
  for (const headers of [{}, { 'idempotency-key': 'short' }, { 'idempotency-key': ['first-key-123', 'second-key-123'] }]) {
    await t.test(JSON.stringify(headers), async () => {
      await assert.rejects(
        call('/api/v1/ai/tasks?siteId=' + SITE, { headers }),
        { code: 'ERR_VIRGOSCORPIO_HUB_AI_IDEMPOTENCY_KEY_REQUIRED', statusCode: 400 }
      );
    });
  }
  assert.equal(state.admissions.length, 0);
});

test('submission rejects unknown envelope fields and unsupported task payload fields', async t => {
  const { call, state } = createHarness();
  await assert.rejects(
    call('/api/v1/ai/tasks?siteId=' + SITE, {
      requestBody: { taskType: 'content_assist', payload: { text: 'hello' }, bypassQuota: true }
    }),
    { code: 'ERR_VIRGOSCORPIO_HUB_AI_TASK_SUBMISSION_INVALID', statusCode: 400 }
  );
  await assert.rejects(
    call('/api/v1/ai/tasks?siteId=' + SITE, {
      requestBody: { taskType: 'content_assist', payload: { text: 'hello', provider: 'arbitrary' } }
    }),
    { code: 'ERR_VIRGOSCORPIO_HUB_AI_TASK_PAYLOAD_INVALID', statusCode: 400 }
  );
  assert.equal(state.admissions.length, 0);
});

test('submission requires a selected valid site before admission', async () => {
  const { call, state } = createHarness({ siteId: null });
  await assert.rejects(
    call('/api/v1/ai/tasks'),
    { code: 'ERR_VIRGOSCORPIO_HUB_SITE_REQUIRED', statusCode: 400 }
  );
  assert.equal(state.admissions.length, 0);
});

test('unrelated paths and methods remain available to the API dispatcher', async () => {
  const { call } = createHarness();
  assert.equal((await call('/api/v1/ai/tasks', { method: 'GET' })).handled, false);
  assert.equal((await call('/api/v1/ai/tasks/55555555-5555-4555-8555-555555555555')).handled, false);
});
