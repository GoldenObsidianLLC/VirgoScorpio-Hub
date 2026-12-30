'use strict';

const TASK_TYPES = Object.freeze(['page_draft', 'content_assist', 'seo', 'translate']);
const {
  AI_PROVIDER_HEALTH_DEFAULT_INTERVAL_MS,
  AI_PROVIDER_HEALTH_DEFAULT_TIMEOUT_MS,
  AI_PROVIDER_HEALTH_LIMITS
} = require('./provider-health');
const ADAPTER_IDS = new Set([
  'mock', 'openai-responses', 'openai-compatible', 'anthropic', 'gemini', 'cohere', 'bedrock-converse', 'gemini-generate-content'
]);
const USAGE_METADATA_ADAPTERS = new Set(['openai-responses', 'openai-compatible', 'anthropic', 'gemini', 'cohere', 'bedrock-converse', 'gemini-generate-content']);
const PROFILE_ID = /^[a-z][a-z0-9-]{0,62}$/;
const ACCOUNT_REF = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/;
const ENV_REFERENCE = /^[A-Z][A-Z0-9_]{0,127}$/;
const MAX_CONFIG_CHARS = 64_000;
const MAX_PROFILES = 64;
const MAX_CANDIDATES = 10;

function isValidAIProviderAccountRef(value) {
  return typeof value === 'string' && ACCOUNT_REF.test(value);
}

function configError(message) {
  return Object.assign(new Error(message), {
    code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG',
    statusCode: 500
  });
}

/**
 * Parse endpoint-specific common-request omissions without changing adapter defaults.
 * These are request-shape controls, not provider capability or model-catalog claims.
 */
