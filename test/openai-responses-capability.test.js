'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createAIProviderFromEnv,
  createAIProviderFromProfile
} = require('../packages/ai/src/provider-factory');
const { parseAIProviderDeploymentConfig } = require('../packages/ai/src/provider-profiles');
const { createOpenAIResponsesProvider } = require('../packages/ai/src/providers/openai-responses');

const MODEL = 'pinned-responses-test-model';
const SCHEMA = Object.freeze({
  type: 'object',
  additionalProperties: false,
  required: ['title'],
  properties: { title: { type: 'string' } }
});

function response(payload) {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { 'content-type': 'application/json' }
  });
}

async function withFetch(fetchImpl, callback) {
  const originalFetch = global.fetch;
  global.fetch = fetchImpl;
  try {
    return await callback();
  } finally {
    global.fetch = originalFetch;
  }
}

function captureFetch(calls) {
  return async (url, options) => {
    calls.push({
      url: String(url),
      options,
      body: JSON.parse(options.body)
    });
    return response({ output_text: '{"title":"validated locally"}' });
  };
}

function generationInput() {
  return {
    system: 'Return a title.',
    input: 'Write a title.',
    schemaName: 'title_result',
    schema: SCHEMA
  };
}

function directEnvironment(settings = {}) {
  const env = {
    AI_PROVIDER: 'openai-responses',
    OPENAI_API_KEY: 'direct-responses-test-secret',
    OPENAI_MODEL: MODEL
  };
  if (Object.hasOwn(settings, 'strict')) env.AI_USE_STRICT_JSON_SCHEMA = settings.strict;
  if (Object.hasOwn(settings, 'jsonSchema')) env.AI_USE_JSON_SCHEMA = settings.jsonSchema;
  return env;
}

function responseProfile(id, jsonSchema, responsesStrict) {
  const capabilities = {};
  if (jsonSchema !== undefined) capabilities.jsonSchema = jsonSchema;
  if (responsesStrict !== undefined) capabilities.responsesStrict = responsesStrict;
  return {
    id,
    adapter: 'openai-responses',
    model: MODEL,
    credentialEnv: 'OPENAI_PROFILE_KEY',
    ...(Object.keys(capabilities).length > 0 ? { capabilities } : {})
  };
}

function parseProfiles(profiles) {
  return parseAIProviderDeploymentConfig({
    profilesJson: JSON.stringify(profiles),
    routesJson: JSON.stringify({ page_draft: profiles.map(profile => profile.id) })
  });
}

function assertSchemaMode(request, mode) {
  if (mode === 'strict') {
    assert.deepEqual(request.body.text.format, {
      type: 'json_schema',
      name: 'title_result',
      strict: true,
      schema: SCHEMA
    });
    return;
  }
  if (mode === 'schema') {
    assert.deepEqual(request.body.text.format, {
      type: 'json_schema',
      name: 'title_result',
      schema: SCHEMA
    });
    return;
  }
  assert.deepEqual(request.body.text.format, { type: 'text' });
}

test('OpenAI Responses direct mode supports text, JSON Schema, and strict JSON Schema with strict precedence', async () => {
  const cases = [
    { settings: {}, mode: 'text' },
    { settings: { strict: 'false', jsonSchema: 'false' }, mode: 'text' },
    { settings: { strict: 'false', jsonSchema: 'true' }, mode: 'schema' },
    { settings: { strict: 'true', jsonSchema: 'false' }, mode: 'strict' }
  ];

  for (const item of cases) {
    const calls = [];
    await withFetch(captureFetch(calls), async () => {
      const provider = createAIProviderFromEnv(directEnvironment(item.settings));
      await provider.generate(generationInput());

      assert.equal(calls.length, 1);
      assert.equal(calls[0].url, 'https://api.openai.com/v1/responses');
      assertSchemaMode(calls[0], item.mode);
    });
  }
});

test('OpenAI Responses direct schema flags reject malformed supplied values before dispatch', () => {
  const invalidValues = [undefined, null, 1, '', 'TRUE', ' true', 'false ', 'tru'];

  for (const name of ['AI_USE_JSON_SCHEMA', 'AI_USE_STRICT_JSON_SCHEMA']) {
    for (const value of invalidValues) {
      const env = directEnvironment();
      Object.defineProperty(env, name, {
        configurable: true,
        enumerable: true,
        value
      });

      assert.throws(
        () => createAIProviderFromEnv(env),
        error => error.code === 'ERR_VIRGOSCORPIO_HUB_AI_CONFIG' &&
          error.message === `${name} must be exactly "true" or "false".`,
        `${name} should reject ${String(value)}`
      );
    }
  }
});

test('OpenAI Responses adapter constructor defaults strict JSON Schema off', async () => {
  const calls = [];
  await withFetch(captureFetch(calls), async () => {
    const provider = createOpenAIResponsesProvider({
      apiKey: 'constructor-test-secret',
      model: MODEL
    });
    await provider.generate(generationInput());
    assert.equal(calls.length, 1);
    assertSchemaMode(calls[0], 'text');
  });
});

test('OpenAI Responses profile parser defaults JSON Schema off and accepts an explicit boolean', () => {
  const profiles = [
    responseProfile('responses-default'),
    responseProfile('responses-disabled', false),
    responseProfile('responses-enabled', true),
    responseProfile('responses-schema-nonstrict', true, false)
  ];
  const parsed = parseProfiles(profiles);
  const candidates = parsed.getCandidates('page_draft');

  assert.deepEqual(candidates.map(profile => profile.capabilities.jsonSchema), [
    false, false, true, true
  ]);
  assert.deepEqual(candidates.map(profile => profile.capabilities.responsesStrict), [
    false, false, true, false
  ]);
});

