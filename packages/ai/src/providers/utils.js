'use strict';

function trimBaseUrl(value) { return String(value || '').replace(/\/+$/, ''); }

/** Require a deployment-pinned model identifier; never guess a moving catalog entry. */
function assertProviderModel(model, settingName = 'AI model', maxLength = 200) {
  if (typeof model !== 'string' || model.length < 1 || model.length > maxLength ||
      model.trim() !== model || /[\r\n\u0000-\u001f]/.test(model)) {
    throw Object.assign(new Error(settingName + ' must be an explicit, bounded model identifier.'), {
      code: 'ERR_VIRGOSCORPIO_HUB_AI_NOT_CONFIGURED',
      statusCode: 500
    });
  }
  return model;
}

function isLoopbackHost(hostname) {
  const host = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  return host === 'localhost' || host === '::1' || /^127(?:\.\d{1,3}){3}$/.test(host);
}

/**
 * Validate a provider URL before sending prompt data or provider credentials.
 * Plain HTTP is allowed only for loopback endpoints; non-loopback destinations
 * must use TLS whenever a provider credential is present.
 */
function assertSafeProviderUrl(value, headers = {}) {
  const invalid = message => Object.assign(new Error(message), { code: 'ERR_VIRGOSCORPIO_HUB_AI_CONFIG', statusCode: 500 });
  let parsed;
  try { parsed = new URL(String(value)); }
  catch { throw invalid('AI provider URL must be an absolute HTTP(S) URL.'); }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw invalid('AI provider URL must use https: or http:.');
  if (!parsed.hostname || parsed.username || parsed.password) throw invalid('AI provider URL must include a hostname and cannot contain embedded credentials.');
  const hasCredential = Object.entries(headers || {}).some(([name, credential]) =>
    ['authorization', 'api-key', 'x-api-key', 'x-goog-api-key'].includes(String(name).toLowerCase()) &&
    typeof credential === 'string' && credential.length > 0
  );
  if (hasCredential && parsed.protocol === 'http:' && !isLoopbackHost(parsed.hostname)) {
    throw invalid('AI provider URL must use HTTPS when provider credentials are configured; plaintext HTTP is permitted only for loopback hosts.');
  }
  return parsed;
}

function createAICancellationError(cause) {
  const error = new Error('AI task was cancelled because the requesting client disconnected.');
  error.code = 'ERR_VIRGOSCORPIO_HUB_AI_CANCELLED';
  error.statusCode = 499;
  if (cause !== undefined) error.cause = cause;
  return error;
}

function parseJson(text, providerName) {
  if (typeof text !== 'string') throw new Error(`${providerName} returned no text content.`);
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try { return JSON.parse(cleaned); } catch {
    const error = new Error(`${providerName} returned malformed JSON; output rejected.`);
    error.code = 'ERR_VIRGOSCORPIO_HUB_AI_INVALID_JSON';
    throw error;
  }
}

const DEFAULT_MAX_PROVIDER_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_PROVIDER_RESPONSE_BYTES = 16 * 1024 * 1024;

