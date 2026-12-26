'use strict';

const {
  postJson, trimBaseUrl, assertProviderModel, makeOutputInstruction,
  normalizeGeminiGenerateContentUsage
} = require('./utils');

const EXPRESS_MODE_HOST = 'aiplatform.googleapis.com';
const EXPRESS_MODE_PATH = '/v1';
const SAFE_MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;
const SAFETY_FINISH_REASONS = new Set(['SAFETY', 'RECITATION', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII']);

function geminiError(message, code = 'ERR_VIRGOSCORPIO_HUB_AI_CONFIG', statusCode = 500) {
  return Object.assign(new Error(message), { code, statusCode });
}
function validateGeminiGenerateContentBaseUrl(baseUrl) {
  let endpoint;
  try { endpoint = new URL(baseUrl); } catch {
    throw geminiError('Gemini GenerateContent baseUrl must be the documented Express Mode HTTPS origin and version path.');
  }
  if (endpoint.protocol !== 'https:' || endpoint.hostname.toLowerCase() !== EXPRESS_MODE_HOST ||
      endpoint.username || endpoint.password || endpoint.port ||
      ![EXPRESS_MODE_PATH, EXPRESS_MODE_PATH + '/'].includes(endpoint.pathname) ||
      endpoint.search || endpoint.hash) {
    throw geminiError('Gemini GenerateContent requires the documented Express Mode HTTPS endpoint at aiplatform.googleapis.com/v1.');
  }
  return endpoint;
}
function buildGenerateContentBody({ system, input, schemaName, schema, maxOutputTokens = 6000 } = {}) {
  if (typeof system !== 'string' || typeof input !== 'string') {
    throw geminiError('Gemini GenerateContent requires system and input text.', 'ERR_VIRGOSCORPIO_HUB_AI_INPUT_INVALID', 400);
  }
  if (!Number.isSafeInteger(maxOutputTokens) || maxOutputTokens < 1 || maxOutputTokens > 100000) {
    throw geminiError('Gemini GenerateContent max output tokens must be a bounded positive integer.');
  }
  if (schema !== undefined && schema !== null && (!schema || typeof schema !== 'object' || Array.isArray(schema))) {
    throw geminiError('Gemini GenerateContent schema instructions must be a JSON object.', 'ERR_VIRGOSCORPIO_HUB_AI_INPUT_INVALID', 400);
  }
  let systemText = system + '\n\nReturn only the requested result.';
  if (schema) systemText += '\n\n' + makeOutputInstruction(schemaName || 'text_result', schema);
  return {
    contents: [{ role: 'user', parts: [{ text: input }] }],
    systemInstruction: { parts: [{ text: systemText }] },
    generationConfig: { maxOutputTokens }
  };
}
function extractGenerateContentText(result) {
  if (!result || typeof result !== 'object' || Array.isArray(result)) {
    throw geminiError('Gemini GenerateContent returned an invalid response.', 'ERR_VIRGOSCORPIO_HUB_AI_RESPONSE_INVALID', 502);
  }
  const blockReason = result.promptFeedback?.blockReason;
  if (blockReason && blockReason !== 'BLOCK_REASON_UNSPECIFIED') {
    throw geminiError('Gemini GenerateContent blocked the prompt.', 'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_BLOCKED', 502);
  }
  if (!Array.isArray(result.candidates) || result.candidates.length !== 1) {
    throw geminiError('Gemini GenerateContent did not return exactly one supported candidate.', 'ERR_VIRGOSCORPIO_HUB_AI_RESPONSE_INCOMPLETE', 502);
  }
  const candidate = result.candidates[0];
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) {
    throw geminiError('Gemini GenerateContent returned an invalid candidate.', 'ERR_VIRGOSCORPIO_HUB_AI_RESPONSE_INVALID', 502);
  }
  if (candidate.finishReason === 'MAX_TOKENS') {
    throw geminiError('Gemini GenerateContent stopped at its configured output-token limit.', 'ERR_VIRGOSCORPIO_HUB_AI_OUTPUT_LIMIT', 502);
  }
  if (SAFETY_FINISH_REASONS.has(candidate.finishReason)) {
    throw geminiError('Gemini GenerateContent blocked the candidate.', 'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_BLOCKED', 502);
  }
  if (candidate.finishReason !== 'STOP') {
    throw geminiError('Gemini GenerateContent did not complete a supported text response.', 'ERR_VIRGOSCORPIO_HUB_AI_RESPONSE_INCOMPLETE', 502);
  }
  const candidateContent = candidate.content;
  if (!candidateContent || typeof candidateContent !== 'object' || Array.isArray(candidateContent) ||
      candidateContent.role !== 'model' || !Array.isArray(candidateContent.parts) || candidateContent.parts.length === 0) {
    throw geminiError('Gemini GenerateContent returned an invalid model content object.', 'ERR_VIRGOSCORPIO_HUB_AI_RESPONSE_INVALID', 502);
  }
  const output = [];
  for (const part of candidateContent.parts) {
    if (!part || typeof part !== 'object' || Array.isArray(part) ||
        Object.keys(part).some(key => !['text', 'thought', 'thoughtSignature'].includes(key)) ||
        typeof part.text !== 'string' ||
        (part.thought !== undefined && typeof part.thought !== 'boolean') ||
        (part.thoughtSignature !== undefined && typeof part.thoughtSignature !== 'string')) {
      throw geminiError('Gemini GenerateContent returned an unsupported non-text content part.', 'ERR_VIRGOSCORPIO_HUB_AI_RESPONSE_UNSUPPORTED', 502);
    }
    if (part.thought !== true) output.push(part.text);
  }
  const text = output.join('\n');
  if (!text.trim()) throw geminiError('Gemini GenerateContent returned no user-visible text output.', 'ERR_VIRGOSCORPIO_HUB_AI_EMPTY_OUTPUT', 502);
  return text;
}

/** Buffered text-only adapter for projectless Google Gemini Express Mode API keys. */
function createGeminiGenerateContentProvider({ apiKey, baseUrl, model, timeoutMs = 30000, fetchImpl } = {}) {
  model = assertProviderModel(model, 'GEMINI_GENERATE_CONTENT_MODEL', 200);
  if (!SAFE_MODEL_ID.test(model)) throw geminiError('Gemini GenerateContent model must be a bounded Express Mode model identifier.');
  if (typeof apiKey !== 'string' || apiKey.length === 0) {
    throw geminiError('GEMINI_GENERATE_CONTENT_API_KEY is required for gemini-generate-content.', 'ERR_VIRGOSCORPIO_HUB_AI_NOT_CONFIGURED');
  }
  const endpoint = validateGeminiGenerateContentBaseUrl(baseUrl);
  const headers = { 'x-goog-api-key': apiKey };
  const requestUrl = trimBaseUrl(endpoint.origin + EXPRESS_MODE_PATH) +
    '/publishers/google/models/' + encodeURIComponent(model) + ':generateContent';

  async function generateWithMetadata(args = {}) {
    const result = await postJson(requestUrl, headers, buildGenerateContentBody(args), timeoutMs, {
      signal: args.signal, fetchImpl
    });
    return Object.freeze({ text: extractGenerateContentText(result), usage: normalizeGeminiGenerateContentUsage(result.usageMetadata) });
  }
  return Object.freeze({
    name: 'gemini-generate-content',
    model,
    capabilities: Object.freeze({ jsonSchema: false, streaming: false, tools: false, images: false, cancellation: true, usage: false }),
    async generate(args) { return (await generateWithMetadata(args)).text; },
    generateWithMetadata
  });
}

module.exports = { createGeminiGenerateContentProvider };
