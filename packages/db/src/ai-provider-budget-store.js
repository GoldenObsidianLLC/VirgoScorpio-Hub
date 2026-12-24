'use strict';

const { withTransaction } = require('./transaction');

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MICROS_PATTERN = /^(?:0|[1-9][0-9]{0,37})$/;
const IDENTIFIER_PATTERN = /^[a-z][a-z0-9._-]{0,199}$/;
const TASK_TYPES = new Set(['page_draft', 'content_assist', 'seo', 'translate']);

function budgetStoreError(message, code = 'ERR_VIRGOSCORPIO_HUB_AI_BUDGET_STORE', statusCode = 503) {
  return Object.assign(new Error(message), { code, statusCode });
}

function requireUuid(value, field) {
  if (typeof value !== 'string' || !UUID_PATTERN.test(value)) throw new TypeError(field + ' must be a UUID.');
  return value.toLowerCase();
}

function requireString(value, field, pattern = null, max = 200) {
  if (typeof value !== 'string' || value.length < 1 || value.length > max ||
      value.trim() !== value || (pattern && !pattern.test(value))) {
    throw new TypeError(field + ' is invalid.');
  }
  return value;
}

function requireMicros(value, field, { allowZero = false } = {}) {
  const text = typeof value === 'bigint' ? value.toString() : String(value);
  if (!MICROS_PATTERN.test(text) || (!allowZero && BigInt(text) < 1n)) {
    throw new TypeError(field + ' must be a bounded integer micro-unit amount.');
  }
  return text;
}

function normalizeReservation(input = {}) {
  const siteId = requireUuid(input.siteId, 'siteId');
  const taskId = requireUuid(input.taskId, 'taskId');
  const attempt = input.attempt;
  if (!Number.isSafeInteger(attempt) || attempt < 1 || attempt > 1000) {
    throw new TypeError('attempt must be an integer from 1 to 1000.');
  }
  const profileId = requireString(input.profileId, 'profileId', /^[a-z][a-z0-9-]{0,62}$/, 63);
  const provider = requireString(input.provider, 'provider', IDENTIFIER_PATTERN);
  const model = requireString(input.model, 'model');
  const protocol = requireString(input.protocol, 'protocol', IDENTIFIER_PATTERN);
  const operation = requireString(input.operation, 'operation', IDENTIFIER_PATTERN);
  if (!TASK_TYPES.has(operation)) throw new TypeError('operation is unsupported.');
  const currency = requireString(input.currency, 'currency', /^[A-Z]{3}$/, 3);
  const reservedCostMicros = requireMicros(input.reservedCostMicros, 'reservedCostMicros');
  const maxCostPerTaskMicros = requireMicros(input.maxCostPerTaskMicros, 'maxCostPerTaskMicros');
  const maxCostPerSiteDayMicros = requireMicros(input.maxCostPerSiteDayMicros, 'maxCostPerSiteDayMicros');
  if (BigInt(reservedCostMicros) > BigInt(maxCostPerTaskMicros) ||
      BigInt(maxCostPerTaskMicros) > BigInt(maxCostPerSiteDayMicros)) {
    throw new TypeError('Reservation amounts exceed configured budget limits.');
  }
  return { siteId, taskId, attempt, profileId, provider, model, protocol, operation, currency,
    reservedCostMicros, maxCostPerTaskMicros, maxCostPerSiteDayMicros };
}

function normalizeActualCost(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  try {
    return {
      amount: requireMicros(value.estimatedCostMicros, 'estimatedCostMicros', { allowZero: true }),
      currency: requireString(value.currency, 'currency', /^[A-Z]{3}$/, 3),
      profileId: requireString(value.pricingProfileId, 'pricingProfileId', /^[a-z][a-z0-9-]{0,62}$/, 63)
    };
  } catch { return null; }
}

/**
 * Reserve against the database's current date. Call inside the same transaction
 * that commits the durable execution-start fence whenever possible.
 */
