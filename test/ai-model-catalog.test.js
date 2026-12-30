'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createAIModelCatalog,
  parseAIModelCatalogRequired,
  AI_MODEL_CATALOG_MAX_BYTES
} = require('../packages/ai/src/model-catalog');

function providerInfo(overrides = {}) {
  return {
    provider: 'openai-compatible',
    model: 'vendor/model-v1',
    protocol: 'openai-chat-completions',
    mock: false,
    capabilities: {
      jsonSchema: 'endpoint-dependent',
      streaming: 'endpoint-dependent',
      jsonSchemaStreaming: false,
      tools: false,
      images: false,
      cancellation: true,
      usage: false
    },
    metadataCapabilities: { usage: true },
    ...overrides
  };
}

function entry(scope = 'api', profileId = 'api-default', overrides = {}) {
  return {
    scope,
    profileId,
    provider: 'openai-compatible',
    model: 'vendor/model-v1',
    protocol: 'openai-chat-completions',
    verifiedAt: '2026-12-23',
    sourceUrl: 'https://docs.vendor.example/models/model-v1',
    capabilities: {
      jsonSchema: 'endpoint-dependent',
      streaming: 'endpoint-dependent',
      jsonSchemaStreaming: false,
      tools: false,
      images: false,
      cancellation: true,
      usage: false
    },
    metadataCapabilities: { usage: true },
    contextWindowTokens: 131072,
    maxOutputTokens: 8192,
    ...overrides
  };
}

function json(entries) {
  return JSON.stringify({ version: 1, entries });
}

test('model catalog binds strict JSON Schema streaming as an independent exact capability', () => {
  const capabilities = {
    ...providerInfo().capabilities,
    jsonSchema: true,
    streaming: true,
    jsonSchemaStreaming: true
  };
  const catalog = createAIModelCatalog({
    rawJson: json([entry('api', 'api-default', { capabilities })]),
    scope: 'api',
    providers: [{
      profileId: 'api-default',
      providerInfo: providerInfo({ capabilities })
    }]
  });
  assert.equal(catalog.get('api-default').capabilities.jsonSchemaStreaming, true);
});

test('optional missing catalog preserves legacy provider configuration', () => {
  const catalog = createAIModelCatalog({
    scope: 'api',
    providers: [{ profileId: 'api-default', providerInfo: providerInfo() }]
  });
  assert.equal(catalog.configured, false);
  assert.equal(catalog.required, false);
  assert.deepEqual(catalog.entries, []);
  assert.equal(catalog.get('api-default'), null);
});

test('required catalog fails closed when an external provider has no catalog', () => {
  assert.throws(() => createAIModelCatalog({
    required: true,
    scope: 'api',
    providers: [{ profileId: 'api-default', providerInfo: providerInfo() }]
  }), { code: 'ERR_VIRGOSCORPIO_HUB_AI_MODEL_CATALOG_REQUIRED' });
});

test('required catalog does not block mock-only development deployments', () => {
  const catalog = createAIModelCatalog({
    required: true,
    scope: 'api',
    providers: [{ profileId: 'api-default', providerInfo: { provider: 'mock', mock: true } }]
  });
  assert.equal(catalog.configured, false);
  assert.equal(catalog.required, true);
});

test('one shared catalog validates API and worker entries independently by scope', () => {
  const apiEntry = entry('api', 'api-default');
  const workerEntry = entry('worker', 'primary-worker');
  const rawJson = json([apiEntry, workerEntry]);

  const apiCatalog = createAIModelCatalog({
    rawJson,
    scope: 'api',
    providers: [{ profileId: 'api-default', providerInfo: providerInfo() }]
  });
  const workerCatalog = createAIModelCatalog({
    rawJson,
    scope: 'worker',
    providers: [{ profileId: 'primary-worker', providerInfo: providerInfo() }]
  });

  assert.equal(apiCatalog.configured, true);
  assert.deepEqual(apiCatalog.entries.map(value => value.profileId), ['api-default']);
  assert.equal(apiCatalog.get('api-default').contextWindowTokens, 131072);
  assert.equal(apiCatalog.get('primary-worker'), null);
  assert.deepEqual(workerCatalog.entries.map(value => value.profileId), ['primary-worker']);
  assert.equal(workerCatalog.get('primary-worker').maxOutputTokens, 8192);
});

