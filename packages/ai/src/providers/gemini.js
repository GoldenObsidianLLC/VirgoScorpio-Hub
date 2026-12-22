'use strict';

const {
  postJson, trimBaseUrl, assertProviderModel, normalizeGeminiInteractionsUsage
} = require('./utils');

function createGeminiProvider({
  apiKey,
  baseUrl = 'https://generativelanguage.googleapis.com/v1beta',
  model,
  timeoutMs = 30_000,
  fetchImpl
} = {}) {
  model = assertProviderModel(model, 'GEMINI_MODEL');
  if (!apiKey) throw Object.assign(new Error('GEMINI_API_KEY is required for gemini.'), { code: 'ERR_VIRGOSCORPIO_HUB_AI_NOT_CONFIGURED' });

  async function generateWithMetadata({ system, input, schemaName, schema, maxOutputTokens = 6000, signal } = {}) {
    const body = {
      model,
      input,
      system_instruction: system,
      generation_config: { max_output_tokens: maxOutputTokens },
      // VirgoScorpio Hub uses stateless requests; do not persist an Interaction for retrieval.
      store: false
    };
    if (schema) body.response_format = { type: 'text', mime_type: 'application/json', schema };
    const result = await postJson(
      `${trimBaseUrl(baseUrl)}/interactions`,
      { 'x-goog-api-key': apiKey },
      body,
      timeoutMs,
      { signal, fetchImpl }
    );
    let text = typeof result.output_text === 'string' ? result.output_text : '';
    if (!text) {
      const outputSteps = (result.steps || []).filter(step => step.type === 'model_output');
      text = outputSteps.flatMap(step => step.content || [])
        .filter(part => part.type === 'text')
        .map(part => part.text || '')
        .join('\n');
    }
    // Keep a tolerant parser for the standard Interactions API's raw response shape.
    if (!text) {
      text = (result.output || []).flatMap(item => item.content || [])
        .filter(part => part.type === 'output_text' || part.type === 'text')
        .map(part => part.text || '')
        .join('\n');
    }
    if (!text) throw Object.assign(new Error('Gemini returned no text output.'), { code: 'ERR_VIRGOSCORPIO_HUB_AI_EMPTY_OUTPUT' });
    return Object.freeze({ text, usage: normalizeGeminiInteractionsUsage(result.usage) });
  }

  return Object.freeze({
    name: 'gemini',
    model,
    async generate(input) {
      return (await generateWithMetadata(input)).text;
    },
    generateWithMetadata
  });
}

module.exports = { createGeminiProvider };
