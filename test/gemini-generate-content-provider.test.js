'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createAIProviderFromEnv, createAIProviderFromProfile, listAIProviderAdapters
} = require('../packages/ai/src/provider-factory');
const { parseAIProviderDeploymentConfig } = require('../packages/ai/src/provider-profiles');
const { createGeminiGenerateContentProvider } = require('../packages/ai/src/providers/gemini-generate-content');
const { normalizeGeminiGenerateContentUsage, normalizeProviderError } = require('../packages/ai/src/providers/utils');
const { startFakeProviderServer, startAbortAwareProviderServer } = require('./helpers/provider-adapter-contract');

const BASE_ORIGIN = 'https://aiplatform.googleapis.com';
const BASE_URL = BASE_ORIGIN + '/v1';
const MODEL_ID = 'gemini-express-mode-test-model';

function response(payload, status = 200, headers = {}) {
  return new Response(typeof payload === 'string' ? payload : JSON.stringify(payload), {
    status, headers: { 'content-type': 'application/json', ...headers }
  });
}
function successfulPayload(overrides = {}) {
  return {
    candidates: [{
      content: { role: 'model', parts: [
        { text: 'Gemini response' },
        { text: 'private thought content', thought: true, thoughtSignature: 'private-thought-signature' }
      ] },
      finishReason: 'STOP'
    }],
    usageMetadata: {
      promptTokenCount: 12, candidatesTokenCount: 21, totalTokenCount: 33,
      cachedContentTokenCount: 2, thoughtsTokenCount: 4, toolUsePromptTokenCount: 0
    },
    ...overrides
  };
}
function profile(model = MODEL_ID, overrides = {}) {
  return {
    id: 'gemini-express-mode', adapter: 'gemini-generate-content', model,
    baseUrl: BASE_URL, credentialEnv: 'GEMINI_EXPRESS_MODE_API_KEY',
    capabilities: { usage: true, streaming: false },
    ...overrides
  };
}
function environment(extra = {}) {
  return {
    GEMINI_EXPRESS_MODE_API_KEY: 'private-express-mode-key',
    AI_API_KEY: 'unrelated-generic-secret',
    GEMINI_API_KEY: 'unrelated-interactions-key',
    OPENAI_API_KEY: 'unrelated-openai-key',
    AI_BASE_URL: 'https://unrelated-gateway.example.invalid/v1',
    AI_MODEL: 'unrelated-generic-model',
    AI_PROVIDER_ENDPOINT_ALLOWLIST: BASE_ORIGIN,
    ...extra
  };
}
function parseProfile(value) {
  return parseAIProviderDeploymentConfig({
    profilesJson: JSON.stringify([value]),
    routesJson: JSON.stringify({ page_draft: [value.id] })
  });
}
async function withFetch(fetchImpl, callback) {
  const originalFetch = global.fetch;
  global.fetch = fetchImpl;
  try { return await callback(); }
  finally { global.fetch = originalFetch; }
}

test('Gemini GenerateContent is a distinct registered adapter and preserves Interactions', () => {
  const adapters = listAIProviderAdapters();
  const generateContent = adapters.find(item => item.id === 'gemini-generate-content');
  const interactions = adapters.find(item => item.id === 'gemini');
  assert.ok(generateContent);
  assert.ok(interactions);
  assert.equal(generateContent.protocol, 'gemini-generate-content');
  assert.equal(interactions.protocol, 'gemini-interactions');
  assert.equal(generateContent.capabilities.streaming, false);
  assert.equal(generateContent.capabilities.jsonSchema, false);
  assert.equal(generateContent.capabilities.tools, false);
  assert.equal(generateContent.capabilities.images, false);
  assert.equal(generateContent.metadataCapabilities.usage, true);
});

