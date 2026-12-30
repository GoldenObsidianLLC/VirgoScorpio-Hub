'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createApiServer, sameSecret } = require('../apps/api/src/server');
const { createAIService } = require('../packages/ai/src/service');
const { createAIProviderFromEnv } = require('../packages/ai/src/provider-factory');

test('shared secret comparison is byte-safe, constant-time for equal lengths, and rejects mismatches', () => {
  assert.equal(sameSecret('test-secret', 'test-secret'), true);
  assert.equal(sameSecret('test-secret', 'wrong-secret'), false);
  assert.equal(sameSecret('short', 'longer-secret'), false);
  assert.equal(sameSecret('', 'non-empty'), false);
  assert.equal(sameSecret('expected', ''), false);
  assert.equal(sameSecret('high-entropy-token-01', 'high-entropy-token-01'), true);
  assert.equal(sameSecret('high-entropy-token-01', 'high-entropy-token-02'), false);
  const unicodeSecret = 'h' + String.fromCharCode(0x00e9) + 'llo';
  assert.equal(sameSecret(unicodeSecret, unicodeSecret), true);
  assert.equal(sameSecret('🔐token', '🔐token'), true);
});

async function withServer(fn, envExtra = {}, serverOptions = {}) {
  const server = createApiServer({
    env: { NODE_ENV: 'test', VIRGOSCORPIO_HUB_API_TOKEN: 'test-secret-token', AI_PROVIDER: 'mock', MAX_REQUEST_BYTES: '16384', RATE_LIMIT_MAX_REQUESTS: '100', ...envExtra },
    logger: { error() {} },
    ...serverOptions
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try { await fn(`http://127.0.0.1:${server.address().port}`); }
  finally { await new Promise(resolve => server.close(resolve)); await server.virgoScorpioHub.close(); }
}

test('health endpoint is public and reports renderer and AI', async () => {
  await withServer(async base => {
    const res = await fetch(`${base}/health`);
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.equal(data.service, 'virgoscorpio-hub-api');
    assert.equal(data.version, require('../package.json').version);
    assert.equal(data.ai.provider, 'mock');
  });
});

test('API startup enforces exact deployment-owned data-processing policy without exposing endpoint URLs', async () => {
  const endpointBaseUrl = 'http://127.0.0.1:8000/v1';
  const aiService = createAIService({
    provider: createAIProviderFromEnv({
      AI_PROVIDER: 'openai-compatible',
      AI_MODEL: 'pinned-model',
      AI_API_KEY: '',
      AI_BASE_URL: endpointBaseUrl
    }),
    env: { AI_ALLOWED_PROVIDERS: 'openai-compatible', AI_ALLOW_EXTERNAL_CONTENT: 'true' }
  });
  const dataProcessingPolicy = {
    version: 1,
    policy: {
      allowedProcessingRegions: ['local'],
      allowedStorageRegions: [],
      maxRetentionDays: 0,
      allowTrainingUse: false
    },
    entries: [{
      scope: 'api', profileId: 'api-default', provider: 'openai-compatible',
      model: 'pinned-model', protocol: 'openai-chat-completions', endpointBaseUrl,
      processingRegions: ['local'], storageRegions: [], retentionDays: 0,
      trainingUse: false, sourceUrl: 'https://docs.vendor.example/privacy',
      verifiedAt: '2026-12-01'
    }]
  };
  assert.throws(() => createApiServer({
    env: {
      NODE_ENV: 'test', VIRGOSCORPIO_HUB_API_TOKEN: 'test-secret-token',
      AI_DATA_PROCESSING_POLICY_REQUIRED: 'true'
    },
    logger: { error() {} },
    aiService
  }), error => error.code === 'ERR_VIRGOSCORPIO_HUB_AI_DATA_PROCESSING_POLICY_REQUIRED');
  const server = createApiServer({
    env: {
      NODE_ENV: 'test', VIRGOSCORPIO_HUB_API_TOKEN: 'test-secret-token',
      AI_DATA_PROCESSING_POLICY_REQUIRED: 'true',
      AI_DATA_PROCESSING_POLICY_JSON: JSON.stringify(dataProcessingPolicy)
    },
    logger: { error() {} },
    aiService
  });
  assert.equal(server.virgoScorpioHub.aiDataProcessingPolicy.required, true);
  assert.equal(server.virgoScorpioHub.aiDataProcessingPolicy.get('api-default').endpointBaseUrl, endpointBaseUrl);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const response = await fetch('http://127.0.0.1:' + server.address().port + '/health');
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.ai.provider, 'openai-compatible');
    assert.equal(body.ai.endpointBaseUrl, undefined);
    assert.equal(JSON.stringify(body).includes(endpointBaseUrl), false);
  } finally {
    await new Promise(resolve => server.close(resolve));
    await server.virgoScorpioHub.close();
  }
});

test('API requires bearer token', async () => {
  await withServer(async base => {
    const res = await fetch(`${base}/api/v1/ai/status`);
    assert.equal(res.status, 401);
    assert.equal((await res.json()).code, 'ERR_VIRGOSCORPIO_HUB_UNAUTHORIZED');
  });
});

test('developer token is denied from site creation before request-body parsing', async () => {
  await withServer(async base => {
    const response = await fetch(base + '/api/v1/sites', {
      method: 'POST',
      headers: { authorization: 'Bearer test-secret-token', 'content-type': 'application/json' },
      body: '{invalid-json',
    });
    const payload = await response.json();
    assert.equal(response.status, 403);
    assert.equal(payload.code, 'ERR_VIRGOSCORPIO_HUB_FORBIDDEN');
  });
});

test('page-draft endpoint returns validated proposal, not a published record', async () => {
  await withServer(async base => {
    const res = await fetch(`${base}/api/v1/ai/page-draft`, {
      method: 'POST', headers: { authorization: 'Bearer test-secret-token', 'content-type': 'application/json' },
      body: JSON.stringify({ prompt: 'Create a simple landing page' })
    });
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.equal(data.status, 'draft-proposal');
    assert.equal(data.saved, false);
    assert.equal(data.published, false);
    assert.equal(data.document.type, 'page');
  });
});

test('consumer AI stream route emits validated SSE lifecycle events and releases its quota lease', async () => {
  let calls = 0;
  let acquired = 0;
  let released = 0;
  let receivedInput = null;
  const aiService = {
    providerInfo() {
      return { provider: 'mock', model: 'stream-route-test', capabilities: { streaming: true } };
    },
    async assistContentStream(input) {
      calls += 1;
      receivedInput = input;
      return {
        result: { text: 'A complete validated suggestion.', status: 'suggestion', saved: false },
        usage: { inputTokens: 12, outputTokens: 8, totalTokens: 20 }
      };
    }
  };
  const aiStreamLimiter = {
    async acquire(scope) {
      acquired += 1;
      assert.equal(scope.principalId, 'local-developer');
      return { async renew() { return true; }, async release() { released += 1; } };
    }
  };

  await withServer(async base => {
    const response = await fetch(base + '/api/v1/ai/content-assist/stream', {
      method: 'POST',
      headers: { authorization: 'Bearer test-secret-token', 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'Improve this.', operation: 'make-clearer', tone: 'direct' })
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'text/event-stream; charset=utf-8');
    assert.equal(response.headers.get('cache-control'), 'no-store, no-transform');
    assert.equal(response.headers.get('x-accel-buffering'), 'no');
    const frames = (await response.text()).trim().split('\n\n');
    assert.equal(frames.length, 2);
    const events = frames.map(frame => {
      const lines = frame.split('\n');
      const payload = JSON.parse(lines[1].slice('data: '.length));
      assert.equal(lines[0], 'event: ' + payload.type);
      return payload;
    });
    assert.deepEqual(events.map(event => event.type), ['stream.started', 'stream.completed']);
    assert.deepEqual(events.map(event => event.sequence), [0, 1]);
    assert.equal(events[0].data.taskType, 'content_assist');
    assert.equal(events[0].data.outputMode, 'validated-result');
    assert.deepEqual(events[1].data.result, {
      text: 'A complete validated suggestion.', status: 'suggestion', saved: false, humanReviewRequired: true
    });
    assert.deepEqual(events[1].data.validation, { valid: true });
    assert.deepEqual(events[1].data.usage, { inputTokens: 12, outputTokens: 8, totalTokens: 20 });
    assert.equal(JSON.stringify(events).includes('text_delta'), false);
    assert.equal(calls, 1);
    assert.equal(receivedInput.text, 'Improve this.');
    assert.equal(receivedInput.operation, 'make-clearer');
    assert.equal(receivedInput.tone, 'direct');
    assert.equal(receivedInput.signal.aborted, false);
    assert.equal(acquired, 1);
    assert.equal(released, 1);
  }, {
    VIRGOSCORPIO_HUB_AI_STREAMING_ENABLED: 'true'
  }, { aiService, aiStreamLimiter });
});

test('consumer AI stream route rejects disabled and ineligible profiles before SSE headers', async () => {
  let calls = 0;
  const aiService = {
    providerInfo() {
      return { provider: 'mock', model: 'buffered-only', capabilities: { streaming: false } };
    },
    async assistContentStream() {
      calls += 1;
      throw new Error('stream method must not be called');
    }
  };

  await withServer(async base => {
    const disabled = await fetch(base + '/api/v1/ai/content-assist/stream', {
      method: 'POST',
      headers: { authorization: 'Bearer test-secret-token', 'content-type': 'application/json' },
      body: '{invalid-json'
    });
    assert.equal(disabled.status, 503);
    assert.equal((await disabled.json()).code, 'ERR_VIRGOSCORPIO_HUB_AI_STREAMING_DISABLED');
  });

  await withServer(async base => {
    const ineligible = await fetch(base + '/api/v1/ai/content-assist/stream', {
      method: 'POST',
      headers: { authorization: 'Bearer test-secret-token', 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'Do not dispatch.' })
    });
    assert.equal(ineligible.status, 503);
    assert.equal((await ineligible.json()).code, 'ERR_VIRGOSCORPIO_HUB_AI_STREAMING_UNAVAILABLE');
    assert.equal(calls, 0);
  }, { VIRGOSCORPIO_HUB_AI_STREAMING_ENABLED: 'true' }, { aiService });
});

