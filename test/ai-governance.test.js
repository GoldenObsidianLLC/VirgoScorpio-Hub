'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { assertAIRequestAllowed } = require('../packages/ai/src/governance');

function fail(statusCode, code, message) {
  return Object.assign(new Error(message), { statusCode, code });
}

function policy(overrides = {}) {
  return {
    enabled: true,
    allow_external_content: false,
    allowed_providers: ['mock'],
    max_data_classification: 'internal',
    ...overrides
  };
}

function evaluate(overrides = {}) {
  return assertAIRequestAllowed({
    policy: policy(overrides.policy),
    provider: overrides.provider || 'mock',
    globalAllowedProviders: overrides.globalAllowedProviders || new Set(['mock']),
    allowExternalContent: overrides.allowExternalContent === true,
    body: overrides.body || {},
    fail
  });
}

test('AI governance permits an approved mock provider within the site classification ceiling', () => {
  assert.deepEqual(evaluate({ body: { dataClassification: 'internal' } }), {
    provider: 'mock',
    classification: 'internal'
  });
});

test('AI governance rejects disabled site policy and provider allowlist mismatches', () => {
  assert.throws(() => evaluate({ policy: { enabled: false } }),
    error => error.statusCode === 403 && error.code === 'ERR_VIRGOSCORPIO_HUB_AI_DISABLED');
  assert.throws(() => evaluate({
    provider: 'anthropic',
    globalAllowedProviders: new Set(['anthropic']),
    policy: { allowed_providers: ['mock'] }
  }), error => error.statusCode === 403 &&
    error.code === 'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_NOT_ALLOWED');
  assert.throws(() => evaluate({
    provider: 'mock',
    globalAllowedProviders: new Set(['anthropic'])
  }), error => error.statusCode === 403 &&
    error.code === 'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_NOT_ALLOWED');
});

test('AI governance requires both global and site approval for external processing', () => {
  assert.throws(() => evaluate({
    provider: 'anthropic',
    globalAllowedProviders: new Set(['anthropic']),
    policy: { allowed_providers: ['anthropic'], allow_external_content: true },
    allowExternalContent: false
  }), error => error.statusCode === 403 &&
    error.code === 'ERR_VIRGOSCORPIO_HUB_AI_EXTERNAL_CONTENT_DISABLED');

  assert.throws(() => evaluate({
    provider: 'anthropic',
    globalAllowedProviders: new Set(['anthropic']),
    policy: { allowed_providers: ['anthropic'], allow_external_content: false },
    allowExternalContent: true
  }), error => error.statusCode === 403 &&
    error.code === 'ERR_VIRGOSCORPIO_HUB_AI_EXTERNAL_CONTENT_DISABLED');
});

test('AI governance forces external provider input to confidential classification', () => {
  assert.throws(() => evaluate({
    provider: 'anthropic',
    globalAllowedProviders: new Set(['anthropic']),
    policy: {
      allowed_providers: ['anthropic'],
      allow_external_content: true,
      max_data_classification: 'internal'
    },
    allowExternalContent: true,
    body: { dataClassification: 'public' }
  }), error => error.statusCode === 403 &&
    error.code === 'ERR_VIRGOSCORPIO_HUB_AI_CLASSIFICATION_BLOCKED');

  assert.deepEqual(evaluate({
    provider: 'anthropic',
    globalAllowedProviders: new Set(['anthropic']),
    policy: {
      allowed_providers: ['anthropic'],
      allow_external_content: true,
      max_data_classification: 'confidential'
    },
    allowExternalContent: true,
    body: { dataClassification: 'public' }
  }), { provider: 'anthropic', classification: 'confidential' });
});

test('AI governance rejects invalid caller labels and malformed policy ceilings', () => {
  assert.throws(() => evaluate({ body: { dataClassification: 'restricted' } }),
    error => error.statusCode === 400 &&
      error.code === 'ERR_VIRGOSCORPIO_HUB_AI_CLASSIFICATION_INVALID');
  assert.throws(() => evaluate({ policy: { max_data_classification: 'unknown' } }),
    error => error.statusCode === 403 &&
      error.code === 'ERR_VIRGOSCORPIO_HUB_AI_CLASSIFICATION_BLOCKED');
});
