'use strict';

const AI_DATA_PROCESSING_POLICY_VERSION = 1;
const MAX_POLICY_BYTES = 65_536;
const MAX_POLICY_ENTRIES = 128;
const MAX_REGIONS = 16;
const MAX_RETENTION_DAYS = 3_650;
const MAX_EVIDENCE_AGE_DAYS = 3_650;
const PROFILE_ID = /^[a-z][a-z0-9-]{0,62}$/;
const PROVIDER_ID = /^[a-z][a-z0-9._-]{0,63}$/;
const MODEL_ID_MAX = 200;
const REGION_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const { isLoopbackHost } = require('./providers/utils');

function policyError(message, code = 'ERR_VIRGOSCORPIO_HUB_AI_DATA_PROCESSING_POLICY') {
  return Object.assign(new Error(message), { code, statusCode: 500 });
}

function isPlainObject(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value) &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value)));
}

function assertExactKeys(value, allowed, required, field) {
  if (!isPlainObject(value)) throw policyError(field + ' must be an object.');
  const keys = Object.keys(value);
  if (keys.some(key => !allowed.includes(key)) ||
      required.some(key => !Object.hasOwn(value, key))) {
    throw policyError(field + ' contains unsupported or missing fields.');
  }
}

function parseRequiredBoolean(value) {
  if (value === undefined || value === '') return false;
  if (value === true || value === 'true') return true;
  if (value === false || value === 'false') return false;
  throw policyError('AI_DATA_PROCESSING_POLICY_REQUIRED must be true or false.');
}

function normalizeRegionList(value, field, { allowEmpty = false } = {}) {
  if (!Array.isArray(value) || value.length > MAX_REGIONS ||
      (!allowEmpty && value.length === 0)) {
    throw policyError(field + ' must contain ' + (allowEmpty ? 'at most ' : 'between 1 and ') +
      MAX_REGIONS + ' region identifiers.');
  }
  const regions = value.map(region => {
    if (typeof region !== 'string' || !REGION_ID.test(region)) {
      throw policyError(field + ' contains an invalid lowercase region identifier.');
    }
    return region;
  });
  if (new Set(regions).size !== regions.length) {
    throw policyError(field + ' must not contain duplicate regions.');
  }
  return Object.freeze(regions.slice().sort());
}

function parseEndpointBaseUrl(value, field) {
  if (typeof value !== 'string' || value.length > 2048 || value.trim() !== value) {
    throw policyError(field + ' must be a bounded exact HTTP(S) base URL.');
  }
  let url;
  try { url = new URL(value); } catch {
    throw policyError(field + ' must be an absolute HTTP(S) base URL.');
  }
  if (!['https:', 'http:'].includes(url.protocol) || !url.hostname ||
      (url.protocol === 'http:' && !isLoopbackHost(url.hostname)) ||
      url.username || url.password || url.search || url.hash || url.toString() !== value) {
    throw policyError(field + ' must be an exact normalized HTTP(S) base URL without credentials, query or fragment.');
  }
  return url.toString();
}

function parseSourceUrl(value, field) {
  if (typeof value !== 'string' || value.length > 2048 || value.trim() !== value ||
      !value.startsWith('https://') || value.includes('?') || value.includes('#')) {
    throw policyError(field + ' must be an HTTPS documentation URL without credentials, query or fragment.');
  }
  const authority = value.slice('https://'.length).split(/[/?#]/, 1)[0];
  if (authority.includes('@')) {
    throw policyError(field + ' must be an HTTPS documentation URL without credentials, query or fragment.');
  }
  let url;
  try { url = new URL(value); } catch {
    throw policyError(field + ' must be an absolute HTTPS documentation URL.');
  }
  if (url.protocol !== 'https:' || !url.hostname || url.username || url.password ||
      url.search || url.hash) {
    throw policyError(field + ' must be an HTTPS documentation URL without credentials, query or fragment.');
  }
  return url.toString();
}

function parseVerifiedDate(value, field) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw policyError(field + ' must be an ISO calendar date (YYYY-MM-DD).');
  }
  const timestamp = Date.parse(value + 'T00:00:00.000Z');
  if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== value ||
      value > new Date().toISOString().slice(0, 10)) {
    throw policyError(field + ' must be a valid date no later than today.');
  }
  return value;
}