test('Gemini GenerateContent profile maps only the declared key to one Express Mode request', async () => {
  let captured;
  await withFetch(async (url, options) => {
    captured = { url: String(url), options, body: JSON.parse(options.body) };
    return response(successfulPayload());
  }, async () => {
    const selected = parseProfile(profile()).getCandidates('page_draft')[0];
    assert.equal(selected.adapter, 'gemini-generate-content');
    assert.equal(selected.model, MODEL_ID);
    assert.equal(selected.baseUrl, BASE_URL);
    assert.equal(selected.credentialEnv, 'GEMINI_EXPRESS_MODE_API_KEY');
    assert.equal(JSON.stringify(selected).includes('private-express-mode-key'), false);

    const provider = createAIProviderFromProfile(profile(), environment());
    const result = await provider.generateWithMetadata({
      system: 'Follow the Express Mode system instructions.',
      input: 'Summarize this request.',
      maxOutputTokens: 321
    });
    assert.equal(provider.name, 'gemini-generate-content');
    assert.equal(provider.profileId, 'gemini-express-mode');
    assert.equal(provider.protocol, 'gemini-generate-content');
    assert.equal(provider.model, MODEL_ID);
    assert.equal(provider.capabilities.usage, true);
    assert.equal(provider.capabilities.streaming, false);
    assert.equal(provider.endpointBaseUrl, BASE_URL);
    assert.equal(JSON.stringify(provider).includes('private-express-mode-key'), false);
    assert.equal(captured.url, BASE_URL + '/publishers/google/models/' + MODEL_ID + ':generateContent');
    assert.equal(captured.options.method, 'POST');
    assert.equal(captured.options.redirect, 'error');
    assert.equal(captured.options.headers['x-goog-api-key'], 'private-express-mode-key');
    assert.equal(captured.options.headers.authorization, undefined);
    assert.equal(captured.options.headers['api-key'], undefined);
    assert.equal(captured.options.headers['x-api-key'], undefined);
    assert.equal(captured.options.headers['idempotency-key'], undefined);
    assert.deepEqual(captured.body, {
      contents: [{ role: 'user', parts: [{ text: 'Summarize this request.' }] }],
      systemInstruction: { parts: [{
        text: 'Follow the Express Mode system instructions.\n\nReturn only the requested result.'
      }] },
      generationConfig: { maxOutputTokens: 321 }
    });
    assert.equal(result.text, 'Gemini response');
    assert.equal(result.text.includes('private thought content'), false);
    assert.equal(result.text.includes('private-thought-signature'), false);
    assert.deepEqual(result.usage, {
      inputTokens: 12, outputTokens: 21, totalTokens: 33,
      cachedInputTokens: 2, reasoningTokens: 4, toolUseTokens: 0
    });
  });
});

test('Gemini GenerateContent direct environment path is explicit and isolated from Interactions credentials', async () => {
  let captured;
  await withFetch(async (url, options) => {
    captured = { url: String(url), options };
    return response(successfulPayload());
  }, async () => {
    const provider = createAIProviderFromEnv({
      AI_PROVIDER: 'gemini-generate-content',
      GEMINI_GENERATE_CONTENT_API_KEY: 'direct-express-mode-key',
      GEMINI_GENERATE_CONTENT_BASE_URL: BASE_URL,
      GEMINI_GENERATE_CONTENT_MODEL: MODEL_ID,
      AI_PROVIDER_USAGE_ENABLED: 'true',
      AI_PROVIDER_ENDPOINT_ALLOWLIST: BASE_ORIGIN,
      GEMINI_API_KEY: 'must-not-be-used',
      AI_API_KEY: 'must-not-be-used-either',
      AI_BASE_URL: 'https://unrelated.example.invalid/v1',
      AI_MODEL: 'unrelated-model'
    });
    assert.equal(provider.name, 'gemini-generate-content');
    assert.equal(provider.model, MODEL_ID);
    assert.equal(provider.protocol, 'gemini-generate-content');
    assert.equal(provider.capabilities.usage, true);
    assert.equal(provider.endpointBaseUrl, BASE_URL);
    assert.equal(Object.hasOwn(provider, 'apiKey'), false);
    assert.equal(await provider.generate({
      system: 'Use the direct environment path.',
      input: 'Check the configured model.'
    }), 'Gemini response');
    assert.equal(captured.url, BASE_URL + '/publishers/google/models/' + MODEL_ID + ':generateContent');
    assert.equal(captured.options.headers['x-goog-api-key'], 'direct-express-mode-key');
    assert.equal(captured.options.headers.authorization, undefined);
  });
});

