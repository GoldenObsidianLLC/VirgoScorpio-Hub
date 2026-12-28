'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createCohereProvider } = require('../packages/ai/src/providers/cohere');
const { normalizeCohereUsage, normalizeProviderError } = require('../packages/ai/src/providers/utils');
const { startFakeProviderServer, startAbortAwareProviderServer, sendJson } = require('./helpers/provider-adapter-contract');
const { createAIProviderFromProfile, listAIProviderAdapters } = require('../packages/ai/src/provider-factory');
function response(payload, status = 200, headers = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json', ...headers }
  });
}
function completePayload(overrides = {}) {
  return {
    message: { role: 'assistant', content: [{ type: 'text', text: 'Cohere response' }] },
    finish_reason: 'COMPLETE',
    meta: {
      billed_units: { input_tokens: 17, output_tokens: 12 },
      tokens: { input_tokens: 215, output_tokens: 12 }
    },
    ...overrides
  };
}

function createAbortAwareFetch() {
  let calls = 0;
  let requestOptions;
  let resolveRequestStarted;
  const requestStarted = new Promise(resolve => {
    resolveRequestStarted = resolve;
  });

  const fetchImpl = (_url, options) => {
    calls += 1;
    requestOptions = options;
    return new Promise((_resolve, reject) => {
      const onAbort = () => reject(new Error('fake Cohere fetch aborted'));
      if (options.signal.aborted) onAbort();
      else options.signal.addEventListener('abort', onAbort, { once: true });
      resolveRequestStarted();
    });
  };

  return {
    fetchImpl,
    requestStarted,
    get calls() { return calls; },
    get requestOptions() { return requestOptions; }
  };
}
test('Cohere Chat v2 pins route, model, bearer auth, output bound and non-streaming request', async () => {
  let captured;
  const provider = createCohereProvider({
    apiKey: 'test-cohere-secret',
    model: 'deployment-pinned-cohere-model',
    fetchImpl: async (url, options) => {
      captured = { url: String(url), options, body: JSON.parse(options.body) };
      return response(completePayload());
    }
  });
  const result = await provider.generateWithMetadata({
    system: 'Follow the system policy.',
    input: 'Summarize the request.',
    maxOutputTokens: 321
  });
  assert.equal(captured.url, 'https://api.cohere.com/v2/chat');
  assert.equal(captured.options.method, 'POST');
  assert.equal(captured.options.headers.authorization, 'Bearer test-cohere-secret');
  assert.equal(captured.body.model, 'deployment-pinned-cohere-model');
  assert.equal(captured.body.stream, false);
  assert.equal(captured.body.max_tokens, 321);
  assert.deepEqual(captured.body.messages, [
    { role: 'system', content: 'Follow the system policy.\n\nReturn only the requested result.' },
    { role: 'user', content: 'Summarize the request.' }
  ]);
  assert.equal(captured.options.headers['idempotency-key'], undefined);
  assert.equal(result.text, 'Cohere response');
  assert.equal(result.usage.inputTokens, 17);
  assert.equal(result.usage.outputTokens, 12);
  assert.equal(result.usage.totalTokens, null);
  assert.equal(provider.capabilities.streaming, false);
  assert.equal(provider.capabilities.jsonSchema, false);
  assert.equal(captured.body.response_format, undefined);
});
test('Cohere Chat v2 JSON Schema mode is explicit, profile-scoped, and text-only', async () => {
  const originalFetch = global.fetch;
  const schema = {
    type: 'object',
    properties: { title: { type: 'string' }, year: { type: 'integer' } },
    required: ['title', 'year'],
    additionalProperties: false
  };
  let captured;
  global.fetch = async (url, options) => {
    captured = { url: String(url), options, body: JSON.parse(options.body) };
    return response(completePayload({ message: { role: 'assistant', content: [{ type: 'text', text: '{"title":"Example","year":2026}' }] } }));
  };
  try {
    const provider = createAIProviderFromProfile({
      id: 'cohere-structured',
      adapter: 'cohere',
      model: 'command-a-plus-05-2026',
      credentialEnv: 'COHERE_DEPLOYMENT_KEY',
      capabilities: { jsonSchema: true, streaming: false }
    }, { COHERE_DEPLOYMENT_KEY: 'profile-secret' });
    assert.equal(provider.capabilities.jsonSchema, true);
    assert.equal(provider.capabilities.streaming, false);
    assert.equal(provider.capabilities.tools, false);
    assert.equal(provider.capabilities.images, false);
    assert.equal(await provider.generate({
      system: 'Return the requested JSON.',
      input: 'Create an example.',
      schemaName: 'example',
      schema
    }), '{"title":"Example","year":2026}');
    assert.equal(captured.url, 'https://api.cohere.com/v2/chat');
    assert.equal(captured.options.headers.authorization, 'Bearer profile-secret');
    assert.deepEqual(captured.body.response_format, { type: 'json_object', schema });
    assert.equal(captured.body.stream, false);
  } finally {
    global.fetch = originalFetch;
  }
});

