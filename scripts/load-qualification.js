'use strict';

const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');

const LIMITS = Object.freeze({
  durationSeconds: Object.freeze({ min: 1, max: 300 }),
  targetRps: Object.freeze({ min: 0.1, max: 1000 }),
  concurrency: Object.freeze({ min: 1, max: 100 }),
  maxRequests: Object.freeze({ min: 1, max: 100000 }),
  timeoutMs: Object.freeze({ min: 100, max: 30000 }),
});
const LATENCY_BUCKETS_MS = Object.freeze([1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 30000]);

function isUnsafeIPv4Address(address) {
  const [first, second] = address.split('.').map(Number);
  return first === 0 || first === 127 || (first === 169 && second === 254);
}

function ipv6Words(address) {
  let normalized = address.toLowerCase();
  if (normalized.includes('.')) {
    const separator = normalized.lastIndexOf(':');
    if (separator < 0) return null;
    const ipv4Address = normalized.slice(separator + 1);
    if (net.isIP(ipv4Address) !== 4) return null;
    const octets = ipv4Address.split('.').map(Number);
    const high = ((octets[0] << 8) | octets[1]).toString(16);
    const low = ((octets[2] << 8) | octets[3]).toString(16);
    normalized = normalized.slice(0, separator + 1) + high + ':' + low;
  }

  const sections = normalized.split('::');
  if (sections.length > 2) return null;
  const left = sections[0] ? sections[0].split(':') : [];
  const right = sections.length === 2 && sections[1] ? sections[1].split(':') : [];
  const zeroCount = 8 - left.length - right.length;
  if ((sections.length === 1 && zeroCount !== 0) ||
      (sections.length === 2 && zeroCount < 1)) return null;

  const words = [...left, ...Array(zeroCount).fill('0'), ...right];
  if (words.length !== 8 || words.some(word => !/^[\da-f]{1,4}$/i.test(word))) return null;
  return words.map(word => Number.parseInt(word, 16));
}

function isLoopback(hostname) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost')) return true;

  const family = net.isIP(host);
  if (family === 4) return isUnsafeIPv4Address(host);
  if (family !== 6) return false;

  const words = ipv6Words(host);
  if (!words) return false;
  if (words.every(word => word === 0) ||
      (words.slice(0, 7).every(word => word === 0) && words[7] === 1) ||
      (words[0] & 0xffc0) === 0xfe80) return true;

  // IPv4-mapped IPv6 addresses must inherit the blocked IPv4 address policy.
  if (!words.slice(0, 5).every(word => word === 0) || words[5] !== 0xffff) return false;
  const mappedIPv4 = [
    words[6] >> 8,
    words[6] & 0xff,
    words[7] >> 8,
    words[7] & 0xff,
  ].join('.');
  return isUnsafeIPv4Address(mappedIPv4);
}

function validateAcceptanceObjectives(acceptance) {
  if (acceptance === undefined) return null;
  if (!acceptance || typeof acceptance !== 'object' || Array.isArray(acceptance)) {
    throw new Error('acceptance objectives must be an object.');
  }
  const allowed = ['reference', 'maxP95LatencyMs', 'maxErrorRate', 'minSuccessfulRps'];
  const unknown = Object.keys(acceptance).filter(key => !allowed.includes(key));
  const missing = allowed.filter(key => !Object.hasOwn(acceptance, key));
  if (unknown.length) throw new Error('acceptance objectives contain unsupported fields: ' + unknown.join(', ') + '.');
  if (missing.length) throw new Error('acceptance objectives require every field: ' + missing.join(', ') + '.');
  if (typeof acceptance.reference !== 'string' ||
      !/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/.test(acceptance.reference)) {
    throw new Error('acceptance objective reference must be a non-sensitive identifier of 1..128 safe characters.');
  }
  if (!Number.isInteger(acceptance.maxP95LatencyMs) ||
      acceptance.maxP95LatencyMs < 1 || acceptance.maxP95LatencyMs > 30000) {
    throw new Error('maxP95LatencyMs must be an integer between 1 and 30000.');
  }
  if (!Number.isFinite(acceptance.maxErrorRate) ||
      acceptance.maxErrorRate < 0 || acceptance.maxErrorRate > 1) {
    throw new Error('maxErrorRate must be a ratio between 0 and 1.');
  }
  if (!Number.isFinite(acceptance.minSuccessfulRps) ||
      acceptance.minSuccessfulRps < 0.1 || acceptance.minSuccessfulRps > LIMITS.targetRps.max) {
    throw new Error('minSuccessfulRps must be between 0.1 and ' + LIMITS.targetRps.max + '.');
  }
  return {
    reference: acceptance.reference,
    maxP95LatencyMs: acceptance.maxP95LatencyMs,
    maxErrorRate: acceptance.maxErrorRate,
    minSuccessfulRps: acceptance.minSuccessfulRps,
  };
}

