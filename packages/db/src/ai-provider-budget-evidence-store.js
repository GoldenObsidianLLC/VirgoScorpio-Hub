'use strict';

const { withTransaction } = require('./transaction');

const RECONCILE_FUNCTION = 'public.reconcile_ai_provider_budget_usage_evidence';
const RECONCILE_SIGNATURE = 'uuid,integer,uuid,text,text,text,text,text,text,text,text,text,text,date,date,text,timestamptz,text,bigint,bigint,bigint';
const RECONCILE_SQL = 'SELECT * FROM ' + RECONCILE_FUNCTION + '(' +
  Array.from({ length: 21 }, (_, index) => '$' + (index + 1)).join(',') + ')';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PROFILE_ID = /^[a-z][a-z0-9-]{0,62}$/;
const IDENTIFIER = /^[a-z][a-z0-9._-]{0,199}$/;
const ACCOUNT_REF = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/;
const RECORD_REF = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/;
const OPERATIONS = new Set(['page_draft', 'content_assist', 'seo', 'translate']);
const EVIDENCE_TYPES = new Set(['provider_usage_export', 'provider_invoice_usage_detail']);

function evidenceStoreError(message, code = 'ERR_VIRGOSCORPIO_HUB_AI_USAGE_EVIDENCE_STORE') {
  return Object.assign(new Error(message), { code, statusCode: 503 });
}

function isCalendarDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = Date.parse(value + 'T00:00:00.000Z');
  return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === value;
}

function isEvidenceSourceRef(value) {
  if (typeof value !== 'string' || value.length > 2048 || value.trim() !== value) return false;
  if (/^evidence:\/\/[A-Za-z0-9][A-Za-z0-9._:-]{0,191}$/.test(value)) return true;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' && Boolean(parsed.hostname) &&
      !parsed.username && !parsed.password && !parsed.search && !parsed.hash;
  } catch {
    return false;
  }
}

function normalizeEvidenceSubmission(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new TypeError('An AI provider evidence submission is required.');
  }
  const required = [
    'taskId', 'attempt', 'siteId', 'profileId', 'provider', 'model', 'protocol',
    'operation', 'currency', 'providerAccountRef', 'providerEventId', 'invoiceLineId',
    'evidenceType', 'billingPeriodStart', 'billingPeriodEnd', 'evidenceSourceRef',
    'evidenceRetrievedAt', 'contentSha256', 'inputTokens', 'outputTokens', 'cachedInputTokens'
  ];
  for (const field of required) {
    if (!Object.hasOwn(input, field)) throw new TypeError(field + ' is required.');
  }
  if (typeof input.taskId !== 'string' || !UUID.test(input.taskId) ||
      typeof input.siteId !== 'string' || !UUID.test(input.siteId) ||
      !Number.isSafeInteger(input.attempt) || input.attempt < 1 || input.attempt > 1000) {
    throw new TypeError('The provider evidence task/site/attempt identity is invalid.');
  }
  if (typeof input.profileId !== 'string' || !PROFILE_ID.test(input.profileId) ||
      typeof input.provider !== 'string' || !IDENTIFIER.test(input.provider) ||
      typeof input.model !== 'string' || !input.model.trim() || input.model.length > 200 ||
      input.model.trim() !== input.model || /[\u0000-\u001f\u007f]/.test(input.model) ||
      typeof input.protocol !== 'string' || !IDENTIFIER.test(input.protocol) ||
      !OPERATIONS.has(input.operation) || typeof input.currency !== 'string' ||
      !/^[A-Z]{3}$/.test(input.currency) || typeof input.providerAccountRef !== 'string' ||
      !ACCOUNT_REF.test(input.providerAccountRef)) {
    throw new TypeError('The provider evidence identity or account scope is invalid.');
  }
  if (input.providerEventId !== null &&
      (typeof input.providerEventId !== 'string' || !RECORD_REF.test(input.providerEventId))) {
    throw new TypeError('providerEventId must be null or a bounded provider record identifier.');
  }
  if (input.invoiceLineId !== null &&
      (typeof input.invoiceLineId !== 'string' || !RECORD_REF.test(input.invoiceLineId))) {
    throw new TypeError('invoiceLineId must be null or a bounded invoice-line identifier.');
  }
  if (input.providerEventId === null && input.invoiceLineId === null) {
    throw new TypeError('A provider event ID or invoice line ID is required.');
  }
  if (!EVIDENCE_TYPES.has(input.evidenceType) ||
      !isCalendarDate(input.billingPeriodStart) || !isCalendarDate(input.billingPeriodEnd) ||
      input.billingPeriodEnd < input.billingPeriodStart || !isEvidenceSourceRef(input.evidenceSourceRef)) {
    throw new TypeError('The provider evidence type, billing period or source reference is invalid.');
  }
  if (typeof input.evidenceRetrievedAt !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(input.evidenceRetrievedAt) ||
      !Number.isFinite(Date.parse(input.evidenceRetrievedAt)) ||
      new Date(input.evidenceRetrievedAt).toISOString() !== input.evidenceRetrievedAt ||
      Date.parse(input.evidenceRetrievedAt) > Date.now()) {
    throw new TypeError('evidenceRetrievedAt must be a valid, non-future UTC timestamp.');
  }
  if (![input.inputTokens, input.outputTokens, input.cachedInputTokens].every(value =>
    Number.isSafeInteger(value) && value >= 0) || input.cachedInputTokens > input.inputTokens) {
    throw new TypeError('Complete non-negative usage counters are required.');
  }
  if (typeof input.contentSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(input.contentSha256)) {
    throw new TypeError('A lowercase SHA-256 content digest is required.');
  }
  return Object.freeze({
    taskId: input.taskId.toLowerCase(),
    attempt: input.attempt,
    siteId: input.siteId.toLowerCase(),
    profileId: input.profileId,
    provider: input.provider,
    model: input.model,
    protocol: input.protocol,
    operation: input.operation,
    currency: input.currency,
    providerAccountRef: input.providerAccountRef,
    providerEventId: input.providerEventId,
    invoiceLineId: input.invoiceLineId,
    evidenceType: input.evidenceType,
    billingPeriodStart: input.billingPeriodStart,
    billingPeriodEnd: input.billingPeriodEnd,
    evidenceSourceRef: input.evidenceSourceRef,
    evidenceRetrievedAt: input.evidenceRetrievedAt,
    contentSha256: input.contentSha256,
    inputTokens: input.inputTokens,
    outputTokens: input.outputTokens,
    cachedInputTokens: input.cachedInputTokens
  });
}

