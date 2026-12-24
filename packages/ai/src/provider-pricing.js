'use strict';

const AI_PROVIDER_PRICING_VERSION = 1;
const MAX_PRICING_BYTES = 65_536;
const MAX_PRICING_ENTRIES = 128;
const MAX_AGE_DAYS = 365;
const PROFILE_ID = /^[a-z][a-z0-9-]{0,62}$/;
const IDENTIFIER = /^[a-z][a-z0-9._-]{0,63}$/;
const CURRENCY = /^[A-Z]{3}$/;
const RATE = /^(?:0|[1-9][0-9]{0,8})(?:[.][0-9]{1,6})?$/;
const MICROS_PER_CURRENCY = 1_000_000n;
const TOKENS_PER_MILLION = 1_000_000n;

function pricingError(message, code = 'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_PRICING') {
  return Object.assign(new Error(message), { code, statusCode: 500 });
}

function isPlainObject(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value) &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value)));
}

function assertExactKeys(value, allowed, required, field) {
  if (!isPlainObject(value) || Object.keys(value).some(key => !allowed.includes(key)) ||
      required.some(key => !Object.hasOwn(value, key))) {
    throw pricingError(field + ' contains unsupported or missing fields.');
  }
}

function parseDate(value, field, now) {
  if (typeof value !== 'string' || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value)) {
    throw pricingError(field + ' must be an ISO calendar date (YYYY-MM-DD).');
  }
  const timestamp = Date.parse(value + 'T00:00:00.000Z');
  if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== value ||
      timestamp > now) {
    throw pricingError(field + ' must be a valid date no later than today.');
  }
  return { value, timestamp };
}

function parseRate(value, field) {
  if (typeof value !== 'string' || !RATE.test(value)) {
    throw pricingError(field + ' must be a non-negative decimal string with at most six fractional digits.');
  }
  const [whole, fraction = ''] = value.split('.');
  return BigInt(whole) * MICROS_PER_CURRENCY +
    BigInt((fraction + '000000').slice(0, 6));
}

function parseEntry(value, now, maxAgeDays) {
  const allowed = [
    'scope', 'profileId', 'provider', 'model', 'protocol', 'currency',
    'inputPerMillion', 'outputPerMillion', 'cachedInputPerMillion',
    'sourceUrl', 'verifiedAt'
  ];
  const required = [
    'scope', 'profileId', 'provider', 'model', 'protocol', 'currency',
    'inputPerMillion', 'outputPerMillion', 'sourceUrl', 'verifiedAt'
  ];
  assertExactKeys(value, allowed, required, 'Provider pricing entry');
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
      value.model.trim() !== value.model || hasControlCharacters ||
      typeof value.currency !== 'string' || !CURRENCY.test(value.currency)) {
    throw pricingError('Provider pricing entry identity is invalid.');
  }
  const verified = parseDate(value.verifiedAt, 'verifiedAt', now);
  if (now - verified.timestamp > maxAgeDays * 86_400_000) {
    throw pricingError('Provider pricing entry is stale and must be re-verified.');
  }
  if (typeof value.sourceUrl !== 'string' || value.sourceUrl.length > 2048 ||
      value.sourceUrl.trim() !== value.sourceUrl || !value.sourceUrl.startsWith('https://') ||
      value.sourceUrl.includes('?') || value.sourceUrl.includes('#')) {
    throw pricingError('sourceUrl must be a bounded HTTPS documentation URL without query or fragment.');
  }
  let source;
  try { source = new URL(value.sourceUrl); } catch {
    throw pricingError('sourceUrl must be an absolute HTTPS documentation URL.');
  }
  if (source.protocol !== 'https:' || !source.hostname || source.username || source.password ||
      source.search || source.hash) {
    throw pricingError('sourceUrl must be an HTTPS documentation URL without credentials, query or fragment.');
  }
  const entry = {
    scope: value.scope,
    profileId: value.profileId,
    provider: value.provider,
    model: value.model,
    protocol: value.protocol,
    currency: value.currency,
    inputPerMillion: value.inputPerMillion,
    outputPerMillion: value.outputPerMillion,
    inputRateMicros: parseRate(value.inputPerMillion, 'inputPerMillion'),
    outputRateMicros: parseRate(value.outputPerMillion, 'outputPerMillion'),
    sourceUrl: source.toString(),
    verifiedAt: verified.value
  };
  if (Object.hasOwn(value, 'cachedInputPerMillion')) {
    entry.cachedInputPerMillion = value.cachedInputPerMillion;
    entry.cachedInputRateMicros = parseRate(value.cachedInputPerMillion, 'cachedInputPerMillion');
  } else {
    entry.cachedInputRateMicros = entry.inputRateMicros;
  }
  return Object.freeze(entry);
}