test('catalog requires an exact entry for every external provider in the current scope', () => {
  assert.throws(() => createAIModelCatalog({
    rawJson: json([entry('worker', 'primary-worker')]),
    scope: 'api',
    providers: [{ profileId: 'api-default', providerInfo: providerInfo() }]
  }), /no entries for the configured api providers/);
});

test('catalog rejects a missing provider profile entry', () => {
  assert.throws(() => createAIModelCatalog({
    rawJson: json([]),
    scope: 'api',
    providers: [{ profileId: 'api-default', providerInfo: providerInfo() }]
  }), /no entries for the configured api providers/);
});

test('catalog rejects stale entries in the current process scope', () => {
  assert.throws(() => createAIModelCatalog({
    rawJson: json([entry('worker', 'primary-worker'), entry('worker', 'stale-profile')]),
    scope: 'worker',
    providers: [{ profileId: 'primary-worker', providerInfo: providerInfo() }]
  }), /unused worker profile entry: stale-profile/);
});

test('catalog identity must exactly match provider, model and protocol', () => {
  for (const overrides of [
    { provider: 'anthropic-messages' },
    { model: 'vendor/other-model' },
    { protocol: 'openai-responses' }
  ]) {
    assert.throws(() => createAIModelCatalog({
      rawJson: json([entry('api', 'api-default', overrides)]),
      scope: 'api',
      providers: [{ profileId: 'api-default', providerInfo: providerInfo() }]
    }), /identity does not match/);
  }
});

test('catalog capabilities must exactly match effective provider capabilities', () => {
  const changed = entry();
  changed.capabilities.streaming = true;
  assert.throws(() => createAIModelCatalog({
    rawJson: json([changed]),
    scope: 'api',
    providers: [{ profileId: 'api-default', providerInfo: providerInfo() }]
  }), /capabilities must exactly match/);
});

test('catalog metadata capabilities must exactly match provider metadata capabilities', () => {
  const changed = entry();
  changed.metadataCapabilities.usage = false;
  assert.throws(() => createAIModelCatalog({
    rawJson: json([changed]),
    scope: 'api',
    providers: [{ profileId: 'api-default', providerInfo: providerInfo() }]
  }), /metadataCapabilities must exactly match/);
});

test('catalog rejects duplicate entries for the same scope and profile', () => {
  assert.throws(() => createAIModelCatalog({
    rawJson: json([entry(), entry()]),
    scope: 'api',
    providers: [{ profileId: 'api-default', providerInfo: providerInfo() }]
  }), /unique by scope and profileId/);
});

test('catalog rejects price, spend and unknown fields rather than inferring billing data', () => {
  const priced = { ...entry(), inputPricePerMillion: 0.25 };
  assert.throws(() => createAIModelCatalog({
    rawJson: json([priced]),
    scope: 'api',
    providers: [{ profileId: 'api-default', providerInfo: providerInfo() }]
  }), /does not match the supported model catalog contract/);
});

test('catalog source provenance must be HTTPS and contain no embedded credentials', () => {
  for (const sourceUrl of [
    'http://docs.vendor.example/models/model-v1',
    'https://user:password@docs.vendor.example/models/model-v1'
  ]) {
    assert.throws(() => createAIModelCatalog({
      rawJson: json([entry('api', 'api-default', { sourceUrl })]),
      scope: 'api',
      providers: [{ profileId: 'api-default', providerInfo: providerInfo() }]
    }), /sourceUrl must be an HTTPS/);
  }
});

test('catalog rejects model identifiers with surrounding whitespace or Unicode control characters', () => {
  for (const model of [' vendor/model-v1', 'vendor/model-v1 ', 'vendor/model-\u007f']) {
    assert.throws(() => createAIModelCatalog({
      rawJson: json([entry('api', 'api-default', { model })]),
      scope: 'api',
      providers: [{ profileId: 'api-default', providerInfo: providerInfo({ model }) }]
    }), /identity is invalid/);
  }
});

