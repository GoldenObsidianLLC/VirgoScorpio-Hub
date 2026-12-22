'use strict';

const { createOpenAIResponsesProvider } = require('./providers/openai-responses');
const { createOpenAICompatibleProvider } = require('./providers/openai-compatible');
const { createAnthropicProvider } = require('./providers/anthropic');
const { createGeminiProvider } = require('./providers/gemini');
const { createMockProvider } = require('./providers/mock');
const { boundedInt } = require('./config');

const ADAPTER_CONTRACT_VERSION = 1;

const ADAPTERS = Object.freeze({
  mock: Object.freeze({
    protocol: 'local-mock',
    capabilities: Object.freeze({ jsonSchema: false, streaming: false, tools: false, images: false, cancellation: true, usage: false }),
    create: () => createMockProvider()
  }),
  'openai-responses': Object.freeze({
    protocol: 'openai-responses',
    capabilities: Object.freeze({ jsonSchema: 'configured', streaming: false, tools: false, images: false, cancellation: true, usage: false }),
    create: ({ env, timeoutMs }) => createOpenAIResponsesProvider({
      apiKey: env.OPENAI_API_KEY || env.AI_API_KEY,
      baseUrl: env.OPENAI_BASE_URL || 'https://api.openai.com/v1',
      model: env.OPENAI_MODEL || env.AI_MODEL || 'gpt-6-astra',
      timeoutMs,
      strictJsonSchema: env.AI_USE_STRICT_JSON_SCHEMA !== 'false'
    })
  }),
  'openai-compatible': Object.freeze({
    protocol: 'openai-chat-completions',
    capabilities: Object.freeze({ jsonSchema: 'endpoint-dependent', streaming: false, tools: false, images: false, cancellation: true, usage: false }),
    create: ({ env, timeoutMs }) => createOpenAICompatibleProvider({
      apiKey: env.AI_API_KEY,
      baseUrl: env.AI_BASE_URL,
      model: env.AI_MODEL,
      timeoutMs,
      useStrictJsonSchema: env.OPENAI_COMPATIBLE_STRICT_JSON_SCHEMA === 'true'
    })
  }),
  anthropic: Object.freeze({
    protocol: 'anthropic-messages',
    capabilities: Object.freeze({ jsonSchema: false, streaming: false, tools: false, images: false, cancellation: true, usage: false }),
    create: ({ env, timeoutMs }) => createAnthropicProvider({
      apiKey: env.ANTHROPIC_API_KEY || env.AI_API_KEY,
      baseUrl: env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com/v1',
      model: env.ANTHROPIC_MODEL || env.AI_MODEL || 'claude-sonnet-5',
      timeoutMs
    })
  }),
  gemini: Object.freeze({
    protocol: 'gemini-interactions',
    capabilities: Object.freeze({ jsonSchema: true, streaming: false, tools: false, images: false, cancellation: true, usage: false }),
    create: ({ env, timeoutMs }) => createGeminiProvider({
      apiKey: env.GEMINI_API_KEY || env.AI_API_KEY,
      baseUrl: env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta',
      model: env.GEMINI_MODEL || env.AI_MODEL || 'gemini-4-argon',
      timeoutMs
    })
  })
});

function listAIProviderAdapters() {
  return Object.entries(ADAPTERS).map(([id, adapter]) => Object.freeze({
    id,
    contractVersion: ADAPTER_CONTRACT_VERSION,
    protocol: adapter.protocol,
    capabilities: adapter.capabilities
  }));
}

function createAIProviderFromEnv(env = process.env) {
  const provider = String(env.AI_PROVIDER || 'mock').trim().toLowerCase();
  const adapter = ADAPTERS[provider];
  if (!adapter) {
    throw Object.assign(new Error(`Unsupported AI_PROVIDER: ${provider}`), {
      code: 'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_UNKNOWN'
    });
  }
  const timeoutMs = boundedInt(env.AI_TIMEOUT_MS, 30_000, 1_000, 180_000, 'AI_TIMEOUT_MS');
  const instance = adapter.create({ env, timeoutMs });
  if (!instance || typeof instance.generate !== 'function' ||
      typeof instance.name !== 'string' || typeof instance.model !== 'string') {
    throw Object.assign(new Error(`AI adapter ${provider} violates contract v${ADAPTER_CONTRACT_VERSION}.`), {
      code: 'ERR_VIRGOSCORPIO_HUB_AI_ADAPTER_CONTRACT'
    });
  }
  return Object.freeze({
    ...instance,
    contractVersion: ADAPTER_CONTRACT_VERSION,
    capabilities: adapter.capabilities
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
  const allowed = new Set(['id', 'adapter', 'model', 'baseUrl', 'credentialEnv']);
  if (Object.keys(profile).some(key => !allowed.has(key)) ||
      typeof profile.id !== 'string' || !/^[a-z][a-z0-9-]{0,62}$/.test(profile.id) ||
      typeof profile.adapter !== 'string' || !Object.hasOwn(ADAPTERS, profile.adapter) ||
      typeof profile.model !== 'string' || profile.model.length < 1 || profile.model.length > 200 ||
      /[\r\n\u0000-\u001f]/.test(profile.model) ||
      (profile.credentialEnv !== undefined &&
        (typeof profile.credentialEnv !== 'string' || !/^[A-Z][A-Z0-9_]{0,127}$/.test(profile.credentialEnv)))) {
    throw fail('AI provider profile does not match the supported deployment profile contract.');
  }
  if (!env || typeof env !== 'object' || Array.isArray(env)) {
    throw fail('AI provider profile environment must be an object.');
  }
  if (profile.adapter === 'mock' &&
      (profile.baseUrl !== undefined || profile.credentialEnv !== undefined)) {
    throw fail('Mock profiles cannot declare a provider endpoint or credential reference.');
  }
  if (['openai-responses', 'anthropic', 'gemini'].includes(profile.adapter) && !profile.credentialEnv) {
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
  }
  // Do not inherit a legacy generic credential when a profile intentionally
  // omits a credential reference. Each profile owns its exact secret binding.
  const scopedEnv = { ...env, AI_PROVIDER: profile.adapter, AI_API_KEY: '' };
  const assign = (key, value) => { scopedEnv[key] = value; };
  switch (profile.adapter) {
    case 'mock':
      assign('AI_MODEL', profile.model);
      break;
    case 'openai-responses':
      assign('OPENAI_API_KEY', secret || '');
      assign('OPENAI_MODEL', profile.model);
      assign('OPENAI_BASE_URL', profile.baseUrl);
      break;
    case 'openai-compatible':
      assign('AI_API_KEY', secret || '');
      assign('AI_MODEL', profile.model);
      assign('AI_BASE_URL', profile.baseUrl);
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
    default:
      throw fail('AI provider profile adapter is not supported.');
  }
  const provider = createAIProviderFromEnv(scopedEnv);
  return Object.freeze({ ...provider, profileId: profile.id });
}

module.exports = {
  ADAPTER_CONTRACT_VERSION,
  listAIProviderAdapters,
  createAIProviderFromEnv,
  createAIProviderFromProfile
};
