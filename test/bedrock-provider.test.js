'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createBedrockConverseProvider } = require('../packages/ai/src/providers/bedrock-converse');
const { normalizeBedrockUsage, normalizeProviderError } = require('../packages/ai/src/providers/utils');
const { createAIProviderFromEnv, createAIProviderFromProfile, listAIProviderAdapters } = require('../packages/ai/src/provider-factory');
const { parseAIProviderDeploymentConfig } = require('../packages/ai/src/provider-profiles');
const { startFakeProviderServer, startAbortAwareProviderServer } = require('./helpers/provider-adapter-contract');

const BASE_URL = 'https://bedrock-runtime.us-east-1.amazonaws.com';
const MODEL_ID = 'us.anthropic.claude-sonnet-4-6';

function response(payload, status = 200, headers = {}) {
  return new Response(typeof payload === 'string' ? payload : JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json', ...headers }
  });
}

function successfulPayload(overrides = {}) {
  return {
    output: { message: { role: 'assistant', content: [{ text: 'Bedrock response' }] } },
    stopReason: 'end_turn',
    usage: { inputTokens: 19, outputTokens: 11, totalTokens: 30 },
    ...overrides
  };
}

function profile(model = MODEL_ID, overrides = {}) {
  return {
    id: 'bedrock-primary',
    adapter: 'bedrock-converse',
    model,
    baseUrl: BASE_URL,
    credentialEnv: 'AWS_BEARER_TOKEN_BEDROCK',
    capabilities: { usage: true, streaming: false },
    ...overrides
  };
}

