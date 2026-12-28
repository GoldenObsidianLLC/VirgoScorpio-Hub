'use strict';

const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { assertSupportedNodeRuntime } = require('../../../scripts/node-runtime-policy');
assertSupportedNodeRuntime();
const { loadEnvFile } = require('../../../scripts/load-env');
const { boundedInt } = require('../../../packages/ai/src/config');
const { createAIService } = require('../../../packages/ai/src/service');
const { createAIProviderFromProfile } = require('../../../packages/ai/src/provider-factory');
const { parseAIProviderDeploymentConfig } = require('../../../packages/ai/src/provider-profiles');
const { createAIModelCatalog, parseAIModelCatalogRequired } = require('../../../packages/ai/src/model-catalog');
const { createAIDataProcessingPolicy, parseAIDataProcessingPolicyRequired } = require('../../../packages/ai/src/data-processing-policy');
const { createAIProviderPricingCatalog, parseAIProviderPricingRequired } = require('../../../packages/ai/src/provider-pricing');
const { createAIProviderBudgetCatalog, parseAIProviderBudgetRequired } = require('../../../packages/ai/src/provider-budget');
const { createAIProviderOperationsPolicy, parseAIProviderOperationsPolicyRequired } = require('../../../packages/ai/src/provider-operations-policy');
const {
  createAIProviderHealthMonitor,
  selectHealthEligibleProviderCandidates
} = require('../../../packages/ai/src/provider-health');
const { createAITaskQueueWorker } = require('../../../packages/ai/src/queue-worker');
const { createAITaskQueueStore } = require('../../../packages/db/src/ai-task-queue');
const { getAITaskPayloadCipherOptions } = require('../../../packages/security/src/ai-task-keyring');
const { createPostgresPool } = require('../../../packages/db/src/postgres-store');
const { recordAIProviderExecution, assertAIProviderUsageSchemaAvailable } = require('../../../packages/db/src/ai-usage-store');
const { assertAIProviderBudgetSchemaAvailable, reconcileAIProviderBudgetReservation, reserveAIProviderBudget } = require('../../../packages/db/src/ai-provider-budget-store');
const { createAITaskExecutionAuthorizer } = require('./ai-task-execution-authorization');
const { createAITaskHandler } = require('./ai-task-handler');
const { initializeTracing } = require('../../../packages/observability/src/tracing');
const { initializeLogExport } = require('../../../packages/observability/src/otel-logs');
const { createStructuredLogger } = require('../../../packages/observability/src/structured-logger');
const { createAITaskQueueMonitor, getAIQueueAlertConfig } = require('../../../packages/observability/src/ai-queue-metrics');
const { createAITaskWorkerHeartbeatStore } = require('../../../packages/db/src/ai-task-worker-heartbeat');
const { createAIWorkerHeartbeatReporter } = require('./ai-task-worker-heartbeat');
const { createAITaskWorkerControlStore } = require('../../../packages/db/src/ai-task-worker-control');

const SERVICE_NAME = 'virgoscorpio-hub-ai-worker';

function isAIQueueWorkerEnabled(env = process.env) {
  return env.VIRGOSCORPIO_HUB_AI_QUEUE_WORKER_ENABLED === 'true';
}

async function assertAIQueueSchemaAvailable(queueStore) {
  if (!queueStore || typeof queueStore.isAvailable !== 'function' ||
      !(await queueStore.isAvailable())) {
    throw Object.assign(new Error('AI task queue schema is unavailable; apply the required queue, idempotency, execution-control, and encryption key-ID migrations before starting the worker.'), {
      code: 'ERR_VIRGOSCORPIO_HUB_AI_QUEUE_SCHEMA_NOT_READY'
    });
  }
  return queueStore;
}

async function assertAIWorkerHeartbeatSchemaAvailable(heartbeatStore) {
  if (!heartbeatStore || typeof heartbeatStore.isAvailable !== 'function' ||
      !(await heartbeatStore.isAvailable())) {
    throw Object.assign(new Error('AI worker heartbeat schema is unavailable; apply migration 0028 before starting the worker.'), {
      code: 'ERR_VIRGOSCORPIO_HUB_AI_WORKER_HEARTBEAT_SCHEMA_NOT_READY'
    });
  }
  return heartbeatStore;
}

