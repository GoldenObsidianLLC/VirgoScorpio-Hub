'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createOpenAIResponsesProvider } = require('../packages/ai/src/providers/openai-responses');
const { createOpenAICompatibleProvider } = require('../packages/ai/src/providers/openai-compatible');
const { createAnthropicProvider } = require('../packages/ai/src/providers/anthropic');
const { createGeminiProvider } = require('../packages/ai/src/providers/gemini');
const { postJson, normalizeProviderError } = require('../packages/ai/src/providers/utils');
const { startFakeProviderServer, startAbortAwareProviderServer, sendJson, sendRaw, sendSse } = require('./helpers/provider-adapter-contract');

const MODEL = 'deployment-pinned-model:2026-12';
const TEXT = '{"text":"café 🌍"}';
const SYSTEM = 'private system instructions';
const INPUT = 'private user prompt';

const ADAPTERS = [
  {
    id: 'openai-responses',
    protocol: 'openai-responses',
    path: '/v1/responses',
    authHeader: 'authorization',
    authValue: 'Bearer openai-responses-test-secret',
    create: (baseUrl, options = {}) => createOpenAIResponsesProvider({
      apiKey: 'openai-responses-test-secret', baseUrl, model: MODEL,
      timeoutMs: options.timeoutMs ?? 1_000,
      streaming: options.streaming ?? false,
      includeStreamUsage: options.includeStreamUsage ?? false
    }),
    outputLimit: body => body.max_output_tokens,
    response: {
      output_text: TEXT,
      usage: { input_tokens: 5, output_tokens: 2, total_tokens: 7,
        input_tokens_details: { cached_tokens: 1 }, output_tokens_details: { reasoning_tokens: 1 } }
    },
    expectedUsage: { inputTokens: 5, outputTokens: 2, totalTokens: 7, cachedInputTokens: 1, reasoningTokens: 1 },
    streamEvents: [
      { type: 'response.created', response: { id: 'resp_contract' } },
      { type: 'response.output_item.added', item: { type: 'message' } },
      { type: 'response.output_text.delta', delta: TEXT },
      { type: 'response.completed', response: { status: 'completed', usage: {
        input_tokens: 5, output_tokens: 2, total_tokens: 7,
        input_tokens_details: { cached_tokens: 1 }, output_tokens_details: { reasoning_tokens: 1 }
      } } }
    ],
    failureEvents: [{ type: 'response.incomplete', response: { status: 'incomplete' } }],
    failureCode: 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_INCOMPLETE'
  },
  {
    id: 'openai-compatible',
    protocol: 'openai-chat-completions',
    path: '/v1/chat/completions',
    authHeader: 'authorization',
    authValue: 'Bearer openai-compatible-test-secret',
    create: (baseUrl, options = {}) => createOpenAICompatibleProvider({
      apiKey: 'openai-compatible-test-secret', baseUrl, model: MODEL,
      timeoutMs: options.timeoutMs ?? 1_000,
      streaming: options.streaming ?? false,
      includeStreamUsage: options.includeStreamUsage ?? false
    }),
    outputLimit: body => body.max_tokens,
    response: {
      choices: [{ message: { content: TEXT } }],
      usage: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7,
        prompt_tokens_details: { cached_tokens: 1 }, completion_tokens_details: { reasoning_tokens: 1 } }
    },
    expectedUsage: { inputTokens: 5, outputTokens: 2, totalTokens: 7, cachedInputTokens: 1, reasoningTokens: 1 },
    streamEvents: [
      { choices: [{ delta: { content: TEXT } }] },
      { choices: [], usage: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7,
        prompt_tokens_details: { cached_tokens: 1 }, completion_tokens_details: { reasoning_tokens: 1 } } },
      '[DONE]'
    ],
    failureEvents: [
      { choices: [{ delta: { content: 'partial' }, finish_reason: 'length' }] },
      '[DONE]'
    ],
    failureCode: 'ERR_VIRGOSCORPIO_HUB_AI_OUTPUT_LIMIT'
  },
  {
    id: 'anthropic-messages',
    protocol: 'anthropic-messages',
    path: '/v1/messages',
    authHeader: 'x-api-key',
    authValue: 'anthropic-test-secret',
    create: (baseUrl, options = {}) => createAnthropicProvider({
      apiKey: 'anthropic-test-secret', baseUrl, model: MODEL,
      timeoutMs: options.timeoutMs ?? 1_000,
      streaming: options.streaming ?? false,
      includeStreamUsage: options.includeStreamUsage ?? false
    }),
    outputLimit: body => body.max_tokens,
    response: {
      content: [{ type: 'text', text: TEXT }],
      usage: { input_tokens: 4, cache_read_input_tokens: 1, output_tokens: 2 }
    },
    expectedUsage: { inputTokens: 5, outputTokens: 2, totalTokens: 7, cachedInputTokens: 1 },
    streamEvents: [
      { type: 'message_start', message: { usage: { input_tokens: 4, cache_read_input_tokens: 1 } } },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: TEXT } },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 2 } },
      { type: 'message_stop' }
    ],
    failureEvents: [
      { type: 'message_start', message: { usage: { input_tokens: 4 } } },
      { type: 'message_delta', delta: { stop_reason: 'max_tokens' }, usage: { output_tokens: 2 } }
    ],
    failureCode: 'ERR_VIRGOSCORPIO_HUB_AI_OUTPUT_LIMIT'
  },
  {
    id: 'gemini-interactions',
    protocol: 'gemini-interactions',
    path: '/v1/interactions',
    authHeader: 'x-goog-api-key',
    authValue: 'gemini-test-secret',
    create: (baseUrl, options = {}) => createGeminiProvider({
      apiKey: 'gemini-test-secret', baseUrl, model: MODEL,
      timeoutMs: options.timeoutMs ?? 1_000,
      streaming: options.streaming ?? false,
      includeStreamUsage: options.includeStreamUsage ?? false
    }),
    outputLimit: body => body.generation_config.max_output_tokens,
    response: {
      output_text: TEXT,
      usage: { total_input_tokens: 5, total_output_tokens: 2, total_tokens: 7,
        total_cached_tokens: 1, total_thought_tokens: 1, total_tool_use_tokens: 2 }
    },
    expectedUsage: { inputTokens: 5, outputTokens: 2, totalTokens: 7,
      cachedInputTokens: 1, reasoningTokens: 1, toolUseTokens: 2 },
    streamEvents: [
      { event_type: 'step.start', step: { type: 'model_output' } },
      { event_type: 'step.delta', delta: { type: 'text', text: TEXT } },
      { event_type: 'interaction.completed', interaction: { status: 'completed', usage: {
        total_input_tokens: 5, total_output_tokens: 2, total_tokens: 7,
        total_cached_tokens: 1, total_thought_tokens: 1, total_tool_use_tokens: 2
      } } }
    ],
    failureEvents: [
      { event_type: 'interaction.completed', interaction: { status: 'failed' } }
    ],
    failureCode: 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_INCOMPLETE'
  }
];

