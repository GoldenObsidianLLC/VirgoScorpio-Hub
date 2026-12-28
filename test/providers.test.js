'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createOpenAIResponsesProvider } = require('../packages/ai/src/providers/openai-responses');
const { createOpenAICompatibleProvider } = require('../packages/ai/src/providers/openai-compatible');
const { createAnthropicProvider } = require('../packages/ai/src/providers/anthropic');
const { createGeminiProvider } = require('../packages/ai/src/providers/gemini');
const { postJson } = require('../packages/ai/src/providers/utils');
const { startStalledResponseBodyServer } = require('./helpers/provider-adapter-contract');

const schema = { type: 'object', additionalProperties: false, required: ['text'], properties: { text: { type: 'string' } } };

function jsonResponse(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' }
  });
}

test('OpenAI Responses adapter uses bearer auth and structured output format', async () => {
  let captured;
  const provider = createOpenAIResponsesProvider({
    apiKey: 'secret-key', baseUrl: 'https://example.invalid/v1', model: 'test-model', strictJsonSchema: true,
    fetchImpl: async (url, options) => {
      captured = { url, options, body: JSON.parse(options.body) };
      return jsonResponse({ output_text: '{"text":"ok"}' });
    }
  });
  const output = await provider.generate({ system: 'trusted task rules', input: 'hello', schemaName: 'test_schema', schema, maxOutputTokens: 123 });
  assert.equal(output, '{"text":"ok"}');
  assert.equal(captured.url, 'https://example.invalid/v1/responses');
  assert.equal(captured.options.headers.authorization, 'Bearer secret-key');
  assert.equal(captured.options.redirect, 'error');
  assert.equal(captured.body.text.format.type, 'json_schema');
  assert.equal(captured.body.text.format.strict, true);
  assert.equal(captured.body.max_output_tokens, 123);
  assert.equal(captured.body.store, false);
});