function createProviderTransportError(stream = false) {
  return Object.assign(
    new Error(stream ? 'AI provider stream transport failed.' : 'AI provider request transport failed.'),
    { code: stream ? 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_TRANSPORT' : 'ERR_VIRGOSCORPIO_HUB_AI_TRANSPORT' }
  );
}

function createProviderResponseError(message = 'AI provider returned an invalid JSON response.') {
  return Object.assign(new Error(message), { code: 'ERR_VIRGOSCORPIO_HUB_AI_RESPONSE_INVALID' });
}

/** Read JSON response bytes with a hard cap before decoding or parsing them. */
async function cancelProviderResponseBody(response) {
  try { await response?.body?.cancel?.(); } catch { /* best-effort response cleanup */ }
}

async function readBoundedResponseText(response, maxResponseBytes) {
  const contentType = response.headers?.get?.('content-type') || '';
  if (contentType && !/^application\/(?:json|[\w.+-]+\+json)(?:\s*;|$)/i.test(contentType)) {
    await cancelProviderResponseBody(response);
    throw createProviderResponseError('AI provider returned an unsupported response content type.');
  }

  const contentLength = response.headers?.get?.('content-length');
  if (contentLength && /^\d+$/.test(contentLength) && Number(contentLength) > maxResponseBytes) {
    await cancelProviderResponseBody(response);
    throw Object.assign(new Error('AI provider response exceeded its size limit.'), {
      code: 'ERR_VIRGOSCORPIO_HUB_AI_OUTPUT_LIMIT'
    });
  }
  if (!response.body) throw createProviderResponseError();
  if (typeof response.body.getReader !== 'function') {
    await cancelProviderResponseBody(response);
    throw createProviderResponseError();
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let receivedBytes = 0;
  let text = '';
  let reachedEnd = false;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) {
        reachedEnd = true;
        break;
      }
      if (!chunk.value || !ArrayBuffer.isView(chunk.value)) throw createProviderResponseError();
      receivedBytes += chunk.value.byteLength;
      if (receivedBytes > maxResponseBytes) {
        throw Object.assign(new Error('AI provider response exceeded its size limit.'), {
          code: 'ERR_VIRGOSCORPIO_HUB_AI_OUTPUT_LIMIT'
        });
      }
      try { text += decoder.decode(chunk.value, { stream: true }); }
      catch { throw createProviderResponseError('AI provider returned invalid UTF-8 response data.'); }
    }
    try { text += decoder.decode(); }
    catch { throw createProviderResponseError('AI provider returned invalid UTF-8 response data.'); }
    return text;
  } finally {
    if (!reachedEnd) {
      try { await reader.cancel(); } catch { /* best-effort response cleanup */ }
    }
    try { reader.releaseLock(); } catch { /* best-effort reader cleanup */ }
  }
}

/**
 * POST one stateless JSON request to an AI provider.
 *
 * Provider response bodies are bounded before JSON parsing. The provider
 * timeout and caller cancellation signal share one abort controller, while
 * transport errors are normalized without retaining provider URLs or bodies.
 */
async function postJson(url, headers, body, timeoutMs, {
  signal, fetchImpl = fetch, maxResponseBytes = DEFAULT_MAX_PROVIDER_RESPONSE_BYTES
} = {}) {
  assertSafeProviderUrl(url, headers);
  if (signal !== undefined && (
    !signal ||
    typeof signal.aborted !== 'boolean' ||
    typeof signal.addEventListener !== 'function' ||
    typeof signal.removeEventListener !== 'function'
  )) {
    throw Object.assign(new Error('AI request cancellation signal is invalid.'), {
      code: 'ERR_VIRGOSCORPIO_HUB_AI_SIGNAL_INVALID',
      statusCode: 500
    });
  }
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || typeof fetchImpl !== 'function' ||
      !Number.isSafeInteger(maxResponseBytes) || maxResponseBytes < 1 || maxResponseBytes > MAX_PROVIDER_RESPONSE_BYTES) {
    throw Object.assign(new Error('AI provider request configuration is invalid.'), {
      code: 'ERR_VIRGOSCORPIO_HUB_AI_CONFIG',
      statusCode: 500
    });
  }

  const controller = new AbortController();
  let timedOut = false;
  const abortFromCaller = () => {
    if (!controller.signal.aborted) controller.abort(signal?.reason);
  };

  if (signal?.aborted) abortFromCaller();
  else signal?.addEventListener('abort', abortFromCaller, { once: true });

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new Error('AI request timed out'));
  }, timeoutMs);

  try {
    if (signal?.aborted) throw createAICancellationError(signal.reason);
    const response = await fetchImpl(url, {
      method: 'POST',
      redirect: 'error',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: controller.signal
    });
    if (!response || typeof response.ok !== 'boolean') {
      await cancelProviderResponseBody(response);
      throw createProviderResponseError();
    }
    if (!response.ok) {
      await cancelProviderResponseBody(response);
      const error = new Error(`AI provider request failed with HTTP ${response.status}.`);
      error.code = 'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_HTTP';
      error.status = response.status;
      throw error;
    }
    const responseText = await readBoundedResponseText(response, maxResponseBytes);
    let result;
    try { result = JSON.parse(responseText); }
    catch { throw createProviderResponseError(); }
    if (signal?.aborted) throw createAICancellationError(signal.reason);
    return result;
  } catch (error) {
    if (timedOut) {
      const timeout = new Error('AI provider request timed out.');
      timeout.code = 'ERR_VIRGOSCORPIO_HUB_AI_TIMEOUT';
      throw timeout;
    }
    if (signal?.aborted) throw createAICancellationError(error || signal.reason);
    if (typeof error?.code === 'string' && error.code.startsWith('ERR_VIRGOSCORPIO_HUB_AI_')) throw error;
    throw createProviderTransportError(false);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abortFromCaller);
  }
}

