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
  allowExternalContent = false,
  reserveBudget = null
} = {}) {
  if (!pool || typeof pool.connect !== 'function') {
    throw new TypeError('A PostgreSQL pool with connect() is required.');
  }
  const allowedProviders = globalAllowedProviders instanceof Set
    ? new Set(globalAllowedProviders)
    : new Set(Array.isArray(globalAllowedProviders) ? globalAllowedProviders : []);

  async function authorize({ task, payload, provider, candidates, markClaimExecuting, attempt = 1 } = {}) {
    if (!task || typeof task !== 'object' ||
        typeof task.siteId !== 'string' || !UUID_RE.test(task.siteId) ||
        typeof task.actorId !== 'string' || !UUID_RE.test(task.actorId)) {
      throw executionError(403, 'ERR_VIRGOSCORPIO_HUB_AI_TASK_AUTHORITY_INVALID',
        'AI task execution requires a valid site and authenticated actor.');
    }
    const providerCandidates = Array.isArray(candidates)
      ? candidates
      : [{ provider }];
    if (providerCandidates.length < 1 || providerCandidates.length > 10 ||
        providerCandidates.some(candidate => !candidate || typeof candidate.provider !== 'string' ||
          (candidate.model !== undefined && typeof candidate.model !== 'string') ||
          (candidate.profileId !== undefined && typeof candidate.profileId !== 'string'))) {
      throw executionError(503, 'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_INVALID',
        'AI task provider candidates are unavailable or invalid.');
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

      if (typeof markClaimExecuting !== 'function') {
        throw executionError(409, 'ERR_VIRGOSCORPIO_HUB_AI_QUEUE_LEASE_LOST',
          'The AI task execution fence is unavailable.');
      }

      let selected = null;
      let lastCandidateDenial = null;
      for (const candidate of providerCandidates) {
        let decision;
        try {
          decision = assertAIRequestAllowed({
            policy,
            provider: candidate.provider,
            globalAllowedProviders: allowedProviders,
            allowExternalContent,
            body: payload && typeof payload === 'object' ? payload : {},
            fail: executionError
          });
        } catch (error) {
          if ([
            'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_NOT_ALLOWED',
            'ERR_VIRGOSCORPIO_HUB_AI_EXTERNAL_CONTENT_DISABLED',
            'ERR_VIRGOSCORPIO_HUB_AI_CLASSIFICATION_BLOCKED'
          ].includes(error?.code)) {
            lastCandidateDenial = error;
            continue;
          }
          throw error;
        }

        if (typeof reserveBudget === 'function') {
          try {
            await reserveBudget({ queryable: client, task, payload, candidate, attempt, decision });
          } catch (budgetError) {
            if (budgetError?.code === 'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_BUDGET_EXCEEDED') {
              lastCandidateDenial = budgetError;
              continue;
            }
            throw budgetError;
          }
        }
        if (!(await markClaimExecuting(client, candidate))) {
          throw executionError(409, 'ERR_VIRGOSCORPIO_HUB_AI_QUEUE_LEASE_LOST',
            'The AI task was cancelled or its execution lease was lost before provider dispatch.');
        }
        selected = { candidate, decision };
        break;
      }

      if (!selected) {
        throw lastCandidateDenial || executionError(403,
          'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_NOT_ALLOWED',
          'No configured AI provider candidate is allowed by the current site policy.');
      }

      return Object.freeze({
        siteId: task.siteId.toLowerCase(),
        actorId: task.actorId.toLowerCase(),
        provider: selected.decision.provider,
        ...(selected.candidate.model !== undefined ? { model: selected.candidate.model } : {}),
        ...(selected.candidate.profileId ? { profileId: selected.candidate.profileId } : {}),
        classification: selected.decision.classification,
        requireHumanReview: policy.require_human_review === true,
        executionStarted: true
      });
    });
  }

  return Object.freeze({ authorize });
}

module.exports = { createAITaskExecutionAuthorizer };