test('Gemini GenerateContent never inherits generic or Interactions credentials', () => {
  assert.throws(() => createAIProviderFromEnv({
    AI_PROVIDER: 'gemini-generate-content',
    GEMINI_GENERATE_CONTENT_BASE_URL: BASE_URL,
    GEMINI_GENERATE_CONTENT_MODEL: MODEL_ID,
    AI_PROVIDER_ENDPOINT_ALLOWLIST: BASE_ORIGIN,
    GEMINI_API_KEY: 'interactions-key-only',
    AI_API_KEY: 'generic-key-only'
  }), { code: 'ERR_VIRGOSCORPIO_HUB_AI_NOT_CONFIGURED' });
  assert.throws(() => createAIProviderFromEnv({
    AI_PROVIDER: 'gemini-generate-content',
    GEMINI_GENERATE_CONTENT_API_KEY: 'explicit-key',
    GEMINI_GENERATE_CONTENT_BASE_URL: BASE_URL,
    AI_MODEL: MODEL_ID,
    AI_API_KEY: 'unrelated-generic-key'
  }), { code: 'ERR_VIRGOSCORPIO_HUB_AI_NOT_CONFIGURED' });
});

test('Gemini GenerateContent rejects missing or unsafe direct endpoint configuration before fetch', () => {
  const base = {
    AI_PROVIDER: 'gemini-generate-content',
    GEMINI_GENERATE_CONTENT_API_KEY: 'private-express-key',
    GEMINI_GENERATE_CONTENT_MODEL: MODEL_ID,
    AI_PROVIDER_ENDPOINT_ALLOWLIST: BASE_ORIGIN
  };
  assert.throws(() => createAIProviderFromEnv(base), { code: 'ERR_VIRGOSCORPIO_HUB_AI_CONFIG' });
  assert.throws(() => createAIProviderFromEnv({
    ...base, GEMINI_GENERATE_CONTENT_BASE_URL: 'https://other.googleapis.com/v1',
    AI_PROVIDER_ENDPOINT_ALLOWLIST: 'https://other.googleapis.com'
  }), { code: 'ERR_VIRGOSCORPIO_HUB_AI_CONFIG' });
  assert.throws(() => createAIProviderFromEnv({
    ...base, GEMINI_GENERATE_CONTENT_BASE_URL: 'https://aiplatform.googleapis.com/v2'
  }), { code: 'ERR_VIRGOSCORPIO_HUB_AI_CONFIG' });
  assert.throws(() => createAIProviderFromEnv({
    ...base, GEMINI_GENERATE_CONTENT_BASE_URL: 'http://aiplatform.googleapis.com/v1'
  }), { code: 'ERR_VIRGOSCORPIO_HUB_AI_CONFIG' });
  assert.throws(() => createAIProviderFromEnv({
    ...base, GEMINI_GENERATE_CONTENT_BASE_URL: 'https://aiplatform.googleapis.com/v1?key=secret'
  }), { code: 'ERR_VIRGOSCORPIO_HUB_AI_ENDPOINT_INVALID' });
});

test('Gemini GenerateContent profiles fail closed for unsupported endpoints, missing credentials and capabilities', () => {
  for (const baseUrl of [
    undefined, 'https://other.googleapis.com/v1', 'https://aiplatform.googleapis.com/v2',
    'http://aiplatform.googleapis.com/v1', 'https://user:pass@aiplatform.googleapis.com/v1',
    'https://aiplatform.googleapis.com/v1?key=secret', 'https://aiplatform.googleapis.com/v1/custom'
  ]) {
    assert.throws(() => parseProfile(profile(MODEL_ID, { baseUrl })), {
      code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG'
    });
  }
  assert.throws(() => parseProfile(profile(MODEL_ID, { credentialEnv: undefined })), {
    code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG'
  });
  assert.throws(() => parseProfile(profile(MODEL_ID, { capabilities: { streaming: true } })), {
    code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG'
  });
  assert.throws(() => parseProfile(profile(MODEL_ID, { capabilities: { jsonSchema: true } })), {
    code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG'
  });
  assert.throws(() => parseProfile(profile(MODEL_ID, { authMode: 'api-key' })), {
    code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG'
  });
  assert.throws(() => parseProfile(profile('gemini/model-name')), {
    code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG'
  });
});

