'use strict';

const TASK_TYPES = Object.freeze(['page_draft', 'content_assist', 'seo', 'translate']);
const ADAPTER_IDS = new Set([
  'mock', 'openai-responses', 'openai-compatible', 'anthropic', 'gemini'
]);
const USAGE_METADATA_ADAPTERS = new Set(['openai-responses', 'openai-compatible', 'anthropic', 'gemini']);
const PROFILE_ID = /^[a-z][a-z0-9-]{0,62}$/;
const ENV_REFERENCE = /^[A-Z][A-Z0-9_]{0,127}$/;
const MAX_CONFIG_CHARS = 64_000;
const MAX_PROFILES = 64;
const MAX_CANDIDATES = 10;

function configError(message) {
  return Object.assign(new Error(message), {
    code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG',
    statusCode: 500
  });
}

function parseJsonConfig(value, name) {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_CONFIG_CHARS) {
    throw configError(name + ' must be a non-empty JSON string within the configuration size limit.');
  }
  try {
    return JSON.parse(value);
  } catch {
    throw configError(name + ' must contain valid JSON.');
  }
}

function assertPlainObject(value, name) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(value))) {
    throw configError(name + ' must be an object.');
  }
}

function assertKeys(value, allowed, name) {
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) throw configError(name + ' contains an unsupported field.');
  }
}

/**
 * Parse deployment-owned provider profiles and ordered task routes.
 *
 * Profiles contain references to environment variables, never credential
 * values. This module validates configuration only; it does not instantiate
 * providers, perform health checks, or dispatch/fail over requests.
 */
