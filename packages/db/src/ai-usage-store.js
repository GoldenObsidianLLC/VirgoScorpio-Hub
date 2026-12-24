'use strict';

const { withTransaction } = require('./transaction');

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DATE_PATTERN = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;

function boundedString(value, field, { required = false, max = 128 } = {}) {
  if (value === undefined || value === null || value === '') {
    if (required) throw new TypeError(field + ' is required.');
    return null;
  }
  if (typeof value !== 'string') throw new TypeError(field + ' must be a string.');
  const normalized = value.trim();
  if (!normalized || normalized.length > max ||
      Array.from(normalized).some(character => {
        const code = character.codePointAt(0);
        return code < 32 || code === 127;
      })) {
    throw new TypeError(field + ' is invalid.');
  }
  return normalized;
}

function optionalUuid(value, field, { required = false, invalidAsNull = false } = {}) {
  if (value === undefined || value === null || value === '') {
    if (required) throw new TypeError(field + ' is required.');
    return null;
  }
  if (typeof value !== 'string' || !UUID_PATTERN.test(value)) {
    if (!required && invalidAsNull) return null;
    throw new TypeError(field + ' must be a UUID.');
  }
  return value;
}

function safeCount(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function normalizeReportedUsage(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const usage = {
    inputTokens: safeCount(value.inputTokens),
    outputTokens: safeCount(value.outputTokens),
    totalTokens: safeCount(value.totalTokens),
    cachedInputTokens: safeCount(value.cachedInputTokens),
    reasoningTokens: safeCount(value.reasoningTokens),
    toolUseTokens: safeCount(value.toolUseTokens)
  };
  return Object.values(usage).every(count => count === null) ? null : Object.freeze(usage);
}

function boundedInteger(value, field, { defaultValue = 0, min = 0, max = 2_000_000_000 } = {}) {
  const normalized = value === undefined || value === null ? defaultValue : value;
  if (!Number.isSafeInteger(normalized) || normalized < min || normalized > max) {
    throw new RangeError(field + ' is outside its allowed range.');
  }
  return normalized;
}

function normalizeUsageDate(value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || !DATE_PATTERN.test(value)) {
    throw new TypeError('usageDate must use YYYY-MM-DD.');
  }
  const parsed = new Date(value + 'T00:00:00.000Z');
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new TypeError('usageDate must be a valid calendar date.');
  }
  return value;
}

/**
 * Persist one provider execution without prompts, outputs, credentials, or
 * estimated token counts. Provider-reported counts are stored separately from
 * the existing character-based estimates. A task/attempt key makes queue
 * telemetry idempotent and prevents duplicate daily aggregation.
 */
