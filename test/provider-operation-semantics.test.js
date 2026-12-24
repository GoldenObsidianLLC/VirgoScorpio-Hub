'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  PROVIDER_OPERATION_SEMANTICS_VERSION,
  createDefaultProviderOperationSemantics,
  validateProviderOperationSemantics,
  isProviderOperationIdempotencyVerified,
  isDefinitiveProviderNonAcceptance
} = require('../packages/ai/src/provider-operation-semantics');

const UNVERIFIED = Object.freeze({
  idempotency: Object.freeze({ status: 'unverified' }),
  definitiveNonAcceptance: Object.freeze({ status: 'unverified' })
});

function semantics(overrides = {}) {
  return {
    version: PROVIDER_OPERATION_SEMANTICS_VERSION,
    operations: {
      generate: { ...UNVERIFIED, ...(overrides.generate || {}) },
      stream: { ...UNVERIFIED, ...(overrides.stream || {}) }
    }
  };
}

const verifiedIdempotency = Object.freeze({
  status: 'verified',
  keyHeader: 'Idempotency-Key',
  keyScope: 'provider-account + operation + key',
  retentionSeconds: 86_400,
  replaySemantics: 'An identical key and request body replay the original operation result during the documented retention window.',
  documentationUrl: 'https://docs.vendor.example/api/idempotency',
  verifiedAt: '2026-12-01',
  conformanceTest: 'test/providers.test.js'
});

const verifiedNonAcceptance = Object.freeze({
  status: 'verified',
  signals: [{
    httpStatus: 429,
    providerCode: 'rate_limit_rejected_before_acceptance',
    meaning: 'definitive_non_acceptance'
  }],
  documentationUrl: 'https://docs.vendor.example/api/errors',
  verifiedAt: '2026-12-01',
  conformanceTest: 'test/providers.test.js'
});

test('every verified adapter claim points to an existing repository conformance test', () => {
  const { listAIProviderAdapters } = require('../packages/ai/src/provider-factory');
  for (const adapter of listAIProviderAdapters()) {
    for (const operation of ['generate', 'stream']) {
      for (const claim of ['idempotency', 'definitiveNonAcceptance']) {
        const declaration = adapter.operationSemantics.operations[operation][claim];
        if (declaration.status === 'verified') {
          assert.equal(fs.existsSync(path.resolve(__dirname, '..', declaration.conformanceTest)), true);
        }
      }
    }
  }
});

test('external provider operations default to unverified idempotency and acceptance semantics', () => {
  const value = createDefaultProviderOperationSemantics();
  assert.equal(value.version, 1);
  for (const operation of ['generate', 'stream']) {
    assert.equal(value.operations[operation].idempotency.status, 'unverified');
    assert.equal(value.operations[operation].definitiveNonAcceptance.status, 'unverified');
    assert.equal(isProviderOperationIdempotencyVerified(value, operation), false);
    assert.equal(isDefinitiveProviderNonAcceptance(value, operation, {
      httpStatus: 429,
      providerCode: 'rate_limit_rejected_before_acceptance'
    }), false);
  }
  assert.equal(Object.isFrozen(value), true);
  assert.equal(Object.isFrozen(value.operations.generate), true);
});

test('local mock operations mark provider idempotency and non-acceptance as not applicable', () => {
  const value = createDefaultProviderOperationSemantics({ mock: true });
  for (const operation of ['generate', 'stream']) {
    assert.equal(value.operations[operation].idempotency.status, 'not_applicable');
    assert.equal(value.operations[operation].definitiveNonAcceptance.status, 'not_applicable');
  }
});

test('verified idempotency requires exact operation evidence and exposes a narrow capability predicate', () => {
  const value = validateProviderOperationSemantics(semantics({
    generate: { idempotency: verifiedIdempotency }
  }));
  assert.equal(isProviderOperationIdempotencyVerified(value, 'generate'), true);
  assert.equal(isProviderOperationIdempotencyVerified(value, 'stream'), false);
  assert.equal(Object.isFrozen(value.operations.generate.idempotency), true);
});