async function reserveAIProviderBudget(queryable, input = {}) {
  if (!queryable || typeof queryable.query !== 'function') throw new TypeError('A PostgreSQL queryable is required.');
  if (typeof queryable.connect === 'function' && typeof queryable.release !== 'function') {
    return withTransaction(queryable, client => reserveAIProviderBudget(client, input));
  }
  const value = normalizeReservation(input);
  await queryable.query(
    'INSERT INTO ai_provider_budget_daily (site_id,usage_date,currency,daily_limit_micros) ' +
    'VALUES ($1,(now() AT TIME ZONE \'UTC\')::date,$2,$3::numeric) ' +
    'ON CONFLICT (site_id,usage_date,currency) DO NOTHING',
    [value.siteId, value.currency, value.maxCostPerSiteDayMicros]
  );
  const dailyResult = await queryable.query(
    'SELECT site_id,usage_date::text AS usage_date,currency,daily_limit_micros::text AS daily_limit_micros,' +
    'reserved_cost_micros::text AS reserved_cost_micros,actual_cost_micros::text AS actual_cost_micros ' +
    'FROM ai_provider_budget_daily WHERE site_id=$1 AND usage_date=(now() AT TIME ZONE \'UTC\')::date AND currency=$2 FOR UPDATE',
    [value.siteId, value.currency]
  );
  const daily = dailyResult.rows?.[0];
  if (!daily) throw budgetStoreError('The daily AI budget row could not be locked.');
  if (daily.daily_limit_micros !== value.maxCostPerSiteDayMicros) {
    throw budgetStoreError('The configured per-site/day budget changed during the active budget day.',
      'ERR_VIRGOSCORPIO_HUB_AI_BUDGET_POLICY_CONFLICT', 503);
  }
  const existingResult = await queryable.query(
    'SELECT site_id,usage_date::text AS usage_date,profile_id,provider,model,protocol,operation,currency,' +
    'reserved_cost_micros::text AS reserved_cost_micros,max_cost_per_task_micros::text AS max_cost_per_task_micros,' +
    'max_cost_per_site_day_micros::text AS max_cost_per_site_day_micros,status,actual_cost_micros::text AS actual_cost_micros ' +
    'FROM ai_provider_budget_reservations WHERE task_id=$1 AND attempt=$2 FOR UPDATE',
    [value.taskId, value.attempt]
  );
  const existing = existingResult.rows?.[0];
  if (existing) {
    const matches = existing.site_id === value.siteId && existing.profile_id === value.profileId &&
      existing.provider === value.provider && existing.model === value.model &&
      existing.protocol === value.protocol && existing.operation === value.operation &&
      existing.currency === value.currency &&
      existing.reserved_cost_micros === value.reservedCostMicros &&
      existing.max_cost_per_task_micros === value.maxCostPerTaskMicros &&
      existing.max_cost_per_site_day_micros === value.maxCostPerSiteDayMicros;
    if (!matches) throw budgetStoreError('An existing task attempt has a conflicting AI budget reservation.',
      'ERR_VIRGOSCORPIO_HUB_AI_BUDGET_RESERVATION_CONFLICT', 409);
    return Object.freeze({ inserted: false, dispatchAllowed: false, status: existing.status,
      usageDate: existing.usage_date, reservedCostMicros: existing.reserved_cost_micros });
  }
  const priorAttemptResult = await queryable.query(
    'SELECT attempt,status FROM ai_provider_budget_reservations WHERE task_id=$1 FOR UPDATE',
    [value.taskId]
  );
  if (priorAttemptResult.rows?.length) {
    throw budgetStoreError('A durable task with a committed provider reservation cannot be dispatched again on another attempt.',
      'ERR_VIRGOSCORPIO_HUB_AI_BUDGET_POST_DISPATCH_RETRY_FORBIDDEN', 409);
  }
  const committed = BigInt(daily.reserved_cost_micros) + BigInt(daily.actual_cost_micros);
  if (committed + BigInt(value.reservedCostMicros) > BigInt(value.maxCostPerSiteDayMicros)) {
    throw budgetStoreError('The site has reached its daily AI provider cost budget.',
      'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_BUDGET_EXCEEDED', 429);
  }
  let inserted;
  try {
    inserted = await queryable.query(
    'INSERT INTO ai_provider_budget_reservations (' +
    'site_id,task_id,attempt,usage_date,profile_id,provider,model,protocol,operation,currency,' +
    'reserved_cost_micros,max_cost_per_task_micros,max_cost_per_site_day_micros,status' +
    ') VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::numeric,$12::numeric,$13::numeric,\'reserved\') ' +
    'ON CONFLICT (task_id,attempt) DO NOTHING RETURNING task_id',
    [value.siteId, value.taskId, value.attempt, daily.usage_date, value.profileId,
      value.provider, value.model, value.protocol, value.operation, value.currency, value.reservedCostMicros,
      value.maxCostPerTaskMicros, value.maxCostPerSiteDayMicros]
    );
  } catch (error) {
    if (error?.code === '23505') {
      throw budgetStoreError('A durable AI task already has a provider reservation; redispatch is forbidden.',
        'ERR_VIRGOSCORPIO_HUB_AI_BUDGET_POST_DISPATCH_RETRY_FORBIDDEN', 409);
    }
    throw error;
  }
  if (!inserted.rows?.[0]) throw budgetStoreError('The AI budget reservation already exists but could not be read safely.',
    'ERR_VIRGOSCORPIO_HUB_AI_BUDGET_RESERVATION_CONFLICT', 409);
  await queryable.query(
    'UPDATE ai_provider_budget_daily SET reserved_cost_micros=reserved_cost_micros+$4::numeric,updated_at=now() ' +
    'WHERE site_id=$1 AND usage_date=$2::date AND currency=$3',
    [value.siteId, daily.usage_date, value.currency, value.reservedCostMicros]
  );
  return Object.freeze({ inserted: true, dispatchAllowed: true, status: 'reserved',
    usageDate: daily.usage_date, reservedCostMicros: value.reservedCostMicros });
}

