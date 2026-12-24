'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createCohereProvider } = require('../packages/ai/src/providers/cohere');
const { normalizeCohereUsage } = require('../packages/ai/src/providers/utils');
const { createAIProviderFromProfile, listAIProviderAdapters } = require('../packages/ai/src/provider-factory');
function response(payload, status = 200) {
  return new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } });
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
test('Cohere registers as a credential-pinned profile with usage opt-in and no streaming', () => {
  const profile = {
    id: 'cohere-primary',
    adapter: 'cohere',
    model: 'deployment-pinned-cohere-model',
    baseUrl: 'https://api.cohere.com/v2',
    credentialEnv: 'COHERE_DEPLOYMENT_KEY',
    capabilities: { usage: true, streaming: false }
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