'use strict';

const { isValidAIProviderAccountRef } = require('./provider-profiles');

const MAX_BUDGET_BYTES = 65_536;
const MAX_BUDGET_ENTRIES = 128;
const PROFILE_ID = /^[a-z][a-z0-9-]{0,62}$/;
const IDENTIFIER = /^[a-z][a-z0-9._-]{0,63}$/;
const CURRENCY = /^[A-Z]{3}$/;
const MICROS = /^(?:0|[1-9][0-9]{0,37})$/;
const MICROS_PER_MILLION = 1_000_000n;
const MAX_BUDGET_EVIDENCE_AGE_DAYS = 30;
const TASK_TYPES = Object.freeze(['page_draft', 'content_assist', 'seo', 'translate']);

function budgetError(message, code = 'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_BUDGET') {
  return Object.assign(new Error(message), { code, statusCode: 500 });
}

function isPlainObject(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value) &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value)));
}

function assertExactKeys(value, allowed, required, field) {
  if (!isPlainObject(value) || Object.keys(value).some(key => !allowed.includes(key)) ||
      required.some(key => !Object.hasOwn(value, key))) {
    throw budgetError(field + ' contains unsupported or missing fields.');
  }
}

function parseMicros(value, field) {
  if (typeof value !== 'string' || !MICROS.test(value) || BigInt(value) < 1n) {
    throw budgetError(field + ' must be a positive integer micro-unit decimal string.');
  }
  return BigInt(value);
}

function parseEntry(value) {
  const fields = [
    'scope', 'profileId', 'provider', 'model', 'protocol', 'operations', 'currency',
    'maxCostPerTaskMicros', 'maxCostPerSiteDayMicros'
  ];
  assertExactKeys(value, fields, fields, 'Provider budget entry');
  if (!['api', 'worker'].includes(value.scope) ||
      typeof value.profileId !== 'string' || !PROFILE_ID.test(value.profileId) ||
      (value.scope === 'api' && value.profileId !== 'api-default') ||
      typeof value.provider !== 'string' || !IDENTIFIER.test(value.provider) ||
      typeof value.model !== 'string' || !value.model.trim() || value.model.length > 200 ||
      value.model.trim() !== value.model ||
      Array.from(value.model).some(character => {
        const code = character.codePointAt(0);
        return code < 32 || (code >= 127 && code <= 159);
      }) ||
      typeof value.protocol !== 'string' || !IDENTIFIER.test(value.protocol) ||
      !Array.isArray(value.operations) || value.operations.length < 1 ||
      value.operations.length > TASK_TYPES.length ||
      value.operations.some(operation => !TASK_TYPES.includes(operation)) ||
      new Set(value.operations).size !== value.operations.length ||
      typeof value.currency !== 'string' || !CURRENCY.test(value.currency)) {
    throw budgetError('Provider budget entry identity is invalid.');
  }
  const maxCostPerTaskMicros = parseMicros(value.maxCostPerTaskMicros,
    'maxCostPerTaskMicros');
  const maxCostPerSiteDayMicros = parseMicros(value.maxCostPerSiteDayMicros,
    'maxCostPerSiteDayMicros');
  if (maxCostPerTaskMicros > maxCostPerSiteDayMicros) {
    throw budgetError('The per-task budget cannot exceed the per-site/day budget.');
  }
  return Object.freeze({
    scope: value.scope,
    profileId: value.profileId,
    provider: value.provider,
    model: value.model,
    protocol: value.protocol,
    operations: Object.freeze([...value.operations]),
    currency: value.currency,
    maxCostPerTaskMicros,
    maxCostPerSiteDayMicros
  });
}

function roundUpDivision(numerator, denominator) {
  return (numerator + denominator - 1n) / denominator;
}

/**
 * Reserve the full documented model context as billable input plus the
 * configured, adapter-enforced output ceiling. This deliberately over-reserves
 * rather than attempting to tokenize arbitrary provider prompts. Cached input
 * uses the more expensive of the cached and ordinary input rates.
 */