function parsePolicy(value) {
  const requiredKeys = [
    'allowedProcessingRegions', 'allowedStorageRegions',
    'maxRetentionDays', 'allowTrainingUse'
  ];
  const keys = [...requiredKeys, 'maxEvidenceAgeDays'];
  assertExactKeys(value, keys, requiredKeys, 'dataProcessingPolicy.policy');
  if (!Number.isSafeInteger(value.maxRetentionDays) ||
      value.maxRetentionDays < 0 || value.maxRetentionDays > MAX_RETENTION_DAYS) {
    throw policyError('dataProcessingPolicy.policy.maxRetentionDays must be between 0 and ' +
      MAX_RETENTION_DAYS + '.');
  }
  if (typeof value.allowTrainingUse !== 'boolean') {
    throw policyError('dataProcessingPolicy.policy.allowTrainingUse must be a boolean.');
  }
  if (value.maxEvidenceAgeDays !== undefined &&
      (!Number.isSafeInteger(value.maxEvidenceAgeDays) ||
        value.maxEvidenceAgeDays < 1 || value.maxEvidenceAgeDays > MAX_EVIDENCE_AGE_DAYS)) {
    throw policyError(
      'dataProcessingPolicy.policy.maxEvidenceAgeDays must be between 1 and ' +
      MAX_EVIDENCE_AGE_DAYS + '.'
    );
  }
  return Object.freeze({
    allowedProcessingRegions: normalizeRegionList(
      value.allowedProcessingRegions, 'allowedProcessingRegions'
    ),
    allowedStorageRegions: normalizeRegionList(
      value.allowedStorageRegions, 'allowedStorageRegions', { allowEmpty: true }
    ),
    maxRetentionDays: value.maxRetentionDays,
    allowTrainingUse: value.allowTrainingUse,
    ...(value.maxEvidenceAgeDays === undefined ? {} : { maxEvidenceAgeDays: value.maxEvidenceAgeDays })
  });
}

function parseEntry(value) {
  const keys = [
    'scope', 'profileId', 'provider', 'model', 'protocol', 'endpointBaseUrl',
    'processingRegions', 'storageRegions', 'retentionDays', 'trainingUse',
    'sourceUrl', 'verifiedAt'
  ];
  assertExactKeys(value, keys, keys, 'dataProcessingPolicy entry');
  if (!['api', 'worker'].includes(value.scope) ||
      typeof value.profileId !== 'string' || !PROFILE_ID.test(value.profileId) ||
      (value.scope === 'api' && value.profileId !== 'api-default') ||
      typeof value.provider !== 'string' || !PROVIDER_ID.test(value.provider) ||
      typeof value.model !== 'string' || value.model.length < 1 ||
      value.model.length > MODEL_ID_MAX || value.model.trim() !== value.model ||
      /[\u0000-\u001f\u007f-\u009f]/u.test(value.model) ||
      typeof value.protocol !== 'string' || !PROVIDER_ID.test(value.protocol)) {
    throw policyError('dataProcessingPolicy entry identity is invalid.');
  }
  if (!Number.isSafeInteger(value.retentionDays) ||
      value.retentionDays < 0 || value.retentionDays > MAX_RETENTION_DAYS) {
    throw policyError('dataProcessingPolicy entry retentionDays is outside the supported bound.');
  }
  if (typeof value.trainingUse !== 'boolean') {
    throw policyError('dataProcessingPolicy entry trainingUse must be an explicit boolean.');
  }
  return Object.freeze({
    scope: value.scope,
    profileId: value.profileId,
    provider: value.provider,
    model: value.model,
    protocol: value.protocol,
    endpointBaseUrl: parseEndpointBaseUrl(value.endpointBaseUrl, 'endpointBaseUrl'),
    processingRegions: normalizeRegionList(value.processingRegions, 'processingRegions'),
    storageRegions: normalizeRegionList(value.storageRegions, 'storageRegions', { allowEmpty: true }),
    retentionDays: value.retentionDays,
    trainingUse: value.trainingUse,
    sourceUrl: parseSourceUrl(value.sourceUrl, 'sourceUrl'),
    verifiedAt: parseVerifiedDate(value.verifiedAt, 'verifiedAt')
  });
}

