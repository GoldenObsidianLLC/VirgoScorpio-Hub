'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  AI_DATA_PROCESSING_POLICY_VERSION,
  createAIDataProcessingPolicy,
  parseAIDataProcessingPolicyRequired
} = require('../packages/ai/src/data-processing-policy');

function provider(profileId = 'api-default', overrides = {}) {
  return {
    profileId,
    providerInfo: {
      provider: 'openai-compatible',
      model: 'vendor/model-v1',
      protocol: 'openai-chat-completions',
      endpointBaseUrl: 'https://gateway.vendor.example/v1',
      ...overrides
    }
  };
}

function entry(overrides = {}) {
  return {
    scope: 'api',
    profileId: 'api-default',
    provider: 'openai-compatible',
    model: 'vendor/model-v1',
    protocol: 'openai-chat-completions',
    endpointBaseUrl: 'https://gateway.vendor.example/v1',
    processingRegions: ['us-east-1'],
    storageRegions: ['us-east-1'],
    retentionDays: 30,
    trainingUse: false,
    sourceUrl: 'https://docs.vendor.example/data-processing',
    verifiedAt: '2026-12-01',
    ...overrides
  };
}

function policy(entries = [entry()], policyOverrides = {}) {
  return JSON.stringify({
    version: AI_DATA_PROCESSING_POLICY_VERSION,
    policy: {
      allowedProcessingRegions: ['us-east-1'],
      allowedStorageRegions: ['us-east-1'],
      maxRetentionDays: 30,
      allowTrainingUse: false,
      ...policyOverrides
    },
    entries
  });
}

function utcDateDaysAgo(days) {
  const date = new Date();
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}

test('valid deployment-owned policy binds exact API provider and endpoint metadata', () => {
  const result = createAIDataProcessingPolicy({
    rawJson: policy(),
    required: true,
    scope: 'api',
    providers: [provider()]
  });
  assert.equal(result.configured, true);
  assert.equal(result.required, true);
  assert.equal(result.get('api-default').endpointBaseUrl, 'https://gateway.vendor.example/v1');
  assert.deepEqual(result.get('api-default').processingRegions, ['us-east-1']);
  assert.equal(Object.isFrozen(result), true);
  assert.equal(Object.isFrozen(result.get('api-default')), true);
});

test('optional policy may be absent while required external policy fails closed', () => {
  assert.equal(createAIDataProcessingPolicy({
    scope: 'api',
    providers: [provider()]
  }).configured, false);
  assert.throws(() => createAIDataProcessingPolicy({
    rawJson: '',
    required: true,
    scope: 'api',
    providers: [provider()]
  }), error => error.code === 'ERR_VIRGOSCORPIO_HUB_AI_DATA_PROCESSING_POLICY_REQUIRED');
});

test('mock-only deployments do not require a provider data-processing entry', () => {
  const result = createAIDataProcessingPolicy({
    required: true,
    scope: 'api',
    providers: [{ profileId: 'api-default', providerInfo: { provider: 'mock', mock: true } }]
  });
  assert.equal(result.configured, false);
});

test('configured policy requires a current-scope entry for every external provider', () => {
  assert.throws(() => createAIDataProcessingPolicy({
    rawJson: policy([]),
    scope: 'api',
    providers: [provider()]
  }), /contains no entries for configured api providers/);
  assert.throws(() => createAIDataProcessingPolicy({
    rawJson: policy(),
    scope: 'api',
    providers: [provider('api-default'), provider('api-secondary')]
  }), /missing provider profile api-secondary/);
});

test('shared API and worker entries are isolated by process scope', () => {
  const workerEntry = entry({
    scope: 'worker',
    profileId: 'worker-primary',
    endpointBaseUrl: 'https://worker.vendor.example/v1'
  });
  const result = createAIDataProcessingPolicy({
    rawJson: policy([entry(), workerEntry]),
    scope: 'api',
    providers: [provider()]
  });
  assert.deepEqual(result.entries.map(item => item.profileId), ['api-default']);
});

test('mock profiles are excluded while external profiles still require exact entries', () => {
  const result = createAIDataProcessingPolicy({
    rawJson: policy(),
    scope: 'api',
    providers: [
      provider(),
      { profileId: 'local-mock', providerInfo: { provider: 'mock', mock: true } }
    ]
  });
  assert.equal(result.entries.length, 1);
});

test('provider, model, protocol and exact endpoint base URL must all match', () => {
  for (const overrides of [
    { provider: 'anthropic' },
    { model: 'vendor/other-model' },
    { protocol: 'anthropic-messages' },
    { endpointBaseUrl: 'https://gateway.vendor.example/other-path' }
  ]) {
    assert.throws(() => createAIDataProcessingPolicy({
      rawJson: policy(),
      scope: 'api',
      providers: [provider('api-default', overrides)]
    }), /identity does not match/);
  }
});

