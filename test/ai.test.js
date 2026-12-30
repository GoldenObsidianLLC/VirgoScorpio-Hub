'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createAIService } = require('../packages/ai/src/service');
const { createAIProviderFromEnv } = require('../packages/ai/src/provider-factory');
const { createAICancellationError } = require('../packages/ai/src/providers/utils');
const { validatePageDocument } = require('../packages/domain/src/page-document');

function silentAudit() { return () => {}; }

test('mock AI page generation returns a normalized, valid unsaved proposal', async () => {
  const ai = createAIService({ env: { AI_PROVIDER: 'mock', AI_MAX_PROMPT_CHARS: '12000' }, audit: silentAudit() });
  const result = await ai.generatePageDraft({ prompt: 'A home page for a small architecture studio' });
  assert.equal(result.status, 'draft-proposal');
  assert.equal(result.saved, false);
  assert.equal(result.published, false);
  assert.equal(validatePageDocument(result.document).valid, true);
  assert.ok(result.document.children.length > 0);
});

test('AI content task uses allow-listed operations', async () => {
  const ai = createAIService({ env: { AI_PROVIDER: 'mock' }, audit: silentAudit() });
  const result = await ai.assistContent({ text: 'Example text', operation: 'make-clearer' });
  assert.equal(result.text, 'Example text');
  assert.equal(result.saved, false);
  await assert.rejects(() => ai.assistContent({ text: 'x', operation: 'run-shell' }), { code: 'ERR_VIRGOSCORPIO_HUB_AI_OPERATION' });
});

test('AI input limits and required fields fail before provider invocation', async () => {
  const ai = createAIService({ env: { AI_PROVIDER: 'mock', AI_MAX_PROMPT_CHARS: '512' }, audit: silentAudit() });
  await assert.rejects(() => ai.generatePageDraft({ prompt: 'x'.repeat(600) }), { code: 'ERR_VIRGOSCORPIO_HUB_AI_INPUT_LIMIT' });
  await assert.rejects(() => ai.generateSeo({ title: '', content: 'text' }), { code: 'ERR_VIRGOSCORPIO_HUB_AI_INPUT_LIMIT' });
  await assert.rejects(() => ai.translate({ text: 'hi', targetLanguage: '' }), { code: 'ERR_VIRGOSCORPIO_HUB_AI_INPUT_LIMIT' });
});

test('unsupported provider and missing API key fail closed', () => {
  assert.throws(() => createAIProviderFromEnv({ AI_PROVIDER: 'not-real' }), { code: 'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_UNKNOWN' });
  assert.throws(() => createAIProviderFromEnv({ AI_PROVIDER: 'openai-responses' }), { code: 'ERR_VIRGOSCORPIO_HUB_AI_NOT_CONFIGURED' });
  assert.throws(() => createAIProviderFromEnv({ AI_PROVIDER: 'anthropic' }), { code: 'ERR_VIRGOSCORPIO_HUB_AI_NOT_CONFIGURED' });
});

test('provider status does not expose keys', () => {
  const ai = createAIService({ env: { AI_PROVIDER: 'mock', AI_API_KEY: 'do-not-leak' }, audit: silentAudit() });
  assert.ok(!JSON.stringify(ai.providerInfo()).includes('do-not-leak'));
});

test('page-draft requires a real non-empty prompt', async () => {
  const ai = createAIService({ env: { AI_PROVIDER: 'mock' }, audit: silentAudit() });
  await assert.rejects(() => ai.generatePageDraft({ prompt: '' }), { code: 'ERR_VIRGOSCORPIO_HUB_AI_INPUT_LIMIT' });
  await assert.rejects(() => ai.generatePageDraft({ prompt: '   ' }), { code: 'ERR_VIRGOSCORPIO_HUB_AI_INPUT_LIMIT' });
  await assert.rejects(() => ai.generatePageDraft({ prompt: undefined }), { code: 'ERR_VIRGOSCORPIO_HUB_AI_INPUT_LIMIT' });
});


