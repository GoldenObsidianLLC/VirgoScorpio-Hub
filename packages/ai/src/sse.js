'use strict';

const EVENT_TYPES = new Set([
  'stream.started',
  'stream.completed',
  'stream.failed',
  'stream.cancelled'
]);

function streamError(code, message) {
  return Object.assign(new Error(message), { code });
}

function waitForDrain(response, signal, timeoutMs) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let timer = null;
    const cleanup = () => {
      if (timer) clearTimeout(timer);
      response.off('drain', onDrain);
      response.off('close', onClose);
      response.off('error', onError);
      signal?.removeEventListener('abort', onAbort);
    };
    const finish = (callback, value) => {
      if (settled) return;
      settled = true;
      cleanup();
      callback(value);
    };
    const onDrain = () => finish(resolve);
    const onClose = () => finish(reject, streamError(
      'ERR_VIRGOSCORPIO_HUB_AI_STREAM_DISCONNECTED',
      'The AI stream response closed before the write drained.'
    ));
    const onError = () => finish(reject, streamError(
      'ERR_VIRGOSCORPIO_HUB_AI_STREAM_WRITE_FAILED',
      'The AI stream response write failed.'
    ));
    const onAbort = () => finish(reject, streamError(
      'ERR_VIRGOSCORPIO_HUB_AI_STREAM_CANCELLED',
      'The AI stream was cancelled.'
    ));
    const onTimeout = () => finish(reject, streamError(
      'ERR_VIRGOSCORPIO_HUB_AI_STREAM_WRITE_TIMEOUT',
      'The AI stream response did not drain before its write deadline.'
    ));
    response.once('drain', onDrain);
    response.once('close', onClose);
    response.once('error', onError);
    signal?.addEventListener('abort', onAbort, { once: true });
    timer = setTimeout(onTimeout, timeoutMs);
    if (signal?.aborted) onAbort();
    else if (response.destroyed || response.writableEnded) onClose();
  });
}

function createAIStreamWriter({
  response,
  requestId,
  maxEventBytes = 160 * 1024,
  maxTotalBytes = 192 * 1024,
  maxDrainMs = 10_000,
  signal
} = {}) {
  if (!response || typeof response.writeHead !== 'function' || typeof response.write !== 'function' || typeof response.end !== 'function') {
    throw new TypeError('A writable HTTP response is required.');
  }
  if (typeof requestId !== 'string' || !/^[A-Za-z0-9_-]{8,80}$/.test(requestId)) {
    throw new TypeError('A valid requestId is required.');
  }
  if (!Number.isSafeInteger(maxEventBytes) || maxEventBytes < 1024 ||
      !Number.isSafeInteger(maxTotalBytes) || maxTotalBytes < maxEventBytes ||
      !Number.isSafeInteger(maxDrainMs) || maxDrainMs < 100 || maxDrainMs > 60_000) {
    throw new RangeError('AI stream byte limits are invalid.');
  }

  let sequence = 0;
  let totalBytes = 0;
  let started = false;
  let terminal = false;
  let writing = false;

  function begin() {
    if (started) throw streamError('ERR_VIRGOSCORPIO_HUB_AI_STREAM_STATE', 'The AI stream has already started.');
    if (response.destroyed || response.writableEnded) throw streamError('ERR_VIRGOSCORPIO_HUB_AI_STREAM_DISCONNECTED', 'The AI stream response is not writable.');
    response.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store, no-transform',
      'x-accel-buffering': 'no',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer'
    });
    started = true;
  }

  async function emit(type, data, { terminal: isTerminal = false, allowAborted = false } = {}) {
    if (!started || terminal || writing) {
      throw streamError('ERR_VIRGOSCORPIO_HUB_AI_STREAM_STATE', 'The AI stream is not in a writable state.');
    }
    if (!EVENT_TYPES.has(type)) throw streamError('ERR_VIRGOSCORPIO_HUB_AI_STREAM_EVENT', 'The AI stream event type is unsupported.');
    if (signal?.aborted && !allowAborted) throw streamError('ERR_VIRGOSCORPIO_HUB_AI_STREAM_CANCELLED', 'The AI stream was cancelled.');
    const envelope = { version: 1, requestId, sequence, type, data };
    const frame = 'event: ' + type + '\n' + 'data: ' + JSON.stringify(envelope) + '\n\n';
    const bytes = Buffer.byteLength(frame, 'utf8');
    if (bytes > maxEventBytes || totalBytes + bytes > maxTotalBytes) {
      throw streamError('ERR_VIRGOSCORPIO_HUB_AI_STREAM_BUDGET', 'The AI stream exceeded its event byte budget.');
    }

    writing = true;
    try {
      if (response.destroyed || response.writableEnded) {
        throw streamError('ERR_VIRGOSCORPIO_HUB_AI_STREAM_DISCONNECTED', 'The AI stream response is not writable.');
      }
      const accepted = response.write(frame);
      totalBytes += bytes;
      sequence += 1;
      if (isTerminal) terminal = true;
      if (!accepted) await waitForDrain(response, allowAborted ? undefined : signal, maxDrainMs);
    } finally {
      writing = false;
    }
  }

  async function complete(data) {
    await emit('stream.completed', data, { terminal: true });
    response.end();
  }

  async function fail(data) {
    await emit('stream.failed', data, { terminal: true });
    response.end();
  }

  async function cancel(data) {
    await emit('stream.cancelled', data, { terminal: true, allowAborted: true });
    response.end();
  }

  return Object.freeze({
    begin,
    emit,
    complete,
    fail,
    cancel,
    end() {
      if (!terminal) throw streamError('ERR_VIRGOSCORPIO_HUB_AI_STREAM_STATE', 'An AI stream cannot end before a terminal event.');
      if (!response.writableEnded && !response.destroyed) response.end();
    },
    get sequence() { return sequence; },
    get totalBytes() { return totalBytes; },
    get terminal() { return terminal; },
    get started() { return started; }
  });
}

module.exports = { createAIStreamWriter };
