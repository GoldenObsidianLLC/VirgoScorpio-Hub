'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createRemotePluginRunner } = require('../packages/plugins/src/remote-runner');
const { MAX_OUTPUT_BYTES } = require('../packages/plugins/src/runner-limits');

const RUNNER_URL = 'https://runner.example.test';
const RUNNER_TOKEN = 'test-runner-token-that-is-at-least-32-characters';

function createRunner(options = {}) {
  return createRemotePluginRunner({
    url: RUNNER_URL,
    token: RUNNER_TOKEN,
    ...options
  });
}

function stubFetch(t, implementation) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = implementation;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });
}

function invocation() {
  return {
    imageDigest: `registry.example/plugin@sha256:${'a'.repeat(64)}`,
    action: 'test.action',
    input: {},
    requestId: 'remote-runner-output-limit-test'
  };
}

test('remote runner rejects an oversized chunked success body before JSON parsing', async t => {
  let deliveredChunks = 0;
  let cancelled = false;
  const body = new ReadableStream({
    pull(controller) {
      deliveredChunks += 1;
      controller.enqueue(Buffer.alloc(600 * 1024, 0x78));
      if (deliveredChunks === 3) controller.close();
    },
    cancel() {
      cancelled = true;
    }
  }, { highWaterMark: 0 });

  stubFetch(t, async () => new Response(body, { status: 200 }));

  await assert.rejects(
    () => createRunner().invoke(invocation()),
    { code: 'ERR_VIRGOSCORPIO_HUB_PLUGIN_OUTPUT_LIMIT' }
  );

  assert.equal(cancelled, true, 'the oversized response stream must be cancelled');
  assert.ok(deliveredChunks <= 2, 'the reader must stop at the first chunk that crosses the budget');
});

test('remote runner treats streamed bytes as authoritative when Content-Length understates the body', async t => {
  let cancelled = false;
  let deliveredChunks = 0;
  const body = new ReadableStream({
    pull(controller) {
      deliveredChunks += 1;
      controller.enqueue(Buffer.alloc(600 * 1024, 0x79));
      if (deliveredChunks === 3) controller.close();
    },
    cancel() {
      cancelled = true;
    }
  }, { highWaterMark: 0 });

  stubFetch(t, async () => new Response(body, {
    status: 200,
    headers: { 'content-length': '1' }
  }));

  await assert.rejects(
    () => createRunner().invoke(invocation()),
    { code: 'ERR_VIRGOSCORPIO_HUB_PLUGIN_OUTPUT_LIMIT' }
  );
  assert.equal(cancelled, true);
  assert.ok(deliveredChunks <= 2);
});

test('remote runner rejects oversized non-2xx response bodies before parsing error details', async t => {
  const body = JSON.stringify({ error: 'x'.repeat(MAX_OUTPUT_BYTES + 64), code: 'ERR_UPSTREAM' });
  stubFetch(t, async () => new Response(body, { status: 503 }));

  await assert.rejects(
    () => createRunner().invoke(invocation()),
    { code: 'ERR_VIRGOSCORPIO_HUB_PLUGIN_OUTPUT_LIMIT' }
  );
});

test('remote runner accepts a valid response body at exactly the shared output limit', async t => {
  const prefix = '{"result":"';
  const suffix = '"}';
  const result = 'x'.repeat(MAX_OUTPUT_BYTES - Buffer.byteLength(prefix + suffix));
  const body = prefix + result + suffix;
  assert.equal(Buffer.byteLength(body), MAX_OUTPUT_BYTES);

  stubFetch(t, async () => new Response(body, { status: 200 }));

  assert.equal(await createRunner().invoke(invocation()), result);
});

test('remote runner preserves structured non-2xx errors within the output limit', async t => {
  stubFetch(t, async () => new Response(JSON.stringify({
    error: 'The runner is busy.',
    code: 'ERR_VIRGOSCORPIO_HUB_PLUGIN_RUNNER_BUSY'
  }), { status: 429 }));

  await assert.rejects(
    () => createRunner().invoke(invocation()),
    {
      code: 'ERR_VIRGOSCORPIO_HUB_PLUGIN_RUNNER_BUSY',
      statusCode: 429,
      message: 'The runner is busy.'
    }
  );
});

test('remote runner rejects redirects before forwarding the service token', async t => {
  let capturedOptions;
  stubFetch(t, async (_url, options) => {
    capturedOptions = options;
    return new Response(JSON.stringify({ result: 'ok' }), { status: 200 });
  });

  assert.equal(await createRunner().invoke(invocation()), 'ok');
  assert.equal(capturedOptions.redirect, 'error');
});

test('remote runner retains its bounded timeout and abort behavior', async t => {
  const keepAlive = setInterval(() => {}, 1000);
  t.after(() => clearInterval(keepAlive));

  stubFetch(t, (_url, options) => new Promise((_resolve, reject) => {
    const abort = () => {
      const error = new Error('The request was aborted.');
      error.name = 'AbortError';
      reject(error);
    };
    if (options.signal.aborted) abort();
    else options.signal.addEventListener('abort', abort, { once: true });
  }));

  await assert.rejects(
    () => createRunner({ timeoutMs: 20 }).invoke(invocation()),
    { code: 'ERR_VIRGOSCORPIO_HUB_PLUGIN_TIMEOUT' }
  );
});