async function assertAIWorkerControlSchemaAvailable(controlStore) {
  if (!controlStore || typeof controlStore.isAvailable !== 'function' ||
      !(await controlStore.isAvailable())) {
    throw Object.assign(new Error('AI worker control schema is unavailable; apply migration 0029 before starting the worker.'), {
      code: 'ERR_VIRGOSCORPIO_HUB_AI_WORKER_CONTROL_SCHEMA_NOT_READY'
    });
  }
  return controlStore;
}

function createAIWorkerRuntime({
  pool, env = process.env, logger = console, fetchImpl = globalThis.fetch,
  queueStore: injectedQueueStore = null,
  controlStore: injectedControlStore = null
} = {}) {
  if (!pool || typeof pool.query !== 'function' || typeof pool.connect !== 'function') {
    throw new TypeError('A PostgreSQL pool is required for the AI queue worker.');
  }
  if (!isAIQueueWorkerEnabled(env)) {
    throw Object.assign(new Error('AI queue consumption is disabled; set VIRGOSCORPIO_HUB_AI_QUEUE_WORKER_ENABLED=true after deployment approval.'), {
      code: 'ERR_VIRGOSCORPIO_HUB_AI_QUEUE_WORKER_DISABLED'
    });
  }
  if (env.NODE_ENV === 'production' && env.VIRGOSCORPIO_HUB_WORKER_APPROVED !== 'true') {
    throw Object.assign(new Error('Production AI queue consumption requires VIRGOSCORPIO_HUB_WORKER_APPROVED=true.'), {
      code: 'ERR_VIRGOSCORPIO_HUB_AI_WORKER_NOT_APPROVED'
    });
  }

  const globalAllowedProviders = new Set(String(env.AI_ALLOWED_PROVIDERS || 'mock')
    .split(',').map(value => value.trim().toLowerCase()).filter(Boolean));
  const hasProfileConfig = env.AI_PROVIDER_PROFILES_JSON !== undefined ||
    env.AI_TASK_PROVIDER_ROUTES_JSON !== undefined;
  let aiService = null;
  let aiServices = null;
  let providerConfig = null;
  if (hasProfileConfig) {
    providerConfig = parseAIProviderDeploymentConfig({
      profilesJson: env.AI_PROVIDER_PROFILES_JSON,
      routesJson: env.AI_TASK_PROVIDER_ROUTES_JSON
    });
    aiServices = new Map();
    for (const profile of providerConfig.profiles) {
      const provider = createAIProviderFromProfile(profile, env);
      aiServices.set(profile.id, createAIService({ provider, env }));
    }
  } else {
    aiService = createAIService({ env });
  }
  const modelCatalogRequired = parseAIModelCatalogRequired(env.AI_MODEL_CATALOG_REQUIRED);
  const modelCatalogConfigured = env.AI_MODEL_CATALOG_JSON !== undefined && env.AI_MODEL_CATALOG_JSON !== '';
  const aiModelCatalog = modelCatalogRequired || modelCatalogConfigured
    ? createAIModelCatalog({
      rawJson: env.AI_MODEL_CATALOG_JSON,
      required: modelCatalogRequired,
      scope: 'worker',
      providers: providerConfig
        ? providerConfig.profiles.map(profile => ({
          profileId: profile.id,
          providerInfo: aiServices.get(profile.id).providerInfo()
        }))
        : [{ profileId: 'worker-default', providerInfo: aiService.providerInfo() }]
    })
    : null;
  const dataProcessingPolicyRequired = parseAIDataProcessingPolicyRequired(env.AI_DATA_PROCESSING_POLICY_REQUIRED);
  const dataProcessingPolicyConfigured = env.AI_DATA_PROCESSING_POLICY_JSON !== undefined &&
    env.AI_DATA_PROCESSING_POLICY_JSON !== '';
  const providerPricingRequired = parseAIProviderPricingRequired(env.AI_PROVIDER_PRICING_REQUIRED);
  const providerPricingConfigured = env.AI_PROVIDER_PRICING_JSON !== undefined &&
    env.AI_PROVIDER_PRICING_JSON !== '';
  const aiDataProcessingPolicy = dataProcessingPolicyRequired || dataProcessingPolicyConfigured
    ? createAIDataProcessingPolicy({
      rawJson: env.AI_DATA_PROCESSING_POLICY_JSON,
      required: dataProcessingPolicyRequired,
      scope: 'worker',
      providers: providerConfig
        ? providerConfig.profiles.map(profile => ({
          profileId: profile.id,
          providerInfo: aiServices.get(profile.id).deploymentInfo()
        }))
        : [{ profileId: 'worker-default', providerInfo: aiService.deploymentInfo() }]
    })
    : null;
  const workerProviderBindings = providerConfig
    ? providerConfig.profiles.map(profile => ({
      profileId: profile.id,
      providerInfo: { ...aiServices.get(profile.id).providerInfo(),
        ...((profile.accountRef ?? env.AI_PROVIDER_ACCOUNT_REF) !== undefined
          ? { providerAccountRef: profile.accountRef ?? env.AI_PROVIDER_ACCOUNT_REF } : {}) }
    }))
    : [{ profileId: 'worker-default', providerInfo: { ...aiService.providerInfo(),
      ...(env.AI_PROVIDER_ACCOUNT_REF !== undefined ? { providerAccountRef: env.AI_PROVIDER_ACCOUNT_REF } : {}) } }];
  const aiProviderPricingCatalog = providerPricingRequired || providerPricingConfigured
    ? createAIProviderPricingCatalog({
      rawJson: env.AI_PROVIDER_PRICING_JSON,
      required: providerPricingRequired,
      scope: 'worker',
      providers: workerProviderBindings
    })
    : null;
  const providerBudgetRequired = parseAIProviderBudgetRequired(env.AI_PROVIDER_BUDGET_REQUIRED);
  const providerBudgetConfigured = env.AI_PROVIDER_BUDGET_JSON !== undefined && env.AI_PROVIDER_BUDGET_JSON !== '';
  const aiProviderBudgetCatalog = providerBudgetRequired || providerBudgetConfigured
    ? createAIProviderBudgetCatalog({
      rawJson: env.AI_PROVIDER_BUDGET_JSON,
      required: providerBudgetRequired,
      scope: 'worker',
      providers: workerProviderBindings,
      pricingCatalog: aiProviderPricingCatalog,
      modelCatalog: aiModelCatalog,
      maxOutputTokens: boundedInt(env.AI_MAX_OUTPUT_TOKENS, 6_000, 1, 128_000, 'AI_MAX_OUTPUT_TOKENS')
    })
    : null;
  const providerOperationsPolicyRequired = parseAIProviderOperationsPolicyRequired(
    env.AI_PROVIDER_OPERATIONS_POLICY_REQUIRED
  );
  const providerOperationsPolicyConfigured = env.AI_PROVIDER_OPERATIONS_POLICY_JSON !== undefined &&
    env.AI_PROVIDER_OPERATIONS_POLICY_JSON !== '';
  const aiProviderOperationsPolicy = providerOperationsPolicyRequired || providerOperationsPolicyConfigured
    ? createAIProviderOperationsPolicy({
      rawJson: env.AI_PROVIDER_OPERATIONS_POLICY_JSON,
      required: providerOperationsPolicyRequired,
      scope: 'worker',
      providers: providerConfig
        ? providerConfig.profiles.map(profile => ({
          profileId: profile.id,
          providerInfo: aiServices.get(profile.id).deploymentInfo()
        }))
        : [{ profileId: 'worker-default', providerInfo: aiService.deploymentInfo() }]
    })
    : null;
  const queueStore = injectedQueueStore || createAITaskQueueStore({
    pool,
    ...getAITaskPayloadCipherOptions(env),
    budgetReservationsEnabled: providerBudgetRequired || providerBudgetConfigured
  });
  const controlStore = injectedControlStore || createAITaskWorkerControlStore({ pool });
  const authorizer = createAITaskExecutionAuthorizer({
    pool,
    globalAllowedProviders,
    allowExternalContent: env.AI_ALLOW_EXTERNAL_CONTENT === 'true',
    reserveBudget: aiProviderBudgetCatalog?.configured
      ? async ({ queryable, task, candidate, attempt }) => {
        const budget = aiProviderBudgetCatalog.get(candidate.profileId || 'worker-default', task.taskType);
        if (!budget) {
          if (candidate.provider === 'mock') return null;
          throw Object.assign(new Error('The selected provider has no budget reservation for this task operation.'), {
            code: 'ERR_VIRGOSCORPIO_HUB_AI_BUDGET_OPERATION_UNSUPPORTED', statusCode: 503
          });
        }
        const reservation = await reserveAIProviderBudget(queryable, {
          siteId: task.siteId, taskId: task.id, attempt,
          profileId: budget.profileId, provider: budget.provider, model: budget.model,
          protocol: budget.protocol, operation: task.taskType, currency: budget.currency,
          reservedCostMicros: budget.reservedCostMicros,
          maxCostPerTaskMicros: budget.maxCostPerTaskMicros,
          maxCostPerSiteDayMicros: budget.maxCostPerSiteDayMicros,
          providerAccountRef: budget.providerAccountRef, pricingVersion: budget.pricingVersion,
          pricingVerifiedAt: budget.pricingVerifiedAt, pricingSourceUrl: budget.pricingSourceUrl,
          inputRateMicros: budget.inputRateMicros, outputRateMicros: budget.outputRateMicros,
          cachedInputRateMicros: budget.cachedInputRateMicros
        });
        if (reservation.dispatchAllowed !== true) {
          throw Object.assign(new Error('A durable AI task reservation already exists; provider redispatch is forbidden.'), {
            code: 'ERR_VIRGOSCORPIO_HUB_AI_BUDGET_POST_DISPATCH_RETRY_FORBIDDEN', statusCode: 409
          });
        }
        return reservation;
      }
      : null
  });
  const workerId = env.VIRGOSCORPIO_HUB_AI_WORKER_ID || 'vsh-ai-' + randomUUID();
  const structuredLogger = createStructuredLogger({
    logger,
    service: SERVICE_NAME,
    environment: env.NODE_ENV || 'development'
  });
  const queueMonitor = createAITaskQueueMonitor({
    intervalMs: boundedInt(env.VIRGOSCORPIO_HUB_AI_QUEUE_SNAPSHOT_INTERVAL_MS, 30_000, 1_000, 300_000,
      'VIRGOSCORPIO_HUB_AI_QUEUE_SNAPSHOT_INTERVAL_MS'),
    alertConfig: getAIQueueAlertConfig(env)
  });
  const providerHealthMonitor = providerConfig
    ? createAIProviderHealthMonitor({ fetchImpl })
    : null;
  const worker = createAITaskQueueWorker({
    queueStore,
    workerId,
    batchSize: boundedInt(env.VIRGOSCORPIO_HUB_AI_WORKER_BATCH_SIZE, 5, 1, 50, 'VIRGOSCORPIO_HUB_AI_WORKER_BATCH_SIZE'),
    leaseMs: boundedInt(env.VIRGOSCORPIO_HUB_AI_WORKER_LEASE_MS, 30_000, 1_000, 300_000, 'VIRGOSCORPIO_HUB_AI_WORKER_LEASE_MS'),
    pollMs: boundedInt(env.VIRGOSCORPIO_HUB_AI_WORKER_POLL_MS, 1000, 100, 60_000, 'VIRGOSCORPIO_HUB_AI_WORKER_POLL_MS'),
    resolveProvider: async ({ task }) => {
      if (!providerConfig) return aiService.providerInfo();
      return selectHealthEligibleProviderCandidates(providerConfig.getCandidates(task.taskType), {
        healthMonitor: providerHealthMonitor,
        providerInfo: profile => ({
          ...aiServices.get(profile.id).providerInfo(),
          profileId: profile.id
        }),
        onDecision: event => {
          if (event.state === 'unconfigured') return;
          structuredLogger.emit(event.state === 'healthy' ? 'info' : 'warn',
            'virgoscorpio_hub.ai_worker.provider_health_eligibility', {
              component: 'ai', operation: 'provider_health_eligibility',
              profileId: event.profileId,
              healthState: event.state, healthReason: event.reason, eligible: event.eligible,
              ...(Number.isFinite(event.ageMs) ? { ageMs: event.ageMs } : {}),
              ...(Number.isFinite(event.latencyMs) ? { latencyMs: event.latencyMs } : {})
            });
        }
      });
    },
    authorizeTask: authorizer.authorize,
    shouldPause: async () => (await controlStore.get()).paused,
    handler: createAITaskHandler({ aiService, aiServices }),
    onProviderExecution: async event => {
      try {
        const estimatedCost = event.usage && aiProviderPricingCatalog
          ? aiProviderPricingCatalog.estimate(event.profileId || 'worker-default', event.usage, {
            provider: event.provider,
            model: event.model,
            protocol: event.protocol
          })
          : null;
        const result = await recordAIProviderExecution(pool, {
          siteId: event.siteId,
          actorId: event.actorId,
          requestId: event.requestId,
          taskId: event.taskId,
          attempt: event.attempt,
          provider: event.provider,
          model: event.model,
          profileId: event.profileId || (aiProviderPricingCatalog ? 'worker-default' : null),
          protocol: event.protocol,
          action: event.taskType,
          status: event.status,
          providerOutcome: event.providerOutcome,
          latencyMs: event.latencyMs,
          inputChars: event.inputChars,
          outputChars: event.outputChars,
          errorCode: event.errorCode,
          usage: event.usage,
          estimatedCost
        });
        if (aiProviderBudgetCatalog?.configured &&
            aiProviderBudgetCatalog.get(event.profileId || 'worker-default')) {
          const budgetResult = await reconcileAIProviderBudgetReservation(pool, {
            taskId: event.taskId, attempt: event.attempt, operation: event.taskType,
            providerOutcome: event.providerOutcome, estimatedCost
          });
          if (budgetResult.overrun || budgetResult.perTaskOverrun || budgetResult.dailyOverrun) {
            structuredLogger.emit(
              budgetResult.perTaskOverrun || budgetResult.dailyOverrun ? 'error' : 'warn',
              'virgoscorpio_hub.ai_worker.provider_budget_overrun', {
                component: 'ai', operation: 'provider_budget_reconcile',
                taskId: event.taskId, attempt: event.attempt, profileId: event.profileId || 'worker-default',
                reservationOverrun: Boolean(budgetResult.overrun),
                perTaskOverrun: Boolean(budgetResult.perTaskOverrun),
                dailyOverrun: Boolean(budgetResult.dailyOverrun)
              });
          }
        }
        if (result.inserted && event.usage) {
          structuredLogger.emit('info', 'virgoscorpio_hub.ai_worker.provider_usage', {
            component: 'ai',
            operation: 'provider_usage',
            taskId: event.taskId,
            attempt: event.attempt,
            provider: event.provider,
            model: event.model,
            ...(event.profileId ? { profileId: event.profileId } : {}),
            inputTokens: event.usage.inputTokens,
            outputTokens: event.usage.outputTokens,
            totalTokens: event.usage.totalTokens,
            cachedInputTokens: event.usage.cachedInputTokens,
            reasoningTokens: event.usage.reasoningTokens,
            toolUseTokens: event.usage.toolUseTokens,
            ...(estimatedCost ? {
              estimatedCostMicros: estimatedCost.estimatedCostMicros,
              costCurrency: estimatedCost.currency,
              pricingVerifiedAt: estimatedCost.pricingVerifiedAt
            } : {})
          });
        }
      } catch (auditError) {
        structuredLogger.emit('error', 'virgoscorpio_hub.ai_worker.provider_usage_persist_failed', {
          component: 'ai',
          operation: 'provider_usage_persist',
          taskId: event.taskId,
          code: auditError.code || 'ERR_VIRGOSCORPIO_HUB_AI_AUDIT_FAILED'
        });
      }
    },
    onProviderAttempt: event => structuredLogger.emit(
      event.state === 'unknown' ? 'warn' : 'info',
      'virgoscorpio_hub.ai_worker.provider_attempt', {
        component: 'ai', operation: 'provider_attempt',
        taskId: event.taskId, provider: event.provider, model: event.model,
        ...(event.profileId ? { profileId: event.profileId } : {}),
        attempt: event.attempt, providerOutcome: event.state,
        ...(event.errorCode ? { code: event.errorCode } : {})
      }
    ),
    onError: event => structuredLogger.emit(event.blocked ? 'warn' : 'error',
      'virgoscorpio_hub.ai_worker.task_outcome', {
        component: 'ai', operation: 'task_execution',
        code: event.errorCode, outcome: event.blocked ? 'blocked' :
          event.ambiguousReaped ? 'provider_outcome_unknown' :
            event.leaseLost ? 'lease_lost' : event.retried ? 'retry' : 'failed',
        ...(event.ambiguousReaped ? { ambiguousReaped: event.ambiguousReaped } : {}),
        ...(event.provider ? { provider: event.provider } : {}),
        ...(event.model ? { model: event.model } : {}),
        ...(event.attempt ? { attempt: event.attempt } : {}),
        ...(event.providerOutcome ? { providerOutcome: event.providerOutcome } : {})
      })
  });
  return Object.freeze({ worker, structuredLogger, queueMonitor, controlStore, aiModelCatalog, aiDataProcessingPolicy, aiProviderPricingCatalog, aiProviderBudgetCatalog, aiProviderOperationsPolicy });
}

