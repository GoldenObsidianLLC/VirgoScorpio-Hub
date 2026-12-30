'use strict';

const { withTransaction } = require('./transaction');

const SUBMIT_FUNCTION = 'public.submit_ai_provider_budget_usage_evidence';
const SUBMIT_SIGNATURE = 'jsonb,text';
const SUBMIT_SQL = 'SELECT * FROM ' + SUBMIT_FUNCTION + '($1::jsonb,$2)';
const APPROVE_FUNCTION = 'public.approve_ai_provider_budget_usage_evidence';
const APPROVE_SIGNATURE = 'uuid,jsonb,text';
const APPROVE_SQL = 'SELECT * FROM ' + APPROVE_FUNCTION + '($1::uuid,$2::jsonb,$3)';
const APPLY_FUNCTION = 'public.apply_ai_provider_budget_usage_evidence_approval';
const APPLY_SIGNATURE = 'uuid,uuid,integer';
const APPLY_SQL = 'SELECT * FROM ' + APPLY_FUNCTION + '($1::uuid,$2::uuid,$3::integer)';
const CORE_FUNCTION = 'public.reconcile_ai_provider_budget_usage_evidence';
const CORE_SIGNATURE = 'uuid,integer,uuid,text,text,text,text,text,text,text,text,text,text,date,date,text,timestamptz,text,bigint,bigint,bigint';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PROFILE_ID = /^[a-z][a-z0-9-]{0,62}$/;
const IDENTIFIER = /^[a-z][a-z0-9._-]{0,199}$/;
const ACCOUNT_REF = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/;
const RECORD_REF = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/;
const OPERATIONS = new Set(['page_draft', 'content_assist', 'seo', 'translate']);
const EVIDENCE_TYPES = new Set(['provider_usage_export', 'provider_invoice_usage_detail']);
const MANIFEST_FIELDS = Object.freeze([
  'taskId', 'attempt', 'siteId', 'profileId', 'provider', 'model', 'protocol', 'operation',
  'currency', 'providerAccountRef', 'providerEventId', 'invoiceLineId', 'evidenceType',
  'billingPeriodStart', 'billingPeriodEnd', 'evidenceSourceRef', 'evidenceRetrievedAt',
  'evidenceFile', 'inputTokens', 'outputTokens', 'cachedInputTokens'
]);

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

function normalizeProposalManifest(manifest, contentSha256) {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    throw new TypeError('An exact normalized evidence manifest is required.');
  }
  const keys = Object.keys(manifest).sort();
  const expected = [...MANIFEST_FIELDS].sort();
  if (keys.length !== expected.length || keys.some((key, index) => key !== expected[index])) {
    throw new TypeError('The provider evidence manifest must contain exactly the documented fields.');
  }
  if (typeof manifest.evidenceFile !== 'string' || !manifest.evidenceFile ||
      manifest.evidenceFile.length > 512) {
    throw new TypeError('The evidence artifact relative path is invalid.');
  }
  const submission = normalizeEvidenceSubmission({ ...manifest, contentSha256 });
  return Object.freeze({
    ...manifest,
    taskId: submission.taskId,
    siteId: submission.siteId
  });
}

function normalizeProposalId(value) {
  if (typeof value !== 'string' || !UUID.test(value)) {
    throw new TypeError('A valid evidence proposal UUID is required.');
  }
  return value.toLowerCase();
}

function normalizeConfirmation(taskId, attempt) {
  if (typeof taskId !== 'string' || !UUID.test(taskId) ||
      !Number.isSafeInteger(attempt) || attempt < 1 || attempt > 1000) {
    throw new TypeError('An exact task UUID and attempt confirmation are required.');
  }
  return Object.freeze({ taskId: taskId.toLowerCase(), attempt });
}