test('catalog capability maps enforce the schema property-count limits', () => {
  const capabilities = Object.fromEntries(Array.from({ length: 33 }, (_, index) => ['cap' + index, true]));
  const metadataCapabilities = Object.fromEntries(Array.from({ length: 17 }, (_, index) => ['meta' + index, true]));
  assert.throws(() => createAIModelCatalog({
    rawJson: json([entry('api', 'api-default', { capabilities })]),
    scope: 'api',
    providers: [{ profileId: 'api-default', providerInfo: providerInfo({ capabilities }) }]
  }), /cannot contain more than 32/);
  assert.throws(() => createAIModelCatalog({
    rawJson: json([entry('api', 'api-default', { metadataCapabilities })]),
    scope: 'api',
    providers: [{ profileId: 'api-default', providerInfo: providerInfo({ metadataCapabilities }) }]
  }), /cannot contain more than 16/);
});

test('catalog provenance rejects query and fragment components', () => {
  for (const sourceUrl of [
    'https://docs.vendor.example/models/model-v1?token=secret',
    'https://docs.vendor.example/models/model-v1#private-fragment'
  ]) {
    assert.throws(() => createAIModelCatalog({
      rawJson: json([entry('api', 'api-default', { sourceUrl })]),
      scope: 'api',
      providers: [{ profileId: 'api-default', providerInfo: providerInfo() }]
    }), /without credentials, query, or fragment/);
  }
});

test('catalog verification date must be a valid ISO calendar date', () => {
  assert.throws(() => createAIModelCatalog({
    rawJson: json([entry('api', 'api-default', { verifiedAt: '2026-02-30' })]),
    scope: 'api',
    providers: [{ profileId: 'api-default', providerInfo: providerInfo() }]
  }), /valid ISO calendar date/);
});

test('catalog accepts past and current UTC dates but rejects future dates across UTC midnight', t => {
  const timers = t.mock.timers;
  timers.enable({
    apis: ['Date'],
    now: Date.UTC(2026, 11, 27, 23, 59, 59, 999)
  });

  const createCatalogForDate = verifiedAt => createAIModelCatalog({
    rawJson: json([entry('api', 'api-default', { verifiedAt })]),
    scope: 'api',
    providers: [{ profileId: 'api-default', providerInfo: providerInfo() }]
  });

  try {
    assert.equal(createCatalogForDate('2026-12-26').get('api-default').verifiedAt, '2026-12-26');
    assert.equal(createCatalogForDate('2026-12-27').get('api-default').verifiedAt, '2026-12-27');
    assert.throws(
      () => createCatalogForDate('2026-12-28'),
      /verifiedAt cannot be later than the current UTC calendar date/
    );

    timers.setTime(Date.UTC(2026, 11, 28, 0, 0, 0, 0));
    assert.equal(createCatalogForDate('2026-12-28').get('api-default').verifiedAt, '2026-12-28');
    assert.throws(
      () => createCatalogForDate('2026-12-29'),
      /verifiedAt cannot be later than the current UTC calendar date/
    );
  } finally {
    timers.reset();
  }
});

test('optional model limits are bounded and internally consistent', () => {
  for (const overrides of [
    { contextWindowTokens: 0 },
    { maxOutputTokens: 10_000_001 },
    { contextWindowTokens: 8192, maxOutputTokens: 16384 }
  ]) {
    assert.throws(() => createAIModelCatalog({
      rawJson: json([entry('api', 'api-default', overrides)]),
      scope: 'api',
      providers: [{ profileId: 'api-default', providerInfo: providerInfo() }]
    }));
  }
});

test('catalog document is versioned, bounded and strict JSON', () => {
  assert.throws(() => createAIModelCatalog({
    rawJson: '{invalid',
    scope: 'api',
    providers: []
  }), /valid JSON/);
  assert.throws(() => createAIModelCatalog({
    rawJson: JSON.stringify({ version: 2, entries: [] }),
    scope: 'api',
    providers: []
  }), /version 1/);
  assert.throws(() => createAIModelCatalog({
    rawJson: ' '.repeat(AI_MODEL_CATALOG_MAX_BYTES + 1),
    scope: 'api',
    providers: []
  }), /no larger than/);
});