test('OpenAI-compatible adapter uses configured base URL and JSON output mode', async () => {
  const originalFetch = global.fetch;
  let captured;
  global.fetch = async (url, options) => {
    captured = { url, options, body: JSON.parse(options.body) };
    return new Response(JSON.stringify({ choices: [{ message: { content: '{"text":"local"}' } }] }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  try {
    const provider = createOpenAICompatibleProvider({ baseUrl: 'http://127.0.0.1:11434/v1/', model: 'local-model', timeoutMs: 1000 });
    const output = await provider.generate({ system: 'Return JSON', input: 'hi', schemaName: 'text', schema });
    assert.equal(output, '{"text":"local"}');
    assert.equal(captured.url, 'http://127.0.0.1:11434/v1/chat/completions');
    assert.deepEqual(captured.body.response_format, { type: 'json_object' });
  } finally { global.fetch = originalFetch; }
});


test('Mistral OpenAI-compatible Chat Completions emits the documented strict JSON Schema request shape', async () => {
  let captured;
  const provider = createOpenAICompatibleProvider({
    baseUrl: 'https://api.mistral.ai/openai/v1/',
    model: 'ministral-8b-2512',
    apiKey: 'mistral-test-key',
    useStrictJsonSchema: true,
    fetchImpl: async (url, options) => {
      captured = { url: String(url), options, body: JSON.parse(options.body) };
      return jsonResponse({
        choices: [{
          message: { role: 'assistant', content: '{"text":"mistral"}' },
          finish_reason: 'stop'
        }]
      });
    }
  });

  const output = await provider.generate({
    system: 'Return the requested JSON.',
    input: 'Create a short example.',
    schemaName: 'mistral_result',
    schema
  });

  assert.equal(output, '{"text":"mistral"}');
  assert.equal(captured.url, 'https://api.mistral.ai/openai/v1/chat/completions');
  assert.equal(captured.options.method, 'POST');
  assert.equal(captured.options.redirect, 'error');
  assert.equal(captured.options.headers.authorization, 'Bearer mistral-test-key');
  assert.equal(captured.options.headers['idempotency-key'], undefined);
  assert.equal(captured.body.model, 'ministral-8b-2512');
  assert.deepEqual(captured.body.response_format, {
    type: 'json_schema',
    json_schema: { name: 'mistral_result', strict: true, schema }
  });
});
test('OpenAI-compatible adapter supports the explicit API-key header mode', async () => {
  let captured;
  const provider = createOpenAICompatibleProvider({
    baseUrl: 'https://azure.example.invalid/openai/v1',
    model: 'deployment-name',
    apiKey: 'azure-secret',
    authMode: 'api-key',
    fetchImpl: async (url, options) => {
      captured = { url, headers: options.headers };
      return new Response(JSON.stringify({ choices: [{ message: { content: '{"text":"azure"}' } }] }), {
        status: 200, headers: { 'content-type': 'application/json' }
      });
    }
  });
  assert.equal(await provider.generate({ system: 'rules', input: 'hello' }), '{"text":"azure"}');
  assert.equal(captured.url, 'https://azure.example.invalid/openai/v1/chat/completions');
  assert.equal(captured.headers['api-key'], 'azure-secret');
  assert.equal(captured.headers.authorization, undefined);
});

test('OpenAI-compatible provider rejects plaintext HTTP with API key to remote hosts', () => {
  // Pentest reproduction: remote HTTP URL with API key should be rejected
  assert.throws(
    () => createOpenAICompatibleProvider({ baseUrl: 'http://evil.example.com/v1', apiKey: 'secret-key', model: 'test' }),
    { code: 'ERR_VIRGOSCORPIO_HUB_AI_CONFIG', message: /must use HTTPS when provider credentials are configured/ }
  );
  assert.throws(
    () => createOpenAICompatibleProvider({ baseUrl: 'http://evil.example.com/v1', apiKey: 'secret-key', model: 'test', authMode: 'api-key' }),
    { code: 'ERR_VIRGOSCORPIO_HUB_AI_CONFIG', message: /must use HTTPS when provider credentials are configured/ }
  );
  assert.throws(() => createOpenAICompatibleProvider({ baseUrl: 'https://api.example.invalid/v1', model: 'test', authMode: 'custom' }), { code: 'ERR_VIRGOSCORPIO_HUB_AI_CONFIG' });
  
  // Various remote HTTP hosts should all be rejected when API key is present
  assert.throws(
    () => createOpenAICompatibleProvider({ baseUrl: 'http://192.168.1.100:8080/v1', apiKey: 'secret', model: 'test' }),
    { code: 'ERR_VIRGOSCORPIO_HUB_AI_CONFIG', message: /must use HTTPS when provider credentials are configured/ }
  );
  
  assert.throws(
    () => createOpenAICompatibleProvider({ baseUrl: 'http://10.0.0.1/v1', apiKey: 'secret', model: 'test' }),
    { code: 'ERR_VIRGOSCORPIO_HUB_AI_CONFIG', message: /must use HTTPS when provider credentials are configured/ }
  );
  
  assert.throws(
    () => createOpenAICompatibleProvider({ baseUrl: 'http://attacker.local/v1', apiKey: 'secret', model: 'test' }),
    { code: 'ERR_VIRGOSCORPIO_HUB_AI_CONFIG', message: /must use HTTPS when provider credentials are configured/ }
  );
});

test('OpenAI-compatible provider permits plaintext HTTP to loopback hosts with API key', () => {
  // localhost variants should be allowed with API key
  assert.doesNotThrow(() => createOpenAICompatibleProvider({ 
    baseUrl: 'http://localhost:11434/v1', 
    apiKey: 'local-key', 
    model: 'test' 
  }));
  
  assert.doesNotThrow(() => createOpenAICompatibleProvider({ 
    baseUrl: 'http://LOCALHOST:11434/v1', 
    apiKey: 'local-key', 
    model: 'test' 
  }));
  
  // 127.x.x.x addresses should be allowed with API key
  assert.doesNotThrow(() => createOpenAICompatibleProvider({ 
    baseUrl: 'http://127.0.0.1:11434/v1', 
    apiKey: 'local-key', 
    model: 'test' 
  }));
  
  assert.doesNotThrow(() => createOpenAICompatibleProvider({ 
    baseUrl: 'http://127.1.2.3:8080/v1', 
    apiKey: 'local-key', 
    model: 'test' 
  }));
  
  // IPv6 loopback should be allowed with API key
  assert.doesNotThrow(() => createOpenAICompatibleProvider({ 
    baseUrl: 'http://[::1]:11434/v1', 
    apiKey: 'local-key', 
    model: 'test' 
  }));
});

test('OpenAI-compatible provider permits plaintext HTTP to remote hosts without API key', () => {
  // Remote HTTP without API key is allowed (no credential exposure risk)
  assert.doesNotThrow(() => createOpenAICompatibleProvider({ 
    baseUrl: 'http://public-gateway.example.com/v1', 
    apiKey: '', 
    model: 'test' 
  }));
  
  assert.doesNotThrow(() => createOpenAICompatibleProvider({ 
    baseUrl: 'http://192.168.1.100:8080/v1', 
    model: 'test' 
  }));
});

test('OpenAI-compatible provider requires HTTPS for remote hosts with API key', () => {
  // HTTPS with API key to remote host should work
  assert.doesNotThrow(() => createOpenAICompatibleProvider({ 
    baseUrl: 'https://api.example.com/v1', 
    apiKey: 'secret-key', 
    model: 'test' 
  }));
  
  assert.doesNotThrow(() => createOpenAICompatibleProvider({ 
    baseUrl: 'https://secure-gateway.example.com:8443/v1', 
    apiKey: 'secret-key', 
    model: 'test' 
  }));
});

test('OpenAI-compatible provider validates URL format and protocol', () => {
  // Invalid URL should be rejected
  assert.throws(
    () => createOpenAICompatibleProvider({ baseUrl: 'not-a-url', apiKey: 'key', model: 'test' }),
    { code: 'ERR_VIRGOSCORPIO_HUB_AI_CONFIG', message: /must be an absolute HTTP\(S\) URL/ }
  );
  
  // Relative URL should be rejected
  assert.throws(
    () => createOpenAICompatibleProvider({ baseUrl: '/relative/path', apiKey: 'key', model: 'test' }),
    { code: 'ERR_VIRGOSCORPIO_HUB_AI_CONFIG', message: /must be an absolute HTTP\(S\) URL/ }
  );
  
  // Unsupported protocol should be rejected
  assert.throws(
    () => createOpenAICompatibleProvider({ baseUrl: 'ftp://example.com/v1', apiKey: 'key', model: 'test' }),
    { code: 'ERR_VIRGOSCORPIO_HUB_AI_CONFIG', message: /must use https: or http:/ }
  );
  
  assert.throws(
    () => createOpenAICompatibleProvider({ baseUrl: 'file:///tmp/model', apiKey: 'key', model: 'test' }),
    { code: 'ERR_VIRGOSCORPIO_HUB_AI_CONFIG', message: /must use https: or http:/ }
  );
});

test('OpenAI-compatible provider loopback detection handles edge cases', () => {
  // Trailing dots in hostname should be normalized
  assert.doesNotThrow(() => createOpenAICompatibleProvider({ 
    baseUrl: 'http://localhost.:11434/v1', 
    apiKey: 'key', 
    model: 'test' 
  }));
  
  // IPv6 with brackets should be handled
  assert.doesNotThrow(() => createOpenAICompatibleProvider({ 
    baseUrl: 'http://[::1]:11434/v1', 
    apiKey: 'key', 
    model: 'test' 
  }));
  
  // Non-loopback IPv6 should be rejected with API key
  assert.throws(
    () => createOpenAICompatibleProvider({ 
      baseUrl: 'http://[2001:db8::1]:8080/v1', 
      apiKey: 'key', 
      model: 'test' 
    }),
    { code: 'ERR_VIRGOSCORPIO_HUB_AI_CONFIG', message: /must use HTTPS when provider credentials are configured/ }
  );
  
  // localhost.localdomain should NOT be treated as loopback (only exact 'localhost')
  assert.throws(
    () => createOpenAICompatibleProvider({ 
      baseUrl: 'http://localhost.localdomain:8080/v1', 
      apiKey: 'key', 
      model: 'test' 
    }),
    { code: 'ERR_VIRGOSCORPIO_HUB_AI_CONFIG', message: /must use HTTPS when provider credentials are configured/ }
  );
  
  // 128.0.0.1 is NOT in 127.0.0.0/8 range
  assert.throws(
    () => createOpenAICompatibleProvider({ 
      baseUrl: 'http://128.0.0.1:8080/v1', 
      apiKey: 'key', 
      model: 'test' 
    }),
    { code: 'ERR_VIRGOSCORPIO_HUB_AI_CONFIG', message: /must use HTTPS when provider credentials are configured/ }
  );
});


test('Anthropic and Gemini adapters use headers rather than logging provider keys in URLs', async () => {
  const originalFetch = global.fetch;
  const calls = [];
  global.fetch = async (url, options) => {
    calls.push({ url: String(url), headers: options.headers, body: JSON.parse(options.body) });
    const body = String(url).includes('/interactions')
      ? { steps: [{ type: 'model_output', content: [{ type: 'text', text: '{"text":"gemini"}' }] }], usage: { total_tokens: 31, total_input_tokens: 8, total_output_tokens: 12, total_cached_tokens: 3, total_thought_tokens: 5, total_tool_use_tokens: 2 } }
      : { content: [{ type: 'text', text: '{"text":"claude"}' }] };
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  try {
    const anthropic = createAnthropicProvider({ apiKey: 'anthropic-secret', baseUrl: 'https://example.invalid/v1', model: 'test', timeoutMs: 1000 });
    assert.equal(await anthropic.generate({ system: 'Return JSON', input: 'hello', schemaName: 'test', schema }), '{"text":"claude"}');
    const gemini = createGeminiProvider({ apiKey: 'gemini-secret', baseUrl: 'https://example.invalid/v1beta', model: 'test', timeoutMs: 1000 });
    const geminiResult = await gemini.generateWithMetadata({ system: 'Return JSON', input: 'hello', schemaName: 'test', schema });
    assert.equal(geminiResult.text, '{"text":"gemini"}');
    assert.deepEqual(geminiResult.usage, { inputTokens: 8, outputTokens: 12, totalTokens: 31, cachedInputTokens: 3, reasoningTokens: 5, toolUseTokens: 2 });
    assert.equal(await gemini.generate({ system: 'Return JSON', input: 'hello', schemaName: 'test', schema }), '{"text":"gemini"}');
    assert.equal(calls[0].headers['x-api-key'], 'anthropic-secret');
    assert.equal(calls[1].headers['x-goog-api-key'], 'gemini-secret');
    assert.equal(calls[1].url, 'https://example.invalid/v1beta/interactions');
    assert.equal(calls[1].body.store, false);
    assert.deepEqual(calls[1].body.response_format, { type: 'text', mime_type: 'application/json', schema });
    assert.equal(calls[1].body.generation_config.max_output_tokens, 6000);
    assert.ok(!calls[1].url.includes('gemini-secret'));
  } finally { global.fetch = originalFetch; }
});


test('all credentialed AI adapters reject remote plaintext HTTP custom endpoints', async () => {
  const input = { system: 'Return JSON', input: 'sensitive prompt', schemaName: 'test', schema };
  const providers = [
    createOpenAIResponsesProvider({ apiKey: 'openai-secret', baseUrl: 'http://provider.example/v1', model: 'test', fetchImpl: async () => { throw new Error('transport must not run'); } }),
    createAnthropicProvider({ apiKey: 'anthropic-secret', baseUrl: 'http://provider.example/v1', model: 'test' }),
    createGeminiProvider({ apiKey: 'gemini-secret', baseUrl: 'http://provider.example/v1', model: 'test' })
  ];
  for (const provider of providers) {
    await assert.rejects(provider.generate(input), { code: 'ERR_VIRGOSCORPIO_HUB_AI_CONFIG', message: /must use HTTPS when provider credentials are configured/ });
  }
});

test('shared AI transport permits credentialed plaintext HTTP only for loopback', async () => {
  let called = false;
  const result = await postJson('http://127.0.0.1:11434/v1/generate', { 'x-api-key': 'local-only-key' }, { prompt: 'local prompt' }, 1000, {
    fetchImpl: async (_url, options) => { called = true; assert.equal(options.headers['x-api-key'], 'local-only-key'); return jsonResponse({ output: 'ok' }); }
  });
  assert.equal(called, true);
  assert.deepEqual(result, { output: 'ok' });
});

test('shared JSON transport bounds response bytes before parsing and rejects malformed content', async () => {
  await assert.rejects(postJson(
    'http://127.0.0.1:11434/v1/generate', {}, {}, 1000,
    { maxResponseBytes: 64, fetchImpl: async () => jsonResponse({ output: 'x'.repeat(128) }) }
  ), { code: 'ERR_VIRGOSCORPIO_HUB_AI_OUTPUT_LIMIT' });

  await assert.rejects(postJson(
    'http://127.0.0.1:11434/v1/generate', {}, {}, 1000,
    { fetchImpl: async () => new Response('{not-json', { headers: { 'content-type': 'application/json' } }) }
  ), { code: 'ERR_VIRGOSCORPIO_HUB_AI_RESPONSE_INVALID' });

  await assert.rejects(postJson(
    'http://127.0.0.1:11434/v1/generate', {}, {}, 1000,
    { fetchImpl: async () => new Response('private response', { headers: { 'content-type': 'text/plain' } }) }
  ), { code: 'ERR_VIRGOSCORPIO_HUB_AI_RESPONSE_INVALID' });
});

test('shared JSON transport enforces actual bytes when Content-Length is understated', async () => {
  let calls = 0;
  const oversized = new Response(JSON.stringify({ output: 'x'.repeat(128) }), {
    status: 200,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'content-length': '1'
    }
  });

  await assert.rejects(postJson(
    'http://127.0.0.1:11434/v1/generate',
    {},
    {},
    1_000,
    {
      maxResponseBytes: 64,
      fetchImpl: async () => {
        calls += 1;
        return oversized;
      }
    }
  ), { code: 'ERR_VIRGOSCORPIO_HUB_AI_OUTPUT_LIMIT' });

  assert.equal(calls, 1, 'an understated Content-Length must not enable replay');
  assert.equal(oversized.headers.get('content-length'), '1');
  assert.equal(oversized.bodyUsed, true, 'the oversized actual body must be cancelled while reading');
});

test('shared JSON transport cancels its response reader after early decode or chunk validation failure', async t => {
  async function assertReaderCancelled(chunk, expectedCode) {
    let calls = 0;
    let requestOptions;
    let cancelObserved = false;
    let resolveCancelled;
    const cancelled = new Promise(resolve => { resolveCancelled = resolve; });
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(chunk);
      },
      cancel() {
        cancelObserved = true;
        resolveCancelled();
      }
    });
    const response = {
      ok: true,
      headers: new Headers({ 'content-type': 'application/json' }),
      body
    };

    await assert.rejects(postJson(
      'http://127.0.0.1:11434/v1/generate',
      {},
      {},
      1_000,
      {
        fetchImpl: async (_url, options) => {
          calls += 1;
          requestOptions = options;
          return response;
        }
      }
    ), { code: expectedCode });

    await cancelled;
    assert.equal(cancelObserved, true);
    assert.equal(calls, 1, 'malformed response cleanup must not retry or replay');
    assert.equal(requestOptions.method, 'POST');
    assert.equal(requestOptions.redirect, 'error');
    assert.equal(requestOptions.headers['idempotency-key'], undefined);
  }

  await t.test('invalid UTF-8 cancels the still-open JSON reader', async () => {
    await assertReaderCancelled(new Uint8Array([0xff]), 'ERR_VIRGOSCORPIO_HUB_AI_RESPONSE_INVALID');
  });

  await t.test('invalid response chunk shape cancels the still-open JSON reader', async () => {
    await assertReaderCancelled('not a byte view', 'ERR_VIRGOSCORPIO_HUB_AI_RESPONSE_INVALID');
  });
});

