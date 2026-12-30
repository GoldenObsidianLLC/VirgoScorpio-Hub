'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  calculateAIProviderBudgetReservation,
  createAIProviderBudgetCatalog,
  parseAIProviderBudgetRequired
} = require('../packages/ai/src/provider-budget');

const provider = {
  profileId: 'gateway-primary',
  providerInfo: {
    provider: 'openai-compatible',
    model: 'model-pinned',
    protocol: 'chat-completions',
    providerAccountRef: 'provider-account-test',
    capabilities: { usage: true, tools: false, images: false },
    budgetCapabilities: { boundedTextGeneration: true },
    metadataCapabilities: { usage: true }
  }
};
const pricing = {
  currency: 'USD',
  inputRateMicros: 150_000,
  outputRateMicros: 600_000,
  cachedInputRateMicros: 250_000,
  verifiedAt: '2026-12-24',
  sourceUrl: 'https://provider.example/pricing'
};
const model = {
  contextWindowTokens: 128_000,
  maxOutputTokens: 8_192,
  verifiedAt: '2026-12-24',
  capabilities: { tools: false, images: false },
  budgetCapabilities: { boundedTextGeneration: true }
};
const entry = {
  scope: 'worker',
  profileId: 'gateway-primary',
  provider: 'openai-compatible',
  model: 'model-pinned',
  protocol: 'chat-completions',
  operations: ['content_assist'],
  currency: 'USD',
  maxCostPerTaskMicros: '1000000',
  maxCostPerSiteDayMicros: '5000000'
};
function catalog(overrides = {}, options = {}) {
  return createAIProviderBudgetCatalog({
    rawJson: JSON.stringify({ version: 1, entries: [{ ...entry, ...overrides }] }),
    scope: 'worker',
    providers: [provider],
    pricingCatalog: { version: 1, get: () => pricing, maxAgeDays: 30 },
    modelCatalog: { get: () => model },
    maxOutputTokens: 6_000,
    ...options
  });
}

test('budget reservation upper bound uses full documented input context and enforced output ceiling', () => {
  const result = calculateAIProviderBudgetReservation({
    pricingEntry: pricing, modelEntry: model, maxOutputTokens: 6_000
  });
  // 128k input at the higher cached-input rate + 6k output at the output rate.
  assert.equal(result.inputTokenUpperBound, 128_000);
  assert.equal(result.outputTokenUpperBound, 6_000);
  assert.equal(result.reservedCostMicros, 35_600n);
  assert.equal(result.currency, 'USD');
});

test('budget catalog binds exact identity, currency and per-task/per-day limits', () => {
  const result = catalog();
  assert.equal(result.configured, true);
  assert.equal(result.get('gateway-primary').reservedCostMicros, '35600');
  assert.equal(result.get('gateway-primary').maxCostPerTaskMicros, '1000000');
  assert.equal(result.get('gateway-primary').currency, 'USD');
  assert.equal(result.get('gateway-primary').providerAccountRef, 'provider-account-test');
  assert.equal(result.get('gateway-primary').pricingVersion, 1);
  assert.equal(result.get('gateway-primary').inputRateMicros, '150000');
  assert.equal(result.get('gateway-primary').outputRateMicros, '600000');
  assert.equal(result.get('gateway-primary').cachedInputRateMicros, '250000');
  assert.equal(result.get('gateway-primary', 'content_assist').profileId, 'gateway-primary');
  assert.equal(result.get('gateway-primary', 'seo'), null);
});

test('budget is optional by default and required mode fails closed without an entry', () => {
  assert.equal(createAIProviderBudgetCatalog({
    scope: 'worker', providers: [provider]
  }).configured, false);
  assert.throws(() => createAIProviderBudgetCatalog({
    scope: 'worker', providers: [provider], required: true
  }), /AI_PROVIDER_BUDGET_REQUIRED/);
});

test('missing pricing/model limits or usage capability cannot enable a budget', () => {
  assert.throws(() => catalog({}, { pricingCatalog: null }), /requires exact pricing verified within 30 days/);
  assert.throws(() => catalog({}, { modelCatalog: null }), /requires exact pricing verified within 30 days/);
  assert.throws(() => createAIProviderBudgetCatalog({
    rawJson: JSON.stringify({ version: 1, entries: [entry] }),
    scope: 'worker',
    providers: [{ ...provider, providerInfo: { ...provider.providerInfo, capabilities: { usage: false } } }],
    pricingCatalog: { version: 1, get: () => pricing, maxAgeDays: 30 }, modelCatalog: { get: () => model }
  }), /usage support/);
});

test('missing model bounds, excessive output ceiling, and per-task underfunding fail closed', () => {
  assert.throws(() => catalog({}, {
    modelCatalog: { get: () => ({ maxOutputTokens: 8_192, verifiedAt: '2026-12-24' }) }
  }), /safe token-cost reservation/);
  assert.throws(() => catalog({}, { maxOutputTokens: 9_000 }), /safe token-cost reservation/);
  assert.throws(() => catalog({ maxCostPerTaskMicros: '1000' }), /per-task budget is below/);
});

