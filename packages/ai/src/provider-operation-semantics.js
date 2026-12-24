'use strict';

const PROVIDER_OPERATION_SEMANTICS_VERSION = 1;
const OPERATION_NAMES = Object.freeze(['generate', 'stream']);
const CLAIM_NAMES = Object.freeze(['idempotency', 'definitiveNonAcceptance']);
const CLAIM_STATUSES = new Set(['unverified', 'verified', 'not_applicable']);
const MAX_RETENTION_SECONDS = 31_536_000;

function contractError(message) {
  return Object.assign(new Error(message), {
    code: 'ERR_VIRGOSCORPIO_HUB_AI_OPERATION_SEMANTICS',
    statusCode: 500
  });
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value) &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value));
}

function assertExactKeys(value, allowed, required, field) {
  if (!isPlainObject(value)) throw contractError(field + ' must be an object.');
  const keys = Object.keys(value);
  if (keys.some(key => !allowed.includes(key)) || required.some(key => !Object.hasOwn(value, key))) {
    throw contractError(field + ' contains unsupported or missing fields.');
  }
}

function boundedText(value, field, maxLength) {
  if (typeof value !== 'string' || value.length < 1 || value.length > maxLength ||
      value.trim() !== value || /[\u0000-\u001f\u007f-\u009f]/u.test(value)) {
    throw contractError(field + ' must be bounded non-empty text without control characters.');
  }
  return value;
}

function normalizeDocumentationUrl(value, field) {
  boundedText(value, field, 2048);
  let url;
  try { url = new URL(value); } catch {
    throw contractError(field + ' must be an absolute HTTPS documentation URL.');
  }
  if (!value.startsWith('https://') || url.protocol !== 'https:' || !url.hostname ||
      url.username || url.password || value.includes('?') || value.includes('#') ||
      url.search || url.hash) {
    throw contractError(field + ' must be HTTPS without credentials, query, or fragment.');
  }
  return url.toString();
}

function normalizeVerifiedAt(value, field) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw contractError(field + ' must be an ISO calendar date.');
  }
  const parsed = new Date(value + 'T00:00:00.000Z');
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value ||
      value > new Date().toISOString().slice(0, 10)) {
    throw contractError(field + ' must be a valid date no later than today.');
  }
  return value;
}

function normalizeConformanceTest(value, field) {
  boundedText(value, field, 240);
  if (!/^test\/[A-Za-z0-9._/-]+\.test\.js$/.test(value) ||
      value.split('/').some(segment => segment === '' || segment === '.' || segment === '..')) {
    throw contractError(field + ' must reference a repository test file under test/.');
  }
  return value;
}

function normalizeVerifiedClaim(value, kind, field) {
  if (!isPlainObject(value) || !CLAIM_STATUSES.has(value.status)) {
    throw contractError(field + '.status is invalid.');
  }
  if (value.status === 'unverified' || value.status === 'not_applicable') {
    assertExactKeys(value, ['status'], ['status'], field);
    return Object.freeze({ status: value.status });
  }

  if (kind === 'idempotency') {
    const allowed = [
      'status', 'keyHeader', 'keyScope', 'retentionSeconds',
      'replaySemantics', 'documentationUrl', 'verifiedAt', 'conformanceTest'
    ];
    assertExactKeys(value, allowed, allowed, field);
    const keyHeader = boundedText(value.keyHeader, field + '.keyHeader', 128);
    if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(keyHeader)) {
      throw contractError(field + '.keyHeader must be a valid HTTP field name.');
    }
    if (!Number.isSafeInteger(value.retentionSeconds) ||
        value.retentionSeconds < 1 || value.retentionSeconds > MAX_RETENTION_SECONDS) {
      throw contractError(field + '.retentionSeconds is outside the supported bound.');
    }
    return Object.freeze({
      status: 'verified',
      keyHeader,
      keyScope: boundedText(value.keyScope, field + '.keyScope', 128),
      retentionSeconds: value.retentionSeconds,
      replaySemantics: boundedText(value.replaySemantics, field + '.replaySemantics', 500),
      documentationUrl: normalizeDocumentationUrl(value.documentationUrl, field + '.documentationUrl'),
      verifiedAt: normalizeVerifiedAt(value.verifiedAt, field + '.verifiedAt'),
      conformanceTest: normalizeConformanceTest(value.conformanceTest, field + '.conformanceTest')
    });
  }

  const allowed = ['status', 'signals', 'documentationUrl', 'verifiedAt', 'conformanceTest'];
  assertExactKeys(value, allowed, allowed, field);
  if (!Array.isArray(value.signals) || value.signals.length < 1 || value.signals.length > 16) {
    throw contractError(field + '.signals must contain between 1 and 16 exact provider rejection signals.');
  }
  const seen = new Set();
  const signals = value.signals.map((signal, index) => {
    const signalField = field + '.signals[' + index + ']';
    const keys = ['httpStatus', 'providerCode', 'meaning'];
    assertExactKeys(signal, keys, keys, signalField);
    if (!Number.isInteger(signal.httpStatus) || signal.httpStatus < 400 || signal.httpStatus > 599 ||
        signal.meaning !== 'definitive_non_acceptance') {
      throw contractError(signalField + ' must identify a definitive non-acceptance response.');
    }
    const providerCode = boundedText(signal.providerCode, signalField + '.providerCode', 128);
    const identity = signal.httpStatus + ':' + providerCode;
    if (seen.has(identity)) throw contractError(field + '.signals contains a duplicate rejection signal.');
    seen.add(identity);
    return Object.freeze({
      httpStatus: signal.httpStatus,
      providerCode,
      meaning: 'definitive_non_acceptance'
    });
  });
  return Object.freeze({
    status: 'verified',
    signals: Object.freeze(signals),
    documentationUrl: normalizeDocumentationUrl(value.documentationUrl, field + '.documentationUrl'),
    verifiedAt: normalizeVerifiedAt(value.verifiedAt, field + '.verifiedAt'),
    conformanceTest: normalizeConformanceTest(value.conformanceTest, field + '.conformanceTest')
  });
}

