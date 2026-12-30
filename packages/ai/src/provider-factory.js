'use strict';

const { createOpenAIResponsesProvider } = require('./providers/openai-responses');
const { createOpenAICompatibleProvider } = require('./providers/openai-compatible');
const { createAnthropicProvider } = require('./providers/anthropic');
const { createGeminiProvider } = require('./providers/gemini');
const { createGeminiGenerateContentProvider } = require('./providers/gemini-generate-content');
const { createCohereProvider } = require('./providers/cohere');
const { createBedrockConverseProvider } = require('./providers/bedrock-converse');
const { createMockProvider } = require('./providers/mock');
const { boundedInt } = require('./config');
const { isValidAIProviderAccountRef, parseAIProviderHealthProbe, parseAIProviderRequestOptions } = require('./provider-profiles');
const { isLoopbackHost, assertSafeProviderUrl } = require('./providers/utils');
const {
  PROVIDER_OPERATION_SEMANTICS_VERSION,
  createDefaultProviderOperationSemantics,
  validateProviderOperationSemantics
} = require('./provider-operation-semantics');

const ADAPTER_CONTRACT_VERSION = 1;
const EXTERNAL_OPERATION_SEMANTICS = createDefaultProviderOperationSemantics();
const MOCK_OPERATION_SEMANTICS = createDefaultProviderOperationSemantics({ mock: true });

