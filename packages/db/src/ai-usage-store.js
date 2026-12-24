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

function normalizeEstimatedCost(value) {
  if (value === undefined || value === null) return null;
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(value)) ||
      Object.keys(value).some(key => ![
        'estimatedCostMicros', 'currency', 'pricingVerifiedAt', 'pricingProfileId',
        'pricingSourceUrl', 'inputRateMicros', 'outputRateMicros', 'cachedInputRateMicros'
      ].includes(key)) ||
      !Number.isSafeInteger(value.estimatedCostMicros) || value.estimatedCostMicros < 0 ||
      typeof value.currency !== 'string' || !/^[A-Z]{3}$/.test(value.currency) ||
      typeof value.pricingVerifiedAt !== 'string' || !DATE_PATTERN.test(value.pricingVerifiedAt) ||
      typeof value.pricingProfileId !== 'string' ||
      !Number.isSafeInteger(value.inputRateMicros) || value.inputRateMicros < 0 ||
      !Number.isSafeInteger(value.outputRateMicros) || value.outputRateMicros < 0 ||
      !Number.isSafeInteger(value.cachedInputRateMicros) || value.cachedInputRateMicros < 0 ||
      typeof value.pricingSourceUrl !== 'string' || value.pricingSourceUrl.length > 2048) {
    throw new TypeError('estimatedCost must contain bounded micros, currency, pricing date, and profile ID.');
  }
  const verifiedAt = new Date(value.pricingVerifiedAt + 'T00:00:00.000Z');
  if (!Number.isFinite(verifiedAt.getTime()) ||
      verifiedAt.toISOString().slice(0, 10) !== value.pricingVerifiedAt) {
    throw new TypeError('estimatedCost.pricingVerifiedAt must be a valid calendar date.');
  }
  let sourceUrl;
  try { sourceUrl = new URL(value.pricingSourceUrl); } catch {
    throw new TypeError('estimatedCost.pricingSourceUrl must be an HTTPS documentation URL.');
  }
  if (sourceUrl.protocol !== 'https:' || !sourceUrl.hostname || sourceUrl.username ||
      sourceUrl.password || sourceUrl.search || sourceUrl.hash) {
    throw new TypeError('estimatedCost.pricingSourceUrl must be an HTTPS documentation URL.');
  }
  return Object.freeze({
    estimatedCostMicros: value.estimatedCostMicros,
    currency: value.currency,
    pricingVerifiedAt: value.pricingVerifiedAt,
    pricingProfileId: boundedString(value.pricingProfileId, 'estimatedCost.pricingProfileId', { required: true, max: 80 }),
    pricingSourceUrl: sourceUrl.toString(),
    inputRateMicros: value.inputRateMicros,
    outputRateMicros: value.outputRateMicros,
    cachedInputRateMicros: value.cachedInputRateMicros
  });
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
 * inferred token counts. Provider-reported counts and deployment-priced cost
 * estimates are stored separately from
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
  const estimatedCost = normalizeEstimatedCost(input.estimatedCost);
  if (estimatedCost && !usageReported) {
    throw new TypeError('estimatedCost requires provider-reported usage.');
  }
  if (estimatedCost && estimatedCost.pricingProfileId !== profileId) {
    throw new TypeError('estimatedCost pricing profile must match the persisted provider profile.');
  }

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
        reported_reasoning_tokens, reported_tool_use_tokens, estimated_cost_micros,
        cost_currency, pricing_profile_id, pricing_verified_at, pricing_source_url,
        pricing_input_rate_micros, pricing_output_rate_micros, pricing_cached_input_rate_micros
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16,
        $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28, $29, $30, $31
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
        usage?.toolUseTokens ?? null,
        estimatedCost?.estimatedCostMicros ?? null,
        estimatedCost?.currency ?? null,
        estimatedCost?.pricingProfileId ?? null,
        estimatedCost?.pricingVerifiedAt ?? null,
        estimatedCost?.pricingSourceUrl ?? null,
        estimatedCost?.inputRateMicros ?? null,
        estimatedCost?.outputRateMicros ?? null,
        estimatedCost?.cachedInputRateMicros ?? null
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
      if (estimatedCost && usageDate) {
        await queryable.query(
          `INSERT INTO ai_usage_cost_daily (
            site_id, usage_date, currency, estimated_cost_micros, estimated_cost_calls
          ) VALUES ($1, $2, $3, $4, 1)
          ON CONFLICT (site_id, usage_date, currency) DO UPDATE SET
            estimated_cost_micros = ai_usage_cost_daily.estimated_cost_micros + EXCLUDED.estimated_cost_micros,
            estimated_cost_calls = ai_usage_cost_daily.estimated_cost_calls + 1,
            updated_at = now()`,
          [siteId, usageDate, estimatedCost.currency, estimatedCost.estimatedCostMicros]
        );
      }
    }
    return { inserted: true, auditId, usageReported, usageDate,
      estimatedCostRecorded: Boolean(estimatedCost && usageDate) };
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
    'reported_cached_input_tokens', 'reported_reasoning_tokens', 'reported_tool_use_tokens',
    'estimated_cost_micros', 'cost_currency', 'pricing_profile_id', 'pricing_verified_at',
    'pricing_source_url', 'pricing_input_rate_micros', 'pricing_output_rate_micros',
    'pricing_cached_input_rate_micros'
  ];
  const dailyColumns = [
    'reported_input_tokens', 'reported_output_tokens', 'reported_total_tokens',
    'reported_cached_input_tokens', 'reported_reasoning_tokens', 'reported_tool_use_tokens',
    'usage_reported_calls'
  ];
  const costDailyColumns = [
    'site_id', 'usage_date', 'currency', 'estimated_cost_micros', 'estimated_cost_calls'
  ];
  const result = await pool.query(
    `SELECT
       (SELECT count(*) FROM information_schema.columns
         WHERE table_schema = current_schema() AND table_name = 'ai_run_audit'
           AND column_name = ANY($1::text[])) AS audit_columns,
       (SELECT count(*) FROM information_schema.columns
         WHERE table_schema = current_schema() AND table_name = 'ai_usage_daily'
           AND column_name = ANY($2::text[])) AS daily_columns,
       to_regclass('ai_run_audit_task_attempt_uidx') IS NOT NULL AS task_attempt_index,
       (SELECT count(*) FROM information_schema.columns
         WHERE table_schema = current_schema() AND table_name = 'ai_usage_cost_daily'
           AND column_name = ANY($3::text[])) AS cost_daily_columns,
       to_regclass('ai_usage_cost_daily') IS NOT NULL AS cost_daily_table`,
    [auditColumns, dailyColumns, costDailyColumns]
  );
  if (Number(result.rows?.[0]?.audit_columns) !== auditColumns.length ||
      Number(result.rows?.[0]?.daily_columns) !== dailyColumns.length ||
      result.rows?.[0]?.task_attempt_index !== true ||
      Number(result.rows?.[0]?.cost_daily_columns) !== costDailyColumns.length ||
      result.rows?.[0]?.cost_daily_table !== true) {
    throw Object.assign(
      new Error('AI provider usage/cost schema is not ready; apply migrations 0030 and 0031.'),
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
