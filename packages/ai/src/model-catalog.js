'use strict';

const MAX_CATALOG_BYTES = 65_536;
const MAX_CATALOG_ENTRIES = 128;
const MAX_MODEL_LIMIT = 10_000_000;
const MAX_CAPABILITIES = 32;
const MAX_METADATA_CAPABILITIES = 16;
const CAPABILITY_STATES = new Set(['configured', 'endpoint-dependent']);
const PROFILE_ID_PATTERN = /^[a-z][a-z0-9-]{0,62}$/;
const PROVIDER_ID_PATTERN = /^[a-z][a-z0-9._-]{0,63}$/;
const PROTOCOL_ID_PATTERN = /^[a-z][a-z0-9._-]{0,63}$/;

function configError(message, code = 'ERR_VIRGOSCORPIO_HUB_AI_MODEL_CATALOG') {
  return Object.assign(new Error(message), { code, statusCode: 500 });
}

function isPlainObject(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value) &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value)));
}

function assertExactKeys(value, allowed, required, field) {
  if (!isPlainObject(value)) throw configError(field + ' must be an object.');
  const keys = Object.keys(value);
  if (keys.some(key => !allowed.includes(key)) || required.some(key => !Object.hasOwn(value, key))) {
    throw configError(field + ' does not match the supported model catalog contract.');
  }
}

function normalizeCapabilityMap(value, field, { allowStates = false, maxEntries = MAX_CAPABILITIES } = {}) {
  if (!isPlainObject(value)) throw configError(field + ' must be an object.');
  const keys = Object.keys(value);
  if (keys.length === 0) throw configError(field + ' must declare at least one capability.');
  if (keys.length > maxEntries) {
    throw configError(field + ' cannot contain more than ' + maxEntries + ' capabilities.');
  }
  const normalized = {};
  for (const key of keys.sort()) {
    if (!/^[a-z][A-Za-z0-9]{0,63}$/.test(key)) {
      throw configError(field + ' contains an invalid capability name.');
    }
    const capability = value[key];
    if (typeof capability === 'boolean' ||
        (allowStates && typeof capability === 'string' && CAPABILITY_STATES.has(capability))) {
      normalized[key] = capability;
    } else {
      throw configError(field + ' contains an unsupported capability state.');
    }
  }
  return Object.freeze(normalized);
}

function normalizeRequestOptions(value, field, provider) {
  if (!isPlainObject(value)) throw configError(field + ' must be an object.');
  const keys = Object.keys(value);
  const allowed = new Set(['includeResponseFormat', 'includeTemperature']);
  if (provider !== 'openai-compatible' || keys.length === 0 || keys.length > 2 ||
      keys.some(key => !allowed.has(key) || value[key] !== false)) {
    throw configError(field + ' must contain only explicit false request overrides for the OpenAI-compatible adapter.');
  }
  const normalized = {};
  for (const key of keys.sort()) normalized[key] = false;
  return Object.freeze(normalized);
}

function assertRequestOptionsMatch(declared, actual, provider) {
  if (declared === undefined && actual === undefined) return;
  if (declared === undefined || actual === undefined) {
    throw configError('requestOptions must exactly match the effective provider request options.');
  }
  const expected = normalizeRequestOptions(actual, 'providerInfo.requestOptions', provider);
  const received = normalizeRequestOptions(declared, 'requestOptions', provider);
  const expectedKeys = Object.keys(expected);
  const receivedKeys = Object.keys(received);
  if (expectedKeys.length !== receivedKeys.length ||
      expectedKeys.some((key, index) => key !== receivedKeys[index])) {
    throw configError('requestOptions must exactly match the effective provider request options.');
  }
}

function assertCapabilityMapMatches(declared, actual, field, options) {
  const expected = normalizeCapabilityMap(actual, 'providerInfo.' + field, options);
  const received = normalizeCapabilityMap(declared, field, options);
  const expectedKeys = Object.keys(expected);
  const receivedKeys = Object.keys(received);
  if (expectedKeys.length !== receivedKeys.length ||
      expectedKeys.some((key, index) => key !== receivedKeys[index]) ||
      expectedKeys.some(key => expected[key] !== received[key])) {
    throw configError(field + ' must exactly match the effective provider adapter capabilities.');
  }
  return received;
}

function containsControlCharacters(value) {
  return /[\u0000-\u001f\u007f-\u009f]/u.test(value);
}

function boundedPositiveInteger(value, field) {
  if (!Number.isSafeInteger(value) || value < 1 || value > MAX_MODEL_LIMIT) {
    throw configError(field + ' must be a positive integer no greater than ' + MAX_MODEL_LIMIT + '.');
  }
  return value;
}

function parseVerifiedDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw configError('verifiedAt must be an ISO calendar date (YYYY-MM-DD).');
  }
  const timestamp = Date.parse(value + 'T00:00:00.000Z');
  if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== value) {
    throw configError('verifiedAt must be a valid ISO calendar date.');
  }
  // Compare canonical date-only strings against the UTC day; local timezone
  // boundaries must not change whether verification evidence is in the future.
  const todayUtc = new Date().toISOString().slice(0, 10);
  if (value > todayUtc) {
    throw configError('verifiedAt cannot be later than the current UTC calendar date.');
  }
  return value;
}