const ADAPTERS = Object.freeze({
  mock: Object.freeze({
    protocol: 'local-mock',
    operationSemantics: MOCK_OPERATION_SEMANTICS,
    budgetCapabilities: Object.freeze({ boundedTextGeneration: false }),
    capabilities: Object.freeze({ jsonSchema: false, streaming: false, tools: false, images: false, cancellation: true, usage: false }),
    create: () => createMockProvider()
  }),
  'openai-responses': Object.freeze({
    protocol: 'openai-responses',
    operationSemantics: EXTERNAL_OPERATION_SEMANTICS,
    usageMetadata: true,
    budgetCapabilities: Object.freeze({ boundedTextGeneration: true }),
    capabilities: Object.freeze({ jsonSchema: 'endpoint-dependent', responsesStrict: 'endpoint-dependent', streaming: 'endpoint-dependent', tools: false, images: false, cancellation: true, usage: false }),
    create: ({ env, timeoutMs, streaming = false, includeStreamUsage = false, responsesJsonSchema = false, responsesStrict = false }) => createOpenAIResponsesProvider({
      apiKey: env.OPENAI_API_KEY || env.AI_API_KEY,
      baseUrl: env.OPENAI_BASE_URL || 'https://api.openai.com/v1',
      model: env.OPENAI_MODEL || env.AI_MODEL,
      timeoutMs,
      jsonSchema: responsesJsonSchema || responsesStrict,
      strictJsonSchema: responsesStrict,
      streaming,
      includeStreamUsage
    })
  }),
  'openai-compatible': Object.freeze({
    protocol: 'openai-chat-completions',
    operationSemantics: EXTERNAL_OPERATION_SEMANTICS,
    usageMetadata: true,
    budgetCapabilities: Object.freeze({ boundedTextGeneration: true }),
    capabilities: Object.freeze({ jsonSchema: 'endpoint-dependent', streaming: 'endpoint-dependent', jsonSchemaStreaming: false, tools: false, images: false, cancellation: true, usage: false }),
    create: ({ env, timeoutMs, streaming = false, includeStreamUsage = false, jsonSchemaStreaming = false, includeResponseFormat = true, includeTemperature = true }) => createOpenAICompatibleProvider({
      apiKey: env.AI_API_KEY,
      baseUrl: env.AI_BASE_URL,
      model: env.AI_MODEL,
      timeoutMs,
      useStrictJsonSchema: env.OPENAI_COMPATIBLE_STRICT_JSON_SCHEMA === 'true',
      jsonSchemaStreaming,
      includeResponseFormat,
      includeTemperature,
      authMode: env.OPENAI_COMPATIBLE_AUTH_MODE || 'bearer',
      streaming,
      includeStreamUsage
    })
  }),
  anthropic: Object.freeze({
    protocol: 'anthropic-messages',
    operationSemantics: EXTERNAL_OPERATION_SEMANTICS,
    usageMetadata: true,
    budgetCapabilities: Object.freeze({ boundedTextGeneration: true }),
    capabilities: Object.freeze({ jsonSchema: false, streaming: 'endpoint-dependent', tools: false, images: false, cancellation: true, usage: false }),
    create: ({ env, timeoutMs, streaming = false, includeStreamUsage = false }) => createAnthropicProvider({
      apiKey: env.ANTHROPIC_API_KEY || env.AI_API_KEY,
      baseUrl: env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com/v1',
      model: env.ANTHROPIC_MODEL || env.AI_MODEL,
      timeoutMs,
      streaming,
      includeStreamUsage
    })
  }),
  gemini: Object.freeze({
    protocol: 'gemini-interactions',
    operationSemantics: EXTERNAL_OPERATION_SEMANTICS,
    usageMetadata: true,
    budgetCapabilities: Object.freeze({ boundedTextGeneration: true }),
    capabilities: Object.freeze({ jsonSchema: true, streaming: 'endpoint-dependent', tools: false, images: false, cancellation: true, usage: false }),
    create: ({ env, timeoutMs, streaming = false, includeStreamUsage = false }) => createGeminiProvider({
      apiKey: env.GEMINI_API_KEY || env.AI_API_KEY,
      baseUrl: env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta',
      model: env.GEMINI_MODEL || env.AI_MODEL,
      timeoutMs,
      streaming,
      includeStreamUsage
    })
  }),
  cohere: Object.freeze({
    protocol: 'cohere-chat-v2',
    operationSemantics: EXTERNAL_OPERATION_SEMANTICS,
    usageMetadata: true,
    budgetCapabilities: Object.freeze({ boundedTextGeneration: true }),
    capabilities: Object.freeze({ jsonSchema: true, streaming: false, tools: false, images: false, cancellation: true, usage: false }),
    create: ({ env, timeoutMs, jsonSchema = false }) => createCohereProvider({
      apiKey: env.COHERE_API_KEY || env.AI_API_KEY,
      baseUrl: env.COHERE_BASE_URL || 'https://api.cohere.com/v2',
      model: env.COHERE_MODEL || env.AI_MODEL,
      timeoutMs,
      structuredOutputs: jsonSchema
    })
  }),
  'bedrock-converse': Object.freeze({
    protocol: 'amazon-bedrock-converse',
    operationSemantics: EXTERNAL_OPERATION_SEMANTICS,
    usageMetadata: true,
    budgetCapabilities: Object.freeze({ boundedTextGeneration: true }),
    capabilities: Object.freeze({ jsonSchema: false, streaming: false, tools: false, images: false, cancellation: true, usage: false }),
    create: ({ env, timeoutMs }) => createBedrockConverseProvider({
      apiKey: env.BEDROCK_API_KEY,
      baseUrl: env.BEDROCK_BASE_URL,
      model: env.BEDROCK_MODEL,
      timeoutMs
    })
  }),
  'gemini-generate-content': Object.freeze({
    protocol: 'gemini-generate-content',
    operationSemantics: EXTERNAL_OPERATION_SEMANTICS,
    usageMetadata: true,
    budgetCapabilities: Object.freeze({ boundedTextGeneration: true }),
    capabilities: Object.freeze({ jsonSchema: false, streaming: false, tools: false, images: false, cancellation: true, usage: false }),
    create: ({ env, timeoutMs, streaming = false, includeStreamUsage = false }) => {
      if (streaming || includeStreamUsage) {
        throw providerEndpointError(
          'ERR_VIRGOSCORPIO_HUB_AI_CONFIG',
          'Gemini GenerateContent streaming is not supported by this adapter.'
        );
      }
      return createGeminiGenerateContentProvider({
        apiKey: env.GEMINI_GENERATE_CONTENT_API_KEY,
        baseUrl: env.GEMINI_GENERATE_CONTENT_BASE_URL,
        model: env.GEMINI_GENERATE_CONTENT_MODEL,
        timeoutMs
      });
    }
  })
});

