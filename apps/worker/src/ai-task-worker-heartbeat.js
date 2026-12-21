'use strict';

const HEARTBEAT_STATUSES = new Set(['starting', 'running', 'draining', 'stopped', 'failed']);
const DEFAULT_HEARTBEAT_INTERVAL_MS = 30_000;

function safeErrorCode(error) {
  const code = typeof error?.code === 'string' ? error.code : '';
  return /^[A-Z0-9_]{1,100}$/.test(code)
    ? code
    : 'ERR_VIRGOSCORPIO_HUB_AI_WORKER_HEARTBEAT_FAILED';
}

function createAIWorkerHeartbeatReporter({
  store,
  workerId,
  instanceId,
  serviceVersion,
  intervalMs = DEFAULT_HEARTBEAT_INTERVAL_MS,
  logger,
  setIntervalFn = setInterval,
  clearIntervalFn = clearInterval
} = {}) {
  if (!store || typeof store.upsert !== 'function') {
    throw new TypeError('An AI worker heartbeat store is required.');
  }
  if (!logger || typeof logger.emit !== 'function') {
    throw new TypeError('A structured logger is required for AI worker heartbeats.');
  }
  if (typeof setIntervalFn !== 'function' || typeof clearIntervalFn !== 'function') {
    throw new TypeError('AI worker heartbeat timer functions are required.');
  }
  if (!Number.isSafeInteger(intervalMs) || intervalMs < 1_000 || intervalMs > 300_000) {
    throw new RangeError('AI worker heartbeat interval must be between 1000 and 300000 milliseconds.');
  }
  if (typeof workerId !== 'string' || !/^[A-Za-z0-9._:-]{1,100}$/.test(workerId) ||
      typeof instanceId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(instanceId) ||
      typeof serviceVersion !== 'string' || !/^[A-Za-z0-9.+-]{1,64}$/.test(serviceVersion)) {
    throw new TypeError('AI worker heartbeat identity is invalid.');
  }

  let status = 'starting';
  let timer = null;
  let inFlight = null;
  let started = false;

  function reportFailure(error) {
    try {
      logger.emit('warn', 'virgoscorpio_hub.ai_worker.heartbeat_failed', {
        component: 'ai', operation: 'worker_heartbeat',
        code: safeErrorCode(error), outcome: 'degraded'
      });
    } catch {}
  }

  async function persist(nextStatus, { required = false } = {}) {
    const operation = Promise.resolve().then(() => store.upsert({
      workerId, instanceId, serviceVersion, status: nextStatus
    }));
    inFlight = operation;
    try {
      return await operation;
    } catch (error) {
      if (required) throw error;
      reportFailure(error);
      return null;
    } finally {
      if (inFlight === operation) inFlight = null;
    }
  }

  async function tick() {
    if (!started || inFlight || !timer) return null;
    return persist(status);
  }

  async function setStatus(nextStatus) {
    if (!HEARTBEAT_STATUSES.has(nextStatus)) throw new TypeError('Unsupported AI worker heartbeat status.');
    status = nextStatus;
    if (inFlight) await inFlight.catch(() => {});
    return persist(status);
  }

  async function start() {
    if (started) throw new Error('AI worker heartbeat reporter has already started.');
    await persist('starting', { required: true });
    status = 'running';
    await persist('running', { required: true });
    started = true;
    timer = setIntervalFn(() => { void tick(); }, intervalMs);
    timer.unref?.();
    return true;
  }

  async function stop(finalStatus = 'stopped') {
    if (!['stopped', 'failed'].includes(finalStatus)) {
      throw new TypeError('AI worker heartbeat reporter must stop as stopped or failed.');
    }
    if (timer) clearIntervalFn(timer);
    timer = null;
    status = finalStatus;
    if (inFlight) await inFlight.catch(() => {});
    const result = await persist(finalStatus);
    started = false;
    return result;
  }

  return Object.freeze({ start, tick, setStatus, stop, get status() { return status; } });
}

module.exports = { createAIWorkerHeartbeatReporter, DEFAULT_HEARTBEAT_INTERVAL_MS };
