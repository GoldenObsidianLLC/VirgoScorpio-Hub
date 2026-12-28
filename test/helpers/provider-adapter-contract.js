'use strict';

const http = require('node:http');
const { once } = require('node:events');

/**
 * Start a loopback-only HTTP fixture. Requests are captured in memory for the
 * duration of one test and are never logged or persisted.
 */
async function startFakeProviderServer(handler) {
  if (typeof handler !== 'function') throw new TypeError('A provider fixture handler is required.');
  const requests = [];
  const server = http.createServer((req, res) => {
    void (async () => {
      const chunks = [];
      let receivedBytes = 0;
      for await (const chunk of req) {
        receivedBytes += chunk.byteLength;
        if (receivedBytes > 1024 * 1024) {
          res.writeHead(413);
          res.end();
          return;
        }
        chunks.push(chunk);
      }
      const rawBody = Buffer.concat(chunks).toString('utf8');
      let body = null;
      if (rawBody) {
        try { body = JSON.parse(rawBody); } catch { body = null; }
      }
      const request = Object.freeze({
        method: req.method,
        url: req.url,
        headers: Object.freeze({ ...req.headers }),
        body
      });
      requests.push(request);
      await handler({ request, req, res, requests });
    })().catch(() => {
      if (res.destroyed) return;
      if (!res.headersSent) {
        res.writeHead(500, { 'content-type': 'application/json' });
        res.end('{"error":"fixture failure"}');
      } else res.destroy();
    });
  });

  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address !== 'object') throw new Error('Provider fixture failed to bind a loopback port.');

  let closed = false;
  return {
    baseUrl: `http://127.0.0.1:${address.port}/v1`,
    requests,
    async close() {
      if (closed) return;
      closed = true;
      const closeEvent = once(server, 'close');
      server.close();
      server.closeAllConnections?.();
      await closeEvent;
    }
  };
}

/**
 * Start a loopback fixture that records one provider request and resolves
 * after the client aborts the response connection.
 */
async function startAbortAwareProviderServer() {
  let resolveRequestReceived;
  let resolveConnectionClosed;
  const requestReceived = new Promise(resolve => { resolveRequestReceived = resolve; });
  const connectionClosed = new Promise(resolve => { resolveConnectionClosed = resolve; });

  const server = await startFakeProviderServer(async ({ res }) => {
    const closed = new Promise(resolve => res.once('close', resolve));
    resolveRequestReceived();
    await closed;
    resolveConnectionClosed();
  });

  return Object.freeze({ ...server, requestReceived, connectionClosed });
}

/**
 * Start a loopback provider that returns valid response headers and one
 * deliberately incomplete body chunk, then waits for the client connection
 * to close. This isolates cancellation during body consumption from the
 * separate timeout/cancellation-before-headers contract.
 */
async function startStalledResponseBodyServer({ contentType, firstChunk } = {}) {
  if (typeof contentType !== 'string' || !contentType.trim() ||
      typeof firstChunk !== 'string' || !firstChunk.length) {
    throw new TypeError('A response content type and incomplete first body chunk are required.');
  }

  let resolveRequestReceived;
  let resolveResponseStarted;
  let resolveConnectionClosed;
  const requestReceived = new Promise(resolve => { resolveRequestReceived = resolve; });
  const responseStarted = new Promise(resolve => { resolveResponseStarted = resolve; });
  const connectionClosed = new Promise(resolve => { resolveConnectionClosed = resolve; });

  const server = await startFakeProviderServer(async ({ res }) => {
    const closed = new Promise(resolve => res.once('close', resolve));
    resolveRequestReceived();
    res.writeHead(200, {
      'content-type': contentType,
      'cache-control': 'no-cache'
    });
    await new Promise((resolve, reject) => {
      res.write(firstChunk, error => error ? reject(error) : resolve());
    });
    resolveResponseStarted();
    await closed;
    resolveConnectionClosed();
  });

  return Object.freeze({ ...server, requestReceived, responseStarted, connectionClosed });
}

function sendRaw(res, body, status = 200, headers = {}) {
  if (res.destroyed) return;
  const payload = Buffer.isBuffer(body) ? body : Buffer.from(String(body), 'utf8');
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': String(payload.length),
    ...headers
  });
  res.end(payload);
}

function sendJson(res, body, status = 200, headers = {}) {
  sendRaw(res, JSON.stringify(body), status, headers);
}

function sendSse(res, events, { splitUtf8 = false } = {}) {
  if (res.destroyed) return;
  const frames = events.map(event =>
    `data: ${typeof event === 'string' ? event : JSON.stringify(event)}\r\n\r\n`
  ).join('');
  const payload = Buffer.from(frames, 'utf8');
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache'
  });
  if (splitUtf8) {
    const marker = Buffer.from('🌍', 'utf8');
    const index = payload.indexOf(marker);
    if (index >= 0 && index + 2 < payload.length) {
      res.write(payload.subarray(0, index + 2));
      res.end(payload.subarray(index + 2));
      return;
    }
  }
  res.end(payload);
}

module.exports = { startFakeProviderServer, startAbortAwareProviderServer, startStalledResponseBodyServer, sendRaw, sendJson, sendSse };