test('shared JSON transport distinguishes caller cancellation and timeout while the response body is pending', async t => {
  function createPendingJsonFetch() {
    let calls = 0;
    let requestOptions;
    let pullStarted = false;
    let resolveBodyReadStarted;
    const bodyReadStarted = new Promise(resolve => { resolveBodyReadStarted = resolve; });
    let abortObserved = false;

    const fetchImpl = async (_url, options) => {
      calls += 1;
      requestOptions = options;
      const responseBody = new ReadableStream({
        start(controller) {
          options.signal.addEventListener('abort', () => {
            abortObserved = true;
            controller.error(new Error('private JSON response body aborted'));
          }, { once: true });
        },
        pull() {
          if (pullStarted) return;
          pullStarted = true;
          resolveBodyReadStarted();
        }
      });
      return new Response(responseBody, {
        status: 200,
        headers: { 'content-type': 'application/json; charset=utf-8' }
      });
    };

    return {
      fetchImpl,
      bodyReadStarted,
      get calls() { return calls; },
      get requestOptions() { return requestOptions; },
      get abortObserved() { return abortObserved; }
    };
  }

  await t.test('caller abort during body read remains cancelled', async () => {
    const pendingFetch = createPendingJsonFetch();
    const caller = new AbortController();
    const request = postJson(
      'http://127.0.0.1:11434/v1/generate',
      {},
      { prompt: 'private caller-cancelled prompt' },
      5_000,
      { signal: caller.signal, fetchImpl: pendingFetch.fetchImpl }
    );

    await pendingFetch.bodyReadStarted;
    caller.abort(new Error('private caller disconnect'));

    await assert.rejects(request, {
      code: 'ERR_VIRGOSCORPIO_HUB_AI_CANCELLED',
      statusCode: 499
    });
    assert.equal(pendingFetch.abortObserved, true);
    assert.equal(pendingFetch.calls, 1, 'body-phase caller abort must not replay the JSON request');
    assert.equal(pendingFetch.requestOptions.signal.aborted, true);
    assert.equal(pendingFetch.requestOptions.method, 'POST');
    assert.equal(pendingFetch.requestOptions.redirect, 'error');
    assert.equal(pendingFetch.requestOptions.headers['idempotency-key'], undefined);
  });

  await t.test('internal deadline during body read remains timeout', async () => {
    const pendingFetch = createPendingJsonFetch();
    const request = postJson(
      'http://127.0.0.1:11434/v1/generate',
      {},
      { prompt: 'private timed-out prompt' },
      200,
      { fetchImpl: pendingFetch.fetchImpl }
    );

    await pendingFetch.bodyReadStarted;
    await assert.rejects(request, { code: 'ERR_VIRGOSCORPIO_HUB_AI_TIMEOUT' });
    assert.equal(pendingFetch.abortObserved, true);
    assert.equal(pendingFetch.calls, 1, 'body-phase timeout must not replay the JSON request');
    assert.equal(pendingFetch.requestOptions.signal.aborted, true);
    assert.equal(pendingFetch.requestOptions.method, 'POST');
    assert.equal(pendingFetch.requestOptions.redirect, 'error');
    assert.equal(pendingFetch.requestOptions.headers['idempotency-key'], undefined);
  });
});

test('shared JSON and SSE transports cancel bodies from malformed Fetch responses', async t => {
  async function assertMalformedResponseCancelled(protocol) {
    let calls = 0;
    let requestOptions;
    let cancelObserved = false;
    let resolveCancelled;
    const cancelled = new Promise(resolve => { resolveCancelled = resolve; });
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('private malformed response body'));
      },
      cancel() {
        cancelObserved = true;
        resolveCancelled();
      }
    });
    const response = {
      ok: 'not-a-boolean',
      status: 200,
      headers: new Headers({
        'content-type': protocol === 'sse' ? 'text/event-stream' : 'application/json'
      }),
      body
    };
    const fetchImpl = async (_url, options) => {
      calls += 1;
      requestOptions = options;
      return response;
    };

    if (protocol === 'json') {
      await assert.rejects(postJson(
        'http://127.0.0.1:11434/v1/generate',
        {},
        {},
        1_000,
        { fetchImpl }
      ), error => {
        assert.equal(error.code, 'ERR_VIRGOSCORPIO_HUB_AI_RESPONSE_INVALID');
        assert.doesNotMatch(error.message, /private malformed response body/i);
        return true;
      });
    } else {
      const { postEventStream } = require('../packages/ai/src/providers/utils');
      await assert.rejects(async () => {
        for await (const _event of postEventStream(
          'http://127.0.0.1:8000/v1/chat/completions',
          {},
          {},
          1_000,
          { fetchImpl }
        )) { /* consume */ }
      }, error => {
        assert.equal(error.code, 'ERR_VIRGOSCORPIO_HUB_AI_RESPONSE_INVALID');
        assert.doesNotMatch(error.message, /private malformed response body/i);
        return true;
      });
    }

    await cancelled;
    assert.equal(cancelObserved, true);
    assert.equal(calls, 1, 'malformed Fetch responses must not retry or replay');
    assert.equal(requestOptions.method, 'POST');
    assert.equal(requestOptions.redirect, 'error');
    assert.equal(requestOptions.headers['idempotency-key'], undefined);
  }

  await t.test('JSON response shape validation cancels an attached body', async () => {
    await assertMalformedResponseCancelled('json');
  });

  await t.test('SSE response shape validation cancels an attached body', async () => {
    await assertMalformedResponseCancelled('sse');
  });
});

test('JSON and SSE transports cancel present non-readable response bodies', async t => {
  async function assertNonReadableBodyCancelled(protocol, { rejectCancel = false } = {}) {
    let calls = 0;
    let cancelCalls = 0;
    let requestOptions;
    let resolveCancelled;
    const cancelled = new Promise(resolve => { resolveCancelled = resolve; });
    const body = {
      cancel() {
        cancelCalls += 1;
        resolveCancelled();
        if (rejectCancel) return Promise.reject(new Error('private cleanup failure'));
        return Promise.resolve();
      }
    };
    const response = {
      ok: true,
      status: 200,
      headers: new Headers({
        'content-type': protocol === 'sse' ? 'text/event-stream' : 'application/json'
      }),
      body
    };
    const fetchImpl = async (_url, options) => {
      calls += 1;
      requestOptions = options;
      return response;
    };

    if (protocol === 'json') {
      await assert.rejects(postJson(
        'http://127.0.0.1:11434/v1/generate',
        {},
        {},
        1_000,
        { fetchImpl }
      ), error => {
        assert.equal(error.code, 'ERR_VIRGOSCORPIO_HUB_AI_RESPONSE_INVALID');
        assert.doesNotMatch(error.message, /private cleanup failure/i);
        return true;
      });
    } else {
      const { postEventStream } = require('../packages/ai/src/providers/utils');
      await assert.rejects(async () => {
        for await (const _event of postEventStream(
          'http://127.0.0.1:8000/v1/chat/completions',
          {},
          {},
          1_000,
          { fetchImpl }
        )) { /* consume */ }
      }, error => {
        assert.equal(error.code, 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_UNSUPPORTED');
        assert.doesNotMatch(error.message, /private cleanup failure/i);
        return true;
      });
    }

    await cancelled;
    assert.equal(cancelCalls, 1);
    assert.equal(calls, 1, 'unreadable body rejection must not retry or replay');
    assert.equal(requestOptions.method, 'POST');
    assert.equal(requestOptions.redirect, 'error');
    assert.equal(requestOptions.headers['idempotency-key'], undefined);
  }

  await t.test('JSON reader cancels a present body without getReader()', async () => {
    await assertNonReadableBodyCancelled('json');
  });

  await t.test('SSE reader cancels a present body without getReader()', async () => {
    await assertNonReadableBodyCancelled('sse');
  });

  await t.test('a rejected best-effort cancellation does not replace the SSE error', async () => {
    await assertNonReadableBodyCancelled('sse', { rejectCancel: true });
  });
});

test('shared JSON and SSE transports close loopback connections on body-phase timeout and caller abort', async t => {
  async function assertBodyPhaseConnectionClosed(protocol, outcome) {
    const isSse = protocol === 'sse';
    const server = await startStalledResponseBodyServer({
      contentType: isSse ? 'text/event-stream; charset=utf-8' : 'application/json; charset=utf-8',
      firstChunk: isSse
        ? 'data: {"choices":[{"delta":{"content":"partial'
        : '{"output":"partial'
    });
    const caller = new AbortController();
    let calls = 0;
    let requestOptions;
    let responseReceivedResolve;
    let bodyReadPendingResolve;
    const responseReceived = new Promise(resolve => { responseReceivedResolve = resolve; });
    const bodyReadPending = new Promise(resolve => { bodyReadPendingResolve = resolve; });
    const fetchImpl = async (_url, options) => {
      calls += 1;
      requestOptions = options;
      const response = await fetch(server.baseUrl + '/body-phase-' + protocol, options);
      responseReceivedResolve();

      // Observe the real Fetch response body while preserving its cancellation
      // path to the underlying socket. The second pull means the first chunk
      // was consumed and the transport is waiting for the next network chunk.
      const sourceReader = response.body.getReader();
      let pullCount = 0;
      const observedBody = new ReadableStream({
        async pull(controller) {
          pullCount += 1;
          if (pullCount === 2) bodyReadPendingResolve();
          try {
            const chunk = await sourceReader.read();
            if (chunk.done) controller.close();
            else controller.enqueue(chunk.value);
          } catch (error) {
            controller.error(error);
          }
        },
        cancel(reason) {
          return sourceReader.cancel(reason);
        }
      });
      return new Response(observedBody, {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers
      });
    };
    const timeoutMs = outcome === 'timeout' ? 2_000 : 5_000;
    const signal = outcome === 'caller' ? caller.signal : undefined;
    const requestUrl = isSse
      ? 'http://127.0.0.1:8000/v1/chat/completions'
      : 'http://127.0.0.1:11434/v1/generate';
    const pending = isSse
      ? (async () => {
        const { postEventStream } = require('../packages/ai/src/providers/utils');
        for await (const _event of postEventStream(
          requestUrl,
          {},
          { prompt: 'private body-phase request' },
          timeoutMs,
          { signal, fetchImpl }
        )) { /* consume */ }
      })()
      : postJson(
        requestUrl,
        {},
        { prompt: 'private body-phase request' },
        timeoutMs,
        { signal, fetchImpl }
      );

    try {
      await server.requestReceived;
      await server.responseStarted;
      await responseReceived;
      await bodyReadPending;
      assert.equal(server.requests.length, 1, 'server must receive the request before the body read is pending');
      if (outcome === 'caller') caller.abort(new Error('private body-phase caller disconnect'));

      await assert.rejects(pending, error => {
        assert.equal(
          error.code,
          outcome === 'caller'
            ? 'ERR_VIRGOSCORPIO_HUB_AI_CANCELLED'
            : 'ERR_VIRGOSCORPIO_HUB_AI_TIMEOUT'
        );
        if (outcome === 'caller') assert.equal(error.statusCode, 499);
        assert.doesNotMatch(error.message, /partial|private body-phase request|private body-phase caller disconnect/i);
        return true;
      });
      await server.connectionClosed;

      assert.equal(calls, 1, 'body-phase terminal outcomes must not replay the request');
      assert.equal(requestOptions.signal.aborted, true);
      assert.equal(requestOptions.method, 'POST');
      assert.equal(requestOptions.redirect, 'error');
      assert.equal(requestOptions.headers.accept, isSse ? 'text/event-stream' : undefined);
      assert.equal(requestOptions.headers['idempotency-key'], undefined);
      assert.equal(server.requests.length, 1);
      assert.equal(server.requests[0].method, 'POST');
      assert.equal(server.requests[0].url, '/v1/body-phase-' + protocol);
      assert.equal(server.requests[0].headers['idempotency-key'], undefined);
      assert.equal(server.requests[0].body.prompt, 'private body-phase request');
    } finally {
      await server.close();
    }
  }

  await t.test('JSON internal deadline closes the socket after response headers and a pending body read', async () => {
    await assertBodyPhaseConnectionClosed('json', 'timeout');
  });
  await t.test('JSON caller abort closes the socket after response headers and a pending body read', async () => {
    await assertBodyPhaseConnectionClosed('json', 'caller');
  });
  await t.test('SSE internal deadline closes the socket after response headers and a pending body read', async () => {
    await assertBodyPhaseConnectionClosed('sse', 'timeout');
  });
  await t.test('SSE caller abort closes the socket after response headers and a pending body read', async () => {
    await assertBodyPhaseConnectionClosed('sse', 'caller');
  });
});


test('shared AI transport rejects embedded provider URL credentials', async () => {
  await assert.rejects(postJson('https://user:password@provider.example/v1', {}, {}, 1000, { fetchImpl: async () => { throw new Error('transport must not run'); } }), {
    code: 'ERR_VIRGOSCORPIO_HUB_AI_CONFIG', message: /cannot contain embedded credentials/
  });
});

test('provider transport distinguishes caller cancellation from its own timeout', async () => {
  const controller = new AbortController();
  let startedResolve;
  const started = new Promise(resolve => { startedResolve = resolve; });
  let transportSignal;

  const pending = postJson(
    'https://example.invalid/v1/generate',
    {},
    { prompt: 'test' },
    5_000,
    {
      signal: controller.signal,
      fetchImpl: async (_url, options) => {
        transportSignal = options.signal;
        startedResolve();
        return new Promise((resolve, reject) => {
          options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true });
        });
      }
    }
  );
  await started;
  controller.abort(new Error('test client disconnect'));

  await assert.rejects(pending, { code: 'ERR_VIRGOSCORPIO_HUB_AI_CANCELLED', statusCode: 499 });
  assert.equal(transportSignal.aborted, true);

  await assert.rejects(
    postJson(
      'https://example.invalid/v1/generate',
      {},
      { prompt: 'timeout test' },
      10,
      {
        fetchImpl: async (_url, options) => new Promise((resolve, reject) => {
          options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true });
        })
      }
    ),
    { code: 'ERR_VIRGOSCORPIO_HUB_AI_TIMEOUT' }
  );
});