function mapDecision(row, proposalId) {
  if (!row) throw evidenceStoreError('The approved AI provider evidence function returned no decision.');
  return Object.freeze({
    proposalId: row.proposal_id ?? proposalId ?? null,
    submitterId: row.submitter_id ?? null,
    reviewerId: row.reviewer_id ?? null,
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
}

function createAIProviderBudgetEvidenceStore({ pool } = {}) {
  if (!pool || typeof pool.query !== 'function' || typeof pool.connect !== 'function') {
    throw new TypeError('A PostgreSQL pool with query() and connect() is required.');
  }

  return Object.freeze({
    async isAvailable(action = 'apply') {
      const actions = {
        submit: ['submit_function', 'can_submit'],
        approve: ['approve_function', 'can_approve'],
        apply: ['apply_function', 'can_apply']
      };
      const selected = actions[action];
      if (!selected) return false;
      const result = await pool.query(
        'SELECT to_regclass($1) AS proposals_table, to_regclass($2) AS approvals_table, ' +
        'to_regclass($3) AS consumptions_table, to_regclass($4) AS claims_table, ' +
        'to_regprocedure($5) AS core_function, ' +
        'to_regprocedure($6) AS submit_function, to_regprocedure($7) AS approve_function, ' +
        'to_regprocedure($8) AS apply_function, ' +
        'CASE WHEN to_regprocedure($6) IS NULL THEN false ELSE has_function_privilege(session_user, to_regprocedure($6), \'EXECUTE\') END AS can_submit, ' +
        'CASE WHEN to_regprocedure($7) IS NULL THEN false ELSE has_function_privilege(session_user, to_regprocedure($7), \'EXECUTE\') END AS can_approve, ' +
        'CASE WHEN to_regprocedure($8) IS NULL THEN false ELSE has_function_privilege(session_user, to_regprocedure($8), \'EXECUTE\') END AS can_apply',
        [
          'public.ai_provider_budget_usage_evidence_proposals',
          'public.ai_provider_budget_usage_evidence_approvals',
          'public.ai_provider_budget_usage_evidence_consumptions',
          'public.ai_provider_budget_usage_evidence_application_claims',
          CORE_FUNCTION + '(' + CORE_SIGNATURE + ')',
          SUBMIT_FUNCTION + '(' + SUBMIT_SIGNATURE + ')',
          APPROVE_FUNCTION + '(' + APPROVE_SIGNATURE + ')',
          APPLY_FUNCTION + '(' + APPLY_SIGNATURE + ')'
        ]
      );
      const row = result.rows?.[0];
      return Boolean(row?.proposals_table && row?.approvals_table && row?.consumptions_table &&
        row?.claims_table && row?.core_function && row[selected[0]] && row[selected[1]] === true);
    },

    async submit({ manifest, contentSha256 } = {}) {
      const normalizedManifest = normalizeProposalManifest(manifest, contentSha256);
      const submission = normalizeEvidenceSubmission({ ...normalizedManifest, contentSha256 });
      return withTransaction(pool, async client => {
        const result = await client.query(SUBMIT_SQL, [JSON.stringify(normalizedManifest), submission.contentSha256]);
        const row = result.rows?.[0];
        if (!row?.proposal_id) throw evidenceStoreError('The AI provider evidence proposal function returned no proposal.');
        return Object.freeze({
          proposalId: row.proposal_id,
          taskId: row.task_id,
          attempt: row.attempt,
          submitterId: row.submitter_id,
          submittedAt: row.submitted_at
        });
      });
    },

    async approve({ proposalId, manifest, contentSha256 } = {}) {
      const normalizedProposalId = normalizeProposalId(proposalId);
      const normalizedManifest = normalizeProposalManifest(manifest, contentSha256);
      const submission = normalizeEvidenceSubmission({ ...normalizedManifest, contentSha256 });
      return withTransaction(pool, async client => {
        const result = await client.query(APPROVE_SQL, [
          normalizedProposalId, JSON.stringify(normalizedManifest), submission.contentSha256
        ]);
        const row = result.rows?.[0];
        if (!row?.approval_id) throw evidenceStoreError('The AI provider evidence approval function returned no approval.');
        return Object.freeze({
          approvalId: row.approval_id,
          proposalId: row.proposal_id,
          reviewerId: row.reviewer_id,
          approvedAt: row.approved_at,
          expiresAt: row.expires_at
        });
      });
    },

    async apply({ proposalId, confirmTaskId, confirmAttempt } = {}) {
      const normalizedProposalId = normalizeProposalId(proposalId);
      const confirmation = normalizeConfirmation(confirmTaskId, confirmAttempt);
      return withTransaction(pool, async client => {
        const result = await client.query(APPLY_SQL, [
          normalizedProposalId, confirmation.taskId, confirmation.attempt
        ]);
        return mapDecision(result.rows?.[0], normalizedProposalId);
      });
    }
  });
}

module.exports = {
  SUBMIT_FUNCTION,
  SUBMIT_SIGNATURE,
  SUBMIT_SQL,
  APPROVE_FUNCTION,
  APPROVE_SIGNATURE,
  APPROVE_SQL,
  APPLY_FUNCTION,
  APPLY_SIGNATURE,
  APPLY_SQL,
  CORE_FUNCTION,
  CORE_SIGNATURE,
  createAIProviderBudgetEvidenceStore,
  normalizeEvidenceSubmission,
  normalizeProposalManifest,
  normalizeProposalId,
  normalizeConfirmation
};