test('Cohere usage consumes billed_units only and never infers missing billable values', () => {
  assert.equal(normalizeCohereUsage({ tokens: { input_tokens: 215, output_tokens: 12 } }), null);
  const partial = normalizeCohereUsage({
    billed_units: { input_tokens: 17 },
    tokens: { input_tokens: 215, output_tokens: 12 }
  });
  assert.equal(partial.inputTokens, 17);
  assert.equal(partial.outputTokens, null);
  assert.equal(partial.totalTokens, null);
});
test('Cohere rejects truncated, unsupported and malformed assistant responses', async () => {
  const cases = [
    [completePayload({ finish_reason: 'MAX_TOKENS' }), 'ERR_VIRGOSCORPIO_HUB_AI_OUTPUT_LIMIT'],
    [completePayload({ finish_reason: 'STOP_SEQUENCE' }), 'ERR_VIRGOSCORPIO_HUB_AI_RESPONSE_INCOMPLETE'],
    [completePayload({ message: { role: 'assistant', content: [{ type: 'tool_call' }] } }), 'ERR_VIRGOSCORPIO_HUB_AI_RESPONSE_UNSUPPORTED'],
    [completePayload({ message: { role: 'user', content: [{ type: 'text', text: 'bad' }] } }), 'ERR_VIRGOSCORPIO_HUB_AI_RESPONSE_INVALID']
  ];
  for (const [payload, code] of cases) {
    const provider = createCohereProvider({
      apiKey: 'test-key',
      model: 'pinned-model',
      fetchImpl: async () => response(payload)
    });
    await assert.rejects(provider.generate({ system: 'rules', input: 'hello' }), { code });
  }
});
test('Cohere profile remains conservative when a schema is supplied without opt-in', async () => {
  const originalFetch = global.fetch;
  let captured;
  global.fetch = async (url, options) => {
    captured = { url: String(url), body: JSON.parse(options.body) };
    return response(completePayload());
  };
  try {
    const provider = createAIProviderFromProfile({
      id: 'cohere-default',
      adapter: 'cohere',
      model: 'command-a-plus-05-2026',
      credentialEnv: 'COHERE_DEPLOYMENT_KEY',
      capabilities: { jsonSchema: false, streaming: false }
    }, { COHERE_DEPLOYMENT_KEY: 'profile-secret' });
    assert.equal(provider.capabilities.jsonSchema, false);
    await provider.generate({
      system: 'Return only the requested JSON.',
      input: 'Create an example.',
      schemaName: 'example',
      schema: { type: 'object', properties: { title: { type: 'string' } }, required: ['title'] }
    });
    assert.equal(captured.url, 'https://api.cohere.com/v2/chat');
    assert.equal(captured.body.response_format, undefined);
  } finally {
    global.fetch = originalFetch;
  }
});

test('Cohere Structured Outputs rejects unsupported schemas before provider dispatch', async () => {
  const originalFetch = global.fetch;
  let calls = 0;
  global.fetch = async () => {
    calls += 1;
    return response(completePayload());
  };
  try {
    const provider = createAIProviderFromProfile({
      id: 'cohere-structured',
      adapter: 'cohere',
      model: 'command-a-plus-05-2026',
      credentialEnv: 'COHERE_DEPLOYMENT_KEY',
      capabilities: { jsonSchema: true, streaming: false }
    }, { COHERE_DEPLOYMENT_KEY: 'profile-secret' });
    await assert.rejects(provider.generate({
      system: 'Return JSON.',
      input: 'Create a non-negative year.',
      schemaName: 'example',
      schema: {
        type: 'object',
        properties: { year: { type: 'integer', minimum: 0 } },
        required: ['year']
      }
    }), { code: 'ERR_VIRGOSCORPIO_HUB_AI_SCHEMA' });
    assert.equal(calls, 0, 'unsupported schema must fail before any provider request');
  } finally {
    global.fetch = originalFetch;
  }
});