test('OpenAI Responses provider forwards caller cancellation into its HTTP request', async () => {
  const controller = new AbortController();
  let startedResolve;
  const started = new Promise(resolve => { startedResolve = resolve; });
  let transportSignal;
  const provider = createOpenAIResponsesProvider({
    apiKey: 'test-key',
    baseUrl: 'https://example.invalid/v1',
    model: 'test-model',
    fetchImpl: async (_url, options) => {
      transportSignal = options.signal;
      startedResolve();
      return new Promise((resolve, reject) => {
        options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true });
      });
    }
  });

  const pending = provider.generate({
    system: 'Return JSON',
    input: 'cancel this request',
    schemaName: 'test_schema',
    schema,
    signal: controller.signal
  });
  await started;
  controller.abort(new Error('caller disconnected'));

  await assert.rejects(pending, { code: 'ERR_VIRGOSCORPIO_HUB_AI_CANCELLED', statusCode: 499 });
  assert.equal(transportSignal.aborted, true);
});

test('provider registry exposes versioned, conservative adapter capabilities', () => {
  const {
    ADAPTER_CONTRACT_VERSION,
    PROVIDER_OPERATION_SEMANTICS_VERSION,
    listAIProviderAdapters,
    createAIProviderFromEnv
  } = require('../packages/ai/src/provider-factory');
  const adapters = listAIProviderAdapters();
  assert.equal(ADAPTER_CONTRACT_VERSION, 1);
  assert.equal(PROVIDER_OPERATION_SEMANTICS_VERSION, 1);
  assert.deepEqual(adapters.map(adapter => adapter.id).sort(), ['anthropic', 'bedrock-converse', 'cohere', 'gemini', 'gemini-generate-content', 'mock', 'openai-compatible', 'openai-responses']);
  for (const adapter of adapters) {
    assert.equal(adapter.contractVersion, ADAPTER_CONTRACT_VERSION);
    assert.equal(adapter.capabilities.streaming, ['openai-compatible', 'openai-responses', 'anthropic', 'gemini'].includes(adapter.id) ? 'endpoint-dependent' : false);
    if (adapter.id === 'openai-compatible') assert.equal(adapter.capabilities.jsonSchemaStreaming, false);
    assert.equal(adapter.capabilities.tools, false);
    assert.equal(adapter.capabilities.images, false);
    assert.equal(adapter.capabilities.cancellation, true);
    assert.equal(adapter.budgetCapabilities.boundedTextGeneration, adapter.id !== 'mock');
    assert.equal(adapter.operationSemanticsVersion, PROVIDER_OPERATION_SEMANTICS_VERSION);
    for (const operation of ['generate', 'stream']) {
      const expected = adapter.id === 'mock' ? 'not_applicable' : 'unverified';
      assert.equal(adapter.operationSemantics.operations[operation].idempotency.status, expected);
      assert.equal(adapter.operationSemantics.operations[operation].definitiveNonAcceptance.status, expected);
    }
  }
  assert.equal(adapters.find(adapter => adapter.id === 'gemini').metadataCapabilities.usage, true);
  assert.equal(adapters.find(adapter => adapter.id === 'gemini-generate-content').metadataCapabilities.usage, true);
  assert.equal(adapters.find(adapter => adapter.id === 'bedrock-converse').metadataCapabilities.usage, true);
  assert.equal(adapters.find(adapter => adapter.id === 'mock').metadataCapabilities.usage, false);
  const provider = createAIProviderFromEnv({ AI_PROVIDER: 'mock', AI_TIMEOUT_MS: '30000' });
  assert.equal(provider.contractVersion, ADAPTER_CONTRACT_VERSION);
  assert.equal(provider.operationSemanticsVersion, PROVIDER_OPERATION_SEMANTICS_VERSION);
  assert.equal(provider.operationSemantics.operations.generate.idempotency.status, 'not_applicable');
  assert.equal(provider.name, 'mock');
  assert.throws(() => createAIProviderFromEnv({ AI_PROVIDER: 'unregistered' }), { code: 'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_UNKNOWN' });
});


test('default provider enables provider-reported usage when pricing or budget controls require reconciliation', () => {
  const { createAIProviderFromEnv } = require('../packages/ai/src/provider-factory');
  const base = {
    AI_PROVIDER: 'openai-compatible',
    AI_MODEL: 'pinned-model',
    AI_BASE_URL: 'http://127.0.0.1:8000/v1'
  };
  assert.equal(createAIProviderFromEnv(base).capabilities.usage, false);
  const budgeted = createAIProviderFromEnv({
    ...base,
    AI_PROVIDER_BUDGET_JSON: JSON.stringify({ version: 1, entries: [] })
  });
  assert.equal(budgeted.capabilities.usage, true);
  assert.equal(budgeted.metadataCapabilities.usage, true);
  assert.throws(() => createAIProviderFromEnv({
    ...base,
    AI_PROVIDER_USAGE_ENABLED: 'false',
    AI_PROVIDER_BUDGET_JSON: JSON.stringify({ version: 1, entries: [] })
  }), { code: 'ERR_VIRGOSCORPIO_HUB_AI_USAGE_CONFIG' });
});

