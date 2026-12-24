'use strict';

function normalizeAIUsageMetadata(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const usage = {};
  for (const field of ['inputTokens', 'outputTokens', 'totalTokens']) {
    const count = value[field];
    usage[field] = Number.isSafeInteger(count) && count >= 0 ? count : null;
  }
  for (const field of ['cachedInputTokens', 'reasoningTokens', 'toolUseTokens']) {
    const count = value[field];
    if (Number.isSafeInteger(count) && count >= 0) usage[field] = count;
  }
  return Object.values(usage).every(count => count === null)
    ? null
    : Object.freeze(usage);
}

function normalizeAIProviderUsageEvent(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const identifier = input => {
    if (typeof input !== 'string') return null;
    const normalized = input.trim();
    const hasControlCharacters = Array.from(normalized).some(character => {
      const code = character.codePointAt(0);
      return code < 32 || code === 127;
    });
    return normalized.length > 0 && normalized.length <= 128 && !hasControlCharacters
      ? normalized
      : null;
  };
  const provider = identifier(value.provider);
  const model = identifier(value.model);
  const usage = normalizeAIUsageMetadata(value.usage);
  if (!provider || !model || !usage) return null;
  const event = { provider, model, usage };
  const profileId = identifier(value.profileId);
  const protocol = identifier(value.protocol);
  if (profileId) event.profileId = profileId;
  if (protocol) event.protocol = protocol;
  return Object.freeze(event);
}

function notifyAIProviderUsage(callback, value) {
  if (typeof callback !== 'function') return false;
  const event = normalizeAIProviderUsageEvent(value);
  if (!event) return false;
  try {
    callback(event);
    return true;
  } catch {
    return false;
  }
}

module.exports = {
  normalizeAIUsageMetadata,
  normalizeAIProviderUsageEvent,
  notifyAIProviderUsage
};