test('consumer AI stream disconnect aborts provider work and releases its quota lease', async () => {
  let providerAbortedResolve;
  const providerAborted = new Promise(resolve => { providerAbortedResolve = resolve; });
  let acquired = 0;
  let released = 0;
  const aiService = {
    providerInfo() {
      return { provider: 'mock', model: 'stream-cancel-test', capabilities: { streaming: true } };
    },
    async assistContentStream({ signal }) {
      return new Promise((resolve, reject) => {
        const onAbort = () => {
          providerAbortedResolve();
          reject(Object.assign(new Error('client disconnected'), {
            code: 'ERR_VIRGOSCORPIO_HUB_AI_CANCELLED',
            statusCode: 499
          }));
        };
        if (signal.aborted) onAbort();
        else signal.addEventListener('abort', onAbort, { once: true });
      });
    }
  };
  const aiStreamLimiter = {
    async acquire() {
      acquired += 1;
      return { async renew() { return true; }, async release() { released += 1; } };
    }
  };

  await withServer(async base => {
    const controller = new AbortController();
    const response = await fetch(base + '/api/v1/ai/content-assist/stream', {
      method: 'POST',
      signal: controller.signal,
      headers: { authorization: 'Bearer test-secret-token', 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'Cancel this stream.' })
    });
    assert.equal(response.status, 200);
    const reader = response.body.getReader();
    const first = await reader.read();
    assert.equal(new TextDecoder().decode(first.value).includes('stream.started'), true);
    controller.abort();
    await providerAborted;
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(acquired, 1);
    assert.equal(released, 1);
    await reader.cancel().catch(() => {});
  }, { VIRGOSCORPIO_HUB_AI_STREAMING_ENABLED: 'true' }, { aiService, aiStreamLimiter });
});

test('consumer AI stream route fails closed when a preflight quota lease expires', async () => {
  let providerCalls = 0;
  let released = 0;
  const aiService = {
    providerInfo() {
      return { provider: 'mock', model: 'expired-lease-test', capabilities: { streaming: true } };
    },
    async assistContentStream() {
      providerCalls += 1;
      return { result: { text: 'must not run' } };
    }
  };
  const aiStreamLimiter = {
    async acquire() {
      return {
        async renew() { return false; },
        async release() { released += 1; }
      };
    }
  };

  await withServer(async base => {
    const response = await fetch(base + '/api/v1/ai/content-assist/stream', {
      method: 'POST',
      headers: { authorization: 'Bearer test-secret-token', 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'Preflight lease.' })
    });
    assert.equal(response.status, 429);
    assert.equal((await response.json()).code, 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_QUOTA_EXPIRED');
    assert.equal(providerCalls, 0);
    assert.equal(released, 1);
  }, { VIRGOSCORPIO_HUB_AI_STREAMING_ENABLED: 'true' }, { aiService, aiStreamLimiter });
});

test('consumer AI stream route enforces its actor/site request-rate ceiling', async () => {
  let providerCalls = 0;
  const aiService = {
    providerInfo() {
      return { provider: 'mock', model: 'rate-limit-test', capabilities: { streaming: true } };
    },
    async assistContentStream() {
      providerCalls += 1;
      return { result: { text: 'validated' } };
    }
  };
  const aiStreamLimiter = {
    async acquire() {
      return { async renew() { return true; }, async release() {} };
    }
  };

  await withServer(async base => {
    const send = () => fetch(base + '/api/v1/ai/content-assist/stream', {
      method: 'POST',
      headers: { authorization: 'Bearer test-secret-token', 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'Rate limited.' })
    });
    const first = await send();
    assert.equal(first.status, 200);
    await first.text();
    const second = await send();
    assert.equal(second.status, 429);
    assert.equal((await second.json()).code, 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_RATE_LIMIT');
    assert.equal(providerCalls, 1);
  }, {
    VIRGOSCORPIO_HUB_AI_STREAMING_ENABLED: 'true',
    VIRGOSCORPIO_HUB_AI_STREAM_RATE_LIMIT_MAX_REQUESTS: '1'
  }, { aiService, aiStreamLimiter });
});

test('consumer AI stream route rejects exhausted distributed quota before committing SSE headers', async () => {
  let providerCalls = 0;
  const aiService = {
    providerInfo() {
      return { provider: 'mock', model: 'quota-test', capabilities: { streaming: true } };
    },
    async assistContentStream() {
      providerCalls += 1;
      return { result: { text: 'should not run' } };
    }
  };
  const aiStreamLimiter = {
    async acquire() {
      throw Object.assign(new Error('quota is full'), {
        statusCode: 429,
        code: 'ERR_VIRGOSCORPIO_HUB_REALTIME_CONNECTION_LIMIT'
      });
    }
  };

  await withServer(async base => {
    const response = await fetch(base + '/api/v1/ai/content-assist/stream', {
      method: 'POST',
      headers: { authorization: 'Bearer test-secret-token', 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'No dispatch.' })
    });
    assert.equal(response.status, 429);
    assert.equal((await response.json()).code, 'ERR_VIRGOSCORPIO_HUB_REALTIME_CONNECTION_LIMIT');
    assert.equal(providerCalls, 0);
  }, { VIRGOSCORPIO_HUB_AI_STREAMING_ENABLED: 'true' }, { aiService, aiStreamLimiter });
});

test('consumer AI stream route validates request and emits a normalized terminal failure', async () => {
  const aiService = {
    providerInfo() {
      return { provider: 'mock', model: 'stream-failure-test', capabilities: { streaming: true } };
    },
    async assistContentStream() {
      throw Object.assign(new Error('provider response details must not escape'), {
        code: 'ERR_VIRGOSCORPIO_HUB_AI_SCHEMA'
      });
    }
  };

  await withServer(async base => {
    const invalid = await fetch(base + '/api/v1/ai/content-assist/stream', {
      method: 'POST',
      headers: { authorization: 'Bearer test-secret-token', 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'hello', provider: 'client-controlled' })
    });
    assert.equal(invalid.status, 400);
    assert.equal((await invalid.json()).code, 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_REQUEST_INVALID');

    const failed = await fetch(base + '/api/v1/ai/content-assist/stream', {
      method: 'POST',
      headers: { authorization: 'Bearer test-secret-token', 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'hello' })
    });
    assert.equal(failed.status, 200);
    const frames = (await failed.text()).trim().split('\n\n');
    assert.equal(frames.length, 2);
    const terminal = JSON.parse(frames[1].split('\n')[1].slice('data: '.length));
    assert.equal(terminal.type, 'stream.failed');
    assert.deepEqual(terminal.data, {
      error: { code: 'ERR_VIRGOSCORPIO_HUB_AI_SCHEMA', category: 'validation' },
      partialOutputDisposition: 'discard'
    });
    assert.equal(JSON.stringify(terminal).includes('provider response details'), false);
  }, { VIRGOSCORPIO_HUB_AI_STREAMING_ENABLED: 'true' }, { aiService });
});

test('client disconnect cancels the governed AI task and releases the request handler', async () => {
  let startedResolve;
  let cancelledResolve;
  let providerSignal = null;
  const started = new Promise(resolve => { startedResolve = resolve; });
  const cancelled = new Promise(resolve => { cancelledResolve = resolve; });
  const siteId = '11111111-1111-4111-8111-111111111111';
  const taskId = '55555555-5555-4555-8555-555555555555';
  let taskRecord = null;
  let taskTerminalResolve;
  const taskTerminal = new Promise(resolve => { taskTerminalResolve = resolve; });
  const aiTaskStore = {
    async create(input) {
      taskRecord = { id: taskId, siteId: input.siteId, actorId: input.actorId, status: 'queued', requestId: input.requestId };
      return taskRecord;
    },
    async start(input) {
      Object.assign(taskRecord, { status: 'running', provider: input.provider, model: input.model });
      return taskRecord;
    },
    async finish(input) {
      Object.assign(taskRecord, { status: input.status, errorCode: input.errorCode || null });
      taskTerminalResolve();
      return taskRecord;
    }
  };
  const aiService = {
    providerInfo() {
      return { provider: 'mock', model: 'disconnect-test-model', mock: true, publishToolsEnabled: false };
    },
    async generatePageDraft({ signal }) {
      providerSignal = signal;
      startedResolve();
      return new Promise((resolve, reject) => {
        const abort = () => {
          cancelledResolve();
          reject(Object.assign(new Error('cancelled by client disconnect'), {
            code: 'ERR_VIRGOSCORPIO_HUB_AI_CANCELLED',
            statusCode: 499
          }));
        };
        if (signal.aborted) abort();
        else signal.addEventListener('abort', abort, { once: true });
      });
    }
  };

  await withServer(async base => {
    const controller = new AbortController();
    const pending = fetch(`${base}/api/v1/ai/page-draft`, {
      method: 'POST',
      signal: controller.signal,
      headers: { authorization: 'Bearer test-secret-token', 'content-type': 'application/json' },
      body: JSON.stringify({ prompt: 'A request that will be cancelled.' })
    });

    await started;
    assert.ok(providerSignal instanceof AbortSignal);
    controller.abort(new Error('test client disconnected'));

    await assert.rejects(pending);
    await cancelled;
    await taskTerminal;
    assert.equal(providerSignal.aborted, true);
    assert.equal(taskRecord.status, 'cancelled');
    assert.equal(taskRecord.errorCode, 'ERR_VIRGOSCORPIO_HUB_AI_CANCELLED');
  }, { VIRGOSCORPIO_HUB_DEFAULT_SITE_ID: siteId }, { aiService, aiTaskStore });
});

test('preview endpoint returns HTML with restrictive CSP', async () => {
  await withServer(async base => {
    const draftRes = await fetch(`${base}/api/v1/ai/page-draft`, {
      method: 'POST', headers: { authorization: 'Bearer test-secret-token', 'content-type': 'application/json' },
      body: JSON.stringify({ prompt: 'A simple website' })
    });
    const draft = await draftRes.json();
    const res = await fetch(`${base}/api/v1/preview`, {
      method: 'POST', headers: { authorization: 'Bearer test-secret-token', 'content-type': 'application/json' },
      body: JSON.stringify({ document: draft.document })
    });
    const html = await res.text();
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-security-policy'), /script-src 'none'/);
    assert.match(html, /<!doctype html>/i);
  });
});

test('draft persistence is disabled when no database is configured', async () => {
  await withServer(async base => {
    const draftRes = await fetch(`${base}/api/v1/ai/page-draft`, {
      method: 'POST', headers: { authorization: 'Bearer test-secret-token', 'content-type': 'application/json' },
      body: JSON.stringify({ prompt: 'A simple website' })
    });
    const draft = await draftRes.json();
    const res = await fetch(`${base}/api/v1/pages/drafts`, {
      method: 'POST', headers: { authorization: 'Bearer test-secret-token', 'content-type': 'application/json' },
      body: JSON.stringify({ document: draft.document, reviewed: true })
    });
    assert.equal(res.status, 503);
    assert.equal((await res.json()).code, 'ERR_VIRGOSCORPIO_HUB_DATABASE_DISABLED');
  });
});