test('unverified provider operations do not emit an idempotency request header', async () => {
  const originalFetch = global.fetch;
  let captured;
  global.fetch = async (url, options) => {
    captured = { url, options };
    return new Response(JSON.stringify({
      choices: [{ message: { content: '{\"text\":\"ok\"}' } }]
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  try {
    const { createAIProviderFromEnv } = require('../packages/ai/src/provider-factory');
    const provider = createAIProviderFromEnv({
      AI_PROVIDER: 'openai-compatible',
      AI_MODEL: 'pinned-model',
      AI_API_KEY: '',
      AI_BASE_URL: 'http://127.0.0.1:8000/v1'
    });
    assert.equal(provider.operationSemantics.operations.generate.idempotency.status, 'unverified');
    await provider.generate({ system: 'system', input: 'input', schemaName: 'test_schema', schema });
    assert.equal(Object.keys(captured.options.headers).some(name => name.toLowerCase() === 'idempotency-key'), false);
  } finally {
    global.fetch = originalFetch;
  }
});

test('legacy provider factory requires an exact allowlisted origin for custom remote endpoints', () => {
  const { createAIProviderFromEnv } = require('../packages/ai/src/provider-factory');
  assert.throws(() => createAIProviderFromEnv({
    AI_PROVIDER: 'openai-compatible',
    AI_BASE_URL: 'https://custom-gateway.example.invalid/v1',
    AI_MODEL: 'pinned-model'
  }), { code: 'ERR_VIRGOSCORPIO_HUB_AI_ENDPOINT_NOT_ALLOWED' });

  const provider = createAIProviderFromEnv({
    AI_PROVIDER: 'openai-compatible',
    AI_BASE_URL: 'https://custom-gateway.example.invalid/v1',
    AI_MODEL: 'pinned-model',
    AI_PROVIDER_ENDPOINT_ALLOWLIST: 'https://custom-gateway.example.invalid'
  });
  assert.equal(provider.name, 'openai-compatible');
  assert.equal(provider.model, 'pinned-model');
});


test('OpenAI-compatible adapter conformance covers common hosted gateways and local runtimes', async () => {
  const originalFetch = global.fetch;
  const cases = [
    ['groq', 'https://api.groq.com/openai/v1'],
    ['together', 'https://api.together.ai/v1'],
    ['together-us', 'https://us-api.together.ai/v1'],
    ['fireworks', 'https://api.fireworks.ai/inference/v1'],
    ['deepseek', 'https://api.deepseek.com'],
    ['mistral-preview', 'https://api.mistral.ai/openai/v1'],
    ['openrouter', 'https://openrouter.ai/api/v1'],
    ['deepinfra', 'https://api.deepinfra.com/v1/openai'],
    ['huggingface-router', 'https://router.huggingface.co/v1'],
    ['minimax', 'https://api.minimax.io/v1'],
    ['azure-openai', 'https://sample-resource.openai.azure.com/openai/v1'],
    ['bedrock-runtime', 'https://bedrock-runtime.us-east-1.amazonaws.com/openai/v1'],
    ['bedrock-mantle', 'https://bedrock-mantle.us-east-1.api.aws/v1'],
    ['gemini-openai-compatible', 'https://generativelanguage.googleapis.com/v1beta/openai'],
    ['vllm-local', 'http://127.0.0.1:8000/v1'],
    ['ollama-local', 'http://127.0.0.1:11434/v1'],
    ['lm-studio-local', 'http://localhost:1234/v1']
  ];
  const calls = [];
  global.fetch = async (url, options) => {
    calls.push({ url: String(url), options, body: JSON.parse(options.body) });
    return new Response(JSON.stringify({
      choices: [{ message: { content: '{"text":"conformant"}' } }]
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  try {
    for (const [id, baseUrl] of cases) {
      const provider = createOpenAICompatibleProvider({
        apiKey: id.endsWith('-local') ? '' : 'deployment-key',
        baseUrl,
        model: 'deployment-pinned-model',
        timeoutMs: 1000
      });
      const output = await provider.generate({
        system: 'Return the requested JSON.',
        input: 'test',
        schemaName: 'test_schema',
        schema,
        maxOutputTokens: 128
      });
      assert.equal(output, '{"text":"conformant"}', id);
    }
  } finally {
    global.fetch = originalFetch;
  }
  assert.equal(calls.length, cases.length);
  for (const [index, [id, baseUrl]] of cases.entries()) {
    assert.equal(calls[index].url, baseUrl + '/chat/completions', id);
    assert.equal(calls[index].body.model, 'deployment-pinned-model', id);
    assert.equal(calls[index].body.max_tokens, 128, id);
    assert.deepEqual(calls[index].body.response_format, { type: 'json_object' }, id);
    assert.equal(calls[index].options.redirect, 'error', id);
    if (!id.endsWith('-local')) {
      assert.equal(calls[index].options.headers.authorization, 'Bearer deployment-key', id);
    } else {
      assert.equal(calls[index].options.headers.authorization, undefined, id);
    }
  }
});


test('OpenAI Responses adapter conformance covers additional Responses-compatible provider endpoints', async () => {
  const cases = [
    ['openai', 'https://api.openai.com/v1'],
    ['groq', 'https://api.groq.com/openai/v1'],
    ['deepseek', 'https://api.deepseek.com'],
    ['deepinfra', 'https://api.deepinfra.com/v1/openai'],
    ['minimax', 'https://api.minimax.io/v1'],
    ['perplexity', 'https://api.perplexity.ai/v1'],
    ['azure-openai', 'https://sample-resource.openai.azure.com/openai/v1']
  ];
  for (const [id, baseUrl] of cases) {
    let captured;
    const provider = createOpenAIResponsesProvider({
      apiKey: 'deployment-key',
      baseUrl,
      model: 'deployment-pinned-model',
      fetchImpl: async (url, options) => {
        captured = { url: String(url), options, body: JSON.parse(options.body) };
        return jsonResponse({ output_text: '{"text":"responses-compatible"}' });
      }
    });
    const output = await provider.generate({ system: 'Return JSON.', input: 'test', maxOutputTokens: 128 });
    assert.equal(output, '{"text":"responses-compatible"}', id);
    assert.equal(captured.url, baseUrl + '/responses', id);
    assert.equal(captured.body.model, 'deployment-pinned-model', id);
    assert.equal(captured.body.max_output_tokens, 128, id);
    assert.equal(captured.body.store, false, id);
    assert.equal(captured.options.headers.authorization, 'Bearer deployment-key', id);
    assert.equal(captured.options.redirect, 'error', id);
  }
});

test('external provider adapters require an explicit deployment-pinned model identifier', () => {
  const { createAIProviderFromEnv } = require('../packages/ai/src/provider-factory');
  const invalidModel = { code: 'ERR_VIRGOSCORPIO_HUB_AI_NOT_CONFIGURED' };
  assert.throws(() => createOpenAIResponsesProvider({ apiKey: 'key' }), invalidModel);
  assert.throws(() => createAnthropicProvider({ apiKey: 'key' }), invalidModel);
  assert.throws(() => createGeminiProvider({ apiKey: 'key' }), invalidModel);
  assert.throws(() => createOpenAICompatibleProvider({ baseUrl: 'http://127.0.0.1:11434/v1' }), invalidModel);
  assert.throws(() => createAIProviderFromEnv({
    AI_PROVIDER: 'openai-responses', OPENAI_API_KEY: 'key'
  }), invalidModel);
  assert.throws(() => createAIProviderFromEnv({
    AI_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: 'key'
  }), invalidModel);
  assert.throws(() => createAIProviderFromEnv({
    AI_PROVIDER: 'gemini', GEMINI_API_KEY: 'key'
  }), invalidModel);
  assert.throws(() => createAIProviderFromEnv({
    AI_PROVIDER: 'openai-compatible', AI_BASE_URL: 'http://127.0.0.1:11434/v1'
  }), invalidModel);
  for (const model of ['', ' model ', 'x'.repeat(201), 'model\nheader']) {
    assert.throws(() => createOpenAICompatibleProvider({
      baseUrl: 'http://127.0.0.1:11434/v1', model
    }), invalidModel);
  }
});


test('Anthropic Messages adapter conformance covers native, compatible, and Bedrock regional endpoints', async () => {
  const originalFetch = global.fetch;
  const cases = [
    ['anthropic', 'https://api.anthropic.com/v1'],
    ['deepseek', 'https://api.deepseek.com/anthropic/v1'],
    ['minimax', 'https://api.minimax.io/anthropic/v1'],
    ['bedrock-runtime', 'https://bedrock-runtime.us-east-1.amazonaws.com/anthropic/v1'],
    ['bedrock-mantle', 'https://bedrock-mantle.us-east-1.api.aws/anthropic/v1']
  ];
  const calls = [];
  global.fetch = async (url, options) => {
    calls.push({ url: String(url), options, body: JSON.parse(options.body) });
    return new Response(JSON.stringify({ content: [{ type: 'text', text: '{"text":"messages-compatible"}' }] }), {
      status: 200,
      headers: { 'content-type': 'application/json' }
    });
  };
  try {
    for (const [id, baseUrl] of cases) {
      const provider = createAnthropicProvider({
        apiKey: 'deployment-key', baseUrl, model: 'deployment-pinned-model', timeoutMs: 1000
      });
      const output = await provider.generate({ system: 'Return JSON.', input: 'test', maxOutputTokens: 128 });
      assert.equal(output, '{"text":"messages-compatible"}', id);
    }
  } finally {
    global.fetch = originalFetch;
  }
  assert.equal(calls.length, cases.length);
  for (const [index, [id, baseUrl]] of cases.entries()) {
    assert.equal(calls[index].url, baseUrl + '/messages', id);
    assert.equal(calls[index].options.headers['x-api-key'], 'deployment-key', id);
    assert.equal(calls[index].options.headers['anthropic-version'], '2023-06-01', id);
    assert.equal(calls[index].options.redirect, 'error', id);
    assert.equal(calls[index].body.model, 'deployment-pinned-model', id);
    assert.equal(calls[index].body.max_tokens, 128, id);
  }
});

test('provider usage metadata normalizes protocol-specific token counts without estimating missing fields', async () => {
  const chat = createOpenAICompatibleProvider({
    baseUrl: 'http://127.0.0.1:8000/v1', model: 'pinned', timeoutMs: 1000,
    fetchImpl: async () => jsonResponse({
      choices: [{ message: { content: '{"text":"chat"}' } }],
      usage: { prompt_tokens: 12, completion_tokens: 7, total_tokens: 19, prompt_tokens_details: { cached_tokens: 3 }, completion_tokens_details: { reasoning_tokens: 2 } }
    })
  });
  const chatResult = await chat.generateWithMetadata({ system: 'system', input: 'input' });
  assert.equal(chatResult.text, '{"text":"chat"}');
  assert.deepEqual(chatResult.usage, { inputTokens: 12, outputTokens: 7, totalTokens: 19, cachedInputTokens: 3, reasoningTokens: 2 });

  const responses = createOpenAIResponsesProvider({
    apiKey: 'test-key', baseUrl: 'https://example.invalid/v1', model: 'pinned',
    fetchImpl: async () => jsonResponse({
      output_text: '{"text":"responses"}',
      usage: { input_tokens: 23, output_tokens: 11, total_tokens: 34, input_tokens_details: { cached_tokens: 5 }, output_tokens_details: { reasoning_tokens: 4 } }
    })
  });
  const responsesResult = await responses.generateWithMetadata({ system: 'system', input: 'input' });
  assert.deepEqual(responsesResult.usage, { inputTokens: 23, outputTokens: 11, totalTokens: 34, cachedInputTokens: 5, reasoningTokens: 4 });

  const anthropic = createAnthropicProvider({
    apiKey: 'test-key', baseUrl: 'https://example.invalid/v1', model: 'pinned',
    fetchImpl: async () => jsonResponse({
      content: [{ type: 'text', text: '{"text":"anthropic"}' }],
      usage: { input_tokens: 5, cache_creation_input_tokens: 3, cache_read_input_tokens: 4, output_tokens: 2 }
    })
  });
  const anthropicResult = await anthropic.generateWithMetadata({ system: 'system', input: 'input' });
  assert.deepEqual(anthropicResult.usage, { inputTokens: 12, outputTokens: 2, totalTokens: 14, cachedInputTokens: 7 });
});

test('provider usage normalization rejects unsafe counts and never fabricates absent usage', () => {
  const {
    normalizeChatCompletionUsage, normalizeResponsesUsage, normalizeAnthropicUsage,
    normalizeGeminiInteractionsUsage, normalizeProviderError
  } = require('../packages/ai/src/providers/utils');
  assert.equal(normalizeChatCompletionUsage(undefined), null);
  assert.deepEqual(normalizeChatCompletionUsage({ prompt_tokens: 10, completion_tokens: 4, total_tokens: 14, prompt_tokens_details: { cached_tokens: 2 }, completion_tokens_details: { reasoning_tokens: 1 } }), {
    inputTokens: 10, outputTokens: 4, totalTokens: 14, cachedInputTokens: 2, reasoningTokens: 1
  });
  assert.equal(normalizeResponsesUsage({ input_tokens: Number.MAX_SAFE_INTEGER + 1, output_tokens: -1 }), null);
  assert.deepEqual(normalizeResponsesUsage({ input_tokens: 10, output_tokens: 4, total_tokens: 14, input_tokens_details: { cached_tokens: 3 }, output_tokens_details: { reasoning_tokens: 2 } }), {
    inputTokens: 10, outputTokens: 4, totalTokens: 14, cachedInputTokens: 3, reasoningTokens: 2
  });
  assert.deepEqual(normalizeAnthropicUsage({ input_tokens: 5, output_tokens: 2 }), {
    inputTokens: 5, outputTokens: 2, totalTokens: 7
  });
  assert.deepEqual(normalizeAnthropicUsage({ input_tokens: 5, cache_creation_input_tokens: 3, cache_read_input_tokens: 4, output_tokens: 2 }), {
    inputTokens: 12, outputTokens: 2, totalTokens: 14, cachedInputTokens: 7
  });
  assert.deepEqual(normalizeGeminiInteractionsUsage({ total_input_tokens: 6, total_output_tokens: 4, total_tokens: 20, total_cached_tokens: 3, total_thought_tokens: 5, total_tool_use_tokens: 2 }), {
    inputTokens: 6, outputTokens: 4, totalTokens: 20, cachedInputTokens: 3, reasoningTokens: 5, toolUseTokens: 2
  });
  assert.equal(normalizeGeminiInteractionsUsage(undefined), null);
  assert.deepEqual(normalizeGeminiInteractionsUsage({ total_input_tokens: 6, total_output_tokens: 4 }), {
    inputTokens: 6, outputTokens: 4, totalTokens: null
  });
  const error = normalizeProviderError(Object.assign(new Error('secret response body'), {
    code: 'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_HTTP', status: 429
  }), 'openai-chat-completions');
  assert.deepEqual(error, {
    protocol: 'openai-chat-completions',
    category: 'rate_limited',
    code: 'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_HTTP',
    httpStatus: 429
  });
  assert.equal(JSON.stringify(error).includes('secret response body'), false);
  assert.deepEqual(normalizeProviderError(Object.assign(new Error('blocked'), {
    code: 'ERR_VIRGOSCORPIO_HUB_AI_EXTERNAL_CONTENT_DISABLED', statusCode: 403
  }), 'openai-chat-completions'), {
    protocol: 'openai-chat-completions', category: 'policy',
    code: 'ERR_VIRGOSCORPIO_HUB_AI_EXTERNAL_CONTENT_DISABLED'
  });
});

test('OpenAI-compatible streaming adapter emits bounded text deltas and explicitly requested usage', async () => {
  let captured;
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"hello "}}]}\r\n\r\ndata: {"choices":[{"delta":{"content":"world"}}]}\r\n\r\ndata: {"choices":[],"usage":{"prompt_tokens":4,"completion_tokens":2,"total_tokens":6}}\r\n\r\ndata: [DONE]\r\n\r\n'));
      controller.close();
    }
  });
  const provider = createOpenAICompatibleProvider({
    baseUrl: 'https://gateway.example.invalid/v1', model: 'pinned-stream-model',
    streaming: true, includeStreamUsage: true,
    fetchImpl: async (url, options) => {
      captured = { url, options, body: JSON.parse(options.body) };
      return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
    }
  });
  const events = [];
  for await (const event of provider.generateStream({ system: 'rules', input: 'hello' })) events.push(event);
  assert.equal(captured.url, 'https://gateway.example.invalid/v1/chat/completions');
  assert.equal(captured.body.model, 'pinned-stream-model');
  assert.equal(captured.body.stream, true);
  assert.deepEqual(captured.body.stream_options, { include_usage: true });
  assert.deepEqual(events, [
    { type: 'text_delta', text: 'hello ' },
    { type: 'text_delta', text: 'world' },
    { type: 'usage', usage: { inputTokens: 4, outputTokens: 2, totalTokens: 6 } }
  ]);
});

test('OpenAI-compatible streaming remains unavailable unless explicitly enabled', () => {
  const provider = createOpenAICompatibleProvider({
    baseUrl: 'http://127.0.0.1:8000/v1', model: 'pinned-local-model'
  });
  assert.equal(provider.generateStream, undefined);
});

test('provider SSE transport rejects malformed, oversized, and incomplete streams without exposing payloads', async () => {
  const { postEventStream } = require('../packages/ai/src/providers/utils');
  const responseFor = value => new Response(value, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  await assert.rejects(async () => {
    for await (const _event of postEventStream('http://127.0.0.1:8000/v1/chat/completions', {}, {}, 1000, {
      fetchImpl: async () => responseFor('data: {not-json}\n\ndata: [DONE]\n\n')
    })) { /* consume */ }
  }, { code: 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_INVALID' });
  await assert.rejects(async () => {
    for await (const _event of postEventStream('http://127.0.0.1:8000/v1/chat/completions', {}, {}, 1000, {
      maxResponseBytes: 8, fetchImpl: async () => responseFor('data: [DONE]\n\n')
    })) { /* consume */ }
  }, { code: 'ERR_VIRGOSCORPIO_HUB_AI_OUTPUT_LIMIT' });
  await assert.rejects(async () => {
    for await (const _event of postEventStream('http://127.0.0.1:8000/v1/chat/completions', {}, {}, 1000, {
      fetchImpl: async () => responseFor('data: {"choices":[]}\n\n')
    })) { /* consume */ }
  }, { code: 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_INCOMPLETE' });
});
test('provider SSE transport enforces actual bytes when Content-Length is understated', async () => {
  const { postEventStream } = require('../packages/ai/src/providers/utils');
  let calls = 0;
  let requestOptions;
  let emitted = false;
  let resolveCancelled;
  const cancelled = new Promise(resolve => { resolveCancelled = resolve; });
  const body = new ReadableStream({
    pull(controller) {
      if (emitted) return;
      emitted = true;
      controller.enqueue(new TextEncoder().encode('data: [DONE]\n\n'));
    },
    cancel(reason) {
      resolveCancelled(reason);
    }
  });
  const streamingResponse = new Response(body, {
    status: 200,
    headers: {
      'content-type': 'text/event-stream',
      'content-length': '1'
    }
  });

  await assert.rejects(async () => {
    for await (const _event of postEventStream(
      'http://127.0.0.1:8000/v1/chat/completions',
      {},
      {},
      1_000,
      {
        maxResponseBytes: 8,
        fetchImpl: async (_url, options) => {
          calls += 1;
          requestOptions = options;
          return streamingResponse;
        }
      }
    )) { /* consume */ }
  }, { code: 'ERR_VIRGOSCORPIO_HUB_AI_OUTPUT_LIMIT' });

  await cancelled;
  assert.equal(calls, 1, 'an understated Content-Length must not enable stream replay');
  assert.equal(streamingResponse.headers.get('content-length'), '1');
  assert.equal(requestOptions.method, 'POST');
  assert.equal(requestOptions.redirect, 'error');
  assert.equal(requestOptions.headers.accept, 'text/event-stream');
  assert.equal(requestOptions.headers['idempotency-key'], undefined);
  assert.equal(streamingResponse.bodyUsed, true);
});

test('provider SSE transport preserves caller cancellation during stream setup', async () => {
  const { postEventStream } = require('../packages/ai/src/providers/utils');
  const controller = new AbortController();
  const iterator = postEventStream('http://127.0.0.1:8000/v1/chat/completions', {}, {}, 1000, {
    signal: controller.signal,
    fetchImpl: async (_url, options) => new Promise((_resolve, reject) => {
      options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true });
    })
  });
  const pending = iterator.next();
  controller.abort(new Error('caller disconnected'));
  await assert.rejects(pending, { code: 'ERR_VIRGOSCORPIO_HUB_AI_CANCELLED' });
});

test('provider SSE transport preserves caller cancellation while an open response body is pending', async () => {
  const { postEventStream } = require('../packages/ai/src/providers/utils');
  const controller = new AbortController();
  let calls = 0;
  let requestOptions;
  let resolveBodyReadStarted;
  const bodyReadStarted = new Promise(resolve => { resolveBodyReadStarted = resolve; });
  let pullStarted = false;
  let abortObserved = false;

  const fetchImpl = async (_url, options) => {
    calls += 1;
    requestOptions = options;
    const body = new ReadableStream({
      start(streamController) {
        options.signal.addEventListener('abort', () => {
          abortObserved = true;
          streamController.error(new Error('private SSE caller abort'));
        }, { once: true });
      },
      pull() {
        if (pullStarted) return;
        pullStarted = true;
        resolveBodyReadStarted();
      }
    });
    return new Response(body, {
      status: 200,
      headers: { 'content-type': 'text/event-stream' }
    });
  };

  const iterator = postEventStream(
    'http://127.0.0.1:8000/v1/chat/completions',
    {},
    {},
    1_000,
    { signal: controller.signal, fetchImpl }
  );
  const pending = iterator.next();
  await bodyReadStarted;
  controller.abort(new Error('private caller disconnect'));

  await assert.rejects(pending, {
    code: 'ERR_VIRGOSCORPIO_HUB_AI_CANCELLED',
    statusCode: 499
  });
  assert.equal(abortObserved, true);
  assert.equal(calls, 1, 'caller cancellation during body reading must not retry or replay');
  assert.equal(requestOptions.signal.aborted, true);
  assert.equal(requestOptions.method, 'POST');
  assert.equal(requestOptions.redirect, 'error');
  assert.equal(requestOptions.headers.accept, 'text/event-stream');
  assert.equal(requestOptions.headers['idempotency-key'], undefined);
});

test('provider SSE transport preserves fragmented UTF-8 and CR-only event boundaries', async () => {
  const { postEventStream } = require('../packages/ai/src/providers/utils');
  const bytes = new TextEncoder().encode('data: {"text":"café 🌍"}\r\rdata: [DONE]\r\r');
  const splitAt = bytes.findIndex(byte => byte === 0xf0) + 2;
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(bytes.slice(0, splitAt));
      controller.enqueue(bytes.slice(splitAt));
      controller.close();
    }
  });
  const events = [];
  for await (const event of postEventStream('http://127.0.0.1:8000/v1/chat/completions', {}, {}, 1000, {
    fetchImpl: async () => new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } })
  })) events.push(event);
  assert.deepEqual(events, [{ text: 'café 🌍' }]);
});