function parametersFor(value) {
  return [
    value.taskId, value.attempt, value.siteId, value.profileId, value.provider, value.model,
    value.protocol, value.operation, value.currency, value.providerAccountRef,
    value.providerEventId, value.invoiceLineId, value.evidenceType, value.billingPeriodStart,
    value.billingPeriodEnd, value.evidenceSourceRef, value.evidenceRetrievedAt, value.contentSha256,
    value.inputTokens, value.outputTokens, value.cachedInputTokens
  ];
}

function createAIProviderBudgetEvidenceStore({ pool } = {}) {
  if (!pool || typeof pool.query !== 'function' || typeof pool.connect !== 'function') {
    throw new TypeError('A PostgreSQL pool with query() and connect() is required.');
  }

  return Object.freeze({
    async isAvailable() {
      const result = await pool.query(
        'SELECT to_regclass($1) AS evidence_table, to_regprocedure($2) AS reconcile_function, ' +
        'CASE WHEN to_regprocedure($2) IS NULL THEN false ' +
        'ELSE has_function_privilege(session_user, to_regprocedure($2), \'EXECUTE\') END AS can_execute',
        ['public.ai_provider_budget_usage_evidence_events', RECONCILE_FUNCTION + '(' + RECONCILE_SIGNATURE + ')']
      );
      const row = result.rows?.[0];
      return Boolean(row?.evidence_table && row?.reconcile_function && row?.can_execute === true);
    },

    async reconcile(input) {
      const value = normalizeEvidenceSubmission(input);
      return withTransaction(pool, async client => {
        const result = await client.query(RECONCILE_SQL, parametersFor(value));
        const row = result.rows?.[0];
        if (!row) throw evidenceStoreError('The AI provider evidence function returned no decision.');
        return Object.freeze({
          eventId: row.event_id ?? null,
          reservationFound: row.reservation_found === true,
          outcome: row.outcome,
          reservationStatus: row.reservation_status ?? null,
          duplicate: row.duplicate === true,
          estimatedCostMicros: row.estimated_cost_micros ?? null,
          perTaskOverrun: row.per_task_overrun ?? null,
          dailyOverrun: row.daily_overrun ?? null,
          reason: row.reason
        });
      });
    }
  });
}

module.exports = {
  RECONCILE_FUNCTION,
  RECONCILE_SIGNATURE,
  RECONCILE_SQL,
  createAIProviderBudgetEvidenceStore,
  normalizeEvidenceSubmission,
  parametersFor
};