test('Gemini GenerateContent keeps task JSON Schema local and omits provider-side schema fields', async () => {
  let captured;
  const provider = createGeminiGenerateContentProvider({
    apiKey: 'test-express-key', baseUrl: BASE_URL, model: MODEL_ID,
    fetchImpl: async (_url, options) => {
      captured = { body: JSON.parse(options.body) };
      return response(successfulPayload());
    }
  });
  await provider.generate({
    system: 'Return a structured result.',
    input: 'Create a summary.',
    schemaName: 'summary_result',
    schema: {
      type: 'object', properties: { summary: { type: 'string' } },
      required: ['summary'], additionalProperties: false
    }
  });
  assert.match(captured.body.systemInstruction.parts[0].text, /summary_result/);
  assert.match(captured.body.systemInstruction.parts[0].text, /additionalProperties/);
  assert.equal(captured.body.generationConfig.responseMimeType, undefined);
  assert.equal(captured.body.generationConfig.responseSchema, undefined);
});

test('Gemini GenerateContent usage normalizer never infers provider totals', () => {
  assert.equal(normalizeGeminiGenerateContentUsage(undefined), null);
  assert.equal(normalizeGeminiGenerateContentUsage({}), null);
  assert.deepEqual(normalizeGeminiGenerateContentUsage({
    promptTokenCount: 12, candidatesTokenCount: 21
  }), { inputTokens: 12, outputTokens: 21, totalTokens: null });
});

test('Gemini GenerateContent rejects blocked, incomplete, multiple and non-text response variants', async () => {
  const baseCandidate = successfulPayload().candidates[0];
  const cases = [
    [successfulPayload({ candidates: [] }), 'ERR_VIRGOSCORPIO_HUB_AI_RESPONSE_INCOMPLETE'],
    [successfulPayload({ promptFeedback: { blockReason: 'SAFETY' }, candidates: [] }), 'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_BLOCKED'],
    [successfulPayload({ candidates: [{ ...baseCandidate, finishReason: 'MAX_TOKENS' }] }), 'ERR_VIRGOSCORPIO_HUB_AI_OUTPUT_LIMIT'],
    [successfulPayload({ candidates: [{ ...baseCandidate, finishReason: 'SAFETY' }] }), 'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_BLOCKED'],
    [successfulPayload({ candidates: [{ ...baseCandidate, finishReason: 'RECITATION' }] }), 'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_BLOCKED'],
    [successfulPayload({ candidates: [baseCandidate, baseCandidate] }), 'ERR_VIRGOSCORPIO_HUB_AI_RESPONSE_INCOMPLETE'],
    [successfulPayload({ candidates: [{ content: { role: 'user', parts: [{ text: 'bad' }] }, finishReason: 'STOP' }] }), 'ERR_VIRGOSCORPIO_HUB_AI_RESPONSE_INVALID'],
    [successfulPayload({ candidates: [{ content: { role: 'model', parts: [{ functionCall: { name: 'lookup' } }] }, finishReason: 'STOP' }] }), 'ERR_VIRGOSCORPIO_HUB_AI_RESPONSE_UNSUPPORTED'],
    [successfulPayload({ candidates: [{ content: { role: 'model', parts: [{ inlineData: { mimeType: 'image/png', data: 'AA==' } }] }, finishReason: 'STOP' }] }), 'ERR_VIRGOSCORPIO_HUB_AI_RESPONSE_UNSUPPORTED'],
    [successfulPayload({ candidates: [{ content: { role: 'model', parts: [{ fileData: { mimeType: 'audio/wav', fileUri: 'gs://example/audio.wav' } }] }, finishReason: 'STOP' }] }), 'ERR_VIRGOSCORPIO_HUB_AI_RESPONSE_UNSUPPORTED'],
    [successfulPayload({ candidates: [{ content: { role: 'model', parts: [{ videoMetadata: { startOffset: '0s' } }] }, finishReason: 'STOP' }] }), 'ERR_VIRGOSCORPIO_HUB_AI_RESPONSE_UNSUPPORTED'],
    [successfulPayload({ candidates: [{ content: { role: 'model', parts: [] }, finishReason: 'STOP' }] }), 'ERR_VIRGOSCORPIO_HUB_AI_RESPONSE_INVALID']
  ];
  for (const [payload, code] of cases) {
    const provider = createGeminiGenerateContentProvider({
      apiKey: 'test-express-key', baseUrl: BASE_URL, model: MODEL_ID,
      fetchImpl: async () => response(payload)
    });
    await assert.rejects(provider.generate({ system: 'rules', input: 'hello' }), { code });
  }
});