/**
 * Consume a bounded Server-Sent Events response from a provider. Event payloads
 * are parsed as JSON and never included in errors or diagnostics. The caller
 * owns protocol-specific interpretation of each event.
 */
async function* postEventStream(url, headers, body, timeoutMs, { signal, fetchImpl = fetch, maxResponseBytes = 4 * 1024 * 1024, isComplete } = {}) {
  assertSafeProviderUrl(url, headers);
  if (signal !== undefined && (!signal || typeof signal.aborted !== 'boolean' ||
      typeof signal.addEventListener !== 'function' || typeof signal.removeEventListener !== 'function')) {
    throw Object.assign(new Error('AI request cancellation signal is invalid.'), {
      code: 'ERR_VIRGOSCORPIO_HUB_AI_SIGNAL_INVALID', statusCode: 500
    });
  }
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || typeof fetchImpl !== 'function' ||
      !Number.isSafeInteger(maxResponseBytes) || maxResponseBytes < 1 || maxResponseBytes > 16 * 1024 * 1024 || (isComplete !== undefined && typeof isComplete !== 'function')) {
    throw Object.assign(new Error('AI provider stream configuration is invalid.'), {
      code: 'ERR_VIRGOSCORPIO_HUB_AI_CONFIG', statusCode: 500
    });
  }
  const controller = new AbortController();
  let timedOut = false;
  let reader;
  let completed = false;
  const abortFromCaller = () => { if (!controller.signal.aborted) controller.abort(signal?.reason); };
  if (signal?.aborted) abortFromCaller();
  else signal?.addEventListener('abort', abortFromCaller, { once: true });
  const timer = setTimeout(() => { timedOut = true; controller.abort(new Error('AI request timed out')); }, timeoutMs);
  try {
    if (signal?.aborted) throw createAICancellationError(signal.reason);
    const response = await fetchImpl(url, {
      method: 'POST', redirect: 'error',
      headers: { 'content-type': 'application/json', accept: 'text/event-stream', ...headers },
      body: JSON.stringify(body), signal: controller.signal
    });
    if (!response || typeof response.ok !== 'boolean') {
      await cancelProviderResponseBody(response);
      throw createProviderResponseError();
    }
    if (!response.ok) {
      await cancelProviderResponseBody(response);
      const error = new Error(`AI provider request failed with HTTP ${response.status}.`);
      error.code = 'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_HTTP'; error.status = response.status; throw error;
    }
    const contentType = response.headers?.get?.('content-type') || '';
    if (!/^text\/event-stream(?:\s*;|$)/i.test(contentType)) {
      await cancelProviderResponseBody(response);
      throw Object.assign(new Error('AI provider did not return the required event-stream content type.'), {
        code: 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_UNSUPPORTED'
      });
    }
    if (!response.body) {
      throw Object.assign(new Error('AI provider did not return a readable event stream.'), {
        code: 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_UNSUPPORTED'
      });
    }
    if (typeof response.body.getReader !== 'function') {
      await cancelProviderResponseBody(response);
      throw Object.assign(new Error('AI provider did not return a readable event stream.'), {
        code: 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_UNSUPPORTED'
      });
    }
    reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8', { fatal: true });
    const decodeStreamBytes = (bytes, options) => {
      try { return decoder.decode(bytes, options); }
      catch {
        throw Object.assign(new Error('AI provider returned invalid UTF-8 event-stream data.'), {
          code: 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_INVALID'
        });
      }
    };
    let buffer = '';
    let dataLines = [];
    let receivedBytes = 0;

    const parseData = () => {
      if (dataLines.length === 0) return null;
      const payload = dataLines.join('\n'); dataLines = [];
      if (payload === '[DONE]') { completed = true; return { done: true }; }
      try {
        const value = JSON.parse(payload);
        if (isComplete?.(value) === true) completed = true;
        return { value };
      } catch {
        throw Object.assign(new Error('AI provider returned a malformed event-stream payload.'), {
          code: 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_INVALID'
        });
      }
    };
    const processLine = line => {
      if (line === '') {
        const event = parseData();
        if (event?.value !== undefined) return event.value;
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).replace(/^ /, ''));
      }
      return undefined;
    };
    const drainLines = final => {
      const events = [];
      while (true) {
        const delimiter = /[\r\n]/.exec(buffer);
        if (!delimiter) return events;
        if (delimiter[0] === '\r' && delimiter.index === buffer.length - 1 && !final) return events;
        const line = buffer.slice(0, delimiter.index);
        const delimiterLength = delimiter[0] === '\r' && buffer[delimiter.index + 1] === '\n' ? 2 : 1;
        buffer = buffer.slice(delimiter.index + delimiterLength);
        const event = processLine(line);
        if (event !== undefined) events.push(event);
        if (completed) return events;
      }
    };
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) {
        buffer += decodeStreamBytes();
        for (const event of drainLines(true)) yield event;
        if (buffer.length) {
          const finalEvent = processLine(buffer);
          if (finalEvent !== undefined) yield finalEvent;
          buffer = '';
        }
        const finalEvent = parseData();
        if (finalEvent?.value !== undefined) yield finalEvent.value;
        break;
      }
      receivedBytes += chunk.value.byteLength;
      if (receivedBytes > maxResponseBytes) {
        throw Object.assign(new Error('AI provider event stream exceeded its response limit.'), {
          code: 'ERR_VIRGOSCORPIO_HUB_AI_OUTPUT_LIMIT'
        });
      }
      buffer += decodeStreamBytes(chunk.value, { stream: true });
      if (buffer.length > maxResponseBytes) {
        throw Object.assign(new Error('AI provider event stream exceeded its response limit.'), {
          code: 'ERR_VIRGOSCORPIO_HUB_AI_OUTPUT_LIMIT'
        });
      }
      for (const event of drainLines(false)) yield event;
      if (completed) break;
    }
    if (!completed) {
      throw Object.assign(new Error('AI provider event stream ended before its completion marker.'), {
        code: 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_INCOMPLETE'
      });
    }
    if (signal?.aborted) throw createAICancellationError(signal.reason);
  } catch (error) {
    if (timedOut) {
      const timeout = new Error('AI provider request timed out.');
      timeout.code = 'ERR_VIRGOSCORPIO_HUB_AI_TIMEOUT';
      throw timeout;
    }
    if (signal?.aborted) throw createAICancellationError(error || signal.reason);
    if (typeof error?.code === 'string' && error.code.startsWith('ERR_VIRGOSCORPIO_HUB_AI_')) throw error;
    throw createProviderTransportError(true);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abortFromCaller);
    if (!completed && !controller.signal.aborted) controller.abort(new Error('AI stream consumer stopped.'));
    try { void reader?.cancel()?.catch(() => {}); } catch { /* stream cleanup is best-effort */ }
  }
}
/**
 * Normalize only protocol-reported token counts. Missing or malformed values
 * remain null; this helper never estimates cost or fabricates usage.
 */