test('stale evidence and adapters without an explicit bounded-text contract cannot reserve', () => {
  assert.throws(() => catalog({}, {
    pricingCatalog: { get: () => pricing, maxAgeDays: 31 }
  }), /verified within 30 days/);
  assert.throws(() => catalog({}, {
    modelCatalog: { get: () => ({ ...model, verifiedAt: '2026-11-23' }) }
  }), /verified within 30 days/);
  assert.throws(() => createAIProviderBudgetCatalog({
    rawJson: JSON.stringify({ version: 1, entries: [entry] }),
    scope: 'worker',
    providers: [{
      profileId: 'gateway-primary',
      providerInfo: { ...provider.providerInfo, budgetCapabilities: { boundedTextGeneration: false } }
    }],
    pricingCatalog: { version: 1, get: () => pricing, maxAgeDays: 30 },
    modelCatalog: { get: () => model },
    maxOutputTokens: 6_000
  }), /tested bounded text generation/);
});

test('same-currency profiles must agree on the site/day cap', () => {
  const second = { ...entry, profileId: 'gateway-secondary', model: 'model-secondary',
    maxCostPerTaskMicros: '1000000', maxCostPerSiteDayMicros: '6000000' };
  assert.throws(() => createAIProviderBudgetCatalog({
    rawJson: JSON.stringify({ version: 1, entries: [entry, second] }),
    scope: 'worker',
    providers: [
      provider,
      { profileId: 'gateway-secondary', providerInfo: { ...provider.providerInfo, model: 'model-secondary' } }
    ],
    pricingCatalog: { version: 1, get: () => pricing, maxAgeDays: 30 },
    modelCatalog: { get: () => model },
    maxOutputTokens: 6_000
  }), /same per-site\/day budget/);
});

test('API and worker profiles cannot bypass a shared currency site/day ceiling', () => {
  const apiEntry = {
    ...entry,
    scope: 'api',
    profileId: 'api-default',
    maxCostPerSiteDayMicros: '6000000'
  };
  assert.throws(() => createAIProviderBudgetCatalog({
    rawJson: JSON.stringify({ version: 1, entries: [entry, apiEntry] }),
    scope: 'worker',
    providers: [provider],
    pricingCatalog: { version: 1, get: () => pricing, maxAgeDays: 30 },
    modelCatalog: { get: () => model },
    maxOutputTokens: 6_000
  }), /same per-site\/day budget/);
});

test('budget policy rejects stale identity, duplicate entries, invalid currencies and unknown fields', () => {
  assert.throws(() => catalog({ provider: 'anthropic' }), /identity does not match/);
  assert.throws(() => catalog({ currency: 'usd' }), /identity is invalid/);
  assert.throws(() => catalog({ operations: ['billing'] }), /identity is invalid/);
  assert.throws(() => catalog({ guessedPrice: '0.01' }), /unsupported or missing/);
  assert.throws(() => createAIProviderBudgetCatalog({
    rawJson: JSON.stringify({ version: 1, entries: [entry, entry] }),
    scope: 'worker', providers: [provider],
    pricingCatalog: { version: 1, get: () => pricing, maxAgeDays: 30 }, modelCatalog: { get: () => model }
  }), /unique/);
});

test('API budget entries require the fixed api-default profile identifier', () => {
  assert.throws(() => createAIProviderBudgetCatalog({
    rawJson: JSON.stringify({ version: 1, entries: [{ ...entry, scope: 'api' }] }),
    scope: 'api',
    providers: [{ profileId: 'api-other', providerInfo: provider.providerInfo }],
    pricingCatalog: { version: 1, get: () => pricing, maxAgeDays: 30 }, modelCatalog: { get: () => model }
  }), /identity is invalid/);
});

test('budget JSON Schema is versioned and denies undeclared billing fields', () => {
  const schema = require('../config/ai-provider-budget.schema.json');
  assert.equal(schema.properties.version.const, 1);
  assert.equal(schema.properties.entries.maxItems, 128);
  assert.equal(schema.$defs.entry.additionalProperties, false);
  assert.equal(schema.$defs.entry.properties.maxCostPerTaskMicros.$ref, '#/$defs/microUnits');
  assert.deepEqual(schema.$defs.entry.properties.operations.items.enum,
    ['page_draft', 'content_assist', 'seo', 'translate']);
  assert.equal(Object.hasOwn(schema.$defs.entry.properties, 'price'), false);
});

test('required flag rejects ambiguous values', () => {
  assert.equal(parseAIProviderBudgetRequired(undefined), false);
  assert.equal(parseAIProviderBudgetRequired('true'), true);
  assert.throws(() => parseAIProviderBudgetRequired('yes'), /must be true or false/);
});

test('budget catalog rejects unsafe provider account scope references', () => {
  const unsafeProvider = { ...provider, providerInfo: {
    ...provider.providerInfo, providerAccountRef: 'account scope with spaces'
  } };
  assert.throws(() => catalog({}, { providers: [unsafeProvider] }), /bounded non-secret identifier/);
});
