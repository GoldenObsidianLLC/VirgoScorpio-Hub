'use strict';

const {
  postJson, postEventStream, createAIStreamError, trimBaseUrl, assertProviderModel, normalizeGeminiInteractionsUsage
} = require('./utils');

function createGeminiProvider({
  apiKey,
  baseUrl = 'https://generativelanguage.googleapis.com/v1beta',
  model,
  timeoutMs = 30_000,
  streaming = false,
  includeStreamUsage = false,
  fetchImpl
} = {}) {
  model = assertProviderModel(model, 'GEMINI_MODEL');
  if (!apiKey) throw Object.assign(new Error('GEMINI_API_KEY is required for gemini.'), { code: 'ERR_VIRGOSCORPIO_HUB_AI_NOT_CONFIGURED' });
  if (typeof streaming !== 'boolean' || typeof includeStreamUsage !== 'boolean' || (includeStreamUsage && !streaming)) {
    throw Object.assign(new Error('Gemini streaming options must be explicit booleans and usage requires streaming.'), {
      code: 'ERR_VIRGOSCORPIO_HUB_AI_CONFIG', statusCode: 500
    });
  }

  function buildBody({ system, input, schemaName, schema, maxOutputTokens = 6000, stream = false } = {}) {
    const body = {
      model,
      input,
      system_instruction: system,
      generation_config: { max_output_tokens: maxOutputTokens },
      // VirgoScorpio Hub uses stateless requests; do not persist an Interaction for retrieval.
      store: false,
      ...(stream ? { stream: true } : {})
    };
    if (schema) body.response_format = { type: 'text', mime_type: 'application/json', schema };
    return body;
  }
  const headers = { 'x-goog-api-key': apiKey };

  async function generateWithMetadata(args = {}) {
    const result = await postJson(
      `${trimBaseUrl(baseUrl)}/interactions`, headers, buildBody(args), timeoutMs,
      { signal: args.signal, fetchImpl }
    );
    let text = typeof result.output_text === 'string' ? result.output_text : '';
    if (!text) {
      const outputSteps = (result.steps || []).filter(step => step.type === 'model_output');
      text = outputSteps.flatMap(step => step.content || [])
        .filter(part => part.type === 'text').map(part => part.text || '').join('\n');
    }
    if (!text) {
      text = (result.output || []).flatMap(item => item.content || [])
        .filter(part => part.type === 'output_text' || part.type === 'text')
        .map(part => part.text || '').join('\n');
    }
    if (!text) throw Object.assign(new Error('Gemini returned no text output.'), { code: 'ERR_VIRGOSCORPIO_HUB_AI_EMPTY_OUTPUT' });
    return Object.freeze({ text, usage: normalizeGeminiInteractionsUsage(result.usage) });
  }

  const provider = {
    name: 'gemini',
    model,
    async generate(input) { return (await generateWithMetadata(input)).text; },
    generateWithMetadata
  };

  if (streaming) {
    provider.generateStream = async function* generateStream(args = {}) {
      let outputChars = 0;
      let completed = false;
      let usage = null;
      for await (const event of postEventStream(
        `${trimBaseUrl(baseUrl)}/interactions`, headers, buildBody({ ...args, stream: true }), timeoutMs,
        { signal: args.signal, fetchImpl, isComplete: value => value?.event_type === 'interaction.completed' }
      )) {
        if (!event || typeof event !== 'object' || Array.isArray(event) || typeof event.event_type !== 'string') {
          throw createAIStreamError('Gemini Interactions returned an invalid stream event.');
        }
        if (event.event_type === 'error') {
          throw createAIStreamError('Gemini Interactions reported a streaming failure.', 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_PROVIDER');
        }
        if (event.event_type === 'step.start' && !['model_output', 'thought'].includes(event.step?.type)) {
          throw createAIStreamError('Gemini emitted a non-model output step, which this adapter contract does not support.', 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_UNSUPPORTED');
        }
        if (event.event_type === 'step.delta') {
          if (event.delta?.type === 'text') {
            if (typeof event.delta.text !== 'string') throw createAIStreamError('Gemini emitted an invalid text delta.');
            if (event.delta.text) {
              outputChars += event.delta.text.length;
              if (outputChars > 2_000_000) throw createAIStreamError('AI provider stream exceeded the output limit.', 'ERR_VIRGOSCORPIO_HUB_AI_OUTPUT_LIMIT');
              yield Object.freeze({ type: 'text_delta', text: event.delta.text });
            }
          } else if (['thought_summary', 'thought_signature'].includes(event.delta?.type)) {
            // Thought metadata is intentionally not exposed as user-visible output.
          } else if (event.delta?.type !== undefined) {
            throw createAIStreamError('Gemini emitted an unsupported model output delta.', 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_UNSUPPORTED');
          }
        }
        if (event.event_type === 'interaction.completed') {
          completed = event.interaction?.status === 'completed';
          usage = normalizeGeminiInteractionsUsage(event.interaction?.usage);
          if (!completed) throw createAIStreamError('Gemini interaction did not complete successfully.', 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_INCOMPLETE');
        }
      }
      if (!completed) throw createAIStreamError('Gemini Interactions ended without a completed interaction.', 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_INCOMPLETE');
      if (outputChars === 0) throw createAIStreamError('Gemini returned no text output.', 'ERR_VIRGOSCORPIO_HUB_AI_EMPTY_OUTPUT');
      if (includeStreamUsage && usage) yield Object.freeze({ type: 'usage', usage });
    };
  }
  return Object.freeze(provider);
}

module.exports = { createGeminiProvider };
