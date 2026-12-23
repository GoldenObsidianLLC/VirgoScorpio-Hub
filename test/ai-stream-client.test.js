'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { consumeAIStream } = require('../apps/admin/assets/ai-stream');

const requestId = '8d9d4ec3-80d9-4f13-9db5-8e27d68f5b11';
function event(type, sequence, data) {
  return 'event: ' + type + '\n' + 'data: ' + JSON.stringify({
    version: 1, requestId, sequence, type, data
  }) + '\n\n';
}
function successFrames() {
  return event('stream.started', 0, { taskType: 'content_assist', outputMode: 'validated-result' }) +
    event('stream.completed', 1, {
      result: { text: 'A clearer paragraph with café details.', status: 'suggestion', saved: false, humanReviewRequired: true },
      validation: { valid: true },
      usage: { inputTokens: 10, outputTokens: 8, totalTokens: 18 }
    });
}
function streamResponse(chunks) {
  const body = new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    }
  });
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream; charset=utf-8' } });
}
function byteChunks(value, sizes) {
  const bytes = new TextEncoder().encode(value);
  const chunks = [];
  let offset = 0;
  for (const size of sizes) {
    if (offset >= bytes.length) break;
    chunks.push(bytes.slice(offset, offset + size));
    offset += size;
  }
  if (offset < bytes.length) chunks.push(bytes.slice(offset));
  return chunks;
}

test('AI stream client parses fragmented UTF-8 frames and accepts only validated completion', async () => {
  const started = [];
  const bytes = new TextEncoder().encode(successFrames());
  const chunks = [];
  for (let offset = 0; offset < bytes.length; offset += 3) chunks.push(bytes.slice(offset, offset + 3));
  const result = await consumeAIStream(streamResponse(chunks), { onStarted: data => started.push(data) });
  assert.deepEqual(started, [{ taskType: 'content_assist', outputMode: 'validated-result' }]);
  assert.equal(result.result.text, 'A clearer paragraph with café details.');
  assert.equal(result.result.saved, false);
  assert.equal(result.validation.valid, true);
  assert.equal(result.usage.totalTokens, 18);
});

test('AI stream client accepts multiple events in one network chunk', async () => {
  const result = await consumeAIStream(streamResponse([new TextEncoder().encode(successFrames())]));
  assert.equal(result.result.text, 'A clearer paragraph with café details.');
});

test('AI stream client rejects sequence gaps, mismatched event names, and missing terminal completion', async () => {
  const started = event('stream.started', 0, { taskType: 'content_assist', outputMode: 'validated-result' });
  await assert.rejects(
    consumeAIStream(streamResponse([new TextEncoder().encode(started + event('stream.completed', 2, {
      result: { text: 'bad', saved: false, humanReviewRequired: true }, validation: { valid: true }
    }))])),
    { code: 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_INVALID' }
  );
  await assert.rejects(
    consumeAIStream(streamResponse([new TextEncoder().encode(started.replace('event: stream.started', 'event: stream.failed'))])),
    { code: 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_INVALID' }
  );
  await assert.rejects(
    consumeAIStream(streamResponse([new TextEncoder().encode(started)])),
    { code: 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_INCOMPLETE' }
  );
});

test('AI stream client rejects unvalidated completion and any event after terminal completion', async () => {
  const started = event('stream.started', 0, { taskType: 'content_assist', outputMode: 'validated-result' });
  const invalid = event('stream.completed', 1, {
    result: { text: 'unvalidated', saved: false, humanReviewRequired: true },
    validation: { valid: false }
  });
  await assert.rejects(
    consumeAIStream(streamResponse([new TextEncoder().encode(started + invalid)])),
    { code: 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_INVALID' }
  );
  await assert.rejects(
    consumeAIStream(streamResponse([new TextEncoder().encode(successFrames() + event('stream.started', 2, {
      taskType: 'content_assist', outputMode: 'validated-result'
    }))])),
    { code: 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_EVENT_ORDER' }
  );
});

test('AI stream client surfaces bounded terminal failure without accepting partial output', async () => {
  const frames = event('stream.started', 0, { taskType: 'content_assist', outputMode: 'validated-result' }) +
    event('stream.failed', 1, {
      error: { code: 'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_HTTP', category: 'provider' },
      partialOutputDisposition: 'discard'
    });
  await assert.rejects(
    consumeAIStream(streamResponse([new TextEncoder().encode(frames)])),
    { code: 'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_HTTP', message: /partial output was discarded/ }
  );
});

test('AI stream client reports preflight JSON errors before reading SSE', async () => {
  const response = new Response(JSON.stringify({
    error: 'Consumer-facing AI streaming is disabled by deployment policy.',
    code: 'ERR_VIRGOSCORPIO_HUB_AI_STREAMING_DISABLED'
  }), { status: 503, headers: { 'content-type': 'application/json' } });
  await assert.rejects(
    consumeAIStream(response),
    { code: 'ERR_VIRGOSCORPIO_HUB_AI_STREAMING_DISABLED', message: /disabled by deployment policy/ }
  );
});

test('AI stream client rejects non-event-stream success responses', async () => {
  const response = new Response('not a stream', { status: 200, headers: { 'content-type': 'text/plain' } });
  await assert.rejects(consumeAIStream(response), { code: 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_CONTENT_TYPE' });
});

test('AI stream client handles CRLF pairs split across network chunks', async () => {
  const bytes = new TextEncoder().encode(successFrames().replace(/\n/g, '\r\n'));
  const chunks = Array.from(bytes, byte => Uint8Array.of(byte));
  const result = await consumeAIStream(streamResponse(chunks));
  assert.equal(result.result.text, 'A clearer paragraph with café details.');
});