test('AI service propagates caller cancellation and records a safe cancelled outcome', async () => {
  const controller = new AbortController();
  const auditEvents = [];
  let providerSignal = null;
  let startedResolve;
  const started = new Promise(resolve => { startedResolve = resolve; });
  const provider = {
    name: 'mock',
    model: 'cancellation-test',
    async generate({ signal }) {
      providerSignal = signal;
      startedResolve();
      return new Promise((resolve, reject) => {
        if (signal.aborted) {
          reject(createAICancellationError(signal.reason));
          return;
        }
        signal.addEventListener('abort', () => reject(createAICancellationError(signal.reason)), { once: true });
      });
    }
  };
  const ai = createAIService({
    provider,
    env: { AI_ALLOWED_PROVIDERS: 'mock' },
    audit: event => auditEvents.push(event)
  });

  const pending = ai.assistContent({ text: 'This request should be cancelled.', signal: controller.signal });
  await started;
  controller.abort(new Error('test client disconnected'));

  await assert.rejects(pending, {
    code: 'ERR_VIRGOSCORPIO_HUB_AI_CANCELLED',
    statusCode: 499
  });
  assert.equal(providerSignal, controller.signal, 'the exact task signal reaches the provider adapter');
  assert.equal(auditEvents.length, 1);
  assert.equal(auditEvents[0].succeeded, false);
  assert.equal(auditEvents[0].errorCode, 'ERR_VIRGOSCORPIO_HUB_AI_CANCELLED');
});

test('pre-cancelled AI requests do not invoke a provider', async () => {
  const controller = new AbortController();
  controller.abort();
  let calls = 0;
  const ai = createAIService({
    provider: { name: 'mock', model: 'cancellation-test', async generate() { calls += 1; return JSON.stringify({ text: 'unexpected' }); } },
    env: { AI_ALLOWED_PROVIDERS: 'mock' },
    audit: silentAudit()
  });

  await assert.rejects(
    ai.assistContent({ text: 'Do not send this.', signal: controller.signal }),
    { code: 'ERR_VIRGOSCORPIO_HUB_AI_CANCELLED', statusCode: 499 }
  );
  assert.equal(calls, 0);
});

test('external AI processing fails closed until explicitly enabled', async () => {
  let calls = 0;
  const provider = { name: 'anthropic', model: 'unit-test', async generate() { calls += 1; return JSON.stringify({ text: 'result' }); } };
  const disabled = createAIService({ provider, env: { AI_ALLOWED_PROVIDERS: 'anthropic', AI_ALLOW_EXTERNAL_CONTENT: 'false' }, audit: silentAudit() });
  await assert.rejects(() => disabled.assistContent({ text: 'private content' }), { code: 'ERR_VIRGOSCORPIO_HUB_AI_EXTERNAL_CONTENT_DISABLED', statusCode: 403 });
  assert.equal(calls, 0);
  const enabled = createAIService({ provider, env: { AI_ALLOWED_PROVIDERS: 'anthropic', AI_ALLOW_EXTERNAL_CONTENT: 'true' }, audit: silentAudit() });
  const result = await enabled.assistContent({ text: 'approved content' });
  assert.equal(result.text, 'result');
  assert.equal(calls, 1);
});

test('AI service emits only normalized opt-in provider usage metadata', async () => {
  const events = [];
  const provider = {
    name: 'openai-compatible',
    model: 'pinned-model',
    protocol: 'openai-chat-completions',
    capabilities: { usage: true },
    metadataCapabilities: { usage: true },
    async generateWithMetadata() {
      return {
        text: '{"text":"measured"}',
        usage: { inputTokens: 10, outputTokens: 4, totalTokens: 14, cachedInputTokens: 2, reasoningTokens: 1, toolUseTokens: 0, rawResponse: 'must-not-leak' }
      };
    },
    async generate() { throw new Error('legacy generate path must not be used'); }
  };
  const ai = createAIService({
    provider,
    env: { AI_ALLOWED_PROVIDERS: 'openai-compatible', AI_ALLOW_EXTERNAL_CONTENT: 'true' },
    audit: event => events.push(event)
  });
  const usageEvents = [];
  const result = await ai.assistContent({
    text: 'approved test content',
    onUsage: event => usageEvents.push(event)
  });
  assert.equal(result.text, 'measured');
  assert.deepEqual(usageEvents, [{
    provider: 'openai-compatible',
    model: 'pinned-model',
    protocol: 'openai-chat-completions',
    usage: { inputTokens: 10, outputTokens: 4, totalTokens: 14, cachedInputTokens: 2, reasoningTokens: 1, toolUseTokens: 0 }
  }]);
  assert.deepEqual(events[0].usage, { inputTokens: 10, outputTokens: 4, totalTokens: 14, cachedInputTokens: 2, reasoningTokens: 1, toolUseTokens: 0 });
  assert.equal(JSON.stringify(events[0]).includes('must-not-leak'), false);
  assert.equal(ai.providerInfo().capabilities.usage, true);
});