function validateProviderOperationSemantics(value) {
  assertExactKeys(value, ['version', 'operations'], ['version', 'operations'], 'operationSemantics');
  if (value.version !== PROVIDER_OPERATION_SEMANTICS_VERSION) {
    throw contractError('operationSemantics version is unsupported.');
  }
  assertExactKeys(value.operations, OPERATION_NAMES, OPERATION_NAMES, 'operationSemantics.operations');
  const operations = {};
  for (const operation of OPERATION_NAMES) {
    const field = 'operationSemantics.operations.' + operation;
    assertExactKeys(value.operations[operation], CLAIM_NAMES, CLAIM_NAMES, field);
    operations[operation] = Object.freeze({
      idempotency: normalizeVerifiedClaim(value.operations[operation].idempotency, 'idempotency', field + '.idempotency'),
      definitiveNonAcceptance: normalizeVerifiedClaim(
        value.operations[operation].definitiveNonAcceptance,
        'definitiveNonAcceptance',
        field + '.definitiveNonAcceptance'
      )
    });
  }
  return Object.freeze({
    version: PROVIDER_OPERATION_SEMANTICS_VERSION,
    operations: Object.freeze(operations)
  });
}

function createDefaultProviderOperationSemantics({ mock = false } = {}) {
  const status = mock ? 'not_applicable' : 'unverified';
  const claim = () => Object.freeze({ status });
  const operation = () => Object.freeze({
    idempotency: claim(),
    definitiveNonAcceptance: claim()
  });
  return validateProviderOperationSemantics({
    version: PROVIDER_OPERATION_SEMANTICS_VERSION,
    operations: {
      generate: operation(),
      stream: operation()
    }
  });
}

function isProviderOperationIdempotencyVerified(operationSemantics, operation) {
  if (!OPERATION_NAMES.includes(operation)) return false;
  let normalized;
  try { normalized = validateProviderOperationSemantics(operationSemantics); } catch { return false; }
  return normalized.operations[operation].idempotency.status === 'verified';
}

function isDefinitiveProviderNonAcceptance(operationSemantics, operation, { httpStatus, providerCode } = {}) {
  if (!OPERATION_NAMES.includes(operation) || !Number.isInteger(httpStatus) ||
      typeof providerCode !== 'string') return false;
  let normalized;
  try { normalized = validateProviderOperationSemantics(operationSemantics); } catch { return false; }
  const claim = normalized.operations[operation].definitiveNonAcceptance;
  return claim.status === 'verified' && claim.signals.some(signal =>
    signal.httpStatus === httpStatus && signal.providerCode === providerCode);
}

module.exports = {
  PROVIDER_OPERATION_SEMANTICS_VERSION,
  createDefaultProviderOperationSemantics,
  validateProviderOperationSemantics,
  isProviderOperationIdempotencyVerified,
  isDefinitiveProviderNonAcceptance
};