function normalizeTokenUsage(inputTokens, outputTokens, totalTokens, deriveTotal = true, details = {}) {
  const valid = value => Number.isSafeInteger(value) && value >= 0;
  const input = valid(inputTokens) ? inputTokens : null;
  const output = valid(outputTokens) ? outputTokens : null;
  let total = valid(totalTokens) ? totalTokens : null;
  if (deriveTotal && total === null && input !== null && output !== null && Number.isSafeInteger(input + output)) {
    total = input + output;
  }
  const normalized = { inputTokens: input, outputTokens: output, totalTokens: total };
  for (const field of ['cachedInputTokens', 'reasoningTokens', 'toolUseTokens']) {
    if (valid(details[field])) normalized[field] = details[field];
  }
  if (input === null && output === null && total === null &&
      !['cachedInputTokens', 'reasoningTokens', 'toolUseTokens'].some(field => valid(details[field]))) return null;
  return Object.freeze(normalized);
}

function normalizeChatCompletionUsage(usage) {
  if (!usage || typeof usage !== 'object' || Array.isArray(usage)) return null;
  return normalizeTokenUsage(usage.prompt_tokens, usage.completion_tokens, usage.total_tokens, true, {
    cachedInputTokens: usage.prompt_tokens_details?.cached_tokens,
    reasoningTokens: usage.completion_tokens_details?.reasoning_tokens
  });
}