const DEFAULT_PROVIDER_ORIGINS = Object.freeze({
  'openai-responses': Object.freeze(['https://api.openai.com']),
  anthropic: Object.freeze(['https://api.anthropic.com']),
  gemini: Object.freeze(['https://generativelanguage.googleapis.com']),
  cohere: Object.freeze(['https://api.cohere.com']),
  'gemini-generate-content': Object.freeze(['https://aiplatform.googleapis.com'])
});

function providerEndpointError(code, message) {
  return Object.assign(new Error(message), { code, statusCode: 500 });
}

function resolveProviderBaseUrl(provider, env) {
  switch (provider) {
    case 'openai-responses': return env.OPENAI_BASE_URL || 'https://api.openai.com/v1';
    case 'openai-compatible': return env.AI_BASE_URL;
    case 'anthropic': return env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com/v1';
    case 'gemini': return env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta';
    case 'cohere': return env.COHERE_BASE_URL || 'https://api.cohere.com/v2';
    case 'bedrock-converse': return env.BEDROCK_BASE_URL;
    case 'gemini-generate-content': return env.GEMINI_GENERATE_CONTENT_BASE_URL;
    default: return undefined;
  }
}

/**
 * Parse exact endpoint origins approved by deployment configuration.
 * Wildcards, paths, credentials, queries, and fragments are intentionally
 * unsupported so an entry cannot silently authorize sibling hosts or routes.
 */
function parseProviderEndpointAllowlist(env) {
  const raw = env.AI_PROVIDER_ENDPOINT_ALLOWLIST;
  if (raw === undefined || raw === null || raw === '') return new Set();
  if (typeof raw !== 'string' || raw.length > 4096) {
    throw providerEndpointError(
      'ERR_VIRGOSCORPIO_HUB_AI_ENDPOINT_ALLOWLIST_INVALID',
      'AI_PROVIDER_ENDPOINT_ALLOWLIST must be a bounded comma-separated list of exact HTTP(S) origins.'
    );
  }
  const entries = raw.split(',').map(value => value.trim()).filter(Boolean);
  if (entries.length > 64) {
    throw providerEndpointError(
      'ERR_VIRGOSCORPIO_HUB_AI_ENDPOINT_ALLOWLIST_INVALID',
      'AI_PROVIDER_ENDPOINT_ALLOWLIST contains too many origins.'
    );
  }
  const origins = new Set();
  for (const entry of entries) {
    let parsed;
    try { parsed = new URL(entry); } catch {
      throw providerEndpointError(
        'ERR_VIRGOSCORPIO_HUB_AI_ENDPOINT_ALLOWLIST_INVALID',
        'AI_PROVIDER_ENDPOINT_ALLOWLIST entries must be exact HTTP(S) origins.'
      );
    }
    if (!['https:', 'http:'].includes(parsed.protocol) || !parsed.hostname ||
        parsed.username || parsed.password || parsed.hostname.includes('*') || parsed.pathname !== '/' ||
        parsed.search || parsed.hash || parsed.origin === 'null' || origins.has(parsed.origin)) {
      throw providerEndpointError(
        'ERR_VIRGOSCORPIO_HUB_AI_ENDPOINT_ALLOWLIST_INVALID',
        'AI_PROVIDER_ENDPOINT_ALLOWLIST entries must be unique exact HTTP(S) origins without paths or credentials.'
      );
    }
    origins.add(parsed.origin);
  }
  return origins;
}

/**
 * Built-in public provider origins and loopback model hosts are allowed
 * without an additional entry. Every other deployment endpoint must match an
 * exact origin in AI_PROVIDER_ENDPOINT_ALLOWLIST.
 */