test('Cohere default-off profile does not apply provider-specific schema preflight', async () => {
  const originalFetch = global.fetch;
  let captured;
  global.fetch = async (url, options) => {
    captured = { url: String(url), body: JSON.parse(options.body) };
    return response(completePayload());
  };
  try {
    const provider = createAIProviderFromProfile({
      id: 'cohere-default',
      adapter: 'cohere',
      model: 'command-a-plus-05-2026',
      credentialEnv: 'COHERE_DEPLOYMENT_KEY',
      capabilities: { jsonSchema: false, streaming: false }
    }, { COHERE_DEPLOYMENT_KEY: 'profile-secret' });
    await provider.generate({
      system: 'Return only the requested JSON.',
      input: 'Create an example.',
      schemaName: 'example',
      schema: { type: 'object', properties: { year: { type: 'integer', minimum: 0 } }, required: ['year'] }
    });
    assert.equal(captured.body.response_format, undefined);
  } finally {
    global.fetch = originalFetch;
  }
});

test('Cohere Chat v2 rejects redirects without forwarding credentials or replaying the request', async () => {
  const target = await startFakeProviderServer(({ res }) => sendJson(res, completePayload()));
  const redirect = await startFakeProviderServer(({ res }) => {
    res.writeHead(307, {
      location: target.baseUrl + '/redirected',
      'content-type': 'application/json'
    });
    res.end(JSON.stringify({ error: 'private redirect response body' }));
  });

  try {
    const provider = createCohereProvider({
      apiKey: 'cohere-redirect-test-secret',
      baseUrl: redirect.baseUrl,
      model: 'deployment-pinned-cohere-model',
      timeoutMs: 1_000
    });

    await assert.rejects(provider.generateWithMetadata({
      system: 'private system instructions',
      input: 'private user prompt'
    }), error => {
      assert.equal(error.code, 'ERR_VIRGOSCORPIO_HUB_AI_TRANSPORT');
      assert.equal(error.message, 'AI provider request transport failed.');
      assert.deepEqual(normalizeProviderError(error, 'cohere-chat-v2'), {
        protocol: 'cohere-chat-v2',
        category: 'transport',
        code: 'ERR_VIRGOSCORPIO_HUB_AI_TRANSPORT'
      });
      assert.doesNotMatch(
        error.message,
        /cohere-redirect-test-secret|private system instructions|private user prompt|private redirect response body|redirected/i
      );
      return true;
    });

    assert.equal(redirect.requests.length, 1, 'only the configured Cohere endpoint may receive the request');
    assert.equal(target.requests.length, 0, 'the redirect target must never receive a credential-bearing request');
    assert.equal(redirect.requests[0].method, 'POST');
    assert.equal(redirect.requests[0].url, '/v1/chat');
    assert.equal(redirect.requests[0].headers.authorization, 'Bearer cohere-redirect-test-secret');
    assert.equal(redirect.requests[0].headers['idempotency-key'], undefined);
  } finally {
    await Promise.all([redirect.close(), target.close()]);
  }
});

