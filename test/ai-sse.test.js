'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createAIStreamWriter } = require('../packages/ai/src/sse');

function response({ backpressure = false } = {}) {
  const res = new EventEmitter();
  res.frames = [];
  res.headers = null;
  res.destroyed = false;
  res.writableEnded = false;
  res.writeHead = (status, headers) => { res.status = status; res.headers = headers; };
  res.write = frame => {
    res.frames.push(frame);
    if (backpressure) {
      setImmediate(() => res.emit('drain'));
      return false;
    }
    return true;
  };
  res.end = () => { res.writableEnded = true; res.emit('finish'); };
  return res;
}

test('AI SSE writer emits versioned envelopes with monotonic sequence and one terminal result', async () => {
  const res = response();
  const writer = createAIStreamWriter({ response: res, requestId: 'request_12345678' });
  writer.begin();
  await writer.emit('stream.started', { taskType: 'content_assist', outputMode: 'validated-result' });
  await writer.complete({ result: { text: 'validated' }, validation: { valid: true } });

  assert.equal(res.status, 200);
  assert.equal(res.headers['content-type'], 'text/event-stream; charset=utf-8');
  assert.equal(res.headers['cache-control'], 'no-store, no-transform');
  assert.equal(res.headers['x-accel-buffering'], 'no');
  assert.equal(res.frames.length, 2);
  const events = res.frames.map(frame => {
    const [eventLine, dataLine] = frame.trim().split('\n');
    const payload = JSON.parse(dataLine.slice('data: '.length));
    assert.equal(eventLine, 'event: ' + payload.type);
    return payload;
  });
  assert.deepEqual(events.map(event => event.sequence), [0, 1]);
  assert.deepEqual(events.map(event => event.type), ['stream.started', 'stream.completed']);
  assert.equal(events[1].data.validation.valid, true);
  assert.equal(writer.terminal, true);
  assert.equal(res.writableEnded, true);
  await assert.rejects(() => writer.emit('stream.failed', {}), { code: 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_STATE' });
});

test('AI SSE writer awaits backpressure before resolving an event write', async () => {
  const res = response({ backpressure: true });
  const writer = createAIStreamWriter({ response: res, requestId: 'request_12345678' });
  writer.begin();
  await writer.emit('stream.started', { taskType: 'content_assist', outputMode: 'validated-result' });
  assert.equal(writer.sequence, 1);
});

test('AI SSE writer rejects event and total byte budget overflow before writing', async () => {
  const res = response();
  const writer = createAIStreamWriter({
    response: res,
    requestId: 'request_12345678',
    maxEventBytes: 1024,
    maxTotalBytes: 1024
  });
  writer.begin();
  await assert.rejects(() => writer.emit('stream.started', { text: 'x'.repeat(1100) }), {
    code: 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_BUDGET'
  });
  assert.equal(res.frames.length, 0);
  assert.equal(writer.sequence, 0);
});

test('AI SSE writer rejects invalid state and unknown event types', async () => {
  const res = response();
  const writer = createAIStreamWriter({ response: res, requestId: 'request_12345678' });
  await assert.rejects(() => writer.emit('stream.started', {}), { code: 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_STATE' });
  writer.begin();
  await assert.rejects(() => writer.emit('provider.raw', {}), { code: 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_EVENT' });
  assert.throws(() => writer.end(), { code: 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_STATE' });
});

test('AI SSE writer aborts a blocked write and releases response listeners', async () => {
  const res = response();
  res.write = frame => { res.frames.push(frame); return res.frames.length > 1; };
  const controller = new AbortController();
  const writer = createAIStreamWriter({ response: res, requestId: 'request_12345678', signal: controller.signal });
  writer.begin();
  const pending = writer.emit('stream.started', { taskType: 'content_assist', outputMode: 'validated-result' });
  controller.abort();
  await assert.rejects(pending, { code: 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_CANCELLED' });
  assert.equal(res.listenerCount('drain'), 0);
  assert.equal(res.listenerCount('close'), 0);
  assert.equal(res.listenerCount('error'), 0);
  await writer.cancel({ reason: 'client_disconnect', providerOutcome: 'unknown' });
  assert.equal(writer.terminal, true);
  assert.equal(res.writableEnded, true);
});

test('AI SSE writer destroys no data and fails closed when downstream backpressure exceeds its deadline', async () => {
  const res = response();
  res.write = frame => { res.frames.push(frame); return false; };
  const writer = createAIStreamWriter({
    response: res,
    requestId: 'request_12345678',
    maxDrainMs: 100
  });
  writer.begin();
  await assert.rejects(() => writer.emit('stream.started', {
    taskType: 'content_assist', outputMode: 'validated-result'
  }), { code: 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_WRITE_TIMEOUT' });
  assert.equal(res.listenerCount('drain'), 0);
  assert.equal(res.listenerCount('close'), 0);
  assert.equal(res.listenerCount('error'), 0);
});
