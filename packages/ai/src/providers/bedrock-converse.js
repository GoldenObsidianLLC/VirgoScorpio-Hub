'use strict';

const { postJson, assertProviderModel, makeOutputInstruction, normalizeBedrockUsage } = require('./utils');

const MAX_MODEL_ID_LENGTH = 2048;
const MAX_OUTPUT_TOKENS = 100000;
const BEDROCK_RUNTIME_HOST = /^bedrock-runtime(?:-fips)?\.[a-z0-9-]+\.amazonaws\.com(?:\.cn)?$/;

function bedrockError(message, code = 'ERR_VIRGOSCORPIO_HUB_AI_CONFIG', statusCode = 500) {
  return Object.assign(new Error(message), { code, statusCode });
}

function validateBedrockRuntimeBaseUrl(baseUrl) {
  let endpoint;
  try { endpoint = new URL(baseUrl); } catch {
    throw bedrockError('Amazon Bedrock Runtime baseUrl must be an absolute regional HTTPS endpoint.');
  }
  if (endpoint.protocol !== 'https:' ||
      !BEDROCK_RUNTIME_HOST.test(endpoint.hostname.toLowerCase()) ||
      endpoint.username || endpoint.password || endpoint.port ||
      !['', '/'].includes(endpoint.pathname) || endpoint.search || endpoint.hash) {
    throw bedrockError('Amazon Bedrock Converse requires an HTTPS regional bedrock-runtime endpoint.');
  }
  return endpoint;
}

function buildConverseBody({ system, input, schemaName, schema, maxOutputTokens = 6000 } = {}) {
  if (typeof system !== 'string' || typeof input !== 'string') {
    throw bedrockError('Amazon Bedrock Converse requires system and input text.', 'ERR_VIRGOSCORPIO_HUB_AI_INPUT_INVALID', 400);
  }
  if (!Number.isSafeInteger(maxOutputTokens) || maxOutputTokens < 1 || maxOutputTokens > MAX_OUTPUT_TOKENS) {
    throw bedrockError('Amazon Bedrock max output tokens must be a bounded positive integer.');
  }
  if (schema !== undefined && schema !== null &&
      (!schema || typeof schema !== 'object' || Array.isArray(schema))) {
    throw bedrockError('Amazon Bedrock schema instructions must be a JSON object.', 'ERR_VIRGOSCORPIO_HUB_AI_INPUT_INVALID', 400);
  }
  const systemText = schema
    ? system + '\n\n' + makeOutputInstruction(schemaName || 'text_result', schema)
    : system + '\n\nReturn only the requested result.';
  return {
    messages: [{ role: 'user', content: [{ text: input }] }],
    ...(systemText ? { system: [{ text: systemText }] } : {}),
    inferenceConfig: { maxTokens: maxOutputTokens }
  };
}

function extractConverseText(result) {
  if (!result || typeof result !== 'object' || Array.isArray(result)) {
    throw bedrockError('Amazon Bedrock returned an invalid Converse response.', 'ERR_VIRGOSCORPIO_HUB_AI_RESPONSE_INVALID', 502);
  }
  if (result.stopReason === 'max_tokens') {
    throw bedrockError('Amazon Bedrock stopped at its configured output-token limit.', 'ERR_VIRGOSCORPIO_HUB_AI_OUTPUT_LIMIT', 502);
  }
  if (!['end_turn', 'stop_sequence'].includes(result.stopReason)) {
    throw bedrockError('Amazon Bedrock did not complete a supported text-generation response.', 'ERR_VIRGOSCORPIO_HUB_AI_RESPONSE_INCOMPLETE', 502);
  }
  const message = result.output && result.output.message;
  if (!message || typeof message !== 'object' || Array.isArray(message) ||
      message.role !== 'assistant' || !Array.isArray(message.content) || message.content.length === 0) {
    throw bedrockError('Amazon Bedrock returned an invalid assistant message.', 'ERR_VIRGOSCORPIO_HUB_AI_RESPONSE_INVALID', 502);
  }
  const parts = [];
  for (const block of message.content) {
    // Converse content blocks are a union. Accept only text; never silently
    // discard tool, image, document, reasoning or guardrail content.
    if (!block || typeof block !== 'object' || Array.isArray(block) ||
        Object.keys(block).length !== 1 || typeof block.text !== 'string') {
      throw bedrockError('Amazon Bedrock returned an unsupported non-text content block.', 'ERR_VIRGOSCORPIO_HUB_AI_RESPONSE_UNSUPPORTED', 502);
    }
    parts.push(block.text);
  }
  const text = parts.join('\n');
  if (!text.trim()) {
    throw bedrockError('Amazon Bedrock returned empty text output.', 'ERR_VIRGOSCORPIO_HUB_AI_EMPTY_OUTPUT', 502);
  }
  return text;
}

/**
 * Buffered, text-only Amazon Bedrock Runtime Converse adapter.
 * Authentication is limited to a deployment-injected Bedrock API-key Bearer
 * token. SigV4, IAM discovery, refresh, streaming, tools, images and provider-
 * side JSON Schema are intentionally out of scope.
 */
function createBedrockConverseProvider({ apiKey, baseUrl, model, timeoutMs = 30000, fetchImpl } = {}) {
  model = assertProviderModel(model, 'BEDROCK_MODEL', MAX_MODEL_ID_LENGTH);
  if (typeof apiKey !== 'string' || apiKey.length === 0) {
    throw bedrockError('BEDROCK_API_KEY is required for bedrock-converse.', 'ERR_VIRGOSCORPIO_HUB_AI_NOT_CONFIGURED');
  }
  const endpoint = validateBedrockRuntimeBaseUrl(baseUrl);
  const headers = { authorization: 'Bearer ' + apiKey };
  const requestUrl = endpoint.origin + '/model/' + encodeURIComponent(model) + '/converse';

  async function generateWithMetadata(args = {}) {
    const body = buildConverseBody(args);
    const result = await postJson(requestUrl, headers, body, timeoutMs, {
      signal: args.signal,
      fetchImpl
    });
    return Object.freeze({
      text: extractConverseText(result),
      usage: normalizeBedrockUsage(result.usage)
    });
  }

  return Object.freeze({
    name: 'bedrock-converse',
    model,
    capabilities: Object.freeze({
      jsonSchema: false, streaming: false, tools: false, images: false,
      cancellation: true, usage: false
    }),
    async generate(args) {
      return (await generateWithMetadata(args)).text;
    },
    generateWithMetadata
  });
}

module.exports = { createBedrockConverseProvider };