test('AI service exposes the validated provider operation semantics contract', () => {
  const { createAIProviderFromEnv } = require('../packages/ai/src/provider-factory');
  const provider = createAIProviderFromEnv({
    AI_PROVIDER: 'openai-compatible',
    AI_MODEL: 'pinned-model',
    AI_API_KEY: '',
    AI_BASE_URL: 'http://127.0.0.1:8000/v1'
  });
  const ai = createAIService({
    provider,
    env: { AI_ALLOWED_PROVIDERS: 'openai-compatible', AI_ALLOW_EXTERNAL_CONTENT: 'true' }
  });
  const info = ai.providerInfo();
  assert.equal(info.endpointBaseUrl, undefined);
  assert.equal(ai.deploymentInfo().endpointBaseUrl, 'http://127.0.0.1:8000/v1');
  assert.equal(info.operationSemanticsVersion, 1);
  assert.equal(info.operationSemantics.operations.generate.idempotency.status, 'unverified');
  assert.equal(info.operationSemantics.operations.generate.definitiveNonAcceptance.status, 'unverified');
  assert.equal(JSON.stringify(info).includes('test-only-secret'), false);
});

test('AI service records bounded provider error metadata without response bodies', async () => {
  const events = [];
  const provider = {
    name: 'openai-compatible',
    model: 'pinned-model',
    protocol: 'openai-chat-completions',
    async generate() {
      throw Object.assign(new Error('private provider response body'), {
        code: 'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_HTTP',
        status: 429
      });
    }
  };
  const ai = createAIService({
    provider,
    env: { AI_ALLOWED_PROVIDERS: 'openai-compatible', AI_ALLOW_EXTERNAL_CONTENT: 'true' },
    audit: event => events.push(event)
  });
  await assert.rejects(() => ai.assistContent({ text: 'approved test content' }), {
    code: 'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_HTTP'
  });
  assert.deepEqual(events[0].providerError, {
    protocol: 'openai-chat-completions',
    category: 'rate_limited',
    code: 'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_HTTP',
    httpStatus: 429
  });

  assert.equal(JSON.stringify(events[0]).includes('private provider response body'), false);
});

test('streamed content assist withholds provider fragments and returns only validated structured output', async () => {
  const auditEvents = [];
  const providerCalls = [];
  const provider = {
    name: 'openai-compatible',
    model: 'pinned-stream-model',
    strictJsonSchema: false,
    profileId: 'approved-stream-profile',
    protocol: 'openai-chat-completions',
    capabilities: { streaming: true, usage: true },
    metadataCapabilities: { usage: true },
    async *generateStream(args) {
      providerCalls.push(args);
      yield { type: 'text_delta', text: '{"text":' };
      yield { type: 'text_delta', text: '"validated result"}' };
      yield { type: 'usage', usage: { inputTokens: 12, outputTokens: 5, totalTokens: 17, raw: 'discard-me' } };
    }
  };
  const ai = createAIService({
    provider,
    env: { AI_ALLOWED_PROVIDERS: 'openai-compatible', AI_ALLOW_EXTERNAL_CONTENT: 'true' },
    audit: event => auditEvents.push(event)
  });

  const usageEvents = [];
  const response = await ai.assistContentStream({
    text: 'source content', actor: 'actor-1',
    onUsage: event => usageEvents.push(event)
  });
  assert.deepEqual(response, {
    result: { text: 'validated result', status: 'suggestion', saved: false },
    usage: { inputTokens: 12, outputTokens: 5, totalTokens: 17 }
  });
  assert.equal(providerCalls.length, 1);
  assert.equal(providerCalls[0].signal, undefined);
  assert.equal(auditEvents.length, 1);
  assert.equal(auditEvents[0].succeeded, true);
  assert.equal(auditEvents[0].dispatched, true);
  assert.equal(auditEvents[0].profileId, 'approved-stream-profile');
  assert.deepEqual(usageEvents, [{
    provider: 'openai-compatible',
    model: 'pinned-stream-model',
    profileId: 'approved-stream-profile',
    protocol: 'openai-chat-completions',
    usage: { inputTokens: 12, outputTokens: 5, totalTokens: 17 }
  }]);
  assert.equal(JSON.stringify(auditEvents).includes('validated result'), false);
  assert.equal(JSON.stringify(response).includes('discard-me'), false);
});