test('OpenAI Responses profiles bind strict JSON Schema independently of the global environment flag', async () => {
  const profiles = [
    { id: 'responses-disabled', jsonSchema: false, strict: false, globalSetting: 'true', mode: 'text' },
    { id: 'responses-enabled', jsonSchema: true, strict: true, globalSetting: 'false', mode: 'strict' },
    { id: 'responses-default', jsonSchema: undefined, strict: undefined, globalSetting: 'true', mode: 'text' },
    { id: 'responses-schema-nonstrict', jsonSchema: true, strict: false, globalSetting: 'true', mode: 'schema' }
  ].map(item => ({
    ...item,
    profile: responseProfile(item.id, item.jsonSchema, item.strict)
  }));
  const parsed = parseProfiles(profiles.map(item => item.profile));
  const candidates = parsed.getCandidates('page_draft');

  for (const item of profiles) {
    const profile = candidates.find(candidate => candidate.id === item.id);
    const calls = [];

    await withFetch(captureFetch(calls), async () => {
      const provider = createAIProviderFromProfile(profile, {
        OPENAI_PROFILE_KEY: 'profile-bound-responses-secret',
        AI_USE_STRICT_JSON_SCHEMA: item.globalSetting
      });

      assert.equal(provider.capabilities.jsonSchema, item.jsonSchema === true);
      assert.equal(provider.capabilities.responsesStrict, item.strict === true);
      await provider.generate(generationInput());

      assert.equal(calls.length, 1);
      assert.equal(calls[0].options.headers.authorization, 'Bearer profile-bound-responses-secret');
      assert.equal(calls[0].options.headers['idempotency-key'], undefined);
      assertSchemaMode(calls[0], item.mode);
    });
  }
});

test('OpenAI Responses profile JSON Schema declarations reject non-boolean values', () => {
  assert.throws(
    () => parseProfiles([responseProfile('responses-invalid', 'true')]),
    { code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG' }
  );
});


test('Responses deployment profiles override malformed legacy schema flags', async () => {
  const parsed = parseProfiles([responseProfile('responses-profile-authoritative', true, false)]);
  const profile = parsed.getCandidates('page_draft')[0];
  const calls = [];

  await withFetch(captureFetch(calls), async () => {
    const provider = createAIProviderFromProfile(profile, {
      OPENAI_PROFILE_KEY: 'profile-bound-responses-secret',
      AI_USE_JSON_SCHEMA: 'TRUE',
      AI_USE_STRICT_JSON_SCHEMA: 1
    });

    assert.equal(provider.capabilities.jsonSchema, true);
    assert.equal(provider.capabilities.responsesStrict, false);
    await provider.generate(generationInput());

    assert.equal(calls.length, 1);
    assertSchemaMode(calls[0], 'schema');
  });
});

test('DeepSeek Responses profiles send documented JSON Schema format without the undocumented strict member', async () => {
  for (const model of ['deepseek-flash', 'deepseek-v4-pro']) {
    const calls = [];
    const parsed = parseProfiles([{
      id: `deepseek-${model}`,
      adapter: 'openai-responses',
      model,
      baseUrl: 'https://api.deepseek.com',
      credentialEnv: 'DEEPSEEK_PROFILE_KEY',
      capabilities: { jsonSchema: true, responsesStrict: false }
    }]);
    const profile = parsed.getCandidates('page_draft')[0];

    await withFetch(captureFetch(calls), async () => {
      const provider = createAIProviderFromProfile(profile, {
        DEEPSEEK_PROFILE_KEY: 'deepseek-responses-test-secret',
        AI_PROVIDER_ENDPOINT_ALLOWLIST: 'https://api.deepseek.com',
        AI_USE_STRICT_JSON_SCHEMA: 'true'
      });

      assert.equal(provider.model, model);
      assert.equal(provider.endpointBaseUrl, 'https://api.deepseek.com/');
      assert.equal(provider.capabilities.jsonSchema, true);
      assert.equal(provider.capabilities.responsesStrict, false);
      await provider.generate(generationInput());

      assert.equal(calls.length, 1);
      assert.equal(calls[0].url, 'https://api.deepseek.com/responses');
      assert.equal(calls[0].body.model, model);
      assertSchemaMode(calls[0], 'schema');
      assert.equal(calls[0].options.headers.authorization, 'Bearer deepseek-responses-test-secret');
      assert.equal(calls[0].options.headers['api-key'], undefined);
      assert.equal(calls[0].options.headers['x-api-key'], undefined);
      assert.equal(calls[0].body.store, false);
    });
  }
});

test('Responses strict-member profile option is validated and requires JSON Schema mode', () => {
  assert.throws(
    () => parseProfiles([responseProfile('responses-strict-without-schema', false, true)]),
    { code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG' }
  );
  assert.throws(
    () => parseProfiles([responseProfile('responses-invalid-strict', true, 'false')]),
    { code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG' }
  );
  assert.throws(
    () => parseProfiles([{
      id: 'compatible-invalid-responses-strict',
      adapter: 'openai-compatible',
      model: MODEL,
      baseUrl: 'https://gateway.example/v1',
      capabilities: { jsonSchema: true, responsesStrict: false }
    }]),
    { code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG' }
  );
});

test('profile-controlled JSON Schema remains unavailable for unrelated native adapters', () => {
  assert.throws(
    () => parseProfiles([{
      id: 'gemini-invalid-schema',
      adapter: 'gemini',
      model: MODEL,
      credentialEnv: 'GEMINI_API_KEY',
      capabilities: { jsonSchema: true }
    }]),
    { code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG' }
  );
});