/**
 * Unknown outcomes keep the full reservation quarantined. A later exact usage
 * event can reconcile a quarantined row without double-releasing its hold.
 */
async function reconcileAIProviderBudgetReservation(queryable, {
  taskId, attempt, operation, providerOutcome = 'unknown', estimatedCost = null
} = {}) {
  if (!queryable || typeof queryable.query !== 'function') throw new TypeError('A PostgreSQL queryable is required.');
  if (typeof queryable.connect === 'function' && typeof queryable.release !== 'function') {
    return withTransaction(queryable, client => reconcileAIProviderBudgetReservation(client, {
      taskId, attempt, operation, providerOutcome, estimatedCost
    }));
  }
  const id = requireUuid(taskId, 'taskId');
  if (!Number.isSafeInteger(attempt) || attempt < 1 || attempt > 1000) throw new TypeError('attempt is invalid.');
  if (typeof operation !== 'string' || !TASK_TYPES.has(operation)) throw new TypeError('operation is invalid.');
  if (!['unknown', 'succeeded'].includes(providerOutcome)) throw new TypeError('providerOutcome is invalid.');
  const preview = await queryable.query(
    'SELECT site_id,usage_date::text AS usage_date,currency FROM ai_provider_budget_reservations ' +
    'WHERE task_id=$1 AND attempt=$2',
    [id, attempt]
  );
  const identity = preview.rows?.[0];
  if (!identity) return Object.freeze({ found: false, status: 'missing' });
  // Lock order is daily aggregate first, reservation second for every transition.
  const dailyLock = await queryable.query(
    'SELECT site_id FROM ai_provider_budget_daily WHERE site_id=$1 AND usage_date=$2::date AND currency=$3 FOR UPDATE',
    [identity.site_id, identity.usage_date, identity.currency]
  );
  if (!dailyLock.rows?.[0]) throw budgetStoreError('The daily AI budget row is missing during reconciliation.');
  const locked = await queryable.query(
    'SELECT site_id,usage_date::text AS usage_date,profile_id,operation,currency,' +
    'reserved_cost_micros::text AS reserved_cost_micros,max_cost_per_task_micros::text AS max_cost_per_task_micros,' +
    'status,actual_cost_micros::text AS actual_cost_micros,per_task_overrun ' +
    'FROM ai_provider_budget_reservations WHERE task_id=$1 AND attempt=$2 FOR UPDATE',
    [id, attempt]
  );
  const reservation = locked.rows?.[0];
  if (!reservation) return Object.freeze({ found: false, status: 'missing' });
  const actual = normalizeActualCost(estimatedCost);
  if (reservation.status === 'reconciled') {
    const same = actual && actual.amount === reservation.actual_cost_micros &&
      actual.currency === reservation.currency && actual.profileId === reservation.profile_id &&
      operation === reservation.operation;
    return Object.freeze({ found: true, status: 'reconciled', duplicate: true, conflict: !same,
      perTaskOverrun: reservation.per_task_overrun === true });
  }
  if (providerOutcome !== 'succeeded' || !actual || operation !== reservation.operation ||
      actual.currency !== reservation.currency || actual.profileId !== reservation.profile_id) {
    await queryable.query(
      'UPDATE ai_provider_budget_reservations SET status=\'quarantined\',updated_at=now() ' +
      'WHERE task_id=$1 AND attempt=$2 AND status=\'reserved\'',
      [id, attempt]
    );
    return Object.freeze({ found: true, status: 'quarantined' });
  }
  const reserved = BigInt(reservation.reserved_cost_micros);
  const actualAmount = BigInt(actual.amount);
  const overrun = actualAmount > reserved ? actualAmount - reserved : 0n;
  const perTaskOverrun = actualAmount > BigInt(reservation.max_cost_per_task_micros);
  const dailyUpdate = await queryable.query(
    'UPDATE ai_provider_budget_daily SET reserved_cost_micros=reserved_cost_micros-$4::numeric,' +
    'actual_cost_micros=actual_cost_micros+$5::numeric,overrun_cost_micros=overrun_cost_micros+$6::numeric,' +
    'updated_at=now() WHERE site_id=$1 AND usage_date=$2::date AND currency=$3 ' +
    'RETURNING daily_limit_micros::text AS daily_limit_micros,' +
    'reserved_cost_micros::text AS reserved_cost_micros,actual_cost_micros::text AS actual_cost_micros',
    [reservation.site_id, reservation.usage_date, reservation.currency,
      reservation.reserved_cost_micros, actual.amount, overrun.toString()]
  );
  const daily = dailyUpdate.rows?.[0];
  if (!daily) throw budgetStoreError('The daily AI budget row disappeared during reconciliation.');
  const dailyOverrun = BigInt(daily.reserved_cost_micros) + BigInt(daily.actual_cost_micros) >
    BigInt(daily.daily_limit_micros);
  await queryable.query(
    'UPDATE ai_provider_budget_reservations SET status=\'reconciled\',actual_cost_micros=$3::numeric,' +
    'per_task_overrun=$4,reconciled_at=now(),updated_at=now() ' +
    'WHERE task_id=$1 AND attempt=$2 AND status IN (\'reserved\',\'quarantined\')',
    [id, attempt, actual.amount, perTaskOverrun]
  );
  return Object.freeze({ found: true, status: 'reconciled', overrun: overrun > 0n,
    perTaskOverrun, dailyOverrun, actualCostMicros: actual.amount });
}