test('Gemini GenerateContent rejects loopback redirects without forwarding credentials or replaying requests', async () => {
  const target = await startFakeProviderServer(({ res }) => {
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end('redirect target must not receive a request');
  });
  const redirect = await startFakeProviderServer(({ res }) => {
    res.writeHead(307, {
      location: target.baseUrl + '/redirected',
      'content-type': 'text/plain'
    });
    res.end('private redirect response body');
  });
  let calls = 0;
  let providerUrl;
  let requestOptions;
  const provider = createGeminiGenerateContentProvider({
    apiKey: 'private-gemini-redirect-key',
    baseUrl: BASE_URL,
    model: MODEL_ID,
    fetchImpl: async (url, options) => {
      calls += 1;
      providerUrl = String(url);
      requestOptions = options;
      return fetch(redirect.baseUrl + '/generateContent', options);
    }
  });

  try {
    await assert.rejects(provider.generate({
      system: 'private Gemini system instructions',
      input: 'private Gemini user prompt'
    }), error => {
      assert.equal(error.code, 'ERR_VIRGOSCORPIO_HUB_AI_TRANSPORT');
      assert.equal(error.message, 'AI provider request transport failed.');
      assert.doesNotMatch(
        error.message,
        /private-gemini-redirect-key|private Gemini system instructions|private Gemini user prompt|private redirect response body|redirected|127\.0\.0\.1/i
      );
      return true;
    });

    assert.equal(calls, 1);
    assert.equal(
      providerUrl,
      BASE_URL + '/publishers/google/models/' + MODEL_ID + ':generateContent'
    );
    assert.equal(requestOptions.method, 'POST');
    assert.equal(requestOptions.redirect, 'error');
    assert.equal(requestOptions.headers['x-goog-api-key'], 'private-gemini-redirect-key');
    assert.equal(requestOptions.headers['idempotency-key'], undefined);
    assert.equal(redirect.requests.length, 1);
    assert.equal(redirect.requests[0].method, 'POST');
    assert.equal(redirect.requests[0].url, '/v1/generateContent');
    assert.equal(redirect.requests[0].headers['x-goog-api-key'], 'private-gemini-redirect-key');
    assert.equal(redirect.requests[0].headers['idempotency-key'], undefined);
    assert.equal(target.requests.length, 0, 'Fetch must reject the 307 without following it');
  } finally {
    await Promise.all([redirect.close(), target.close()]);
  }
});

test('Gemini GenerateContent preserves single-dispatch HTTP failure semantics and sanitized errors', async () => {
  for (const status of [429, 503]) {
    let calls = 0, options;
    const provider = createGeminiGenerateContentProvider({
      apiKey: 'private-express-key', baseUrl: BASE_URL, model: MODEL_ID,
      fetchImpl: async (_url, requestOptions) => {
        calls += 1;
        options = requestOptions;
        return new Response('private-provider-response-body', {
          status,
          headers: {
            'content-type': 'text/plain',
            ...(status === 429 ? { 'retry-after': '30' } : {})
          }
        });
      }
    });
    await assert.rejects(provider.generate({ system: 'rules', input: 'hello' }), error => {
      assert.equal(error.code, 'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_HTTP');
      assert.equal(error.status, status);
      assert.equal(error.retryAfter, undefined);
      assert.equal(error.retryAfterSeconds, undefined);
      assert.equal(error.retryAfterMs, undefined);
      assert.equal(error.message.includes('private-provider-response-body'), false);
      assert.equal(error.message.includes('private-express-key'), false);
      return true;
    });
    assert.equal(calls, 1);
    assert.equal(options.headers['idempotency-key'], undefined);
    assert.equal(options.redirect, 'error');
  }
});

