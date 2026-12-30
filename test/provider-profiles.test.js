'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseAIProviderDeploymentConfig } = require('../packages/ai/src/provider-profiles');

function config(profiles, routes) {
  return parseAIProviderDeploymentConfig({
    profilesJson: JSON.stringify(profiles),
    routesJson: JSON.stringify(routes)
  });
}

const mockProfile = { id: 'mock-local', adapter: 'mock', model: 'mock-v1' };
const compatibleProfile = {
  id: 'local-inference',
  adapter: 'openai-compatible',
  model: 'deployment-pinned-model',
  baseUrl: 'http://127.0.0.1:11434/v1'
};

test('deployment profiles resolve ordered candidates by task without exposing credential values', () => {
  const parsed = config([
    mockProfile,
    { ...compatibleProfile, credentialEnv: 'LOCAL_INFERENCE_API_KEY' }
  ], {
    page_draft: ['local-inference', 'mock-local'],
    content_assist: ['mock-local']
  });
  assert.deepEqual(parsed.getCandidates('page_draft').map(profile => profile.id), [
    'local-inference', 'mock-local'
  ]);
  assert.deepEqual(parsed.getCandidates('content_assist').map(profile => profile.id), ['mock-local']);
  assert.deepEqual(parsed.getCandidates('seo'), []);
  assert.equal(parsed.getCandidates('page_draft')[0].credentialEnv, 'LOCAL_INFERENCE_API_KEY');
  assert.equal(JSON.stringify(parsed.getCandidates('page_draft')).includes('secret'), false);
});

