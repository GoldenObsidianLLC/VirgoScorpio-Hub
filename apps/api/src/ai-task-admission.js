'use strict';

const { createAITaskRequestFingerprint } = require('../../../packages/security/src/ai-task-request-fingerprint');
const { UUID_RE } = require('../../../packages/domain/src/identifiers');

function isAIQueueAdmissionEnabled(env = process.env) {
  return env.VIRGOSCORPIO_HUB_AI_QUEUE_ADMISSION_ENABLED === 'true' &&
    env.VIRGOSCORPIO_HUB_AI_QUEUE_WORKER_ENABLED === 'true' &&
    (env.NODE_ENV !== 'production' || env.VIRGOSCORPIO_HUB_WORKER_APPROVED === 'true');
}

function createAITaskAdmissionService({
  pool,
  withTransaction,
  getQueueStore,
  authorizeCapability,
  authorizeRequest,
  reserveUsage
} = {}) {
  for (const [name, value] of Object.entries({
    withTransaction, getQueueStore, authorizeCapability, authorizeRequest, reserveUsage
  })) {
    if (typeof value !== 'function') {
      throw new TypeError('AI task admission requires ' + name + '().');
    }
  }
  if (!pool || typeof pool.connect !== 'function') {
    throw new TypeError('AI task admission requires a PostgreSQL pool with connect().');
  }

  async function admit({
    actor, siteId, taskType, payload, inputChars, requestId, idempotencyKey
  } = {}) {
    if (typeof actor?.user?.id !== 'string' || !UUID_RE.test(actor.user.id)) {
      throw Object.assign(new Error('Durable AI task admission requires a persistent authenticated actor.'), {
        code: 'ERR_VIRGOSCORPIO_HUB_AI_TASK_ACTOR_REQUIRED',
        statusCode: 401
      });
    }
    const queueStore = await getQueueStore();
    if (!queueStore || typeof queueStore.createAndEnqueue !== 'function') {
      throw Object.assign(new Error('Durable AI task admission is unavailable until PostgreSQL queue storage and encryption are configured.'), {
        code: 'ERR_VIRGOSCORPIO_HUB_AI_QUEUE_UNAVAILABLE',
        statusCode: 503
      });
    }

    const requestFingerprint = createAITaskRequestFingerprint({ taskType, inputChars, payload });
    return withTransaction(pool, async queryable => {
      await authorizeCapability({ queryable, actor, siteId, capability: 'ai:use' });
      const governance = await authorizeRequest({ queryable, actor, siteId, payload });
      const admission = await queueStore.createAndEnqueue({
        siteId,
        actorId: actor.user.id,
        requestId,
        taskType,
        inputChars,
        payload,
        idempotencyKey,
        requestFingerprint,
        queryable
      });

      // Admission and quota are one transaction. A new queue item is rolled
      // back if quota reservation fails; an exact replay does not spend quota.
      if (!admission.idempotentReplay) {
        await reserveUsage({
          queryable, actor, siteId, body: payload, action: taskType,
          inputChars, governance
        });
      }
      return admission;
    });
  }

  return Object.freeze({ admit });
}

module.exports = { isAIQueueAdmissionEnabled, createAITaskAdmissionService };