test('optional budget capability is exact, explicit, and does not change legacy capability maps', () => {
  const providerBinding = {
    profileId: 'api-default',
    providerInfo: {
      ...providerInfo(),
      budgetCapabilities: { boundedTextGeneration: true }
    }
  };
  const catalogEntry = {
    ...entry('api', 'api-default'),
    budgetCapabilities: { boundedTextGeneration: true }
  };
  const catalog = createAIModelCatalog({
    rawJson: json([catalogEntry]),
    scope: 'api',
    providers: [providerBinding]
  });
  assert.equal(catalog.get('api-default').budgetCapabilities.boundedTextGeneration, true);
  assert.throws(() => createAIModelCatalog({
    rawJson: json([{ ...catalogEntry, budgetCapabilities: { boundedTextGeneration: false } }]),
    scope: 'api',
    providers: [providerBinding]
  }), /boundedTextGeneration=true/);
  assert.throws(() => createAIModelCatalog({
    rawJson: json([catalogEntry]),
    scope: 'api',
    providers: [{ profileId: 'api-default', providerInfo: {
      ...providerInfo(), budgetCapabilities: { boundedTextGeneration: false }
    } }]
  }), /budgetCapabilities must exactly match/);
});

test('catalog required flag accepts only explicit boolean values', () => {
  assert.equal(parseAIModelCatalogRequired(undefined), false);
  assert.equal(parseAIModelCatalogRequired('false'), false);
  assert.equal(parseAIModelCatalogRequired(false), false);
  assert.equal(parseAIModelCatalogRequired('true'), true);
  assert.equal(parseAIModelCatalogRequired(true), true);
  assert.throws(() => parseAIModelCatalogRequired('yes'), /must be true or false/);
});

test('catalog API scope reserves the api-default profile identity', () => {
  assert.throws(() => createAIModelCatalog({
    rawJson: json([entry('api', 'other-api-profile')]),
    scope: 'api',
    providers: []
  }), /identity is invalid/);
});

test('catalog preserves exact bounded model identifiers accepted by provider profile configuration', () => {
  const model = 'vendor/model@revision 1';
  const catalog = createAIModelCatalog({
    rawJson: json([entry('api', 'api-default', { model })]),
    scope: 'api',
    providers: [{ profileId: 'api-default', providerInfo: providerInfo({ model }) }]
  });
  assert.equal(catalog.get('api-default').model, model);
});


test('catalog binds explicit non-default endpoint request options exactly', () => {
  const requestOptions = {
    includeResponseFormat: false,
    includeTemperature: false
  };
  const catalogEntry = {
    ...entry('api', 'api-default'),
    requestOptions
  };
  const providerBinding = {
    profileId: 'api-default',
    providerInfo: providerInfo({ requestOptions })
  };
  const catalog = createAIModelCatalog({
    rawJson: json([catalogEntry]),
    scope: 'api',
    providers: [providerBinding]
  });
  assert.deepEqual(catalog.get('api-default').requestOptions, requestOptions);

  assert.throws(() => createAIModelCatalog({
    rawJson: json([entry('api', 'api-default')]),
    scope: 'api',
    providers: [providerBinding]
  }), /requestOptions must exactly match/);

  assert.throws(() => createAIModelCatalog({
    rawJson: json([{
      ...catalogEntry,
      requestOptions: { includeTemperature: false }
    }]),
    scope: 'api',
    providers: [providerBinding]
  }), /requestOptions must exactly match/);

  assert.throws(() => createAIModelCatalog({
    rawJson: json([{
      ...catalogEntry,
      requestOptions: { includeResponseFormat: true }
    }]),
    scope: 'api',
    providers: [providerBinding]
  }), /requestOptions must contain only explicit false request overrides/);

  assert.throws(() => createAIModelCatalog({
    rawJson: json([catalogEntry]),
    scope: 'api',
    providers: [{
      profileId: 'api-default',
      providerInfo: providerInfo()
    }]
  }), /requestOptions must exactly match/);
});
