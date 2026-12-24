'use strict';

const AI_PROVIDER_OPERATIONS_POLICY_VERSION = 1;
const MAX_POLICY_BYTES = 65_536;
const MAX_POLICY_ENTRIES = 128;
const MAX_AGE_DAYS = 365;
const PROFILE_ID = /^[a-z][a-z0-9-]{0,62}$/;
const IDENTIFIER = /^[a-z][a-z0-9._-]{0,63}$/;
const TEAM_ID = /^[a-z][a-z0-9-]{1,63}$/;
const { isLoopbackHost } = require('./providers/utils');

function operationsError(message, code = 'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_OPERATIONS_POLICY') {
  return Object.assign(new Error(message), { code, statusCode: 500 });
}

function isPlainObject(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value) &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value)));
}

function assertExactKeys(value, allowed, required, field) {
  if (!isPlainObject(value) || Object.keys(value).some(key => !allowed.includes(key)) ||
      required.some(key => !Object.hasOwn(value, key))) {
    throw operationsError(field + ' contains unsupported or missing fields.');
  }
}

function parseRequired(value) {
  if (value === undefined || value === '') return false;
  if (value === true || value === 'true') return true;
  if (value === false || value === 'false') return false;
  throw operationsError('AI_PROVIDER_OPERATIONS_POLICY_REQUIRED must be true or false.');
}

function parseHttpsEvidenceUrl(value, field) {
  if (typeof value !== 'string' || value.length > 2048 || value.trim() !== value ||
      !value.startsWith('https://') || value.includes('?') || value.includes('#')) {
    throw operationsError(field + ' must be a bounded HTTPS evidence URL without query or fragment.');
  }
  let url;
  try { url = new URL(value); } catch {
    throw operationsError(field + ' must be an absolute HTTPS evidence URL.');
  }
  if (url.protocol !== 'https:' || !url.hostname || url.username || url.password ||
      url.search || url.hash) {
    throw operationsError(field + ' must be an HTTPS evidence URL without credentials, query or fragment.');
  }
  return url.toString();
}

function parseEndpointBaseUrl(value) {
  if (typeof value !== 'string' || value.length > 2048 || value.trim() !== value) {
    throw operationsError('Provider endpointBaseUrl must be a bounded exact HTTP(S) base URL.');
  }
  let url;
  try { url = new URL(value); } catch {
    throw operationsError('Provider endpointBaseUrl must be an absolute HTTP(S) base URL.');
  }
  if (!['https:', 'http:'].includes(url.protocol) || !url.hostname ||
      (url.protocol === 'http:' && !isLoopbackHost(url.hostname)) ||
      url.username || url.password || url.search || url.hash || url.toString() !== value) {
    throw operationsError('Provider endpointBaseUrl must be an exact normalized HTTP(S) base URL.');
  }
  return url.toString();
}

function parseVerifiedAt(value, now) {
  if (typeof value !== 'string' || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value)) {
    throw operationsError('verifiedAt must be an ISO calendar date (YYYY-MM-DD).');
  }
  const timestamp = Date.parse(value + 'T00:00:00.000Z');
  if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== value ||
      timestamp > now) {
    throw operationsError('verifiedAt must be a valid date no later than today.');
  }
  return { value, timestamp };
}