test('processing and storage regions must be within deployment allowlists', () => {
  assert.throws(() => createAIDataProcessingPolicy({
    rawJson: policy([entry({ processingRegions: ['eu-west-1'] })]),
    scope: 'api',
    providers: [provider()]
  }), /processing region outside/);
  assert.throws(() => createAIDataProcessingPolicy({
    rawJson: policy([entry({ storageRegions: ['eu-west-1'] })]),
    scope: 'api',
    providers: [provider()]
  }), /storage region outside/);
});

test('retention and training-use declarations must satisfy deployment policy', () => {
  assert.throws(() => createAIDataProcessingPolicy({
    rawJson: policy([entry({ retentionDays: 31 })]),
    scope: 'api',
    providers: [provider()]
  }), /retention exceeds/);
  assert.throws(() => createAIDataProcessingPolicy({
    rawJson: policy([entry({ trainingUse: true })]),
    scope: 'api',
    providers: [provider()]
  }), /training use that the deployment policy prohibits/);
  assert.doesNotThrow(() => createAIDataProcessingPolicy({
    rawJson: policy([entry({ trainingUse: true })], { allowTrainingUse: true }),
    scope: 'api',
    providers: [provider()]
  }));
});

test('retained data requires an explicit storage region; zero-retention may declare none', () => {
  assert.throws(() => createAIDataProcessingPolicy({
    rawJson: policy([entry({ storageRegions: [] })]),
    scope: 'api',
    providers: [provider()]
  }), /retention without a storage region/);
  assert.doesNotThrow(() => createAIDataProcessingPolicy({
    rawJson: policy([entry({ storageRegions: [], retentionDays: 0 })]),
    scope: 'api',
    providers: [provider()]
  }));
});

test('region identifiers must be lowercase, unique and bounded', () => {
  assert.throws(() => createAIDataProcessingPolicy({
    rawJson: policy([entry({ processingRegions: ['US-East-1'] })]),
    scope: 'api',
    providers: [provider()]
  }), /invalid lowercase region/);
  assert.throws(() => createAIDataProcessingPolicy({
    rawJson: policy([entry({ processingRegions: Array.from({ length: 17 }, (_, index) => 'region-' + index) })]),
    scope: 'api', providers: [provider()]
  }), /between 1 and 16/);
  assert.throws(() => createAIDataProcessingPolicy({
    rawJson: policy([entry({ processingRegions: ['us-east-1', 'us-east-1'] })]),
    scope: 'api',
    providers: [provider()]
  }), /duplicate regions/);
});

test('endpoint base URLs are exact, normalized and safe', () => {
  for (const endpointBaseUrl of [
    'https://user:secret@gateway.vendor.example/v1',
    'https://gateway.vendor.example/v1?token=secret',
    'https://gateway.vendor.example/v1#fragment',
    'http://gateway.vendor.example/v1'
  ]) {
    assert.throws(() => createAIDataProcessingPolicy({
      rawJson: policy([entry({ endpointBaseUrl })]),
      scope: 'api',
      providers: [provider()]
    }), /endpointBaseUrl/);
  }
  assert.doesNotThrow(() => createAIDataProcessingPolicy({
    rawJson: policy([entry({ endpointBaseUrl: 'http://127.0.0.1:8000/v1' })]),
    scope: 'api',
    providers: [provider('api-default', { endpointBaseUrl: 'http://127.0.0.1:8000/v1' })]
  }));
});

test('source provenance must be HTTPS and verified no later than today', () => {
  for (const sourceUrl of [
    'http://docs.vendor.example/data',
    'https://user:secret@docs.vendor.example/data',
    'https://@docs.vendor.example/data',
    'https://docs.vendor.example/data?token=secret',
    'https://docs.vendor.example/data#fragment'
  ]) {
    assert.throws(() => createAIDataProcessingPolicy({
      rawJson: policy([entry({ sourceUrl })]),
      scope: 'api',
      providers: [provider()]
    }), /sourceUrl/);
  }
  assert.throws(() => createAIDataProcessingPolicy({
    rawJson: policy([entry({ verifiedAt: '2999-01-01' })]),
    scope: 'api',
    providers: [provider()]
  }), /no later than today/);
});

