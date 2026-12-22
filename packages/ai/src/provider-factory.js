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

module.exports = { ADAPTER_CONTRACT_VERSION, listAIProviderAdapters, createAIProviderFromEnv };