function parseEntry(value, now, maxAgeDays) {
  const required = [
    'scope', 'profileId', 'provider', 'model', 'protocol', 'endpointBaseUrl',
    'serviceOwnerTeam', 'onCallTeam', 'costOwnerTeam', 'dataOwnerTeam',
    'alertRoute', 'runbookUrl', 'incidentResponseUrl', 'rollbackUrl',
    'dashboardUrl', 'alertingEvidenceUrl', 'verifiedAt'
  ];
  const allowed = required.slice();
  assertExactKeys(value, allowed, required, 'AI provider operations policy entry');
  const hasControlCharacters = typeof value.model === 'string' &&
    Array.from(value.model).some(character => {
      const code = character.codePointAt(0);
      return code < 32 || (code >= 127 && code <= 159);
    });
  if (!['api', 'worker'].includes(value.scope) ||
      typeof value.profileId !== 'string' || !PROFILE_ID.test(value.profileId) ||
      (value.scope === 'api' && value.profileId !== 'api-default') ||
      typeof value.provider !== 'string' || !IDENTIFIER.test(value.provider) ||
      typeof value.protocol !== 'string' || !IDENTIFIER.test(value.protocol) ||
      typeof value.model !== 'string' || !value.model.trim() || value.model.length > 200 ||
      value.model.trim() !== value.model || hasControlCharacters) {
    throw operationsError('AI provider operations policy provider identity is invalid.');
  }
  for (const field of ['serviceOwnerTeam', 'onCallTeam', 'costOwnerTeam', 'dataOwnerTeam', 'alertRoute']) {
    if (typeof value[field] !== 'string' || !TEAM_ID.test(value[field])) {
      throw operationsError(field + ' must be a lowercase deployment-owned team/route identifier.');
    }
  }
  const verified = parseVerifiedAt(value.verifiedAt, now);
  if (now - verified.timestamp > maxAgeDays * 86_400_000) {
    throw operationsError('AI provider operations policy entry is stale and must be re-verified.');
  }
  return Object.freeze({
    scope: value.scope,
    profileId: value.profileId,
    provider: value.provider,
    model: value.model,
    protocol: value.protocol,
    endpointBaseUrl: parseEndpointBaseUrl(value.endpointBaseUrl),
    serviceOwnerTeam: value.serviceOwnerTeam,
    onCallTeam: value.onCallTeam,
    costOwnerTeam: value.costOwnerTeam,
    dataOwnerTeam: value.dataOwnerTeam,
    alertRoute: value.alertRoute,
    runbookUrl: parseHttpsEvidenceUrl(value.runbookUrl, 'runbookUrl'),
    incidentResponseUrl: parseHttpsEvidenceUrl(value.incidentResponseUrl, 'incidentResponseUrl'),
    rollbackUrl: parseHttpsEvidenceUrl(value.rollbackUrl, 'rollbackUrl'),
    dashboardUrl: parseHttpsEvidenceUrl(value.dashboardUrl, 'dashboardUrl'),
    alertingEvidenceUrl: parseHttpsEvidenceUrl(value.alertingEvidenceUrl, 'alertingEvidenceUrl'),
    verifiedAt: verified.value
  });
}

/**
 * Validate deployment-owned AI service/on-call ownership and operational
 * evidence against the exact provider deployment bindings visible to this
 * API or worker process. This checks declarations, not live alert delivery,
 * staffing coverage, dashboard availability, or provider behavior.
 */
