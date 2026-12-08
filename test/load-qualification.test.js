'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const {
  validateLoadConfig,
  percentileFromHistogram,
  runLoadQualification,
  parseArguments,
  getExitCode,
  LATENCY_BUCKETS_MS,
} = require('../scripts/load-qualification');

function config(overrides = {}) {
  return {
    environment: 'staging',
    targetLabel: 'staging-api',
    url: 'https://staging.example.test',
    approvedTargetOrigin: 'https://staging.example.test',
    path: '/health/ready',
    targetRps: 20,
    durationSeconds: 1,
    concurrency: 2,
    maxRequests: 5,
    timeoutMs: 1000,
    ...overrides,
  };
}

test('load qualification requires an explicitly approved HTTPS staging origin', () => {
  assert.throws(() => validateLoadConfig(config({ url: 'http://127.0.0.1' })), /HTTPS/);
  assert.throws(() => validateLoadConfig(config({ url: 'https://staging.example.test', approvedTargetOrigin: undefined })), /approvedTargetOrigin/);
  assert.throws(() => validateLoadConfig(config({ environment: 'production' })), /staging/);
  assert.throws(() => validateLoadConfig(config({ url: 'https://staging.example.test', approvedTargetOrigin: 'https://other.example.test' })), /exactly match/);
  assert.throws(() => validateLoadConfig(config({ url: 'https://staging.example.test', approvedTargetOrigin: 'https://staging.example.test', path: '//other.test' })), /fixed absolute path/);
  assert.throws(() => validateLoadConfig(config({ url: 'https://staging.example.test', approvedTargetOrigin: 'https://staging.example.test', path: '/safe/../unsafe' })), /fixed absolute path/);
});

test('load qualification enforces bounded duration, rate, concurrency, requests and timeout', () => {
  for (const [key, value] of Object.entries({
    durationSeconds: 301,
    targetRps: 1001,
    concurrency: 101,
    maxRequests: 100001,
    timeoutMs: 30001,
  })) assert.throws(() => validateLoadConfig(config({ [key]: value })), new RegExp(key));
});

test('histogram percentile returns bounded bucket upper limits without raw samples', () => {
  const histogram = Array(LATENCY_BUCKETS_MS.length + 1).fill(0);
  histogram[2] = 2;
  histogram[4] = 2;
  assert.equal(percentileFromHistogram(histogram, 4, 0.50), 5);
  assert.equal(percentileFromHistogram(histogram, 4, 0.95), 20);
  assert.equal(percentileFromHistogram(histogram, 0, 0.95), null);
});

test('CLI parser requires every run bound and rejects unknown or duplicate arguments', () => {
  const args = ['--url', 'https://staging.example.test', '--path', '/health/ready', '--label', 'stage-a',
    '--rps', '2', '--duration-seconds', '10', '--concurrency', '2', '--max-requests', '20', '--timeout-ms', '1000'];
  const parsed = parseArguments(args);
  assert.equal(parsed.targetRps, 2);
  assert.equal(parsed.environment, undefined);
  assert.throws(() => parseArguments(args.slice(0, -2)), /Missing required arguments/);
  assert.throws(() => parseArguments([...args, '--extra', 'x']), /Unknown argument/);
  assert.throws(() => parseArguments([...args, '--rps', '4']), /duplicate/);
});

test('runner applies one global request schedule and emits observation-only bounded evidence', async t => {
  let requests = 0;
  const server = http.createServer((_request, response) => {
    requests += 1;
    response.writeHead(200, { 'content-type': 'text/plain' });
    response.end('ok');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const address = server.address();
  const report = await runLoadQualification(config({
    url: 'http://127.0.0.1:' + address.port,
    targetRps: 50,
    durationSeconds: 1,
    concurrency: 2,
    maxRequests: 5,
  }), { allowTestTarget: true });

  assert.equal(requests, 5);
  assert.equal(report.status, 'OBSERVATION_ONLY');
  assert.equal(report.requests.scheduled, 5);
  assert.equal(report.requests.claimed, 5);
  assert.equal(report.requests.dispatched, 5);
  assert.equal(report.requests.completed, 5);
  assert.equal(report.requests.transportErrors, 0);
  assert.equal(report.requests.httpServerErrors, 0);
  assert.ok(report.requests.dispatched <= report.requests.claimed);
  assert.ok(report.requests.claimed <= report.requests.scheduled);
  assert.equal(report.requests.completed + report.requests.transportErrors, report.requests.dispatched);
  assert.equal(report.requests.statusCodes['200'], 5);
  assert.equal(report.configuration.method, 'GET');
  assert.equal(report.target.label, 'staging-api');
  assert.equal(Object.hasOwn(report.target, 'origin'), false);
  assert.ok(report.latency.histogram.buckets.length <= 14);
  assert.equal(report.latency.count, 5);
  assert.ok(report.limitations.length >= 4);
});

test('requested RPS is global across all workers rather than multiplied by concurrency', async t => {
  let requests = 0;
  const server = http.createServer((_request, response) => {
    requests += 1;
    response.writeHead(200);
    response.end();
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const address = server.address();
  const report = await runLoadQualification(config({
    url: 'http://127.0.0.1:' + address.port,
    targetRps: 10,
    durationSeconds: 1,
    concurrency: 4,
    maxRequests: 100,
  }), { allowTestTarget: true });
  assert.equal(requests, 10);
  assert.equal(report.requests.dispatched, 10);
  assert.equal(report.requests.completed, 10);
  assert.equal(report.requests.achievedRps, 10);
  assert.ok(report.requests.completionRps >= 0);
});

test('HTTP 503 is counted as a server error and produces a non-zero exit disposition', async t => {
  const server = http.createServer((_request, response) => {
    response.writeHead(503);
    response.end();
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const address = server.address();
  const report = await runLoadQualification(config({
    url: 'http://127.0.0.1:' + address.port,
    maxRequests: 1,
  }), { allowTestTarget: true });
  assert.equal(report.requests.statusCodes['503'], 1);
  assert.equal(report.requests.completed, 1);
  assert.equal(report.requests.transportErrors, 0);
  assert.equal(report.requests.httpServerErrors, 1);
  assert.equal(getExitCode(report), 1);
});

test('claimed work that reaches the deadline is not counted as dispatched', async () => {
  let clock = 0;
  const report = await runLoadQualification(config({
    targetRps: 1,
    durationSeconds: 1,
    concurrency: 1,
    maxRequests: 1,
  }), {
    allowTestTarget: true,
    now: () => clock,
    delayUntil: async () => { clock = 1000; },
    fetch: async () => { throw new Error('request must not start after the deadline'); },
  });

  assert.equal(report.requests.scheduled, 1);
  assert.equal(report.requests.claimed, 1);
  assert.equal(report.requests.dispatched, 0);
  assert.equal(report.requests.completed, 0);
  assert.equal(report.requests.transportErrors, 0);
  assert.equal(report.requests.httpServerErrors, 0);
  assert.ok(report.requests.dispatched <= report.requests.claimed);
  assert.ok(report.requests.claimed <= report.requests.scheduled);
  assert.equal(report.requests.completed + report.requests.transportErrors, report.requests.dispatched);
});