test('provider SSE consumer cancellation aborts and releases its underlying stream', async () => {
  const { postEventStream } = require('../packages/ai/src/providers/utils');
  let cancelled = false;
  let transportSignal;
  const stream = new ReadableStream({
    start(controller) { controller.enqueue(new TextEncoder().encode('data: {"delta":"first"}\n\n')); },
    cancel() { cancelled = true; }
  });
  const iterator = postEventStream('http://127.0.0.1:8000/v1/chat/completions', {}, {}, 1000, {
    fetchImpl: async (_url, options) => {
      transportSignal = options.signal;
      return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
    }
  });
  assert.deepEqual(await iterator.next(), { value: { delta: 'first' }, done: false });
  await iterator.return();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(transportSignal.aborted, true);
  assert.equal(cancelled, true);
});

test('OpenAI-compatible streaming options reject implicit or contradictory declarations', () => {
  assert.throws(() => createOpenAICompatibleProvider({
    baseUrl: 'http://127.0.0.1:8000/v1', model: 'pinned-local-model', streaming: 'true'
  }), { code: 'ERR_VIRGOSCORPIO_HUB_AI_CONFIG' });
  assert.throws(() => createOpenAICompatibleProvider({
    baseUrl: 'http://127.0.0.1:8000/v1', model: 'pinned-local-model', includeStreamUsage: true
  }), { code: 'ERR_VIRGOSCORPIO_HUB_AI_CONFIG' });
});

