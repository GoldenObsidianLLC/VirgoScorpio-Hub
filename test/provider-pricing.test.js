'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createAIProviderPricingCatalog,
  estimateAIProviderUsageCost
} = require('../packages/ai/src/provider-pricing');

const NOW = Date.parse('2026-12-24T12:00:00.000Z');
const provider = {
  profileId: 'gateway-primary',
  providerInfo: { provider: 'openai-compatible', model: 'model-pinned', protocol: 'chat-completions' }
};
const entry = {
  scope: 'worker',
  profileId: 'gateway-primary',
  provider: 'openai-compatible',
  model: 'model-pinned',
  protocol: 'chat-completions',
  currency: 'USD',
  inputPerMillion: '0.150000',
  outputPerMillion: '0.600000',
  cachedInputPerMillion: '0.075000',
  sourceUrl: 'https://provider.example/pricing',
  verifiedAt: '2026-12-24'
};
function catalog(overrides = {}, options = {}) {
  return createAIProviderPricingCatalog({
    rawJson: JSON.stringify({ version: 1, maxAgeDays: 30, entries: [{ ...entry, ...overrides }] }),
    scope: 'worker',
    providers: [provider],
    now: NOW,
    ...options
  });
}

test('pricing catalog validates exact provider binding and records deployment-owned provenance', () => {
  const result = catalog();
  assert.equal(result.configured, true);
  assert.equal(result.get('gateway-primary').currency, 'USD');
  assert.equal(result.get('gateway-primary').sourceUrl, entry.sourceUrl);
  assert.equal(result.get('gateway-primary').verifiedAt, '2026-12-24');
});

test('cost estimation uses provider-reported input/output counts and cached-input subset without double counting', () => {
  const result = catalog().estimate('gateway-primary', {
    inputTokens: 1_000_000,
    outputTokens: 500_000,
    cachedInputTokens: 200_000,
    reasoningTokens: 100_000,
    toolUseTokens: 20_000
  });
  // 800k * $0.15 + 200k * $0.075 + 500k * $0.60 = $0.435.
  assert.deepEqual(result, {
    currency: 'USD',
    estimatedCostMicros: 435_000,
    pricingVerifiedAt: '2026-12-24',
    pricingProfileId: 'gateway-primary',
    pricingSourceUrl: entry.sourceUrl,
    inputRateMicros: 150000,
    outputRateMicros: 600000,
    cachedInputRateMicros: 75000
  });
});

test('missing or inconsistent usage never becomes a zero-cost estimate', () => {
  const price = catalog().get('gateway-primary');
  assert.equal(estimateAIProviderUsageCost(price, { inputTokens: 5 }), null);
  assert.equal(estimateAIProviderUsageCost(price, { inputTokens: 5, outputTokens: 2, cachedInputTokens: 6 }), null);
  assert.equal(estimateAIProviderUsageCost(price, null), null);
});

test('missing pricing is optional by default and required mode fails closed for external providers', () => {
  assert.equal(createAIProviderPricingCatalog({ scope: 'worker', providers: [provider] }).configured, false);
  assert.throws(() => createAIProviderPricingCatalog({
    scope: 'worker', providers: [provider], required: true
  }), /AI_PROVIDER_PRICING_REQUIRED/);
});

test('pricing identity mismatch, duplicate, stale, and unsupported fields fail closed', () => {
  assert.throws(() => catalog({ model: 'different-model' }), /identity does not match/);
  assert.throws(() => catalog({ verifiedAt: '2026-11-01' }), /stale/);
  assert.throws(() => catalog({ guessedField: true }), /unsupported or missing/);
  assert.throws(() => createAIProviderPricingCatalog({
    rawJson: JSON.stringify({ version: 1, maxAgeDays: 30, entries: [entry, entry] }),
    scope: 'worker', providers: [provider], now: NOW
  }), /unique/);
});

test('rates must be decimal strings with bounded precision and no implicit numeric coercion', () => {
  assert.throws(() => catalog({ inputPerMillion: 0.15 }), /decimal string/);
  assert.throws(() => catalog({ outputPerMillion: '0.1234567' }), /decimal string/);
  assert.throws(() => catalog({ currency: 'usd' }), /identity is invalid/);
});

test('API scope only accepts the fixed api-default profile identifier', () => {
  assert.throws(() => createAIProviderPricingCatalog({
    rawJson: JSON.stringify({ version: 1, maxAgeDays: 30, entries: [{ ...entry, scope: 'api' }] }),
    scope: 'api',
    providers: [{ profileId: 'api-other', providerInfo: provider.providerInfo }],
    now: NOW
  }), /invalid/);
});

test('pricing estimator rejects a provider/model/protocol identity drift at the usage boundary', () => {
  const pricing = catalog();
  assert.equal(pricing.estimate('gateway-primary', { inputTokens: 1, outputTokens: 1 }, {
    provider: 'anthropic', model: 'model-pinned', protocol: 'chat-completions'
  }), null);
  assert.equal(pricing.estimate('gateway-primary', { inputTokens: 1, outputTokens: 1 }, {
    provider: 'openai-compatible', model: 'model-pinned', protocol: 'different-protocol'
  }), null);
});

test('pricing required flag rejects ambiguous values', () => {
  assert.throws(() => createAIProviderPricingCatalog({ scope: 'worker', required: 'yes' }), /options are invalid/);
});

test('pricing JSON Schema is versioned, bounded, and rejects undeclared billing fields', () => {
  const schema = require('../config/ai-provider-pricing.schema.json');
  assert.equal(schema.properties.version.const, 1);
  assert.equal(schema.properties.maxAgeDays.maximum, 365);
  assert.equal(schema.properties.entries.maxItems, 128);
  assert.equal(schema.$defs.entry.additionalProperties, false);
  assert.equal(schema.$defs.entry.properties.inputPerMillion.type, 'string');
  assert.equal(Object.hasOwn(schema.$defs.entry.properties, 'price'), false);
});