function calculateAIProviderBudgetReservation({ pricingEntry, modelEntry, maxOutputTokens } = {}) {
  if (!pricingEntry || !modelEntry ||
      !Number.isSafeInteger(modelEntry.contextWindowTokens) ||
      modelEntry.contextWindowTokens < 1 ||
      !Number.isSafeInteger(modelEntry.maxOutputTokens) ||
      modelEntry.maxOutputTokens < 1 ||
      !Number.isSafeInteger(maxOutputTokens) || maxOutputTokens < 1 ||
      maxOutputTokens > modelEntry.maxOutputTokens ||
      !Number.isSafeInteger(Number(pricingEntry.inputRateMicros)) ||
      !Number.isSafeInteger(Number(pricingEntry.outputRateMicros)) ||
      !Number.isSafeInteger(Number(pricingEntry.cachedInputRateMicros))) {
    return null;
  }
  const inputRate = BigInt(Math.max(
    Number(pricingEntry.inputRateMicros),
    Number(pricingEntry.cachedInputRateMicros)
  ));
  const outputRate = BigInt(pricingEntry.outputRateMicros);
  const inputCost = roundUpDivision(
    BigInt(modelEntry.contextWindowTokens) * inputRate, MICROS_PER_MILLION
  );
  const outputCost = roundUpDivision(
    BigInt(maxOutputTokens) * outputRate, MICROS_PER_MILLION
  );
  const total = inputCost + outputCost;
  if (total < 1n || total > 10n ** 38n - 1n) return null;
  return Object.freeze({
    inputTokenUpperBound: modelEntry.contextWindowTokens,
    outputTokenUpperBound: maxOutputTokens,
    reservedCostMicros: total,
    currency: pricingEntry.currency,
    pricingVerifiedAt: pricingEntry.verifiedAt,
    pricingSourceUrl: pricingEntry.sourceUrl
  });
}

function parseAIProviderBudgetRequired(value) {
  if (value === undefined || value === '') return false;
  if (value === true || value === 'true') return true;
  if (value === false || value === 'false') return false;
  throw budgetError('AI_PROVIDER_BUDGET_REQUIRED must be true or false.');
}