function parseAIProviderRequestOptions(value, { adapter, capabilities } = {}) {
  if (value === undefined) return undefined;
  assertPlainObject(value, 'Provider profile requestOptions');
  assertKeys(value, new Set(['includeResponseFormat', 'includeTemperature']), 'Provider profile requestOptions');
  if (adapter !== 'openai-compatible') {
    throw configError('Provider requestOptions are supported only by the OpenAI-compatible adapter.');
  }
  if (Object.keys(value).length === 0 ||
      Object.values(value).some(option => typeof option !== 'boolean')) {
    throw configError('Provider requestOptions must contain at least one supported boolean.');
  }
  if (value.includeResponseFormat === false && capabilities?.jsonSchema === true) {
    throw configError('Strict JSON Schema cannot be enabled when response-format emission is disabled.');
  }
  const effectiveOptions = {};
  if (value.includeResponseFormat === false) effectiveOptions.includeResponseFormat = false;
  if (value.includeTemperature === false) effectiveOptions.includeTemperature = false;
  return Object.keys(effectiveOptions).length > 0 ? Object.freeze(effectiveOptions) : undefined;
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

function parseHealthProbe(value, { adapter, baseUrl }) {
  if (value === undefined) return null;
  assertPlainObject(value, 'Provider profile healthProbe');
  assertKeys(value, new Set(['path', 'intervalMs', 'timeoutMs', 'onUnknown']), 'Provider profile healthProbe');
  if (adapter !== 'openai-compatible' || typeof baseUrl !== 'string' || !baseUrl) {
    throw configError('Health probes require an explicit OpenAI-compatible provider endpoint.');
  }
  if (typeof value.path !== 'string' || value.path.length > 256 ||
      !/^\/(?:[A-Za-z0-9._~!$&'()*+,;=:@/-]{0,255})$/.test(value.path) ||
      value.path.startsWith('//') ||
      value.path.split('/').some(segment => segment === '.' || segment === '..')) {
    throw configError('Provider health probe path must be a bounded absolute path on the configured endpoint origin.');
  }
  const intervalMs = value.intervalMs === undefined
    ? AI_PROVIDER_HEALTH_DEFAULT_INTERVAL_MS
    : value.intervalMs;
  const timeoutMs = value.timeoutMs === undefined
    ? AI_PROVIDER_HEALTH_DEFAULT_TIMEOUT_MS
    : value.timeoutMs;
  const onUnknown = value.onUnknown === undefined ? 'deny' : value.onUnknown;
  if (!Number.isSafeInteger(intervalMs) || intervalMs < AI_PROVIDER_HEALTH_LIMITS.minIntervalMs ||
      intervalMs > AI_PROVIDER_HEALTH_LIMITS.maxIntervalMs) {
    throw configError('Provider health probe intervalMs must be between 1000 and 300000.');
  }
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < AI_PROVIDER_HEALTH_LIMITS.minTimeoutMs ||
      timeoutMs > AI_PROVIDER_HEALTH_LIMITS.maxTimeoutMs ||
      timeoutMs > intervalMs) {
    throw configError('Provider health probe timeoutMs must be between 250 and 10000 and no greater than intervalMs.');
  }
  if (!['allow', 'deny'].includes(onUnknown)) {
    throw configError('Provider health probe onUnknown must be allow or deny.');
  }
  const endpoint = new URL(value.path, baseUrl);
  if (endpoint.origin !== new URL(baseUrl).origin || endpoint.search || endpoint.hash ||
      endpoint.username || endpoint.password) {
    throw configError('Provider health probe must remain on the exact configured provider origin.');
  }
  return Object.freeze({ path: value.path, intervalMs, timeoutMs, onUnknown });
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
    assertKeys(raw, new Set(['id', 'adapter', 'model', 'baseUrl', 'credentialEnv', 'authMode', 'accountRef', 'capabilities', 'requestOptions', 'healthProbe']), 'Provider profile');
    if (typeof raw.id !== 'string' || !PROFILE_ID.test(raw.id) || profiles.has(raw.id)) {
      throw configError('Provider profile IDs must be unique lowercase identifiers.');
    }
    if (typeof raw.adapter !== 'string' || !ADAPTER_IDS.has(raw.adapter)) {
      throw configError('Provider profile adapter is not supported.');
    }
    const maxModelLength = raw.adapter === 'bedrock-converse' ? 2048 : 200;
    if (typeof raw.model !== 'string' || raw.model.length < 1 || raw.model.length > maxModelLength ||
        /[\r\n\u0000-\u001f]/.test(raw.model)) {
      throw configError('Provider profile model must be an explicit, bounded identifier.');
    }
    if (raw.adapter === 'gemini-generate-content' &&
        !/^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/.test(raw.model)) {
      throw configError('Gemini GenerateContent model must be a simple publisher model identifier.');
    }
    if (['openai-compatible', 'bedrock-converse', 'gemini-generate-content'].includes(raw.adapter) && (typeof raw.baseUrl !== 'string' || !raw.baseUrl)) {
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
      if (raw.adapter === 'gemini-generate-content' &&
          (endpoint.protocol !== 'https:' || endpoint.hostname.toLowerCase() !== 'aiplatform.googleapis.com' ||
            endpoint.port || !['/v1', '/v1/'].includes(endpoint.pathname))) {
        throw configError('Gemini GenerateContent baseUrl must be the Express Mode HTTPS endpoint aiplatform.googleapis.com/v1.');
      }
      if (raw.adapter === 'bedrock-converse' &&
          (endpoint.protocol !== 'https:' ||
            !/^bedrock-runtime(?:-fips)?\.[a-z0-9-]+\.amazonaws\.com(?:\.cn)?$/.test(endpoint.hostname.toLowerCase()) ||
            endpoint.port || !['', '/'].includes(endpoint.pathname))) {
        throw configError('Bedrock Converse baseUrl must be an HTTPS regional bedrock-runtime endpoint origin.');
      }
    }
    if (raw.accountRef !== undefined &&
        (raw.adapter === 'mock' || !isValidAIProviderAccountRef(raw.accountRef))) {
      throw configError('Provider profile accountRef must be a bounded non-secret account-scope identifier on an external provider.');
    }
    if (raw.capabilities !== undefined) {
      assertPlainObject(raw.capabilities, 'Provider profile capabilities');
      assertKeys(raw.capabilities, new Set(['usage', 'jsonSchema', 'responsesStrict', 'streaming', 'jsonSchemaStreaming']), 'Provider profile capabilities');
      if (raw.capabilities.usage !== undefined && typeof raw.capabilities.usage !== 'boolean') {
        throw configError('Provider profile usage capability must be a boolean.');
      }
      if (raw.capabilities.usage === true && !USAGE_METADATA_ADAPTERS.has(raw.adapter)) {
        throw configError('The selected adapter does not expose a supported usage metadata normalizer.');
      }
      if (raw.capabilities.streaming !== undefined && typeof raw.capabilities.streaming !== 'boolean') {
        throw configError('Provider profile streaming capability must be a boolean.');
      }
      if (raw.capabilities.jsonSchemaStreaming !== undefined && typeof raw.capabilities.jsonSchemaStreaming !== 'boolean') {
        throw configError('Provider profile jsonSchemaStreaming capability must be a boolean.');
      }
      if (raw.capabilities.streaming === true && ['mock', 'cohere', 'bedrock-converse', 'gemini-generate-content'].includes(raw.adapter)) {
        throw configError('The selected adapter does not support streaming.');
      }
      if (raw.capabilities.jsonSchema !== undefined && typeof raw.capabilities.jsonSchema !== 'boolean') {
        throw configError('Provider profile JSON Schema capability must be a boolean.');
      }
      if (raw.capabilities.responsesStrict !== undefined && typeof raw.capabilities.responsesStrict !== 'boolean') {
        throw configError('Provider profile responsesStrict capability must be a boolean.');
      }
      if (raw.capabilities.jsonSchema !== undefined && !['openai-responses', 'openai-compatible', 'cohere'].includes(raw.adapter)) {
        throw configError('Profile-controlled JSON Schema mode is supported only by the OpenAI Responses, OpenAI-compatible and Cohere Chat v2 adapters.');
      }
      if (raw.capabilities.responsesStrict !== undefined && raw.adapter !== 'openai-responses') {
        throw configError('Profile-controlled responsesStrict is supported only by the OpenAI Responses adapter.');
      }
      if (raw.capabilities.responsesStrict === true && raw.capabilities.jsonSchema !== true) {
        throw configError('responsesStrict requires JSON Schema mode to be explicitly enabled.');
      }
      if (raw.capabilities.jsonSchemaStreaming !== undefined && raw.adapter !== 'openai-compatible') {
        throw configError('Profile-controlled jsonSchemaStreaming is supported only by the OpenAI-compatible adapter.');
      }
      if (raw.capabilities.jsonSchemaStreaming === true &&
          (raw.capabilities.jsonSchema !== true || raw.capabilities.streaming !== true)) {
        throw configError('jsonSchemaStreaming requires both jsonSchema and streaming to be explicitly enabled.');
      }
    }
    const requestOptions = parseAIProviderRequestOptions(raw.requestOptions, {
      adapter: raw.adapter,
      capabilities: raw.capabilities
    });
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
    const healthProbe = parseHealthProbe(raw.healthProbe, { adapter: raw.adapter, baseUrl: raw.baseUrl });
    if (['openai-responses', 'anthropic', 'gemini', 'cohere', 'bedrock-converse', 'gemini-generate-content'].includes(raw.adapter) && !raw.credentialEnv) {
      throw configError('Native provider profiles require an explicit credentialEnv reference.');
    }
    profiles.set(raw.id, Object.freeze({
      id: raw.id,
      adapter: raw.adapter,
      model: raw.model,
      ...(raw.accountRef !== undefined ? { accountRef: raw.accountRef } : {}),
      ...(raw.baseUrl !== undefined ? { baseUrl: raw.baseUrl } : {}),
      ...(raw.credentialEnv !== undefined ? { credentialEnv: raw.credentialEnv } : {}),
      ...(raw.adapter === 'openai-compatible' ? { authMode: raw.authMode || 'bearer' } : {}),
      ...(requestOptions ? { requestOptions } : {}),
      ...(healthProbe ? { healthProbe } : {}),
      capabilities: Object.freeze({
        usage: raw.capabilities?.usage === true,
        ...(['openai-responses', 'openai-compatible', 'cohere'].includes(raw.adapter) ? { jsonSchema: raw.capabilities?.jsonSchema === true } : {}),
        ...(raw.adapter === 'openai-responses' ? {
          responsesStrict: raw.capabilities?.responsesStrict === undefined
            ? raw.capabilities?.jsonSchema === true
            : raw.capabilities.responsesStrict === true
        } : {}),
        ...(raw.adapter === 'openai-compatible' ? { jsonSchemaStreaming: raw.capabilities?.jsonSchemaStreaming === true } : {}),
        streaming: raw.capabilities?.streaming === true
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
  isValidAIProviderAccountRef,
  parseAIProviderRequestOptions,
  parseAIProviderDeploymentConfig,
  parseAIProviderHealthProbe: parseHealthProbe
};