test('submit-review requires a site capability and same-site ownership for edit-own authors', async () => {
  const siteId = '11111111-1111-4111-8111-111111111111';
  const authorId = '22222222-2222-4222-8222-222222222222';
  const ownContentId = '33333333-3333-4333-8333-333333333333';
  const otherContentId = '44444444-4444-4444-8444-444444444444';
  const records = new Map([
    [ownContentId, { id: ownContentId, site_id: siteId, created_by: authorId, content_type: 'page', version: 1 }],
    [otherContentId, { id: otherContentId, site_id: siteId, created_by: '55555555-5555-4555-8555-555555555555', content_type: 'page', version: 1 }],
  ]);
  const transitions = [];
  const audits = [];
  const identityService = {
    async authenticate(token) {
      if (token !== 'author-session-token') return null;
      return {
        sessionId: 'author-session',
        user: { id: authorId, email: 'author@example.test', displayName: 'Author', status: 'active' },
        memberships: [{ siteId, siteSlug: 'site-b', siteName: 'Site B', role: 'author', roles: ['author'], capabilities: ['content:read', 'content:submit-review', 'content:edit:own'] }],
      };
    },
    async authorizeSite(userId, requestedSiteId, capability) {
      if (userId !== authorId || requestedSiteId !== siteId) return false;
      return ['content:read', 'content:submit-review', 'content:edit:own'].includes(capability);
    },
    async audit(event) { audits.push(event); },
  };
  const contentStore = {
    async getById({ siteId: requestedSiteId, id }) {
      if (requestedSiteId !== siteId) return null;
      return records.get(id) || null;
    },
    async submitForReview(input) {
      transitions.push(input);
      const result = { id: input.id, site_id: siteId, status: 'in_review', version: 1, lock_version: 2 };
      if (input.onTransition) {
        await input.onTransition({ queryable: { transaction: 'test' }, result, previous: records.get(input.id), action: 'submitted_for_review' });
      }
      return result;
    },
  };

  await withServer(async base => {
    async function submit(contentId) {
      const response = await fetch(`${base}/api/v1/pages/${contentId}/submit-review`, {
        method: 'POST',
        headers: {
          authorization: 'Bearer author-session-token',
          'x-virgoscorpio-hub-site-id': siteId,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ expectedVersion: 1 }),
      });
      return { response, payload: await response.json() };
    }

    const own = await submit(ownContentId);
    assert.equal(own.response.status, 200);
    assert.equal(own.payload.status, 'in_review');
    assert.equal(transitions.length, 1);
    assert.equal(transitions[0].id, ownContentId);
    assert.equal(audits.length, 1);
    assert.equal(audits[0].action, 'content.submit-review');

    const other = await submit(otherContentId);
    assert.equal(other.response.status, 403);
    assert.equal(other.payload.code, 'ERR_VIRGOSCORPIO_HUB_FORBIDDEN');
    assert.deepEqual(transitions.map(input => input.id), [ownContentId]);
    assert.equal(audits.length, 1, 'denied ownership checks must not emit workflow audit events');
  }, {}, { identityService, contentStore });
});

test('production startup is intentionally blocked', () => {
  assert.throws(() => createApiServer({ env: { NODE_ENV: 'production' } }), /not production-ready/);
});


test('rejects bodies above configured byte limit', async () => {
  await withServer(async base => {
    const res = await fetch(`${base}/api/v1/ai/content-assist`, {
      method: 'POST', headers: { authorization: 'Bearer test-secret-token', 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'x'.repeat(3000), operation: 'rewrite' })
    });
    assert.equal(res.status, 413);
    assert.equal((await res.json()).code, 'ERR_VIRGOSCORPIO_HUB_BODY_TOO_LARGE');
  }, { MAX_REQUEST_BYTES: '1024' });
});

test('rate limits failed authentication attempts before token verification', async () => {
  await withServer(async base => {
    const first = await fetch(`${base}/api/v1/ai/status`, { headers: { authorization: 'Bearer wrong-token' } });
    const second = await fetch(`${base}/api/v1/ai/status`, { headers: { authorization: 'Bearer test-secret-token' } });
    assert.equal(first.status, 401);
    assert.equal(second.status, 429);
    assert.ok(Number(second.headers.get('retry-after')) >= 1);
  }, { RATE_LIMIT_MAX_REQUESTS: '1' });
});

test('draft validation rejects malformed IDs and locale tags', () => {
  const { validateSaveDraftBody } = require('../apps/api/src/server');
  const document = {
    schemaVersion: 1, documentId: 'doc-1', type: 'page', title: 'My page',
    children: [{ id: 'heading-1', type: 'widget.heading', props: { text: 'Hello', level: 1 }, children: [] }]
  };
  assert.throws(() => validateSaveDraftBody({ document, id: 'not-a-uuid', reviewed: true }), { code: 'ERR_VIRGOSCORPIO_HUB_INVALID_ID' });
  assert.throws(() => validateSaveDraftBody({ document, locale: 'en\nmalicious', reviewed: true }), { code: 'ERR_VIRGOSCORPIO_HUB_INVALID_LOCALE' });
  assert.equal(validateSaveDraftBody({ document, locale: 'en-US', reviewed: true }).locale, 'en-US');
});

test('session cookie writes require CSRF validation, same-origin context, and HttpOnly session cookie', async () => {
  const fakeIdentity = {
    async login() { return { token: 's'.repeat(43), csrf: 'c'.repeat(43), expiresAt: new Date(Date.now() + 3600_000), user: { id: 'u1', email: 'admin@example.com', displayName: 'Admin', status: 'active' } }; },
    async authenticate(token) { return token === 's'.repeat(43) ? { sessionId: 'sid', user: { id: 'u1', email: 'admin@example.com', displayName: 'Admin', status: 'active' }, memberships: [{ siteId: '11111111-1111-4111-8111-111111111111', siteSlug: 'main', siteName: 'Main', role: 'site-owner', roles: ['site-owner'], capabilities: ['*'] }] } : null; },
    async validateCsrf(_token, csrf) { return csrf === 'c'.repeat(43); },
    async logout() {},
    async listSites() { return []; }
  };
  const server = createApiServer({ env: { NODE_ENV: 'test', AI_PROVIDER: 'mock', RATE_LIMIT_MAX_REQUESTS: '100' }, identityService: fakeIdentity, logger: { error() {} } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const login = await fetch(`${base}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'admin@example.com', password: 'Password1234' }) });
    assert.equal(login.status, 200);
    const setCookie = login.headers.get('set-cookie');
    assert.match(setCookie, /vsh_session=.*HttpOnly/i);
    const cookieHeader = 'vsh_session=' + 's'.repeat(43) + '; vsh_csrf=' + 'c'.repeat(43);
    const missingOrigin = await fetch(`${base}/api/v1/auth/logout`, { method: 'POST', headers: { cookie: cookieHeader, 'x-csrf-token': 'c'.repeat(43) } });
    assert.equal(missingOrigin.status, 403);
    assert.equal((await missingOrigin.json()).code, 'ERR_VIRGOSCORPIO_HUB_CSRF');
    const invalidBearerWithCookie = await fetch(`${base}/api/v1/auth/logout`, { method: 'POST', headers: { cookie: cookieHeader, authorization: 'Bearer invalid-token', 'x-csrf-token': 'c'.repeat(43) } });
    assert.equal(invalidBearerWithCookie.status, 403, 'an invalid bearer header must not bypass cookie CSRF validation');
    assert.equal((await invalidBearerWithCookie.json()).code, 'ERR_VIRGOSCORPIO_HUB_CSRF');
    const rejected = await fetch(`${base}/api/v1/auth/logout`, { method: 'POST', headers: { cookie: cookieHeader, origin: base } });
    assert.equal(rejected.status, 403);
    assert.equal((await rejected.json()).code, 'ERR_VIRGOSCORPIO_HUB_CSRF');
    const accepted = await fetch(`${base}/api/v1/auth/logout`, { method: 'POST', headers: { cookie: cookieHeader, origin: base, 'x-csrf-token': 'c'.repeat(43) } });
    assert.equal(accepted.status, 200, await accepted.clone().text());
    const bearerAccepted = await fetch(`${base}/api/v1/auth/logout`, { method: 'POST', headers: { authorization: `Bearer ${'s'.repeat(43)}` } });
    assert.equal(bearerAccepted.status, 200, 'valid explicit bearer credentials remain usable without cookie CSRF headers');
  } finally {
    await new Promise(resolve => server.close(resolve));
    await server.virgoScorpioHub.close();
  }
});


test('secure-cookie configuration marks the session and CSRF cookies Secure', async () => {
  const fakeIdentity = {
    async login() {
      return {
        token: 's'.repeat(43), csrf: 'c'.repeat(43),
        expiresAt: new Date(Date.now() + 3600_000),
        user: { id: 'u1', email: 'admin@example.com', displayName: 'Admin', status: 'active' }
      };
    }
  };
  const server = createApiServer({
    env: { NODE_ENV: 'test', SESSION_COOKIE_SECURE: 'true', AI_PROVIDER: 'mock', RATE_LIMIT_MAX_REQUESTS: '100' },
    identityService: fakeIdentity,
    logger: { error() {} }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const login = await fetch(`${base}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'admin@example.com', password: 'not-used-by-fake-identity' })
    });
    assert.equal(login.status, 200);
    const setCookie = login.headers.get('set-cookie') || '';
    const sessionCookie = setCookie.split(/,\s*(?=[A-Za-z0-9_-]+=)/).find(value => value.trim().startsWith('vsh_session='));
    const csrfCookie = setCookie.split(/,\s*(?=[A-Za-z0-9_-]+=)/).find(value => value.trim().startsWith('vsh_csrf='));
    assert.ok(sessionCookie);
    assert.ok(csrfCookie);
    assert.match(sessionCookie, /; HttpOnly/i);
    assert.match(sessionCookie, /; Secure/i);
    assert.match(csrfCookie, /; Secure/i);
    assert.doesNotMatch(csrfCookie, /; HttpOnly/i, 'CSRF token remains readable for the double-submit header');
  } finally {
    await new Promise(resolve => server.close(resolve));
    await server.virgoScorpioHub.close();
  }
});