function createAIProviderBudgetCatalog({
  rawJson, required = false, scope, providers = [],
  pricingCatalog = null, modelCatalog = null, maxOutputTokens = 6_000
} = {}) {
  if (typeof required !== 'boolean' || !['api', 'worker'].includes(scope) ||
      !Array.isArray(providers) || providers.length > MAX_BUDGET_ENTRIES ||
      !Number.isSafeInteger(maxOutputTokens) || maxOutputTokens < 1) {
    throw budgetError('Provider budget catalog options are invalid.');
  }
  const externalProviders = new Map();
  for (const binding of providers) {
    if (!isPlainObject(binding) || typeof binding.profileId !== 'string' ||
        !PROFILE_ID.test(binding.profileId) || !isPlainObject(binding.providerInfo) ||
        externalProviders.has(binding.profileId)) {
      throw budgetError('Provider budget bindings are invalid or duplicated.');
    }
    const info = binding.providerInfo;
    if (info.mock === true || info.provider === 'mock') continue;
    if (typeof info.provider !== 'string' || typeof info.model !== 'string' ||
        typeof info.protocol !== 'string') {
      throw budgetError('External provider information is incomplete for budget validation.');
    }
    if (info.capabilities?.usage !== true || info.metadataCapabilities?.usage !== true) {
      throw budgetError('A provider budget requires verified provider-reported usage support.');
    }
    if (info.budgetCapabilities?.boundedTextGeneration !== true ||
        info.capabilities?.tools !== false || info.capabilities?.images !== false) {
      throw budgetError('A provider budget requires an adapter with tested bounded text generation and no tools or image inputs.');
    }
    externalProviders.set(binding.profileId, info);
  }

  const hasCatalog = rawJson !== undefined && rawJson !== null && rawJson !== '';
  if (!hasCatalog) {
    if (required && externalProviders.size > 0) {
      throw budgetError('AI_PROVIDER_BUDGET_REQUIRED=true but no budget catalog is configured.',
        'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_BUDGET_REQUIRED');
    }
    return Object.freeze({
      configured: false, required, scope, version: 1, entries: Object.freeze([]),
      get() { return null; }
    });
  }
  if (typeof rawJson !== 'string' || Buffer.byteLength(rawJson, 'utf8') > MAX_BUDGET_BYTES) {
    throw budgetError('AI_PROVIDER_BUDGET_JSON must be a JSON document no larger than ' +
      MAX_BUDGET_BYTES + ' bytes.');
  }
  let parsed;
  try { parsed = JSON.parse(rawJson); } catch {
    throw budgetError('AI_PROVIDER_BUDGET_JSON must contain valid JSON.');
  }
  assertExactKeys(parsed, ['version', 'entries'], ['version', 'entries'], 'AI_PROVIDER_BUDGET_JSON');
  if (parsed.version !== 1 || !Array.isArray(parsed.entries) ||
      parsed.entries.length > MAX_BUDGET_ENTRIES) {
    throw budgetError('AI_PROVIDER_BUDGET_JSON version or entries are invalid.');
  }

  const entries = parsed.entries.map(parseEntry);
  const seen = new Set();
  const dailyLimitsByCurrency = new Map();
  for (const entry of entries) {
    const key = entry.scope + ':' + entry.profileId;
    if (seen.has(key)) throw budgetError('Provider budget entries must be unique by scope and profileId.');
    seen.add(key);
    const existingLimit = dailyLimitsByCurrency.get(entry.currency);
    if (existingLimit !== undefined && existingLimit !== entry.maxCostPerSiteDayMicros) {
      throw budgetError('All profiles sharing a currency must use the same per-site/day budget.');
    }
    dailyLimitsByCurrency.set(entry.currency, entry.maxCostPerSiteDayMicros);
  }

  const scopedEntries = entries.filter(entry => entry.scope === scope);
  const entriesByProfile = new Map(scopedEntries.map(entry => [entry.profileId, entry]));
  if (externalProviders.size > 0 && scopedEntries.length === 0) {
    throw budgetError('The budget catalog contains no entries for configured ' + scope + ' providers.');
  }
  const resolved = [];
  for (const [profileId, info] of externalProviders) {
    const entry = entriesByProfile.get(profileId);
    if (!entry) throw budgetError('The budget catalog is missing provider profile ' + profileId + '.');
    if (entry.provider !== info.provider || entry.model !== info.model || entry.protocol !== info.protocol) {
      throw budgetError('The budget catalog identity does not match provider profile ' + profileId + '.');
    }
    const pricing = pricingCatalog?.get(profileId);
    const model = modelCatalog?.get(profileId);
    if (!pricing || !model || !Number.isSafeInteger(pricingCatalog?.maxAgeDays) ||
        pricingCatalog.maxAgeDays > MAX_BUDGET_EVIDENCE_AGE_DAYS) {
      throw budgetError('A budgeted profile requires exact pricing verified within 30 days and documented model limits: ' + profileId + '.');
    }
    const verifiedAt = typeof model.verifiedAt === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(model.verifiedAt)
      ? Date.parse(model.verifiedAt + 'T00:00:00.000Z')
      : NaN;
    const today = new Date().setUTCHours(0, 0, 0, 0);
    if (!Number.isFinite(verifiedAt) || verifiedAt > today ||
        today - verifiedAt > MAX_BUDGET_EVIDENCE_AGE_DAYS * 86_400_000) {
      throw budgetError('Documented model context/output limits must be verified within 30 days: ' + profileId + '.');
    }
    const bounds = calculateAIProviderBudgetReservation({
      pricingEntry: pricing, modelEntry: model, maxOutputTokens
    });
    if (!bounds || bounds.currency !== entry.currency ||
        model.budgetCapabilities?.boundedTextGeneration !== true ||
        model.capabilities?.tools !== false || model.capabilities?.images !== false) {
      throw budgetError('A safe token-cost reservation cannot be calculated for profile ' + profileId + '.');
    }
    if (bounds.reservedCostMicros > entry.maxCostPerTaskMicros) {
      throw budgetError('The per-task budget is below the worst-case reservation for profile ' + profileId + '.');
    }
    const providerAccountRef = info.providerAccountRef === undefined || info.providerAccountRef === null
      ? null : info.providerAccountRef;
    if (providerAccountRef !== null &&
        !isValidAIProviderAccountRef(providerAccountRef)) {
      throw budgetError('Provider account reference must be a bounded non-secret identifier.');
    }
    if (!Number.isSafeInteger(pricingCatalog.version) || pricingCatalog.version < 1) {
      throw budgetError('Provider pricing catalog version is unavailable for reservation evidence.');
    }
    resolved.push(Object.freeze({
      ...entry,
      ...bounds,
      providerAccountRef,
      pricingVersion: pricingCatalog.version,
      inputRateMicros: pricing.inputRateMicros.toString(),
      outputRateMicros: pricing.outputRateMicros.toString(),
      cachedInputRateMicros: pricing.cachedInputRateMicros.toString(),
      reservedCostMicros: bounds.reservedCostMicros.toString(),
      maxCostPerTaskMicros: entry.maxCostPerTaskMicros.toString(),
      maxCostPerSiteDayMicros: entry.maxCostPerSiteDayMicros.toString()
    }));
  }
  for (const entry of scopedEntries) {
    if (!externalProviders.has(entry.profileId)) {
      throw budgetError('The budget catalog contains an unused ' + scope + ' profile entry: ' +
        entry.profileId + '.');
    }
  }
  const byProfile = new Map(resolved.map(entry => [entry.profileId, entry]));
  return Object.freeze({
    configured: true, required, scope, version: 1, entries: Object.freeze(resolved),
    get(profileId, operation) {
      const entry = byProfile.get(profileId) || null;
      if (!entry || operation === undefined) return entry;
      return entry.operations.includes(operation) ? entry : null;
    }
  });
}

module.exports = {
  calculateAIProviderBudgetReservation,
  createAIProviderBudgetCatalog,
  parseAIProviderBudgetRequired
};