test('verified definitive non-acceptance requires provider-specific response codes, docs, date and tests', () => {
  const value = validateProviderOperationSemantics(semantics({
    generate: { definitiveNonAcceptance: verifiedNonAcceptance }
  }));
  assert.equal(isDefinitiveProviderNonAcceptance(value, 'generate', {
    httpStatus: 429,
    providerCode: 'rate_limit_rejected_before_acceptance'
  }), true);
  assert.equal(isDefinitiveProviderNonAcceptance(value, 'generate', {
    httpStatus: 429,
    providerCode: 'generic_rate_limit'
  }), false);
  assert.equal(isDefinitiveProviderNonAcceptance(value, 'generate', {
    httpStatus: 503,
    providerCode: 'rate_limit_rejected_before_acceptance'
  }), false);
});

test('a generic HTTP status without a provider-specific code cannot establish non-acceptance', () => {
  const invalid = verifiedNonAcceptance.signals.map(({ httpStatus, meaning }) => ({ httpStatus, meaning }));
  assert.throws(() => validateProviderOperationSemantics(semantics({
    generate: {
      definitiveNonAcceptance: { ...verifiedNonAcceptance, signals: invalid }
    }
  })), /unsupported or missing fields/);
});

test('verified idempotency rejects missing replay scope, retention, and test evidence', () => {
  const { keyScope, retentionSeconds, conformanceTest, ...incomplete } = verifiedIdempotency;
  assert.throws(() => validateProviderOperationSemantics(semantics({
    generate: { idempotency: incomplete }
  })), /unsupported or missing fields/);
});

test('verified operation claims reject untrusted documentation URL forms', () => {
  for (const documentationUrl of [
    'http://docs.vendor.example/api',
    'https://user:secret@docs.vendor.example/api',
    'https://docs.vendor.example/api?token=secret',
    'https://docs.vendor.example/api#private'
  ]) {
    assert.throws(() => validateProviderOperationSemantics(semantics({
      generate: { idempotency: { ...verifiedIdempotency, documentationUrl } }
    })), /HTTPS without credentials, query, or fragment/);
  }
});

test('verified operation claims reject future dates and unsafe conformance references', () => {
  assert.throws(() => validateProviderOperationSemantics(semantics({
    generate: { idempotency: { ...verifiedIdempotency, verifiedAt: '2999-01-01' } }
  })), /no later than today/);
  assert.throws(() => validateProviderOperationSemantics(semantics({
    generate: { idempotency: { ...verifiedIdempotency, conformanceTest: 'test/../outside.test.js' } }
  })), /repository test file/);
});

test('operation predicates fail closed on malformed semantics or unsupported operations', () => {
  assert.equal(isProviderOperationIdempotencyVerified({ version: 1 }, 'generate'), false);
  assert.equal(isProviderOperationIdempotencyVerified(semantics(), 'delete'), false);
  assert.equal(isDefinitiveProviderNonAcceptance({ version: 1 }, 'generate', {
    httpStatus: 429,
    providerCode: 'provider_rejected'
  }), false);
});

test('operation semantics reject unknown versions, operations, claims and fields', () => {
  assert.throws(() => validateProviderOperationSemantics({ ...semantics(), version: 2 }), /version is unsupported/);
  assert.throws(() => validateProviderOperationSemantics({
    ...semantics(),
    operations: { ...semantics().operations, discover: UNVERIFIED }
  }), /unsupported or missing fields/);
  assert.throws(() => validateProviderOperationSemantics(semantics({
    generate: { idempotency: { status: 'unverified', keyHeader: 'Idempotency-Key' } }
  })), /unsupported or missing fields/);
  assert.throws(() => validateProviderOperationSemantics(semantics({
    generate: { idempotency: { status: 'verified' } }
  })), /unsupported or missing fields/);
});

test('verified idempotency retention and definitive rejection signal counts are bounded', () => {
  assert.throws(() => validateProviderOperationSemantics(semantics({
    generate: { idempotency: { ...verifiedIdempotency, retentionSeconds: 0 } }
  })), /outside the supported bound/);
  assert.throws(() => validateProviderOperationSemantics(semantics({
    generate: {
      definitiveNonAcceptance: {
        ...verifiedNonAcceptance,
        signals: Array.from({ length: 17 }, (_, index) => ({
          httpStatus: 400 + index,
          providerCode: 'provider_error_' + index,
          meaning: 'definitive_non_acceptance'
        }))
      }
    }
  })), /between 1 and 16/);
});