test('strict JSON Schema streaming without an explicit combination capability fails before dispatch', async () => {
  const auditEvents = [];
  let providerCalls = 0;
  const provider = {
    name: 'openai-compatible',
    model: 'groq-pinned-model',
    strictJsonSchema: true,
    capabilities: { jsonSchema: true, streaming: true, jsonSchemaStreaming: false },
    async *generateStream() {
      providerCalls += 1;
      yield { type: 'text_delta', text: '{"text":"should not dispatch"}' };
    }
  };
  const ai = createAIService({
    provider,
    env: { AI_ALLOWED_PROVIDERS: 'openai-compatible', AI_ALLOW_EXTERNAL_CONTENT: 'true' },
    audit: event => auditEvents.push(event)
  });
  await assert.rejects(() => ai.assistContentStream({ text: 'source content' }), {
    code: 'ERR_VIRGOSCORPIO_HUB_AI_JSON_SCHEMA_STREAMING_UNAVAILABLE',
    statusCode: 503
  });
  assert.equal(providerCalls, 0);
  assert.equal(auditEvents.length, 1);
  assert.equal(auditEvents[0].succeeded, false);
  assert.equal(auditEvents[0].dispatched, false);
});

test('streamed content assist fails closed for disabled capability, malformed output, and output overflow', async () => {
  const disabled = createAIService({
    provider: { name: 'mock', model: 'mock-v1', async generate() { throw new Error('must not use buffered fallback'); } },
    env: { AI_ALLOWED_PROVIDERS: 'mock' }, audit: silentAudit()
  });
  await assert.rejects(() => disabled.assistContentStream({ text: 'source' }), {
    code: 'ERR_VIRGOSCORPIO_HUB_AI_STREAMING_UNAVAILABLE', statusCode: 503
  });

  const malformedUsageEvents = [];
  const malformed = createAIService({
    provider: {
      name: 'openai-compatible', model: 'pinned',
      capabilities: { streaming: true, usage: true }, metadataCapabilities: { usage: true },
      async *generateStream() {
        yield { type: 'text_delta', text: '{"text":' };
        yield { type: 'usage', usage: { inputTokens: 5, outputTokens: 2, totalTokens: 7 } };
      }
    },
    env: { AI_ALLOWED_PROVIDERS: 'openai-compatible', AI_ALLOW_EXTERNAL_CONTENT: 'true' },
    audit: silentAudit()
  });
  await assert.rejects(() => malformed.assistContentStream({
    text: 'source', onUsage: event => malformedUsageEvents.push(event)
  }), { code: 'ERR_VIRGOSCORPIO_HUB_AI_INVALID_JSON' });
  assert.deepEqual(malformedUsageEvents, [{
    provider: 'openai-compatible', model: 'pinned',
    usage: { inputTokens: 5, outputTokens: 2, totalTokens: 7 }
  }]);

  const overflow = createAIService({
    provider: {
      name: 'openai-compatible', model: 'pinned', capabilities: { streaming: true },
      async *generateStream() { yield { type: 'text_delta', text: 'x'.repeat(1001) }; }
    },
    env: { AI_ALLOWED_PROVIDERS: 'openai-compatible', AI_ALLOW_EXTERNAL_CONTENT: 'true', AI_MAX_OUTPUT_CHARS: '1000' },
    audit: silentAudit()
  });
  await assert.rejects(() => overflow.assistContentStream({ text: 'source' }), {
    code: 'ERR_VIRGOSCORPIO_HUB_AI_OUTPUT_LIMIT'
  });

  const duplicateUsage = createAIService({
    provider: {
      name: 'openai-compatible', model: 'pinned',
      capabilities: { streaming: true, usage: true }, metadataCapabilities: { usage: true },
      async *generateStream() {
        yield { type: 'text_delta', text: '{"text":"ok"}' };
        yield { type: 'usage', usage: { inputTokens: 1 } };
        yield { type: 'usage', usage: { inputTokens: 2 } };
      }
    },
    env: { AI_ALLOWED_PROVIDERS: 'openai-compatible', AI_ALLOW_EXTERNAL_CONTENT: 'true' },
    audit: silentAudit()
  });
  await assert.rejects(() => duplicateUsage.assistContentStream({ text: 'source' }), {
    code: 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_INVALID'
  });
});