function roundUpDivision(numerator, denominator) {
  return (numerator + denominator - 1n) / denominator;
}

/**
 * Estimate cost only when both provider-reported input and output token counts
 * are present. Rates are deployment-owned currency units per million tokens.
 * Cached input is a subset of input tokens; reasoning/tool counters are not
 * added because providers generally report them as subsets.
 */
function estimateAIProviderUsageCost(entry, usage) {
  if (!entry || !usage || !Number.isSafeInteger(usage.inputTokens) ||
      usage.inputTokens < 0 || !Number.isSafeInteger(usage.outputTokens) ||
      usage.outputTokens < 0) return null;
  const cached = usage.cachedInputTokens === undefined || usage.cachedInputTokens === null
    ? 0
    : usage.cachedInputTokens;
  if (!Number.isSafeInteger(cached) || cached < 0 || cached > usage.inputTokens) return null;
  const input = BigInt(usage.inputTokens);
  const cachedInput = BigInt(cached);
  const output = BigInt(usage.outputTokens);
  const uncachedInputCost = roundUpDivision(
    (input - cachedInput) * entry.inputRateMicros, TOKENS_PER_MILLION
  );
  const cachedInputCost = roundUpDivision(
    cachedInput * entry.cachedInputRateMicros, TOKENS_PER_MILLION
  );
  const outputCost = roundUpDivision(
    output * entry.outputRateMicros, TOKENS_PER_MILLION
  );
  const total = uncachedInputCost + cachedInputCost + outputCost;
  if (total > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  return Object.freeze({
    currency: entry.currency,
    estimatedCostMicros: Number(total),
    pricingVerifiedAt: entry.verifiedAt,
    pricingProfileId: entry.profileId,
    pricingSourceUrl: entry.sourceUrl,
    inputRateMicros: Number(entry.inputRateMicros),
    outputRateMicros: Number(entry.outputRateMicros),
    cachedInputRateMicros: Number(entry.cachedInputRateMicros)
  });
}

function parseAIProviderPricingRequired(value) {
  if (value === undefined || value === '') return false;
  if (value === true || value === 'true') return true;
  if (value === false || value === 'false') return false;
  throw pricingError('AI_PROVIDER_PRICING_REQUIRED must be true or false.');
}

function createAIProviderPricingCatalog({
  rawJson, required = false, scope, providers = [], now = Date.now()
} = {}) {
  if (typeof required !== 'boolean' || !['api', 'worker'].includes(scope) ||
      !Number.isFinite(now) || !Array.isArray(providers) ||
      providers.length > MAX_PRICING_ENTRIES) {
    throw pricingError('Provider pricing catalog options are invalid.');
  }
  const externalProviders = new Map();
  const allProfileIds = new Set();
  for (const binding of providers) {
    if (!isPlainObject(binding) || typeof binding.profileId !== 'string' ||
        !PROFILE_ID.test(binding.profileId) || !isPlainObject(binding.providerInfo) ||
        allProfileIds.has(binding.profileId)) {
      throw pricingError('Provider pricing catalog bindings are invalid or duplicated.');
    }
    allProfileIds.add(binding.profileId);
    const info = binding.providerInfo;
    if (info.mock === true || info.provider === 'mock') continue;
    if (typeof info.provider !== 'string' || typeof info.model !== 'string' ||
        typeof info.protocol !== 'string') {
      throw pricingError('External provider information is incomplete for pricing validation.');
    }
    externalProviders.set(binding.profileId, info);
  }

  const hasCatalog = rawJson !== undefined && rawJson !== null && rawJson !== '';
  if (!hasCatalog) {
    if (required && externalProviders.size > 0) {
      throw pricingError('AI_PROVIDER_PRICING_REQUIRED=true but no pricing catalog is configured.',
        'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_PRICING_REQUIRED');
    }
    return Object.freeze({
      configured: false, required, scope, version: AI_PROVIDER_PRICING_VERSION,
      entries: Object.freeze([]), get() { return null; },
      estimate(profileId, usage) { return estimateAIProviderUsageCost(null, usage); }
    });
  }
  if (typeof rawJson !== 'string' || Buffer.byteLength(rawJson, 'utf8') > MAX_PRICING_BYTES) {
    throw pricingError('AI_PROVIDER_PRICING_JSON must be a JSON document no larger than ' +
      MAX_PRICING_BYTES + ' bytes.');
  }
  let parsed;
  try { parsed = JSON.parse(rawJson); } catch {
    throw pricingError('AI_PROVIDER_PRICING_JSON must contain valid JSON.');
  }
  assertExactKeys(parsed, ['version', 'maxAgeDays', 'entries'],
    ['version', 'maxAgeDays', 'entries'], 'AI_PROVIDER_PRICING_JSON');
  if (parsed.version !== AI_PROVIDER_PRICING_VERSION ||
      !Number.isSafeInteger(parsed.maxAgeDays) || parsed.maxAgeDays < 1 ||
      parsed.maxAgeDays > MAX_AGE_DAYS || !Array.isArray(parsed.entries) ||
      parsed.entries.length > MAX_PRICING_ENTRIES) {
    throw pricingError('AI_PROVIDER_PRICING_JSON version, maxAgeDays, or entries are invalid.');
  }
  const allEntries = [];
  const seen = new Set();
  for (const rawEntry of parsed.entries) {
    const entry = parseEntry(rawEntry, now, parsed.maxAgeDays);
    const key = entry.scope + ':' + entry.profileId;
    if (seen.has(key)) throw pricingError('Provider pricing entries must be unique by scope and profileId.');
    seen.add(key);
    allEntries.push(entry);
  }
  const scopedEntries = allEntries.filter(entry => entry.scope === scope);
  const entriesByProfile = new Map(scopedEntries.map(entry => [entry.profileId, entry]));
  if (externalProviders.size > 0 && scopedEntries.length === 0) {
    throw pricingError('The pricing catalog contains no entries for configured ' + scope + ' providers.');
  }
  for (const [profileId, info] of externalProviders) {
    const entry = entriesByProfile.get(profileId);
    if (!entry) throw pricingError('The pricing catalog is missing provider profile ' + profileId + '.');
    if (entry.provider !== info.provider || entry.model !== info.model || entry.protocol !== info.protocol) {
      throw pricingError('The pricing catalog identity does not match provider profile ' + profileId + '.');
    }
  }
  for (const entry of scopedEntries) {
    if (!externalProviders.has(entry.profileId)) {
      throw pricingError('The pricing catalog contains an unused ' + scope + ' profile entry: ' +
        entry.profileId + '.');
    }
  }
  return Object.freeze({
    configured: true, required, scope, version: AI_PROVIDER_PRICING_VERSION,
    maxAgeDays: parsed.maxAgeDays, entries: Object.freeze(scopedEntries),
    get(profileId) { return entriesByProfile.get(profileId) || null; },
    estimate(profileId, usage, identity = null) {
      const entry = entriesByProfile.get(profileId) || null;
      if (entry && identity && (identity.provider !== entry.provider ||
          identity.model !== entry.model ||
          (identity.protocol && identity.protocol !== entry.protocol))) return null;
      return estimateAIProviderUsageCost(entry, usage);
    }
  });
}

module.exports = {
  AI_PROVIDER_PRICING_VERSION,
  AI_PROVIDER_PRICING_MAX_BYTES: MAX_PRICING_BYTES,
  createAIProviderPricingCatalog,
  parseAIProviderPricingRequired,
  estimateAIProviderUsageCost
};