test('Cohere Chat v2 keeps provider timeout distinct from caller cancellation', async t => {
  await t.test('provider timeout normalizes to timeout without retrying', async () => {
    const pending = createAbortAwareFetch();
    const provider = createCohereProvider({
      apiKey: 'private-cohere-timeout-key',
      model: 'deployment-pinned-cohere-model',
      timeoutMs: 50,
      fetchImpl: pending.fetchImpl
    });
    const request = provider.generateWithMetadata({
      system: 'private Cohere system instructions',
      input: 'private Cohere user prompt'
    });

    await pending.requestStarted;
    await assert.rejects(request, error => {
      assert.equal(error.code, 'ERR_VIRGOSCORPIO_HUB_AI_TIMEOUT');
      assert.equal(error.message, 'AI provider request timed out.');
      assert.deepEqual(normalizeProviderError(error, 'cohere-chat-v2'), {
        protocol: 'cohere-chat-v2',
        category: 'timeout',
        code: 'ERR_VIRGOSCORPIO_HUB_AI_TIMEOUT'
      });
      assert.doesNotMatch(
        error.message,
        /private-cohere-timeout-key|private Cohere system instructions|private Cohere user prompt/i
      );
      return true;
    });

    assert.equal(pending.calls, 1, 'provider timeout must not retry or replay the request');
    assert.equal(pending.requestOptions.method, 'POST');
    assert.equal(pending.requestOptions.headers.authorization, 'Bearer private-cohere-timeout-key');
    assert.equal(pending.requestOptions.headers['idempotency-key'], undefined);
    assert.equal(pending.requestOptions.signal.aborted, true);
  });

  await t.test('in-flight caller cancellation normalizes to cancelled without retrying', async () => {
    const pending = createAbortAwareFetch();
    const controller = new AbortController();
    const provider = createCohereProvider({
      apiKey: 'private-cohere-cancel-key',
      model: 'deployment-pinned-cohere-model',
      timeoutMs: 1_000,
      fetchImpl: pending.fetchImpl
    });
    const request = provider.generateWithMetadata({
      system: 'private Cohere cancellation instructions',
      input: 'private caller-cancelled prompt',
      signal: controller.signal
    });

    await pending.requestStarted;
    assert.equal(pending.requestOptions.signal.aborted, false);
    controller.abort(new Error('private caller cancellation reason'));

    await assert.rejects(request, error => {
      assert.equal(error.code, 'ERR_VIRGOSCORPIO_HUB_AI_CANCELLED');
      assert.equal(
        error.message,
        'AI task was cancelled because the requesting client disconnected.'
      );
      assert.deepEqual(normalizeProviderError(error, 'cohere-chat-v2'), {
        protocol: 'cohere-chat-v2',
        category: 'cancelled',
        code: 'ERR_VIRGOSCORPIO_HUB_AI_CANCELLED'
      });
      assert.doesNotMatch(
        error.message,
        /private-cohere-cancel-key|private Cohere cancellation instructions|private caller-cancelled prompt|private caller cancellation reason/i
      );
      return true;
    });

    assert.equal(pending.calls, 1, 'caller cancellation must not retry or replay the request');
    assert.equal(pending.requestOptions.method, 'POST');
    assert.equal(pending.requestOptions.headers.authorization, 'Bearer private-cohere-cancel-key');
    assert.equal(pending.requestOptions.headers['idempotency-key'], undefined);
    assert.equal(pending.requestOptions.signal.aborted, true);
    assert.notEqual(
      pending.requestOptions.signal,
      controller.signal,
      'shared transport must use its own abort controller while forwarding caller cancellation'
    );
  });
});

test('Cohere Chat v2 deadline closes an in-flight HTTP connection', async () => {
  const server = await startAbortAwareProviderServer();
  let calls = 0;
  let providerUrl;
  let requestOptions;
  const provider = createCohereProvider({
    apiKey: 'private-cohere-timeout-loopback-key',
    model: 'deployment-pinned-cohere-model',
    timeoutMs: 500,
    fetchImpl: async (url, options) => {
      calls += 1;
      providerUrl = String(url);
      requestOptions = options;
      return fetch(server.baseUrl + '/chat', options);
    }
  });

  try {
    const pending = provider.generateWithMetadata({
      system: 'private Cohere timeout instructions',
      input: 'private Cohere timeout prompt',
      maxOutputTokens: 257
    });
    await server.requestReceived;
    await assert.rejects(pending, error => {
      assert.equal(error.code, 'ERR_VIRGOSCORPIO_HUB_AI_TIMEOUT');
      assert.equal(error.message, 'AI provider request timed out.');
      assert.deepEqual(normalizeProviderError(error, 'cohere-chat-v2'), {
        protocol: 'cohere-chat-v2',
        category: 'timeout',
        code: 'ERR_VIRGOSCORPIO_HUB_AI_TIMEOUT'
      });
      assert.doesNotMatch(
        error.message,
        /private-cohere-timeout-loopback-key|private Cohere timeout instructions|private Cohere timeout prompt/i
      );
      return true;
    });
    await server.connectionClosed;

    assert.equal(calls, 1, 'provider deadline must not replay the Cohere request');
    assert.equal(providerUrl, 'https://api.cohere.com/v2/chat');
    assert.equal(requestOptions.method, 'POST');
    assert.equal(requestOptions.redirect, 'error');
    assert.equal(requestOptions.headers.authorization, 'Bearer private-cohere-timeout-loopback-key');
    assert.equal(requestOptions.headers['idempotency-key'], undefined);
    assert.equal(requestOptions.signal.aborted, true);
    assert.equal(server.requests.length, 1);
    assert.equal(server.requests[0].method, 'POST');
    assert.equal(server.requests[0].url, '/v1/chat');
    assert.equal(server.requests[0].headers.authorization, 'Bearer private-cohere-timeout-loopback-key');
    assert.equal(server.requests[0].headers['idempotency-key'], undefined);
    assert.equal(server.requests[0].body.model, 'deployment-pinned-cohere-model');
    assert.equal(server.requests[0].body.max_tokens, 257);
  } finally {
    await server.close();
  }
});

