'use strict';

(function attach(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.VSHAIStream = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function createAIStreamClient() {
  const EVENT_TYPES = new Set(['stream.started', 'stream.completed', 'stream.failed', 'stream.cancelled']);

  function streamError(message, code = 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_INCOMPLETE') {
    return Object.assign(new Error(message), { code });
  }

  async function consumeAIStream(response, { onStarted = () => {}, signal } = {}) {
    if (!response || typeof response.ok !== 'boolean') throw new TypeError('A Fetch Response is required.');
    if (!response.ok) {
      let payload = null;
      try { payload = await response.json(); } catch { /* Keep the bounded HTTP fallback below. */ }
      throw streamError(
        typeof payload?.error === 'string' ? payload.error.slice(0, 300) : 'AI assistance is unavailable.',
        typeof payload?.code === 'string' && /^ERR_VIRGOSCORPIO_HUB_[A-Z0-9_]{1,100}$/.test(payload.code)
          ? payload.code
          : 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_HTTP'
      );
    }
    if (!/^text\/event-stream(?:\s*;|$)/i.test(response.headers?.get('content-type') || '') ||
        !response.body || typeof response.body.getReader !== 'function') {
      throw streamError('The AI stream response did not use the expected event-stream format.', 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_CONTENT_TYPE');
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let buffer = '';
    let pendingCarriageReturn = false;
    let expectedSequence = 0;
    let requestId = null;
    let started = false;
    let terminal = false;
    let completed = null;

    function dispatch(frame) {
      let eventName = '';
      const dataLines = [];
      for (const line of frame.split('\n')) {
        if (!line || line.startsWith(':')) continue;
        const separator = line.indexOf(':');
        const field = separator < 0 ? line : line.slice(0, separator);
        let value = separator < 0 ? '' : line.slice(separator + 1);
        if (value.startsWith(' ')) value = value.slice(1);
        if (field === 'event') eventName = value;
        else if (field === 'data') dataLines.push(value);
      }
      if (!dataLines.length) return;
      if (terminal) throw streamError('The AI stream emitted an event after its terminal event.', 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_EVENT_ORDER');
      let envelope;
      try { envelope = JSON.parse(dataLines.join('\n')); } catch {
        throw streamError('The AI stream contained invalid event JSON.', 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_INVALID');
      }
      if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope) ||
          envelope.version !== 1 || typeof envelope.requestId !== 'string' ||
          envelope.requestId.length < 8 || envelope.requestId.length > 80 ||
          !Number.isSafeInteger(envelope.sequence) || envelope.sequence !== expectedSequence ||
          !EVENT_TYPES.has(envelope.type) || envelope.type !== eventName ||
          !envelope.data || typeof envelope.data !== 'object' || Array.isArray(envelope.data)) {
        throw streamError('The AI stream event envelope was invalid or out of order.', 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_INVALID');
      }
      if (requestId === null) requestId = envelope.requestId;
      else if (requestId !== envelope.requestId) throw streamError('The AI stream request identifier changed.', 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_INVALID');
      expectedSequence += 1;

      if (envelope.type === 'stream.started') {
        if (started || envelope.sequence !== 0 || envelope.data.taskType !== 'content_assist' ||
            envelope.data.outputMode !== 'validated-result') {
          throw streamError('The AI stream start event was invalid.', 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_INVALID');
        }
        started = true;
        onStarted(envelope.data);
        return;
      }
      if (!started) throw streamError('The AI stream ended before it started.', 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_EVENT_ORDER');
      if (envelope.type === 'stream.completed') {
        const result = envelope.data.result;
        if (envelope.data.validation?.valid !== true || !result || typeof result !== 'object' ||
            typeof result.text !== 'string' || result.saved !== false || envelope.data.result.humanReviewRequired !== true) {
          throw streamError('The AI stream did not provide a validated, review-required result.', 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_INVALID');
        }
        terminal = true;
        completed = envelope.data;
        return;
      }
      terminal = true;
      const code = envelope.type === 'stream.failed' && typeof envelope.data.error?.code === 'string' &&
        /^ERR_VIRGOSCORPIO_HUB_[A-Z0-9_]{1,100}$/.test(envelope.data.error.code)
        ? envelope.data.error.code
        : 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_CANCELLED';
      throw streamError(
        envelope.type === 'stream.failed' ? 'AI assistance could not be completed. Any partial output was discarded.' : 'AI assistance was cancelled. No partial output was accepted.',
        code
      );
    }

    try {
      while (!terminal) {
        if (signal?.aborted) throw streamError('AI assistance was cancelled.', 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_CANCELLED');
        const chunk = await reader.read();
        let decoded = decoder.decode(chunk.value || new Uint8Array(), { stream: !chunk.done });
        if (pendingCarriageReturn) {
          if (decoded.startsWith('\n')) decoded = decoded.slice(1);
          buffer += '\n';
          pendingCarriageReturn = false;
        }
        if (!chunk.done && decoded.endsWith('\r')) {
          decoded = decoded.slice(0, -1);
          pendingCarriageReturn = true;
        }
        buffer += decoded.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
        if (chunk.done && pendingCarriageReturn) {
          buffer += '\n';
          pendingCarriageReturn = false;
        }
        let boundary;
        while ((boundary = buffer.indexOf('\n\n')) !== -1) {
          const frame = buffer.slice(0, boundary);
          buffer = buffer.slice(boundary + 2);
          dispatch(frame);
        }
        if (chunk.done) {
          if (buffer.trim()) throw streamError('The AI stream ended with an incomplete event.', 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_INCOMPLETE');
          break;
        }
      }
      if (!completed) throw streamError('The AI stream closed without a validated completion event.', 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_INCOMPLETE');
      return completed;
    } finally {
      try { await reader.cancel(); } catch { /* The stream may already be closed or errored. */ }
      try { reader.releaseLock(); } catch { /* Ignore an already released reader. */ }
    }
  }

  return Object.freeze({ consumeAIStream });
});