function providerHasCredential(provider, env) {
  switch (provider) {
    case 'openai-responses': return Boolean(env.OPENAI_API_KEY || env.AI_API_KEY);
    case 'openai-compatible': return Boolean(env.AI_API_KEY);
    case 'anthropic': return Boolean(env.ANTHROPIC_API_KEY || env.AI_API_KEY);
    case 'gemini': return Boolean(env.GEMINI_API_KEY || env.AI_API_KEY);
    case 'cohere': return Boolean(env.COHERE_API_KEY || env.AI_API_KEY);
    case 'bedrock-converse': return Boolean(env.BEDROCK_API_KEY);
    case 'gemini-generate-content': return Boolean(env.GEMINI_GENERATE_CONTENT_API_KEY);
    default: return false;
  }
}

function assertProviderEndpointAllowed(provider, baseUrl, env) {
  if (!baseUrl) return;
  let endpoint;
  try { endpoint = new URL(baseUrl); } catch {
    throw providerEndpointError(
      'ERR_VIRGOSCORPIO_HUB_AI_ENDPOINT_INVALID',
      'AI provider endpoint must be an absolute HTTP(S) URL.'
    );
  }
  if (!['https:', 'http:'].includes(endpoint.protocol) || !endpoint.hostname ||
      endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
    throw providerEndpointError(
      'ERR_VIRGOSCORPIO_HUB_AI_ENDPOINT_INVALID',
      'AI provider endpoint must be an HTTP(S) URL without embedded credentials, query, or fragment.'
    );
  }
  const allowlist = parseProviderEndpointAllowlist(env);
  // Apply the shared credential-aware TLS rule during startup, not only when
  // the first request reaches the transport layer.
  assertSafeProviderUrl(baseUrl, providerHasCredential(provider, env)
    ? { authorization: 'configured-provider-credential' }
    : {});
  if (isLoopbackHost(endpoint.hostname) ||
      (DEFAULT_PROVIDER_ORIGINS[provider] || []).includes(endpoint.origin)) return;
  if (!allowlist.has(endpoint.origin)) {
    throw providerEndpointError(
      'ERR_VIRGOSCORPIO_HUB_AI_ENDPOINT_NOT_ALLOWED',
      'Custom AI provider endpoint origin is not present in AI_PROVIDER_ENDPOINT_ALLOWLIST.'
    );
  }
}

function listAIProviderAdapters() {
  return Object.entries(ADAPTERS).map(([id, adapter]) => Object.freeze({
    id,
    contractVersion: ADAPTER_CONTRACT_VERSION,
    protocol: adapter.protocol,
    operationSemanticsVersion: PROVIDER_OPERATION_SEMANTICS_VERSION,
    operationSemantics: validateProviderOperationSemantics(adapter.operationSemantics),
    capabilities: adapter.capabilities,
    budgetCapabilities: adapter.budgetCapabilities,
    metadataCapabilities: Object.freeze({ usage: adapter.usageMetadata === true })
  }));
}

function parseOptionalBooleanEnvironmentFlag(env, name) {
  const value = env[name];
  if (value === undefined) return false;
  if (value === 'true') return true;
  if (value === 'false') return false;
  throw providerEndpointError(
    'ERR_VIRGOSCORPIO_HUB_AI_CONFIG',
    `${name} must be exactly the string "true" or "false".`
  );
}

