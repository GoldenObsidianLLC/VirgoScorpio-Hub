'use strict';

const {
  postJson, trimBaseUrl, makeOutputInstruction, assertProviderModel,
  normalizeAnthropicUsage
} = require('./utils');

function createAnthropicProvider({ apiKey, baseUrl = 'https://api.anthropic.com/v1', model, timeoutMs = 30_000, fetchImpl } = {}) {
  model = assertProviderModel(model, 'ANTHROPIC_MODEL');
  if (!apiKey) throw Object.assign(new Error('ANTHROPIC_API_KEY is required for anthropic.'), { code: 'ERR_VIRGOSCORPIO_HUB_AI_NOT_CONFIGURED' });
  async function generateWithMetadata({ system, input, schemaName, schema, maxOutputTokens = 6000, signal } = {}) {
    const result = await postJson(`${trimBaseUrl(baseUrl)}/messages`, {
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01'
    }, {
      model,
      max_tokens: maxOutputTokens,
      system: `${system}\n\n${schema ? makeOutputInstruction(schemaName, schema) : 'Return only the requested result.'}`,
      messages: [{ role: 'user', content: [{ type: 'text', text: input }] }]
    }, timeoutMs, { signal, fetchImpl });
    const text = (result.content || []).filter(part => part.type === 'text').map(part => part.text).join('\n');
    if (!text) throw Object.assign(new Error('Anthropic returned no text output.'), { code: 'ERR_VIRGOSCORPIO_HUB_AI_EMPTY_OUTPUT' });
    return Object.freeze({ text, usage: normalizeAnthropicUsage(result.usage) });
  }
  return Object.freeze({
    name: 'anthropic', model,
    async generate(input) { return (await generateWithMetadata(input)).text; },
    generateWithMetadata
  });
}

module.exports = { createAnthropicProvider };