async function recordAIProviderExecution(pool, input = {}) {
  if (!pool || typeof pool.query !== 'function') {
    throw new TypeError('A PostgreSQL queryable is required.');
  }
  const siteId = optionalUuid(input.siteId, 'siteId', { required: true });
  const actorId = optionalUuid(input.actorId, 'actorId', { invalidAsNull: true });
  const requestId = optionalUuid(input.requestId, 'requestId', { invalidAsNull: true });
  const taskId = optionalUuid(input.taskId, 'taskId');
  const provider = boundedString(input.provider, 'provider', { required: true });
  const model = boundedString(input.model, 'model', { required: true });
  const action = boundedString(input.action || input.taskType, 'action', { required: true, max: 80 });
  const profileId = boundedString(input.profileId, 'profileId', { max: 80 });
  const protocol = boundedString(input.protocol, 'protocol', { max: 80 });
  const status = input.status;
  if (!['succeeded', 'failed', 'blocked'].includes(status)) {
    throw new TypeError('status must be succeeded, failed, or blocked.');
  }
  const providerOutcome = input.providerOutcome === undefined || input.providerOutcome === null
    ? 'unknown'
    : input.providerOutcome;
  if (!['unknown', 'succeeded'].includes(providerOutcome)) {
    throw new TypeError('providerOutcome must be unknown or succeeded.');
  }
  const attempt = boundedInteger(input.attempt, 'attempt', { defaultValue: 1, min: 1, max: 1000 });
  const latencyMs = boundedInteger(input.latencyMs, 'latencyMs', { max: 3_600_000 });
  const inputChars = boundedInteger(input.inputChars, 'inputChars', { max: 10_000_000 });
  const outputChars = boundedInteger(input.outputChars, 'outputChars', { max: 10_000_000 });
  const errorCode = input.errorCode === undefined || input.errorCode === null
    ? null
    : (typeof input.errorCode === 'string' && /^[A-Z0-9_]{1,100}$/.test(input.errorCode)
      ? input.errorCode
      : 'ERR_VIRGOSCORPIO_HUB_AI_FAILURE');
  const usageDateInput = normalizeUsageDate(input.usageDate);
  const usage = normalizeReportedUsage(input.usage);
  const usageReported = usage !== null;

  const write = async queryable => {
    let usageDate = usageDateInput;
    if (usageReported && !usageDate && taskId) {
      const taskDate = await queryable.query(
        'SELECT created_at::date::text AS usage_date FROM ai_tasks WHERE id = $1 AND site_id = $2',
        [taskId, siteId]
      );
      usageDate = taskDate.rows?.[0]?.usage_date || null;
    }

    const inserted = await queryable.query(
      `INSERT INTO ai_run_audit (
        site_id, actor_id, provider, model, action, status, latency_ms,
        input_chars, output_chars, error_code, request_id, task_id, attempt,
        provider_outcome, profile_id, protocol, usage_reported, reported_input_tokens,
        reported_output_tokens, reported_total_tokens, reported_cached_input_tokens,
        reported_reasoning_tokens, reported_tool_use_tokens
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16,
        $17, $18, $19, $20, $21, $22, $23
      )
      ON CONFLICT (task_id, attempt) WHERE task_id IS NOT NULL DO NOTHING
      RETURNING id`,
      [
        siteId, actorId, provider, model, action, status, latencyMs,
        inputChars, outputChars, errorCode, requestId, taskId, attempt,
        providerOutcome, profileId, protocol, usageReported,
        usage?.inputTokens ?? null,
        usage?.outputTokens ?? null,
        usage?.totalTokens ?? null,
        usage?.cachedInputTokens ?? null,
        usage?.reasoningTokens ?? null,
        usage?.toolUseTokens ?? null
      ]
    );
    const auditId = inserted.rows?.[0]?.id || null;
    if (!auditId) return { inserted: false, usageReported, usageDate };

    if (usageReported && usageDate) {
      await queryable.query(
        `INSERT INTO ai_usage_daily (
          site_id, usage_date, reported_input_tokens, reported_output_tokens,
          reported_total_tokens, reported_cached_input_tokens,
          reported_reasoning_tokens, reported_tool_use_tokens, usage_reported_calls
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 1)
        ON CONFLICT (site_id, usage_date) DO UPDATE SET
          reported_input_tokens = ai_usage_daily.reported_input_tokens + EXCLUDED.reported_input_tokens,
          reported_output_tokens = ai_usage_daily.reported_output_tokens + EXCLUDED.reported_output_tokens,
          reported_total_tokens = ai_usage_daily.reported_total_tokens + EXCLUDED.reported_total_tokens,
          reported_cached_input_tokens = ai_usage_daily.reported_cached_input_tokens + EXCLUDED.reported_cached_input_tokens,
          reported_reasoning_tokens = ai_usage_daily.reported_reasoning_tokens + EXCLUDED.reported_reasoning_tokens,
          reported_tool_use_tokens = ai_usage_daily.reported_tool_use_tokens + EXCLUDED.reported_tool_use_tokens,
          usage_reported_calls = ai_usage_daily.usage_reported_calls + 1,
          updated_at = now()`,
        [
          siteId, usageDate,
          usage.inputTokens ?? 0,
          usage.outputTokens ?? 0,
          usage.totalTokens ?? 0,
          usage.cachedInputTokens ?? 0,
          usage.reasoningTokens ?? 0,
          usage.toolUseTokens ?? 0
        ]
      );
    }
    return { inserted: true, auditId, usageReported, usageDate };
  };

  if (typeof pool.connect === 'function') return withTransaction(pool, write);
  return write(pool);
}

async function assertAIProviderUsageSchemaAvailable(pool) {
  if (!pool || typeof pool.query !== 'function') {
    throw new TypeError('A PostgreSQL queryable is required.');
  }
  const auditColumns = [
    'request_id', 'task_id', 'attempt', 'provider_outcome', 'profile_id', 'protocol', 'usage_reported',
    'reported_input_tokens', 'reported_output_tokens', 'reported_total_tokens',
    'reported_cached_input_tokens', 'reported_reasoning_tokens', 'reported_tool_use_tokens'
  ];
  const dailyColumns = [
    'reported_input_tokens', 'reported_output_tokens', 'reported_total_tokens',
    'reported_cached_input_tokens', 'reported_reasoning_tokens', 'reported_tool_use_tokens',
    'usage_reported_calls'
  ];
  const result = await pool.query(
    `SELECT
       (SELECT count(*) FROM information_schema.columns
         WHERE table_schema = current_schema() AND table_name = 'ai_run_audit'
           AND column_name = ANY($1::text[])) AS audit_columns,
       (SELECT count(*) FROM information_schema.columns
         WHERE table_schema = current_schema() AND table_name = 'ai_usage_daily'
           AND column_name = ANY($2::text[])) AS daily_columns,
       to_regclass('ai_run_audit_task_attempt_uidx') IS NOT NULL AS task_attempt_index`,
    [auditColumns, dailyColumns]
  );
  if (Number(result.rows?.[0]?.audit_columns) !== auditColumns.length ||
      Number(result.rows?.[0]?.daily_columns) !== dailyColumns.length ||
      result.rows?.[0]?.task_attempt_index !== true) {
    throw Object.assign(
      new Error('AI provider usage schema is not ready; apply the provider usage reporting migration.'),
      { code: 'ERR_VIRGOSCORPIO_HUB_AI_USAGE_SCHEMA_NOT_READY' }
    );
  }
  return true;
}

module.exports = {
  recordAIProviderExecution,
  normalizeReportedUsage,
  assertAIProviderUsageSchemaAvailable
};
