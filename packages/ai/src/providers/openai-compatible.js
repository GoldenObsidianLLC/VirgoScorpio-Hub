'use strict';

const {
  postJson, trimBaseUrl, assertSafeProviderUrl, assertProviderModel,
  normalizeChatCompletionUsage
} = require('./utils');

function credentialHeaders(apiKey, authMode) {
  if (!apiKey) return {};
  return authMode === 'api-key' ? { 'api-key': apiKey } : { authorization: `Bearer ${apiKey}` };
}

function assertSafeBaseUrl(baseUrl, headers) {
  assertSafeProviderUrl(baseUrl, headers);
}

function createOpenAICompatibleProvider({ apiKey = '', baseUrl, model, timeoutMs = 30_000, useStrictJsonSchema = false, authMode = 'bearer', fetchImpl } = {}) {
  if (!baseUrl) throw Object.assign(new Error('AI_BASE_URL is required for openai-compatible.'), { code: 'ERR_VIRGOSCORPIO_HUB_AI_NOT_CONFIGURED' });
  model = assertProviderModel(model, 'AI_MODEL');
  if (!['bearer', 'api-key'].includes(authMode)) {
    throw Object.assign(new Error('OpenAI-compatible authMode must be bearer or api-key.'), { code: 'ERR_VIRGOSCORPIO_HUB_AI_CONFIG', statusCode: 500 });
  }
  const headers = credentialHeaders(apiKey, authMode);
  assertSafeBaseUrl(baseUrl, headers);
  async function generateWithMetadata({ system, input, schemaName, schema, maxOutputTokens = 6000, signal } = {}) {
    const body = {
      model,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: input }
      ],
      max_tokens: maxOutputTokens,
      temperature: 0.2
    };
    if (schema) {
      body.response_format = useStrictJsonSchema
        ? { type: 'json_schema', json_schema: { name: schemaName, strict: true, schema } }
        : { type: 'json_object' };
    }
    const result = await postJson(`${trimBaseUrl(baseUrl)}/chat/completions`, headers, body, timeoutMs, { signal, fetchImpl });
    const content = result.choices?.[0]?.message?.content;
    let text;
    if (typeof content === 'string') text = content;
    else if (Array.isArray(content)) text = content.map(part => typeof part.text === 'string' ? part.text : '').join('\n');
    else throw Object.assign(new Error('OpenAI-compatible endpoint returned no text output.'), { code: 'ERR_VIRGOSCORPIO_HUB_AI_EMPTY_OUTPUT' });
    return Object.freeze({ text, usage: normalizeChatCompletionUsage(result.usage) });
  }
  return Object.freeze({
    name: 'openai-compatible', model,
    async generate(input) { return (await generateWithMetadata(input)).text; },
    generateWithMetadata
  });
}

module.exports = { createOpenAICompatibleProvider };