test('Cohere Chat v2 closes the in-flight HTTP connection when the caller aborts', async () => {
  const server = await startAbortAwareProviderServer();
  const controller = new AbortController();
  let calls = 0;
  let providerUrl;
  let requestOptions;
  const provider = createCohereProvider({
    apiKey: 'private-cohere-loopback-key',
    model: 'deployment-pinned-cohere-model',
    timeoutMs: 5_000,
    fetchImpl: async (url, options) => {
      calls += 1;
      providerUrl = String(url);
      requestOptions = options;
      return fetch(server.baseUrl + '/chat', options);
    }
  });

  try {
    const pending = provider.generateWithMetadata({
      system: 'private Cohere loopback cancellation instructions',
      input: 'private Cohere loopback cancellation prompt',
      maxOutputTokens: 321,
      signal: controller.signal
    });
    await server.requestReceived;
    assert.equal(server.requests.length, 1);
    controller.abort(new Error('private Cohere loopback cancellation reason'));

    await assert.rejects(pending, error => {
      assert.equal(error.code, 'ERR_VIRGOSCORPIO_HUB_AI_CANCELLED');
      assert.equal(error.statusCode, 499);
      assert.equal(
        error.message,
        'AI task was cancelled because the requesting client disconnected.'
      );
      assert.deepEqual(normalizeProviderError(error, 'cohere-chat-v2'), {
        protocol: 'cohere-chat-v2',
        category: 'cancelled',
        code: 'ERR_VIRGOSCORPIO_HUB_AI_CANCELLED'
      });
      assert.doesNotMatch(
        error.message,
        /private-cohere-loopback-key|private Cohere loopback cancellation instructions|private Cohere loopback cancellation prompt|private Cohere loopback cancellation reason/i
      );
      return true;
    });
    await server.connectionClosed;

    assert.equal(calls, 1, 'caller cancellation must not replay the Cohere request');
    assert.equal(providerUrl, 'https://api.cohere.com/v2/chat');
    assert.equal(requestOptions.method, 'POST');
    assert.equal(requestOptions.redirect, 'error');
    assert.equal(requestOptions.headers.authorization, 'Bearer private-cohere-loopback-key');
    assert.equal(requestOptions.headers['idempotency-key'], undefined);
    assert.equal(requestOptions.signal.aborted, true);
    assert.notEqual(
      requestOptions.signal,
      controller.signal,
      'shared transport must forward caller cancellation through its own abort signal'
    );

    assert.equal(server.requests.length, 1);
    assert.equal(server.requests[0].method, 'POST');
    assert.equal(server.requests[0].url, '/v1/chat');
    assert.equal(server.requests[0].headers.authorization, 'Bearer private-cohere-loopback-key');
    assert.equal(server.requests[0].headers['idempotency-key'], undefined);
    assert.equal(server.requests[0].body.model, 'deployment-pinned-cohere-model');
    assert.equal(server.requests[0].body.stream, false);
    assert.equal(server.requests[0].body.max_tokens, 321);
    assert.deepEqual(server.requests[0].body.messages, [
      {
        role: 'system',
        content: 'private Cohere loopback cancellation instructions\n\nReturn only the requested result.'
      },
      { role: 'user', content: 'private Cohere loopback cancellation prompt' }
    ]);
  } finally {
    await server.close();
  }
});

