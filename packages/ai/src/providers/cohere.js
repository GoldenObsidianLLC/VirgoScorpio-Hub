'use strict';
const { postJson, trimBaseUrl, makeOutputInstruction, assertProviderModel, normalizeCohereUsage } = require('./utils');
const { assertCohereStructuredOutputSchema } = require('./cohere-schema');
function cohereError(message, code) { return Object.assign(new Error(message), { code }); }
/** Bounded, buffered, text-only Cohere Chat API v2 adapter. */
function createCohereProvider({ apiKey, baseUrl = 'https://api.cohere.com/v2', model, timeoutMs = 30000, structuredOutputs = false, fetchImpl } = {}) {
  model = assertProviderModel(model, 'COHERE_MODEL');
  if (typeof structuredOutputs !== 'boolean') throw cohereError('Cohere JSON Schema mode must be an explicit boolean.', 'ERR_VIRGOSCORPIO_HUB_AI_CONFIG');
  if (!apiKey) throw cohereError('COHERE_API_KEY is required for cohere.', 'ERR_VIRGOSCORPIO_HUB_AI_NOT_CONFIGURED');
  const headers = { authorization: 'Bearer ' + apiKey };
  function buildBody({ system, input, schemaName, schema, maxOutputTokens = 6000 } = {}) {
    if (typeof system !== 'string' || typeof input !== 'string') throw cohereError('Cohere requires system and user text.', 'ERR_VIRGOSCORPIO_HUB_AI_INPUT_INVALID');
    if (!Number.isSafeInteger(maxOutputTokens) || maxOutputTokens < 1 || maxOutputTokens > 100000) throw cohereError('Cohere output limit is invalid.', 'ERR_VIRGOSCORPIO_HUB_AI_CONFIG');
    if (structuredOutputs && schema) assertCohereStructuredOutputSchema(schema);
    const systemContent = schema ? system + '\n\n' + makeOutputInstruction(schemaName, schema) : system + '\n\nReturn only the requested result.';
    return { model, stream: false, max_tokens: maxOutputTokens, ...(structuredOutputs && schema ? { response_format: { type: 'json_object', schema } } : {}), messages: [{ role: 'system', content: systemContent }, { role: 'user', content: input }] };
  }
  async function generateWithMetadata(args = {}) {
    const result = await postJson(trimBaseUrl(baseUrl) + '/chat', headers, buildBody(args), timeoutMs, { signal: args.signal, fetchImpl });
    if (!result || typeof result !== 'object' || Array.isArray(result) || !result.message || typeof result.message !== 'object' || Array.isArray(result.message) || result.message.role !== 'assistant') {
      throw cohereError('Cohere returned an invalid assistant message.', 'ERR_VIRGOSCORPIO_HUB_AI_RESPONSE_INVALID');
    }
    if (result.finish_reason !== 'COMPLETE') throw cohereError('Cohere did not complete the bounded text-generation request.', result.finish_reason === 'MAX_TOKENS' ? 'ERR_VIRGOSCORPIO_HUB_AI_OUTPUT_LIMIT' : 'ERR_VIRGOSCORPIO_HUB_AI_RESPONSE_INCOMPLETE');
    const content = result.message.content;
    if (!Array.isArray(content) || content.length === 0) throw cohereError('Cohere returned no supported text content.', 'ERR_VIRGOSCORPIO_HUB_AI_EMPTY_OUTPUT');
    const parts = [];
    for (const part of content) {
      if (!part || typeof part !== 'object' || Array.isArray(part) || part.type !== 'text' || typeof part.text !== 'string') {
        throw cohereError('Cohere returned unsupported non-text content.', 'ERR_VIRGOSCORPIO_HUB_AI_RESPONSE_UNSUPPORTED');
      }
      parts.push(part.text);
    }
    const text = parts.join('\n');
    if (!text.trim()) throw cohereError('Cohere returned empty text output.', 'ERR_VIRGOSCORPIO_HUB_AI_EMPTY_OUTPUT');
    return Object.freeze({ text, usage: normalizeCohereUsage(result.meta) });
  }
  return Object.freeze({
    name: 'cohere', model,
    capabilities: Object.freeze({ jsonSchema: structuredOutputs, streaming: false, tools: false, images: false, cancellation: true, usage: false }),
    async generate(args) { return (await generateWithMetadata(args)).text; },
    generateWithMetadata
  });
}
module.exports = { createCohereProvider };