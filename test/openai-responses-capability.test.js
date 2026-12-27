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

function directEnvironment(setting) {
  const env = {
    AI_PROVIDER: 'openai-responses',
    OPENAI_API_KEY: 'direct-responses-test-secret',
    OPENAI_MODEL: MODEL
  };
  if (setting !== undefined) env.AI_USE_STRICT_JSON_SCHEMA = setting;
  return env;
}

function responseProfile(id, jsonSchema) {
  return {
    id,
    adapter: 'openai-responses',
    model: MODEL,
    credentialEnv: 'OPENAI_PROFILE_KEY',
    ...(jsonSchema === undefined ? {} : { capabilities: { jsonSchema } })
  };
}

function parseProfiles(profiles) {
  return parseAIProviderDeploymentConfig({
    profilesJson: JSON.stringify(profiles),
    routesJson: JSON.stringify({ page_draft: profiles.map(profile => profile.id) })
  });
}

function assertSchemaMode(request, enabled) {
  assert.equal(request.body.text.format.type, enabled ? 'json_schema' : 'text');
  if (enabled) {
    assert.deepEqual(request.body.text.format, {
      type: 'json_schema',
      name: 'title_result',
      strict: true,
      schema: SCHEMA
    });
  }
}

test('OpenAI Responses direct mode defaults strict JSON Schema off and requires an explicit opt-in', async () => {
  for (const setting of [undefined, 'false', 'true']) {
    const calls = [];
    await withFetch(captureFetch(calls), async () => {
      const provider = createAIProviderFromEnv(directEnvironment(setting));
      await provider.generate(generationInput());

      assert.equal(calls.length, 1);
      assert.equal(calls[0].url, 'https://api.openai.com/v1/responses');
      assertSchemaMode(calls[0], setting === 'true');
    });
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
    assertSchemaMode(calls[0], false);
  });
});

test('OpenAI Responses profile parser defaults JSON Schema off and accepts an explicit boolean', () => {
  const profiles = [
    responseProfile('responses-default'),
    responseProfile('responses-disabled', false),
    responseProfile('responses-enabled', true)
  ];
  const parsed = parseProfiles(profiles);
  const candidates = parsed.getCandidates('page_draft');

  assert.deepEqual(candidates.map(profile => profile.capabilities.jsonSchema), [
    false, false, true
  ]);
});

test('OpenAI Responses profiles bind strict JSON Schema independently of the global environment flag', async () => {
  const profiles = [
    { id: 'responses-disabled', jsonSchema: false, globalSetting: 'true', enabled: false },
    { id: 'responses-enabled', jsonSchema: true, globalSetting: 'false', enabled: true },
    { id: 'responses-default', jsonSchema: undefined, globalSetting: 'true', enabled: false }
  ].map(item => ({
    ...item,
    profile: responseProfile(item.id, item.jsonSchema)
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

      assert.equal(provider.capabilities.jsonSchema, item.enabled);
      await provider.generate(generationInput());

      assert.equal(calls.length, 1);
      assert.equal(calls[0].options.headers.authorization, 'Bearer profile-bound-responses-secret');
      assert.equal(calls[0].options.headers['idempotency-key'], undefined);
      assertSchemaMode(calls[0], item.enabled);
    });
  }
});

test('OpenAI Responses profile JSON Schema declarations reject non-boolean values', () => {
  assert.throws(
    () => parseProfiles([responseProfile('responses-invalid', 'true')]),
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