test('catalog rejects duplicate, stale, unused and wrong-scope profile bindings', () => {
  assert.throws(() => createAIDataProcessingPolicy({
    rawJson: policy([entry(), entry()]),
    scope: 'api',
    providers: [provider()]
  }), /unique by scope and profileId/);
  assert.throws(() => createAIDataProcessingPolicy({
    rawJson: policy([
      entry({ scope: 'worker', profileId: 'worker-primary' }),
      entry({ scope: 'worker', profileId: 'worker-stale' })
    ]),
    scope: 'worker',
    providers: [provider('worker-primary')]
  }), /unused worker profile entry/);
  assert.throws(() => createAIDataProcessingPolicy({
    rawJson: policy([entry({ scope: 'worker', profileId: 'worker-stale' })]),
    scope: 'api',
    providers: [provider()]
  }), /contains no entries for configured api providers/);
});

test('policy rejects unknown fields, unsupported versions and invalid API profile identifiers', () => {
  const parsed = JSON.parse(policy());
  parsed.unexpected = true;
  assert.throws(() => createAIDataProcessingPolicy({
    rawJson: JSON.stringify(parsed), scope: 'api', providers: [provider()]
  }), /unsupported or missing fields/);
  assert.throws(() => createAIDataProcessingPolicy({
    rawJson: JSON.stringify({ ...JSON.parse(policy()), version: 2 }),
    scope: 'api', providers: [provider()]
  }), /use version 1/);
  assert.throws(() => createAIDataProcessingPolicy({
    rawJson: policy([entry({ profileId: 'api-other' })]),
    scope: 'api', providers: [provider()]
  }), /entry identity is invalid/);
});

test('required flag accepts only explicit boolean forms', () => {
  for (const [value, expected] of [[undefined, false], ['', false], [true, true], ['true', true], [false, false], ['false', false]]) {
    assert.equal(parseAIDataProcessingPolicyRequired(value), expected);
  }
  for (const value of ['yes', '1', 1, null]) {
    assert.throws(() => parseAIDataProcessingPolicyRequired(value), /must be true or false/);
  }
});

test('maxEvidenceAgeDays is optional and legacy v1 policies retain their existing behavior', () => {
  const legacy = createAIDataProcessingPolicy({
    rawJson: policy([entry({ verifiedAt: utcDateDaysAgo(3651) })]),
    scope: 'api',
    providers: [provider()]
  });
  assert.equal(legacy.policy.maxEvidenceAgeDays, undefined);

  for (const value of [0, -1, 3651, 1.5, '30', null]) {
    assert.throws(() => createAIDataProcessingPolicy({
      rawJson: policy([entry()], { maxEvidenceAgeDays: value }),
      scope: 'api',
      providers: [provider()]
    }), /maxEvidenceAgeDays/);
  }
});

test('configured maxEvidenceAgeDays accepts the age boundary and rejects older evidence', () => {
  const maxEvidenceAgeDays = 30;
  const accepted = createAIDataProcessingPolicy({
    rawJson: policy([entry({ verifiedAt: utcDateDaysAgo(maxEvidenceAgeDays) })], { maxEvidenceAgeDays }),
    scope: 'api',
    providers: [provider()]
  });
  assert.equal(accepted.policy.maxEvidenceAgeDays, maxEvidenceAgeDays);

  assert.throws(() => createAIDataProcessingPolicy({
    rawJson: policy([entry({ verifiedAt: utcDateDaysAgo(maxEvidenceAgeDays + 1) })], { maxEvidenceAgeDays }),
    scope: 'api',
    providers: [provider()]
  }), /processing evidence exceeds the deployment maxEvidenceAgeDays limit/);
});

test('maxEvidenceAgeDays applies only to the current process scope', () => {
  const staleWorkerEntry = entry({
    scope: 'worker',
    profileId: 'worker-primary',
    verifiedAt: utcDateDaysAgo(60)
  });
  assert.doesNotThrow(() => createAIDataProcessingPolicy({
    rawJson: policy([entry({ verifiedAt: utcDateDaysAgo(1) }), staleWorkerEntry], { maxEvidenceAgeDays: 30 }),
    scope: 'api',
    providers: [provider()]
  }));
});

test('the JSON Schema is valid JSON and declares strict versioned policy fields', () => {
  const schema = JSON.parse(fs.readFileSync(
    path.resolve(__dirname, '../config/ai-data-processing-policy.schema.json'), 'utf8'
  ));
  assert.equal(schema.properties.version.const, 1);
  assert.equal(schema.additionalProperties, false);
  assert.equal(schema.properties.entries.maxItems, 128);
  assert.equal(schema.properties.policy.properties.maxEvidenceAgeDays.minimum, 1);
  assert.equal(schema.properties.policy.properties.maxEvidenceAgeDays.maximum, 3650);
  assert.equal(schema.properties.policy.required.includes('maxEvidenceAgeDays'), false);
  assert.equal(schema.$defs.entry.additionalProperties, false);
});
