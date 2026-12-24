'use strict';

const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { SERVICES } = require('./ci/docker-test-services');

const ROOT = path.resolve(__dirname, '..');
const BACKEND_HOST = '127.0.0.1';
const BACKEND_PORT = 3010;
const PROXY_HOST = '127.0.0.1';
const PROXY_PORT = 18080;
const configPath = path.join(ROOT, 'docker', 'nginx', 'ai-stream-proxy.conf');
const configText = fs.readFileSync(configPath, 'utf8');
const timers = new Set();
let disconnectCount = 0;

function delay(ms) {
  return new Promise(resolve => {
    const timer = setTimeout(() => {
      timers.delete(timer);
      resolve();
    }, ms);
    timers.add(timer);
  });
}

function withTimeout(promise, ms, description) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(description + ' timed out.')), ms);
    })
  ]).finally(() => clearTimeout(timer));
}

function writeEvent(response, event, data) {
  response.write('event: ' + event + '\n');
  response.write('data: ' + JSON.stringify(data) + '\n\n');
}

function writeSseHeaders(response) {
  response.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-store, no-transform',
    'x-accel-buffering': 'no',
    'x-content-type-options': 'nosniff'
  });
  response.flushHeaders();
}

const server = http.createServer((request, response) => {
  const pathname = new URL(request.url, 'http://localhost').pathname;
  if (pathname === '/health') {
    response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    response.end(JSON.stringify({ ok: true, disconnectCount }));
    return;
  }
  if (pathname === '/stream') {
    writeSseHeaders(response);
    writeEvent(response, 'stream.started', { version: 1 });
    const timer = setTimeout(() => {
      timers.delete(timer);
      if (response.destroyed) return;
      writeEvent(response, 'stream.completed', { version: 1 });
      response.end();
    }, 1_500);
    timers.add(timer);
    response.once('close', () => {
      clearTimeout(timer);
      timers.delete(timer);
    });
    return;
  }
  if (pathname === '/idle') {
    writeSseHeaders(response);
    writeEvent(response, 'stream.started', { version: 1 });
    const timer = setTimeout(() => {
      timers.delete(timer);
      if (response.destroyed) return;
      writeEvent(response, 'stream.completed', { version: 1 });
      response.end();
    }, 2_500);
    timers.add(timer);
    response.once('close', () => {
      clearTimeout(timer);
      timers.delete(timer);
    });
    return;
  }
  if (pathname === '/disconnect') {
    writeSseHeaders(response);
    writeEvent(response, 'stream.started', { version: 1 });
    const timer = setTimeout(() => {
      timers.delete(timer);
      if (!response.destroyed) response.end();
    }, 10_000);
    timers.add(timer);
    response.once('close', () => {
      clearTimeout(timer);
      timers.delete(timer);
      if (!response.writableEnded) disconnectCount += 1;
    });
    return;
  }
  if (pathname === '/upload-stream' && request.method === 'POST') {
    let firstChunk = false;
    request.on('data', chunk => {
      if (firstChunk) return;
      firstChunk = true;
      writeSseHeaders(response);
      writeEvent(response, 'upload.received', { bytes: chunk.length });
    });
    request.on('end', () => {
      if (!firstChunk) writeSseHeaders(response);
      writeEvent(response, 'stream.completed', { version: 1 });
      response.end();
    });
    return;
  }
  response.writeHead(404, { 'cache-control': 'no-store' });
  response.end();
});

function openGet(pathname, headers = {}) {
  return new Promise((resolve, reject) => {
    const request = http.get({
      hostname: PROXY_HOST,
      port: PROXY_PORT,
      path: pathname,
      headers,
      timeout: 6_000
    }, resolve);
    request.once('error', reject);
    request.once('timeout', () => request.destroy(new Error('Proxy request timed out.')));
  });
}

function openPost(pathname) {
  return http.request({
    hostname: PROXY_HOST,
    port: PROXY_PORT,
    path: pathname,
    method: 'POST',
    headers: { 'content-type': 'application/octet-stream' },
    timeout: 6_000
  });
}

async function readNext(iterator, description, timeoutMs = 2_000) {
  return withTimeout(iterator.next(), timeoutMs, description);
}

async function waitForProxy() {
  let lastError;
  for (let attempt = 0; attempt < 30; attempt += 1) {
    try {
      const response = await openGet('/health');
      const chunks = [];
      for await (const chunk of response) chunks.push(chunk);
      if (response.statusCode === 200 && JSON.parse(Buffer.concat(chunks).toString('utf8')).ok === true) return;
      lastError = new Error('Nginx returned an unexpected readiness response.');
    } catch (error) {
      lastError = error;
    }
    await delay(250);
  }
  throw new Error('Nginx reverse proxy did not become ready (' + (lastError?.code || lastError?.name || 'unknown') + ').');
}

