'use strict';

const DEFAULT_AI_QUEUE_SNAPSHOT_INTERVAL_MS = 30_000;
const DEFAULT_AI_QUEUE_ALERT_COOLDOWN_MS = 300_000;
const ALERT_DEFINITIONS = Object.freeze([
  Object.freeze({ signal: 'pending', field: 'pending', env: 'VIRGOSCORPIO_HUB_AI_QUEUE_ALERT_PENDING_THRESHOLD' }),
  Object.freeze({ signal: 'oldest_pending_age_seconds', field: 'oldestPendingAgeSeconds', env: 'VIRGOSCORPIO_HUB_AI_QUEUE_ALERT_OLDEST_PENDING_AGE_SECONDS' }),
  Object.freeze({ signal: 'failed_last_24h', field: 'failedLast24h', env: 'VIRGOSCORPIO_HUB_AI_QUEUE_ALERT_FAILED_LAST_24H_THRESHOLD' })
]);

function parseOptionalPositiveInteger(value, name, maximum = 1_000_000) {
  if (value === undefined || value === null || value === '') return null;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > maximum) {
    throw new RangeError(`${name} must be an integer between 1 and ${maximum}.`);
  }
  return parsed;
}

function getAIQueueAlertConfig(env = process.env) {
  const thresholds = {};
  for (const definition of ALERT_DEFINITIONS) {
    thresholds[definition.signal] = parseOptionalPositiveInteger(env[definition.env], definition.env);
  }
  const cooldownMs = env.VIRGOSCORPIO_HUB_AI_QUEUE_ALERT_COOLDOWN_MS === undefined ||
    env.VIRGOSCORPIO_HUB_AI_QUEUE_ALERT_COOLDOWN_MS === ''
    ? DEFAULT_AI_QUEUE_ALERT_COOLDOWN_MS
    : parseOptionalPositiveInteger(env.VIRGOSCORPIO_HUB_AI_QUEUE_ALERT_COOLDOWN_MS,
      'VIRGOSCORPIO_HUB_AI_QUEUE_ALERT_COOLDOWN_MS', 86_400_000);
  return Object.freeze({ ...thresholds, cooldownMs });
}

function createAIQueueAlertEvaluator({ alertConfig = {}, clock = () => Date.now() } = {}) {
  if (typeof clock !== 'function') throw new TypeError('AI queue alert clock must be a function.');
  const thresholds = Object.create(null);
  for (const definition of ALERT_DEFINITIONS) {
    const value = alertConfig[definition.signal] ?? null;
    if (value !== null && (!Number.isSafeInteger(value) || value < 1 || value > 1_000_000)) {
      throw new RangeError(`AI queue alert threshold ${definition.signal} must be a positive bounded integer.`);
    }
    thresholds[definition.signal] = value;
  }
  const cooldownMs = alertConfig.cooldownMs ?? DEFAULT_AI_QUEUE_ALERT_COOLDOWN_MS;
  if (!Number.isSafeInteger(cooldownMs) || cooldownMs < 1 || cooldownMs > 86_400_000) {
    throw new RangeError('AI queue alert cooldown must be between 1 and 86400000 milliseconds.');
  }
  const states = new Map(ALERT_DEFINITIONS.map(definition => [definition.signal,
    { active: false, lastEmittedAt: Number.NEGATIVE_INFINITY }]));

  function evaluate(snapshot, logger) {
    if (!snapshot || typeof snapshot !== 'object') throw new TypeError('AI queue alert snapshot is required.');
    if (!logger || typeof logger.emit !== 'function') throw new TypeError('AI queue alerts require a structured logger.');
    const now = clock();
    if (!Number.isFinite(now)) throw new TypeError('AI queue alert clock must return a finite number.');
    const emitted = [];
    for (const definition of ALERT_DEFINITIONS) {
      const threshold = thresholds[definition.signal];
      if (threshold === null) continue;
      const observed = snapshot[definition.field];
      if (!Number.isSafeInteger(observed) || observed < 0) continue;
      const state = states.get(definition.signal);
      if (observed >= threshold) {
        if (!state.active || now - state.lastEmittedAt >= cooldownMs) {
          logger.emit('warn', 'virgoscorpio_hub.ai_queue.alert_triggered', {
            component: 'ai', operation: 'queue_alert', signal: definition.signal,
            observed, threshold, cooldownMs, outcome: 'alert'
          });
          state.lastEmittedAt = now;
          emitted.push(definition.signal);
        }
        state.active = true;
      } else if (state.active) {
        logger.emit('info', 'virgoscorpio_hub.ai_queue.alert_recovered', {
          component: 'ai', operation: 'queue_alert', signal: definition.signal,
          observed, threshold, outcome: 'recovered'
        });
        state.active = false;
        state.lastEmittedAt = Number.NEGATIVE_INFINITY;
        emitted.push(`${definition.signal}:recovered`);
      }
    }
    return Object.freeze(emitted);
  }

  return Object.freeze({ evaluate });
}