test('Gemini GenerateContent uses shared timeout and caller cancellation semantics', async () => {
  const timed = createGeminiGenerateContentProvider({
    apiKey: 'test-key', baseUrl: BASE_URL, model: MODEL_ID, timeoutMs: 10,
    fetchImpl: (_url, options) => new Promise((_resolve, reject) => {
      options.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
    })
  });
  await assert.rejects(timed.generate({ system: 'rules', input: 'hello' }), {
    code: 'ERR_VIRGOSCORPIO_HUB_AI_TIMEOUT'
  });
  const controller = new AbortController();
  controller.abort();
  let calls = 0;
  const cancelled = createGeminiGenerateContentProvider({
    apiKey: 'test-key', baseUrl: BASE_URL, model: MODEL_ID,
    fetchImpl: async () => { calls += 1; return response(successfulPayload()); }
  });
  await assert.rejects(cancelled.generate({
    system: 'rules', input: 'hello', signal: controller.signal
  }), { code: 'ERR_VIRGOSCORPIO_HUB_AI_CANCELLED' });
  assert.equal(calls, 0);
});

test('Gemini GenerateContent deadline closes an in-flight HTTP connection', async () => {
  const server = await startAbortAwareProviderServer();
  let calls = 0;
  let providerUrl;
  let requestOptions;
  const provider = createGeminiGenerateContentProvider({
    apiKey: 'private-gemini-timeout-loopback-key',
    baseUrl: BASE_URL,
    model: MODEL_ID,
    timeoutMs: 500,
    fetchImpl: async (url, options) => {
      calls += 1;
      providerUrl = String(url);
      requestOptions = options;
      return fetch(server.baseUrl + '/generateContent', options);
    }
  });

  try {
    const pending = provider.generate({
      system: 'private Gemini timeout instructions',
      input: 'private Gemini timeout prompt',
      maxOutputTokens: 257
    });
    await server.requestReceived;
    await assert.rejects(pending, error => {
      assert.equal(error.code, 'ERR_VIRGOSCORPIO_HUB_AI_TIMEOUT');
      assert.equal(error.message, 'AI provider request timed out.');
      assert.deepEqual(normalizeProviderError(error, 'gemini-generate-content'), {
        protocol: 'gemini-generate-content',
        category: 'timeout',
        code: 'ERR_VIRGOSCORPIO_HUB_AI_TIMEOUT'
      });
      assert.doesNotMatch(
        error.message,
        /private-gemini-timeout-loopback-key|private Gemini timeout instructions|private Gemini timeout prompt/i
      );
      return true;
    });
    await server.connectionClosed;

    assert.equal(calls, 1, 'provider deadline must not replay the Gemini request');
    assert.equal(
      providerUrl,
      BASE_URL + '/publishers/google/models/' + MODEL_ID + ':generateContent'
    );
    assert.equal(requestOptions.method, 'POST');
    assert.equal(requestOptions.redirect, 'error');
    assert.equal(requestOptions.headers['x-goog-api-key'], 'private-gemini-timeout-loopback-key');
    assert.equal(requestOptions.headers['idempotency-key'], undefined);
    assert.equal(requestOptions.signal.aborted, true);
    assert.equal(server.requests.length, 1);
    assert.equal(server.requests[0].method, 'POST');
    assert.equal(server.requests[0].url, '/v1/generateContent');
    assert.equal(server.requests[0].headers['x-goog-api-key'], 'private-gemini-timeout-loopback-key');
    assert.equal(server.requests[0].headers['idempotency-key'], undefined);
  } finally {
    await server.close();
  }
});