function evaluateAcceptanceObjectives(acceptance, observed) {
  if (acceptance == null) {
    return { status: 'NOT_CONFIGURED', reference: null, checks: [] };
  }
  const checks = [
    {
      criterion: 'p95LatencyUpperBoundMs',
      operator: '<=',
      threshold: acceptance.maxP95LatencyMs,
      observed: observed.p95UpperBoundMs,
      status: observed.p95UpperBoundMs == null
        ? 'INDETERMINATE'
        : observed.p95UpperBoundMs === '+Inf' || observed.p95UpperBoundMs > acceptance.maxP95LatencyMs
          ? 'FAIL' : 'PASS',
    },
    {
      criterion: 'httpErrorRate',
      operator: '<=',
      threshold: acceptance.maxErrorRate,
      observed: observed.errorRate,
      status: observed.errorRate == null
        ? 'INDETERMINATE'
        : observed.errorRate > acceptance.maxErrorRate ? 'FAIL' : 'PASS',
    },
    {
      criterion: 'successfulResponsesPerSecond',
      operator: '>=',
      threshold: acceptance.minSuccessfulRps,
      observed: observed.successfulRps,
      status: Number.isFinite(observed.successfulRps) && observed.successfulRps >= acceptance.minSuccessfulRps
        ? 'PASS' : 'FAIL',
    },
  ];
  const status = checks.some(check => check.status === 'FAIL')
    ? 'FAIL'
    : checks.some(check => check.status === 'INDETERMINATE')
      ? 'INDETERMINATE'
      : 'PASS';
  return { status, reference: acceptance.reference, checks };
}

function validateLoadConfig(config, { allowTestTarget = false } = {}) {
  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    throw new TypeError('Load qualification configuration must be an object.');
  }
  if (config.environment !== 'staging') {
    throw new Error('Safety stop: the load runner only accepts an explicitly named staging environment.');
  }
  if (typeof config.targetLabel !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(config.targetLabel)) {
    throw new Error('targetLabel must be a non-sensitive label of 1..64 safe characters.');
  }
  if (typeof config.url !== 'string' || !config.url.trim()) throw new Error('An explicit HTTPS target URL is required.');

  let target;
  try { target = new URL(config.url); }
  catch { throw new Error('The load target URL is invalid.'); }
  if (target.username || target.password || target.search || target.hash || (target.pathname !== '/' && target.pathname !== '')) {
    throw new Error('The target URL must contain only an origin; credentials, query, fragment and path are not accepted.');
  }
  if (!['https:', ...(allowTestTarget ? ['http:'] : [])].includes(target.protocol)) {
    throw new Error('Safety stop: load targets must use HTTPS.');
  }
  if (isLoopback(target.hostname) && !allowTestTarget) {
    throw new Error('Safety stop: loopback, unspecified and link-local targets are permitted only in automated tests.');
  }
  if (!allowTestTarget && config.approvedTargetOrigin == null) {
    throw new Error('Safety stop: approvedTargetOrigin is required and must be explicitly approved.');
  }
  if (!allowTestTarget && config.approvedTargetOrigin !== target.origin) {
    throw new Error('Safety stop: approvedTargetOrigin must exactly match the requested target origin.');
  }
  if (typeof config.path !== 'string' || !config.path.startsWith('/') ||
      config.path.startsWith('//') || /[\r\n\\]/.test(config.path) ||
      config.path.split('/').some(segment => segment === '.' || segment === '..') ||
      config.path.includes('?') || config.path.includes('#')) {
    throw new Error('path must be a fixed absolute path without query, fragment or control characters.');
  }

  for (const [name, bounds] of Object.entries(LIMITS)) {
    const value = config[name];
    if (!Number.isFinite(value) || value < bounds.min || value > bounds.max) {
      throw new Error(name + ' must be between ' + bounds.min + ' and ' + bounds.max + '.');
    }
  }
  if (!Number.isInteger(config.concurrency) || !Number.isInteger(config.maxRequests) ||
      !Number.isInteger(config.durationSeconds) || !Number.isInteger(config.timeoutMs)) {
    throw new Error('concurrency, maxRequests, durationSeconds and timeoutMs must be integers.');
  }
  return { ...config, url: target.origin, acceptance: validateAcceptanceObjectives(config.acceptance) };
}