function createAIProviderFromEnv(env = process.env, adapterOptions = {}) {
  const provider = String(env.AI_PROVIDER || 'mock').trim().toLowerCase();
  const adapter = ADAPTERS[provider];
  if (!adapter) {
    throw Object.assign(new Error(`Unsupported AI_PROVIDER: ${provider}`), {
      code: 'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_UNKNOWN'
    });
  }
  const responsesJsonSchema = provider === 'openai-responses'
    ? parseOptionalBooleanEnvironmentFlag(env, 'AI_USE_JSON_SCHEMA')
    : false;
  const responsesStrict = provider === 'openai-responses'
    ? parseOptionalBooleanEnvironmentFlag(env, 'AI_USE_STRICT_JSON_SCHEMA')
    : false;
  const timeoutMs = boundedInt(env.AI_TIMEOUT_MS, 30_000, 1_000, 180_000, 'AI_TIMEOUT_MS');
  if (env.AI_PROVIDER_USAGE_ENABLED !== undefined &&
      !['true', 'false'].includes(env.AI_PROVIDER_USAGE_ENABLED)) {
    throw providerEndpointError('ERR_VIRGOSCORPIO_HUB_AI_USAGE_CONFIG',
      'AI_PROVIDER_USAGE_ENABLED must be true or false.');
  }
  const usageRequiredByCatalog = env.AI_PROVIDER_PRICING_REQUIRED === 'true' ||
    Boolean(env.AI_PROVIDER_PRICING_JSON) || env.AI_PROVIDER_BUDGET_REQUIRED === 'true' ||
    Boolean(env.AI_PROVIDER_BUDGET_JSON);
  if (env.AI_PROVIDER_USAGE_ENABLED === 'false' && usageRequiredByCatalog) {
    throw providerEndpointError('ERR_VIRGOSCORPIO_HUB_AI_USAGE_CONFIG',
      'Provider-reported usage cannot be disabled while pricing or budget catalogs are configured.');
  }
  const usageEnabled = adapter.usageMetadata === true &&
    (env.AI_PROVIDER_USAGE_ENABLED === 'true' || usageRequiredByCatalog);
  const baseUrl = provider === 'mock' ? undefined : resolveProviderBaseUrl(provider, env);
  if (provider !== 'mock') assertProviderEndpointAllowed(provider, baseUrl, env);
  const endpointBaseUrl = baseUrl ? new URL(baseUrl).toString() : null;
  const instance = adapter.create({
    env, timeoutMs,
    streaming: adapterOptions?.streaming === true,
    includeStreamUsage: adapterOptions?.includeStreamUsage === true,
    jsonSchemaStreaming: adapterOptions?.jsonSchemaStreaming === true,
    includeResponseFormat: adapterOptions?.includeResponseFormat !== false,
    includeTemperature: adapterOptions?.includeTemperature !== false,
    jsonSchema: provider === 'cohere' && adapterOptions?.jsonSchema === true,
    responsesJsonSchema,
    responsesStrict
  });
  if (!instance || typeof instance.generate !== 'function' ||
      typeof instance.name !== 'string' || typeof instance.model !== 'string') {
    throw Object.assign(new Error(`AI adapter ${provider} violates contract v${ADAPTER_CONTRACT_VERSION}.`), {
      code: 'ERR_VIRGOSCORPIO_HUB_AI_ADAPTER_CONTRACT'
    });
  }
  return Object.freeze({
    ...instance,
    protocol: adapter.protocol,
    ...(endpointBaseUrl ? { endpointBaseUrl } : {}),
    contractVersion: ADAPTER_CONTRACT_VERSION,
    operationSemanticsVersion: PROVIDER_OPERATION_SEMANTICS_VERSION,
    operationSemantics: validateProviderOperationSemantics(adapter.operationSemantics),
    capabilities: Object.freeze({ ...adapter.capabilities, usage: usageEnabled }),
    budgetCapabilities: adapter.budgetCapabilities,
    metadataCapabilities: Object.freeze({ usage: adapter.usageMetadata === true })
  });
}

/**
 * Construct one explicitly selected deployment profile.
 * credentialEnv is a reference to a secret injected by the deployment; the
 * profile itself never carries credential material.
 */