/**
 * Validate a deployment-owned data-processing policy against the exact
 * provider bindings visible to this API or worker process. This validates
 * declared evidence and policy compatibility; it does not independently
 * certify provider behavior or inspect network traffic.
 */
function createAIDataProcessingPolicy({
  rawJson,
  required = false,
  scope,
  providers = []
} = {}) {
  if (typeof required !== 'boolean') {
    throw policyError('Data-processing policy required must be a boolean.');
  }
  if (!['api', 'worker'].includes(scope)) {
    throw policyError('Data-processing policy scope must be api or worker.');
  }
  if (!Array.isArray(providers) || providers.length > MAX_POLICY_ENTRIES) {
    throw policyError('Data-processing policy provider bindings are invalid.');
  }

  const externalProviders = new Map();
  const allProfileIds = new Set();
  for (const binding of providers) {
    if (!isPlainObject(binding) || typeof binding.profileId !== 'string' ||
        !PROFILE_ID.test(binding.profileId) || !isPlainObject(binding.providerInfo)) {
      throw policyError('Data-processing policy provider binding is invalid.');
    }
    if (allProfileIds.has(binding.profileId)) {
      throw policyError('Data-processing policy provider profile IDs must be unique.');
    }
    allProfileIds.add(binding.profileId);
    const info = binding.providerInfo;
    if (info.mock === true || info.provider === 'mock') continue;
    if (typeof info.provider !== 'string' || typeof info.model !== 'string' ||
        typeof info.protocol !== 'string' || typeof info.endpointBaseUrl !== 'string') {
      throw policyError('External provider deployment information is incomplete for data-processing policy validation.');
    }
    externalProviders.set(binding.profileId, info);
  }

  const hasPolicy = rawJson !== undefined && rawJson !== null && rawJson !== '';
  if (!hasPolicy) {
    if (required && externalProviders.size > 0) {
      throw policyError(
        'AI_DATA_PROCESSING_POLICY_REQUIRED=true but no data-processing policy is configured.',
        'ERR_VIRGOSCORPIO_HUB_AI_DATA_PROCESSING_POLICY_REQUIRED'
      );
    }
    return Object.freeze({
      configured: false,
      required,
      scope,
      version: AI_DATA_PROCESSING_POLICY_VERSION,
      policy: null,
      entries: Object.freeze([]),
      get() { return null; }
    });
  }

  if (typeof rawJson !== 'string' || Buffer.byteLength(rawJson, 'utf8') > MAX_POLICY_BYTES) {
    throw policyError('AI_DATA_PROCESSING_POLICY_JSON must be a JSON document no larger than ' +
      MAX_POLICY_BYTES + ' bytes.');
  }
  let parsed;
  try { parsed = JSON.parse(rawJson); } catch {
    throw policyError('AI_DATA_PROCESSING_POLICY_JSON must contain valid JSON.');
  }
  assertExactKeys(parsed, ['version', 'policy', 'entries'], ['version', 'policy', 'entries'],
    'AI_DATA_PROCESSING_POLICY_JSON');
  if (parsed.version !== AI_DATA_PROCESSING_POLICY_VERSION || !Array.isArray(parsed.entries) ||
      parsed.entries.length > MAX_POLICY_ENTRIES) {
    throw policyError('AI_DATA_PROCESSING_POLICY_JSON must use version 1 and contain at most ' +
      MAX_POLICY_ENTRIES + ' entries.');
  }
  const policy = parsePolicy(parsed.policy);
  const allEntries = [];
  const seen = new Set();
  for (const rawEntry of parsed.entries) {
    const entry = parseEntry(rawEntry);
    const key = entry.scope + ':' + entry.profileId;
    if (seen.has(key)) throw policyError('Data-processing policy entries must be unique by scope and profileId.');
    seen.add(key);
    allEntries.push(entry);
  }

  const scopedEntries = allEntries.filter(entry => entry.scope === scope);
  const entriesByProfile = new Map(scopedEntries.map(entry => [entry.profileId, entry]));
  if (externalProviders.size > 0 && scopedEntries.length === 0) {
    throw policyError('The data-processing policy contains no entries for configured ' + scope + ' providers.');
  }

  for (const [profileId, info] of externalProviders) {
    const entry = entriesByProfile.get(profileId);
    if (!entry) {
      throw policyError('The data-processing policy is missing provider profile ' + profileId + '.');
    }
    if (entry.provider !== info.provider || entry.model !== info.model ||
        entry.protocol !== info.protocol || entry.endpointBaseUrl !== info.endpointBaseUrl) {
      throw policyError('The data-processing policy identity does not match provider profile ' + profileId + '.');
    }
    if (entry.processingRegions.some(region => !policy.allowedProcessingRegions.includes(region))) {
      throw policyError('Provider profile ' + profileId + ' declares a processing region outside the deployment allowlist.');
    }
    if (entry.storageRegions.some(region => !policy.allowedStorageRegions.includes(region))) {
      throw policyError('Provider profile ' + profileId + ' declares a storage region outside the deployment allowlist.');
    }
    if (entry.retentionDays > 0 && entry.storageRegions.length === 0) {
      throw policyError('Provider profile ' + profileId + ' declares retention without a storage region.');
    }
    if (entry.retentionDays > policy.maxRetentionDays) {
      throw policyError('Provider profile ' + profileId + ' retention exceeds the deployment maximum.');
    }
    if (policy.maxEvidenceAgeDays !== undefined) {
      const todayUtc = Date.parse(new Date().toISOString().slice(0, 10) + 'T00:00:00.000Z');
      const verifiedAtUtc = Date.parse(entry.verifiedAt + 'T00:00:00.000Z');
      const evidenceAgeDays = Math.floor((todayUtc - verifiedAtUtc) / 86_400_000);
      if (evidenceAgeDays > policy.maxEvidenceAgeDays) {
        throw policyError(
          'Provider profile ' + profileId +
          ' processing evidence exceeds the deployment maxEvidenceAgeDays limit.'
        );
      }
    }
    if (entry.trainingUse && !policy.allowTrainingUse) {
      throw policyError('Provider profile ' + profileId + ' allows training use that the deployment policy prohibits.');
    }
  }

  for (const entry of scopedEntries) {
    if (!externalProviders.has(entry.profileId)) {
      throw policyError('The data-processing policy contains an unused ' + scope + ' profile entry: ' +
        entry.profileId + '.');
    }
  }

  return Object.freeze({
    configured: true,
    required,
    scope,
    version: AI_DATA_PROCESSING_POLICY_VERSION,
    policy,
    entries: Object.freeze(scopedEntries),
    get(profileId) { return entriesByProfile.get(profileId) || null; }
  });
}

module.exports = {
  AI_DATA_PROCESSING_POLICY_VERSION,
  AI_DATA_PROCESSING_POLICY_MAX_BYTES: MAX_POLICY_BYTES,
  createAIDataProcessingPolicy,
  parseAIDataProcessingPolicyRequired: parseRequiredBoolean
};