test('OpenAI-compatible API-key auth uses only the configured api-key header', async () => {
  const server = await startFakeProviderServer(({ res }) => sendJson(res, {
    choices: [{ message: { content: TEXT } }]
  }));
  try {
    const provider = createOpenAICompatibleProvider({
      apiKey: 'azure-compatible-test-secret',
      authMode: 'api-key',
      baseUrl: server.baseUrl,
      model: MODEL,
      timeoutMs: 1_000
    });
    const result = await provider.generateWithMetadata({ system: SYSTEM, input: INPUT, maxOutputTokens: 77 });
    const request = server.requests[0];
    assert.equal(result.text, TEXT);
    assert.equal(request.headers['api-key'], 'azure-compatible-test-secret');
    assert.equal(request.headers.authorization, undefined);
    assert.equal(request.url.includes('secret'), false);
    assert.equal(request.body.model, MODEL);
    assert.equal(request.body.max_tokens, 77);
  } finally {
    await server.close();
  }
});

test('OpenAI-compatible default request stays within the bounded common shape and does not configure gateway routing', async () => {
  const server = await startFakeProviderServer(({ res }) => sendJson(res, {
    choices: [{ message: { content: TEXT } }]
  }));
  try {
    const provider = createOpenAICompatibleProvider({
      apiKey: 'compatible-shape-test-secret',
      baseUrl: server.baseUrl,
      model: MODEL,
      timeoutMs: 1_000
    });
    const result = await provider.generateWithMetadata({
      system: SYSTEM,
      input: INPUT,
      maxOutputTokens: 321
    });
    const request = server.requests[0];
    assert.equal(result.text, TEXT);
    assert.equal(server.requests.length, 1);
    assert.deepEqual(Object.keys(request.body).sort(), [
      'max_tokens', 'messages', 'model', 'temperature'
    ]);
    assert.deepEqual(request.body.messages, [
      { role: 'system', content: SYSTEM },
      { role: 'user', content: INPUT }
    ]);
    assert.equal(request.body.max_tokens, 321);
    assert.equal(request.body.provider, undefined);
    assert.equal(request.body.logprobs, undefined);
    assert.equal(request.body.logit_bias, undefined);
    assert.equal(request.body.top_logprobs, undefined);
    assert.equal(request.body.n, undefined);
    assert.equal(request.headers.authorization, 'Bearer compatible-shape-test-secret');
    assert.equal(JSON.stringify(request.body).includes('compatible-shape-test-secret'), false);
  } finally {
    await server.close();
  }
});
for (const adapter of ADAPTERS) {
  test(`${adapter.id} uses its exact HTTP, auth, model and output-limit contract`, async () => {
    const server = await startFakeProviderServer(({ res }) => sendJson(res, adapter.response));
    try {
      const provider = adapter.create(server.baseUrl);
      const result = await provider.generateWithMetadata({ system: SYSTEM, input: INPUT, maxOutputTokens: 321 });
      const request = server.requests[0];
      assert.equal(provider.model, MODEL);
      assert.equal(result.text, TEXT);
      assert.deepEqual(result.usage, adapter.expectedUsage);
      assert.equal(server.requests.length, 1);
      assert.equal(request.method, 'POST');
      assert.equal(request.url, adapter.path);
      assert.match(request.headers['content-type'], /^application\/json(?:\s*;|$)/i);
      assert.equal(request.headers[adapter.authHeader], adapter.authValue);
      assert.equal(request.headers['idempotency-key'], undefined);
      assert.equal(request.body.model, MODEL);
      assert.equal(adapter.outputLimit(request.body), 321);
      assert.equal(request.url.includes('secret'), false);
      assert.equal(JSON.stringify(request.body).includes('test-secret'), false);
      if (adapter.id === 'anthropic-messages') assert.equal(request.headers['anthropic-version'], '2023-06-01');
      if (adapter.id === 'openai-responses' || adapter.id === 'gemini-interactions') assert.equal(request.body.store, false);
    } finally {
      await server.close();
    }
  });

  test(`${adapter.id} streaming preserves UTF-8 framing and protocol usage`, async () => {
    const server = await startFakeProviderServer(({ res }) => sendSse(res, adapter.streamEvents, { splitUtf8: true }));
    try {
      const provider = adapter.create(server.baseUrl, { streaming: true, includeStreamUsage: true });
      const events = [];
      for await (const event of provider.generateStream({ system: SYSTEM, input: INPUT, maxOutputTokens: 111 })) events.push(event);
      const request = server.requests[0];
      assert.equal(request.method, 'POST');
      assert.equal(request.url, adapter.path);
      assert.equal(request.headers.accept, 'text/event-stream');
      assert.equal(request.headers[adapter.authHeader], adapter.authValue);
      assert.equal(request.headers['idempotency-key'], undefined);
      assert.equal(request.body.model, MODEL);
      assert.equal(request.body.stream, true);
      assert.equal(adapter.outputLimit(request.body), 111);
      assert.deepEqual(events, [
        { type: 'text_delta', text: TEXT },
        { type: 'usage', usage: adapter.expectedUsage }
      ]);
    } finally {
      await server.close();
    }
  });

  test(`${adapter.id} ignores Retry-After on provider HTTP 429 without exposing retry metadata`, async () => {
    const server = await startFakeProviderServer(({ res }) =>
      sendJson(res, { error: 'private provider response body' }, 429, { 'retry-after': '30' }));
    try {
      const provider = adapter.create(server.baseUrl);
      await assert.rejects(provider.generateWithMetadata({ system: SYSTEM, input: INPUT }), error => {
        assert.equal(error.code, 'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_HTTP');
        assert.equal(error.status, 429);
        assert.equal(error.retryAfter, undefined);
        assert.equal(error.retryAfterSeconds, undefined);
        assert.equal(error.retryAfterMs, undefined);
        assert.doesNotMatch(error.message, /private|secret|prompt|127\.0\.0\.1/i);
        const normalized = normalizeProviderError(error, adapter.protocol);
        assert.deepEqual(normalized, {
          protocol: adapter.protocol,
          category: 'rate_limited',
          code: 'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_HTTP',
          httpStatus: 429
        });
        assert.equal(Object.hasOwn(normalized, 'retryAfter'), false);
        assert.equal(Object.hasOwn(normalized, 'retryAfterSeconds'), false);
        assert.doesNotMatch(JSON.stringify(normalized), /private|secret|prompt|127\.0\.0\.1/i);
        return true;
      });
      assert.equal(server.requests.length, 1);
      assert.equal(server.requests[0].headers['idempotency-key'], undefined);
    } finally {
      await server.close();
    }
  });

  test(`${adapter.id} rejects redirects without following or retrying them`, async () => {
    const server = await startFakeProviderServer(({ res }) => {
      res.writeHead(302, { location: 'https://redirect.invalid/private-endpoint' });
      res.end();
    });
    try {
      const provider = adapter.create(server.baseUrl);
      await assert.rejects(provider.generateWithMetadata({ system: SYSTEM, input: INPUT }), {
        code: 'ERR_VIRGOSCORPIO_HUB_AI_TRANSPORT'
      });
      assert.equal(server.requests.length, 1);
    } finally {
      await server.close();
    }
  });

  test(`${adapter.id} distinguishes provider timeout from caller abort`, async () => {
    const timeoutServer = await startAbortAwareProviderServer();
    try {
      const provider = adapter.create(timeoutServer.baseUrl, { timeoutMs: 500 });
      const pending = provider.generateWithMetadata({ system: SYSTEM, input: INPUT });
      await timeoutServer.requestReceived;
      await assert.rejects(pending, {
        code: 'ERR_VIRGOSCORPIO_HUB_AI_TIMEOUT'
      });
      await timeoutServer.connectionClosed;
      assert.equal(timeoutServer.requests.length, 1);
      assert.equal(timeoutServer.requests[0].headers['idempotency-key'], undefined);
    } finally {
      await timeoutServer.close();
    }

    let requestReceived;
    const received = new Promise(resolve => { requestReceived = resolve; });
    const abortServer = await startFakeProviderServer(async ({ res }) => {
      requestReceived();
      await new Promise(resolve => res.once('close', resolve));
    });
    try {
      const provider = adapter.create(abortServer.baseUrl, { timeoutMs: 1_000 });
      const controller = new AbortController();
      const pending = provider.generateWithMetadata({
        system: SYSTEM, input: INPUT, signal: controller.signal
      });
      await received;
      controller.abort(new Error('caller disconnected'));
      await assert.rejects(pending, { code: 'ERR_VIRGOSCORPIO_HUB_AI_CANCELLED', statusCode: 499 });
      assert.equal(abortServer.requests.length, 1);
    } finally {
      await abortServer.close();
    }
  });

  test(`${adapter.id} rejects protocol-specific terminal stream failures`, async () => {
    const server = await startFakeProviderServer(({ res }) => sendSse(res, adapter.failureEvents));
    try {
      const provider = adapter.create(server.baseUrl, { streaming: true });
      await assert.rejects(async () => {
        for await (const _event of provider.generateStream({ system: SYSTEM, input: INPUT })) { /* consume */ }
      }, { code: adapter.failureCode });
    } finally {
      await server.close();
    }
  });
}