test('provider SSE transport rejects invalid UTF-8 without returning payload bytes', async () => {
  const { postEventStream } = require('../packages/ai/src/providers/utils');
  const invalid = new Uint8Array([100, 97, 116, 97, 58, 32, 0xff, 10, 10]);
  const stream = new ReadableStream({ start(controller) { controller.enqueue(invalid); controller.close(); } });
  await assert.rejects(async () => {
    for await (const _event of postEventStream('http://127.0.0.1:8000/v1/chat/completions', {}, {}, 1000, {
      fetchImpl: async () => new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } })
    })) { /* consume */ }
  }, { code: 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_INVALID' });
});

test('OpenAI-compatible streaming fails closed on tool calls and truncated completions', async () => {
  const createStreamProvider = event => createOpenAICompatibleProvider({
    baseUrl: 'http://127.0.0.1:8000/v1', model: 'pinned-local-model', streaming: true,
    fetchImpl: async () => new Response(`data: ${JSON.stringify(event)}\n\ndata: [DONE]\n\n`, {
      status: 200, headers: { 'content-type': 'text/event-stream' }
    })
  });
  await assert.rejects(async () => {
    for await (const _event of createStreamProvider({
      choices: [{ delta: { tool_calls: [{ index: 0 }] } }]
    }).generateStream({ system: 'rules', input: 'hello' })) { /* consume */ }
  }, { code: 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_UNSUPPORTED' });
  await assert.rejects(async () => {
    for await (const _event of createStreamProvider({
      choices: [{ delta: { content: 'partial' }, finish_reason: 'length' }]
    }).generateStream({ system: 'rules', input: 'hello' })) { /* consume */ }
  }, { code: 'ERR_VIRGOSCORPIO_HUB_AI_OUTPUT_LIMIT' });
});

test('provider SSE transport rejects non-event-stream responses without parsing their bodies', async () => {
  const { postEventStream } = require('../packages/ai/src/providers/utils');
  await assert.rejects(async () => {
    for await (const _event of postEventStream('http://127.0.0.1:8000/v1/chat/completions', {}, {}, 1000, {
      fetchImpl: async () => new Response('{"error":"private provider details"}', {
        status: 200, headers: { 'content-type': 'application/json' }
      })
    })) { /* consume */ }
  }, { code: 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_UNSUPPORTED' });
});

test('provider SSE transport cancels response bodies on early HTTP and content-type rejection', async t => {
  const { postEventStream } = require('../packages/ai/src/providers/utils');

  async function assertCancelledResponse({ status, contentType, expectedCode, expectedStatus }) {
    let calls = 0;
    let requestOptions;
    let cancelObserved = false;
    let resolveCancelled;
    const cancelled = new Promise(resolve => { resolveCancelled = resolve; });
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('private provider error body'));
      },
      cancel() {
        cancelObserved = true;
        resolveCancelled();
      }
    });
    const response = new Response(body, {
      status,
      headers: { 'content-type': contentType }
    });

    await assert.rejects(async () => {
      for await (const _event of postEventStream(
        'http://127.0.0.1:8000/v1/chat/completions',
        {},
        {},
        1_000,
        {
          fetchImpl: async (_url, options) => {
            calls += 1;
            requestOptions = options;
            return response;
          }
        }
      )) { /* consume */ }
    }, error => {
      assert.equal(error.code, expectedCode);
      if (expectedStatus !== undefined) assert.equal(error.status, expectedStatus);
      assert.doesNotMatch(error.message, /private provider error body/i);
      return true;
    });

    await cancelled;
    assert.equal(cancelObserved, true);
    assert.equal(calls, 1, 'early SSE rejection must not retry or replay');
    assert.equal(requestOptions.method, 'POST');
    assert.equal(requestOptions.redirect, 'error');
    assert.equal(requestOptions.headers.accept, 'text/event-stream');
    assert.equal(requestOptions.headers['idempotency-key'], undefined);
  }

  await t.test('non-2xx provider response cancels the body before returning the HTTP error', async () => {
    await assertCancelledResponse({
      status: 429,
      contentType: 'application/json',
      expectedCode: 'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_HTTP',
      expectedStatus: 429
    });
  });

  await t.test('wrong content type cancels the body before returning the stream error', async () => {
    await assertCancelledResponse({
      status: 200,
      contentType: 'application/json',
      expectedCode: 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_UNSUPPORTED'
    });
  });
});

test('provider SSE transport enforces its request timeout while waiting for headers', async () => {
  const { postEventStream } = require('../packages/ai/src/providers/utils');
  await assert.rejects(async () => {
    for await (const _event of postEventStream('http://127.0.0.1:8000/v1/chat/completions', {}, {}, 10, {
      fetchImpl: async (_url, options) => new Promise((_resolve, reject) => {
        options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true });
      })
    })) { /* consume */ }
  }, { code: 'ERR_VIRGOSCORPIO_HUB_AI_TIMEOUT' });
});


test('provider SSE transport enforces its request timeout while reading an open response body', async () => {
  const { postEventStream } = require('../packages/ai/src/providers/utils');
  let calls = 0;
  let requestOptions;
  let resolveBodyReadStarted;
  const bodyReadStarted = new Promise(resolve => { resolveBodyReadStarted = resolve; });
  let pullStarted = false;

  const fetchImpl = async (_url, options) => {
    calls += 1;
    requestOptions = options;
    const body = new ReadableStream({
      start(controller) {
        options.signal.addEventListener('abort', () => {
          controller.error(new Error('private SSE body aborted'));
        }, { once: true });
      },
      pull() {
        if (pullStarted) return;
        pullStarted = true;
        resolveBodyReadStarted();
      }
    });
    return new Response(body, {
      status: 200,
      headers: { 'content-type': 'text/event-stream' }
    });
  };

  const pending = (async () => {
    for await (const _event of postEventStream(
      'http://127.0.0.1:8000/v1/chat/completions',
      {},
      {},
      25,
      { fetchImpl }
    )) { /* consume */ }
  })();

  await bodyReadStarted;
  await assert.rejects(pending, { code: 'ERR_VIRGOSCORPIO_HUB_AI_TIMEOUT' });
  assert.equal(calls, 1, 'a stream-body timeout must not retry or replay the request');
  assert.equal(requestOptions.signal.aborted, true);
  assert.equal(requestOptions.method, 'POST');
  assert.equal(requestOptions.redirect, 'error');
  assert.equal(requestOptions.headers.accept, 'text/event-stream');
  assert.equal(requestOptions.headers['idempotency-key'], undefined);
});