function parseSourceUrl(value) {
  if (typeof value !== 'string' || value.length > 2048 || value.trim() !== value ||
      !value.startsWith('https://')) {
    throw configError('sourceUrl must be an HTTPS documentation URL no longer than 2048 characters.');
  }
  if (value.includes('?') || value.includes('#')) {
    throw configError('sourceUrl must be an HTTPS documentation URL without credentials, query, or fragment.');
  }
  let url;
  try { url = new URL(value); } catch {
    throw configError('sourceUrl must be an absolute HTTPS documentation URL.');
  }
  if (url.protocol !== 'https:' || !url.hostname || url.username || url.password ||
      url.search || url.hash) {
    throw configError('sourceUrl must be an HTTPS documentation URL without credentials, query, or fragment.');
  }
  return url.toString();
}

function parseCatalogEntry(value) {
  const allowed = [
    'scope', 'profileId', 'provider', 'model', 'protocol', 'verifiedAt',
    'sourceUrl', 'capabilities', 'metadataCapabilities', 'requestOptions', 'budgetCapabilities',
    'contextWindowTokens', 'maxOutputTokens'
  ];
  const required = [
    'scope', 'profileId', 'provider', 'model', 'protocol', 'verifiedAt',
    'sourceUrl', 'capabilities', 'metadataCapabilities'
  ];
  assertExactKeys(value, allowed, required, 'Model catalog entry');

  if (!['api', 'worker'].includes(value.scope) ||
      typeof value.profileId !== 'string' || !PROFILE_ID_PATTERN.test(value.profileId) ||
      (value.scope === 'api' && value.profileId !== 'api-default') ||
      typeof value.provider !== 'string' || !PROVIDER_ID_PATTERN.test(value.provider) ||
      typeof value.model !== 'string' || value.model.length < 1 || value.model.length > 200 ||
      value.model.trim() !== value.model || containsControlCharacters(value.model) ||
      typeof value.protocol !== 'string' || !PROTOCOL_ID_PATTERN.test(value.protocol)) {
    throw configError('Model catalog entry identity is invalid.');
  }

  const entry = {
    scope: value.scope,
    profileId: value.profileId,
    provider: value.provider,
    model: value.model,
    protocol: value.protocol,
    verifiedAt: parseVerifiedDate(value.verifiedAt),
    sourceUrl: parseSourceUrl(value.sourceUrl),
    capabilities: normalizeCapabilityMap(value.capabilities, 'capabilities', { allowStates: true }),
    metadataCapabilities: normalizeCapabilityMap(value.metadataCapabilities, 'metadataCapabilities', {
      maxEntries: MAX_METADATA_CAPABILITIES
    })
  };

  if (Object.hasOwn(value, 'requestOptions')) {
    entry.requestOptions = normalizeRequestOptions(value.requestOptions, 'requestOptions', value.provider);
  }

  if (Object.hasOwn(value, 'budgetCapabilities')) {
    const budgetCapabilities = normalizeCapabilityMap(value.budgetCapabilities, 'budgetCapabilities', { maxEntries: 1 });
    if (Object.keys(budgetCapabilities).length !== 1 || budgetCapabilities.boundedTextGeneration !== true) {
      throw configError('budgetCapabilities must explicitly declare boundedTextGeneration=true.');
    }
    entry.budgetCapabilities = budgetCapabilities;
  }

  if (Object.hasOwn(value, 'contextWindowTokens')) {
    entry.contextWindowTokens = boundedPositiveInteger(value.contextWindowTokens, 'contextWindowTokens');
  }
  if (Object.hasOwn(value, 'maxOutputTokens')) {
    entry.maxOutputTokens = boundedPositiveInteger(value.maxOutputTokens, 'maxOutputTokens');
  }
  if (entry.contextWindowTokens && entry.maxOutputTokens &&
      entry.maxOutputTokens > entry.contextWindowTokens) {
    throw configError('maxOutputTokens cannot exceed contextWindowTokens.');
  }

  return Object.freeze(entry);
}

function parseAIModelCatalogRequired(value) {
  if (value === undefined || value === '') return false;
  if (value === true || value === 'true') return true;
  if (value === false || value === 'false') return false;
  throw configError('AI_MODEL_CATALOG_REQUIRED must be true or false.');
}

/**
 * Validate one shared deployment-owned catalog against the providers visible
 * to this process. API and worker entries share one JSON document but are
 * independently checked by scope, preventing unrelated entries from being
 * mistaken for stale profiles in the other process.
 */