function createAIProviderOperationsPolicy({
  rawJson, required = false, scope, providers = [], now = Date.now()
} = {}) {
  if (typeof required !== 'boolean' || !['api', 'worker'].includes(scope) ||
      !Number.isFinite(now) || !Array.isArray(providers) ||
      providers.length > MAX_POLICY_ENTRIES) {
    throw operationsError('AI provider operations policy options are invalid.');
  }
  const externalProviders = new Map();
  const allProfileIds = new Set();
  for (const binding of providers) {
    if (!isPlainObject(binding) || typeof binding.profileId !== 'string' ||
        !PROFILE_ID.test(binding.profileId) || !isPlainObject(binding.providerInfo) ||
        allProfileIds.has(binding.profileId)) {
      throw operationsError('AI provider operations policy bindings are invalid or duplicated.');
    }
    allProfileIds.add(binding.profileId);
    const info = binding.providerInfo;
    if (info.mock === true || info.provider === 'mock') continue;
    if (typeof info.provider !== 'string' || typeof info.model !== 'string' ||
        typeof info.protocol !== 'string' || typeof info.endpointBaseUrl !== 'string') {
      throw operationsError('External provider deployment information is incomplete for operations policy validation.');
    }
    externalProviders.set(binding.profileId, info);
  }

  const hasPolicy = rawJson !== undefined && rawJson !== null && rawJson !== '';
  if (!hasPolicy) {
    if (required && externalProviders.size > 0) {
      throw operationsError(
        'AI_PROVIDER_OPERATIONS_POLICY_REQUIRED=true but no operations ownership policy is configured.',
        'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_OPERATIONS_POLICY_REQUIRED'
      );
    }
    return Object.freeze({
      configured: false, required, scope,
      version: AI_PROVIDER_OPERATIONS_POLICY_VERSION,
      entries: Object.freeze([]), get() { return null; }
    });
  }
  if (typeof rawJson !== 'string' || Buffer.byteLength(rawJson, 'utf8') > MAX_POLICY_BYTES) {
    throw operationsError('AI_PROVIDER_OPERATIONS_POLICY_JSON must be no larger than ' +
      MAX_POLICY_BYTES + ' bytes.');
  }
  let parsed;
  try { parsed = JSON.parse(rawJson); } catch {
    throw operationsError('AI_PROVIDER_OPERATIONS_POLICY_JSON must contain valid JSON.');
  }
  assertExactKeys(parsed, ['version', 'maxAgeDays', 'entries'],
    ['version', 'maxAgeDays', 'entries'], 'AI_PROVIDER_OPERATIONS_POLICY_JSON');
  if (parsed.version !== AI_PROVIDER_OPERATIONS_POLICY_VERSION ||
      !Number.isSafeInteger(parsed.maxAgeDays) || parsed.maxAgeDays < 1 ||
      parsed.maxAgeDays > MAX_AGE_DAYS || !Array.isArray(parsed.entries) ||
      parsed.entries.length > MAX_POLICY_ENTRIES) {
    throw operationsError('AI_PROVIDER_OPERATIONS_POLICY_JSON version, maxAgeDays, or entries are invalid.');
  }
  const seen = new Set();
  const allEntries = parsed.entries.map(entry => {
    const normalized = parseEntry(entry, now, parsed.maxAgeDays);
    const key = normalized.scope + ':' + normalized.profileId;
    if (seen.has(key)) throw operationsError('AI provider operations entries must be unique by scope and profileId.');
    seen.add(key);
    return normalized;
  });
  const scopedEntries = allEntries.filter(entry => entry.scope === scope);
  const entriesByProfile = new Map(scopedEntries.map(entry => [entry.profileId, entry]));
  if (externalProviders.size > 0 && scopedEntries.length === 0) {
    throw operationsError('The operations policy contains no entries for configured ' + scope + ' providers.');
  }
  for (const [profileId, info] of externalProviders) {
    const entry = entriesByProfile.get(profileId);
    if (!entry) throw operationsError('The operations policy is missing provider profile ' + profileId + '.');
    if (entry.provider !== info.provider || entry.model !== info.model ||
        entry.protocol !== info.protocol ||
        entry.endpointBaseUrl !== parseEndpointBaseUrl(info.endpointBaseUrl)) {
      throw operationsError('The operations policy identity does not match provider profile ' + profileId + '.');
    }
  }
  for (const entry of scopedEntries) {
    if (!externalProviders.has(entry.profileId)) {
      throw operationsError('The operations policy contains an unused ' + scope + ' profile entry: ' +
        entry.profileId + '.');
    }
  }
  return Object.freeze({
    configured: true, required, scope, version: AI_PROVIDER_OPERATIONS_POLICY_VERSION,
    maxAgeDays: parsed.maxAgeDays, entries: Object.freeze(scopedEntries),
    get(profileId) { return entriesByProfile.get(profileId) || null; }
  });
}

module.exports = {
  AI_PROVIDER_OPERATIONS_POLICY_VERSION,
  AI_PROVIDER_OPERATIONS_POLICY_MAX_BYTES: MAX_POLICY_BYTES,
  createAIProviderOperationsPolicy,
  parseAIProviderOperationsPolicyRequired: parseRequired
};