function nativeSseResponse(events) {
  const body = events.map(event => `data: ${JSON.stringify(event)}\n\n`).join('');
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

test('OpenAI Responses native streaming uses typed lifecycle events and reports only final opted-in usage', async () => {
  let captured;
  const provider = createOpenAIResponsesProvider({
    apiKey: 'openai-secret', baseUrl: 'https://example.invalid/v1', model: 'pinned-responses-model',
    streaming: true, includeStreamUsage: true,
    fetchImpl: async (url, options) => {
      captured = { url, options, body: JSON.parse(options.body) };
      return nativeSseResponse([
        { type: 'response.created', response: { id: 'resp_1' } },
        { type: 'response.output_item.added', item: { type: 'message' } },
        { type: 'response.output_text.delta', delta: 'hello ' },
        { type: 'response.output_text.delta', delta: 'world' },
        { type: 'response.completed', response: { status: 'completed', usage: { input_tokens: 5, output_tokens: 2, total_tokens: 7 } } }
      ]);
    }
  });
  const events = [];
  for await (const event of provider.generateStream({ system: 'rules', input: 'hello', maxOutputTokens: 123 })) events.push(event);
  assert.equal(captured.url, 'https://example.invalid/v1/responses');
  assert.equal(captured.options.headers.authorization, 'Bearer openai-secret');
  assert.equal(captured.body.stream, true);
  assert.equal(captured.body.store, false);
  assert.equal(captured.body.max_output_tokens, 123);
  assert.deepEqual(events, [
    { type: 'text_delta', text: 'hello ' },
    { type: 'text_delta', text: 'world' },
    { type: 'usage', usage: { inputTokens: 5, outputTokens: 2, totalTokens: 7 } }
  ]);
});

test('OpenAI Responses native streaming is opt-in and rejects tools or incomplete terminal states', async () => {
  const disabled = createOpenAIResponsesProvider({ apiKey: 'key', model: 'pinned' });
  assert.equal(disabled.generateStream, undefined);
  const make = events => createOpenAIResponsesProvider({
    apiKey: 'key', baseUrl: 'https://example.invalid/v1', model: 'pinned', streaming: true,
    fetchImpl: async () => nativeSseResponse(events)
  });
  await assert.rejects(async () => {
    for await (const _event of make([
      { type: 'response.output_item.added', item: { type: 'function_call' } },
      { type: 'response.completed', response: { status: 'completed' } }
    ]).generateStream({ system: 'rules', input: 'hi' })) { /* consume */ }
  }, { code: 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_UNSUPPORTED' });
  await assert.rejects(async () => {
    for await (const _event of make([
      { type: 'response.output_text.delta', delta: 'partial' },
      { type: 'response.incomplete', response: { status: 'incomplete' } }
    ]).generateStream({ system: 'rules', input: 'hi' })) { /* consume */ }
  }, { code: 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_INCOMPLETE' });
});

test('Anthropic Messages native streaming handles text blocks and cumulative usage without exposing tool or thinking deltas', async () => {
  let captured;
  const provider = createAnthropicProvider({
    apiKey: 'anthropic-secret', baseUrl: 'https://example.invalid/v1', model: 'pinned-claude-model',
    streaming: true, includeStreamUsage: true,
    fetchImpl: async (url, options) => {
      captured = { url, options, body: JSON.parse(options.body) };
      return nativeSseResponse([
        { type: 'message_start', message: { usage: { input_tokens: 4, cache_read_input_tokens: 2 } } },
        { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
        { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'hello' } },
        { type: 'content_block_stop', index: 0 },
        { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 3 } },
        { type: 'message_stop' }
      ]);
    }
  });
  const events = [];
  for await (const event of provider.generateStream({ system: 'rules', input: 'hi', maxOutputTokens: 99 })) events.push(event);
  assert.equal(captured.url, 'https://example.invalid/v1/messages');
  assert.equal(captured.options.headers['x-api-key'], 'anthropic-secret');
  assert.equal(captured.options.headers['anthropic-version'], '2023-06-01');
  assert.equal(captured.body.stream, true);
  assert.equal(captured.body.max_tokens, 99);
  assert.deepEqual(events, [
    { type: 'text_delta', text: 'hello' },
    { type: 'usage', usage: { inputTokens: 6, outputTokens: 3, totalTokens: 9, cachedInputTokens: 2 } }
  ]);
});

test('Anthropic Messages native streaming rejects tool blocks, max-token truncation, and missing message_stop', async () => {
  const make = events => createAnthropicProvider({
    apiKey: 'key', baseUrl: 'https://example.invalid/v1', model: 'pinned', streaming: true,
    fetchImpl: async () => nativeSseResponse(events)
  });
  await assert.rejects(async () => {
    for await (const _event of make([
      { type: 'message_start', message: { usage: { input_tokens: 1 } } },
      { type: 'content_block_start', index: 0, content_block: { type: 'tool_use' } },
      { type: 'message_stop' }
    ]).generateStream({ system: 'rules', input: 'hi' })) { /* consume */ }
  }, { code: 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_UNSUPPORTED' });
  await assert.rejects(async () => {
    for await (const _event of make([
      { type: 'message_start', message: { usage: { input_tokens: 1 } } },
      { type: 'message_delta', delta: { stop_reason: 'max_tokens' }, usage: { output_tokens: 2 } },
      { type: 'message_stop' }
    ]).generateStream({ system: 'rules', input: 'hi' })) { /* consume */ }
  }, { code: 'ERR_VIRGOSCORPIO_HUB_AI_OUTPUT_LIMIT' });
  await assert.rejects(async () => {
    for await (const _event of make([
      { type: 'message_start', message: { usage: { input_tokens: 1 } } },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'partial' } }
    ]).generateStream({ system: 'rules', input: 'hi' })) { /* consume */ }
  }, { code: 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_INCOMPLETE' });
});

test('Gemini Interactions native streaming maps model text deltas and provider-reported completion usage', async () => {
  let captured;
  const provider = createGeminiProvider({
    apiKey: 'gemini-secret', baseUrl: 'https://example.invalid/v1beta', model: 'pinned-gemini-model',
    streaming: true, includeStreamUsage: true,
    fetchImpl: async (url, options) => {
      captured = { url, options, body: JSON.parse(options.body) };
      return nativeSseResponse([
        { event_type: 'interaction.created', interaction: { id: 'int_1', status: 'in_progress' } },
        { event_type: 'step.start', index: 0, step: { type: 'model_output' } },
        { event_type: 'step.delta', index: 0, delta: { type: 'text', text: 'hello ' } },
        { event_type: 'step.delta', index: 0, delta: { type: 'text', text: 'world' } },
        { event_type: 'step.stop', index: 0 },
        { event_type: 'interaction.completed', interaction: { status: 'completed', usage: { total_input_tokens: 5, total_output_tokens: 3, total_tokens: 12, total_cached_tokens: 1 } } }
      ]);
    }
  });
  const events = [];
  for await (const event of provider.generateStream({ system: 'rules', input: 'hi', maxOutputTokens: 77, schemaName: 'answer', schema })) events.push(event);
  assert.equal(captured.url, 'https://example.invalid/v1beta/interactions');
  assert.equal(captured.options.headers['x-goog-api-key'], 'gemini-secret');
  assert.equal(captured.body.stream, true);
  assert.equal(captured.body.store, false);
  assert.equal(captured.body.generation_config.max_output_tokens, 77);
  assert.deepEqual(captured.body.response_format, { type: 'text', mime_type: 'application/json', schema });
  assert.deepEqual(events, [
    { type: 'text_delta', text: 'hello ' },
    { type: 'text_delta', text: 'world' },
    { type: 'usage', usage: { inputTokens: 5, outputTokens: 3, totalTokens: 12, cachedInputTokens: 1 } }
  ]);
});

test('Gemini Interactions native streaming is opt-in, skips thought summaries, and rejects tool/image steps', async () => {
  const disabled = createGeminiProvider({ apiKey: 'key', model: 'pinned' });
  assert.equal(disabled.generateStream, undefined);
  const make = events => createGeminiProvider({
    apiKey: 'key', baseUrl: 'https://example.invalid/v1beta', model: 'pinned', streaming: true,
    fetchImpl: async () => nativeSseResponse(events)
  });
  await assert.rejects(async () => {
    for await (const _event of make([
      { event_type: 'step.start', index: 0, step: { type: 'function_call' } },
      { event_type: 'interaction.completed', interaction: { status: 'completed' } }
    ]).generateStream({ system: 'rules', input: 'hi' })) { /* consume */ }
  }, { code: 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_UNSUPPORTED' });
  const thoughtEvents = [];
  for await (const event of make([
    { event_type: 'step.start', index: 0, step: { type: 'thought' } },
    { event_type: 'step.delta', index: 0, delta: { type: 'thought_summary', content: { type: 'text', text: 'private summary' } } },
    { event_type: 'step.start', index: 1, step: { type: 'model_output' } },
    { event_type: 'step.delta', index: 1, delta: { type: 'text', text: 'visible' } },
    { event_type: 'interaction.completed', interaction: { status: 'completed' } }
  ]).generateStream({ system: 'rules', input: 'hi' })) thoughtEvents.push(event);
  assert.deepEqual(thoughtEvents, [{ type: 'text_delta', text: 'visible' }]);
});
