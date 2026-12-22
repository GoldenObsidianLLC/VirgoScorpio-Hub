'use strict';

const { postJson, trimBaseUrl, assertProviderModel, normalizeResponsesUsage } = require('./utils');

function createOpenAIResponsesProvider({ apiKey, baseUrl = 'https://api.openai.com/v1', model, timeoutMs = 30_000, strictJsonSchema = true, fetchImpl } = {}) {
  model = assertProviderModel(model, 'OPENAI_MODEL');
  if (!apiKey) throw Object.assign(new Error('OPENAI_API_KEY is required for openai-responses.'), { code: 'ERR_VIRGOSCORPIO_HUB_AI_NOT_CONFIGURED' });
  async function generateWithMetadata({ system, input, schemaName, schema, maxOutputTokens = 6000, signal } = {}) {
    const textFormat = { format: { type: 'text' } };
    if (schema && strictJsonSchema) textFormat.format = { type: 'json_schema', name: schemaName, strict: true, schema };
    const result = await postJson(
      `${trimBaseUrl(baseUrl)}/responses`,
      { authorization: `Bearer ${apiKey}` },
      {
        model,
        store: false,
        input: [
          { role: 'system', content: [{ type: 'input_text', text: system }] },
          { role: 'user', content: [{ type: 'input_text', text: input }] }
        ],
        text: textFormat,
        max_output_tokens: maxOutputTokens
      },
      timeoutMs,
      { signal, fetchImpl }
    );
    if (typeof result.output_text === 'string') {
      return Object.freeze({ text: result.output_text, usage: normalizeResponsesUsage(result.usage) });
    }
    const parts = [];
    for (const item of result.output || []) {
      for (const content of item.content || []) {
        if (content.type === 'output_text' && typeof content.text === 'string') parts.push(content.text);
      }
    }
    if (parts.length === 0) throw Object.assign(new Error('OpenAI Responses returned no text output.'), { code: 'ERR_VIRGOSCORPIO_HUB_AI_EMPTY_OUTPUT' });
    return Object.freeze({ text: parts.join('\n'), usage: normalizeResponsesUsage(result.usage) });
  }
  return Object.freeze({
    name: 'openai-responses', model,
    async generate(input) { return (await generateWithMetadata(input)).text; },
    generateWithMetadata
  });
}

module.exports = { createOpenAIResponsesProvider };