async function main() {
  loadEnvFile(path.resolve(process.cwd(), '.env'));
  if (!isAIQueueWorkerEnabled(process.env)) {
    throw Object.assign(new Error('AI queue worker is disabled by default. Set VIRGOSCORPIO_HUB_AI_QUEUE_WORKER_ENABLED=true only after admission, provider and operational gates are approved.'), {
      code: 'ERR_VIRGOSCORPIO_HUB_AI_QUEUE_WORKER_DISABLED'
    });
  }
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required for the AI queue worker.');
  if (process.env.NODE_ENV === 'production' && process.env.VIRGOSCORPIO_HUB_WORKER_APPROVED !== 'true') {
    throw Object.assign(new Error('Production AI queue consumption requires VIRGOSCORPIO_HUB_WORKER_APPROVED=true.'), {
      code: 'ERR_VIRGOSCORPIO_HUB_AI_WORKER_NOT_APPROVED'
    });
  }
  const serviceVersion = require('../../../package.json').version;
  const tracingRuntime = initializeTracing({ env: process.env, serviceName: SERVICE_NAME, serviceVersion });
  let logRuntime;
  try {
    logRuntime = initializeLogExport({ env: process.env, serviceName: SERVICE_NAME, serviceVersion });
  } catch (error) {
    await tracingRuntime.shutdown().catch(() => {});
    throw error;
  }
  let pool = null;
  let metricsTimer = null;
  let heartbeatReporter = null;
  let finalHeartbeatStatus = 'failed';
  let shutdownTransition = Promise.resolve();
  let controller = null;
  let shutdown = null;
  try {
    pool = createPostgresPool(process.env);
    const queueStore = createAITaskQueueStore({
      pool,
      ...getAITaskPayloadCipherOptions(process.env),
      budgetReservationsEnabled: Boolean(process.env.AI_PROVIDER_BUDGET_JSON)
    });
    await assertAIQueueSchemaAvailable(queueStore);
    await assertAIProviderUsageSchemaAvailable(pool);
    if (process.env.AI_PROVIDER_BUDGET_JSON) await assertAIProviderBudgetSchemaAvailable(pool);
    const heartbeatStore = createAITaskWorkerHeartbeatStore({ pool });
    await assertAIWorkerHeartbeatSchemaAvailable(heartbeatStore);
    const controlStore = createAITaskWorkerControlStore({ pool });
    await assertAIWorkerControlSchemaAvailable(controlStore);
    const runtime = createAIWorkerRuntime({
      pool, env: process.env, logger: console, queueStore, controlStore
    });
    const heartbeatIntervalMs = boundedInt(
      process.env.VIRGOSCORPIO_HUB_AI_WORKER_HEARTBEAT_INTERVAL_MS,
      30_000, 1_000, 300_000, 'VIRGOSCORPIO_HUB_AI_WORKER_HEARTBEAT_INTERVAL_MS'
    );
    const heartbeatStaleAfterMs = boundedInt(
      process.env.VIRGOSCORPIO_HUB_AI_WORKER_HEARTBEAT_STALE_AFTER_MS,
      heartbeatIntervalMs * 3, 1_000, 3_600_000, 'VIRGOSCORPIO_HUB_AI_WORKER_HEARTBEAT_STALE_AFTER_MS'
    );
    const workerId = process.env.VIRGOSCORPIO_HUB_AI_WORKER_ID || 'vsh-ai-' + randomUUID();
    const instanceId = randomUUID();
    try {
      const prunedHeartbeats = await heartbeatStore.pruneStale({ staleAfterMs: heartbeatStaleAfterMs, limit: 100 });
      if (prunedHeartbeats > 0) {
        runtime.structuredLogger.emit('info', 'virgoscorpio_hub.ai_worker.heartbeat_pruned', {
          component: 'ai', operation: 'worker_heartbeat_prune', outcome: 'success', count: prunedHeartbeats
        });
      }
    } catch (error) {
      const rawCode = typeof error?.code === 'string' ? error.code : '';
      const code = /^ERR_[A-Z0-9_.-]{1,96}$/.test(rawCode) ? rawCode : 'ERR_VIRGOSCORPIO_HUB_AI_WORKER_HEARTBEAT_PRUNE_FAILED';
      try {
        runtime.structuredLogger.emit('warn', 'virgoscorpio_hub.ai_worker.heartbeat_prune_failed', {
          component: 'ai', operation: 'worker_heartbeat_prune', code, outcome: 'degraded'
        });
      } catch {}
    }
    heartbeatReporter = createAIWorkerHeartbeatReporter({
      store: heartbeatStore, workerId, instanceId, serviceVersion,
      intervalMs: heartbeatIntervalMs, logger: runtime.structuredLogger
    });
    await heartbeatReporter.start();
    controller = new AbortController();
    shutdown = () => {
      if (controller.signal.aborted) return;
      shutdownTransition = heartbeatReporter.setStatus('draining');
      controller.abort();
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
    runtime.structuredLogger.emit('info', 'virgoscorpio_hub.ai_worker.started', {
      component: 'ai', operation: 'startup', outcome: 'success'
    });
    await runtime.queueMonitor.sample({ pool, logger: runtime.structuredLogger, env: process.env });
    const snapshotIntervalMs = boundedInt(
      process.env.VIRGOSCORPIO_HUB_AI_QUEUE_SNAPSHOT_INTERVAL_MS,
      30_000, 1_000, 300_000, 'VIRGOSCORPIO_HUB_AI_QUEUE_SNAPSHOT_INTERVAL_MS'
    );
    metricsTimer = setInterval(() => {
      runtime.queueMonitor.sample({ pool, logger: runtime.structuredLogger, env: process.env })
        .catch(() => {});
    }, snapshotIntervalMs);
    metricsTimer.unref?.();
    await runtime.worker.run({ signal: controller.signal });
    await shutdownTransition;
    finalHeartbeatStatus = 'stopped';
    runtime.structuredLogger.emit('info', 'virgoscorpio_hub.ai_worker.stopped', {
      component: 'ai', operation: 'shutdown', outcome: 'success'
    });
  } finally {
    if (controller && shutdown) {
      process.off('SIGINT', shutdown);
      process.off('SIGTERM', shutdown);
    }
    if (metricsTimer) clearInterval(metricsTimer);
    if (heartbeatReporter) await heartbeatReporter.stop(finalHeartbeatStatus).catch(() => {});
    if (pool) await pool.end();
    await Promise.all([
      tracingRuntime.shutdown().catch(() => {}),
      logRuntime.shutdown().catch(() => {})
    ]);
  }
}

if (require.main === module) {
  main().catch(error => {
    const bootstrapLogger = createStructuredLogger({
      service: SERVICE_NAME, environment: process.env.NODE_ENV || 'development'
    });
    bootstrapLogger.emit('error', 'virgoscorpio_hub.ai_worker.start_failed', {
      component: 'ai', operation: 'startup', outcome: 'failure',
      code: error?.code, errorType: error?.name || 'Error'
    });
    process.exitCode = 1;
  });
}

module.exports = {
  SERVICE_NAME, isAIQueueWorkerEnabled, assertAIQueueSchemaAvailable,
  assertAIWorkerHeartbeatSchemaAvailable, assertAIWorkerControlSchemaAvailable,
  createAIWorkerRuntime, main
};