test('MFA challenge cookie is HttpOnly, Secure when configured, path-limited and short-lived', async () => {
  const fakeIdentity = {
    async login() {
      return {
        mfaRequired: true, challengeToken: 'm'.repeat(43),
        expiresAt: new Date(Date.now() + 300_000),
        user: { id: 'u2', email: 'mfa@example.com', displayName: 'MFA User', status: 'active' }
      };
    }
  };
  const server = createApiServer({
    env: { NODE_ENV: 'test', SESSION_COOKIE_SECURE: 'true', AI_PROVIDER: 'mock', RATE_LIMIT_MAX_REQUESTS: '100' },
    identityService: fakeIdentity,
    logger: { error() {} }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const response = await fetch(`${base}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'mfa@example.com', password: 'not-used-by-fake-identity' })
    });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).mfaRequired, true);
    const challengeCookie = response.headers.get('set-cookie') || '';
    assert.match(challengeCookie, /vsh_mfa_challenge=/);
    assert.match(challengeCookie, /; HttpOnly/i);
    assert.match(challengeCookie, /; Secure/i);
    assert.match(challengeCookie, /; SameSite=Strict/i);
    assert.match(challengeCookie, /; Path=\/api\/v1\/auth\/mfa/i);
    assert.match(challengeCookie, /; Max-Age=300/i);
  } finally {
    await new Promise(resolve => server.close(resolve));
    await server.virgoScorpioHub.close();
  }
});

test('Platform Hub and its static assets are served without exposing database-backed data', async () => {
  await withServer(async base => {
    const page = await fetch(`${base}/platform`);
    const html = await page.text();
    assert.equal(page.status, 200);
    assert.match(html, /VirgoScorpio Hub Platform Hub/);
    assert.match(html, /platform\.js/);
    const script = await fetch(`${base}/assets/platform.js`);
    assert.equal(script.status, 200);
    assert.match(script.headers.get('content-type'), /javascript/);
  });
});

test('general admin asset route rejects symbolic links outside the asset tree', async t => {
  const assetRoot = path.join(__dirname, '../apps/admin/assets');
  const outsideRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vsh-admin-assets-outside-'));
  const linkName = `sast-boundary-${process.pid}-${Date.now()}.js`;
  const linkPath = path.join(assetRoot, linkName);
  const outsideFile = path.join(outsideRoot, 'outside.js');
  fs.writeFileSync(outsideFile, 'globalThis.untrustedAsset = true;');

  try {
    fs.symlinkSync(outsideFile, linkPath, 'file');
  } catch (error) {
    fs.rmSync(outsideRoot, { recursive: true, force: true });
    if (['EPERM', 'EACCES', 'ENOTSUP', 'UNKNOWN'].includes(error.code)) {
      t.skip('Symbolic-link creation is not permitted in this environment.');
      return;
    }
    throw error;
  }

  try {
    await withServer(async base => {
      const response = await fetch(`${base}/assets/${linkName}`);
      assert.equal(response.status, 404);
      assert.match(await response.text(), /Asset not found/);
    });
  } finally {
    fs.rmSync(linkPath, { force: true });
    fs.rmSync(outsideRoot, { recursive: true, force: true });
  }
});

test('KaTeX static assets are served from the verified asset tree', async () => {
  await withServer(async base => {
    const stylesheet = await fetch(`${base}/assets/katex/katex.min.css`);
    assert.equal(stylesheet.status, 200);
    assert.match(stylesheet.headers.get('content-type'), /text\/css/);
    assert.match(await stylesheet.text(), /\.katex/);

    const font = await fetch(`${base}/assets/katex/fonts/KaTeX_Main-Regular.woff2`);
    assert.equal(font.status, 200);
    assert.match(font.headers.get('content-type'), /font\/woff2/);
    assert.ok(Number(font.headers.get('content-length')) > 0);

    const unsupported = await fetch(`${base}/assets/katex/fonts/not-a-katex-font.woff2`);
    assert.equal(unsupported.status, 404);
  });
});
test('icon library API returns curated icons and math endpoint escapes fallback output', async () => {
  await withServer(async base => {
    const headers = { authorization: 'Bearer test-secret-token' };
    const iconsResponse = await fetch(`${base}/api/v1/icon-library`, { headers });
    assert.equal(iconsResponse.status, 200);
    const icons = await iconsResponse.json();
    assert.ok(icons.icons.length >= 10);
    const mathResponse = await fetch(`${base}/api/v1/math/render`, {
      method: 'POST', headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ formula: '<script>alert(1)</script>', displayMode: false })
    });
    assert.equal(mathResponse.status, 200);
    const math = await mathResponse.json();
    assert.match(math.html, /&lt;script&gt;/);
    assert.doesNotMatch(math.html, /<script>/i);
  });
});


test('public commerce catalog paths are reachable without API credentials and fail clearly without a database', async () => {
  await withServer(async base => {
    const siteId = '11111111-1111-4111-8111-111111111111';
    const products = await fetch(`${base}/api/v1/public/sites/${siteId}/products`);
    assert.equal(products.status, 503);
    assert.equal((await products.json()).code, 'ERR_VIRGOSCORPIO_HUB_DATABASE_DISABLED');
    const plans = await fetch(`${base}/api/v1/public/sites/${siteId}/membership-plans`);
    assert.equal(plans.status, 503);
    assert.equal((await plans.json()).code, 'ERR_VIRGOSCORPIO_HUB_DATABASE_DISABLED');
  });
});


test('public page query loops batch duplicate content types and cap legacy pages at five queries', async () => {
  const siteId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const pageId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const calls = [];
  const loops = [
    ['loop-alpha-small', 'alpha', 2],
    ['loop-beta', 'beta', 4],
    ['loop-alpha-large', 'alpha', 5],
    ['loop-gamma', 'gamma', 1],
    ['loop-delta', 'delta', 8],
    ['loop-epsilon', 'epsilon', 12],
    ['loop-zeta-over-budget', 'zeta', 3],
    ['loop-beta-repeat', 'beta', 1],
  ].map(([id, contentType, limit]) => ({
    id,
    type: 'widget.query-loop',
    props: { source: 'latest-published', contentType, limit, columns: 1, emptyText: 'No content.' },
    children: [],
  }));
  const contentStore = {
    async getSiteBySlug(slug) {
      assert.equal(slug, 'query-loop-site');
      return { id: siteId, slug, default_locale: 'en' };
    },
    async getPublishedBySlug(input) {
      assert.deepEqual(input, { siteId, slug: 'legacy-page', locale: 'en' });
      return {
        id: pageId,
        body: { schemaVersion: 1, documentId: 'legacy-page', type: 'page', title: 'Legacy published page', children: loops },
      };
    },
    async listPublished(input) {
      calls.push(input);
      return Array.from({ length: input.limit }, (_, index) => ({
        title: input.contentType.toUpperCase() + '_ROW_' + (index + 1),
        excerpt: 'Published excerpt',
        slug: input.contentType + '-row-' + (index + 1),
      }));
    },
  };

  await withServer(async base => {
    const response = await fetch(base + '/public/query-loop-site/pages/legacy-page');
    const html = await response.text();
    assert.equal(response.status, 200, html);
    assert.equal(calls.length, 5, 'legacy page delivery must not execute more than five content queries');
    assert.deepEqual(calls.map(call => [call.contentType, call.limit]), [
      ['alpha', 5],
      ['beta', 4],
      ['gamma', 1],
      ['delta', 8],
      ['epsilon', 12],
    ], 'duplicate content types share one query at their maximum loop limit and later distinct types are skipped');
    for (const call of calls) {
      assert.equal(call.siteId, siteId, 'every grouped query stays within the selected site');
      assert.equal(call.locale, 'en');
      assert.equal(call.excludeId, pageId);
    }
    assert.match(html, /ALPHA_ROW_1/);
    assert.match(html, /ALPHA_ROW_5/, 'the widest alpha loop receives its full requested prefix');
    assert.match(html, /BETA_ROW_4/);
    assert.match(html, /EPSILON_ROW_12/);
    assert.doesNotMatch(html, /ZETA_ROW_/, 'the sixth distinct content type does not issue a database query or render data');
  }, {}, { contentStore });
});

test('governed AI generation returns a tenant-scoped task ID and status endpoint hides other sites', async () => {
  const siteA = '11111111-1111-4111-8111-111111111111';
  const siteB = '22222222-2222-4222-8222-222222222222';
  const taskId = '33333333-3333-4333-8333-333333333333';
  const tasks = new Map();
  const aiTaskStore = {
    async create(input) {
      const task = {
        id: taskId,
        siteId: input.siteId,
        actorId: input.actorId,
        requestId: input.requestId,
        taskType: input.taskType,
        status: 'queued',
        provider: null,
        model: null,
        inputChars: input.inputChars,
        outputChars: 0,
        latencyMs: 0,
        errorCode: null,
        version: 1,
        createdAt: new Date().toISOString(),
        startedAt: null,
        completedAt: null,
        updatedAt: new Date().toISOString()
      };
      tasks.set(taskId, task);
      return task;
    },
    async start(input) {
      const task = tasks.get(input.taskId);
      task.status = 'running';
      task.provider = input.provider;
      task.model = input.model;
      task.startedAt = new Date().toISOString();
      task.version += 1;
      return task;
    },
    async finish(input) {
      const task = tasks.get(input.taskId);
      task.status = input.status;
      task.outputChars = input.outputChars || 0;
      task.latencyMs = input.latencyMs || 0;
      task.errorCode = input.errorCode || null;
      task.completedAt = new Date().toISOString();
      task.version += 1;
      return task;
    },
    async get(input) {
      const task = tasks.get(input.taskId);
      return task && task.siteId === input.siteId && task.actorId === input.actorId ? task : null;
    }
  };

  await withServer(async base => {
    const response = await fetch(base + '/api/v1/ai/page-draft', {
      method: 'POST',
      headers: { authorization: 'Bearer test-secret-token', 'content-type': 'application/json' },
      body: JSON.stringify({ siteId: siteA, prompt: 'Create a task-tracked landing page.' })
    });
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.taskId, taskId);
    assert.equal(result.status, 'draft-proposal');
    assert.equal(tasks.get(taskId).status, 'succeeded');
    assert.equal(tasks.get(taskId).taskType, 'page_draft');
    const aiStatusResponse = await fetch(base + '/api/v1/ai/status', {
      headers: { authorization: 'Bearer test-secret-token' }
    });
    const aiStatus = await aiStatusResponse.json();
    assert.equal(aiStatus.durableTaskStatus, true);
    assert.equal(aiStatus.capabilities.includes('task-status'), true);
    assert.equal(aiStatus.capabilities.includes('task-list'), false);

    const statusResponse = await fetch(base + '/api/v1/ai/tasks/' + taskId + '?siteId=' + siteA, {
      headers: { authorization: 'Bearer test-secret-token' }
    });
    assert.equal(statusResponse.status, 200);
    const status = await statusResponse.json();
    assert.equal(status.task.status, 'succeeded');
    assert.equal(status.task.provider, 'mock');
    assert.equal(Object.hasOwn(status.task, 'prompt'), false);

    const crossSiteResponse = await fetch(base + '/api/v1/ai/tasks/' + taskId + '?siteId=' + siteB, {
      headers: { authorization: 'Bearer test-secret-token' }
    });
    assert.equal(crossSiteResponse.status, 404);
    assert.equal((await crossSiteResponse.json()).code, 'ERR_VIRGOSCORPIO_HUB_AI_TASK_NOT_FOUND');
  }, {}, { aiTaskStore });
});

test('governed AI remains available when the task lifecycle migration has not been applied', async () => {
  const siteId = '11111111-1111-4111-8111-111111111111';
  const taskId = '33333333-3333-4333-8333-333333333333';
  let createCalls = 0;
  const aiTaskStore = {
    async isAvailable() { return false; },
    async create() { createCalls += 1; throw new Error('task table must not be accessed'); },
    async get() { throw new Error('task table must not be accessed'); }
  };

  await withServer(async base => {
    const response = await fetch(base + '/api/v1/ai/page-draft', {
      method: 'POST',
      headers: { authorization: 'Bearer test-secret-token', 'content-type': 'application/json' },
      body: JSON.stringify({ prompt: 'Generate a simple landing page.' })
    });
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(Object.hasOwn(result, 'taskId'), false);
    assert.equal(createCalls, 0);

    const aiStatusResponse = await fetch(base + '/api/v1/ai/status', {
      headers: { authorization: 'Bearer test-secret-token' }
    });
    const aiStatus = await aiStatusResponse.json();
    assert.equal(aiStatus.durableTaskStatus, false);
    assert.equal(aiStatus.capabilities.includes('task-status'), false);

    const taskResponse = await fetch(base + '/api/v1/ai/tasks/' + taskId + '?siteId=' + siteId, {
      headers: { authorization: 'Bearer test-secret-token' }
    });
    assert.equal(taskResponse.status, 503);
    assert.equal((await taskResponse.json()).code, 'ERR_VIRGOSCORPIO_HUB_AI_TASKS_DISABLED');
  }, { VIRGOSCORPIO_HUB_DEFAULT_SITE_ID: siteId }, { aiTaskStore });
});

test('a task-status persistence failure does not discard a completed AI proposal', async () => {
  const siteId = '11111111-1111-4111-8111-111111111111';
  const taskId = '66666666-6666-4666-8666-666666666666';
  const terminalAttempts = [];
  const task = { id: taskId, siteId, status: 'queued' };
  const aiTaskStore = {
    async create() { return task; },
    async start() { task.status = 'running'; return task; },
    async finish(input) {
      terminalAttempts.push(input.status);
      throw Object.assign(new Error('simulated task metadata write failure'), { code: 'ERR_TEST_TASK_STORE_WRITE' });
    }
  };

  await withServer(async base => {
    const response = await fetch(base + '/api/v1/ai/page-draft', {
      method: 'POST',
      headers: { authorization: 'Bearer test-secret-token', 'content-type': 'application/json' },
      body: JSON.stringify({ siteId, prompt: 'Create a simple, useful landing page.' })
    });
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.status, 'draft-proposal');
    assert.equal(Object.hasOwn(result, 'taskId'), false);
    assert.deepEqual(terminalAttempts, ['succeeded']);
    assert.equal(task.status, 'running', 'the API must not falsely overwrite an unknown persistence outcome as failed');
  }, {}, { aiTaskStore });
});

test('AI task state records provider failures without retaining prompt or response content', async () => {
  const siteId = '11111111-1111-4111-8111-111111111111';
  const taskId = '44444444-4444-4444-8444-444444444444';
  let task = null;
  const aiTaskStore = {
    async create(input) {
      task = { id: taskId, siteId: input.siteId, actorId: input.actorId, status: 'queued', taskType: input.taskType };
      return task;
    },
    async start(input) {
      task.status = 'running';
      task.provider = input.provider;
      task.model = input.model;
      return task;
    },
    async finish(input) {
      Object.assign(task, { status: input.status, errorCode: input.errorCode || null });
      return task;
    }
  };
  const aiService = {
    providerInfo() {
      return { provider: 'mock', model: 'failure-test-model', mock: true, publishToolsEnabled: false };
    },
    async generatePageDraft() {
      throw Object.assign(new Error('simulated provider outage'), {
        code: 'ERR_VIRGOSCORPIO_HUB_TEST_PROVIDER_UNAVAILABLE',
        statusCode: 503
      });
    }
  };

  await withServer(async base => {
    const response = await fetch(base + '/api/v1/ai/page-draft', {
      method: 'POST',
      headers: { authorization: 'Bearer test-secret-token', 'content-type': 'application/json' },
      body: JSON.stringify({ siteId, prompt: 'This prompt must not be persisted.' })
    });
    assert.equal(response.status, 503);
    assert.equal(task.status, 'failed');
    assert.equal(task.errorCode, 'ERR_VIRGOSCORPIO_HUB_TEST_PROVIDER_UNAVAILABLE');
    assert.equal(Object.hasOwn(task, 'prompt'), false);
    assert.equal(Object.hasOwn(task, 'response'), false);
  }, {}, { aiTaskStore, aiService });
});

test('AI task collection paginates with actor, site, and filter-bound cursors', async () => {
  const siteId = '11111111-1111-4111-8111-111111111111';
  const otherSiteId = '22222222-2222-4222-8222-222222222222';
  const firstTask = {
    id: '33333333-3333-4333-8333-333333333333', siteId, requestId: 'request-a',
    taskType: 'page_draft', status: 'succeeded', provider: 'mock', model: 'mock-v1',
    inputChars: 10, outputChars: 20, latencyMs: 30, errorCode: null, version: 3,
    createdAt: '2026-11-02T20:00:00.000Z', startedAt: null, completedAt: null, updatedAt: '2026-11-02T20:00:00.000Z'
  };
  const secondTask = { ...firstTask, id: '44444444-4444-4444-8444-444444444444', createdAt: '2026-11-02T19:00:00.000Z' };
  const calls = [];
  const aiTaskStore = {
    async isAvailable() { return true; },
    async list(input) {
      calls.push(input);
      return calls.length === 1 ? { tasks: [firstTask], hasMore: true } : { tasks: [secondTask], hasMore: false };
    }
  };

  await withServer(async base => {
    const query = 'siteId=' + siteId + '&limit=1&status=succeeded&taskType=page_draft';
    const firstResponse = await fetch(base + '/api/v1/ai/tasks?' + query, {
      headers: { authorization: 'Bearer test-secret-token' }
    });
    assert.equal(firstResponse.status, 200);
    const firstPage = await firstResponse.json();
    assert.equal(firstPage.tasks.length, 1);
    assert.equal(firstPage.tasks[0].id, firstTask.id);
    assert.equal(typeof firstPage.nextCursor, 'string');
    assert.equal(calls[0].siteId, siteId);
    assert.equal(calls[0].status, 'succeeded');
    assert.equal(calls[0].taskType, 'page_draft');
    assert.equal(calls[0].limit, 1);
    assert.equal(calls[0].before, null);

    const secondResponse = await fetch(base + '/api/v1/ai/tasks?' + query + '&cursor=' + encodeURIComponent(firstPage.nextCursor), {
      headers: { authorization: 'Bearer test-secret-token' }
    });
    assert.equal(secondResponse.status, 200);
    const secondPage = await secondResponse.json();
    assert.equal(secondPage.tasks[0].id, secondTask.id);
    assert.equal(secondPage.nextCursor, null);
    assert.equal(calls.length, 2);
    assert.equal(calls[1].before.id, firstTask.id);
    assert.equal(calls[1].before.createdAt, firstTask.createdAt);

    const crossSite = await fetch(base + '/api/v1/ai/tasks?siteId=' + otherSiteId + '&limit=1&status=succeeded&taskType=page_draft&cursor=' + encodeURIComponent(firstPage.nextCursor), {
      headers: { authorization: 'Bearer test-secret-token' }
    });
    assert.equal(crossSite.status, 400);
    assert.equal((await crossSite.json()).code, 'ERR_VIRGOSCORPIO_HUB_AI_TASK_CURSOR_INVALID');
  }, {}, { aiTaskStore });
});

test('AI task collection rejects duplicate and invalid query parameters', async () => {
  const aiTaskStore = { async isAvailable() { return true; }, async list() { return { tasks: [], hasMore: false }; } };
  await withServer(async base => {
    const headers = { authorization: 'Bearer test-secret-token' };
    const duplicate = await fetch(base + '/api/v1/ai/tasks?siteId=11111111-1111-4111-8111-111111111111&limit=2&limit=3', { headers });
    assert.equal(duplicate.status, 400);
    assert.equal((await duplicate.json()).code, 'ERR_VIRGOSCORPIO_HUB_AI_TASK_QUERY_INVALID');
    const invalidLimit = await fetch(base + '/api/v1/ai/tasks?siteId=11111111-1111-4111-8111-111111111111&limit=51', { headers });
    assert.equal(invalidLimit.status, 400);
    assert.equal((await invalidLimit.json()).code, 'ERR_VIRGOSCORPIO_HUB_AI_TASK_LIMIT_INVALID');
    const invalidStatus = await fetch(base + '/api/v1/ai/tasks?siteId=11111111-1111-4111-8111-111111111111&status=unknown', { headers });
    assert.equal(invalidStatus.status, 400);
    assert.equal((await invalidStatus.json()).code, 'ERR_VIRGOSCORPIO_HUB_AI_TASK_STATUS_INVALID');
  }, {}, { aiTaskStore });
});


test('custom content-type routes are composed after bearer authentication with the resolved site context', async () => {
  const siteId = '11111111-1111-4111-8111-111111111111';
  const events = [];
  const pool = {
    async query(sql, params = []) {
      const normalized = String(sql).replace(/\s+/g, ' ').trim();
      events.push({ type: 'pool.query', sql: normalized, params });
      if (normalized.includes('FROM content_type_definitions')) return { rows: [] };
      return { rows: [] };
    },
    async connect() {
      throw new Error('the integration scenario must not open a registry write transaction');
    },
  };
  const contentStore = {
    async listContent(input) {
      events.push({ type: 'listContent', input });
      return [{ id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', content_type: 'article', status: 'draft' }];
    },
    async saveDraft(input) {
      events.push({ type: 'saveDraft', input });
      return { id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', version: 1, status: 'draft' };
    },
  };
  const identityService = { async authenticate() { return null; } };

  await withServer(async base => {
    const headers = {
      authorization: 'Bearer test-secret-token',
      'content-type': 'application/json',
    };
    const registry = await fetch(base + '/api/v1/content-types?siteId=' + siteId, { headers });
    const registryBody = await registry.json();
    assert.equal(registry.status, 200);
    assert.ok(registryBody.definitions.some(item => item.name === 'article'));
    assert.deepEqual(registryBody.conflicts, []);

    const listed = await fetch(base + '/api/v1/content-types/article/records?siteId=' + siteId + '&limit=5', { headers });
    const listedBody = await listed.json();
    assert.equal(listed.status, 200);
    assert.equal(listedBody.items[0].content_type, 'article');

    const created = await fetch(base + '/api/v1/content-types/article/records?siteId=' + siteId, {
      method: 'POST',
      headers,
      body: JSON.stringify({ title: 'Composed route', values: { title: 'Composed route', body: { type: 'doc', children: [] } } }),
    });
    const createdBody = await created.json();
    assert.equal(created.status, 201);
    assert.equal(createdBody.status, 'draft');
    assert.equal(createdBody.record.version, 1);
  }, {}, { pool, contentStore, identityService });

  const registryQuery = events.find(event => event.type === 'pool.query' && event.sql.includes('FROM content_type_definitions'));
  assert.deepEqual(registryQuery.params, [siteId]);
  const listing = events.find(event => event.type === 'listContent');
  assert.equal(listing.input.siteId, siteId);
  assert.equal(listing.input.contentType, 'article');
  const creation = events.find(event => event.type === 'saveDraft');
  assert.equal(creation.input.siteId, siteId);
  assert.equal(creation.input.contentType, 'article');
  assert.deepEqual(creation.input.document, {
    schemaVersion: 1,
    documentType: 'custom:article',
    fields: { title: 'Composed route', body: { type: 'doc', children: [] } },
  });
});


test('legacy page revision reads retain the shared content-read policy after content-type route extraction', async () => {
  const siteId = '11111111-1111-4111-8111-111111111111';
  const contentId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const lookups = [];
  const pool = {
    async query() { return { rows: [] }; },
    async connect() { throw new Error('unexpected transaction'); },
  };
  const contentStore = {
    async getById(input) {
      lookups.push(input);
      return null;
    },
    async listRevisions() {
      throw new Error('missing foreign content must not enumerate revisions');
    },
  };
  const identityService = { async authenticate() { return null; } };

  await withServer(async base => {
    const response = await fetch(
      base + '/api/v1/pages/' + contentId + '/revisions?siteId=' + siteId,
      { headers: { authorization: 'Bearer test-secret-token' } },
    );
    const payload = await response.json();
    assert.equal(response.status, 404);
    assert.equal(payload.code, 'ERR_VIRGOSCORPIO_HUB_CONTENT_NOT_FOUND');
  }, {}, { pool, contentStore, identityService });

  assert.deepEqual(lookups, [{ siteId, id: contentId }]);
});


const PAGE_TYPE_ISOLATION_SITE_ID = '11111111-1111-4111-8111-111111111111';
const PAGE_TYPE_ISOLATION_ACTOR_ID = '22222222-2222-4222-8222-222222222222';
const PAGE_TYPE_ISOLATION_RECORD_ID = '33333333-3333-4333-8333-333333333333';
const PAGE_TYPE_ISOLATION_SESSION = 'page-type-isolation-session';

function createPageTypeIsolationIdentity({ ownerOnly = false } = {}) {
  return {
    async authenticate(token) {
      if (token !== PAGE_TYPE_ISOLATION_SESSION) return null;
      return {
        sessionId: PAGE_TYPE_ISOLATION_SESSION,
        user: {
          id: PAGE_TYPE_ISOLATION_ACTOR_ID,
          email: 'page-type-isolation@example.test',
          displayName: 'Page Type Isolation',
          status: 'active',
        },
        memberships: [{
          siteId: PAGE_TYPE_ISOLATION_SITE_ID,
          siteSlug: 'page-type-isolation',
          siteName: 'Page Type Isolation',
          role: 'editor',
          roles: ['editor'],
          capabilities: ownerOnly ? ['content:read:own'] : ['*'],
        }],
      };
    },
    async authorizeSite(userId, siteId, capability) {
      if (userId !== PAGE_TYPE_ISOLATION_ACTOR_ID || siteId !== PAGE_TYPE_ISOLATION_SITE_ID) return false;
      return !ownerOnly || capability === 'content:read:own';
    },
  };
}

test('page-scoped endpoints reject custom records before persistence and workflow side effects', async () => {
  const sideEffects = [];
  const listContentFilters = [];
  const customRecord = {
    id: PAGE_TYPE_ISOLATION_RECORD_ID,
    site_id: PAGE_TYPE_ISOLATION_SITE_ID,
    created_by: PAGE_TYPE_ISOLATION_ACTOR_ID,
    content_type: 'product',
    status: 'draft',
    version: 1,
  };
  const contentStore = {
    async getById({ siteId, id }) {
      assert.equal(siteId, PAGE_TYPE_ISOLATION_SITE_ID);
      assert.equal(id, PAGE_TYPE_ISOLATION_RECORD_ID);
      return customRecord;
    },
    async listContent(input) {
      listContentFilters.push(input.contentType);
      return input.contentType === 'page' ? [] : [customRecord];
    },
    async getRevision() {
      sideEffects.push('getRevision');
      return { version: 1, snapshot: { contentType: 'product', document: {} } };
    },
    async listRevisions() {
      sideEffects.push('listRevisions');
      return [];
    },
    async saveDraft() {
      sideEffects.push('saveDraft');
      return customRecord;
    },
    async submitForReview() { sideEffects.push('submitForReview'); return customRecord; },
    async approve() { sideEffects.push('approve'); return customRecord; },
    async rejectReview() { sideEffects.push('rejectReview'); return customRecord; },
    async publishContent() { sideEffects.push('publishContent'); return customRecord; },
    async scheduleContent() { sideEffects.push('scheduleContent'); return customRecord; },
    async archiveContent() { sideEffects.push('archiveContent'); return customRecord; },
    async unpublishContent() { sideEffects.push('unpublishContent'); return customRecord; },
  };
  const headers = {
    authorization: `Bearer ${PAGE_TYPE_ISOLATION_SESSION}`,
    'x-virgoscorpio-hub-site-id': PAGE_TYPE_ISOLATION_SITE_ID,
  };

  await withServer(async base => {
    const requests = [
      {
        name: 'page list',
        method: 'GET',
        path: '/api/v1/pages',
        expectedStatus: 200,
        expectedBody: payload => assert.deepEqual(payload.items, []),
      },
      {
        name: 'page drafts list',
        method: 'GET',
        path: '/api/v1/pages/drafts',
        expectedStatus: 200,
        expectedBody: payload => assert.deepEqual(payload.drafts, []),
      },
      {
        name: 'page draft update',
        method: 'POST',
        path: '/api/v1/pages/drafts',
        body: {
          id: PAGE_TYPE_ISOLATION_RECORD_ID,
          document: {
            schemaVersion: 1,
            documentId: 'page-type-isolation-test',
            type: 'page',
            title: 'Must not convert a custom record',
            children: [],
          },
        },
      },
      { name: 'page detail', method: 'GET', path: `/api/v1/pages/${PAGE_TYPE_ISOLATION_RECORD_ID}` },
      { name: 'page revisions', method: 'GET', path: `/api/v1/pages/${PAGE_TYPE_ISOLATION_RECORD_ID}/revisions` },
      {
        name: 'page restore',
        method: 'POST',
        path: `/api/v1/pages/${PAGE_TYPE_ISOLATION_RECORD_ID}/restore/1`,
        body: { expectedVersion: 1 },
      },
      ...['submit-review', 'approve', 'reject', 'publish', 'schedule', 'archive', 'unpublish'].map(action => ({
        name: `page workflow ${action}`,
        method: 'POST',
        path: `/api/v1/pages/${PAGE_TYPE_ISOLATION_RECORD_ID}/${action}`,
        body: { expectedVersion: 1, scheduledAt: '2030-01-01T00:00:00.000Z' },
      })),
      {
        name: 'page workflow uppercase route prefix',
        method: 'POST',
        path: `/API/V1/PAGES/${PAGE_TYPE_ISOLATION_RECORD_ID}/publish`,
        body: { expectedVersion: 1 },
      },
    ];

    for (const request of requests) {
      const requestHeaders = { ...headers };
      const options = { method: request.method, headers: requestHeaders };
      if (request.body) {
        requestHeaders['content-type'] = 'application/json';
        options.body = JSON.stringify(request.body);
      }

      const response = await fetch(base + request.path, options);
      const payload = await response.json();
      assert.equal(response.status, request.expectedStatus || 404, `${request.name}: ${JSON.stringify(payload)}`);

      if (request.expectedBody) request.expectedBody(payload);
      else {
        assert.equal(payload.code, 'ERR_VIRGOSCORPIO_HUB_CONTENT_NOT_FOUND', request.name);
        assert.match(payload.error, /page not found/i, request.name);
      }
    }
  }, {}, {
    identityService: createPageTypeIsolationIdentity(),
    contentStore,
  });

  assert.deepEqual(listContentFilters, ['page', 'page'], 'page collection handlers must constrain store reads to pages');
  assert.deepEqual(sideEffects, [], 'custom records must never reach revision reads, draft writes, or workflow transitions through page routes');
});

test('page detail owner-only access preserves forbidden responses without revealing a custom record type', async () => {
  for (const { createdBy, expectedStatus } of [
    { createdBy: PAGE_TYPE_ISOLATION_ACTOR_ID, expectedStatus: 404 },
    { createdBy: '44444444-4444-4444-8444-444444444444', expectedStatus: 403 },
  ]) {
    const contentStore = {
      async getById({ siteId, id }) {
        assert.equal(siteId, PAGE_TYPE_ISOLATION_SITE_ID);
        assert.equal(id, PAGE_TYPE_ISOLATION_RECORD_ID);
        return {
          id: PAGE_TYPE_ISOLATION_RECORD_ID,
          site_id: PAGE_TYPE_ISOLATION_SITE_ID,
          created_by: createdBy,
          content_type: 'product',
          status: 'draft',
        };
      },
    };

    await withServer(async base => {
      const response = await fetch(`${base}/api/v1/pages/${PAGE_TYPE_ISOLATION_RECORD_ID}`, {
        headers: {
          authorization: `Bearer ${PAGE_TYPE_ISOLATION_SESSION}`,
          'x-virgoscorpio-hub-site-id': PAGE_TYPE_ISOLATION_SITE_ID,
        },
      });
      const payload = await response.json();
      assert.equal(response.status, expectedStatus, JSON.stringify(payload));
      if (expectedStatus === 404) {
        assert.equal(payload.code, 'ERR_VIRGOSCORPIO_HUB_CONTENT_NOT_FOUND');
        assert.match(payload.error, /page not found/i);
      } else {
        assert.equal(payload.code, 'ERR_VIRGOSCORPIO_HUB_FORBIDDEN');
      }
    }, {}, {
      identityService: createPageTypeIsolationIdentity({ ownerOnly: true }),
      contentStore,
    });
  }
});

test('page endpoints preserve valid page operations and bind writes and revisions to page type', async () => {
  const observed = {
    saves: [],
    revisionLists: [],
    revisionReads: [],
    transitions: [],
  };
  const page = {
    id: PAGE_TYPE_ISOLATION_RECORD_ID,
    site_id: PAGE_TYPE_ISOLATION_SITE_ID,
    created_by: PAGE_TYPE_ISOLATION_ACTOR_ID,
    content_type: 'page',
    status: 'draft',
    title: 'Page Type Isolation',
    slug: 'page-type-isolation',
    locale: 'en',
    version: 1,
    body: {
      schemaVersion: 1,
      documentId: 'page-type-isolation',
      type: 'page',
      title: 'Page Type Isolation',
      children: [],
    },
  };
  const contentStore = {
    async getById({ siteId, id }) {
      assert.equal(siteId, PAGE_TYPE_ISOLATION_SITE_ID);
      assert.equal(id, PAGE_TYPE_ISOLATION_RECORD_ID);
      return page;
    },
    async saveDraft(input) {
      observed.saves.push(input);
      return { ...page, version: observed.saves.length + 1, body: input.document };
    },
    async listRevisions(input) {
      observed.revisionLists.push(input);
      return [{ version: 1 }];
    },
    async getRevision(input) {
      observed.revisionReads.push(input);
      return {
        version: 1,
        snapshot: {
          title: page.title,
          slug: page.slug,
          locale: page.locale,
          contentType: 'page',
          document: page.body,
        },
      };
    },
    async submitForReview(input) {
      observed.transitions.push({ action: 'submit-review', input });
      return { status: 'in_review' };
    },
    async approve(input) {
      observed.transitions.push({ action: 'approve', input });
      return { status: 'approved' };
    },
    async rejectReview(input) {
      observed.transitions.push({ action: 'reject', input });
      return { status: 'draft' };
    },
    async publishContent(input) {
      observed.transitions.push({ action: 'publish', input });
      return { status: 'published' };
    },
    async scheduleContent(input) {
      observed.transitions.push({ action: 'schedule', input });
      return { status: 'scheduled' };
    },
    async archiveContent(input) {
      observed.transitions.push({ action: 'archive', input });
      return { status: 'archived' };
    },
    async unpublishContent(input) {
      observed.transitions.push({ action: 'unpublish', input });
      return { status: 'draft' };
    },
  };
  const headers = {
    authorization: `Bearer ${PAGE_TYPE_ISOLATION_SESSION}`,
    'x-virgoscorpio-hub-site-id': PAGE_TYPE_ISOLATION_SITE_ID,
  };

  await withServer(async base => {
    const detail = await fetch(`${base}/api/v1/pages/${PAGE_TYPE_ISOLATION_RECORD_ID}`, { headers });
    assert.equal(detail.status, 200);
    assert.equal((await detail.json()).content.content_type, 'page');

    const revisions = await fetch(`${base}/api/v1/pages/${PAGE_TYPE_ISOLATION_RECORD_ID}/revisions`, { headers });
    assert.equal(revisions.status, 200);
    assert.deepEqual((await revisions.json()).revisions, [{ version: 1 }]);

    const draft = await fetch(`${base}/api/v1/pages/drafts`, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({
        id: PAGE_TYPE_ISOLATION_RECORD_ID,
        document: page.body,
      }),
    });
    assert.equal(draft.status, 201);

    const restore = await fetch(`${base}/api/v1/pages/${PAGE_TYPE_ISOLATION_RECORD_ID}/restore/1`, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ expectedVersion: 1 }),
    });
    assert.equal(restore.status, 200);

    const actions = [
      'submit-review', 'approve', 'reject', 'publish', 'schedule', 'archive', 'unpublish',
    ];
    for (const action of actions) {
      const response = await fetch(`${base}/api/v1/pages/${PAGE_TYPE_ISOLATION_RECORD_ID}/${action}`, {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({
          expectedVersion: 1,
          scheduledAt: '2030-01-01T00:00:00.000Z',
        }),
      });
      assert.equal(response.status, 200, `page workflow ${action}`);
    }
  }, {}, {
    identityService: createPageTypeIsolationIdentity(),
    contentStore,
  });

  assert.equal(observed.saves.length, 2, 'page draft update and restore should save');
  assert.ok(observed.saves.every(input => input.expectedContentType === 'page'));
  assert.deepEqual(observed.revisionLists.map(input => input.contentType), ['page']);
  assert.deepEqual(observed.revisionReads.map(input => input.contentType), ['page']);
  assert.deepEqual(observed.transitions.map(({ action }) => action), [
    'submit-review', 'approve', 'reject', 'publish', 'schedule', 'archive', 'unpublish',
  ]);
  assert.ok(observed.transitions.every(({ input }) => input.expectedContentType === 'page'));
});

test('Studio AI stream consumer is served as a same-origin static asset', async () => {
  await withServer(async base => {
    const page = await fetch(base + '/admin');
    const html = await page.text();
    assert.equal(page.status, 200);
    assert.match(html, /AI content assistance/);
    assert.match(html, /\/assets\/ai-stream\.js/);
    const script = await fetch(base + '/assets/ai-stream.js');
    assert.equal(script.status, 200);
    assert.match(script.headers.get('content-type'), /javascript/);
    assert.match(await script.text(), /consumeAIStream/);
  });
});


test('AI streaming session requests enforce same-origin CSRF before provider dispatch', async () => {
  const siteId = '11111111-1111-4111-8111-111111111111';
  const sessionToken = 's'.repeat(43);
  const csrfToken = 'c'.repeat(43);
  let providerCalls = 0;
  const identityService = {
    async authenticate(token) {
      if (token !== sessionToken) return null;
      return {
        sessionId: 'ai-stream-session',
        user: { id: 'user-ai-stream', email: 'admin@example.test', displayName: 'AI Stream Admin' },
        memberships: [{
          siteId, siteSlug: 'ai-stream', siteName: 'AI Stream',
          role: 'site-owner', roles: ['site-owner'], capabilities: ['*']
        }]
      };
    },
    async validateCsrf(_token, submitted) { return submitted === csrfToken; },
    async authorizeSite(userId, requestedSiteId, capability) { return userId === 'user-ai-stream' && requestedSiteId === siteId && capability === 'ai:use'; },
    async logout() {},
    async listSites() { return []; }
  };
  const aiService = {
    providerInfo() { return { provider: 'mock', model: 'csrf-e2e', capabilities: { streaming: true } }; },
    async assistContentStream() {
      providerCalls += 1;
      return { result: { text: 'Validated result.', saved: false, humanReviewRequired: true }, usage: null };
    }
  };
  const aiStreamLimiter = {
    async acquire() { return { async renew() { return true; }, async release() {} }; }
  };

  await withServer(async base => {
    const cookie = `vsh_session=${sessionToken}; vsh_csrf=${csrfToken}`;
    const request = headers => fetch(base + '/api/v1/ai/content-assist/stream', {
      method: 'POST',
      headers: {
        cookie,
        origin: base,
        'content-type': 'application/json',
        ...headers
      },
      body: JSON.stringify({ siteId, text: 'CSRF guarded request.' })
    });

    const missingCsrf = await request({});
    assert.equal(missingCsrf.status, 403);
    assert.equal((await missingCsrf.json()).code, 'ERR_VIRGOSCORPIO_HUB_CSRF');
    assert.equal(providerCalls, 0);

    const accepted = await request({ 'x-csrf-token': csrfToken });
    assert.equal(accepted.status, 200, await accepted.clone().text());
    assert.match(accepted.headers.get('content-type'), /text\/event-stream/i);
    const frames = (await accepted.text()).trim().split('\n\n');
    assert.equal(frames.length, 2);
    assert.equal(providerCalls, 1);
  }, {
    VIRGOSCORPIO_HUB_AI_STREAMING_ENABLED: 'true'
  }, { identityService, aiService, aiStreamLimiter });
});


test('consumer AI stream route fails closed when distributed request admission is unavailable', async () => {
  let providerCalls = 0;
  let leaseAcquires = 0;
  let limiterCalls = 0;
  const aiService = {
    providerInfo() {
      return { provider: 'mock', model: 'rate-admission-failure', capabilities: { streaming: true } };
    },
    async assistContentStream() {
      providerCalls += 1;
      return { result: { text: 'must not dispatch' } };
    }
  };
  const aiStreamLimiter = {
    async acquire() {
      leaseAcquires += 1;
      return { async renew() { return true; }, async release() {} };
    }
  };
  const aiStreamRateLimiter = {
    async consume(scope) {
      limiterCalls += 1;
      assert.deepEqual(scope, { siteId: 'local', principalId: 'local-developer' });
      throw Object.assign(new Error('rate limiter unavailable'), {
        statusCode: 503,
        code: 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_RATE_LIMIT_UNAVAILABLE'
      });
    }
  };

  await withServer(async base => {
    const response = await fetch(base + '/api/v1/ai/content-assist/stream', {
      method: 'POST',
      headers: {
        authorization: 'Bearer test-secret-token',
        'content-type': 'application/json'
      },
      body: JSON.stringify({ text: 'No provider dispatch when request admission is unavailable.' })
    });
    assert.equal(response.status, 503);
    assert.equal((await response.json()).code, 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_RATE_LIMIT_UNAVAILABLE');
    assert.equal(limiterCalls, 1);
    assert.equal(leaseAcquires, 0);
    assert.equal(providerCalls, 0);
  }, {
    VIRGOSCORPIO_HUB_AI_STREAMING_ENABLED: 'true'
  }, { aiService, aiStreamLimiter, aiStreamRateLimiter });
});


test('production AI streaming requires a distributed actor/site request-rate adapter', () => {
  const concurrencyLimiter = {
    async acquire() {
      return { async renew() { return true; }, async release() {} };
    }
  };
  assert.throws(() => createApiServer({
    env: {
      NODE_ENV: 'production',
      DATABASE_URL: 'postgres://localhost/virgoscorpio_hub_test',
      SESSION_COOKIE_SECURE: 'true',
      REQUIRE_VERIFIED_EMAIL: 'true',
      VIRGOSCORPIO_HUB_MFA_ENCRYPTION_KEY: 'a'.repeat(43),
      AI_PROVIDER: 'mock',
      VIRGOSCORPIO_HUB_ALLOW_MOCK_AI_IN_PRODUCTION: 'true',
      VIRGOSCORPIO_HUB_AI_STREAMING_ENABLED: 'true'
    },
    aiStreamLimiter: concurrencyLimiter
  }), /injected distributed aiStreamRateLimiter/);
});

test('direct API provider health is checked before the durable task start fence and provider dispatch', async () => {
  let providerCalls = 0;
  let healthCalls = 0;
  let taskStarts = 0;
  const taskFinishes = [];
  const logs = [];
  const aiService = {
    providerInfo() {
      return {
        provider: 'openai-compatible',
        model: 'api-pinned-model',
        protocol: 'openai-chat-completions',
        capabilities: { jsonSchema: false, streaming: false, tools: false, images: false, cancellation: true, usage: false },
        metadataCapabilities: { usage: false }
      };
    },
    async generatePageDraft() {
      providerCalls += 1;
      return { status: 'draft-proposal', document: { type: 'page', title: 'Never dispatched' } };
    }
  };
  const aiTaskStore = {
    async isAvailable() { return true; },
    async create() { return { id: '66666666-6666-4666-8666-666666666666' }; },
    async start() { taskStarts += 1; },
    async finish(input) { taskFinishes.push(input); }
  };
  const logger = {
    info: line => logs.push(JSON.parse(line)),
    warn: line => logs.push(JSON.parse(line)),
    error: line => logs.push(JSON.parse(line))
  };

  await withServer(async base => {
    const response = await fetch(base + '/api/v1/ai/page-draft', {
      method: 'POST',
      headers: { authorization: 'Bearer test-secret-token', 'content-type': 'application/json' },
      body: JSON.stringify({ prompt: 'Create a landing page.' })
    });
    const payload = await response.json();
    assert.equal(response.status, 503);
    assert.equal(payload.code, 'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_UNAVAILABLE');
  }, {
    AI_PROVIDER: 'openai-compatible',
    AI_BASE_URL: 'http://127.0.0.1:1/v1',
    AI_PROVIDER_HEALTH_PROBE_JSON: JSON.stringify({ path: '/health', intervalMs: 30_000, timeoutMs: 1_000 }),
    VIRGOSCORPIO_HUB_DEFAULT_SITE_ID: '11111111-1111-4111-8111-111111111111'
  }, {
    aiService,
    aiTaskStore,
    aiProviderHealthFetch: async (url, options) => {
      healthCalls += 1;
      assert.equal(url, 'http://127.0.0.1:1/health');
      assert.equal(options.method, 'GET');
      assert.equal(options.body, undefined);
      assert.deepEqual(options.headers, { accept: 'application/json' });
      assert.equal(options.credentials, 'omit');
      assert.equal(options.referrerPolicy, 'no-referrer');
      assert.equal(options.redirect, 'error');
      return { status: 503 };
    },
    logger
  });

  assert.equal(healthCalls, 1);
  assert.equal(providerCalls, 0);
  assert.equal(taskStarts, 0);
  assert.equal(taskFinishes.length, 1);
  assert.equal(taskFinishes[0].status, 'failed');
  const healthLog = logs.find(record => record.event === 'virgoscorpio_hub.ai.provider_health_eligibility');
  assert.equal(healthLog.profileId, 'api-default');
  assert.equal(healthLog.healthState, 'unhealthy');
  assert.equal(healthLog.healthReason, 'http_status');
  assert.equal(healthLog.eligible, false);
});

test('default API health probe configuration fails closed for unsupported providers and malformed JSON', () => {
  assert.throws(() => createApiServer({
    env: {
      NODE_ENV: 'test',
      AI_PROVIDER: 'mock',
      AI_PROVIDER_HEALTH_PROBE_JSON: JSON.stringify({ path: '/health' })
    }
  }), { code: 'ERR_VIRGOSCORPIO_HUB_AI_HEALTH_CONFIG' });

  assert.throws(() => createApiServer({
    env: {
      NODE_ENV: 'test',
      AI_PROVIDER: 'mock',
      AI_PROVIDER_HEALTH_PROBE_JSON: '{invalid'
    }
  }), { code: 'ERR_VIRGOSCORPIO_HUB_AI_HEALTH_CONFIG' });
});

test('API startup requires fresh exact pricing when provider pricing enforcement is enabled', async () => {
  const providerInfo = {
    provider: 'openai-compatible',
    model: 'vendor/model-v1',
    protocol: 'openai-chat-completions',
    mock: false
  };
  const aiService = { providerInfo: () => providerInfo };

  await assert.rejects(() => withServer(async () => {}, {
    AI_PROVIDER: 'openai-compatible',
    AI_PROVIDER_PRICING_REQUIRED: 'true'
  }, { aiService }), {
    code: 'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_PRICING_REQUIRED'
  });

  const pricingEntry = {
    scope: 'api',
    profileId: 'api-default',
    provider: providerInfo.provider,
    model: providerInfo.model,
    protocol: providerInfo.protocol,
    currency: 'USD',
    inputPerMillion: '0.150000',
    outputPerMillion: '0.600000',
    sourceUrl: 'https://docs.vendor.example/pricing',
    verifiedAt: new Date().toISOString().slice(0, 10)
  };
  await withServer(async base => {
    const response = await fetch(base + '/health');
    assert.equal(response.status, 200);
  }, {
    AI_PROVIDER: 'openai-compatible',
    AI_PROVIDER_PRICING_REQUIRED: 'true',
    AI_PROVIDER_PRICING_JSON: JSON.stringify({
      version: 1, maxAgeDays: 365, entries: [pricingEntry]
    })
  }, { aiService });
});

test('API startup enforces exact deployment operations ownership evidence when required', async () => {
  const deploymentInfo = {
    provider: 'openai-compatible',
    model: 'vendor/model-v1',
    protocol: 'openai-chat-completions',
    endpointBaseUrl: 'https://api.vendor.example/v1'
  };
  const aiService = {
    providerInfo: () => deploymentInfo,
    deploymentInfo: () => deploymentInfo
  };

  await assert.rejects(() => withServer(async () => {}, {
    AI_PROVIDER: 'openai-compatible',
    AI_PROVIDER_OPERATIONS_POLICY_REQUIRED: 'true'
  }, { aiService }), {
    code: 'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_OPERATIONS_POLICY_REQUIRED'
  });

  const entry = {
    scope: 'api',
    profileId: 'api-default',
    ...deploymentInfo,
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
  await withServer(async base => {
    const response = await fetch(base + '/health');
    assert.equal(response.status, 200);
  }, {
    AI_PROVIDER: 'openai-compatible',
    AI_PROVIDER_OPERATIONS_POLICY_REQUIRED: 'true',
    AI_PROVIDER_OPERATIONS_POLICY_JSON: JSON.stringify({
      version: 1, maxAgeDays: 365, entries: [entry]
    })
  }, { aiService });
});

test('API refuses required provider budget enforcement without an explicit budget catalog', async () => {
  const providerInfo = {
    provider: 'openai-compatible',
    model: 'vendor/model-v1',
    protocol: 'openai-chat-completions',
    mock: false,
    capabilities: {
      jsonSchema: 'endpoint-dependent',
      streaming: 'endpoint-dependent',
      tools: false,
      images: false,
      cancellation: true,
      usage: true
    },
    budgetCapabilities: { boundedTextGeneration: true },
    metadataCapabilities: { usage: true }
  };
  const aiService = { providerInfo: () => providerInfo };
  await assert.rejects(() => withServer(async () => {}, {
    AI_PROVIDER: 'openai-compatible',
    AI_PROVIDER_BUDGET_REQUIRED: 'true'
  }, { aiService }), {
    code: 'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_BUDGET_REQUIRED'
  });
});

test('API startup requires a matching model catalog when external-provider catalog enforcement is enabled', async () => {
  const providerInfo = {
    provider: 'openai-compatible',
    model: 'vendor/model-v1',
    protocol: 'openai-chat-completions',
    mock: false,
    capabilities: {
      jsonSchema: 'endpoint-dependent',
      streaming: 'endpoint-dependent',
      tools: false,
      images: false,
      cancellation: true,
      usage: false
    },
    metadataCapabilities: { usage: true }
  };
  const aiService = { providerInfo: () => providerInfo };

  await assert.rejects(() => withServer(async () => {}, {
    AI_PROVIDER: 'openai-compatible',
    AI_MODEL_CATALOG_REQUIRED: 'true'
  }, { aiService }), {
    code: 'ERR_VIRGOSCORPIO_HUB_AI_MODEL_CATALOG_REQUIRED'
  });

  const catalogEntry = {
    scope: 'api',
    profileId: 'api-default',
    provider: providerInfo.provider,
    model: providerInfo.model,
    protocol: providerInfo.protocol,
    verifiedAt: '2026-12-23',
    sourceUrl: 'https://docs.vendor.example/models/model-v1',
    capabilities: providerInfo.capabilities,
    metadataCapabilities: providerInfo.metadataCapabilities,
    contextWindowTokens: 131072,
    maxOutputTokens: 8192
  };
  const catalogJson = JSON.stringify({ version: 1, entries: [catalogEntry] });
  await withServer(async base => {
    const response = await fetch(base + '/health');
    assert.equal(response.status, 200);
  }, {
    AI_PROVIDER: 'openai-compatible',
    AI_MODEL_CATALOG_REQUIRED: 'true',
    AI_MODEL_CATALOG_JSON: catalogJson
  }, { aiService });
});


test('API startup requires an exact catalog request-options match for compatible providers', async () => {
  const requestOptions = {
    includeResponseFormat: false,
    includeTemperature: false
  };
  const providerInfo = {
    provider: 'openai-compatible',
    model: 'MiniMax-M4',
    protocol: 'openai-chat-completions',
    mock: false,
    capabilities: {
      jsonSchema: 'endpoint-dependent',
      streaming: 'endpoint-dependent',
      tools: false,
      images: false,
      cancellation: true,
      usage: false
    },
    metadataCapabilities: { usage: false },
    requestOptions
  };
  const aiService = { providerInfo: () => providerInfo };
  const catalogEntry = {
    scope: 'api',
    profileId: 'api-default',
    provider: providerInfo.provider,
    model: providerInfo.model,
    protocol: providerInfo.protocol,
    verifiedAt: new Date().toISOString().slice(0, 10),
    sourceUrl: 'https://platform.minimax.io/docs/api-reference/text-openai-api',
    capabilities: providerInfo.capabilities,
    metadataCapabilities: providerInfo.metadataCapabilities,
    requestOptions
  };
  const startWithCatalog = catalog => withServer(async base => {
    const response = await fetch(base + '/health');
    assert.equal(response.status, 200);
  }, {
    AI_PROVIDER: 'openai-compatible',
    AI_MODEL_CATALOG_REQUIRED: 'true',
    AI_MODEL_CATALOG_JSON: JSON.stringify({ version: 1, entries: [catalog] })
  }, { aiService });

  const missingOptions = { ...catalogEntry };
  delete missingOptions.requestOptions;
  await assert.rejects(
    () => startWithCatalog(missingOptions),
    /requestOptions must exactly match the effective provider request options/
  );
  await assert.rejects(
    () => startWithCatalog({
      ...catalogEntry,
      requestOptions: { includeTemperature: false }
    }),
    /requestOptions must exactly match the effective provider request options/
  );

  await startWithCatalog(catalogEntry);
});
