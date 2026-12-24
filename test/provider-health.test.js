'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createAIProviderHealthMonitor,
  selectHealthEligibleProviderCandidates
} = require('../packages/ai/src/provider-health');
const { startFakeProviderServer } = require('./helpers/provider-adapter-contract');

function profile(overrides = {}) {
  return {
    id: 'gateway-primary',
    adapter: 'openai-compatible',
    model: 'deployment-pinned-model',
    baseUrl: 'https://gateway.example.invalid/v1',
    healthProbe: {
      path: '/health',
      intervalMs: 1_000,
      timeoutMs: 250,
      onUnknown: 'deny'
    },
    ...overrides
  };
}

test('profiles without an explicit probe are unconfigured and remain compatible without network access', async () => {
  let calls = 0;
  const monitor = createAIProviderHealthMonitor({
    fetchImpl: async () => { calls += 1; throw new Error('must not run'); }
  });
  const result = await monitor.evaluate({ id: 'legacy-profile' });
  assert.equal(result.state, 'unconfigured');
  assert.equal(result.eligible, true);
  assert.equal(result.reason, 'not_configured');
  assert.equal(calls, 0);
});

test('health probes use bounded unauthenticated same-origin GET and cache healthy results', async () => {
  let now = 10_000;
  let calls = 0;
  let bodyCancellations = 0;
  let requestedUrl;
  let requestOptions;
  const monitor = createAIProviderHealthMonitor({
    now: () => now,
    async fetchImpl(url, options) {
      calls += 1;
      requestedUrl = url;
      requestOptions = options;
      return {
        status: 204,
        body: { cancel() { bodyCancellations += 1; return Promise.resolve(); } }
      };
    }
  });

  const first = await monitor.evaluate(profile());
  now += 500;
  const second = await monitor.evaluate(profile());

  assert.equal(first.state, 'healthy');
  assert.equal(first.eligible, true);
  assert.equal(first.reason, 'probe_succeeded');
  assert.equal(first.checkedAt, 10_000);
  assert.equal(second.ageMs, 500);
  assert.equal(calls, 1);
  assert.equal(bodyCancellations, 1);
  assert.equal(requestedUrl, 'https://gateway.example.invalid/health');
  assert.equal(requestOptions.method, 'GET');
  assert.deepEqual(requestOptions.headers, { accept: 'application/json' });
  assert.equal(requestOptions.body, undefined);
  assert.equal(requestOptions.redirect, 'error');
  assert.equal(requestOptions.cache, 'no-store');
  assert.equal(requestOptions.credentials, 'omit');
  assert.equal(requestOptions.referrerPolicy, 'no-referrer');
  assert.ok(requestOptions.signal instanceof AbortSignal);
});

test('health probe contract uses a loopback fake server without credentials or task content', async () => {
  const server = await startFakeProviderServer(({ res }) => {
    res.writeHead(204, { 'content-length': '0' });
    res.end();
  });
  try {
    const result = await createAIProviderHealthMonitor().evaluate(profile({ baseUrl: server.baseUrl }));
    assert.equal(result.state, 'healthy');
    assert.equal(result.eligible, true);
    assert.equal(server.requests.length, 1);
    const request = server.requests[0];
    assert.equal(request.method, 'GET');
    assert.equal(request.url, '/health');
    assert.equal(request.headers.accept, 'application/json');
    assert.equal(request.headers.authorization, undefined);
    assert.equal(request.headers['x-api-key'], undefined);
    assert.equal(request.headers['x-goog-api-key'], undefined);
    assert.equal(request.headers['api-key'], undefined);
    assert.equal(request.body, null);
    assert.doesNotMatch(JSON.stringify(request), /prompt|secret|credential|task input/i);
  } finally {
    await server.close();
  }
});

test('non-success health status is unhealthy and ineligible until the bounded cache expires', async () => {
  let now = 1_000;
  let calls = 0;
  const monitor = createAIProviderHealthMonitor({
    now: () => now,
    async fetchImpl() { calls += 1; return { status: 503 }; }
  });

  const first = await monitor.evaluate(profile());
  now += 500;
  const cached = await monitor.evaluate(profile());

  assert.equal(first.state, 'unhealthy');
  assert.equal(first.eligible, false);
  assert.equal(first.reason, 'http_status');
  assert.equal(cached.state, 'unhealthy');
  assert.equal(calls, 1);
});

test('probe errors produce unknown state and obey the explicit deny or allow policy', async () => {
  const deny = await createAIProviderHealthMonitor({
    async fetchImpl() { throw new Error('private network error detail'); }
  }).evaluate(profile());
  const allow = await createAIProviderHealthMonitor({
    async fetchImpl() { throw new Error('private network error detail'); }
  }).evaluate(profile({
    id: 'gateway-allow-unknown',
    healthProbe: { path: '/health', intervalMs: 1_000, timeoutMs: 250, onUnknown: 'allow' }
  }));

  assert.equal(deny.state, 'unknown');
  assert.equal(deny.eligible, false);
  assert.equal(deny.reason, 'probe_error');
  assert.equal(JSON.stringify(deny).includes('private network error detail'), false);
  assert.equal(allow.state, 'unknown');
  assert.equal(allow.eligible, true);
});

test('TLS and redirect transport failures remain unknown and never expose request details', async () => {
  for (const failure of [
    new TypeError('TLS certificate validation failed for private endpoint'),
    new TypeError('redirect rejected for private endpoint')
  ]) {
    let options;
    const result = await createAIProviderHealthMonitor({
      async fetchImpl(_url, requestOptions) {
        options = requestOptions;
        throw failure;
      }
    }).evaluate(profile());

    assert.equal(result.state, 'unknown');
    assert.equal(result.eligible, false);
    assert.equal(result.reason, 'probe_error');
    assert.equal(options.method, 'GET');
    assert.equal(options.redirect, 'error');
    assert.equal(options.credentials, 'omit');
    assert.deepEqual(options.headers, { accept: 'application/json' });
    assert.doesNotMatch(JSON.stringify(result), /private endpoint|TLS certificate/i);
  }
});