function parseAIProviderDeploymentConfig({ profilesJson, routesJson } = {}) {
  const rawProfiles = parseJsonConfig(profilesJson, 'AI_PROVIDER_PROFILES_JSON');
  const rawRoutes = parseJsonConfig(routesJson, 'AI_TASK_PROVIDER_ROUTES_JSON');
  if (!Array.isArray(rawProfiles) || rawProfiles.length < 1 || rawProfiles.length > MAX_PROFILES) {
    throw configError('AI_PROVIDER_PROFILES_JSON must contain between 1 and ' + MAX_PROFILES + ' profiles.');
  }
  assertPlainObject(rawRoutes, 'AI_TASK_PROVIDER_ROUTES_JSON');

  const profiles = new Map();
  for (const raw of rawProfiles) {
    assertPlainObject(raw, 'Provider profile');
    assertKeys(raw, new Set(['id', 'adapter', 'model', 'baseUrl', 'credentialEnv', 'authMode', 'capabilities']), 'Provider profile');
    if (typeof raw.id !== 'string' || !PROFILE_ID.test(raw.id) || profiles.has(raw.id)) {
      throw configError('Provider profile IDs must be unique lowercase identifiers.');
    }
    if (typeof raw.adapter !== 'string' || !ADAPTER_IDS.has(raw.adapter)) {
      throw configError('Provider profile adapter is not supported.');
    }
    if (typeof raw.model !== 'string' || raw.model.length < 1 || raw.model.length > 200 ||
        /[\r\n\u0000-\u001f]/.test(raw.model)) {
      throw configError('Provider profile model must be an explicit, bounded identifier.');
    }
    if (raw.adapter === 'openai-compatible' && (typeof raw.baseUrl !== 'string' || !raw.baseUrl)) {
      throw configError('OpenAI-compatible profiles require an explicit baseUrl.');
    }
    if (raw.adapter === 'mock' &&
        (raw.baseUrl !== undefined || raw.credentialEnv !== undefined)) {
      throw configError('Mock profiles cannot declare a provider endpoint or credential reference.');
    }
    if (raw.baseUrl !== undefined) {
      if (typeof raw.baseUrl !== 'string' || raw.baseUrl.length > 2048) {
        throw configError('Provider profile baseUrl must be a bounded URL string.');
      }
      let endpoint;
      try { endpoint = new URL(raw.baseUrl); } catch {
        throw configError('Provider profile baseUrl must be an absolute HTTP(S) URL.');
      }
      if (!['https:', 'http:'].includes(endpoint.protocol) || !endpoint.hostname ||
          endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
        throw configError('Provider profile baseUrl must be an HTTP(S) URL without embedded credentials, query, or fragment.');
      }
    }
    if (raw.capabilities !== undefined) {
      assertPlainObject(raw.capabilities, 'Provider profile capabilities');
      assertKeys(raw.capabilities, new Set(['usage', 'jsonSchema', 'streaming']), 'Provider profile capabilities');
      if (raw.capabilities.usage !== undefined && typeof raw.capabilities.usage !== 'boolean') {
        throw configError('Provider profile usage capability must be a boolean.');
      }
      if (raw.capabilities.usage === true && !USAGE_METADATA_ADAPTERS.has(raw.adapter)) {
        throw configError('The selected adapter does not expose a supported usage metadata normalizer.');
      }
      if (raw.capabilities.streaming !== undefined && typeof raw.capabilities.streaming !== 'boolean') {
        throw configError('Provider profile streaming capability must be a boolean.');
      }
      if (raw.capabilities.streaming !== undefined && raw.adapter !== 'openai-compatible') {
        throw configError('Profile-controlled streaming is supported only by the OpenAI-compatible adapter.');
      }
      if (raw.capabilities.jsonSchema !== undefined && typeof raw.capabilities.jsonSchema !== 'boolean') {
        throw configError('Provider profile JSON Schema capability must be a boolean.');
      }
      if (raw.capabilities.jsonSchema !== undefined && raw.adapter !== 'openai-compatible') {
        throw configError('Profile-controlled JSON Schema mode is supported only by the OpenAI-compatible adapter.');
      }
    }
    if (raw.credentialEnv !== undefined &&
        (typeof raw.credentialEnv !== 'string' || raw.credentialEnv === 'AI_PROVIDER_ENDPOINT_ALLOWLIST' || !ENV_REFERENCE.test(raw.credentialEnv))) {
      throw configError('Provider profile credentialEnv must be an environment-variable reference name.');
    }
    if (raw.authMode !== undefined && !['bearer', 'api-key'].includes(raw.authMode)) {
      throw configError('Provider profile authMode must be bearer or api-key.');
    }
    if (raw.authMode !== undefined && raw.adapter !== 'openai-compatible') {
      throw configError('Profile-controlled authMode is supported only by the OpenAI-compatible adapter.');
    }
    if (raw.authMode === 'api-key' && !raw.credentialEnv) {
      throw configError('The api-key authMode requires a credentialEnv reference.');
    }
    if (['openai-responses', 'anthropic', 'gemini'].includes(raw.adapter) && !raw.credentialEnv) {
      throw configError('Native provider profiles require an explicit credentialEnv reference.');
    }
    profiles.set(raw.id, Object.freeze({
      id: raw.id,
      adapter: raw.adapter,
      model: raw.model,
      ...(raw.baseUrl !== undefined ? { baseUrl: raw.baseUrl } : {}),
      ...(raw.credentialEnv !== undefined ? { credentialEnv: raw.credentialEnv } : {}),
      ...(raw.adapter === 'openai-compatible' ? { authMode: raw.authMode || 'bearer' } : {}),
      capabilities: Object.freeze({
        usage: raw.capabilities?.usage === true,
        ...(raw.adapter === 'openai-compatible' ? { jsonSchema: raw.capabilities?.jsonSchema === true, streaming: raw.capabilities?.streaming === true } : {})
      })
    }));
  }

  const routes = new Map();
  for (const [taskType, candidateIds] of Object.entries(rawRoutes)) {
    if (!TASK_TYPES.includes(taskType)) throw configError('Task routes contain an unsupported task type.');
    if (!Array.isArray(candidateIds) || candidateIds.length < 1 || candidateIds.length > MAX_CANDIDATES) {
      throw configError('Each task route must contain between 1 and ' + MAX_CANDIDATES + ' candidates.');
    }
    const seen = new Set();
    const candidates = candidateIds.map(id => {
      if (typeof id !== 'string' || !profiles.has(id) || seen.has(id)) {
        throw configError('Task routes must reference existing, unique provider profile IDs.');
      }
      seen.add(id);
      return profiles.get(id);
    });
    routes.set(taskType, Object.freeze(candidates));
  }

  const profileList = Object.freeze([...profiles.values()]);
  const routeTable = Object.freeze(Object.fromEntries(routes));
  return Object.freeze({
    profiles: profileList,
    routes: routeTable,
    getCandidates(taskType) {
      if (!TASK_TYPES.includes(taskType)) throw configError('Unsupported AI task type.');
      return routeTable[taskType] || Object.freeze([]);
    }
  });
}

module.exports = {
  AI_PROVIDER_TASK_TYPES: TASK_TYPES,
  parseAIProviderDeploymentConfig
};
