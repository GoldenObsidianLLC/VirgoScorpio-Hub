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
