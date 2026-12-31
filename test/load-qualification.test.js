'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const {
  validateLoadConfig,
  isLoopback,
  validateAcceptanceObjectives,
  evaluateAcceptanceObjectives,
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

test('load qualification blocks equivalent IPv4-mapped IPv6 and the full IPv6 link-local range', () => {
  const blockedHosts = [
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    '::ffff:0.0.0.0',
    '::ffff:0:0',
    '::ffff:169.254.169.254',
    '::ffff:a9fe:a9fe',
    'fe81::1',
    'febf::1',
  ];
  for (const host of blockedHosts) {
    assert.equal(isLoopback(host), true, host);
    const target = `https://[${host}]`;
    assert.throws(() => validateLoadConfig(config({
      url: target,
      approvedTargetOrigin: target,
    })), /loopback, unspecified and link-local/);
  }

  const approvedPrivateOrPublicHosts = [
    '::ffff:10.0.0.1',
    '::ffff:a00:1',
    '::ffff:8.8.8.8',
    '::ffff:808:808',
    '2001:4860:4860::8888',
  ];
  for (const host of approvedPrivateOrPublicHosts) {
    assert.equal(isLoopback(host), false, host);
    const target = `https://[${host}]`;
    const approvedOrigin = new URL(target).origin;
    assert.equal(validateLoadConfig(config({
      url: target,
      approvedTargetOrigin: approvedOrigin,
    })).url, approvedOrigin);
  }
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

test('load objectives require a complete bounded policy and never supply default thresholds', () => {
  assert.equal(validateLoadConfig(config()).acceptance, null);
  const acceptance = {
    reference: 'staging-api-slo-v1',
    maxP95LatencyMs: 750,
    maxErrorRate: 0.02,
    minSuccessfulRps: 2,
  };
  assert.deepEqual(validateAcceptanceObjectives(acceptance), acceptance);
  assert.deepEqual(validateLoadConfig(config({ acceptance })).acceptance, acceptance);
  assert.throws(() => validateAcceptanceObjectives({ reference: acceptance.reference }), /require every field/);
  assert.throws(() => validateAcceptanceObjectives({ ...acceptance, guessed: true }), /unsupported fields/);
  assert.throws(() => validateAcceptanceObjectives({ ...acceptance, maxP95LatencyMs: 30001 }), /maxP95LatencyMs/);
  assert.throws(() => validateAcceptanceObjectives({ ...acceptance, maxErrorRate: 1.01 }), /maxErrorRate/);
  assert.throws(() => validateAcceptanceObjectives({ ...acceptance, minSuccessfulRps: 0 }), /minSuccessfulRps/);
  assert.throws(() => validateAcceptanceObjectives({ ...acceptance, reference: 'contains secret value' }), /non-sensitive identifier/);
});

test('objective evaluation distinguishes not-configured, pass, fail and indeterminate outcomes', () => {
  assert.deepEqual(evaluateAcceptanceObjectives(null, {}), {
    status: 'NOT_CONFIGURED',
    reference: null,
    checks: [],
  });
  const acceptance = validateAcceptanceObjectives({
    reference: 'approved-stage-slo-2026-12',
    maxP95LatencyMs: 500,
    maxErrorRate: 0.01,
    minSuccessfulRps: 2,
  });
  const passed = evaluateAcceptanceObjectives(acceptance, {
    p95UpperBoundMs: 200,
    errorRate: 0.005,
    successfulRps: 2.5,
  });
  assert.equal(passed.status, 'PASS');
  assert.ok(passed.checks.every(check => check.status === 'PASS'));
  assert.equal(evaluateAcceptanceObjectives(acceptance, {
    p95UpperBoundMs: '+Inf',
    errorRate: 0.02,
    successfulRps: 1,
  }).status, 'FAIL');
  assert.equal(evaluateAcceptanceObjectives(acceptance, {
    p95UpperBoundMs: null,
    errorRate: null,
    successfulRps: 0,
  }).status, 'FAIL');
  assert.ok(evaluateAcceptanceObjectives(acceptance, {
    p95UpperBoundMs: null,
    errorRate: null,
    successfulRps: 3,
  }).checks.some(check => check.status === 'INDETERMINATE'));
});


test('CLI parser requires every run bound and rejects unknown or duplicate arguments', () => {
  const args = ['--url', 'https://staging.example.test', '--path', '/health/ready', '--label', 'stage-a',
    '--rps', '2', '--duration-seconds', '10', '--concurrency', '2', '--max-requests', '20', '--timeout-ms', '1000'];
  const parsed = parseArguments(args);
  assert.equal(parsed.targetRps, 2);
  assert.equal(parsed.environment, undefined);
  const objectiveArgs = [
    ...args,
    '--objectives-ref', 'staging-api-slo-v1',
    '--max-p95-latency-ms', '750',
    '--max-error-rate', '0.02',
    '--min-successful-rps', '2',
  ];
  assert.deepEqual(parseArguments(objectiveArgs).acceptance, {
    reference: 'staging-api-slo-v1',
    maxP95LatencyMs: 750,
    maxErrorRate: 0.02,
    minSuccessfulRps: 2,
  });
  assert.throws(() => parseArguments([...args, '--max-p95-latency-ms', '750']), /supplied together/);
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
    acceptance: {
      reference: 'test-load-objectives-v1',
      maxP95LatencyMs: 30000,
      maxErrorRate: 0,
      minSuccessfulRps: 0.1,
    },
  }), { allowTestTarget: true });

  assert.equal(requests, 5);
  assert.equal(report.status, 'OBSERVATION_ONLY');
  assert.equal(report.objectives.status, 'PASS');
  assert.equal(report.objectives.reference, 'test-load-objectives-v1');
  assert.equal(report.requests.successfulResponses, 5);
  assert.equal(report.requests.httpErrorResponses, 0);
  assert.equal(report.requests.errorRate, 0);
  assert.ok(report.requests.successfulRps >= 0.1);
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
    targetRps: 5,
    durationSeconds: 2,
    concurrency: 4,
    maxRequests: 100,
  }), { allowTestTarget: true });
  // A bounded wall-clock test allows one scheduler tick of host jitter while
  // still proving that four workers share one global rate instead of 4x it.
  assert.ok(requests >= 9 && requests <= 10, `expected 9-10 global requests, received ${requests}`);
  assert.equal(report.requests.dispatched, requests);
  assert.equal(report.requests.completed, requests);
  assert.ok(report.requests.achievedRps >= 4.5 && report.requests.achievedRps <= 5);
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

