'use strict';

const { createPostgresPool } = require('../packages/db/src/postgres-store');
const { createAITaskQueueStore } = require('../packages/db/src/ai-task-queue');
const { getAITaskPayloadCipherOptions } = require('../packages/security/src/ai-task-keyring');

function parseBatchSize(value) {
  const parsed = value === undefined ? 50 : Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > 500) {
    throw new RangeError('VIRGOSCORPIO_HUB_AI_QUEUE_KEY_ROTATION_BATCH_SIZE must be between 1 and 500.');
  }
  return parsed;
}

async function main(env = process.env, logger = console) {
  if (env.VIRGOSCORPIO_HUB_AI_QUEUE_ADMISSION_ENABLED === 'true' ||
      env.VIRGOSCORPIO_HUB_AI_QUEUE_WORKER_ENABLED === 'true') {
    throw new Error('Disable AI queue admission and worker consumption before running key rotation.');
  }
  if (!env.DATABASE_URL) throw new Error('DATABASE_URL is required for AI task key rotation.');
  const pool = createPostgresPool(env);
  try {
    const queueStore = createAITaskQueueStore({ pool, ...getAITaskPayloadCipherOptions(env) });
    if (!(await queueStore.isAvailable())) {
      throw Object.assign(new Error('AI task queue schema is not ready; apply migrations 0018, 0025, 0026, and 0027 first.'), {
        code: 'ERR_VIRGOSCORPIO_HUB_AI_QUEUE_SCHEMA_NOT_READY'
      });
    }
    const result = await queueStore.rotateEncryptionKeys({ limit: parseBatchSize(env.VIRGOSCORPIO_HUB_AI_QUEUE_KEY_ROTATION_BATCH_SIZE) });
    logger.info('AI task encryption key rotation batch completed.', {
      scanned: result.scanned, rotated: result.rotated, activeKeyId: result.activeKeyId
    });
    return result;
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  main().catch(error => {
    console.error('AI task encryption key rotation failed:', error.code || 'ERR_VIRGOSCORPIO_HUB_AI_QUEUE_KEY_ROTATION_FAILED');
    process.exitCode = 1;
  });
}

module.exports = { parseBatchSize, main };