function createAIProviderFromProfile(profile, env = process.env) {
  const fail = message => Object.assign(new Error(message), {
    code: 'ERR_VIRGOSCORPIO_HUB_AI_PROFILE_CONFIG',
    statusCode: 500
  });
  if (!profile || typeof profile !== 'object' || Array.isArray(profile) ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(profile))) {
    throw fail('AI provider profile must be an object.');
  }
  const maxModelLength = profile?.adapter === 'bedrock-converse' ? 2048 : 200;
  const allowed = new Set(['id', 'adapter', 'model', 'baseUrl', 'credentialEnv', 'authMode', 'accountRef', 'capabilities', 'requestOptions', 'healthProbe']);
  if (Object.keys(profile).some(key => !allowed.has(key)) ||
      typeof profile.id !== 'string' || !/^[a-z][a-z0-9-]{0,62}$/.test(profile.id) ||
      typeof profile.adapter !== 'string' || !Object.hasOwn(ADAPTERS, profile.adapter) ||
      typeof profile.model !== 'string' || profile.model.length < 1 || profile.model.length > maxModelLength ||
      /[\r\n\u0000-\u001f]/.test(profile.model) ||
      (profile.credentialEnv !== undefined &&
        (typeof profile.credentialEnv !== 'string' || profile.credentialEnv === 'AI_PROVIDER_ENDPOINT_ALLOWLIST' ||
          !/^[A-Z][A-Z0-9_]{0,127}$/.test(profile.credentialEnv)))) {
    throw fail('AI provider profile does not match the supported deployment profile contract.');
  }
  if (profile.accountRef !== undefined &&
      (profile.adapter === 'mock' || !isValidAIProviderAccountRef(profile.accountRef))) {
    throw fail('AI provider profile accountRef must be a bounded non-secret account-scope identifier.');
  }
  if (profile.authMode !== undefined && !['bearer', 'api-key'].includes(profile.authMode)) {
    throw fail('AI provider profile authMode must be bearer or api-key.');
  }
  if (profile.authMode !== undefined && profile.adapter !== 'openai-compatible') {
    throw fail('Profile-controlled authMode is supported only by the OpenAI-compatible adapter.');
  }
  if (profile.authMode === 'api-key' && !profile.credentialEnv) {
    throw fail('The api-key authMode requires a credentialEnv reference.');
  }
  if (profile.capabilities !== undefined && (!profile.capabilities || typeof profile.capabilities !== 'object' || Array.isArray(profile.capabilities) ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(profile.capabilities)) ||
      Object.keys(profile.capabilities).some(key => !['usage', 'jsonSchema', 'responsesStrict', 'streaming', 'jsonSchemaStreaming'].includes(key)) ||
      (profile.capabilities.usage !== undefined && typeof profile.capabilities.usage !== 'boolean') ||
      (profile.capabilities.jsonSchema !== undefined && typeof profile.capabilities.jsonSchema !== 'boolean') ||
      (profile.capabilities.responsesStrict !== undefined && typeof profile.capabilities.responsesStrict !== 'boolean') ||
      (profile.capabilities.streaming !== undefined && typeof profile.capabilities.streaming !== 'boolean') ||
      (profile.capabilities.jsonSchemaStreaming !== undefined && typeof profile.capabilities.jsonSchemaStreaming !== 'boolean'))) {
    throw fail('AI provider profile capabilities may contain only supported boolean declarations.');
  }
  if (profile.capabilities?.streaming === true && ['mock', 'cohere', 'bedrock-converse', 'gemini-generate-content'].includes(profile.adapter)) {
    throw fail('The selected adapter does not support streaming.');
  }
  if (profile.capabilities?.jsonSchema !== undefined && !['openai-responses', 'openai-compatible', 'cohere'].includes(profile.adapter)) {
    throw fail('Profile-controlled JSON Schema mode is supported only by the OpenAI Responses, OpenAI-compatible and Cohere Chat v2 adapters.');
  }
  if (profile.capabilities?.responsesStrict !== undefined && profile.adapter !== 'openai-responses') {
    throw fail('Profile-controlled responsesStrict is supported only by the OpenAI Responses adapter.');
  }
  if (profile.capabilities?.responsesStrict === true && profile.capabilities?.jsonSchema !== true) {
    throw fail('responsesStrict requires JSON Schema mode to be explicitly enabled.');
  }
  if (profile.capabilities?.jsonSchemaStreaming !== undefined && profile.adapter !== 'openai-compatible') {
    throw fail('Profile-controlled jsonSchemaStreaming is supported only by the OpenAI-compatible adapter.');
  }
  if (profile.capabilities?.jsonSchemaStreaming === true &&
      (profile.capabilities?.jsonSchema !== true || profile.capabilities?.streaming !== true)) {
    throw fail('jsonSchemaStreaming requires both jsonSchema and streaming to be explicitly enabled.');
  }
  const requestOptions = parseAIProviderRequestOptions(profile.requestOptions, {
    adapter: profile.adapter,
    capabilities: profile.capabilities
  });
  if (profile.capabilities?.usage === true && ADAPTERS[profile.adapter].usageMetadata !== true) {
    throw fail('The selected adapter does not expose a supported usage metadata normalizer.');
  }
  if (!env || typeof env !== 'object' || Array.isArray(env)) {
    throw fail('AI provider profile environment must be an object.');
  }
  if (profile.adapter === 'bedrock-converse' && (typeof profile.baseUrl !== 'string' || !profile.baseUrl)) {
    throw fail('Bedrock Converse profiles require an explicit regional Runtime baseUrl.');
  }
  if (profile.adapter === 'gemini-generate-content' && (typeof profile.baseUrl !== 'string' || !profile.baseUrl)) {
    throw fail('Gemini GenerateContent profiles require the explicit Express Mode baseUrl.');
  }
  if (profile.adapter === 'mock' &&
      (profile.baseUrl !== undefined || profile.credentialEnv !== undefined)) {
    throw fail('Mock profiles cannot declare a provider endpoint or credential reference.');
  }
  if (['openai-responses', 'anthropic', 'gemini', 'cohere', 'bedrock-converse', 'gemini-generate-content'].includes(profile.adapter) && !profile.credentialEnv) {
    throw fail('Native provider profiles require a credential environment reference.');
  }
  const secret = profile.credentialEnv ? env[profile.credentialEnv] : undefined;
  if (profile.credentialEnv && (typeof secret !== 'string' || secret.length === 0)) {
    throw fail('The configured provider credential reference is not available in the worker environment.');
  }
  if (profile.baseUrl !== undefined) {
    if (typeof profile.baseUrl !== 'string' || profile.baseUrl.length > 2048) {
      throw fail('AI provider profile baseUrl must be a bounded URL.');
    }
    let endpoint;
    try { endpoint = new URL(profile.baseUrl); } catch {
      throw fail('AI provider profile baseUrl must be an absolute HTTP(S) URL.');
    }
    if (!['https:', 'http:'].includes(endpoint.protocol) || !endpoint.hostname ||
        endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
      throw fail('AI provider profile baseUrl must be an HTTP(S) URL without embedded credentials, query, or fragment.');
    }
    if (profile.adapter === 'gemini-generate-content' &&
        (endpoint.protocol !== 'https:' || endpoint.hostname.toLowerCase() !== 'aiplatform.googleapis.com' ||
          endpoint.port || !['/v1', '/v1/'].includes(endpoint.pathname))) {
      throw fail('Gemini GenerateContent baseUrl must be the Express Mode HTTPS endpoint aiplatform.googleapis.com/v1.');
    }
  }
  parseAIProviderHealthProbe(profile.healthProbe, {
    adapter: profile.adapter,
    baseUrl: profile.baseUrl
  });
  // Do not inherit a legacy generic credential when a profile intentionally
  // omits a credential reference. Each profile owns its exact secret binding.
  const scopedEnv = { ...env, AI_PROVIDER: profile.adapter, AI_API_KEY: '' };
  const assign = (key, value) => { scopedEnv[key] = value; };
  const responsesJsonSchemaEnabled = profile.adapter === 'openai-responses' && profile.capabilities?.jsonSchema === true;
  const responsesStrictEnabled = profile.adapter === 'openai-responses' &&
    (profile.capabilities?.responsesStrict === undefined
      ? responsesJsonSchemaEnabled
      : profile.capabilities.responsesStrict === true);
  switch (profile.adapter) {
    case 'mock':
      assign('AI_MODEL', profile.model);
      break;
    case 'openai-responses':
      assign('OPENAI_API_KEY', secret || '');
      assign('OPENAI_MODEL', profile.model);
      assign('OPENAI_BASE_URL', profile.baseUrl);
      assign('AI_USE_JSON_SCHEMA', responsesJsonSchemaEnabled ? 'true' : 'false');
      assign('AI_USE_STRICT_JSON_SCHEMA', responsesStrictEnabled ? 'true' : 'false');
      break;
    case 'openai-compatible':
      assign('AI_API_KEY', secret || '');
      assign('AI_MODEL', profile.model);
      assign('AI_BASE_URL', profile.baseUrl);
      assign('OPENAI_COMPATIBLE_STRICT_JSON_SCHEMA', profile.capabilities?.jsonSchema === true ? 'true' : 'false');
      assign('OPENAI_COMPATIBLE_AUTH_MODE', profile.authMode || 'bearer');
      break;
    case 'anthropic':
      assign('ANTHROPIC_API_KEY', secret || '');
      assign('ANTHROPIC_MODEL', profile.model);
      assign('ANTHROPIC_BASE_URL', profile.baseUrl);
      break;
    case 'gemini':
      assign('GEMINI_API_KEY', secret || '');
      assign('GEMINI_MODEL', profile.model);
      assign('GEMINI_BASE_URL', profile.baseUrl);
      break;
    case 'cohere':
      assign('COHERE_API_KEY', secret || '');
      assign('COHERE_MODEL', profile.model);
      assign('COHERE_BASE_URL', profile.baseUrl);
      break;
    case 'bedrock-converse':
      assign('BEDROCK_API_KEY', secret || '');
      assign('BEDROCK_MODEL', profile.model);
      assign('BEDROCK_BASE_URL', profile.baseUrl);
      break;
    case 'gemini-generate-content':
      assign('GEMINI_GENERATE_CONTENT_API_KEY', secret || '');
      assign('GEMINI_GENERATE_CONTENT_MODEL', profile.model);
      assign('GEMINI_GENERATE_CONTENT_BASE_URL', profile.baseUrl);
      break;
    default:
      throw fail('AI provider profile adapter is not supported.');
  }
  const provider = createAIProviderFromEnv(scopedEnv, {
    streaming: profile.capabilities?.streaming === true,
    includeStreamUsage: profile.capabilities?.streaming === true && profile.capabilities?.usage === true,
    jsonSchemaStreaming: profile.adapter === 'openai-compatible' && profile.capabilities?.jsonSchemaStreaming === true,
    includeResponseFormat: profile.adapter !== 'openai-compatible' || requestOptions?.includeResponseFormat !== false,
    includeTemperature: profile.adapter !== 'openai-compatible' || requestOptions?.includeTemperature !== false,
    jsonSchema: profile.adapter === 'cohere' && profile.capabilities?.jsonSchema === true
  });
  const usageEnabled = profile.capabilities?.usage === true;
  const capabilities = { ...provider.capabilities, usage: usageEnabled };
  if (['openai-responses', 'openai-compatible', 'cohere'].includes(profile.adapter)) capabilities.jsonSchema = profile.capabilities?.jsonSchema === true;
  if (profile.adapter === 'openai-responses') capabilities.responsesStrict = responsesStrictEnabled;
  if (profile.adapter === 'openai-compatible') capabilities.jsonSchemaStreaming = profile.capabilities?.jsonSchemaStreaming === true;
  capabilities.streaming = profile.capabilities?.streaming === true;
  return Object.freeze({
    ...provider,
    profileId: profile.id,
    ...(requestOptions ? { requestOptions } : {}),
    capabilities: Object.freeze(capabilities)
  });
}

module.exports = {
  ADAPTER_CONTRACT_VERSION,
  PROVIDER_OPERATION_SEMANTICS_VERSION,
  listAIProviderAdapters,
  createAIProviderFromEnv,
  createAIProviderFromProfile
};
