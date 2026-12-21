'use strict';

const { UUID_RE } = require('../../../packages/domain/src/identifiers');
const { assertSiteCapabilityInTransaction } = require('../../../packages/community/src/workflows');
const { withTransaction } = require('../../../packages/db/src/transaction');
const { assertAIRequestAllowed } = require('../../../packages/ai/src/governance');

function executionError(statusCode, code, message) {
  return Object.assign(new Error(message), { statusCode, code });
}

function createAITaskExecutionAuthorizer({
  pool,
  globalAllowedProviders,
  allowExternalContent = false
} = {}) {
  if (!pool || typeof pool.connect !== 'function') {
    throw new TypeError('A PostgreSQL pool with connect() is required.');
  }
  const allowedProviders = globalAllowedProviders instanceof Set
    ? new Set(globalAllowedProviders)
    : new Set(Array.isArray(globalAllowedProviders) ? globalAllowedProviders : []);

  async function authorize({ task, payload, provider, markClaimExecuting } = {}) {
    if (!task || typeof task !== 'object' ||
        typeof task.siteId !== 'string' || !UUID_RE.test(task.siteId) ||
        typeof task.actorId !== 'string' || !UUID_RE.test(task.actorId)) {
      throw executionError(403, 'ERR_VIRGOSCORPIO_HUB_AI_TASK_AUTHORITY_INVALID',
        'AI task execution requires a valid site and authenticated actor.');
    }
    if (typeof provider !== 'string') {
      throw executionError(503, 'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_INVALID',
        'AI task provider selection is unavailable.');
    }

    const context = {
      actor: { isDeveloper: false },
      fail: (statusCode, code, message) => executionError(statusCode, code, message)
    };

    return withTransaction(pool, async client => {
      await assertSiteCapabilityInTransaction(
        client, context, task.siteId.toLowerCase(), task.actorId.toLowerCase(), 'ai:use'
      );
      const result = await client.query(
        'SELECT site_id,enabled,allow_external_content,allowed_providers,max_data_classification,' +
        'daily_request_limit,daily_input_chars_limit,require_human_review,updated_at ' +
        'FROM site_ai_policies WHERE site_id=$1 FOR SHARE',
        [task.siteId.toLowerCase()]
      );
      const policy = result.rows[0];
      if (!policy) {
        throw executionError(403, 'ERR_VIRGOSCORPIO_HUB_AI_DISABLED',
          'AI assistance is not enabled for this site.');
      }

      const decision = assertAIRequestAllowed({
        policy,
        provider,
        globalAllowedProviders: allowedProviders,
        allowExternalContent,
        body: payload && typeof payload === 'object' ? payload : {},
        fail: executionError
      });

      if (typeof markClaimExecuting !== 'function' || !(await markClaimExecuting(client))) {
        throw executionError(409, 'ERR_VIRGOSCORPIO_HUB_AI_QUEUE_LEASE_LOST',
          'The AI task was cancelled or its execution lease was lost before provider dispatch.');
      }

      return Object.freeze({
        siteId: task.siteId.toLowerCase(),
        actorId: task.actorId.toLowerCase(),
        provider: decision.provider,
        classification: decision.classification,
        requireHumanReview: policy.require_human_review === true,
        executionStarted: true
      });
    });
  }

  return Object.freeze({ authorize });
}

module.exports = { createAITaskExecutionAuthorizer };