function environment(extra = {}) {
  return {
    AWS_BEARER_TOKEN_BEDROCK: 'test-bedrock-api-key',
    AI_API_KEY: 'unrelated-legacy-secret',
    OPENAI_API_KEY: 'unrelated-openai-secret',
    AI_PROVIDER_ENDPOINT_ALLOWLIST: BASE_URL,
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

test('Bedrock Converse is registered and requires an explicit deployment profile', () => {
  const adapter = listAIProviderAdapters().find(item => item.id === 'bedrock-converse');
  assert.ok(adapter);
  assert.equal(adapter.protocol, 'amazon-bedrock-converse');
  assert.equal(adapter.capabilities.streaming, false);
  assert.equal(adapter.capabilities.jsonSchema, false);
  assert.equal(adapter.capabilities.tools, false);
  assert.equal(adapter.capabilities.images, false);
  const selected = parseProfile(profile()).getCandidates('page_draft')[0];
  assert.equal(selected.adapter, 'bedrock-converse');
  assert.equal(selected.model, MODEL_ID);
  assert.equal(selected.credentialEnv, 'AWS_BEARER_TOKEN_BEDROCK');
  assert.deepEqual(selected.capabilities, { usage: true, streaming: false });
  assert.equal(JSON.stringify(selected).includes('test-bedrock-api-key'), false);
});

test('Bedrock direct environment configuration maps only its declared credentials and endpoint', async () => {
  let captured;
  let calls = 0;
  await withFetch(async (url, options) => {
    calls += 1;
    captured = {
      url: String(url),
      options,
      body: JSON.parse(options.body)
    };
    return response(successfulPayload());
  }, async () => {
    const provider = createAIProviderFromEnv({
      AI_PROVIDER: 'bedrock-converse',
      BEDROCK_API_KEY: 'direct-bedrock-api-key',
      BEDROCK_BASE_URL: BASE_URL,
      BEDROCK_MODEL: MODEL_ID,
      AI_PROVIDER_ENDPOINT_ALLOWLIST: BASE_URL,
      AI_PROVIDER_USAGE_ENABLED: 'true',
      AI_API_KEY: 'unrelated-generic-secret',
      OPENAI_API_KEY: 'unrelated-openai-secret',
      AI_BASE_URL: 'https://unrelated-gateway.example.invalid/v1',
      AI_MODEL: 'unrelated-generic-model'
    });

    assert.equal(provider.name, 'bedrock-converse');
    assert.equal(provider.model, MODEL_ID);
    assert.equal(provider.protocol, 'amazon-bedrock-converse');
    assert.equal(provider.endpointBaseUrl, new URL(BASE_URL).toString());
    assert.equal(provider.capabilities.usage, true);
    assert.equal(Object.hasOwn(provider, 'apiKey'), false);
    assert.equal(JSON.stringify(provider).includes('direct-bedrock-api-key'), false);

    const result = await provider.generateWithMetadata({
      system: 'Use the direct configuration.',
      input: 'Verify direct environment setup.'
    });

    assert.equal(calls, 1);
    assert.equal(captured.url, BASE_URL + '/model/' + MODEL_ID + '/converse');
    assert.equal(captured.options.method, 'POST');
    assert.equal(captured.options.redirect, 'error');
    assert.equal(captured.options.headers.authorization, 'Bearer direct-bedrock-api-key');
    assert.equal(captured.options.headers['api-key'], undefined);
    assert.equal(captured.options.headers['x-api-key'], undefined);
    assert.equal(captured.options.headers['idempotency-key'], undefined);
    assert.deepEqual(captured.body.messages, [{
      role: 'user',
      content: [{ text: 'Verify direct environment setup.' }]
    }]);
    assert.deepEqual(captured.body.system, [{
      text: 'Use the direct configuration.\n\nReturn only the requested result.'
    }]);
    assert.deepEqual(result.usage, {
      inputTokens: 19,
      outputTokens: 11,
      totalTokens: 30
    });
    assert.equal(result.text, 'Bedrock response');
  });
});

test('Bedrock direct environment configuration fails closed before dispatch', () => {
  let calls = 0;
  const base = {
    AI_PROVIDER: 'bedrock-converse',
    BEDROCK_API_KEY: 'direct-bedrock-api-key',
    BEDROCK_BASE_URL: BASE_URL,
    BEDROCK_MODEL: MODEL_ID,
    AI_PROVIDER_ENDPOINT_ALLOWLIST: BASE_URL
  };

  assert.throws(() => createAIProviderFromEnv({
    ...base,
    AI_PROVIDER_ENDPOINT_ALLOWLIST: 'https://other.example.invalid'
  }), { code: 'ERR_VIRGOSCORPIO_HUB_AI_ENDPOINT_NOT_ALLOWED' });

  assert.throws(() => createAIProviderFromEnv({
    ...base,
    BEDROCK_API_KEY: undefined
  }), { code: 'ERR_VIRGOSCORPIO_HUB_AI_NOT_CONFIGURED' });

  assert.throws(() => createAIProviderFromEnv({
    ...base,
    BEDROCK_BASE_URL: 'http://bedrock-runtime.us-east-1.amazonaws.com'
  }), { code: 'ERR_VIRGOSCORPIO_HUB_AI_CONFIG' });

  assert.throws(() => createAIProviderFromEnv({
    ...base,
    BEDROCK_MODEL: undefined
  }), { code: 'ERR_VIRGOSCORPIO_HUB_AI_NOT_CONFIGURED' });

  assert.throws(() => createAIProviderFromEnv({
    ...base,
    BEDROCK_BASE_URL: undefined
  }), { code: 'ERR_VIRGOSCORPIO_HUB_AI_CONFIG' });

  assert.throws(() => createAIProviderFromEnv({
    ...base,
    BEDROCK_BASE_URL: 'https://gateway.example.invalid/v1',
    AI_PROVIDER_ENDPOINT_ALLOWLIST: 'https://gateway.example.invalid'
  }), { code: 'ERR_VIRGOSCORPIO_HUB_AI_CONFIG' });

  assert.equal(calls, 0);
});

test('Bedrock Converse maps request fields to one Bearer-authenticated request', async () => {
  let captured;
  await withFetch(async (url, options) => {
    captured = { url: String(url), options, body: JSON.parse(options.body) };
    return response(successfulPayload());
  }, async () => {
    const provider = createAIProviderFromProfile(profile(), environment());
    const result = await provider.generateWithMetadata({
      system: 'Follow the system policy.',
      input: 'Summarize the request.',
      maxOutputTokens: 321
    });
    assert.equal(captured.url, BASE_URL + '/model/' + MODEL_ID + '/converse');
    assert.equal(captured.options.method, 'POST');
    assert.equal(captured.options.redirect, 'error');
    assert.equal(captured.options.headers.authorization, 'Bearer test-bedrock-api-key');
    assert.equal(captured.options.headers['api-key'], undefined);
    assert.equal(captured.options.headers['x-api-key'], undefined);
    assert.equal(captured.options.headers['idempotency-key'], undefined);
    assert.deepEqual(captured.body, {
      messages: [{ role: 'user', content: [{ text: 'Summarize the request.' }] }],
      system: [{ text: 'Follow the system policy.\n\nReturn only the requested result.' }],
      inferenceConfig: { maxTokens: 321 }
    });
    assert.equal(result.text, 'Bedrock response');
    assert.deepEqual(result.usage, { inputTokens: 19, outputTokens: 11, totalTokens: 30 });
    assert.equal(provider.capabilities.usage, true);
    assert.equal(provider.capabilities.streaming, false);
  });
});

test('Bedrock ARN identifiers are encoded as one route segment and schemas remain local instructions', async () => {
  const modelArn = 'arn:aws:bedrock:us-east-1:123456789012:inference-profile/my-profile';
  let captured;
  await withFetch(async (url, options) => {
    captured = { url: String(url), body: JSON.parse(options.body) };
    return response(successfulPayload());
  }, async () => {
    const provider = createAIProviderFromProfile(profile(modelArn), environment());
    await provider.generate({
      system: 'Return a structured answer.',
      input: 'Create a summary.',
      schemaName: 'summary_result',
      schema: {
        type: 'object',
        properties: { summary: { type: 'string' } },
        required: ['summary'],
        additionalProperties: false
      }
    });
    assert.equal(captured.url, BASE_URL + '/model/' + encodeURIComponent(modelArn) + '/converse');
    assert.match(captured.body.system[0].text, /summary_result/);
    assert.match(captured.body.system[0].text, /additionalProperties/);
    assert.equal(captured.body.outputConfig, undefined);
    assert.equal(captured.body.toolConfig, undefined);
    assert.equal(captured.body.messages[0].content[0].text, 'Create a summary.');
  });
});

test('Bedrock usage never infers provider values that were not returned', () => {
  assert.equal(normalizeBedrockUsage(undefined), null);
  assert.equal(normalizeBedrockUsage({}), null);
  assert.deepEqual(normalizeBedrockUsage({ inputTokens: 19, outputTokens: 11 }), {
    inputTokens: 19, outputTokens: 11, totalTokens: null
  });
  assert.deepEqual(normalizeBedrockUsage({
    inputTokens: -1, outputTokens: 11, totalTokens: 30
  }), {
    inputTokens: null, outputTokens: 11, totalTokens: 30
  });
});

test('Bedrock rejects incomplete, truncated, tool, guardrail and non-text responses', async () => {
  const cases = [
    [successfulPayload({ stopReason: 'max_tokens' }), 'ERR_VIRGOSCORPIO_HUB_AI_OUTPUT_LIMIT'],
    [successfulPayload({ stopReason: 'tool_use' }), 'ERR_VIRGOSCORPIO_HUB_AI_RESPONSE_INCOMPLETE'],
    [successfulPayload({ stopReason: 'guardrail_intervened' }), 'ERR_VIRGOSCORPIO_HUB_AI_RESPONSE_INCOMPLETE'],
    [successfulPayload({ stopReason: undefined }), 'ERR_VIRGOSCORPIO_HUB_AI_RESPONSE_INCOMPLETE'],
    [successfulPayload({ output: { message: { role: 'user', content: [{ text: 'bad' }] } } }), 'ERR_VIRGOSCORPIO_HUB_AI_RESPONSE_INVALID'],
    [successfulPayload({ output: { message: { role: 'assistant', content: [{ toolUse: { name: 'tool' } }] } } }), 'ERR_VIRGOSCORPIO_HUB_AI_RESPONSE_UNSUPPORTED'],
    [successfulPayload({ output: { message: { role: 'assistant', content: [] } } }), 'ERR_VIRGOSCORPIO_HUB_AI_RESPONSE_INVALID']
  ];
  for (const [payload, code] of cases) {
    const provider = createBedrockConverseProvider({
      apiKey: 'test-key', baseUrl: BASE_URL, model: MODEL_ID,
      fetchImpl: async () => response(payload)
    });
    await assert.rejects(provider.generate({ system: 'rules', input: 'hello' }), { code });
  }
});

test('Bedrock Converse rejects loopback redirects without forwarding credentials or replaying requests', async () => {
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
  const provider = createBedrockConverseProvider({
    apiKey: 'private-bedrock-redirect-key',
    baseUrl: BASE_URL,
    model: MODEL_ID,
    fetchImpl: async (url, options) => {
      calls += 1;
      providerUrl = String(url);
      requestOptions = options;
      return fetch(redirect.baseUrl + '/converse', options);
    }
  });

  try {
    await assert.rejects(provider.generate({
      system: 'private bedrock system instructions',
      input: 'private bedrock user prompt'
    }), error => {
      assert.equal(error.code, 'ERR_VIRGOSCORPIO_HUB_AI_TRANSPORT');
      assert.equal(error.message, 'AI provider request transport failed.');
      assert.doesNotMatch(
        error.message,
        /private-bedrock-redirect-key|private bedrock system instructions|private bedrock user prompt|private redirect response body|redirected|127\.0\.0\.1/i
      );
      return true;
    });

    assert.equal(calls, 1);
    assert.equal(providerUrl, BASE_URL + '/model/' + MODEL_ID + '/converse');
    assert.equal(requestOptions.method, 'POST');
    assert.equal(requestOptions.redirect, 'error');
    assert.equal(requestOptions.headers.authorization, 'Bearer private-bedrock-redirect-key');
    assert.equal(requestOptions.headers['idempotency-key'], undefined);
    assert.equal(redirect.requests.length, 1);
    assert.equal(redirect.requests[0].method, 'POST');
    assert.equal(redirect.requests[0].url, '/v1/converse');
    assert.equal(redirect.requests[0].headers.authorization, 'Bearer private-bedrock-redirect-key');
    assert.equal(redirect.requests[0].headers['idempotency-key'], undefined);
    assert.equal(target.requests.length, 0, 'Fetch must reject the 307 without following it');
  } finally {
    await Promise.all([redirect.close(), target.close()]);
  }
});

test('Bedrock provider HTTP failures remain single-dispatch and redact provider bodies', async () => {
  for (const status of [429, 503]) {
    let calls = 0;
    let requestOptions;
    const provider = createBedrockConverseProvider({
      apiKey: 'private-bedrock-key', baseUrl: BASE_URL, model: MODEL_ID,
      fetchImpl: async (_url, options) => {
        calls += 1;
        requestOptions = options;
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
      assert.equal(error.message.includes('private-bedrock-key'), false);
      return true;
    });
    assert.equal(calls, 1);
    assert.equal(requestOptions.headers['idempotency-key'], undefined);
    assert.equal(requestOptions.redirect, 'error');
  }
});

test('Bedrock Converse deadline closes an in-flight HTTP connection', async () => {
  const server = await startAbortAwareProviderServer();
  let calls = 0;
  let providerUrl;
  let requestOptions;
  const provider = createBedrockConverseProvider({
    apiKey: 'private-bedrock-timeout-loopback-key',
    baseUrl: BASE_URL,
    model: MODEL_ID,
    timeoutMs: 500,
    fetchImpl: async (url, options) => {
      calls += 1;
      providerUrl = String(url);
      requestOptions = options;
      return fetch(server.baseUrl + '/converse', options);
    }
  });

  try {
    const pending = provider.generate({
      system: 'private Bedrock timeout instructions',
      input: 'private Bedrock timeout prompt',
      maxOutputTokens: 257
    });
    await server.requestReceived;
    await assert.rejects(pending, error => {
      assert.equal(error.code, 'ERR_VIRGOSCORPIO_HUB_AI_TIMEOUT');
      assert.equal(error.message, 'AI provider request timed out.');
      assert.deepEqual(normalizeProviderError(error, 'amazon-bedrock-converse'), {
        protocol: 'amazon-bedrock-converse',
        category: 'timeout',
        code: 'ERR_VIRGOSCORPIO_HUB_AI_TIMEOUT'
      });
      assert.doesNotMatch(
        error.message,
        /private-bedrock-timeout-loopback-key|private Bedrock timeout instructions|private Bedrock timeout prompt/i
      );
      return true;
    });
    await server.connectionClosed;

    assert.equal(calls, 1, 'provider deadline must not replay the Bedrock request');
    assert.equal(providerUrl, BASE_URL + '/model/' + MODEL_ID + '/converse');
    assert.equal(requestOptions.method, 'POST');
    assert.equal(requestOptions.redirect, 'error');
    assert.equal(requestOptions.headers.authorization, 'Bearer private-bedrock-timeout-loopback-key');
    assert.equal(requestOptions.headers['idempotency-key'], undefined);
    assert.equal(requestOptions.signal.aborted, true);
    assert.equal(server.requests.length, 1);
    assert.equal(server.requests[0].method, 'POST');
    assert.equal(server.requests[0].url, '/v1/converse');
    assert.equal(server.requests[0].headers.authorization, 'Bearer private-bedrock-timeout-loopback-key');
    assert.equal(server.requests[0].headers['idempotency-key'], undefined);
  } finally {
    await server.close();
  }
});

test('Bedrock Converse propagates in-flight caller cancellation without retrying', async () => {
  const server = await startAbortAwareProviderServer();
  const controller = new AbortController();
  let calls = 0;
  let providerUrl;
  let requestOptions;
  const provider = createBedrockConverseProvider({
    apiKey: 'private-bedrock-cancellation-key',
    baseUrl: BASE_URL,
    model: MODEL_ID,
    timeoutMs: 5_000,
    fetchImpl: async (url, options) => {
      calls += 1;
      providerUrl = String(url);
      requestOptions = options;
      return fetch(server.baseUrl + '/converse', options);
    }
  });

  try {
    const pending = provider.generate({
      system: 'private Bedrock cancellation instructions',
      input: 'private Bedrock cancellation prompt',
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
      assert.deepEqual(normalizeProviderError(error, 'amazon-bedrock-converse'), {
        protocol: 'amazon-bedrock-converse',
        category: 'cancelled',
        code: 'ERR_VIRGOSCORPIO_HUB_AI_CANCELLED'
      });
      assert.doesNotMatch(
        error.message,
        /private-bedrock-cancellation-key|private Bedrock cancellation instructions|private Bedrock cancellation prompt|private caller cancellation reason/i
      );
      return true;
    });
    await server.connectionClosed;

    assert.equal(calls, 1, 'caller cancellation must not replay the provider request');
    assert.equal(providerUrl, BASE_URL + '/model/' + MODEL_ID + '/converse');
    assert.equal(requestOptions.method, 'POST');
    assert.equal(requestOptions.redirect, 'error');
    assert.equal(requestOptions.headers.authorization, 'Bearer private-bedrock-cancellation-key');
    assert.equal(requestOptions.headers['idempotency-key'], undefined);
    assert.equal(requestOptions.signal.aborted, true);
    assert.equal(server.requests.length, 1);
    assert.equal(server.requests[0].method, 'POST');
    assert.equal(server.requests[0].url, '/v1/converse');
    assert.equal(server.requests[0].headers.authorization, 'Bearer private-bedrock-cancellation-key');
    assert.equal(server.requests[0].headers['idempotency-key'], undefined);
  } finally {
    await server.close();
  }
});

test('Bedrock rejects missing credentials, unapproved endpoints and unsupported capabilities', () => {
  assert.throws(() => createAIProviderFromProfile({ ...profile(), credentialEnv: undefined }, environment()),
    { code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG' });
  assert.throws(() => createAIProviderFromProfile(profile(), {
    AI_PROVIDER_ENDPOINT_ALLOWLIST: BASE_URL
  }), { code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG' });
  assert.throws(() => createAIProviderFromProfile(profile(), {
    ...environment(), AI_PROVIDER_ENDPOINT_ALLOWLIST: 'https://other.example.invalid'
  }), { code: 'ERR_VIRGOSCORPIO_HUB_AI_ENDPOINT_NOT_ALLOWED' });
  assert.throws(() => createAIProviderFromProfile(profile(), environment({
    AWS_BEARER_TOKEN_BEDROCK: undefined
  })), { code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG' });
  assert.throws(() => createAIProviderFromProfile(profile(MODEL_ID, {
    baseUrl: 'https://gateway.example.invalid/v1'
  }), environment({
    AI_PROVIDER_ENDPOINT_ALLOWLIST: 'https://gateway.example.invalid'
  })), { code: 'ERR_VIRGOSCORPIO_HUB_AI_CONFIG' });
  assert.throws(() => parseProfile(profile(MODEL_ID, { capabilities: { streaming: true } })),
    { code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG' });
  assert.throws(() => parseProfile(profile(MODEL_ID, { capabilities: { jsonSchema: true } })),
    { code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG' });
  assert.throws(() => parseProfile(profile(MODEL_ID, { authMode: 'api-key' })),
    { code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG' });
  assert.throws(() => parseProfile(profile(MODEL_ID, {
    baseUrl: 'https://bedrock-runtime.us-east-1.amazonaws.com/custom'
  })), { code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG' });
  assert.throws(() => parseProfile(profile(MODEL_ID, {
    baseUrl: 'http://bedrock-runtime.us-east-1.amazonaws.com'
  })), { code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG' });
});

test('Bedrock timeout and caller cancellation use the shared bounded transport', async () => {
  const timed = createBedrockConverseProvider({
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
  const cancelled = createBedrockConverseProvider({
    apiKey: 'test-key', baseUrl: BASE_URL, model: MODEL_ID,
    fetchImpl: async () => { calls += 1; return response(successfulPayload()); }
  });
  await assert.rejects(cancelled.generate({
    system: 'rules', input: 'hello', signal: controller.signal
  }), { code: 'ERR_VIRGOSCORPIO_HUB_AI_CANCELLED' });
  assert.equal(calls, 0);
});

test('Bedrock bounded transport rejects oversized and malformed provider responses', async () => {
  const oversized = createBedrockConverseProvider({
    apiKey: 'test-key', baseUrl: BASE_URL, model: MODEL_ID,
    fetchImpl: async () => response('', 200, {
      'content-length': String(2 * 1024 * 1024 + 1)
    })
  });
  await assert.rejects(oversized.generate({ system: 'rules', input: 'hello' }), {
    code: 'ERR_VIRGOSCORPIO_HUB_AI_OUTPUT_LIMIT'
  });

  const malformed = createBedrockConverseProvider({
    apiKey: 'test-key', baseUrl: BASE_URL, model: MODEL_ID,
    fetchImpl: async () => response('{not-json')
  });
  await assert.rejects(malformed.generate({ system: 'rules', input: 'hello' }), {
    code: 'ERR_VIRGOSCORPIO_HUB_AI_RESPONSE_INVALID'
  });
});
