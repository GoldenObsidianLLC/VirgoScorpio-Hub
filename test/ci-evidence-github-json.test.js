'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

const { githubJson } = require('../scripts/ci-evidence');

test('githubJson uses a bounded authenticated GET and rejects redirects', async () => {
  const payload = { id: 123, status: 'completed' };
  let call;

  const result = await githubJson(
    'https://api.github.com/repos/example/repo/actions/runs/123',
    'test-token',
    async (url, options) => {
      call = { url, options };
      return {
        ok: true,
        status: 200,
        json: async () => payload,
      };
    },
  );

  assert.deepEqual(result, payload);
  assert.equal(call.url, 'https://api.github.com/repos/example/repo/actions/runs/123');
  assert.equal(call.options.method, 'GET');
  assert.equal(call.options.redirect, 'error');
  assert.equal(call.options.headers.Authorization, 'Bearer test-token');
  assert.equal(call.options.headers.Accept, 'application/vnd.github+json');
  assert.ok(call.options.signal instanceof AbortSignal);
});

test('githubJson propagates redirect failures without retrying', async () => {
  let calls = 0;

  await assert.rejects(
    githubJson('https://api.github.com/repos/example/repo/actions/runs/123', 'test-token', async (url, options) => {
      calls += 1;
      assert.equal(options.redirect, 'error');
      throw new TypeError('redirect rejected');
    }),
    /redirect rejected/,
  );

  assert.equal(calls, 1);
});

test('githubJson rejects non-success GitHub API responses', async () => {
  await assert.rejects(
    githubJson('https://api.github.com/repos/example/repo/actions/runs/123', 'test-token', async () => ({
      ok: false,
      status: 403,
      json: async () => ({}),
    })),
    /GitHub API request failed with HTTP 403/,
  );
});

test('githubJson rejects an invalid fetch implementation before network I/O', async () => {
  await assert.rejects(
    githubJson('https://api.github.com/repos/example/repo/actions/runs/123', 'test-token', null),
    /GitHub API fetch implementation must be a function/,
  );
});
