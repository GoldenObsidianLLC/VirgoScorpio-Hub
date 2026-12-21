'use strict';

const path = require('node:path');
const { loadEnvFile } = require('./load-env');
const { createPostgresPool } = require('../packages/db/src/postgres-store');
const { createAITaskWorkerControlStore } = require('../packages/db/src/ai-task-worker-control');

const CONTROL_DATABASE_URL_ENV = 'VIRGOSCORPIO_HUB_AI_WORKER_CONTROL_DATABASE_URL';

function parseControlCommand(argv = []) {
  if (!Array.isArray(argv) || !['status', 'pause', 'resume'].includes(argv[0])) {
    throw Object.assign(new Error('Usage: npm run ai-worker:control -- <status|pause|resume> [--reason "..."]'), {
      code: 'ERR_VIRGOSCORPIO_HUB_AI_WORKER_CONTROL_USAGE'
    });
  }
  const command = argv[0];
  let reason = null;
  if (command === 'status') {
    if (argv.length !== 1) throw Object.assign(new Error('status does not accept additional arguments.'), {
      code: 'ERR_VIRGOSCORPIO_HUB_AI_WORKER_CONTROL_USAGE'
    });
  } else {
    if (argv.length !== 3 || argv[1] !== '--reason') {
      throw Object.assign(new Error(command + ' requires --reason "...".'), {
        code: 'ERR_VIRGOSCORPIO_HUB_AI_WORKER_CONTROL_USAGE'
      });
    }
    reason = argv[2];
  }
  return Object.freeze({ command, reason });
}

async function main(argv = process.argv.slice(2), env = process.env, poolFactory = createPostgresPool, logger = console) {
  const parsed = parseControlCommand(argv);
  const controlDatabaseUrl = env[CONTROL_DATABASE_URL_ENV];
  if (typeof controlDatabaseUrl !== 'string' || !controlDatabaseUrl.trim()) {
    throw Object.assign(new Error(CONTROL_DATABASE_URL_ENV + ' is required; use a dedicated operator database role.'), {
      code: 'ERR_VIRGOSCORPIO_HUB_AI_WORKER_CONTROL_DATABASE_REQUIRED'
    });
  }
  const pool = poolFactory({ ...env, DATABASE_URL: controlDatabaseUrl, DATABASE_POOL_MAX: '1' });
  if (!pool) throw Object.assign(new Error('The AI worker control database connection could not be created.'), {
    code: 'ERR_VIRGOSCORPIO_HUB_AI_WORKER_CONTROL_DATABASE_REQUIRED'
  });
  try {
    const store = createAITaskWorkerControlStore({ pool });
    if (!(await store.isAvailable())) {
      throw Object.assign(new Error('AI worker control schema is unavailable; apply migration 0029 first.'), {
        code: 'ERR_VIRGOSCORPIO_HUB_AI_WORKER_CONTROL_SCHEMA_NOT_READY'
      });
    }
    let result;
    if (parsed.command === 'status') {
      result = { state: await store.get(), recentActions: await store.listEvents({ limit: 10 }) };
    } else {
      result = await store.setPaused({ paused: parsed.command === 'pause', reason: parsed.reason });
    }
    logger.log(JSON.stringify(result, null, 2));
    return result;
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  loadEnvFile(path.resolve(process.cwd(), '.env'));
  main().catch(error => {
    const code = typeof error?.code === 'string' && /^[A-Z0-9_]{1,100}$/.test(error.code)
      ? error.code
      : 'ERR_VIRGOSCORPIO_HUB_AI_WORKER_CONTROL_FAILED';
    console.error('AI worker control command failed:', code);
    process.exitCode = 1;
  });
}

module.exports = { CONTROL_DATABASE_URL_ENV, parseControlCommand, main };