test('deployment profile configuration rejects missing configuration and malformed JSON', () => {
  assert.throws(() => parseAIProviderDeploymentConfig(), {
    code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG'
  });
  assert.throws(() => parseAIProviderDeploymentConfig({
    profilesJson: '{bad', routesJson: '{}'
  }), { code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG' });
});

test('deployment profiles reject unknown fields, adapters, and guessed model defaults', () => {
  assert.throws(() => config([{ ...mockProfile, endpoint: 'https://example.invalid' }], {}),
    { code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG' });
  assert.throws(() => config([{ ...mockProfile, credentialEnv: 'MOCK_SECRET' }], {}),
    { code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG' });
  assert.throws(() => config([{ id: 'unknown', adapter: 'unregistered', model: 'm1' }], {}),
    { code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG' });
  assert.throws(() => config([{ id: 'missing-model', adapter: 'mock' }], {}),
    { code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG' });
});

test('native provider profiles require a credential environment reference, not a credential value', () => {
  assert.throws(() => config([{
    id: 'anthropic-primary', adapter: 'anthropic', model: 'explicit-model'
  }], {}), { code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG' });
  assert.throws(() => config([{
    id: 'anthropic-primary', adapter: 'anthropic', model: 'explicit-model',
    credentialEnv: 'actual-secret-value!'
  }], {}), { code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG' });
  assert.doesNotThrow(() => config([{
    id: 'anthropic-primary', adapter: 'anthropic', model: 'explicit-model',
    credentialEnv: 'ANTHROPIC_API_KEY'
  }], {}));
  assert.throws(() => config([{
    id: 'reserved-reference', adapter: 'anthropic', model: 'explicit-model',
    credentialEnv: 'AI_PROVIDER_ENDPOINT_ALLOWLIST'
  }], {}), { code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG' });
});

test('deployment profiles reject unsafe endpoint syntax and embedded credentials', () => {
  for (const baseUrl of [
    'file:///tmp/model',
    'https://user:pass@example.invalid/v1',
    'https://example.invalid/v1?token=secret',
    'https://example.invalid/v1#fragment'
  ]) {
    assert.throws(() => config([{
      id: 'gateway', adapter: 'openai-compatible', model: 'pinned', baseUrl
    }], {}), { code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG' });
  }
});

test('deployment profile parser permits Cohere JSON Schema only as an explicit capability', () => {
  const parsed = config([{
    id: 'cohere-structured',
    adapter: 'cohere',
    model: 'command-a-plus-05-2026',
    credentialEnv: 'COHERE_API_KEY',
    capabilities: { jsonSchema: true }
  }], { page_draft: ['cohere-structured'] });
  assert.deepEqual(parsed.getCandidates('page_draft')[0].capabilities, {
    usage: false, jsonSchema: true, streaming: false
  });
  const conservative = config([{
    id: 'cohere-default',
    adapter: 'cohere',
    model: 'command-a-plus-05-2026',
    credentialEnv: 'COHERE_API_KEY'
  }], { page_draft: ['cohere-default'] });
  assert.deepEqual(conservative.getCandidates('page_draft')[0].capabilities, {
    usage: false, jsonSchema: false, streaming: false
  });
  assert.throws(() => config([{
    id: 'cohere-invalid',
    adapter: 'cohere',
    model: 'command-a-plus-05-2026',
    credentialEnv: 'COHERE_API_KEY',
    capabilities: { jsonSchema: 'true' }
  }], { page_draft: ['cohere-invalid'] }), { code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG' });
});

test('deployment routes reject unknown task types, missing profiles, duplicates, and excessive candidates', () => {
  assert.throws(() => config([mockProfile], { arbitrary_task: ['mock-local'] }),
    { code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG' });
  assert.throws(() => config([mockProfile], { page_draft: ['missing'] }),
    { code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG' });
  assert.throws(() => config([mockProfile], { page_draft: ['mock-local', 'mock-local'] }),
    { code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG' });
  assert.throws(() => config([mockProfile], { page_draft: Array(11).fill('mock-local') }),
    { code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG' });
});

test('deployment profiles enforce unique bounded identifiers and configuration size', () => {
  assert.throws(() => config([mockProfile, mockProfile], {}),
    { code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG' });
  assert.throws(() => parseAIProviderDeploymentConfig({
    profilesJson: ' '.repeat(64_001), routesJson: '{}'
  }), { code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG' });
});


test('profile factory binds only the referenced deployment secret and pins the configured model', () => {
  const { createAIProviderFromProfile } = require('../packages/ai/src/provider-factory');
  const provider = createAIProviderFromProfile({
    id: 'local-inference',
    adapter: 'openai-compatible',
    model: 'pinned-local-model',
    baseUrl: 'http://127.0.0.1:11434/v1',
    credentialEnv: 'LOCAL_INFERENCE_KEY'
  }, {
    LOCAL_INFERENCE_KEY: 'deployment-secret',
    AI_API_KEY: 'unrelated-legacy-secret',
    AI_MODEL: 'unrelated-model',
    AI_BASE_URL: 'https://unrelated.example/v1'
  });
  assert.equal(provider.name, 'openai-compatible');
  assert.equal(provider.model, 'pinned-local-model');
  assert.equal(provider.profileId, 'local-inference');
  assert.equal(provider.contractVersion, 1);
  assert.equal(Object.hasOwn(provider, 'apiKey'), false);
});

test('profile factory fails closed when the referenced secret is unavailable', () => {
  const { createAIProviderFromProfile } = require('../packages/ai/src/provider-factory');
  assert.throws(() => createAIProviderFromProfile({
    id: 'prototype-adapter', adapter: 'toString', model: 'pinned-model'
  }, {}), { code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG' });
  assert.throws(() => createAIProviderFromProfile({
    id: 'anthropic-primary',
    adapter: 'anthropic',
    model: 'pinned-model',
    credentialEnv: 'ANTHROPIC_DEPLOYMENT_KEY'
  }, {}), { code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG' });
});

test('profile factory does not inherit generic credentials into credential-free profiles', () => {
  const { createAIProviderFromProfile } = require('../packages/ai/src/provider-factory');
  const provider = createAIProviderFromProfile({
    id: 'local-inference',
    adapter: 'openai-compatible',
    model: 'pinned-local-model',
    baseUrl: 'http://127.0.0.1:11434/v1'
  }, { AI_API_KEY: 'must-not-be-inherited' });
  assert.equal(provider.name, 'openai-compatible');
  assert.equal(provider.model, 'pinned-local-model');
});

test('profile factory rejects credential-bearing or non-HTTP endpoints before provider creation', () => {
  const { createAIProviderFromProfile } = require('../packages/ai/src/provider-factory');
  for (const baseUrl of ['file:///tmp/model', 'https://user:pass@example.invalid/v1']) {
    assert.throws(() => createAIProviderFromProfile({
      id: 'anthropic-primary',
      adapter: 'anthropic',
      model: 'pinned-model',
      baseUrl,
      credentialEnv: 'ANTHROPIC_DEPLOYMENT_KEY'
    }, { ANTHROPIC_DEPLOYMENT_KEY: 'secret' }), {
      code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG'
    });
  }
});


test('profile factory requires exact origin allowlisting for non-loopback custom endpoints', () => {
  const { createAIProviderFromProfile } = require('../packages/ai/src/provider-factory');
  const profile = {
    id: 'approved-gateway',
    adapter: 'openai-compatible',
    model: 'deployment-pinned-model',
    baseUrl: 'https://gateway.example.invalid/v1',
    credentialEnv: 'GATEWAY_API_KEY'
  };
  assert.throws(() => createAIProviderFromProfile(profile, {
    GATEWAY_API_KEY: 'deployment-secret'
  }), { code: 'ERR_VIRGOSCORPIO_HUB_AI_ENDPOINT_NOT_ALLOWED' });

  const provider = createAIProviderFromProfile(profile, {
    GATEWAY_API_KEY: 'deployment-secret',
    AI_PROVIDER_ENDPOINT_ALLOWLIST: 'https://gateway.example.invalid'
  });
  assert.equal(provider.profileId, 'approved-gateway');
  assert.equal(provider.model, 'deployment-pinned-model');

  assert.throws(() => createAIProviderFromProfile(profile, {
    GATEWAY_API_KEY: 'deployment-secret',
    AI_PROVIDER_ENDPOINT_ALLOWLIST: 'https://other.example.invalid'
  }), { code: 'ERR_VIRGOSCORPIO_HUB_AI_ENDPOINT_NOT_ALLOWED' });
});

test('provider endpoint allowlist rejects paths, wildcards, duplicates, and malformed origins', () => {
  const { createAIProviderFromProfile } = require('../packages/ai/src/provider-factory');
  const profile = {
    id: 'approved-gateway',
    adapter: 'openai-compatible',
    model: 'deployment-pinned-model',
    baseUrl: 'https://gateway.example.invalid/v1'
  };
  for (const allowlist of [
    'https://gateway.example.invalid/v1',
    'https://*.example.invalid',
    'https://gateway.example.invalid,https://gateway.example.invalid:443',
    'https://user:pass@gateway.example.invalid',
    'file:///gateway.example.invalid'
  ]) {
    assert.throws(() => createAIProviderFromProfile(profile, {
      AI_PROVIDER_ENDPOINT_ALLOWLIST: allowlist
    }), { code: 'ERR_VIRGOSCORPIO_HUB_AI_ENDPOINT_ALLOWLIST_INVALID' });
  }
});

test('built-in provider origins and loopback model endpoints remain available without custom allowlist entries', () => {
  const { createAIProviderFromProfile } = require('../packages/ai/src/provider-factory');
  const anthropic = createAIProviderFromProfile({
    id: 'anthropic-primary',
    adapter: 'anthropic',
    model: 'pinned-anthropic-model',
    credentialEnv: 'ANTHROPIC_DEPLOYMENT_KEY'
  }, { ANTHROPIC_DEPLOYMENT_KEY: 'deployment-secret' });
  assert.equal(anthropic.name, 'anthropic');

  const local = createAIProviderFromProfile({
    id: 'local-inference',
    adapter: 'openai-compatible',
    model: 'local-pinned-model',
    baseUrl: 'http://127.0.0.1:11434/v1'
  }, {});
  assert.equal(local.name, 'openai-compatible');
});


test('credentialed remote HTTP provider profiles fail during startup even when the origin is allowlisted', () => {
  const { createAIProviderFromProfile } = require('../packages/ai/src/provider-factory');
  assert.throws(() => createAIProviderFromProfile({
    id: 'insecure-gateway',
    adapter: 'openai-compatible',
    model: 'deployment-pinned-model',
    baseUrl: 'http://gateway.example.invalid/v1',
    credentialEnv: 'GATEWAY_API_KEY'
  }, {
    GATEWAY_API_KEY: 'deployment-secret',
    AI_PROVIDER_ENDPOINT_ALLOWLIST: 'http://gateway.example.invalid'
  }), {
    code: 'ERR_VIRGOSCORPIO_HUB_AI_CONFIG',
    message: /must use HTTPS when provider credentials are configured/
  });
});

test('profile usage metadata is opt-in, normalized, and limited to supported adapter protocols', () => {
  const parsed = config([
    { id: 'chat', adapter: 'openai-compatible', model: 'pinned', baseUrl: 'http://127.0.0.1:8000/v1', capabilities: { usage: true } },
    { id: 'anthropic', adapter: 'anthropic', model: 'pinned', credentialEnv: 'ANTHROPIC_KEY' },
    { id: 'gemini', adapter: 'gemini', model: 'pinned', credentialEnv: 'GEMINI_API_KEY', capabilities: { usage: true } },
    mockProfile
  ], { page_draft: ['chat', 'anthropic', 'gemini', 'mock-local'] });
  assert.deepEqual(parsed.getCandidates('page_draft').map(profile => profile.capabilities), [
    { usage: true, jsonSchema: false, jsonSchemaStreaming: false, streaming: false }, { usage: false, streaming: false }, { usage: true, streaming: false }, { usage: false, streaming: false }
  ]);
  assert.throws(() => config([
    { ...mockProfile, capabilities: { usage: true } }
  ], {}), { code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG' });
  assert.throws(() => config([
    { ...mockProfile, capabilities: { streaming: true } }
  ], {}), { code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG' });
  assert.throws(() => config([
    { ...mockProfile, capabilities: { usage: 'yes' } }
  ], {}), { code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG' });
  const strict = config([
    { ...compatibleProfile, capabilities: { jsonSchema: true } }
  ], { page_draft: ['local-inference'] });
  assert.equal(strict.getCandidates('page_draft')[0].capabilities.jsonSchema, true);
  assert.throws(() => config([
    { ...mockProfile, capabilities: { jsonSchema: true } }
  ], {}), { code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG' });
  assert.throws(() => config([
    { ...compatibleProfile, capabilities: { jsonSchema: 'true' } }
  ], {}), { code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG' });
});


test('OpenAI-compatible profiles enable strict JSON Schema only after explicit opt-in', async () => {
  const { createAIProviderFromProfile } = require('../packages/ai/src/provider-factory');
  const originalFetch = global.fetch;
  let captured;
  global.fetch = async (url, options) => {
    captured = { url, body: JSON.parse(options.body) };
    return new Response(JSON.stringify({ choices: [{ message: { content: '{"text":"ok"}' } }] }), {
      status: 200, headers: { 'content-type': 'application/json' }
    });
  };
  const outputSchema = { type: 'object', additionalProperties: false, required: ['text'], properties: { text: { type: 'string' } } };
  try {
    const strict = createAIProviderFromProfile({
      id: 'strict-local', adapter: 'openai-compatible', model: 'pinned-local-model',
      baseUrl: 'http://127.0.0.1:8000/v1', capabilities: { jsonSchema: true }
    }, {});
    assert.equal(strict.capabilities.jsonSchema, true);
    assert.equal(await strict.generate({ system: 'rules', input: 'hello', schemaName: 'text_result', schema: outputSchema }), '{"text":"ok"}');
    assert.deepEqual(captured.body.response_format, {
      type: 'json_schema', json_schema: { name: 'text_result', strict: true, schema: outputSchema }
    });
    const conservative = createAIProviderFromProfile({
      id: 'default-local', adapter: 'openai-compatible', model: 'pinned-local-model',
      baseUrl: 'http://127.0.0.1:8000/v1'
    }, { OPENAI_COMPATIBLE_STRICT_JSON_SCHEMA: 'true' });
    assert.equal(conservative.capabilities.jsonSchema, false);
    await conservative.generate({ system: 'rules', input: 'hello', schemaName: 'text_result', schema: outputSchema });
    assert.deepEqual(captured.body.response_format, { type: 'json_object' });
    assert.throws(() => createAIProviderFromProfile({
      id: 'invalid-native', adapter: 'gemini', model: 'pinned-gemini',
      credentialEnv: 'GEMINI_API_KEY', capabilities: { jsonSchema: true }
    }, { GEMINI_API_KEY: 'deployment-secret' }), { code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG' });
  } finally {
    global.fetch = originalFetch;
  }
});

test('compatible profile auth modes are allowlisted and default to bearer', () => {
  const defaultProfile = config([
    compatibleProfile
  ], { page_draft: ['local-inference'] }).getCandidates('page_draft')[0];
  assert.equal(defaultProfile.authMode, 'bearer');
  const azureProfile = config([
    { ...compatibleProfile, authMode: 'api-key', credentialEnv: 'AZURE_OPENAI_API_KEY' }
  ], { page_draft: ['local-inference'] }).getCandidates('page_draft')[0];
  assert.equal(azureProfile.authMode, 'api-key');
  assert.throws(() => config([
    { ...compatibleProfile, authMode: 'custom' }
  ], {}), { code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG' });
  assert.throws(() => config([
    { ...mockProfile, authMode: 'api-key', credentialEnv: 'MOCK_API_KEY' }
  ], {}), { code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG' });
  assert.throws(() => config([
    { ...compatibleProfile, authMode: 'api-key' }
  ], {}), { code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG' });
});

test('profile auth mode selects only the configured credential header and overrides legacy env defaults', async () => {
  const { createAIProviderFromProfile, createAIProviderFromEnv } = require('../packages/ai/src/provider-factory');
  const originalFetch = global.fetch;
  let captured;
  const mockFetch = async (url, options) => {
    captured = { url, headers: options.headers };
    return new Response(JSON.stringify({ choices: [{ message: { content: '{"text":"ok"}' } }] }), {
      status: 200, headers: { 'content-type': 'application/json' }
    });
  };
  const baseProfile = {
    id: 'azure-openai', adapter: 'openai-compatible', model: 'deployment-name',
    baseUrl: 'https://azure.example.invalid/openai/v1', credentialEnv: 'AZURE_OPENAI_API_KEY'
  };
  const env = {
    AZURE_OPENAI_API_KEY: 'azure-secret',
    AI_PROVIDER_ENDPOINT_ALLOWLIST: 'https://azure.example.invalid',
    OPENAI_COMPATIBLE_AUTH_MODE: 'bearer'
  };
  try {
    global.fetch = mockFetch;
    assert.throws(() => createAIProviderFromProfile({
      id: 'invalid-native-auth', adapter: 'gemini', model: 'pinned-gemini',
      credentialEnv: 'GEMINI_API_KEY', authMode: 'api-key'
    }, { GEMINI_API_KEY: 'deployment-secret' }), { code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG' });
    assert.throws(() => createAIProviderFromProfile({ ...baseProfile, authMode: 'custom' }, env), { code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG' });
    assert.throws(() => createAIProviderFromProfile({
      id: 'missing-api-key-env', adapter: 'openai-compatible', model: 'deployment-name',
      baseUrl: 'https://azure.example.invalid/openai/v1', authMode: 'api-key'
    }, env), { code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG' });

    const apiKeyProvider = createAIProviderFromProfile({ ...baseProfile, authMode: 'api-key' }, env);
    await apiKeyProvider.generate({ system: 'rules', input: 'hello' });
    assert.equal(captured.headers['api-key'], 'azure-secret');
    assert.equal(captured.headers.authorization, undefined);

    const bearerProvider = createAIProviderFromProfile(baseProfile, {
      ...env, OPENAI_COMPATIBLE_AUTH_MODE: 'api-key'
    });
    await bearerProvider.generate({ system: 'rules', input: 'hello' });
    assert.equal(captured.headers.authorization, 'Bearer azure-secret');
    assert.equal(captured.headers['api-key'], undefined);

    const legacyProvider = createAIProviderFromEnv({
      AI_PROVIDER: 'openai-compatible', AI_MODEL: 'deployment-name',
      AI_BASE_URL: 'https://azure.example.invalid/openai/v1', AI_API_KEY: 'legacy-secret',
      AI_PROVIDER_ENDPOINT_ALLOWLIST: 'https://azure.example.invalid',
      OPENAI_COMPATIBLE_AUTH_MODE: 'api-key'
    });
    await legacyProvider.generate({ system: 'rules', input: 'hello' });
    assert.equal(captured.headers['api-key'], 'legacy-secret');
    assert.equal(captured.headers.authorization, undefined);
  } finally {
    global.fetch = originalFetch;
  }
});

test('profile factory enables reported usage only after explicit deployment declaration', () => {
  const { createAIProviderFromProfile } = require('../packages/ai/src/provider-factory');
  const profile = {
    id: 'local-inference',
    adapter: 'openai-compatible',
    model: 'pinned-model',
    baseUrl: 'http://127.0.0.1:8000/v1',
    capabilities: { usage: true }
  };
  const provider = createAIProviderFromProfile(profile, {});
  assert.equal(provider.capabilities.usage, true);
  assert.equal(provider.metadataCapabilities.usage, true);
  assert.equal(typeof provider.generateWithMetadata, 'function');
  const disabled = createAIProviderFromProfile({ ...profile, capabilities: { usage: false } }, {});
  assert.equal(disabled.capabilities.usage, false);
  const gemini = createAIProviderFromProfile({
    id: 'gemini-primary', adapter: 'gemini', model: 'deployment-pinned-gemini',
    credentialEnv: 'GEMINI_API_KEY', capabilities: { usage: true }
  }, { GEMINI_API_KEY: 'deployment-secret' });
  assert.equal(gemini.protocol, 'gemini-interactions');
  assert.equal(gemini.capabilities.usage, true);
  assert.equal(gemini.metadataCapabilities.usage, true);
  assert.equal(typeof gemini.generateWithMetadata, 'function');
  assert.throws(() => createAIProviderFromProfile({
    id: 'mock-local', adapter: 'mock', model: 'mock-v1', capabilities: { usage: true }
  }, {}), { code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG' });
});

test('DeepInfra stateless Responses profile binds only its declared token and reports usage', async () => {
  const { createAIProviderFromProfile } = require('../packages/ai/src/provider-factory');
  const originalFetch = global.fetch;
  const profile = {
    id: 'deepinfra-responses-primary',
    adapter: 'openai-responses',
    model: 'deepseek-ai/DeepSeek-V4.1-Flash-1017',
    baseUrl: 'https://api.deepinfra.com/v1/openai',
    credentialEnv: 'DEEPINFRA_API_KEY',
    capabilities: { usage: true }
  };
  const allowlist = 'https://api.deepinfra.com';
  let fetchCalls = 0;
  let captured;

  assert.throws(() => createAIProviderFromProfile({
    ...profile,
    credentialEnv: undefined
  }, {
    DEEPINFRA_API_KEY: 'must-not-replace-declared-reference',
    AI_PROVIDER_ENDPOINT_ALLOWLIST: allowlist
  }), { code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG' });

  assert.throws(() => createAIProviderFromProfile(profile, {
    OPENAI_API_KEY: 'unrelated-openai-secret',
    AI_API_KEY: 'unrelated-global-secret',
    AI_PROVIDER_ENDPOINT_ALLOWLIST: allowlist
  }), { code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG' });

  global.fetch = async (url, options) => {
    fetchCalls += 1;
    captured = { url: String(url), options, body: JSON.parse(options.body) };
    return new Response(JSON.stringify({
      id: 'resp-deepinfra-stateless',
      object: 'response',
      status: 'completed',
      model: 'deepseek-ai/DeepSeek-V4.1-Flash-1017',
      output_text: '{"text":"deepinfra-stateless"}',
      usage: {
        input_tokens: 18,
        input_tokens_details: { cached_tokens: 4 },
        output_tokens: 7,
        output_tokens_details: { reasoning_tokens: 2 },
        total_tokens: 25
      },
      store: false
    }), {
      status: 200,
      headers: { 'content-type': 'application/json; charset=utf-8' }
    });
  };

  try {
    const provider = createAIProviderFromProfile(profile, {
      DEEPINFRA_API_KEY: 'deepinfra-profile-secret',
      OPENAI_API_KEY: 'unrelated-openai-secret',
      AI_API_KEY: 'unrelated-global-secret',
      AI_PROVIDER_ENDPOINT_ALLOWLIST: allowlist
    });

    assert.equal(provider.profileId, 'deepinfra-responses-primary');
    assert.equal(provider.protocol, 'openai-responses');
    assert.equal(provider.model, 'deepseek-ai/DeepSeek-V4.1-Flash-1017');
    assert.equal(provider.apiKey, undefined);
    assert.equal(provider.capabilities.usage, true);
    assert.equal(provider.metadataCapabilities.usage, true);
    assert.equal(provider.capabilities.streaming, false);

    const result = await provider.generateWithMetadata({
      system: 'Keep the response self-contained and concise.',
      input: 'Return a short confirmation.',
      maxOutputTokens: 128
    });

    assert.equal(result.text, '{"text":"deepinfra-stateless"}');
    assert.deepEqual(result.usage, {
      inputTokens: 18,
      outputTokens: 7,
      totalTokens: 25,
      cachedInputTokens: 4,
      reasoningTokens: 2
    });
    assert.equal(fetchCalls, 1);
    assert.equal(captured.url, 'https://api.deepinfra.com/v1/openai/responses');
    assert.equal(captured.url.includes('deepinfra-profile-secret'), false);
    assert.equal(captured.options.method, 'POST');
    assert.equal(captured.options.redirect, 'error');
    assert.equal(captured.options.headers.authorization, 'Bearer deepinfra-profile-secret');
    assert.equal(captured.options.headers['api-key'], undefined);
    assert.equal(captured.options.headers['x-api-key'], undefined);
    assert.equal(captured.options.body.includes('deepinfra-profile-secret'), false);

    assert.equal(captured.body.model, 'deepseek-ai/DeepSeek-V4.1-Flash-1017');
    assert.equal(captured.body.store, false);
    assert.equal(captured.body.max_output_tokens, 128);
    assert.deepEqual(captured.body.input, [
      {
        role: 'system',
        content: [{ type: 'input_text', text: 'Keep the response self-contained and concise.' }]
      },
      {
        role: 'user',
        content: [{ type: 'input_text', text: 'Return a short confirmation.' }]
      }
    ]);
    assert.deepEqual(captured.body.text, { format: { type: 'text' } });
    for (const unsupportedField of [
      'previous_response_id', 'conversation', 'background', 'tools', 'stream', 'reasoning', 'include'
    ]) {
      assert.equal(captured.body[unsupportedField], undefined, unsupportedField);
    }
  } finally {
    global.fetch = originalFetch;
  }
});

test('Perplexity Agent API Responses alias profile binds its token and keeps MCP tools disabled', async () => {
  const { createAIProviderFromProfile } = require('../packages/ai/src/provider-factory');
  const originalFetch = global.fetch;
  const profile = {
    id: 'perplexity-agent-responses',
    adapter: 'openai-responses',
    model: 'openai/gpt-6.2-sol',
    baseUrl: 'https://api.perplexity.ai/v1',
    credentialEnv: 'PERPLEXITY_API_KEY',
    capabilities: { usage: true }
  };
  const allowlist = 'https://api.perplexity.ai';
  let fetchCalls = 0;
  let captured;

  assert.throws(() => createAIProviderFromProfile({
    ...profile,
    credentialEnv: undefined
  }, {
    PERPLEXITY_API_KEY: 'must-not-replace-declared-reference',
    AI_PROVIDER_ENDPOINT_ALLOWLIST: allowlist
  }), { code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG' });

  assert.throws(() => createAIProviderFromProfile(profile, {
    OPENAI_API_KEY: 'unrelated-openai-secret',
    AI_API_KEY: 'unrelated-global-secret',
    AI_PROVIDER_ENDPOINT_ALLOWLIST: allowlist
  }), { code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG' });

  global.fetch = async (url, options) => {
    fetchCalls += 1;
    captured = { url: String(url), options, body: JSON.parse(options.body) };
    return new Response(JSON.stringify({
      id: 'resp-perplexity-profile',
      object: 'response',
      status: 'completed',
      model: 'openai/gpt-6.2-sol',
      output_text: '{"text":"perplexity-responses-alias"}',
      usage: {
        input_tokens: 21,
        input_tokens_details: { cached_tokens: 5 },
        output_tokens: 8,
        output_tokens_details: { reasoning_tokens: 3 },
        total_tokens: 29,
        cost: { currency: 'USD', total_cost: 0.00042 }
      },
      store: false
    }), {
      status: 200,
      headers: { 'content-type': 'application/json; charset=utf-8' }
    });
  };

  try {
    const provider = createAIProviderFromProfile(profile, {
      PERPLEXITY_API_KEY: 'perplexity-profile-secret',
      OPENAI_API_KEY: 'unrelated-openai-secret',
      AI_API_KEY: 'unrelated-global-secret',
      AI_PROVIDER_ENDPOINT_ALLOWLIST: allowlist
    });

    assert.equal(provider.profileId, 'perplexity-agent-responses');
    assert.equal(provider.protocol, 'openai-responses');
    assert.equal(provider.model, 'openai/gpt-6.2-sol');
    assert.equal(provider.apiKey, undefined);
    assert.equal(provider.capabilities.usage, true);
    assert.equal(provider.metadataCapabilities.usage, true);
    assert.equal(provider.capabilities.streaming, false);
    assert.equal(typeof provider.generateStream, 'undefined');

    const result = await provider.generateWithMetadata({
      system: 'Answer with one concise text result.',
      input: 'Return a short confirmation.',
      maxOutputTokens: 144
    });

    assert.equal(result.text, '{"text":"perplexity-responses-alias"}');
    assert.deepEqual(result.usage, {
      inputTokens: 21,
      outputTokens: 8,
      totalTokens: 29,
      cachedInputTokens: 5,
      reasoningTokens: 3
    });
    assert.equal(Object.hasOwn(result, 'cost'), false);
    assert.equal(fetchCalls, 1);
    assert.equal(captured.url, 'https://api.perplexity.ai/v1/responses');
    assert.equal(captured.url.includes('perplexity-profile-secret'), false);
    assert.equal(captured.options.method, 'POST');
    assert.equal(captured.options.redirect, 'error');
    assert.equal(captured.options.headers.authorization, 'Bearer perplexity-profile-secret');
    assert.equal(captured.options.headers['api-key'], undefined);
    assert.equal(captured.options.headers['x-api-key'], undefined);
    assert.equal(captured.options.body.includes('perplexity-profile-secret'), false);

    assert.equal(captured.body.model, 'openai/gpt-6.2-sol');
    assert.equal(captured.body.store, false);
    assert.equal(captured.body.max_output_tokens, 144);
    assert.deepEqual(captured.body.input, [
      {
        role: 'system',
        content: [{ type: 'input_text', text: 'Answer with one concise text result.' }]
      },
      {
        role: 'user',
        content: [{ type: 'input_text', text: 'Return a short confirmation.' }]
      }
    ]);
    assert.deepEqual(captured.body.text, { format: { type: 'text' } });
    for (const disabledField of [
      'tools', 'tool_choice', 'require_approval', 'stream',
      'previous_response_id', 'conversation', 'background'
    ]) {
      assert.equal(captured.body[disabledField], undefined, disabledField);
    }
  } finally {
    global.fetch = originalFetch;
  }
});


test('Fireworks profile binds its documented Chat Completions endpoint and isolates its credential', async () => {
  const { createAIProviderFromProfile } = require('../packages/ai/src/provider-factory');
  const originalFetch = global.fetch;
  const profile = {
    id: 'fireworks-serverless',
    adapter: 'openai-compatible',
    model: 'accounts/fireworks/models/glm-5p3-flash',
    baseUrl: 'https://api.fireworks.ai/inference/v1',
    credentialEnv: 'FIREWORKS_API_KEY'
  };
  const allowlist = 'https://api.fireworks.ai';
  let fetchCalls = 0;
  let captured;

  assert.throws(() => createAIProviderFromProfile(profile, {
    OPENAI_API_KEY: 'unrelated-openai-secret',
    AI_API_KEY: 'unrelated-generic-secret',
    AI_PROVIDER_ENDPOINT_ALLOWLIST: allowlist
  }), { code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG' });

  assert.throws(() => createAIProviderFromProfile(profile, {
    FIREWORKS_API_KEY: 'fireworks-profile-secret',
    AI_PROVIDER_ENDPOINT_ALLOWLIST: 'https://unrelated.example'
  }), { code: 'ERR_VIRGOSCORPIO_HUB_AI_ENDPOINT_NOT_ALLOWED' });

  global.fetch = async (url, options) => {
    fetchCalls += 1;
    captured = { url: String(url), options, body: JSON.parse(options.body) };
    return new Response(JSON.stringify({
      id: 'chatcmpl-fireworks-profile',
      object: 'chat.completion',
      model: 'accounts/fireworks/models/glm-5p3-flash',
      choices: [{
        index: 0,
        message: { role: 'assistant', content: 'Fireworks fake response' },
        finish_reason: 'stop'
      }]
    }), {
      status: 200,
      headers: { 'content-type': 'application/json; charset=utf-8' }
    });
  };

  try {
    const provider = createAIProviderFromProfile(profile, {
      FIREWORKS_API_KEY: 'fireworks-profile-secret',
      OPENAI_API_KEY: 'unrelated-openai-secret',
      AI_API_KEY: 'unrelated-generic-secret',
      AI_PROVIDER_ENDPOINT_ALLOWLIST: allowlist
    });

    assert.equal(provider.profileId, 'fireworks-serverless');
    assert.equal(provider.protocol, 'openai-chat-completions');
    assert.equal(provider.model, 'accounts/fireworks/models/glm-5p3-flash');
    assert.equal(provider.apiKey, undefined);
    assert.equal(provider.capabilities.jsonSchema, false);
    assert.equal(provider.capabilities.streaming, false);
    assert.equal(provider.capabilities.usage, false);
    // The shared adapter has a usage normalizer, but the Fireworks profile has not opted in.
    assert.equal(provider.metadataCapabilities.usage, true);

    const result = await provider.generate({
      system: 'Return one concise text response.',
      input: 'Say hello.',
      maxOutputTokens: 96
    });

    assert.equal(result, 'Fireworks fake response');
    assert.equal(fetchCalls, 1);
    assert.equal(captured.url, 'https://api.fireworks.ai/inference/v1/chat/completions');
    assert.equal(captured.url.includes('fireworks-profile-secret'), false);
    assert.equal(captured.options.method, 'POST');
    assert.equal(captured.options.redirect, 'error');
    assert.equal(captured.options.headers.authorization, 'Bearer fireworks-profile-secret');
    assert.equal(captured.options.headers['api-key'], undefined);
    assert.equal(captured.options.headers['x-api-key'], undefined);
    assert.equal(captured.options.headers['idempotency-key'], undefined);
    assert.equal(captured.body.model, 'accounts/fireworks/models/glm-5p3-flash');
    assert.equal(captured.body.max_tokens, 96);
    assert.deepEqual(captured.body.messages, [
      { role: 'system', content: 'Return one concise text response.' },
      { role: 'user', content: 'Say hello.' }
    ]);
    assert.equal(captured.body.response_format, undefined);
    assert.equal(captured.body.stream, undefined);
    assert.equal(captured.body.tools, undefined);
    assert.equal(JSON.stringify(captured.body).includes('fireworks-profile-secret'), false);
  } finally {
    global.fetch = originalFetch;
  }
});

test('OpenRouter profiles disable public upstream provider fallback for buffered and streaming Chat Completions', async () => {
  const { createAIProviderFromProfile } = require('../packages/ai/src/provider-factory');
  const originalFetch = global.fetch;
  const captured = [];
  const profile = {
    id: 'openrouter-single-provider',
    adapter: 'openai-compatible',
    model: 'mistralai/mistral-small-3.2-24b-instruct',
    baseUrl: 'https://openrouter.ai/api/v1',
    credentialEnv: 'OPENROUTER_API_KEY',
    capabilities: { streaming: true }
  };
  const otherCompatibleProfile = {
    id: 'deepinfra-compatible',
    adapter: 'openai-compatible',
    model: 'meta-llama/Meta-Llama-3.1-8B-Instruct',
    baseUrl: 'https://api.deepinfra.com/v1/openai',
    credentialEnv: 'DEEPINFRA_API_KEY'
  };

  global.fetch = async (url, options) => {
    const body = JSON.parse(options.body);
    captured.push({ url: String(url), options, body });
    if (body.stream) {
      return new Response([
        'data: {"choices":[{"delta":{"content":"openrouter"}}]}',
        'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}',
        'data: [DONE]',
        ''
      ].join('\n\n'), {
        status: 200,
        headers: { 'content-type': 'text/event-stream' }
      });
    }
    return new Response(JSON.stringify({
      choices: [{ message: { role: 'assistant', content: 'buffered response' }, finish_reason: 'stop' }]
    }), {
      status: 200,
      headers: { 'content-type': 'application/json; charset=utf-8' }
    });
  };

  try {
    const openRouter = createAIProviderFromProfile(profile, {
      OPENROUTER_API_KEY: 'openrouter-profile-secret',
      AI_API_KEY: 'unrelated-generic-secret',
      AI_PROVIDER_ENDPOINT_ALLOWLIST: 'https://openrouter.ai,https://api.deepinfra.com'
    });
    assert.equal(openRouter.profileId, 'openrouter-single-provider');
    assert.equal(openRouter.apiKey, undefined);
    assert.equal(await openRouter.generate({ system: 'rules', input: 'buffered' }), 'buffered response');
    const streamed = [];
    for await (const event of openRouter.generateStream({ system: 'rules', input: 'streamed' })) streamed.push(event);

    assert.deepEqual(streamed, [{ type: 'text_delta', text: 'openrouter' }]);
    assert.equal(captured.length, 2);
    for (const request of captured) {
      assert.equal(request.url, 'https://openrouter.ai/api/v1/chat/completions');
      assert.equal(request.options.method, 'POST');
      assert.equal(request.options.redirect, 'error');
      assert.equal(request.options.headers.authorization, 'Bearer openrouter-profile-secret');
      assert.equal(request.options.headers['api-key'], undefined);
      assert.deepEqual(request.body.provider, { allow_fallbacks: false });
      assert.equal(request.body.models, undefined);
      assert.equal(request.body.model, 'mistralai/mistral-small-3.2-24b-instruct');
      assert.equal(JSON.stringify(request.body).includes('openrouter-profile-secret'), false);
    }
    assert.equal(captured[0].body.stream, undefined);
    assert.equal(captured[1].body.stream, true);

    const deepInfra = createAIProviderFromProfile(otherCompatibleProfile, {
      DEEPINFRA_API_KEY: 'deepinfra-profile-secret',
      AI_PROVIDER_ENDPOINT_ALLOWLIST: 'https://openrouter.ai,https://api.deepinfra.com'
    });
    assert.equal(await deepInfra.generate({ system: 'rules', input: 'unchanged gateway request' }), 'buffered response');
    assert.equal(captured[2].url, 'https://api.deepinfra.com/v1/openai/chat/completions');
    assert.equal(captured[2].body.provider, undefined);

    const lookalike = createAIProviderFromProfile({
      id: 'openrouter-lookalike-origin',
      adapter: 'openai-compatible',
      model: 'mistralai/mistral-small-3.2-24b-instruct',
      baseUrl: 'https://openrouter.ai.attacker.invalid/v1',
      credentialEnv: 'OPENROUTER_LOOKALIKE_API_KEY'
    }, {
      OPENROUTER_LOOKALIKE_API_KEY: 'lookalike-profile-secret',
      AI_PROVIDER_ENDPOINT_ALLOWLIST: 'https://openrouter.ai,https://api.deepinfra.com,https://openrouter.ai.attacker.invalid'
    });
    assert.equal(await lookalike.generate({ system: 'rules', input: 'lookalike host must not receive OpenRouter controls' }), 'buffered response');
    assert.equal(captured[3].url, 'https://openrouter.ai.attacker.invalid/v1/chat/completions');
    assert.equal(captured[3].options.headers.authorization, 'Bearer lookalike-profile-secret');
    assert.equal(captured[3].body.provider, undefined);
  } finally {
    global.fetch = originalFetch;
  }
});

test('Groq strict Structured Outputs is gated by the deployment profile and exact endpoint allowlist', async () => {
  const { createAIProviderFromProfile } = require('../packages/ai/src/provider-factory');
  const originalFetch = global.fetch;
  const schema = {
    type: 'object',
    additionalProperties: false,
    required: ['text'],
    properties: { text: { type: 'string' } }
  };
  let captured;

  global.fetch = async (url, options) => {
    captured = { url: String(url), options, body: JSON.parse(options.body) };
    return new Response(JSON.stringify({
      choices: [{
        message: { role: 'assistant', content: '{"text":"groq"}' },
        finish_reason: 'stop'
      }]
    }), {
      status: 200,
      headers: { 'content-type': 'application/json; charset=utf-8' }
    });
  };

  try {
    const env = {
      GROQ_API_KEY: 'groq-test-key',
      AI_PROVIDER_ENDPOINT_ALLOWLIST: 'https://api.groq.com'
    };
    const strictProfile = {
      id: 'groq-strict',
      adapter: 'openai-compatible',
      model: 'openai/gpt-oss-20b',
      baseUrl: 'https://api.groq.com/openai/v1',
      credentialEnv: 'GROQ_API_KEY',
      capabilities: { jsonSchema: true }
    };

    assert.throws(() => createAIProviderFromProfile(strictProfile, {
      GROQ_API_KEY: env.GROQ_API_KEY
    }), { code: 'ERR_VIRGOSCORPIO_HUB_AI_ENDPOINT_NOT_ALLOWED' });

    const strictProvider = createAIProviderFromProfile(strictProfile, env);
    assert.equal(strictProvider.profileId, 'groq-strict');
    assert.equal(strictProvider.capabilities.jsonSchema, true);
    assert.equal(await strictProvider.generate({
      system: 'Return the requested JSON.',
      input: 'Create a short example.',
      schemaName: 'groq_result',
      schema
    }), '{"text":"groq"}');
    assert.equal(captured.url, 'https://api.groq.com/openai/v1/chat/completions');
    assert.equal(captured.options.method, 'POST');
    assert.equal(captured.options.redirect, 'error');
    assert.equal(captured.options.headers.authorization, 'Bearer groq-test-key');
    assert.equal(captured.options.headers['idempotency-key'], undefined);
    assert.equal(captured.body.model, 'openai/gpt-oss-20b');
    assert.deepEqual(captured.body.response_format, {
      type: 'json_schema',
      json_schema: { name: 'groq_result', strict: true, schema }
    });
    assert.equal(captured.body.stream, undefined);
    assert.equal(captured.body.tools, undefined);

    const defaultProfile = { ...strictProfile, id: 'groq-default', capabilities: undefined };
    const defaultProvider = createAIProviderFromProfile(defaultProfile, env);
    assert.equal(defaultProvider.profileId, 'groq-default');
    assert.equal(defaultProvider.capabilities.jsonSchema, false);
    await defaultProvider.generate({
      system: 'Return the requested JSON.',
      input: 'Create a short example.',
      schemaName: 'groq_result',
      schema
    });
    assert.deepEqual(captured.body.response_format, { type: 'json_object' });
  } finally {
    global.fetch = originalFetch;
  }
});


test('Mistral profile binds the versioned Ministral model and strict JSON Schema to the exact preview endpoint', async () => {
  const { createAIProviderFromProfile } = require('../packages/ai/src/provider-factory');
  const originalFetch = global.fetch;
  const schema = {
    type: 'object',
    additionalProperties: false,
    required: ['text'],
    properties: { text: { type: 'string' } }
  };
  let captured;

  global.fetch = async (url, options) => {
    captured = { url: String(url), options, body: JSON.parse(options.body) };
    return new Response(JSON.stringify({
      choices: [{
        message: { role: 'assistant', content: '{"text":"ministral"}' },
        finish_reason: 'stop'
      }]
    }), {
      status: 200,
      headers: { 'content-type': 'application/json; charset=utf-8' }
    });
  };

  try {
    const profile = {
      id: 'mistral-ministral-8b-2512',
      adapter: 'openai-compatible',
      model: 'ministral-8b-2512',
      baseUrl: 'https://api.mistral.ai/openai/v1',
      credentialEnv: 'MISTRAL_API_KEY',
      capabilities: { jsonSchema: true }
    };
    const env = {
      MISTRAL_API_KEY: 'mistral-profile-test-key',
      AI_PROVIDER_ENDPOINT_ALLOWLIST: 'https://api.mistral.ai'
    };

    assert.throws(() => createAIProviderFromProfile(profile, {
      MISTRAL_API_KEY: env.MISTRAL_API_KEY
    }), { code: 'ERR_VIRGOSCORPIO_HUB_AI_ENDPOINT_NOT_ALLOWED' });

    const provider = createAIProviderFromProfile(profile, env);
    assert.equal(provider.profileId, 'mistral-ministral-8b-2512');
    assert.equal(provider.model, 'ministral-8b-2512');
    assert.equal(provider.capabilities.jsonSchema, true);
    assert.equal(await provider.generate({
      system: 'Return the requested JSON.',
      input: 'Create a short example.',
      schemaName: 'ministral_result',
      schema
    }), '{"text":"ministral"}');

    assert.equal(captured.url, 'https://api.mistral.ai/openai/v1/chat/completions');
    assert.equal(captured.options.method, 'POST');
    assert.equal(captured.options.redirect, 'error');
    assert.equal(captured.options.headers.authorization, 'Bearer mistral-profile-test-key');
    assert.equal(captured.options.headers['idempotency-key'], undefined);
    assert.equal(captured.body.model, 'ministral-8b-2512');
    assert.deepEqual(captured.body.response_format, {
      type: 'json_schema',
      json_schema: { name: 'ministral_result', strict: true, schema }
    });
    assert.equal(captured.body.stream, undefined);
    assert.equal(captured.body.tools, undefined);
  } finally {
    global.fetch = originalFetch;
  }
});

test('DeepSeek Chat Completions profile uses JSON-object mode only and binds the exact deployment endpoint', async () => {
  const { createAIProviderFromProfile } = require('../packages/ai/src/provider-factory');
  const originalFetch = global.fetch;
  const schema = {
    type: 'object',
    additionalProperties: false,
    required: ['text'],
    properties: { text: { type: 'string' } }
  };
  let fetchCalls = 0;
  let captured;

  global.fetch = async (url, options) => {
    fetchCalls += 1;
    captured = { url: String(url), options, body: JSON.parse(options.body) };
    return new Response(JSON.stringify({
      choices: [{
        message: { role: 'assistant', content: '{"text":"deepseek"}' },
        finish_reason: 'stop'
      }]
    }), {
      status: 200,
      headers: { 'content-type': 'application/json; charset=utf-8' }
    });
  };

  try {
    const profile = {
      id: 'deepseek-v4-pro-chat-json-object',
      adapter: 'openai-compatible',
      model: 'deepseek-v4-pro',
      baseUrl: 'https://api.deepseek.com',
      credentialEnv: 'DEEPSEEK_API_KEY',
      capabilities: { jsonSchema: false }
    };
    const env = {
      DEEPSEEK_API_KEY: 'deepseek-profile-test-key',
      AI_PROVIDER_ENDPOINT_ALLOWLIST: 'https://api.deepseek.com'
    };

    assert.throws(() => createAIProviderFromProfile(profile, {
      DEEPSEEK_API_KEY: env.DEEPSEEK_API_KEY
    }), { code: 'ERR_VIRGOSCORPIO_HUB_AI_ENDPOINT_NOT_ALLOWED' });
    assert.equal(fetchCalls, 0, 'a missing exact-origin allowlist must fail before provider fetch');

    const provider = createAIProviderFromProfile(profile, env);
    assert.equal(provider.profileId, 'deepseek-v4-pro-chat-json-object');
    assert.equal(provider.model, 'deepseek-v4-pro');
    assert.equal(provider.capabilities.jsonSchema, false);

    assert.equal(await provider.generate({
      system: 'Return a JSON object with the requested shape.',
      input: 'Create a short example.',
      schemaName: 'deepseek_result',
      schema
    }), '{"text":"deepseek"}');

    assert.equal(fetchCalls, 1);
    assert.equal(captured.url, 'https://api.deepseek.com/chat/completions');
    assert.equal(captured.options.method, 'POST');
    assert.equal(captured.options.redirect, 'error');
    assert.equal(captured.options.headers.authorization, 'Bearer deepseek-profile-test-key');
    assert.equal(captured.options.headers['idempotency-key'], undefined);
    assert.equal(captured.body.model, 'deepseek-v4-pro');
    assert.deepEqual(captured.body.response_format, { type: 'json_object' });
    assert.equal(captured.body.stream, undefined);
    assert.equal(captured.body.tools, undefined);
  } finally {
    global.fetch = originalFetch;
  }
});

test('vLLM credentialed loopback profile binds its declared Bearer secret only', async () => {
  const { createAIProviderFromProfile } = require('../packages/ai/src/provider-factory');
  const originalFetch = global.fetch;
  let fetchCalls = 0;
  let captured;

  global.fetch = async (url, options) => {
    fetchCalls += 1;
    captured = { url: String(url), options, body: JSON.parse(options.body) };
    return new Response(JSON.stringify({
      id: 'chatcmpl-vllm-local',
      object: 'chat.completion',
      model: 'Qwen/Qwen2.5-1.5B-Instruct',
      choices: [{
        index: 0,
        message: { role: 'assistant', content: 'local vLLM response' },
        finish_reason: 'stop'
      }]
    }), {
      status: 200,
      headers: { 'content-type': 'application/json; charset=utf-8' }
    });
  };

  try {
    const provider = createAIProviderFromProfile({
      id: 'vllm-local-authenticated',
      adapter: 'openai-compatible',
      model: 'Qwen/Qwen2.5-1.5B-Instruct',
      baseUrl: 'http://127.0.0.1:8000/v1',
      credentialEnv: 'VLLM_API_KEY'
    }, {
      VLLM_API_KEY: 'vllm-profile-secret',
      AI_API_KEY: 'unrelated-global-secret',
      OPENAI_COMPATIBLE_AUTH_MODE: 'api-key',
      OPENAI_COMPATIBLE_STRICT_JSON_SCHEMA: 'true',
      AI_PROVIDER_ENDPOINT_ALLOWLIST: 'https://unrelated-remote.example'
    });

    assert.equal(provider.profileId, 'vllm-local-authenticated');
    assert.equal(provider.protocol, 'openai-chat-completions');
    assert.equal(provider.model, 'Qwen/Qwen2.5-1.5B-Instruct');
    assert.equal(provider.apiKey, undefined); // Profile factories must not expose credential material.
    assert.equal(provider.capabilities.jsonSchema, false);
    assert.equal(provider.capabilities.streaming, false);
    assert.equal(provider.capabilities.usage, false);

    assert.equal(await provider.generate({
      system: 'Return a short text response.',
      input: 'Say hello from the local vLLM server.'
    }), 'local vLLM response');

    assert.equal(fetchCalls, 1);
    assert.equal(captured.url, 'http://127.0.0.1:8000/v1/chat/completions');
    assert.equal(captured.url.includes('vllm-profile-secret'), false);
    assert.equal(captured.options.method, 'POST');
    assert.equal(captured.options.redirect, 'error');
    assert.equal(captured.options.headers.authorization, 'Bearer vllm-profile-secret');
    assert.equal(captured.options.headers['api-key'], undefined);
    assert.equal(captured.options.headers['x-api-key'], undefined);
    assert.equal(captured.body.model, 'Qwen/Qwen2.5-1.5B-Instruct');
    assert.equal(captured.body.response_format, undefined);
    assert.equal(captured.body.stream, undefined);
    assert.equal(captured.body.tools, undefined);
  } finally {
    global.fetch = originalFetch;
  }
});

test('Ollama local loopback profile uses the generic adapter without inheriting credentials', async () => {
  const { createAIProviderFromProfile } = require('../packages/ai/src/provider-factory');
  const originalFetch = global.fetch;
  let fetchCalls = 0;
  let captured;

  global.fetch = async (url, options) => {
    fetchCalls += 1;
    captured = { url: String(url), options, body: JSON.parse(options.body) };
    return new Response(JSON.stringify({
      id: 'chatcmpl-ollama-local',
      object: 'chat.completion',
      model: 'gemma4:e2b',
      choices: [{
        index: 0,
        message: { role: 'assistant', content: 'local Ollama response' },
        finish_reason: 'stop'
      }],
      usage: {
        prompt_tokens: 12,
        completion_tokens: 4,
        total_tokens: 16
      }
    }), {
      status: 200,
      headers: { 'content-type': 'application/json; charset=utf-8' }
    });
  };

  try {
    const profile = {
      id: 'ollama-local',
      adapter: 'openai-compatible',
      model: 'gemma4:e2b',
      baseUrl: 'http://localhost:11434/v1',
      capabilities: { usage: true }
    };
    const provider = createAIProviderFromProfile(profile, {
      AI_API_KEY: 'unrelated-remote-provider-secret',
      OPENAI_COMPATIBLE_STRICT_JSON_SCHEMA: 'true',
      AI_PROVIDER_ENDPOINT_ALLOWLIST: 'https://unrelated-remote.example'
    });

    assert.equal(provider.profileId, 'ollama-local');
    assert.equal(provider.protocol, 'openai-chat-completions');
    assert.equal(provider.model, 'gemma4:e2b');
    assert.equal(provider.apiKey, undefined);
    assert.equal(provider.capabilities.jsonSchema, false);
    assert.equal(provider.capabilities.streaming, false);
    assert.equal(provider.capabilities.usage, true);
    assert.equal(provider.metadataCapabilities.usage, true);

    const result = await provider.generateWithMetadata({
      system: 'Return a short text response.',
      input: 'Say hello from the local model.'
    });
    assert.equal(result.text, 'local Ollama response');
    assert.deepEqual(result.usage, {
      inputTokens: 12,
      outputTokens: 4,
      totalTokens: 16
    });

    assert.equal(fetchCalls, 1);
    assert.equal(captured.url, 'http://localhost:11434/v1/chat/completions');
    assert.equal(captured.options.method, 'POST');
    assert.equal(captured.options.redirect, 'error');
    assert.equal(captured.options.headers.authorization, undefined);
    assert.equal(captured.options.headers['api-key'], undefined);
    assert.equal(captured.options.headers['x-api-key'], undefined);
    assert.equal(captured.body.model, 'gemma4:e2b');
    assert.equal(captured.body.response_format, undefined);
    assert.equal(captured.body.stream, undefined);
    assert.equal(captured.body.tools, undefined);
  } finally {
    global.fetch = originalFetch;
  }
});

test('LM Studio loopback profile never inherits or sends unrelated provider credentials', async () => {
  const { createAIProviderFromProfile } = require('../packages/ai/src/provider-factory');
  const originalFetch = global.fetch;
  let fetchCalls = 0;
  let captured;

  global.fetch = async (url, options) => {
    fetchCalls += 1;
    captured = { url: String(url), options, body: JSON.parse(options.body) };
    return new Response(JSON.stringify({
      choices: [{
        message: { role: 'assistant', content: 'local-only response' },
        finish_reason: 'stop'
      }]
    }), {
      status: 200,
      headers: { 'content-type': 'application/json; charset=utf-8' }
    });
  };

  try {
    const profile = {
      id: 'lm-studio-local',
      adapter: 'openai-compatible',
      model: 'lmstudio-community/qwen2.5-7b-instruct',
      baseUrl: 'http://localhost:1234/v1'
    };
    const provider = createAIProviderFromProfile(profile, {
      AI_API_KEY: 'unrelated-remote-provider-secret',
      OPENAI_COMPATIBLE_STRICT_JSON_SCHEMA: 'true',
      AI_PROVIDER_ENDPOINT_ALLOWLIST: 'https://unrelated-remote.example'
    });

    assert.equal(provider.profileId, 'lm-studio-local');
    assert.equal(provider.model, 'lmstudio-community/qwen2.5-7b-instruct');
    assert.equal(provider.capabilities.jsonSchema, false);
    assert.equal(provider.apiKey, undefined);
    assert.equal(await provider.generate({
      system: 'Return a short text response.',
      input: 'Say hello from the local model.'
    }), 'local-only response');

    assert.equal(fetchCalls, 1);
    assert.equal(captured.url, 'http://localhost:1234/v1/chat/completions');
    assert.equal(captured.options.method, 'POST');
    assert.equal(captured.options.redirect, 'error');
    assert.equal(captured.options.headers.authorization, undefined);
    assert.equal(captured.options.headers['api-key'], undefined);
    assert.equal(captured.options.headers['x-api-key'], undefined);
    assert.equal(captured.body.model, 'lmstudio-community/qwen2.5-7b-instruct');
    assert.equal(captured.body.response_format, undefined);
    assert.equal(captured.body.stream, undefined);
    assert.equal(captured.body.tools, undefined);
  } finally {
    global.fetch = originalFetch;
  }
});

test('streaming is an explicit deployment profile capability for native and compatible protocols and never inferred', () => {
  const { createAIProviderFromProfile } = require('../packages/ai/src/provider-factory');
  const defaults = config([compatibleProfile], { page_draft: ['local-inference'] }).getCandidates('page_draft')[0];
  assert.equal(defaults.capabilities.streaming, false);
  const enabled = config([{ ...compatibleProfile, capabilities: { streaming: true } }], {
    page_draft: ['local-inference']
  }).getCandidates('page_draft')[0];
  assert.equal(enabled.capabilities.streaming, true);
  assert.throws(() => config([{ ...mockProfile, capabilities: { streaming: true } }], {}), {
    code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG'
  });
  for (const [adapter, credentialEnv, secret] of [['openai-responses', 'OPENAI_KEY', 'openai-secret'], ['anthropic', 'ANTHROPIC_KEY', 'anthropic-secret'], ['gemini', 'GEMINI_KEY', 'gemini-secret']]) {
    const native = createAIProviderFromProfile({ id: adapter, adapter, model: 'pinned-model', credentialEnv, capabilities: { streaming: true } }, { [credentialEnv]: secret });
    assert.equal(native.capabilities.streaming, true);
    assert.equal(typeof native.generateStream, 'function');
    const off = createAIProviderFromProfile({ id: adapter + '-off', adapter, model: 'pinned-model', credentialEnv }, { [credentialEnv]: secret });
    assert.equal(off.capabilities.streaming, false);
    assert.equal(off.generateStream, undefined);
  }
  const provider = createAIProviderFromProfile(enabled, {});
  assert.equal(provider.capabilities.streaming, true);
  assert.equal(typeof provider.generateStream, 'function');
  const disabled = createAIProviderFromProfile(defaults, {});
  assert.equal(disabled.capabilities.streaming, false);
  assert.equal(disabled.generateStream, undefined);
});

test('strict JSON Schema streaming is a separately declared endpoint/model capability', async () => {
  const independentlyEnabled = config([{
    ...compatibleProfile,
    capabilities: { jsonSchema: true, streaming: true }
  }], { page_draft: ['local-inference'] }).getCandidates('page_draft')[0];
  assert.equal(independentlyEnabled.capabilities.jsonSchema, true);
  assert.equal(independentlyEnabled.capabilities.streaming, true);
  assert.equal(independentlyEnabled.capabilities.jsonSchemaStreaming, false);

  const { createAIProviderFromProfile } = require('../packages/ai/src/provider-factory');
  const unqualifiedProvider = createAIProviderFromProfile(independentlyEnabled, {});
  assert.equal(unqualifiedProvider.strictJsonSchema, true);
  assert.equal(unqualifiedProvider.capabilities.jsonSchemaStreaming, false);

  const qualified = config([{
    ...compatibleProfile,
    capabilities: { jsonSchema: true, streaming: true, jsonSchemaStreaming: true }
  }], { page_draft: ['local-inference'] }).getCandidates('page_draft')[0];
  assert.equal(qualified.capabilities.jsonSchemaStreaming, true);
  const qualifiedProvider = createAIProviderFromProfile(qualified, {});
  assert.equal(qualifiedProvider.capabilities.jsonSchemaStreaming, true);

  for (const capabilities of [
    { jsonSchemaStreaming: true },
    { jsonSchemaStreaming: true, jsonSchema: true },
    { jsonSchemaStreaming: true, streaming: true }
  ]) {
    assert.throws(() => config([{
      ...compatibleProfile, capabilities
    }], { page_draft: ['local-inference'] }), {
      code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG'
    });
  }
  assert.throws(() => config([{
    ...mockProfile,
    capabilities: { jsonSchemaStreaming: false }
  }], {}), { code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG' });

  let fetchCalls = 0;
  const originalFetch = global.fetch;
  global.fetch = async () => {
    fetchCalls += 1;
    return new Response('data: [DONE]\n\n', {
      status: 200,
      headers: { 'content-type': 'text/event-stream; charset=utf-8' }
    });
  };
  try {
    const schema = {
      type: 'object',
      additionalProperties: false,
      required: ['text'],
      properties: { text: { type: 'string' } }
    };
    await assert.rejects(async () => {
      for await (const _event of unqualifiedProvider.generateStream({
        system: 'Return JSON.', input: 'Create an example.', schemaName: 'result', schema
      })) { /* consume */ }
    }, { code: 'ERR_VIRGOSCORPIO_HUB_AI_JSON_SCHEMA_STREAMING_UNAVAILABLE' });
    assert.equal(fetchCalls, 0);
    for await (const _event of unqualifiedProvider.generateStream({
      system: 'Return text.', input: 'Create a short phrase.'
    })) { /* consume */ }
    assert.equal(fetchCalls, 1);
  } finally {
    global.fetch = originalFetch;
  }
});

test('provider health probes are explicit, same-origin, bounded and deny unknown by default', () => {
  const parsed = config([{
    ...compatibleProfile,
    healthProbe: { path: '/health' }
  }], { page_draft: ['local-inference'] });
  assert.deepEqual(parsed.getCandidates('page_draft')[0].healthProbe, {
    path: '/health',
    intervalMs: 30_000,
    timeoutMs: 2_000,
    onUnknown: 'deny'
  });
  assert.equal(Object.isFrozen(parsed.getCandidates('page_draft')[0].healthProbe), true);

  for (const healthProbe of [
    { path: 'https://other.example/health' },
    { path: '//other.example/health' },
    { path: '/../health' },
    { path: '/health?token=secret' },
    { path: '/health#fragment' },
    { path: '/health%2f..' },
    { path: '/health', headers: { authorization: 'secret' } },
    { path: '/health', intervalMs: 999 },
    { path: '/health', intervalMs: 300_001 },
    { path: '/health', timeoutMs: 249 },
    { path: '/health', intervalMs: 1_000, timeoutMs: 1_001 },
    { path: '/health', onUnknown: 'maybe' }
  ]) {
    assert.throws(() => config([{ ...compatibleProfile, healthProbe }], {}), {
      code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG'
    });
  }
});

test('health probes are rejected for native adapters, mock profiles, and profiles without explicit endpoints', () => {
  const healthProbe = { path: '/health' };
  assert.throws(() => config([{ ...mockProfile, healthProbe }], {}), {
    code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG'
  });
  for (const [id, adapter] of [
    ['openai-responses-primary', 'openai-responses'],
    ['anthropic-primary', 'anthropic'],
    ['gemini-primary', 'gemini']
  ]) {
    assert.throws(() => config([{
      id,
      adapter,
      model: 'pinned-model',
      credentialEnv: 'PROVIDER_API_KEY',
      healthProbe
    }], {}), { code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG' });
  }
  assert.throws(() => config([{
    id: 'gateway',
    adapter: 'openai-compatible',
    model: 'pinned-model',
    healthProbe
  }], {}), { code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG' });
});

test('deployment profiles preserve a bounded non-secret provider account scope reference', () => {
  const parsed = config([{
    id: 'gateway', adapter: 'openai-compatible', model: 'pinned-model',
    baseUrl: 'http://127.0.0.1:11434/v1', accountRef: 'gateway-account-test'
  }], { page_draft: ['gateway'] });
  assert.equal(parsed.getCandidates('page_draft')[0].accountRef, 'gateway-account-test');
  for (const accountRef of ['', 'contains spaces', 'https://user:secret@example.invalid', 'a'.repeat(129)]) {
    assert.throws(() => config([{
      id: 'gateway', adapter: 'openai-compatible', model: 'pinned-model',
      baseUrl: 'http://127.0.0.1:11434/v1', accountRef
    }], { page_draft: ['gateway'] }), { code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG' });
  }
});


test('MiniMax U.S. Hosting profile omits unsupported response formatting and sampling temperature', async () => {
  const { createAIProviderFromProfile } = require('../packages/ai/src/provider-factory');
  const originalFetch = global.fetch;
  const captured = [];
  global.fetch = async (url, options) => {
    captured.push({ url: String(url), options, body: JSON.parse(options.body) });
    return new Response(JSON.stringify({
      choices: [{ message: { role: 'assistant', content: '{"text":"minimax-us"}' }, finish_reason: 'stop' }]
    }), {
      status: 200,
      headers: { 'content-type': 'application/json; charset=utf-8' }
    });
  };

  try {
    const deploymentProfile = {
      id: 'minimax-us-m4',
      adapter: 'openai-compatible',
      model: 'MiniMax-M4',
      baseUrl: 'https://api-us.minimax.io/v1',
      credentialEnv: 'MINIMAX_US_API_KEY',
      requestOptions: {
        includeResponseFormat: false,
        includeTemperature: false
      }
    };
    const parsed = config([deploymentProfile], { page_draft: ['minimax-us-m4'] });
    const profile = parsed.getCandidates('page_draft')[0];
    assert.deepEqual(profile.requestOptions, {
      includeResponseFormat: false,
      includeTemperature: false
    });
    assert.equal(Object.isFrozen(profile.requestOptions), true);

    const provider = createAIProviderFromProfile(profile, {
      MINIMAX_US_API_KEY: 'minimax-us-profile-secret',
      AI_API_KEY: 'unrelated-generic-secret',
      AI_PROVIDER_ENDPOINT_ALLOWLIST: 'https://api-us.minimax.io'
    });
    const schema = {
      type: 'object',
      additionalProperties: false,
      required: ['text'],
      properties: { text: { type: 'string' } }
    };
    const output = await provider.generate({
      system: 'Return a JSON object matching the requested schema.',
      input: 'Return the text minimax-us.',
      schemaName: 'result',
      schema,
      maxOutputTokens: 192
    });

    assert.equal(output, '{"text":"minimax-us"}');
    assert.equal(captured.length, 1);
    assert.equal(captured[0].url, 'https://api-us.minimax.io/v1/chat/completions');
    assert.equal(captured[0].options.method, 'POST');
    assert.equal(captured[0].options.redirect, 'error');
    assert.equal(captured[0].options.headers.authorization, 'Bearer minimax-us-profile-secret');
    assert.equal(captured[0].options.headers['api-key'], undefined);
    assert.equal(captured[0].body.model, 'MiniMax-M4');
    assert.equal(captured[0].body.max_tokens, 192);
    assert.equal(Object.hasOwn(captured[0].body, 'response_format'), false);
    assert.equal(Object.hasOwn(captured[0].body, 'temperature'), false);
    assert.equal(JSON.stringify(captured[0].body).includes('minimax-us-profile-secret'), false);
    assert.equal(JSON.stringify(captured[0].body).includes('unrelated-generic-secret'), false);

    const defaultProfile = config([compatibleProfile], {}).profiles[0];
    const defaultProvider = createAIProviderFromProfile(defaultProfile, { AI_API_KEY: 'legacy-secret' });
    const defaultOutput = await defaultProvider.generate({
      system: 'Return JSON.',
      input: 'Return the text default.',
      schemaName: 'result',
      schema
    });
    assert.equal(defaultOutput, '{"text":"minimax-us"}');
    assert.equal(captured.length, 2);
    assert.equal(captured[1].url, 'http://127.0.0.1:11434/v1/chat/completions');
    assert.equal(captured[1].body.temperature, 0.2);
    assert.deepEqual(captured[1].body.response_format, { type: 'json_object' });
  } finally {
    global.fetch = originalFetch;
  }
});

test('provider requestOptions are strict and limited to compatible adapter request shaping', () => {
  const baseProfile = {
    id: 'minimax-us-m4',
    adapter: 'openai-compatible',
    model: 'MiniMax-M4',
    baseUrl: 'https://api-us.minimax.io/v1'
  };
  for (const requestOptions of [
    {},
    { includeResponseFormat: 'false' },
    { temperature: false },
    { includeTemperature: 0 }
  ]) {
    assert.throws(() => config([{ ...baseProfile, requestOptions }], {}), {
      code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG'
    });
  }
  assert.throws(() => config([{
    ...baseProfile,
    capabilities: { jsonSchema: true },
    requestOptions: { includeResponseFormat: false }
  }], {}), { code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG' });
  assert.throws(() => config([{
    id: 'anthropic-primary',
    adapter: 'anthropic',
    model: 'pinned-model',
    credentialEnv: 'ANTHROPIC_API_KEY',
    requestOptions: { includeTemperature: false }
  }], {}), { code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG' });
});


test('provider requestOptions remove no-op defaults before model catalog binding', () => {
  const baseProfile = {
    id: 'minimax-us-m4',
    adapter: 'openai-compatible',
    model: 'MiniMax-M4',
    baseUrl: 'https://api-us.minimax.io/v1'
  };
  const defaultProfile = config([{
    ...baseProfile,
    requestOptions: {
      includeResponseFormat: true,
      includeTemperature: true
    }
  }], {}).profiles[0];
  assert.equal(Object.hasOwn(defaultProfile, 'requestOptions'), false);

  const partialOverride = config([{
    ...baseProfile,
    requestOptions: {
      includeResponseFormat: true,
      includeTemperature: false
    }
  }], {}).profiles[0];
  assert.deepEqual(partialOverride.requestOptions, { includeTemperature: false });
});