test('streamed content assist propagates cancellation and finalizes a redacted dispatched audit outcome', async () => {
  const controller = new AbortController();
  const auditEvents = [];
  let providerSignal;
  let returnCalled = false;
  const provider = {
    name: 'openai-compatible', model: 'pinned', capabilities: { streaming: true },
    async *generateStream({ signal }) {
      providerSignal = signal;
      try {
        yield { type: 'text_delta', text: '{"text":' };
        await new Promise((resolve, reject) => {
          signal.addEventListener('abort', () => reject(createAICancellationError(signal.reason)), { once: true });
        });
      } finally {
        returnCalled = true;
      }
    }
  };
  const ai = createAIService({
    provider,
    env: { AI_ALLOWED_PROVIDERS: 'openai-compatible', AI_ALLOW_EXTERNAL_CONTENT: 'true' },
    audit: event => auditEvents.push(event)
  });
  const pending = ai.assistContentStream({ text: 'source', signal: controller.signal });
  await new Promise(resolve => setImmediate(resolve));
  controller.abort(new Error('client disconnected'));
  await assert.rejects(pending, { code: 'ERR_VIRGOSCORPIO_HUB_AI_CANCELLED', statusCode: 499 });
  assert.equal(providerSignal, controller.signal);
  assert.equal(returnCalled, true);
  assert.equal(auditEvents.length, 1);
  assert.equal(auditEvents[0].succeeded, false);
  assert.equal(auditEvents[0].dispatched, true);
  assert.equal(JSON.stringify(auditEvents).includes('client disconnected'), false);
});

test('AI service reports normalized provider usage even when returned content fails validation', async () => {
  const usageEvents = [];
  const auditEvents = [];
  const provider = {
    name: 'openai-compatible',
    model: 'pinned-model',
    profileId: 'primary',
    protocol: 'openai-responses',
    capabilities: { usage: true },
    metadataCapabilities: { usage: true },
    async generateWithMetadata() {
      return {
        text: '{invalid json',
        usage: { inputTokens: 8, outputTokens: 3, totalTokens: 11, rawResponse: 'must-not-leak' }
      };
    }
  };
  const ai = createAIService({
    provider,
    env: { AI_ALLOWED_PROVIDERS: 'openai-compatible', AI_ALLOW_EXTERNAL_CONTENT: 'true' },
    audit: event => auditEvents.push(event)
  });

  await assert.rejects(() => ai.assistContent({
    text: 'source text must not be captured',
    onUsage: event => usageEvents.push(event)
  }), { code: 'ERR_VIRGOSCORPIO_HUB_AI_INVALID_JSON' });
  assert.deepEqual(usageEvents, [{
    provider: 'openai-compatible',
    model: 'pinned-model',
    profileId: 'primary',
    protocol: 'openai-responses',
    usage: { inputTokens: 8, outputTokens: 3, totalTokens: 11 }
  }]);
  assert.deepEqual(auditEvents[0].usage, { inputTokens: 8, outputTokens: 3, totalTokens: 11 });
  assert.equal(JSON.stringify(usageEvents).includes('source text'), false);
  assert.equal(JSON.stringify(auditEvents).includes('must-not-leak'), false);
});


