'use strict';

const {
  postJson, postEventStream, createAIStreamError, trimBaseUrl, assertProviderModel, normalizeResponsesUsage
} = require('./utils');

function createOpenAIResponsesProvider({
  apiKey, baseUrl = 'https://api.openai.com/v1', model, timeoutMs = 30_000,
  strictJsonSchema = false, jsonSchema = strictJsonSchema, streaming = false, includeStreamUsage = false, fetchImpl
} = {}) {
  model = assertProviderModel(model, 'OPENAI_MODEL');
  if (!apiKey) throw Object.assign(new Error('OPENAI_API_KEY is required for openai-responses.'), { code: 'ERR_VIRGOSCORPIO_HUB_AI_NOT_CONFIGURED' });
  if (typeof jsonSchema !== 'boolean' || typeof strictJsonSchema !== 'boolean' ||
      (strictJsonSchema && !jsonSchema) || typeof streaming !== 'boolean' ||
      typeof includeStreamUsage !== 'boolean' || (includeStreamUsage && !streaming)) {
    throw Object.assign(new Error('OpenAI Responses streaming options must be explicit booleans and usage requires streaming.'), {
      code: 'ERR_VIRGOSCORPIO_HUB_AI_CONFIG', statusCode: 500
    });
  }

  function buildBody({ system, input, schemaName, schema, maxOutputTokens = 6000, stream = false } = {}) {
    const textFormat = { format: { type: 'text' } };
    if (schema && jsonSchema) {
      textFormat.format = {
        type: 'json_schema',
        name: schemaName,
        schema,
        ...(strictJsonSchema ? { strict: true } : {})
      };
    }
    return {
      model,
      store: false,
      ...(stream ? { stream: true } : {}),
      input: [
        { role: 'system', content: [{ type: 'input_text', text: system }] },
        { role: 'user', content: [{ type: 'input_text', text: input }] }
      ],
      text: textFormat,
      max_output_tokens: maxOutputTokens
    };
  }

  async function generateWithMetadata(args = {}) {
    const result = await postJson(
      `${trimBaseUrl(baseUrl)}/responses`,
      { authorization: `Bearer ${apiKey}` },
      buildBody(args),
      timeoutMs,
      { signal: args.signal, fetchImpl }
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

  const provider = {
    name: 'openai-responses', model,
    async generate(input) { return (await generateWithMetadata(input)).text; },
    generateWithMetadata
  };

  if (streaming) {
    provider.generateStream = async function* generateStream(args = {}) {
      let outputChars = 0;
      let completed = false;
      let usage = null;
      for await (const event of postEventStream(
        `${trimBaseUrl(baseUrl)}/responses`,
        { authorization: `Bearer ${apiKey}` },
        buildBody({ ...args, stream: true }),
        timeoutMs,
        { signal: args.signal, fetchImpl, isComplete: value => value?.type === 'response.completed' }
      )) {
        if (!event || typeof event !== 'object' || Array.isArray(event) || typeof event.type !== 'string') {
          throw createAIStreamError('OpenAI Responses returned an invalid stream event.');
        }
        if (event.type === 'error' || event.type === 'response.failed') {
          throw createAIStreamError('OpenAI Responses reported a streaming failure.', 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_PROVIDER');
        }
        if (event.type === 'response.incomplete') {
          throw createAIStreamError('OpenAI Responses ended with an incomplete response.', 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_INCOMPLETE');
        }
        if ((event.type === 'response.output_item.added' || event.type === 'response.output_item.done') &&
            !['message', 'reasoning'].includes(event.item?.type)) {
          throw createAIStreamError('OpenAI Responses emitted an unsupported non-message output item.', 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_UNSUPPORTED');
        }
        if (event.type.startsWith('response.function_call_arguments.')) {
          throw createAIStreamError('OpenAI Responses tool output is not supported by this adapter contract.', 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_UNSUPPORTED');
        }
        if (event.type === 'response.output_text.delta' || event.type === 'response.refusal.delta') {
          if (typeof event.delta !== 'string') throw createAIStreamError('OpenAI Responses emitted an invalid text delta.');
          if (event.delta) {
            outputChars += event.delta.length;
            if (outputChars > 2_000_000) throw createAIStreamError('AI provider stream exceeded the output limit.', 'ERR_VIRGOSCORPIO_HUB_AI_OUTPUT_LIMIT');
            yield Object.freeze({ type: 'text_delta', text: event.delta });
          }
        }
        if (event.type === 'response.completed') {
          completed = true;
          usage = normalizeResponsesUsage(event.response?.usage);
        }
      }
      if (!completed) throw createAIStreamError('OpenAI Responses ended without a completed response.', 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_INCOMPLETE');
      if (outputChars === 0) throw createAIStreamError('OpenAI Responses returned no text output.', 'ERR_VIRGOSCORPIO_HUB_AI_EMPTY_OUTPUT');
      if (includeStreamUsage && usage) yield Object.freeze({ type: 'usage', usage });
    };
  }
  return Object.freeze(provider);
}

module.exports = { createOpenAIResponsesProvider };
