'use strict';

const AI_PROVIDERS = new Set(['mock', 'openai-responses', 'openai-compatible', 'anthropic', 'gemini', 'cohere']);
const DATA_CLASSIFICATION_RANK = Object.freeze({ public: 0, internal: 1, confidential: 2 });

/**
 * Apply the shared global/site AI provider and data-classification policy.
 *
 * This check deliberately does not reserve quota or write audit records. API
 * admission and background execution can therefore reuse the same decision
 * without charging a second request or coupling worker code to HTTP handlers.
 */
function assertAIRequestAllowed({
  policy,
  provider,
  globalAllowedProviders,
  allowExternalContent = false,
  body = {},
  fail
} = {}) {
  if (typeof fail !== 'function') {
    throw new TypeError('AI governance requires a fail(status, code, message) function.');
  }
  if (!policy || !policy.enabled) {
    throw fail(403, 'ERR_VIRGOSCORPIO_HUB_AI_DISABLED', 'AI assistance is disabled for this site.');
  }

  const globalAllow = globalAllowedProviders instanceof Set
    ? globalAllowedProviders
    : new Set(Array.isArray(globalAllowedProviders) ? globalAllowedProviders : []);
  const siteAllow = Array.isArray(policy.allowed_providers) ? policy.allowed_providers : [];
  if (!AI_PROVIDERS.has(provider) || !globalAllow.has(provider) || !siteAllow.includes(provider)) {
    throw fail(403, 'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_NOT_ALLOWED',
      'The configured AI provider is not allowed by both the global and site-level policies.');
  }

  if (provider !== 'mock' && (allowExternalContent !== true || !policy.allow_external_content)) {
    throw fail(403, 'ERR_VIRGOSCORPIO_HUB_AI_EXTERNAL_CONTENT_DISABLED',
      'External AI content processing requires explicit global and site-level approval.');
  }

  const declaredClassification = body?.dataClassification || 'public';
  if (!Object.hasOwn(DATA_CLASSIFICATION_RANK, declaredClassification)) {
    throw fail(400, 'ERR_VIRGOSCORPIO_HUB_AI_CLASSIFICATION_INVALID',
      'dataClassification must be public, internal, or confidential.');
  }

  // Caller-provided labels cannot lower the sensitivity of free-form input.
  // Anything sent to an external provider is treated as confidential.
  const classification = provider !== 'mock' ? 'confidential' : declaredClassification;
  const maximumClassification = policy.max_data_classification;
  if (!Object.hasOwn(DATA_CLASSIFICATION_RANK, maximumClassification) ||
      DATA_CLASSIFICATION_RANK[classification] > DATA_CLASSIFICATION_RANK[maximumClassification]) {
    throw fail(403, 'ERR_VIRGOSCORPIO_HUB_AI_CLASSIFICATION_BLOCKED',
      'The site policy does not permit sending ' + classification + ' data to the configured AI provider.');
  }

  return Object.freeze({ provider, classification });
}

module.exports = { assertAIRequestAllowed, AI_PROVIDERS, DATA_CLASSIFICATION_RANK };