function percentileFromHistogram(histogram, count, percentile) {
  if (!count) return null;
  const threshold = Math.max(1, Math.ceil(count * percentile));
  let cumulative = 0;
  for (let index = 0; index < LATENCY_BUCKETS_MS.length; index += 1) {
    cumulative += histogram[index];
    if (cumulative >= threshold) return LATENCY_BUCKETS_MS[index];
  }
  return '+Inf';
}

function createMetrics() {
  return {
    started: 0,
    dispatched: 0,
    completed: 0,
    cancelled: 0,
    outcomeUnknown: 0,
    transportErrors: 0,
    preDispatchErrors: 0,
    schedulerErrors: 0,
    responseBodyErrors: 0,
    httpServerErrors: 0,
    statusCodes: Object.create(null),
    errorCodes: Object.create(null),
    latencyHistogram: Object.fromEntries(LATENCY_BUCKETS_MS.map(bucket => [String(bucket), 0])),
    latencySumMs: 0,
    latencyMaxMs: 0,
  };
}

function recordLatency(metrics, elapsedMs) {
  const value = Math.max(0, elapsedMs);
  metrics.latencySumMs += value;
  metrics.latencyMaxMs = Math.max(metrics.latencyMaxMs, value);
  const bucket = LATENCY_BUCKETS_MS.find(limit => value <= limit);
  if (bucket === undefined) metrics.latencyHistogram['+Inf'] = (metrics.latencyHistogram['+Inf'] || 0) + 1;
  else metrics.latencyHistogram[String(bucket)] += 1;
}

function delayUntil(targetTime, now = () => performance.now()) {
  const remaining = targetTime - now();
  return remaining > 0 ? new Promise(resolve => setTimeout(resolve, remaining)) : Promise.resolve();
}