async function assertAIProviderBudgetSchemaAvailable(pool) {
  if (!pool || typeof pool.query !== 'function') throw new TypeError('A PostgreSQL queryable is required.');
  const result = await pool.query(
    'SELECT to_regclass(\'ai_provider_budget_daily\') IS NOT NULL AS daily_table,' +
    'to_regclass(\'ai_provider_budget_reservations\') IS NOT NULL AS reservations_table,' +
    'to_regclass(\'ai_provider_budget_reservations_task_once_idx\') IS NOT NULL AS task_once_index,' +
    '(SELECT count(*) FROM information_schema.columns WHERE table_schema=current_schema() ' +
    'AND table_name=\'ai_provider_budget_daily\' AND column_name=ANY($1::text[])) AS daily_columns,' +
    '(SELECT count(*) FROM information_schema.columns WHERE table_schema=current_schema() ' +
    'AND table_name=\'ai_provider_budget_reservations\' AND column_name=ANY($2::text[])) AS reservation_columns',
    [
      ['site_id','usage_date','currency','daily_limit_micros','reserved_cost_micros','actual_cost_micros','overrun_cost_micros'],
      ['site_id','task_id','attempt','usage_date','profile_id','provider','model','protocol','operation','currency',
        'reserved_cost_micros','max_cost_per_task_micros','max_cost_per_site_day_micros','status','actual_cost_micros','per_task_overrun','reconciled_at']
    ]
  );
  if (result.rows?.[0]?.daily_table !== true || result.rows?.[0]?.reservations_table !== true ||
      result.rows?.[0]?.task_once_index !== true || Number(result.rows?.[0]?.daily_columns) !== 7 || Number(result.rows?.[0]?.reservation_columns) !== 17) {
    throw budgetStoreError('AI provider budget schema is not ready; apply migration 0032.',
      'ERR_VIRGOSCORPIO_HUB_AI_BUDGET_SCHEMA_NOT_READY');
  }
  return true;
}

module.exports = {
  assertAIProviderBudgetSchemaAvailable,
  reconcileAIProviderBudgetReservation,
  reserveAIProviderBudget
};