test('runner re-anchors global request pacing after a delayed worker instead of catch-up bursting', async () => {
  let clock = 0;
  let firstWait = true;
  const dispatchTimes = [];
  const report = await runLoadQualification(config({
    targetRps: 10,
    durationSeconds: 3,
    concurrency: 1,
    maxRequests: 30,
  }), {
    allowTestTarget: true,
    now: () => clock,
    delayUntil: async targetTime => {
      if (firstWait) {
        firstWait = false;
        clock = 1500;
      } else if (targetTime > clock) {
        clock = targetTime;
      }
    },
    fetch: async () => {
      dispatchTimes.push(clock);
      return { status: 200, body: null };
    },
  });

  assert.equal(report.requests.dispatched, dispatchTimes.length);
  assert.ok(dispatchTimes.length > 1);
  for (let index = 1; index < dispatchTimes.length; index += 1) {
    assert.ok(dispatchTimes[index] - dispatchTimes[index - 1] >= 100,
      'request starts must preserve the global interval after a scheduler pause');
  }
});

test('multiple workers preserve global request-start spacing after a shared scheduler pause', async () => {
  let clock = 0;
  let firstWait = true;
  const dispatchTimes = [];
  const report = await runLoadQualification(config({
    targetRps: 10,
    durationSeconds: 3,
    concurrency: 3,
    maxRequests: 20,
  }), {
    allowTestTarget: true,
    now: () => clock,
    delayUntil: async targetTime => {
      if (firstWait) {
        firstWait = false;
        clock = 1500;
      } else if (targetTime > clock) {
        clock = targetTime;
      }
    },
    fetch: async () => {
      dispatchTimes.push(clock);
      return { status: 200, body: null };
    },
  });

  assert.equal(report.requests.dispatched, dispatchTimes.length);
  assert.ok(dispatchTimes.length > 1);
  for (let index = 1; index < dispatchTimes.length; index += 1) {
    assert.ok(dispatchTimes[index] - dispatchTimes[index - 1] >= 100,
      'concurrent workers must share the global request-start interval after a pause');
  }
});