function normalizeResponsesUsage(usage) {
  if (!usage || typeof usage !== 'object' || Array.isArray(usage)) return null;
  return normalizeTokenUsage(usage.input_tokens, usage.output_tokens, usage.total_tokens, true, {
    cachedInputTokens: usage.input_tokens_details?.cached_tokens,
    reasoningTokens: usage.output_tokens_details?.reasoning_tokens
  });
}

function normalizeAnthropicUsage(usage) {
  if (!usage || typeof usage !== 'object' || Array.isArray(usage)) return null;
  const valid = value => Number.isSafeInteger(value) && value >= 0;
  const uncachedInput = valid(usage.input_tokens) ? usage.input_tokens : null;
  const cacheCreationPresent = usage.cache_creation_input_tokens !== undefined;
  const cacheReadPresent = usage.cache_read_input_tokens !== undefined;
  const cacheCreation = cacheCreationPresent
    ? (valid(usage.cache_creation_input_tokens) ? usage.cache_creation_input_tokens : null) : 0;
  const cacheRead = cacheReadPresent
    ? (valid(usage.cache_read_input_tokens) ? usage.cache_read_input_tokens : null) : 0;
  const combinedInput = uncachedInput === null || cacheCreation === null || cacheRead === null ? null
    : Number.isSafeInteger(uncachedInput + cacheCreation + cacheRead)
      ? uncachedInput + cacheCreation + cacheRead : null;
  const hasCacheBreakdown = cacheCreationPresent || cacheReadPresent;
  const cachedInputTokens = hasCacheBreakdown && cacheCreation !== null && cacheRead !== null && Number.isSafeInteger(cacheCreation + cacheRead)
    ? cacheCreation + cacheRead : null;
  return normalizeTokenUsage(combinedInput, usage.output_tokens, undefined, true, { cachedInputTokens });
}

function normalizeGeminiInteractionsUsage(usage) {
  if (!usage || typeof usage !== 'object' || Array.isArray(usage)) return null;
  // Gemini's aggregate may include additional token categories; never infer it from the two component fields.
  return normalizeTokenUsage(usage.total_input_tokens, usage.total_output_tokens, usage.total_tokens, false, {
    cachedInputTokens: usage.total_cached_tokens,
    reasoningTokens: usage.total_thought_tokens,
    toolUseTokens: usage.total_tool_use_tokens
  });
}

/**
 * Return bounded diagnostic metadata only. Never retain provider error bodies,
 * arbitrary messages, URLs, headers, credentials, or raw exception objects.
 * This is descriptive telemetry, not a retry/failover classification.
 */
