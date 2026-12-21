'use strict';

const { boundedInt } = require('../packages/ai/src/config');
const { createPostgresPool } = require('../packages/db/src/postgres-store');
const { createAITaskWorkerHeartbeatStore } = require('../packages/db/src/ai-task-worker-heartbeat');
const { getWorkerHeartbeatStaleAfterMs } = require('./inspect-ai-task-worker-health');

const WORKER_ID_PATTERN = /^[A-Za-z0-9._:-]{1,100}$/;

function getReadinessConfig(env = process.env) {
  const workerId = env.VIRGOSCORPIO_HUB_AI_WORKER_READINESS_ID || null;
  if (workerId !== null && !WORKER_ID_PATTERN.test(workerId)) {
    throw new TypeError('AI worker readiness ID must be a safe 1-100 character identifier.');
  }
  return Object.freeze({
    workerId,
    expectedInstances: boundedInt(env.VIRGOSCORPIO_HUB_AI_WORKER_EXPECTED_INSTANCES, 1, 1, 500,
      'VIRGOSCORPIO_HUB_AI_WORKER_EXPECTED_INSTANCES'),
    staleAfterMs: getWorkerHeartbeatStaleAfterMs(env)
  });
}

async function main(env = process.env, logger = console, poolFactory = createPostgresPool) {
  if (!env.DATABASE_URL) {
    throw Object.assign(new Error('DATABASE_URL is required to check AI worker readiness.'), {
      code: 'ERR_VIRGOSCORPIO_HUB_AI_WORKER_READINESS_DATABASE_REQUIRED'
    });
  }
  const config = getReadinessConfig(env);
  const pool = poolFactory(env);
  try {
    const store = createAITaskWorkerHeartbeatStore({ pool });
    if (!(await store.isAvailable())) {
      throw Object.assign(new Error('AI worker heartbeat schema is unavailable; apply migration 0028 first.'), {
        code: 'ERR_VIRGOSCORPIO_HUB_AI_WORKER_HEARTBEAT_SCHEMA_NOT_READY'
      });
    }
    const snapshot = await store.list({ staleAfterMs: config.staleAfterMs });
    const workers = config.workerId ? snapshot.workers.filter(worker => worker.workerId === config.workerId) : snapshot.workers;
    const activeWorkerCount = workers.filter(worker => worker.status === 'running' && !worker.stale).length;
    const staleWorkerCount = workers.filter(worker =>
      ['starting', 'running', 'draining'].includes(worker.status) && worker.stale).length;
    const failedWorkerCount = workers.filter(worker => worker.status === 'failed').length;
    const ready = activeWorkerCount >= config.expectedInstances && staleWorkerCount === 0 &&
      failedWorkerCount === 0 && !snapshot.truncated;
    const result = Object.freeze({
      status: ready ? 'ready' : 'not_ready', expectedInstances: config.expectedInstances,
      activeWorkerCount, staleWorkerCount, failedWorkerCount, truncated: snapshot.truncated,
      workerId: config.workerId
    });
    logger.log(JSON.stringify(result));
    return Object.freeze({ ...result, exitCode: ready ? 0 : 1 });
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  main().then(result => {
    if (result.exitCode !== 0) process.exitCode = result.exitCode;
  }).catch(error => {
    const code = typeof error?.code === 'string' && /^[A-Z0-9_]{1,100}$/.test(error.code)
      ? error.code : 'ERR_VIRGOSCORPIO_HUB_AI_WORKER_READINESS_FAILED';
    console.error('AI worker readiness check failed:', code);
    process.exitCode = 1;
  });
}

module.exports = { getReadinessConfig, main };