'use strict';

const { randomUUID } = require('node:crypto');
const { normalizeAIProviderUsageEvent } = require('./usage');

function safeErrorCode(error) {
  const code = error && typeof error.code === 'string' ? error.code : '';
  return /^[A-Z0-9_]{1,100}$/.test(code) ? code : 'ERR_VIRGOSCORPIO_HUB_AI_FAILURE';
}

function safeProviderIdentifier(value) {
  return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/.test(value)
    ? value : 'unknown';
}

const RETRYABLE_NETWORK_CODES = new Set([
  'ECONNRESET', 'EPIPE', 'ETIMEDOUT', 'EAI_AGAIN',
  'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET'
]);

function defaultRetryable(error) {
  const status = Number(error?.statusCode);
  if (Number.isFinite(status)) return status === 429 || status >= 500;
  return RETRYABLE_NETWORK_CODES.has(String(error?.code || ''));
}

function retryDelayMs(attempt, { baseMs = 1000, maxMs = 300_000 } = {}) {
  if (!Number.isSafeInteger(attempt) || attempt < 1) throw new RangeError('attempt must be a positive integer.');
  return Math.min(maxMs, baseMs * (2 ** Math.min(attempt - 1, 20)));
}

function delay(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason || new Error('Worker stopped.'));
    let timer;
    const cleanup = () => signal?.removeEventListener('abort', abort);
    const abort = () => {
      clearTimeout(timer);
      cleanup();
      reject(signal.reason || new Error('Worker stopped.'));
    };
    timer = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);
    signal?.addEventListener('abort', abort, { once: true });
  });
}

