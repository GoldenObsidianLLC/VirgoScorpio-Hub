'use strict';

const { getTraceContext, getTraceparent } = require('../../observability/src/trace-context');
const { withClientSpan } = require('../../observability/src/tracing');
const { MAX_OUTPUT_BYTES } = require('./runner-limits');

function outputLimitError() {
  const error = new Error('Plugin runner response exceeded its output limit.');
  error.code = 'ERR_VIRGOSCORPIO_HUB_PLUGIN_OUTPUT_LIMIT';
  return error;
}

async function readBoundedResponseBody(response) {
  const contentLength = Number(response.headers?.get?.('content-length'));
  if (Number.isFinite(contentLength) && contentLength > MAX_OUTPUT_BYTES) {
    try { await response.body?.cancel?.(); } catch {}
    throw outputLimitError();
  }

  if (!response.body) return Buffer.alloc(0);
  if (typeof response.body.getReader !== 'function') {
    // Do not fall back to json()/arrayBuffer(): either could allocate an unbounded body.
    throw new Error('Plugin runner response does not expose a readable byte stream.');
  }

  const reader = response.body.getReader();
  const chunks = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!(value instanceof Uint8Array)) {
        throw new Error('Plugin runner response stream returned a non-byte chunk.');
      }
      const chunkBytes = value.byteLength;
      if (chunkBytes > MAX_OUTPUT_BYTES - totalBytes) {
        try { await reader.cancel(); } catch {}
        throw outputLimitError();
      }
      // Reuse the bounded Uint8Array backing store instead of copying before the size check.
      chunks.push(Buffer.from(value.buffer, value.byteOffset, chunkBytes));
      totalBytes += chunkBytes;
    }
    return Buffer.concat(chunks, totalBytes);
  } finally {
    try { reader.releaseLock(); } catch {}
  }
}

function createRemotePluginRunner({
  url = process.env.VIRGOSCORPIO_HUB_PLUGIN_RUNNER_URL,
  token = process.env.VIRGOSCORPIO_HUB_PLUGIN_RUNNER_TOKEN,
  timeoutMs = 8000,
  allowHttpInternal = process.env.PLUGIN_RUNNER_ALLOW_HTTP_INTERNAL === 'true'
} = {}) {
  let endpoint = null;
  if (url) {
    endpoint = new URL(url);
    if (endpoint.protocol !== 'https:' && !(allowHttpInternal && endpoint.protocol === 'http:')) {
      throw new Error('Plugin runner URL must use HTTPS unless internal HTTP is explicitly enabled.');
    }
    if (endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
      throw new Error('Plugin runner URL must not embed credentials, query parameters, or a fragment.');
    }
  }

  return Object.freeze({
    async invoke(payload) {
      return withClientSpan('plugin_runner.invoke', {
        'virgoscorpio_hub.component': 'plugins',
        'virgoscorpio_hub.operation': 'invoke'
      }, async () => {
        if (!endpoint || typeof token !== 'string' || token.length < 32) {
          const error = new Error('Secure plugin execution is disabled until an isolated plugin-runner service and strong service token are configured.');
          error.code = 'ERR_VIRGOSCORPIO_HUB_PLUGIN_RUNTIME_DISABLED';
          throw error;
        }

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        timer.unref?.();
        try {
          const headers = {
            'content-type': 'application/json',
            authorization: 'Bearer ' + token
          };
          const traceparent = getTraceparent();
          const traceContext = getTraceContext();
          if (traceparent) headers.traceparent = traceparent;
          if (traceContext?.requestId) headers['x-request-id'] = traceContext.requestId;

          const response = await fetch(new URL('/v1/invoke', endpoint), {
            method: 'POST',
            redirect: 'error',
            signal: controller.signal,
            headers,
            body: JSON.stringify(payload)
          });
          const responseBody = await readBoundedResponseBody(response);
          let data = {};
          try { data = JSON.parse(responseBody.toString('utf8')); } catch { /* Preserve the existing empty-body/invalid-JSON fallback. */ }
          if (!response.ok) {
            const error = new Error(data.error || 'Plugin runner rejected the invocation.');
            error.code = data.code || 'ERR_VIRGOSCORPIO_HUB_PLUGIN_RUNNER';
            error.statusCode = response.status;
            throw error;
          }
          return data.result;
        } catch (error) {
          if (error.name === 'AbortError') {
            error.code = 'ERR_VIRGOSCORPIO_HUB_PLUGIN_TIMEOUT';
            error.message = 'Plugin runner request timed out.';
          }
          throw error;
        } finally {
          clearTimeout(timer);
        }
      });
    }
  });
}

module.exports = { createRemotePluginRunner };