test('Gemini GenerateContent propagates in-flight caller cancellation without retrying', async () => {
  const server = await startAbortAwareProviderServer();
  const controller = new AbortController();
  let calls = 0;
  let providerUrl;
  let requestOptions;
  const provider = createGeminiGenerateContentProvider({
    apiKey: 'private-gemini-cancellation-key',
    baseUrl: BASE_URL,
    model: MODEL_ID,
    timeoutMs: 5_000,
    fetchImpl: async (url, options) => {
      calls += 1;
      providerUrl = String(url);
      requestOptions = options;
      return fetch(server.baseUrl + '/generateContent', options);
    }
  });

  try {
    const pending = provider.generate({
      system: 'private Gemini cancellation instructions',
      input: 'private Gemini cancellation prompt',
      signal: controller.signal
    });
    await server.requestReceived;
    assert.equal(server.requests.length, 1);
    controller.abort(new Error('private caller cancellation reason'));

    await assert.rejects(pending, error => {
      assert.equal(error.code, 'ERR_VIRGOSCORPIO_HUB_AI_CANCELLED');
      assert.equal(error.statusCode, 499);
      assert.equal(
        error.message,
        'AI task was cancelled because the requesting client disconnected.'
      );
      assert.deepEqual(normalizeProviderError(error, 'gemini-generate-content'), {
        protocol: 'gemini-generate-content',
        category: 'cancelled',
        code: 'ERR_VIRGOSCORPIO_HUB_AI_CANCELLED'
      });
      assert.doesNotMatch(
        error.message,
        /private-gemini-cancellation-key|private Gemini cancellation instructions|private Gemini cancellation prompt|private caller cancellation reason/i
      );
      return true;
    });
    await server.connectionClosed;

    assert.equal(calls, 1, 'caller cancellation must not replay the provider request');
    assert.equal(
      providerUrl,
      BASE_URL + '/publishers/google/models/' + MODEL_ID + ':generateContent'
    );
    assert.equal(requestOptions.method, 'POST');
    assert.equal(requestOptions.redirect, 'error');
    assert.equal(requestOptions.headers['x-goog-api-key'], 'private-gemini-cancellation-key');
    assert.equal(requestOptions.headers['idempotency-key'], undefined);
    assert.equal(requestOptions.signal.aborted, true);
    assert.equal(server.requests.length, 1);
    assert.equal(server.requests[0].method, 'POST');
    assert.equal(server.requests[0].url, '/v1/generateContent');
    assert.equal(server.requests[0].headers['x-goog-api-key'], 'private-gemini-cancellation-key');
    assert.equal(server.requests[0].headers['idempotency-key'], undefined);
  } finally {
    await server.close();
  }
});

test('Gemini GenerateContent bounded transport rejects oversized and malformed responses', async () => {
  const oversized = createGeminiGenerateContentProvider({
    apiKey: 'test-key', baseUrl: BASE_URL, model: MODEL_ID,
    fetchImpl: async () => response('', 200, {
      'content-length': String(2 * 1024 * 1024 + 1)
    })
  });
  await assert.rejects(oversized.generate({ system: 'rules', input: 'hello' }), {
    code: 'ERR_VIRGOSCORPIO_HUB_AI_OUTPUT_LIMIT'
  });
  const malformed = createGeminiGenerateContentProvider({
    apiKey: 'test-key', baseUrl: BASE_URL, model: MODEL_ID,
    fetchImpl: async () => response('{not-json')
  });
  await assert.rejects(malformed.generate({ system: 'rules', input: 'hello' }), {
    code: 'ERR_VIRGOSCORPIO_HUB_AI_RESPONSE_INVALID'
  });
});

test('Gemini GenerateContent never replaces the existing Interactions adapter', () => {
  const provider = createAIProviderFromProfile({
    id: 'gemini-interactions-primary', adapter: 'gemini',
    model: 'existing-interactions-model', credentialEnv: 'GEMINI_API_KEY'
  }, { GEMINI_API_KEY: 'interactions-only-key' });
  assert.equal(provider.name, 'gemini');
  assert.equal(provider.protocol, 'gemini-interactions');
});