function createAIModelCatalog({
  rawJson,
  required = false,
  scope,
  providers = []
} = {}) {
  if (typeof required !== 'boolean') {
    throw configError('Model catalog required must be a boolean.');
  }
  if (!['api', 'worker'].includes(scope)) {
    throw configError('Model catalog scope must be api or worker.');
  }
  if (!Array.isArray(providers) || providers.length > MAX_CATALOG_ENTRIES) {
    throw configError('Model catalog provider bindings are invalid.');
  }

  const externalProviders = new Map();
  const allProfileIds = new Set();
  for (const binding of providers) {
    if (!isPlainObject(binding) || typeof binding.profileId !== 'string' ||
        !PROFILE_ID_PATTERN.test(binding.profileId) || !isPlainObject(binding.providerInfo)) {
      throw configError('Model catalog provider binding is invalid.');
    }
    if (allProfileIds.has(binding.profileId)) {
      throw configError('Model catalog provider profile IDs must be unique within a process.');
    }
    allProfileIds.add(binding.profileId);
    const info = binding.providerInfo;
    if (info.mock === true || info.provider === 'mock') continue;
    if (typeof info.provider !== 'string' || typeof info.model !== 'string' ||
        typeof info.protocol !== 'string') {
      throw configError('External provider information is incomplete for model catalog validation.');
    }
    externalProviders.set(binding.profileId, info);
  }

  const hasCatalog = rawJson !== undefined && rawJson !== null && rawJson !== '';
  if (!hasCatalog) {
    if (required && externalProviders.size > 0) {
      throw configError(
        'AI_MODEL_CATALOG_REQUIRED=true but no model catalog is configured.',
        'ERR_VIRGOSCORPIO_HUB_AI_MODEL_CATALOG_REQUIRED'
      );
    }
    return Object.freeze({
      configured: false,
      required,
      scope,
      version: 1,
      entries: Object.freeze([]),
      get() { return null; }
    });
  }

  if (typeof rawJson !== 'string' || Buffer.byteLength(rawJson, 'utf8') > MAX_CATALOG_BYTES) {
    throw configError('AI_MODEL_CATALOG_JSON must be a JSON document no larger than ' + MAX_CATALOG_BYTES + ' bytes.');
  }

  let parsed;
  try { parsed = JSON.parse(rawJson); } catch {
    throw configError('AI_MODEL_CATALOG_JSON must contain valid JSON.');
  }
  assertExactKeys(parsed, ['version', 'entries'], ['version', 'entries'], 'AI_MODEL_CATALOG_JSON');
  if (parsed.version !== 1 || !Array.isArray(parsed.entries) ||
      parsed.entries.length > MAX_CATALOG_ENTRIES) {
    throw configError('AI_MODEL_CATALOG_JSON must use version 1 and contain at most ' + MAX_CATALOG_ENTRIES + ' entries.');
  }

  const allEntries = [];
  const seen = new Set();
  for (const rawEntry of parsed.entries) {
    const entry = parseCatalogEntry(rawEntry);
    const key = entry.scope + ':' + entry.profileId;
    if (seen.has(key)) throw configError('Model catalog entries must be unique by scope and profileId.');
    seen.add(key);
    allEntries.push(entry);
  }

  const scopedEntries = allEntries.filter(entry => entry.scope === scope);
  const entriesByProfile = new Map(scopedEntries.map(entry => [entry.profileId, entry]));

  if (externalProviders.size > 0 && scopedEntries.length === 0) {
    throw configError('The model catalog contains no entries for the configured ' + scope + ' providers.');
  }

  for (const [profileId, info] of externalProviders) {
    const entry = entriesByProfile.get(profileId);
    if (!entry) {
      throw configError('The model catalog is missing an entry for provider profile ' + profileId + '.');
    }
    if (entry.provider !== info.provider || entry.model !== info.model || entry.protocol !== info.protocol) {
      throw configError('The model catalog identity does not match provider profile ' + profileId + '.');
    }
    assertCapabilityMapMatches(entry.capabilities, info.capabilities || {}, 'capabilities', { allowStates: true });
    assertCapabilityMapMatches(entry.metadataCapabilities, info.metadataCapabilities || {}, 'metadataCapabilities');
    assertRequestOptionsMatch(entry.requestOptions, info.requestOptions, info.provider);
    if (Object.hasOwn(entry, 'budgetCapabilities')) {
      assertCapabilityMapMatches(entry.budgetCapabilities, info.budgetCapabilities || {}, 'budgetCapabilities');
    }
  }

  for (const entry of scopedEntries) {
    if (!externalProviders.has(entry.profileId)) {
      throw configError('The model catalog contains an unused ' + scope + ' profile entry: ' + entry.profileId + '.');
    }
  }

  return Object.freeze({
    configured: true,
    required,
    scope,
    version: 1,
    entries: Object.freeze(scopedEntries),
    get(profileId) { return entriesByProfile.get(profileId) || null; }
  });
}

module.exports = {
  AI_MODEL_CATALOG_VERSION: 1,
  AI_MODEL_CATALOG_MAX_BYTES: MAX_CATALOG_BYTES,
  createAIModelCatalog,
  parseAIModelCatalogRequired
};