function normalizeProviderError(error, protocol = 'unknown') {
  const rawCode = typeof error?.code === 'string' ? error.code : '';
  const code = /^[A-Z0-9_]{1,100}$/.test(rawCode)
    ? rawCode : 'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER';
  const status = Number(error?.status);
  const httpStatus = Number.isSafeInteger(status) && status >= 100 && status <= 599
    ? status : null;
  let category = 'provider';
  if (code === 'ERR_VIRGOSCORPIO_HUB_AI_CANCELLED') category = 'cancelled';
  else if (code === 'ERR_VIRGOSCORPIO_HUB_AI_TIMEOUT' || code === 'ETIMEDOUT' || code === 'UND_ERR_CONNECT_TIMEOUT') category = 'timeout';
  else if (code === 'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_NOT_ALLOWED' || code === 'ERR_VIRGOSCORPIO_HUB_AI_EXTERNAL_CONTENT_DISABLED') category = 'policy';
  else if (code === 'ERR_VIRGOSCORPIO_HUB_AI_INPUT_LIMIT' || code === 'ERR_VIRGOSCORPIO_HUB_AI_OUTPUT_LIMIT' || code === 'ERR_VIRGOSCORPIO_HUB_AI_SCHEMA') category = 'validation';
  else if (httpStatus === 429) category = 'rate_limited';
  else if (httpStatus !== null) category = 'http';
  else if (['ERR_VIRGOSCORPIO_HUB_AI_TRANSPORT', 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_TRANSPORT'].includes(code) || /^(ECONNRESET|EPIPE|EAI_AGAIN|UND_ERR_[A-Z0-9_]+)$/.test(code)) category = 'transport';
  const safeProtocol = typeof protocol === 'string' && /^[a-z0-9][a-z0-9-]{0,63}$/.test(protocol)
    ? protocol : 'unknown';
  return Object.freeze({
    protocol: safeProtocol,
    category,
    code,
    ...(httpStatus !== null ? { httpStatus } : {})
  });
}

function createAIStreamError(message, code = 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_INVALID') {
  return Object.assign(new Error(message), { code });
}

function makeOutputInstruction(schemaName, schema) {
  return `Return only one JSON object named by this task. Do not use Markdown fences. Output must match the supplied schema (${schemaName}). Do not add keys. Schema: ${JSON.stringify(schema)}`;
}

function normalizeBedrockUsage(usage) {
  if (!usage || typeof usage !== 'object' || Array.isArray(usage)) return null;
  // Preserve absent totals as unknown; never infer provider-reported usage.
  return normalizeTokenUsage(usage.inputTokens, usage.outputTokens, usage.totalTokens, false);
}

function normalizeGeminiGenerateContentUsage(usage) {
  if (!usage || typeof usage !== 'object' || Array.isArray(usage)) return null;
  return normalizeTokenUsage(
    usage.promptTokenCount,
    usage.candidatesTokenCount,
    usage.totalTokenCount,
    false,
    {
      cachedInputTokens: usage.cachedContentTokenCount,
      reasoningTokens: usage.thoughtsTokenCount,
      toolUseTokens: usage.toolUsePromptTokenCount
    }
  );
}

function normalizeCohereUsage(meta) {
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return null;
  const billed = meta.billed_units;
  if (!billed || typeof billed !== 'object' || Array.isArray(billed)) return null;
  // Never substitute meta.tokens or infer absent billable fields/totals.
  return normalizeTokenUsage(billed.input_tokens, billed.output_tokens, billed.total_tokens, false);
}

module.exports = {
  assertProviderModel,
  isLoopbackHost,
  assertSafeProviderUrl,
  trimBaseUrl,
  parseJson,
  postJson,
  postEventStream,
  createAIStreamError,
  makeOutputInstruction,
  createAICancellationError,
  normalizeTokenUsage,
  normalizeChatCompletionUsage,
  normalizeResponsesUsage,
  normalizeAnthropicUsage,
  normalizeGeminiInteractionsUsage,
  normalizeGeminiGenerateContentUsage,
  normalizeCohereUsage,
  normalizeBedrockUsage,
  normalizeProviderError
};