test('Cohere Chat v2 rejects oversized provider responses before parsing or retrying', async () => {
  let calls = 0;
  let requestOptions;
  const oversizedResponse = response('', 200, {
    'content-length': String(2 * 1024 * 1024 + 1)
  });
  const provider = createCohereProvider({
    apiKey: 'private-cohere-size-limit-key',
    model: 'deployment-pinned-cohere-model',
    timeoutMs: 1_000,
    fetchImpl: async (_url, options) => {
      calls += 1;
      requestOptions = options;
      return oversizedResponse;
    }
  });

  await assert.rejects(provider.generateWithMetadata({
    system: 'private Cohere size-limit instructions',
    input: 'private Cohere size-limit prompt'
  }), error => {
    assert.equal(error.code, 'ERR_VIRGOSCORPIO_HUB_AI_OUTPUT_LIMIT');
    assert.equal(error.message, 'AI provider response exceeded its size limit.');
    assert.deepEqual(normalizeProviderError(error, 'cohere-chat-v2'), {
      protocol: 'cohere-chat-v2',
      category: 'validation',
      code: 'ERR_VIRGOSCORPIO_HUB_AI_OUTPUT_LIMIT'
    });
    assert.doesNotMatch(
      error.message,
      /private-cohere-size-limit-key|private Cohere size-limit instructions|private Cohere size-limit prompt/i
    );
    return true;
  });

  assert.equal(calls, 1, 'an oversized provider response must not retry or replay the request');
  assert.equal(requestOptions.method, 'POST');
  assert.equal(requestOptions.headers.authorization, 'Bearer private-cohere-size-limit-key');
  assert.equal(requestOptions.headers['idempotency-key'], undefined);
  assert.equal(oversizedResponse.bodyUsed, true, 'the oversized response body must be cancelled before parsing');
});

test('Cohere Chat v2 normalizes HTTP throttling and server failures without retry or sensitive details', async () => {
  for (const status of [429, 503]) {
    const privateBody = `cohere-private-response-${status}`;
    const server = await startFakeProviderServer(({ res }) => sendJson(
      res,
      { message: privateBody, secret: 'provider-error-secret' },
      status,
      status === 429 ? { 'retry-after': '30' } : {}
    ));
    try {
      const provider = createCohereProvider({
        apiKey: 'cohere-test-secret',
        baseUrl: server.baseUrl,
        model: 'deployment-pinned-cohere-model',
        timeoutMs: 1_000
      });
      await assert.rejects(provider.generateWithMetadata({
        system: 'private system instructions',
        input: 'private user prompt'
      }), error => {
        assert.equal(error.code, 'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_HTTP');
        assert.equal(error.status, status);
        assert.doesNotMatch(error.message, /cohere-private-response|provider-error-secret|cohere-test-secret|private user prompt|127.0.0.1/i);
        assert.deepEqual(normalizeProviderError(error, 'cohere-chat-v2'), {
          protocol: 'cohere-chat-v2',
          category: status === 429 ? 'rate_limited' : 'http',
          code: 'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_HTTP',
          httpStatus: status
        });
        return true;
      });
      assert.equal(server.requests.length, 1, 'the failed request must not be retried or replayed');
      assert.equal(server.requests[0].method, 'POST');
      assert.equal(server.requests[0].url, '/v1/chat');
      assert.equal(server.requests[0].headers['idempotency-key'], undefined);
      assert.equal(server.requests[0].headers.authorization, 'Bearer cohere-test-secret');
      assert.equal(server.requests[0].body.model, 'deployment-pinned-cohere-model');
    } finally {
      await server.close();
    }
  }
});

test('Cohere registers as a credential-pinned profile with usage opt-in and no streaming', () => {
  const profile = {
    id: 'cohere-primary',
    adapter: 'cohere',
    model: 'deployment-pinned-cohere-model',
    baseUrl: 'https://api.cohere.com/v2',
    credentialEnv: 'COHERE_DEPLOYMENT_KEY',
    capabilities: { usage: true, jsonSchema: false, streaming: false }
  };
  const provider = createAIProviderFromProfile(profile, { COHERE_DEPLOYMENT_KEY: 'profile-secret' });
  assert.equal(provider.name, 'cohere');
  assert.equal(provider.model, profile.model);
  assert.equal(provider.profileId, profile.id);
  assert.equal(provider.protocol, 'cohere-chat-v2');
  assert.equal(provider.capabilities.usage, true);
  assert.equal(provider.capabilities.streaming, false);
  assert.equal(listAIProviderAdapters().some(adapter => adapter.id === 'cohere'), true);
  assert.throws(() => createAIProviderFromProfile({
    ...profile,
    capabilities: { streaming: true }
  }, { COHERE_DEPLOYMENT_KEY: 'profile-secret' }), {
    code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG'
  });
});