function createAITaskQueueWorker({
  queueStore,
  resolveProvider,
  authorizeTask,
  handler,
  workerId = 'vsh-ai-' + randomUUID(),
  batchSize = 5,
  leaseMs = 30_000,
  pollMs = 1000,
  retryBaseMs = 1000,
  retryMaxMs = 300_000,
  isRetryable = defaultRetryable,
  shouldPause = async () => false,
  onError = () => {},
  onProviderAttempt = () => {},
  onProviderExecution = () => {}
} = {}) {
  if (!queueStore || typeof queueStore.claimBatch !== 'function' ||
      typeof queueStore.startClaim !== 'function' ||
      typeof queueStore.renewLease !== 'function' ||
      typeof queueStore.completeClaim !== 'function' ||
      typeof queueStore.failClaim !== 'function' ||
      typeof queueStore.blockClaim !== 'function' ||
      typeof queueStore.markClaimExecuting !== 'function' ||
      typeof queueStore.reapAmbiguousLeases !== 'function') {
    throw new TypeError('queueStore must implement the durable AI task queue contract.');
  }
  if (typeof resolveProvider !== 'function' || typeof authorizeTask !== 'function' ||
      typeof handler !== 'function') {
    throw new TypeError('resolveProvider, authorizeTask and handler are required.');
  }
  if (typeof workerId !== 'string' || !/^[A-Za-z0-9._:-]{1,100}$/.test(workerId)) {
    throw new TypeError('workerId must be a safe 1-100 character identifier.');
  }
  for (const [name, value, max] of [
    ['batchSize', batchSize, 50], ['leaseMs', leaseMs, 300_000],
    ['pollMs', pollMs, 60_000], ['retryBaseMs', retryBaseMs, 60_000],
    ['retryMaxMs', retryMaxMs, 3_600_000]
  ]) {
    if (!Number.isSafeInteger(value) || value < 1 || value > max) throw new RangeError(name + ' is outside its allowed range.');
  }
  if (typeof isRetryable !== 'function' || typeof shouldPause !== 'function' ||
      typeof onError !== 'function' || typeof onProviderAttempt !== 'function' ||
      typeof onProviderExecution !== 'function') {
    throw new TypeError('isRetryable, shouldPause, onError, onProviderAttempt and onProviderExecution must be functions.');
  }

  async function processOne(job, { signal: workerSignal } = {}) {
    const { task } = job;
    if (workerSignal?.aborted) return { taskId: task.id, ok: false, aborted: true };
    const controller = new AbortController();
    const abortOnShutdown = () => {
      if (!controller.signal.aborted) {
        controller.abort(workerSignal?.reason || new Error('AI task worker is shutting down.'));
      }
    };
    if (workerSignal?.aborted) abortOnShutdown();
    else workerSignal?.addEventListener('abort', abortOnShutdown, { once: true });
    const startedAt = Date.now();
    let timer = null;
    let renewing = false;
    let leaseLost = false;
    let provider = null;
    let providerAttemptState = 'not_started';
    let providerUsage = null;
    let providerExecutionStatus = 'failed';
    let providerExecutionErrorCode = null;
    let providerExecutionOutputChars = 0;
    const captureProviderUsage = value => {
      const normalized = normalizeAIProviderUsageEvent(value);
      if (normalized) providerUsage = normalized;
    };
    const emitProviderAttempt = (state, errorCode) => {
      try {
        onProviderAttempt({
          taskId: task.id,
          provider: safeProviderIdentifier(provider?.provider),
          model: safeProviderIdentifier(provider?.model),
          ...(typeof provider?.profileId === 'string'
            ? { profileId: safeProviderIdentifier(provider.profileId) }
            : {}),
          attempt: job.attempt,
          state,
          ...(errorCode ? { errorCode } : {})
        });
      } catch {}
    };
    const heartbeatMs = Math.max(10, Math.floor(leaseMs / 3));

    const heartbeat = async () => {
      if (controller.signal.aborted || renewing) return;
      renewing = true;
      try {
        const renewed = await queueStore.renewLease({
          taskId: task.id, workerId, claimToken: job.claimToken, leaseMs
        });
        if (!renewed) {
          leaseLost = true;
          controller.abort(Object.assign(new Error('AI task lease was lost.'), {
            code: 'ERR_VIRGOSCORPIO_HUB_AI_QUEUE_LEASE_LOST'
          }));
          return;
        }
      } catch {
        leaseLost = true;
        controller.abort(Object.assign(new Error('AI task lease renewal failed.'), {
          code: 'ERR_VIRGOSCORPIO_HUB_AI_QUEUE_LEASE_LOST'
        }));
        return;
      } finally {
        renewing = false;
      }
      if (!controller.signal.aborted) timer = setTimeout(heartbeat, heartbeatMs);
    };

    timer = setTimeout(heartbeat, heartbeatMs);
    const blockDeniedClaim = async error => {
      const errorCode = safeErrorCode(error);
      try {
        const outcome = await queueStore.blockClaim({
          taskId: task.id, siteId: task.siteId, workerId,
          claimToken: job.claimToken, errorCode,
          latencyMs: Date.now() - startedAt
        });
        try { onError({ taskId: task.id, errorCode, blocked: true, attempts: outcome.attempts }); } catch {}
        return { taskId: task.id, ok: false, blocked: true, ...outcome };
      } catch (persistenceError) {
        try {
          onError({
            taskId: task.id,
            errorCode: 'ERR_VIRGOSCORPIO_HUB_AI_QUEUE_STATE_FAILED',
            leaseLost: persistenceError?.code === 'ERR_VIRGOSCORPIO_HUB_AI_QUEUE_LEASE_LOST'
          });
        } catch {}
        return { taskId: task.id, ok: false, leaseLost: persistenceError?.code === 'ERR_VIRGOSCORPIO_HUB_AI_QUEUE_LEASE_LOST' };
      }
    };
    try {
      const resolved = await resolveProvider({ task, payload: job.payload });
      const candidates = Array.isArray(resolved) ? resolved : [resolved];
      if (candidates.length < 1 || candidates.length > 10 || candidates.some(candidate =>
        !candidate || typeof candidate.provider !== 'string' || typeof candidate.model !== 'string' ||
        (candidate.profileId !== undefined && typeof candidate.profileId !== 'string'))) {
        throw Object.assign(new Error('AI worker provider candidates are invalid.'), {
          code: 'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_INVALID', statusCode: 503
        });
      }
      provider = candidates[0];
      let authorization;
      let executionStarted = false;
      let boundCandidate = null;
      const markClaimExecuting = async (queryable, candidate = candidates[0]) => {
        if (executionStarted) return boundCandidate === candidate;
        if (!candidate || !candidates.includes(candidate)) return false;
        await queueStore.startClaim({
          taskId: task.id, siteId: task.siteId, workerId,
          claimToken: job.claimToken, provider: candidate.provider, model: candidate.model,
          ...(queryable ? { queryable } : {})
        });
        executionStarted = await queueStore.markClaimExecuting({
          taskId: task.id, siteId: task.siteId, workerId, claimToken: job.claimToken,
          ...(queryable ? { queryable } : {})
        }) === true;
        if (executionStarted) boundCandidate = candidate;
        return executionStarted;
      };
      try {
        authorization = await authorizeTask({
          task, payload: job.payload, provider: candidates[0].provider,
          candidates, markClaimExecuting, attempt: job.attempt
        });
        const selectedCandidate = candidates.find(candidate =>
          candidate.provider === authorization?.provider &&
          (authorization?.model === undefined || candidate.model === authorization.model) &&
          (authorization?.profileId === undefined || candidate.profileId === authorization.profileId));
        if (!authorization || typeof authorization !== 'object' || !selectedCandidate ||
            authorization.siteId !== task.siteId.toLowerCase() ||
            authorization.actorId !== task.actorId?.toLowerCase() ||
            authorization.executionStarted !== true || !executionStarted ||
            selectedCandidate !== boundCandidate) {
          throw Object.assign(new Error('AI task execution authorization is invalid.'), {
            code: 'ERR_VIRGOSCORPIO_HUB_AI_TASK_AUTHORITY_INVALID', statusCode: 403
          });
        }
        provider = selectedCandidate;
      } catch (authorizationError) {
        if (authorizationError?.code === 'ERR_VIRGOSCORPIO_HUB_AI_QUEUE_LEASE_LOST') {
          return { taskId: task.id, ok: false, leaseLost: true };
        }
        if (Number.isInteger(authorizationError?.statusCode) &&
            authorizationError.statusCode >= 400 && authorizationError.statusCode < 500) {
          return await blockDeniedClaim(authorizationError);
        }
        throw authorizationError;
      }
      if (controller.signal.aborted || leaseLost) return { taskId: task.id, ok: false, leaseLost: true };
      providerAttemptState = 'in_flight';
      emitProviderAttempt('started');
      const output = await handler({
        task, payload: job.payload, provider, authorization, attempt: job.attempt,
        signal: controller.signal,
        onUsage: captureProviderUsage
      });
      providerAttemptState = 'succeeded';
      emitProviderAttempt('succeeded');
      const serializedOutput = JSON.stringify(output);
      providerExecutionOutputChars = typeof serializedOutput === 'string' ? serializedOutput.length : 0;
      if (workerSignal?.aborted) {
        providerExecutionErrorCode = 'ERR_VIRGOSCORPIO_HUB_AI_CANCELLED';
        return { taskId: task.id, ok: false, aborted: true };
      }
      if (controller.signal.aborted || leaseLost) {
        providerExecutionErrorCode = 'ERR_VIRGOSCORPIO_HUB_AI_QUEUE_LEASE_LOST';
        return { taskId: task.id, ok: false, leaseLost: true };
      }
      const completed = await queueStore.completeClaim({
        taskId: task.id, siteId: task.siteId, workerId,
        claimToken: job.claimToken, result: output, latencyMs: Date.now() - startedAt
      });
      providerExecutionStatus = 'succeeded';
      return { taskId: task.id, ok: true, result: completed };
    } catch (error) {
      if (providerAttemptState === 'in_flight') {
        providerAttemptState = 'unknown';
        emitProviderAttempt('unknown', safeErrorCode(error));
      }
      if (workerSignal?.aborted) {
        providerExecutionErrorCode = 'ERR_VIRGOSCORPIO_HUB_AI_CANCELLED';
        return { taskId: task.id, ok: false, aborted: true };
      }
      if (controller.signal.aborted || leaseLost ||
          error?.code === 'ERR_VIRGOSCORPIO_HUB_AI_QUEUE_LEASE_LOST') {
        providerExecutionErrorCode = 'ERR_VIRGOSCORPIO_HUB_AI_QUEUE_LEASE_LOST';
        return { taskId: task.id, ok: false, leaseLost: true };
      }
      const errorCode = safeErrorCode(error);
      providerExecutionErrorCode = errorCode;
      if (Number(error?.statusCode) === 403 || Number(error?.statusCode) === 429) {
        providerExecutionStatus = 'blocked';
      }
      // Once the handler is entered, provider acceptance or billing may be
      // ambiguous (or a successful provider response may not be durably stored).
      // Never automatically replay that task unless a future provider-specific
      // idempotency contract explicitly authorizes it. Retry only failures that
      // occur before provider handler dispatch.
      let retry = false;
      if (providerAttemptState === 'not_started') {
        try { retry = isRetryable(error) === true; } catch {}
      }
      try {
        const outcome = await queueStore.failClaim({
          taskId: task.id,
          siteId: task.siteId,
          workerId,
          claimToken: job.claimToken,
          errorCode,
          retryable: retry,
          retryDelayMs: retryDelayMs(job.attempt, { baseMs: retryBaseMs, maxMs: retryMaxMs }),
          latencyMs: Date.now() - startedAt
        });
        try {
          onError({
            taskId: task.id, errorCode, retried: outcome.retried, attempts: outcome.attempts,
            provider: safeProviderIdentifier(provider?.provider),
            model: safeProviderIdentifier(provider?.model), attempt: job.attempt,
            providerOutcome: providerAttemptState
          });
        } catch {}
        return { taskId: task.id, ok: false, ...outcome };
      } catch (persistenceError) {
        try {
          onError({
            taskId: task.id,
            errorCode: 'ERR_VIRGOSCORPIO_HUB_AI_QUEUE_STATE_FAILED',
            leaseLost: persistenceError?.code === 'ERR_VIRGOSCORPIO_HUB_AI_QUEUE_LEASE_LOST'
          });
        } catch {}
        return { taskId: task.id, ok: false, leaseLost: persistenceError?.code === 'ERR_VIRGOSCORPIO_HUB_AI_QUEUE_LEASE_LOST' };
      }
    } finally {
      if (providerAttemptState !== 'not_started') {
        try {
          await onProviderExecution({
            taskId: task.id,
            requestId: task.requestId || null,
            siteId: task.siteId,
            actorId: task.actorId || null,
            taskType: task.taskType,
            attempt: job.attempt,
            provider: providerUsage?.provider || safeProviderIdentifier(provider?.provider),
            model: providerUsage?.model || safeProviderIdentifier(provider?.model),
            ...(providerUsage?.profileId || provider?.profileId
              ? { profileId: providerUsage?.profileId || safeProviderIdentifier(provider.profileId) }
              : {}),
            ...(providerUsage?.protocol || provider?.protocol
              ? { protocol: providerUsage?.protocol || safeProviderIdentifier(provider.protocol) }
              : {}),
            status: providerExecutionStatus,
            providerOutcome: providerUsage || providerAttemptState === 'succeeded' ? 'succeeded' : 'unknown',
            latencyMs: Date.now() - startedAt,
            inputChars: Number.isSafeInteger(task.inputChars) ? task.inputChars :
              (Number.isSafeInteger(task.input_chars) ? task.input_chars : 0),
            outputChars: providerExecutionOutputChars,
            errorCode: providerExecutionErrorCode,
            usage: providerUsage?.usage || null
          });
        } catch {}
      }
      if (timer) clearTimeout(timer);
      workerSignal?.removeEventListener('abort', abortOnShutdown);
    }
  }

  return Object.freeze({
    async runOnce({ signal } = {}) {
      if (signal?.aborted) return { claimed: 0, exhausted: 0, outcomes: [], aborted: true };
      // This read avoids unnecessary queue work while paused. claimBatch also
      // locks/checks the control row atomically to close the read/claim race.
      if (await shouldPause()) return { claimed: 0, exhausted: 0, ambiguous: 0, outcomes: [], paused: true };
      const ambiguous = await queueStore.reapAmbiguousLeases({ limit: batchSize * 10 });
      if (ambiguous > 0) {
        try { onError({ errorCode: 'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_OUTCOME_UNKNOWN', ambiguousReaped: ambiguous }); } catch {}
      }
      const exhausted = typeof queueStore.reapExhaustedLeases === 'function'
        ? await queueStore.reapExhaustedLeases({ limit: batchSize * 10 })
        : 0;
      const jobs = await queueStore.claimBatch({ workerId, batchSize, leaseMs });
      const outcomes = await Promise.all(jobs.map(job => processOne(job, { signal })));
      return { claimed: jobs.length, exhausted, ambiguous, outcomes };
    },

    async run({ signal } = {}) {
      while (!signal?.aborted) {
        const batch = await this.runOnce({ signal });
        if (signal?.aborted) break;
        if (batch.claimed === 0 && batch.exhausted === 0 && batch.ambiguous === 0) {
          try { await delay(pollMs, signal); }
          catch { break; }
        }
      }
    },

    processOne
  });
}

module.exports = { createAITaskQueueWorker, retryDelayMs };