test('scheduler failure stops new starts, aborts in-flight work and finalizes with unknown outcomes', async () => {
  let waitCalls = 0;
  let requestSignal;
  const report = await runLoadQualification(config({
    targetRps: 10,
    durationSeconds: 3,
    concurrency: 2,
    maxRequests: 20,
  }), {
    allowTestTarget: true,
    now: () => 0,
    delayUntil: async () => {
      waitCalls += 1;
      if (waitCalls === 2) throw new Error('simulated scheduler clock failure');
    },
    fetch: async (_url, options) => {
      requestSignal = options.signal;
      return new Promise(() => {});
    },
  });

  assert.equal(waitCalls, 2);
  assert.equal(requestSignal.aborted, true);
  assert.equal(report.stop.state, 'STOPPED');
  assert.equal(report.stop.reason, 'scheduler_error');
  assert.equal(report.requests.claimed, 2);
  assert.equal(report.requests.started, 1);
  assert.equal(report.requests.dispatched, 1);
  assert.equal(report.requests.completed, 0);
  assert.equal(report.requests.cancelled, 1);
  assert.equal(report.requests.outcomeUnknown, 1);
  assert.equal(report.requests.transportErrors, 1);
  assert.equal(report.requests.schedulerErrors, 1);
  assert.equal(report.requests.errorCodes.scheduler_cancelled, 1);
  assert.equal(getExitCode(report), 1);
});

test('request timeout aborts the request and records an unknown remote outcome', async () => {
  let requestSignal;
  const report = await runLoadQualification(config({
    targetRps: 1,
    durationSeconds: 1,
    concurrency: 1,
    maxRequests: 1,
    timeoutMs: 100,
  }), {
    allowTestTarget: true,
    now: () => 0,
    delayUntil: async () => {},
    fetch: async (_url, options) => {
      requestSignal = options.signal;
      return new Promise(() => {});
    },
  });

  assert.equal(requestSignal.aborted, true);
  assert.equal(report.stop.state, 'COMPLETED');
  assert.equal(report.requests.started, 1);
  assert.equal(report.requests.dispatched, 1);
  assert.equal(report.requests.completed, 0);
  assert.equal(report.requests.cancelled, 0);
  assert.equal(report.requests.outcomeUnknown, 1);
  assert.equal(report.requests.transportErrors, 1);
  assert.equal(report.requests.errorCodes.timeout, 1);
  assert.equal(report.requests.schedulerErrors, 0);
  assert.equal(getExitCode(report), 1);
});

test('response-body cancellation failure is reported without breaking worker finalization', async () => {
  const report = await runLoadQualification(config({
    targetRps: 1,
    durationSeconds: 1,
    concurrency: 1,
    maxRequests: 1,
  }), {
    allowTestTarget: true,
    now: () => 0,
    delayUntil: async () => {},
    fetch: async () => ({
      status: 200,
      body: {
        cancel() {
          throw new Error('simulated response-body cancellation failure');
        },
      },
    }),
  });

  assert.equal(report.requests.started, 1);
  assert.equal(report.requests.dispatched, 1);
  assert.equal(report.requests.completed, 1);
  assert.equal(report.requests.transportErrors, 0);
  assert.equal(report.requests.responseBodyErrors, 1);
  assert.equal(report.requests.errorCodes.response_body_cancel_failed, 1);
  assert.equal(getExitCode(report), 1);
});

test('response-body cancellation is bounded by the request timeout', async () => {
  let requestSignal;
  const report = await runLoadQualification(config({
    targetRps: 1,
    durationSeconds: 1,
    concurrency: 1,
    maxRequests: 1,
    timeoutMs: 100,
  }), {
    allowTestTarget: true,
    now: () => 0,
    delayUntil: async () => {},
    fetch: async (_url, options) => {
      requestSignal = options.signal;
      return {
        status: 200,
        body: { cancel: () => new Promise(() => {}) },
      };
    },
  });

  assert.equal(requestSignal.aborted, true);
  assert.equal(report.requests.completed, 1);
  assert.equal(report.requests.transportErrors, 0);
  assert.equal(report.requests.responseBodyErrors, 1);
  assert.equal(report.requests.errorCodes.response_body_cancel_failed, 1);
  assert.equal(getExitCode(report), 1);
});

test('synchronous request failure is accounted before dispatch without an unknown outcome', async () => {
  const report = await runLoadQualification(config({
    targetRps: 1,
    durationSeconds: 1,
    concurrency: 1,
    maxRequests: 1,
  }), {
    allowTestTarget: true,
    now: () => 0,
    delayUntil: async () => {},
    fetch: () => { throw new Error('synchronous request setup failure'); },
  });

  assert.equal(report.requests.claimed, 1);
  assert.equal(report.requests.started, 1);
  assert.equal(report.requests.dispatched, 0);
  assert.equal(report.requests.completed, 0);
  assert.equal(report.requests.cancelled, 0);
  assert.equal(report.requests.preDispatchErrors, 1);
  assert.equal(report.requests.outcomeUnknown, 0);
  assert.equal(report.requests.transportErrors, 1);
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