async function runLoadQualification(rawConfig, dependencies = {}) {
  const config = validateLoadConfig(rawConfig, { allowTestTarget: dependencies.allowTestTarget === true });
  const request = dependencies.fetch || globalThis.fetch;
  if (typeof request !== 'function') throw new Error('This Node.js runtime does not provide fetch().');

  const startedAt = new Date().toISOString();
  const now = typeof dependencies.now === 'function' ? dependencies.now : () => performance.now();
  const waitUntil = typeof dependencies.delayUntil === 'function'
    ? dependencies.delayUntil
    : targetTime => delayUntil(targetTime, now);
  const startClock = now();
  const plannedWindowSeconds = Math.min(config.durationSeconds, config.maxRequests / config.targetRps);
  const deadline = startClock + config.durationSeconds * 1000;
  const intervalMs = 1000 / config.targetRps;
  const plannedRequests = Math.min(config.maxRequests, Math.ceil(config.durationSeconds * config.targetRps));
  const metrics = createMetrics();
  let nextSlot = 0;
  let nextDispatchAt = startClock;
  let dispatchQueue = Promise.resolve();
  let schedulerFailure = null;
  const activeControllers = new Set();

  function stopScheduler(error) {
    if (schedulerFailure) return;
    schedulerFailure = error instanceof Error ? error : new Error('Unknown scheduler failure.');
    metrics.schedulerErrors += 1;
    for (const controller of activeControllers) {
      controller.abort({ code: 'SCHEDULER_FAILURE' });
    }
  }

  // Serialize only request-start reservations; in-flight requests remain concurrent.
  // Re-anchor the next start to the actual monotonic request-start time after a
  // delayed wake-up, preserving global spacing instead of releasing overdue work in a burst.
  function startRequest() {
    const start = dispatchQueue.then(async () => {
      let slotClaimed = false;
      try {
        if (schedulerFailure || nextSlot >= plannedRequests) return null;
        const scheduledAt = Math.max(
          startClock + nextSlot * intervalMs,
          nextDispatchAt,
          now(),
        );
        if (scheduledAt >= deadline) return null;

        nextSlot += 1;
        slotClaimed = true;
        await waitUntil(scheduledAt);
        if (schedulerFailure || now() >= deadline) {
          metrics.cancelled += 1;
          return null;
        }

        const requestStarted = now();
        nextDispatchAt = requestStarted + intervalMs;
        const controller = new AbortController();
        const timeout = setTimeout(
          () => controller.abort({ code: 'REQUEST_TIMEOUT' }),
          config.timeoutMs,
        );
        activeControllers.add(controller);
        let responsePromise;
        let synchronousError = false;
        metrics.started += 1;
        try {
          // Invoke fetch while holding the start coordinator so another worker cannot
          // advance a test or real clock before this request is actually started.
          responsePromise = Promise.resolve(request(new URL(config.path, config.url), {
            method: 'GET',
            redirect: 'error',
            signal: controller.signal,
            headers: { accept: 'application/json, text/plain;q=0.9, */*;q=0.1' },
          }));
          metrics.dispatched += 1;
        } catch (error) {
          synchronousError = true;
          metrics.preDispatchErrors += 1;
          responsePromise = Promise.reject(error);
        }
        return { requestStarted, timeout, controller, responsePromise, synchronousError };
      } catch (error) {
        if (slotClaimed) metrics.cancelled += 1;
        stopScheduler(error);
        return null;
      }
    });
    dispatchQueue = start.then(() => undefined, error => {
      stopScheduler(error);
    });
    return start;
  }

  async function worker() {
    while (true) {
      let dispatch;
      try {
        dispatch = await startRequest();
      } catch (error) {
        stopScheduler(error);
        return;
      }
      if (dispatch === null) return;

      let abortHandler;
      const aborted = new Promise(resolve => {
        const resolveAbort = () => resolve({ type: 'aborted', reason: dispatch.controller.signal.reason });
        if (dispatch.controller.signal.aborted) resolveAbort();
        else {
          abortHandler = resolveAbort;
          dispatch.controller.signal.addEventListener('abort', abortHandler, { once: true });
        }
      });
      const response = dispatch.responsePromise.then(
        value => ({ type: 'response', value }),
        error => ({ type: 'error', error }),
      );

      try {
        const outcome = await Promise.race([response, aborted]);
        if (outcome.type === 'response') {
          metrics.completed += 1;
          const status = String(outcome.value.status);
          if (outcome.value.status >= 500) metrics.httpServerErrors += 1;
          metrics.statusCodes[status] = (metrics.statusCodes[status] || 0) + 1;
          if (outcome.value.body && typeof outcome.value.body.cancel === 'function') {
            const cancellation = Promise.resolve().then(() => outcome.value.body.cancel());
            const cancellationState = await Promise.race([
              cancellation.then(() => 'completed', () => 'failed'),
              aborted.then(() => 'aborted'),
            ]);
            if (cancellationState !== 'completed') {
              metrics.responseBodyErrors += 1;
              metrics.errorCodes.response_body_cancel_failed =
                (metrics.errorCodes.response_body_cancel_failed || 0) + 1;
            }
          }
        } else {
          metrics.transportErrors += 1;
          const reason = outcome.type === 'aborted' ? outcome.reason : outcome.error;
          const timedOut = reason?.code === 'REQUEST_TIMEOUT' || reason?.name === 'AbortError';
          const stopped = reason?.code === 'SCHEDULER_FAILURE';
          if (!dispatch.synchronousError) metrics.outcomeUnknown += 1;
          const code = stopped ? 'scheduler_cancelled' : timedOut ? 'timeout' : 'request_error';
          metrics.errorCodes[code] = (metrics.errorCodes[code] || 0) + 1;
        }
      } finally {
        clearTimeout(dispatch.timeout);
        if (abortHandler) dispatch.controller.signal.removeEventListener('abort', abortHandler);
        activeControllers.delete(dispatch.controller);
        recordLatency(metrics, now() - dispatch.requestStarted);
      }
    }
  }

  await Promise.all(Array.from({ length: config.concurrency }, () => worker()));
  const completedAt = new Date().toISOString();
  const elapsedMs = Math.max(1, now() - startClock);
  const claimed = nextSlot;
  if (!(metrics.started + metrics.cancelled === claimed &&
      metrics.dispatched + metrics.preDispatchErrors === metrics.started &&
      metrics.completed + metrics.outcomeUnknown === metrics.dispatched &&
      metrics.completed + metrics.transportErrors === metrics.started &&
      metrics.outcomeUnknown <= metrics.transportErrors &&
      claimed <= plannedRequests)) {
    throw new Error('Request lifecycle accounting invariant failed.');
  }
  const histogram = [
    ...LATENCY_BUCKETS_MS.map(bucket => metrics.latencyHistogram[String(bucket)]),
    metrics.latencyHistogram['+Inf'] || 0,
  ];
  const histogramObject = {
    unit: 'ms',
    buckets: LATENCY_BUCKETS_MS.map((le, index) => ({ le, count: histogram[index] })),
    overflow: histogram[histogram.length - 1],
  };
  const p50UpperBoundMs = percentileFromHistogram(histogram, metrics.started, 0.50);
  const p95UpperBoundMs = percentileFromHistogram(histogram, metrics.started, 0.95);
  const p99UpperBoundMs = percentileFromHistogram(histogram, metrics.started, 0.99);
  const successfulResponses = Object.entries(metrics.statusCodes).reduce((total, [status, count]) => {
    const code = Number(status);
    return Number.isInteger(code) && code >= 200 && code < 300 ? total + count : total;
  }, 0);
  const httpErrorResponses = metrics.completed - successfulResponses;
  const errorRate = metrics.started > 0
    ? (metrics.transportErrors + httpErrorResponses) / metrics.started
    : null;
  const successfulRps = successfulResponses / (elapsedMs / 1000);
  const objectives = evaluateAcceptanceObjectives(config.acceptance, {
    p95UpperBoundMs,
    errorRate,
    successfulRps,
  });

  return {
    schemaVersion: 1,
    gate: 'load-backup-restore',
    measurement: 'http-get-observation',
    status: 'OBSERVATION_ONLY',
    stop: {
      state: schedulerFailure ? 'STOPPED' : 'COMPLETED',
      reason: schedulerFailure ? 'scheduler_error' : null,
    },
    sourceCommit: config.sourceCommit || null,
    runId: process.env.GITHUB_RUN_ID || null,
    target: { environment: config.environment, label: config.targetLabel, path: config.path },
    configuration: {
      requestedRps: config.targetRps,
      plannedWindowSeconds,
      durationSeconds: config.durationSeconds,
      concurrency: config.concurrency,
      maxRequests: config.maxRequests,
      timeoutMs: config.timeoutMs,
      method: 'GET',
      seed: 'not-applicable-single-fixed-path',
    },
    startedAt,
    completedAt,
    elapsedMs: Math.round(elapsedMs),
    requests: {
      scheduled: plannedRequests,
      claimed,
      started: metrics.started,
      dispatched: metrics.dispatched,
      completed: metrics.completed,
      successfulResponses,
      httpErrorResponses,
      cancelled: metrics.cancelled,
      outcomeUnknown: metrics.outcomeUnknown,
      transportErrors: metrics.transportErrors,
      preDispatchErrors: metrics.preDispatchErrors,
      schedulerErrors: metrics.schedulerErrors,
      responseBodyErrors: metrics.responseBodyErrors,
      httpServerErrors: metrics.httpServerErrors,
      achievedRps: Number((metrics.dispatched / plannedWindowSeconds).toFixed(3)),
      completionRps: Number((metrics.completed / (elapsedMs / 1000)).toFixed(3)),
      successfulRps: Number(successfulRps.toFixed(3)),
      errorRate: errorRate == null ? null : Number(errorRate.toFixed(6)),
      statusCodes: metrics.statusCodes,
      errorCodes: metrics.errorCodes,
    },
    latency: {
      count: metrics.started,
      averageMs: metrics.started ? Number((metrics.latencySumMs / metrics.started).toFixed(2)) : null,
      maxMs: Number(metrics.latencyMaxMs.toFixed(2)),
      p50UpperBoundMs,
      p95UpperBoundMs,
      p99UpperBoundMs,
      histogram: histogramObject,
    },
    objectives,
    limitations: [
      'The run remains OBSERVATION_ONLY; objective results evaluate only explicitly supplied HTTP latency, error-rate, and successful-throughput criteria.',
      'Single fixed GET path; no authenticated, mutating, multi-route or tenant-specific workload is generated.',
      'Latency uses a bounded histogram and reports bucket upper bounds, not exact raw-sample quantiles.',
      'Target-side CPU, memory, database, outbox, graph and object-store metrics must be correlated from the approved observability system; this runner does not evaluate resource budgets.',
      'The target origin is intentionally omitted from the report; retain it in the access-controlled run record.',
    ],
  };
}