test('shared JSON transport bounds bytes before parsing and rejects malformed or non-JSON responses', async () => {
  const oversized = await startFakeProviderServer(({ res }) => sendJson(res, { output: 'x'.repeat(128) }));
  try {
    await assert.rejects(postJson(
      `${oversized.baseUrl}/transport`, {}, { prompt: INPUT }, 1_000,
      { maxResponseBytes: 64 }
    ), { code: 'ERR_VIRGOSCORPIO_HUB_AI_OUTPUT_LIMIT' });
  } finally { await oversized.close(); }

  const malformed = await startFakeProviderServer(({ res }) => sendRaw(res, '{not-json'));
  try {
    await assert.rejects(postJson(
      `${malformed.baseUrl}/transport`, {}, { prompt: INPUT }, 1_000
    ), { code: 'ERR_VIRGOSCORPIO_HUB_AI_RESPONSE_INVALID' });
  } finally { await malformed.close(); }

  const wrongContentType = await startFakeProviderServer(({ res }) =>
    sendRaw(res, 'private response', 200, { 'content-type': 'text/plain' }));
  try {
    await assert.rejects(postJson(
      `${wrongContentType.baseUrl}/transport`, {}, { prompt: INPUT }, 1_000
    ), { code: 'ERR_VIRGOSCORPIO_HUB_AI_RESPONSE_INVALID' });
  } finally { await wrongContentType.close(); }
});

test('stream transport normalizes a mid-response disconnect without exposing endpoint or payload', async () => {
  const server = await startFakeProviderServer(({ res }) => {
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' });
    res.write('data: {"choices":[{"delta":{"content":"partial"}}]}\r\n\r\n');
    setTimeout(() => res.destroy(), 10);
  });
  try {
    const provider = ADAPTERS.find(adapter => adapter.id === 'openai-compatible').create(
      server.baseUrl, { streaming: true }
    );
    await assert.rejects(async () => {
      for await (const _event of provider.generateStream({ system: SYSTEM, input: INPUT })) { /* consume */ }
    }, error => {
      assert.equal(error.code, 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_TRANSPORT');
      assert.doesNotMatch(error.message, /partial|secret|127\.0\.0\.1|redirect/i);
      return true;
    });
  } finally {
    await server.close();
  }
});
