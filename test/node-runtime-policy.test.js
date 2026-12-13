'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  SUPPORTED_NODE_RANGE,
  isSupportedNodeVersion,
  assertSupportedNodeRuntime,
} = require('../scripts/node-runtime-policy');

test('declares a bounded Node.js 26-only runtime range', () => {
  assert.equal(SUPPORTED_NODE_RANGE, '>=26.0.0 <27.0.0');
});

test('accepts stable Node.js 26 releases throughout the supported major line', () => {
  for (const version of ['26.0.0', '26.1.0', '26.12.1', '26.14.0', '26.15.0']) {
    assert.equal(isSupportedNodeVersion(version), true, version);
  }
});

test('rejects Node.js releases outside the supported major line and prerelease strings', () => {
  for (const version of ['22.23.5', '24.22.2', '25.99.99', '27.0.0', '26.0.0-rc.1', 'not-a-version']) {
    assert.equal(isSupportedNodeVersion(version), false, version);
  }
});

test('asserts the supported runtime and explains the bounded policy', () => {
  assert.doesNotThrow(() => assertSupportedNodeRuntime('26.14.0'));
  assert.throws(
    () => assertSupportedNodeRuntime('24.22.2'),
    /supports Node\.js >=26\.0\.0 <27\.0\.0/,
  );
});

test('every long-running application entrypoint enforces the shared Node.js policy before startup', () => {
  const root = path.resolve(__dirname, '..');
  const entrypoints = [
    'apps/api/src/server.js',
    'apps/mcp/src/server.mjs',
    'apps/worker/src/outbox-worker.js',
    'apps/worker/src/mail-worker.js',
    'apps/worker/src/scheduler.js',
    'apps/plugin-runner/src/server.js',
  ];
  for (const relativePath of entrypoints) {
    const source = fs.readFileSync(path.join(root, relativePath), 'utf8');
    assert.match(source, /assertSupportedNodeRuntime\(\);/, relativePath);
  }
});