function getExitCode(report) {
  return report.requests.transportErrors > 0 ||
    report.requests.httpServerErrors > 0 ||
    report.requests.schedulerErrors > 0 ||
    report.requests.responseBodyErrors > 0 ||
    report.requests.outcomeUnknown > 0 ||
    report.objectives?.status === 'FAIL' ||
    report.objectives?.status === 'INDETERMINATE' ? 1 : 0;
}

function parseArguments(argv) {
  const values = Object.create(null);
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (!argument.startsWith('--')) throw new Error('Unexpected argument: ' + argument);
    const key = argument.slice(2);
    if (!['url', 'path', 'label', 'rps', 'duration-seconds', 'concurrency', 'max-requests', 'timeout-ms',
      'objectives-ref', 'max-p95-latency-ms', 'max-error-rate', 'min-successful-rps'].includes(key)) {
      throw new Error('Unknown argument: --' + key);
    }
    if (values[key] !== undefined || argv[index + 1] === undefined || argv[index + 1].startsWith('--')) {
      throw new Error('Missing or duplicate value for --' + key + '.');
    }
    values[key] = argv[++index];
  }
  const required = ['url', 'path', 'label', 'rps', 'duration-seconds', 'concurrency', 'max-requests', 'timeout-ms'];
  const missing = required.filter(key => values[key] === undefined);
  if (missing.length) throw new Error('Missing required arguments: ' + missing.map(key => '--' + key).join(', '));
  const objectiveOptionKeys = [
    'objectives-ref',
    'max-p95-latency-ms',
    'max-error-rate',
    'min-successful-rps',
  ];
  const suppliedObjectiveOptions = objectiveOptionKeys.filter(key => values[key] !== undefined);
  if (suppliedObjectiveOptions.length !== 0 && suppliedObjectiveOptions.length !== objectiveOptionKeys.length) {
    throw new Error('All objective options must be supplied together: ' + objectiveOptionKeys.map(key => '--' + key).join(', ') + '.');
  }
  const numeric = key => {
    const value = Number(values[key]);
    if (!Number.isFinite(value)) throw new Error('--' + key + ' must be numeric.');
    return value;
  };
  const acceptance = suppliedObjectiveOptions.length === 0 ? undefined : {
    reference: values['objectives-ref'],
    maxP95LatencyMs: numeric('max-p95-latency-ms'),
    maxErrorRate: numeric('max-error-rate'),
    minSuccessfulRps: numeric('min-successful-rps'),
  };
  return {
    environment: process.env.VIRGOSCORPIO_HUB_LOAD_ENVIRONMENT,
    approvedTargetOrigin: process.env.VIRGOSCORPIO_HUB_LOAD_APPROVED_TARGET_ORIGIN,
    sourceCommit: process.env.VIRGOSCORPIO_HUB_LOAD_SOURCE_COMMIT || process.env.GITHUB_SHA,
    url: values.url,
    path: values.path,
    targetLabel: values.label,
    targetRps: numeric('rps'),
    durationSeconds: numeric('duration-seconds'),
    concurrency: numeric('concurrency'),
    maxRequests: numeric('max-requests'),
    timeoutMs: numeric('timeout-ms'),
    acceptance,
  };
}