test('MiniMax U.S. profile still enforces Hub output validation when response_format is omitted', async () => {
  const { parseAIProviderDeploymentConfig } = require('../packages/ai/src/provider-profiles');
  const { createAIProviderFromProfile } = require('../packages/ai/src/provider-factory');
  const originalFetch = global.fetch;
  const requests = [];
  const auditEvents = [];
  global.fetch = async (url, options) => {
    requests.push({
      url: String(url),
      options,
      body: JSON.parse(options.body)
    });
    return new Response(JSON.stringify({
      choices: [{
        message: { role: 'assistant', content: '{"text":42}' },
        finish_reason: 'stop'
      }]
    }), {
      status: 200,
      headers: { 'content-type': 'application/json; charset=utf-8' }
    });
  };

  try {
    const deployment = parseAIProviderDeploymentConfig({
      profilesJson: JSON.stringify([{
        id: 'minimax-us-m4',
        adapter: 'openai-compatible',
        model: 'MiniMax-M4',
        baseUrl: 'https://api-us.minimax.io/v1',
        credentialEnv: 'MINIMAX_US_API_KEY',
        requestOptions: {
          includeResponseFormat: false,
          includeTemperature: false
        }
      }]),
      routesJson: JSON.stringify({})
    });
    const provider = createAIProviderFromProfile(deployment.profiles[0], {
      MINIMAX_US_API_KEY: 'minimax-us-validation-secret',
      AI_API_KEY: 'unrelated-generic-secret',
      AI_PROVIDER_ENDPOINT_ALLOWLIST: 'https://api-us.minimax.io'
    });
    const ai = createAIService({
      provider,
      env: {
        AI_ALLOWED_PROVIDERS: 'openai-compatible',
        AI_ALLOW_EXTERNAL_CONTENT: 'true'
      },
      audit: event => auditEvents.push(event)
    });

    await assert.rejects(
      () => ai.assistContent({ text: 'Validate provider output locally.' }),
      { code: 'ERR_VIRGOSCORPIO_HUB_AI_SCHEMA' }
    );

    assert.equal(requests.length, 1);
    assert.equal(requests[0].url, 'https://api-us.minimax.io/v1/chat/completions');
    assert.equal(requests[0].options.method, 'POST');
    assert.equal(requests[0].options.redirect, 'error');
    assert.equal(requests[0].options.headers.authorization, 'Bearer minimax-us-validation-secret');
    assert.equal(Object.hasOwn(requests[0].body, 'response_format'), false);
    assert.equal(Object.hasOwn(requests[0].body, 'temperature'), false);
    assert.equal(requests[0].body.max_tokens, 6000);
    assert.equal(JSON.stringify(requests[0].body).includes('minimax-us-validation-secret'), false);
    assert.equal(JSON.stringify(requests[0].body).includes('unrelated-generic-secret'), false);
    assert.equal(auditEvents.length, 1);
    assert.equal(auditEvents[0].succeeded, false);
    assert.equal(auditEvents[0].errorCode, 'ERR_VIRGOSCORPIO_HUB_AI_SCHEMA');
    assert.equal(JSON.stringify(auditEvents).includes('{"text":42}'), false);
    assert.equal(JSON.stringify(auditEvents).includes('minimax-us-validation-secret'), false);
  } finally {
    global.fetch = originalFetch;
  }
});


test('AI service provider metadata exposes only effective compatible request overrides', () => {
  const { parseAIProviderDeploymentConfig } = require('../packages/ai/src/provider-profiles');
  const { createAIProviderFromProfile } = require('../packages/ai/src/provider-factory');
  const deployment = parseAIProviderDeploymentConfig({
    profilesJson: JSON.stringify([{
      id: 'minimax-us-m4',
      adapter: 'openai-compatible',
      model: 'MiniMax-M4',
      baseUrl: 'https://api-us.minimax.io/v1',
      credentialEnv: 'MINIMAX_US_API_KEY',
      requestOptions: {
        includeResponseFormat: true,
        includeTemperature: false
      }
    }]),
    routesJson: JSON.stringify({})
  });
  const provider = createAIProviderFromProfile(deployment.profiles[0], {
    MINIMAX_US_API_KEY: 'minimax-us-catalog-secret',
    AI_PROVIDER_ENDPOINT_ALLOWLIST: 'https://api-us.minimax.io'
  });
  const ai = createAIService({
    provider,
    env: {
      AI_ALLOWED_PROVIDERS: 'openai-compatible',
      AI_ALLOW_EXTERNAL_CONTENT: 'true'
    }
  });

  assert.deepEqual(provider.requestOptions, { includeTemperature: false });
  assert.deepEqual(ai.providerInfo().requestOptions, { includeTemperature: false });
});
