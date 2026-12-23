'use strict';

const {
  postJson, postEventStream, createAIStreamError, trimBaseUrl, makeOutputInstruction, assertProviderModel,
  normalizeAnthropicUsage
} = require('./utils');

function createAnthropicProvider({
  apiKey, baseUrl = 'https://api.anthropic.com/v1', model, timeoutMs = 30_000,
  streaming = false, includeStreamUsage = false, fetchImpl
} = {}) {
  model = assertProviderModel(model, 'ANTHROPIC_MODEL');
  if (!apiKey) throw Object.assign(new Error('ANTHROPIC_API_KEY is required for anthropic.'), { code: 'ERR_VIRGOSCORPIO_HUB_AI_NOT_CONFIGURED' });
  if (typeof streaming !== 'boolean' || typeof includeStreamUsage !== 'boolean' || (includeStreamUsage && !streaming)) {
    throw Object.assign(new Error('Anthropic streaming options must be explicit booleans and usage requires streaming.'), {
      code: 'ERR_VIRGOSCORPIO_HUB_AI_CONFIG', statusCode: 500
    });
  }

  function buildBody({ system, input, schemaName, schema, maxOutputTokens = 6000, stream = false } = {}) {
    return {
      model,
      max_tokens: maxOutputTokens,
      ...(stream ? { stream: true } : {}),
      system: `${system}\n\n${schema ? makeOutputInstruction(schemaName, schema) : 'Return only the requested result.'}`,
      messages: [{ role: 'user', content: [{ type: 'text', text: input }] }]
    };
  }
  const headers = { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' };

  async function generateWithMetadata(args = {}) {
    const result = await postJson(
      `${trimBaseUrl(baseUrl)}/messages`, headers, buildBody(args), timeoutMs,
      { signal: args.signal, fetchImpl }
    );
    const text = (result.content || []).filter(part => part.type === 'text').map(part => part.text).join('\n');
    if (!text) throw Object.assign(new Error('Anthropic returned no text output.'), { code: 'ERR_VIRGOSCORPIO_HUB_AI_EMPTY_OUTPUT' });
    return Object.freeze({ text, usage: normalizeAnthropicUsage(result.usage) });
  }

  const provider = {
    name: 'anthropic', model,
    async generate(input) { return (await generateWithMetadata(input)).text; },
    generateWithMetadata
  };

  if (streaming) {
    provider.generateStream = async function* generateStream(args = {}) {
      let outputChars = 0;
      let messageUsage = null;
      let started = false;
      let completed = false;
      let finalUsage = null;
      for await (const event of postEventStream(
        `${trimBaseUrl(baseUrl)}/messages`, headers, buildBody({ ...args, stream: true }), timeoutMs,
        { signal: args.signal, fetchImpl, isComplete: value => value?.type === 'message_stop' }
      )) {
        if (!event || typeof event !== 'object' || Array.isArray(event) || typeof event.type !== 'string') {
          throw createAIStreamError('Anthropic returned an invalid stream event.');
        }
        if (event.type === 'error') {
          throw createAIStreamError('Anthropic reported a streaming failure.', 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_PROVIDER');
        }
        if (event.type === 'message_start') {
          if (!event.message || typeof event.message !== 'object') throw createAIStreamError('Anthropic returned invalid message metadata.');
          started = true;
          messageUsage = event.message.usage || null;
        }
        if (event.type === 'content_block_start') {
          if (!started) throw createAIStreamError('Anthropic emitted content before message_start.');
          if (event.content_block?.type !== 'text') {
            throw createAIStreamError('Anthropic emitted a non-text content block, which this adapter contract does not support.', 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_UNSUPPORTED');
          }
        }
        if (event.type === 'content_block_delta') {
          const delta = event.delta;
          if (delta?.type === 'text_delta') {
            if (typeof delta.text !== 'string') throw createAIStreamError('Anthropic emitted an invalid text delta.');
            if (delta.text) {
              outputChars += delta.text.length;
              if (outputChars > 2_000_000) throw createAIStreamError('AI provider stream exceeded the output limit.', 'ERR_VIRGOSCORPIO_HUB_AI_OUTPUT_LIMIT');
              yield Object.freeze({ type: 'text_delta', text: delta.text });
            }
          } else if (delta?.type !== undefined) {
            throw createAIStreamError('Anthropic emitted an unsupported content delta.', 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_UNSUPPORTED');
          }
        }
        if (event.type === 'message_delta') {
          if (event.delta?.stop_reason === 'max_tokens') {
            throw createAIStreamError('Anthropic stopped at its output token limit.', 'ERR_VIRGOSCORPIO_HUB_AI_OUTPUT_LIMIT');
          }
          if (event.delta?.stop_reason && !['end_turn', 'stop_sequence', 'refusal'].includes(event.delta.stop_reason)) {
            throw createAIStreamError('Anthropic ended with an unsupported stop reason.', 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_UNSUPPORTED');
          }
          if (['end_turn', 'stop_sequence', 'refusal'].includes(event.delta?.stop_reason)) completed = true;
          if (event.usage && messageUsage) finalUsage = normalizeAnthropicUsage({ ...messageUsage, ...event.usage });
        }
        if (event.type === 'message_stop') completed = true;
      }
      if (!completed) throw createAIStreamError('Anthropic ended without a completed message.', 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_INCOMPLETE');
      if (!started) throw createAIStreamError('Anthropic ended without message metadata.', 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_INVALID');
      if (outputChars === 0) throw createAIStreamError('Anthropic returned no text output.', 'ERR_VIRGOSCORPIO_HUB_AI_EMPTY_OUTPUT');
      if (includeStreamUsage && finalUsage) yield Object.freeze({ type: 'usage', usage: finalUsage });
    };
  }
  return Object.freeze(provider);
}

module.exports = { createAnthropicProvider };