function createAITaskQueueMonitor({
  intervalMs = DEFAULT_AI_QUEUE_SNAPSHOT_INTERVAL_MS,
  alertConfig = {},
  clock = () => Date.now()
} = {}) {
  if (!Number.isSafeInteger(intervalMs) || intervalMs < 1_000 || intervalMs > 300_000) {
    throw new RangeError('AI queue snapshot interval must be between 1000 and 300000 milliseconds.');
  }
  let lastEmittedAt = Number.NEGATIVE_INFINITY;
  const alerts = createAIQueueAlertEvaluator({ alertConfig, clock });

  async function sample({ pool, logger, env = process.env } = {}) {
    if (!pool || typeof pool.query !== 'function') {
      throw new TypeError('AI queue monitoring requires a PostgreSQL pool.');
    }
    if (!logger || typeof logger.emit !== 'function') {
      throw new TypeError('AI queue monitoring requires a structured logger.');
    }
    const sampledAt = clock();
    if (!Number.isFinite(sampledAt)) {
      throw new TypeError('AI queue monitoring clock must return a finite number.');
    }
    if (sampledAt - lastEmittedAt < intervalMs) return null;
    lastEmittedAt = sampledAt;
    try {
      const result = await pool.query(
        `SELECT
           count(*) FILTER (WHERE t.status = 'queued' AND q.payload_ciphertext IS NOT NULL)::integer AS pending,
           count(*) FILTER (WHERE t.status = 'running')::integer AS processing,
           count(*) FILTER (WHERE t.status = 'failed' AND t.updated_at > now() - interval '24 hours')::integer AS failed_last_24h,
           COALESCE(FLOOR(EXTRACT(EPOCH FROM (now() - MIN(t.created_at) FILTER (
             WHERE t.status = 'queued' AND q.payload_ciphertext IS NOT NULL
           )))), 0)::integer AS oldest_pending_age_seconds
         FROM ai_tasks t
         INNER JOIN ai_task_queue q ON q.task_id = t.id`
      );
      const row = result.rows?.[0] || {};
      const integer = value => Math.min(1_000_000, Math.max(0, Math.floor(Number(value) || 0)));
      const fields = {
        component: 'ai', operation: 'queue_snapshot', outcome: 'success',
        pending: integer(row.pending), processing: integer(row.processing),
        failedLast24h: integer(row.failed_last_24h),
        oldestPendingAgeSeconds: integer(row.oldest_pending_age_seconds)
      };
      const configured = env.VIRGOSCORPIO_HUB_AI_QUEUE_MAX_PENDING;
      if (configured !== undefined && configured !== '') {
        const capacity = Number(configured);
        if (Number.isSafeInteger(capacity) && capacity >= 1 && capacity <= 100_000) fields.queueCapacity = capacity;
      }
      logger.emit('info', 'virgoscorpio_hub.ai_queue.snapshot', fields);
      alerts.evaluate(fields, logger);
      return Object.freeze({ ...fields });
    } catch (error) {
      const rawCode = typeof error?.code === 'string' ? error.code : 'ERR_VIRGOSCORPIO_HUB_AI_QUEUE_SNAPSHOT_FAILED';
      const code = /^ERR_[A-Z0-9_.-]{1,96}$/.test(rawCode)
        ? rawCode : 'ERR_VIRGOSCORPIO_HUB_AI_QUEUE_SNAPSHOT_FAILED';
      try {
        logger.emit('warn', 'virgoscorpio_hub.ai_queue.snapshot_failed', {
          component: 'ai', operation: 'queue_snapshot', code, outcome: 'degraded'
        });
      } catch {}
      return null;
    }
  }

  return Object.freeze({ sample });
}

module.exports = {
  createAITaskQueueMonitor, createAIQueueAlertEvaluator, getAIQueueAlertConfig,
  DEFAULT_AI_QUEUE_SNAPSHOT_INTERVAL_MS, DEFAULT_AI_QUEUE_ALERT_COOLDOWN_MS
};