function writeEvidence(report) {
  const root = path.resolve(__dirname, '..');
  const directory = path.join(root, 'artifacts', 'evidence');
  const output = path.join(directory, 'load-qualification-run.json');
  fs.mkdirSync(directory, { recursive: true });
  let current = root;
  for (const segment of path.relative(root, directory).split(path.sep)) {
    current = path.join(current, segment);
    const stat = fs.lstatSync(current);
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error('Evidence output path must not contain symlinks or non-directories.');
  }
  const flags = fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_TRUNC |
    (fs.constants.O_NOFOLLOW || 0);
  const descriptor = fs.openSync(output, flags, 0o600);
  try {
    if (!fs.fstatSync(descriptor).isFile()) throw new Error('Evidence output must be a regular file.');
    fs.fchmodSync(descriptor, 0o600);
    fs.writeFileSync(descriptor, JSON.stringify(report, null, 2) + '\n');
  } finally {
    fs.closeSync(descriptor);
  }
  return output;
}

async function main(argv = process.argv.slice(2)) {
  if (process.env.VIRGOSCORPIO_HUB_LOAD_APPROVED !== 'true') {
    throw new Error('Safety stop: set VIRGOSCORPIO_HUB_LOAD_APPROVED=true only after the staging target and run parameters are approved.');
  }
  const config = parseArguments(argv);
  if (typeof config.sourceCommit !== 'string' || !/^[0-9a-f]{40}$/i.test(config.sourceCommit)) {
    throw new Error('Safety stop: provide VIRGOSCORPIO_HUB_LOAD_SOURCE_COMMIT or run from a GitHub workflow with a full GITHUB_SHA.');
  }
  const report = await runLoadQualification(config);
  const output = writeEvidence(report);
  console.log(JSON.stringify({
    status: report.status,
    requests: report.requests,
    latency: report.latency,
    evidence: path.relative(path.resolve(__dirname, '..'), output),
  }, null, 2));
  if (getExitCode(report) !== 0) process.exitCode = 1;
}

if (require.main === module) {
  main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = {
  LIMITS,
  LATENCY_BUCKETS_MS,
  isLoopback,
  validateLoadConfig,
  validateAcceptanceObjectives,
  evaluateAcceptanceObjectives,
  percentileFromHistogram,
  getExitCode,
  runLoadQualification,
  parseArguments,
};