test('malformed health responses fail closed and oversized response bodies are cancelled without reading', async () => {
  let cancellations = 0;
  let bodyReadAttempts = 0;
  const monitor = createAIProviderHealthMonitor({
    async fetchImpl(_url) {
      return {
        status: 200,
        headers: { get: name => name === 'content-length' ? String(8 * 1024 * 1024) : null },
        body: {
          cancel() { cancellations += 1; return Promise.resolve(); },
          getReader() { bodyReadAttempts += 1; throw new Error('health body must never be read'); }
        }
      };
    }
  });
  const result = await monitor.evaluate(profile());
  assert.equal(result.state, 'healthy');
  assert.equal(result.eligible, true);
  assert.equal(cancellations, 1);
  assert.equal(bodyReadAttempts, 0);

  const malformed = await createAIProviderHealthMonitor({
    async fetchImpl() { return { status: '200', body: { cancel() { cancellations += 1; } } }; }
  }).evaluate(profile({ id: 'gateway-malformed-health-response' }));
  assert.equal(malformed.state, 'unknown');
  assert.equal(malformed.eligible, false);
  assert.equal(malformed.reason, 'invalid_response');
  assert.equal(cancellations, 2);
});

test('probe timeout is bounded and never promotes an unknown endpoint to healthy', async () => {
  const monitor = createAIProviderHealthMonitor({
    fetchImpl(_url, options) {
      return new Promise((_resolve, reject) => {
        options.signal.addEventListener('abort', () => {
          reject(Object.assign(new Error('timeout detail'), { name: 'AbortError' }));
        }, { once: true });
      });
    }
  });
  const result = await monitor.evaluate(profile());
  assert.equal(result.state, 'unknown');
  assert.equal(result.eligible, false);
  assert.equal(result.reason, 'timeout');
  assert.ok(result.latencyMs >= 0);
  assert.ok(result.latencyMs <= 10_000);
});

test('expired healthy state becomes unknown when its refresh fails instead of using stale health', async () => {
  let now = 5_000;
  let calls = 0;
  const monitor = createAIProviderHealthMonitor({
    now: () => now,
    async fetchImpl() {
      calls += 1;
      if (calls === 1) return { status: 200 };
      throw new Error('refresh failed');
    }
  });

  assert.equal((await monitor.evaluate(profile())).state, 'healthy');
  now += 1_001;
  const stale = await monitor.evaluate(profile());

  assert.equal(stale.state, 'unknown');
  assert.equal(stale.eligible, false);
  assert.equal(stale.reason, 'stale_probe_failed');
  assert.equal(calls, 2);
});

test('concurrent evaluations share one in-flight probe per profile', async () => {
  let calls = 0;
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const monitor = createAIProviderHealthMonitor({
    async fetchImpl() {
      calls += 1;
      await gate;
      return { status: 204 };
    }
  });

  const first = monitor.evaluate(profile());
  const second = monitor.evaluate(profile());
  await Promise.resolve();
  assert.equal(calls, 1);
  release();
  const results = await Promise.all([first, second]);
  assert.equal(results[0].state, 'healthy');
  assert.equal(results[1].state, 'healthy');
  assert.equal(calls, 1);
});

test('health selection preserves configured order while skipping unhealthy candidates before authorization', async () => {
  const decisions = [];
  const profiles = [{ id: 'unhealthy' }, { id: 'healthy' }, { id: 'legacy' }];
  const result = await selectHealthEligibleProviderCandidates(profiles, {
    healthMonitor: {
      async evaluate(candidate) {
        if (candidate.id === 'unhealthy') return { state: 'unhealthy', eligible: false, reason: 'http_status' };
        if (candidate.id === 'healthy') return { state: 'healthy', eligible: true, reason: 'probe_succeeded' };
        return { state: 'unconfigured', eligible: true, reason: 'not_configured' };
      }
    },
    providerInfo: candidate => ({ provider: 'mock', model: candidate.id }),
    onDecision: event => decisions.push(event)
  });

  assert.deepEqual(result.map(candidate => candidate.profileId), ['healthy', 'legacy']);
  assert.deepEqual(decisions.map(event => [event.profileId, event.eligible]), [
    ['unhealthy', false], ['healthy', true], ['legacy', true]
  ]);
});

test('health selection fails with a retryable pre-dispatch error when every candidate is ineligible', async () => {
  await assert.rejects(
    selectHealthEligibleProviderCandidates([{ id: 'unhealthy' }], {
      healthMonitor: {
        async evaluate() { return { state: 'unhealthy', eligible: false, reason: 'http_status' }; }
      },
      providerInfo: () => ({ provider: 'mock', model: 'mock-v1' })
    }),
    error => error.code === 'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_UNAVAILABLE' &&
      error.statusCode === 503
  );
});

test('health selection admits unknown only when the configured unknown policy explicitly allows it', async () => {
  const result = await selectHealthEligibleProviderCandidates([{ id: 'unknown' }], {
    healthMonitor: {
      async evaluate() { return { state: 'unknown', eligible: true, reason: 'probe_error' }; }
    },
    providerInfo: () => ({ provider: 'mock', model: 'mock-v1' })
  });
  assert.equal(result.length, 1);
  assert.equal(result[0].profileId, 'unknown');
});
