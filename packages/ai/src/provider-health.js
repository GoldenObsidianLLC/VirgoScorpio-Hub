'use strict';

const DEFAULT_INTERVAL_MS = 30_000;
const DEFAULT_TIMEOUT_MS = 2_000;
const MIN_INTERVAL_MS = 1_000;
const MAX_INTERVAL_MS = 300_000;
const MIN_TIMEOUT_MS = 250;
const MAX_TIMEOUT_MS = 10_000;

function resultFor(state, eligible, reason, checkedAt = null, latencyMs = null) {
  return Object.freeze({ state, eligible, reason, checkedAt, latencyMs, ageMs: null });
}

function withAge(result, now) {
  if (!Number.isFinite(result.checkedAt) || !Number.isFinite(now)) return result;
  return Object.freeze({
    ...result,
    ageMs: Math.max(0, Math.floor(now - result.checkedAt))
  });
}

function createAIProviderHealthMonitor({ fetchImpl = globalThis.fetch, now = Date.now } = {}) {
  if (typeof fetchImpl !== 'function' || typeof now !== 'function') {
    throw new TypeError('Provider health monitoring requires fetch and clock functions.');
  }

  const cache = new Map();
  const inFlight = new Map();

  async function probe(profile, config, hadStaleResult) {
    const startedAt = now();
    const controller = new AbortController();
    let timeout = null;
    let state = 'unknown';
    let reason = hadStaleResult ? 'stale_probe_failed' : 'probe_error';

    try {
      const base = new URL(profile.baseUrl);
      const endpoint = new URL(config.path, base);
      if (endpoint.origin !== base.origin || endpoint.username || endpoint.password ||
          endpoint.search || endpoint.hash) {
        return resultFor('unknown', false, 'configuration_invalid');
      }

      timeout = setTimeout(() => controller.abort(), config.timeoutMs);
      const response = await fetchImpl(endpoint.href, {
        method: 'GET',
        headers: { accept: 'application/json' },
        cache: 'no-store',
        credentials: 'omit',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
        signal: controller.signal
      });
      const status = response?.status;
      if (!Number.isInteger(status) || status < 100 || status > 599) {
        state = 'unknown';
        reason = hadStaleResult ? 'stale_probe_failed' : 'invalid_response';
      } else {
        state = status >= 200 && status < 300 ? 'healthy' : 'unhealthy';
        reason = state === 'healthy' ? 'probe_succeeded' : 'http_status';
      }

      // The health endpoint's body is intentionally never read or logged.
      // Cancel it without making body consumption part of the probe result.
      try {
        const cancellation = response?.body?.cancel?.();
        if (cancellation && typeof cancellation.catch === 'function') cancellation.catch(() => {});
      } catch {}
    } catch {
      state = 'unknown';
      reason = controller.signal.aborted
        ? (hadStaleResult ? 'stale_probe_failed' : 'timeout')
        : (hadStaleResult ? 'stale_probe_failed' : 'probe_error');
    } finally {
      if (timeout) clearTimeout(timeout);
    }

    const checkedAt = now();
    const elapsed = Number.isFinite(startedAt) && Number.isFinite(checkedAt)
      ? Math.max(0, Math.min(MAX_TIMEOUT_MS, Math.floor(checkedAt - startedAt)))
      : null;
    const eligible = state === 'healthy' || (state === 'unknown' && config.onUnknown === 'allow');
    return resultFor(state, eligible, reason, checkedAt, elapsed);
  }

  async function evaluate(profile) {
    if (!profile || typeof profile.id !== 'string' || !profile.id) {
      throw new TypeError('A provider profile with an identifier is required.');
    }
    const config = profile.healthProbe;
    if (!config) return resultFor('unconfigured', true, 'not_configured');

    const timestamp = now();
    const cached = cache.get(profile.id);
    if (cached && Number.isFinite(timestamp) &&
        Number.isFinite(cached.checkedAt) &&
        timestamp >= cached.checkedAt &&
        timestamp - cached.checkedAt < config.intervalMs) {
      return withAge(cached, timestamp);
    }

    const pending = inFlight.get(profile.id);
    if (pending) return withAge(await pending, now());

    const probePromise = probe(profile, config, Boolean(cached));
    inFlight.set(profile.id, probePromise);
    try {
      const result = await probePromise;
      cache.set(profile.id, result);
      return withAge(result, now());
    } finally {
      if (inFlight.get(profile.id) === probePromise) inFlight.delete(profile.id);
    }
  }

  return Object.freeze({ evaluate });
}

/**
 * Resolve the ordered candidate list using only pre-dispatch health eligibility.
 * The caller still performs tenant/governance authorization and binds exactly
 * one selected candidate to the durable execution-start fence.
 */
async function selectHealthEligibleProviderCandidates(profiles, {
  healthMonitor,
  providerInfo,
  onDecision = () => {}
} = {}) {
  if (!Array.isArray(profiles) || profiles.length < 1 || profiles.length > 10 ||
      !healthMonitor || typeof healthMonitor.evaluate !== 'function' ||
      typeof providerInfo !== 'function' || typeof onDecision !== 'function') {
    throw new TypeError('Provider candidate health selection dependencies are invalid.');
  }

  const evaluated = await Promise.all(profiles.map(async profile => {
    const info = providerInfo(profile);
    if (!info || typeof info.provider !== 'string' || typeof info.model !== 'string') {
      throw Object.assign(new Error('AI worker provider candidates are invalid.'), {
        code: 'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_INVALID',
        statusCode: 503
      });
    }
    const health = await healthMonitor.evaluate(profile);
    try {
      onDecision({
        profileId: profile.id,
        provider: info.provider,
        model: info.model,
        ...health
      });
    } catch {}
    return { health, candidate: { ...info, profileId: profile.id } };
  }));
  const eligible = evaluated.filter(item => item.health.eligible).map(item => item.candidate);

  if (eligible.length === 0) {
    throw Object.assign(new Error('No configured AI provider candidate is currently health-eligible.'), {
      code: 'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_UNAVAILABLE',
      statusCode: 503
    });
  }
  return eligible;
}

module.exports = {
  createAIProviderHealthMonitor,
  selectHealthEligibleProviderCandidates,
  AI_PROVIDER_HEALTH_DEFAULT_INTERVAL_MS: DEFAULT_INTERVAL_MS,
  AI_PROVIDER_HEALTH_DEFAULT_TIMEOUT_MS: DEFAULT_TIMEOUT_MS,
  AI_PROVIDER_HEALTH_LIMITS: Object.freeze({
    minIntervalMs: MIN_INTERVAL_MS,
    maxIntervalMs: MAX_INTERVAL_MS,
    minTimeoutMs: MIN_TIMEOUT_MS,
    maxTimeoutMs: MAX_TIMEOUT_MS
  })
};
