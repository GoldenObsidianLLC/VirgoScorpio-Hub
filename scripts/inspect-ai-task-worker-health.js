'use strict';

const { boundedInt } = require('../packages/ai/src/config');
const { createPostgresPool } = require('../packages/db/src/postgres-store');
const { createAITaskWorkerHeartbeatStore } = require('../packages/db/src/ai-task-worker-heartbeat');

function getWorkerHeartbeatStaleAfterMs(env = process.env) {
  const intervalMs = boundedInt(
    env.VIRGOSCORPIO_HUB_AI_WORKER_HEARTBEAT_INTERVAL_MS,
    30_000, 1_000, 300_000, 'VIRGOSCORPIO_HUB_AI_WORKER_HEARTBEAT_INTERVAL_MS'
  );
  return boundedInt(
    env.VIRGOSCORPIO_HUB_AI_WORKER_HEARTBEAT_STALE_AFTER_MS,
    intervalMs * 3, 1_000, 3_600_000, 'VIRGOSCORPIO_HUB_AI_WORKER_HEARTBEAT_STALE_AFTER_MS'
  );
}

async function main(env = process.env, logger = console, poolFactory = createPostgresPool) {
  if (!env.DATABASE_URL) {
    throw Object.assign(new Error('DATABASE_URL is required to inspect AI worker health.'), {
      code: 'ERR_VIRGOSCORPIO_HUB_AI_WORKER_HEALTH_DATABASE_REQUIRED'
    });
  }
  const pool = poolFactory(env);
  try {
    const store = createAITaskWorkerHeartbeatStore({ pool });
    if (!(await store.isAvailable())) {
      throw Object.assign(new Error('AI worker heartbeat schema is unavailable; apply migration 0028 first.'), {
        code: 'ERR_VIRGOSCORPIO_HUB_AI_WORKER_HEARTBEAT_SCHEMA_NOT_READY'
      });
    }
    const staleAfterMs = getWorkerHeartbeatStaleAfterMs(env);
    const snapshot = await store.list({ staleAfterMs });
    const workers = snapshot.workers;
    const staleWorkerCount = workers.filter(worker => worker.stale).length;
    const activeWorkerCount = workers.filter(worker =>
      ['starting', 'running', 'draining'].includes(worker.status) && !worker.stale
    ).length;
    const failedWorkerCount = workers.filter(worker => worker.status === 'failed').length;
    const stoppedWorkerCount = workers.filter(worker => worker.status === 'stopped').length;
    const status = staleWorkerCount || failedWorkerCount || snapshot.truncated
      ? 'degraded'
      : activeWorkerCount ? 'ok' : 'not_running';
    const result = Object.freeze({
      status,
      staleAfterMs,
      totalWorkerCount: snapshot.totalCount,
      activeWorkerCount,
      staleWorkerCount,
      failedWorkerCount,
      stoppedWorkerCount,
      truncated: snapshot.truncated,
      workers
    });
    logger.log(JSON.stringify(result, null, 2));
    return Object.freeze({ ...result, exitCode: status === 'degraded' ? 1 : 0 });
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  main().then(result => {
    if (result.exitCode !== 0) process.exitCode = result.exitCode;
  }).catch(error => {
    const code = typeof error?.code === 'string' && /^[A-Z0-9_]{1,100}$/.test(error.code)
      ? error.code
      : 'ERR_VIRGOSCORPIO_HUB_AI_WORKER_HEALTH_FAILED';
    console.error('AI worker health inspection failed:', code);
    process.exitCode = 1;
  });
}

module.exports = { getWorkerHeartbeatStaleAfterMs, main };