async function readHealth() {
  const response = await openGet('/health');
  const chunks = [];
  for await (const chunk of response) chunks.push(chunk);
  assert.equal(response.statusCode, 200);
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

async function run() {
  for (const directive of [
    'gzip off;',
    'proxy_buffering off;',
    'proxy_request_buffering off;',
    'proxy_ignore_client_abort off;',
    'proxy_read_timeout 5s;'
  ]) {
    assert.ok(configText.includes(directive), 'Nginx config must contain ' + directive);
  }

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(BACKEND_PORT, BACKEND_HOST, resolve);
  });
  await waitForProxy();

  const streamStartedAt = performance.now();
  const streamResponse = await openGet('/stream', { 'accept-encoding': 'gzip' });
  assert.equal(streamResponse.statusCode, 200);
  assert.ok(String(streamResponse.headers['content-type']).startsWith('text/event-stream'));
  assert.equal(streamResponse.headers['content-encoding'], undefined, 'SSE responses must not be compressed.');
  assert.match(String(streamResponse.headers['cache-control']), /no-store/);
  const streamIterator = streamResponse[Symbol.asyncIterator]();
  const firstStreamChunk = await readNext(streamIterator, 'first SSE event', 1_200);
  const firstChunkMs = Math.round(performance.now() - streamStartedAt);
  assert.equal(firstStreamChunk.done, false);
  assert.ok(firstStreamChunk.value.toString('utf8').includes('stream.started'));
  assert.ok(firstChunkMs < 1_200, 'The first SSE event must flush before the delayed completion event.');
  const finalStreamChunk = await readNext(streamIterator, 'terminal SSE event', 2_500);
  assert.equal(finalStreamChunk.done, false);
  assert.ok(finalStreamChunk.value.toString('utf8').includes('stream.completed'));
  assert.equal((await readNext(streamIterator, 'stream end', 1_000)).done, true);

  const uploadRequest = openPost('/upload-stream');
  uploadRequest.write('first-request-chunk');
  const uploadResponse = await withTimeout(new Promise((resolve, reject) => {
    uploadRequest.once('response', resolve);
    uploadRequest.once('error', reject);
  }), 1_500, 'upstream request-body streaming').catch(error => {
    uploadRequest.destroy();
    throw error;
  });
  assert.equal(uploadResponse.statusCode, 200);
  const uploadIterator = uploadResponse[Symbol.asyncIterator]();
  const uploadFirstChunk = await readNext(uploadIterator, 'streamed upload response', 1_000);
  assert.equal(uploadFirstChunk.done, false);
  assert.ok(uploadFirstChunk.value.toString('utf8').includes('upload.received'));
  uploadRequest.end('final-request-chunk');
  const uploadFinalChunk = await readNext(uploadIterator, 'upload completion event', 1_500);
  assert.equal(uploadFinalChunk.done, false);
  assert.ok(uploadFinalChunk.value.toString('utf8').includes('stream.completed'));
  assert.equal((await readNext(uploadIterator, 'upload stream end', 1_000)).done, true);

  const idleStartedAt = performance.now();
  const idleResponse = await openGet('/idle');
  const idleIterator = idleResponse[Symbol.asyncIterator]();
  const idleFirst = await readNext(idleIterator, 'initial idle-stream event', 1_200);
  assert.ok(idleFirst.value.toString('utf8').includes('stream.started'));
  const idleFinal = await readNext(idleIterator, 'idle-stream event after 2.5 seconds', 4_000);
  assert.ok(idleFinal.value.toString('utf8').includes('stream.completed'));
  const idleStreamSurvivedMs = Math.round(performance.now() - idleStartedAt);
  assert.ok(idleStreamSurvivedMs >= 2_300, 'The idle-stream probe must exercise the configured read-timeout window.');
  assert.equal((await readNext(idleIterator, 'idle stream end', 1_000)).done, true);

  const disconnectResponse = await openGet('/disconnect');
  const disconnectIterator = disconnectResponse[Symbol.asyncIterator]();
  const disconnectFirst = await readNext(disconnectIterator, 'disconnect test event', 1_200);
  assert.ok(disconnectFirst.value.toString('utf8').includes('stream.started'));
  disconnectResponse.destroy();
  let observedDisconnect = false;
  for (let attempt = 0; attempt < 20; attempt += 1) {
    if ((await readHealth()).disconnectCount > 0) {
      observedDisconnect = true;
      break;
    }
    await delay(100);
  }
  assert.equal(observedDisconnect, true, 'Downstream disconnect must close the upstream request.');

  const configSha256 = createHash('sha256').update(configText).digest('hex');
  const proxyImageDigest = process.env.VIRGOSCORPIO_HUB_TEST_NGINX_IMAGE_DIGEST || null;
  if (process.env.CI === 'true' && !/@sha256:[a-f0-9]{64}$/i.test(proxyImageDigest || '')) {
    throw new Error('CI Nginx proxy qualification requires the verified container image digest.');
  }
  const sourceRevision = execFileSync('git', ['rev-parse', 'HEAD'], {
    cwd: ROOT,
    encoding: 'utf8',
    windowsHide: true
  }).trim();
  const evidence = {
    schemaVersion: 'virgoscorpio_hub.ai_stream_proxy_qualification/v1',
    status: 'PASS',
    sourceRevision,
    proxyImage: SERVICES.nginx.image,
    proxyImageDigest,
    nginxConfigSha256: configSha256,
    observed: {
      firstSseEventFlushMs: firstChunkMs,
      requestBodyForwardedBeforeUploadCompletion: true,
      idleStreamSurvivedMs,
      downstreamDisconnectPropagated: observedDisconnect,
      compressionDisabled: true
    }
  };
  const evidenceDirectory = path.join(ROOT, 'artifacts', 'evidence');
  fs.mkdirSync(evidenceDirectory, { recursive: true });
  fs.writeFileSync(path.join(evidenceDirectory, 'ai-stream-proxy-qualification.json'), JSON.stringify(evidence, null, 2) + '\n', { encoding: 'utf8' });
  process.stdout.write(JSON.stringify(evidence, null, 2) + '\n');
}

run().catch(error => {
  process.stderr.write('AI streaming Nginx proxy qualification failed: ' + (error?.message || 'unknown error') + '\n');
  process.exitCode = 1;
}).finally(async () => {
  for (const timer of timers) clearTimeout(timer);
  timers.clear();
  await new Promise(resolve => server.close(resolve));
});
