'use strict';

const {
  postJson, postEventStream, trimBaseUrl, assertSafeProviderUrl, assertProviderModel,
  normalizeChatCompletionUsage
} = require('./utils');

function credentialHeaders(apiKey, authMode) {
  if (!apiKey) return {};
  return authMode === 'api-key' ? { 'api-key': apiKey } : { authorization: `Bearer ${apiKey}` };
}

function assertSafeBaseUrl(baseUrl, headers) {
  assertSafeProviderUrl(baseUrl, headers);
}

function buildChatCompletionBody({ model, system, input, schemaName, schema, maxOutputTokens = 6000, useStrictJsonSchema = false, stream = false, includeStreamUsage = false, disableProviderFallbacks = false, includeResponseFormat = true, includeTemperature = true } = {}) {
  const body = {
    model,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: input }
    ],
    max_tokens: maxOutputTokens,
    ...(includeTemperature ? { temperature: 0.2 } : {}),
    ...(disableProviderFallbacks ? { provider: { allow_fallbacks: false } } : {}),
    ...(stream ? { stream: true } : {}),
    ...(stream && includeStreamUsage ? { stream_options: { include_usage: true } } : {})
  };
  if (schema && includeResponseFormat) {
    body.response_format = useStrictJsonSchema
      ? { type: 'json_schema', json_schema: { name: schemaName, strict: true, schema } }
      : { type: 'json_object' };
  }
  return body;
}
function createOpenAICompatibleProvider({ apiKey = '', baseUrl, model, timeoutMs = 30_000, useStrictJsonSchema = false, authMode = 'bearer', streaming = false, includeStreamUsage = false, jsonSchemaStreaming = false, includeResponseFormat = true, includeTemperature = true, fetchImpl } = {}) {
  if (!baseUrl) throw Object.assign(new Error('AI_BASE_URL is required for openai-compatible.'), { code: 'ERR_VIRGOSCORPIO_HUB_AI_NOT_CONFIGURED' });
  model = assertProviderModel(model, 'AI_MODEL');
  if (typeof streaming !== 'boolean' || typeof includeStreamUsage !== 'boolean' ||
      typeof useStrictJsonSchema !== 'boolean' || typeof jsonSchemaStreaming !== 'boolean' ||
      typeof includeResponseFormat !== 'boolean' || typeof includeTemperature !== 'boolean' ||
      (includeStreamUsage && !streaming) ||
      (jsonSchemaStreaming && (!streaming || !useStrictJsonSchema)) ||
      (useStrictJsonSchema && !includeResponseFormat)) {
    throw Object.assign(new Error('OpenAI-compatible request options must be booleans; usage requires streaming, jsonSchemaStreaming requires strict JSON Schema streaming, and strict JSON Schema requires response-format emission.'), {
      code: 'ERR_VIRGOSCORPIO_HUB_AI_CONFIG', statusCode: 500
    });
  }
  if (!['bearer', 'api-key'].includes(authMode)) {
    throw Object.assign(new Error('OpenAI-compatible authMode must be bearer or api-key.'), { code: 'ERR_VIRGOSCORPIO_HUB_AI_CONFIG', statusCode: 500 });
  }
  const headers = credentialHeaders(apiKey, authMode);
  assertSafeBaseUrl(baseUrl, headers);
  const disableProviderFallbacks = new URL(baseUrl).origin === 'https://openrouter.ai';
  async function generateWithMetadata({ system, input, schemaName, schema, maxOutputTokens = 6000, signal } = {}) {
    const body = buildChatCompletionBody({
      model, system, input, schemaName, schema, maxOutputTokens, useStrictJsonSchema,
      disableProviderFallbacks, includeResponseFormat, includeTemperature
    });
    const result = await postJson(`${trimBaseUrl(baseUrl)}/chat/completions`, headers, body, timeoutMs, { signal, fetchImpl });
    const content = result.choices?.[0]?.message?.content;
    let text;
    if (typeof content === 'string') text = content;
    else if (Array.isArray(content)) text = content.map(part => typeof part.text === 'string' ? part.text : '').join('\n');
    else throw Object.assign(new Error('OpenAI-compatible endpoint returned no text output.'), { code: 'ERR_VIRGOSCORPIO_HUB_AI_EMPTY_OUTPUT' });
    return Object.freeze({ text, usage: normalizeChatCompletionUsage(result.usage) });
  }
  const provider = {
    name: 'openai-compatible', model, strictJsonSchema: useStrictJsonSchema,
    async generate(input) { return (await generateWithMetadata(input)).text; },
    generateWithMetadata
  };
  if (streaming) {
    provider.generateStream = async function* generateStream({ system, input, schemaName, schema, maxOutputTokens = 6000, signal } = {}) {
      if (schema && useStrictJsonSchema && !jsonSchemaStreaming) {
        throw Object.assign(new Error('Strict JSON Schema streaming is not qualified for this provider endpoint and model.'), {
          code: 'ERR_VIRGOSCORPIO_HUB_AI_JSON_SCHEMA_STREAMING_UNAVAILABLE', statusCode: 503
        });
      }
      const body = buildChatCompletionBody({
        model, system, input, schemaName, schema, maxOutputTokens, useStrictJsonSchema,
        stream: true, includeStreamUsage, disableProviderFallbacks, includeResponseFormat, includeTemperature
      });
      let outputChars = 0;
      for await (const event of postEventStream(`${trimBaseUrl(baseUrl)}/chat/completions`, headers, body, timeoutMs, { signal, fetchImpl })) {
        if (!event || typeof event !== 'object' || Array.isArray(event)) {
          throw Object.assign(new Error('AI provider returned an invalid stream event.'), { code: 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_INVALID' });
        }
        if (event.error) {
          throw Object.assign(new Error('AI provider reported a streaming error.'), { code: 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_PROVIDER' });
        }
        if (event.choices !== undefined && (!Array.isArray(event.choices) || event.choices.length > 1)) {
          throw Object.assign(new Error('AI provider returned an unsupported streaming choice shape.'), {
            code: 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_INVALID'
          });
        }
        const choice = event.choices?.[0];
        const delta = choice?.delta;
        if (delta?.tool_calls || delta?.function_call || ['tool_calls', 'function_call'].includes(choice?.finish_reason)) {
          throw Object.assign(new Error('AI provider returned tool-call output, which this adapter contract does not support.'), {
            code: 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_UNSUPPORTED'
          });
        }
        if (choice?.finish_reason === 'length') {
          throw Object.assign(new Error('AI provider ended the stream at its output-token limit.'), {
            code: 'ERR_VIRGOSCORPIO_HUB_AI_OUTPUT_LIMIT'
          });
        }
        if (choice?.finish_reason && !['stop', 'length', 'tool_calls', 'function_call'].includes(choice.finish_reason)) {
          throw Object.assign(new Error('AI provider returned an unsupported streaming finish reason.'), {
            code: 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_UNSUPPORTED'
          });
        }
        const content = delta?.content;
        const text = typeof content === 'string' ? content
          : Array.isArray(content) ? content.map(part => typeof part?.text === 'string' ? part.text : '').join('') : '';
        if (text) {
          outputChars += text.length;
          if (outputChars > 2_000_000) {
            throw Object.assign(new Error('AI provider stream exceeded the output limit.'), { code: 'ERR_VIRGOSCORPIO_HUB_AI_OUTPUT_LIMIT' });
          }
          yield Object.freeze({ type: 'text_delta', text });
        }
        if (includeStreamUsage && event.usage) {
          const usage = normalizeChatCompletionUsage(event.usage);
          if (usage) yield Object.freeze({ type: 'usage', usage });
        }
      }
    };
  }
  return Object.freeze(provider);
}

module.exports = { createOpenAICompatibleProvider };
