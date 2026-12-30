-- Forward-only, operator-only provider usage evidence reconciliation.
-- No caller-supplied monetary amount is accepted: estimates are calculated from reservation-pinned rates.

CREATE TABLE public.ai_provider_budget_usage_evidence_events (
  event_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id uuid NOT NULL,
  attempt integer NOT NULL,
  site_id uuid NOT NULL,
  profile_id text NOT NULL,
  provider text NOT NULL,
  model text NOT NULL,
  protocol text NOT NULL,
  operation text NOT NULL,
  currency char(3) NOT NULL,
  provider_account_ref text,
  evidence_provider_account_ref text,
  provider_event_id text,
  invoice_line_id text,
  evidence_type text NOT NULL,
  billing_period_start date NOT NULL,
  billing_period_end date NOT NULL,
  evidence_source_ref text NOT NULL,
  evidence_retrieved_at timestamptz NOT NULL,
  content_sha256 char(64) NOT NULL,
  observed_identity jsonb NOT NULL,
  reservation_prior_status text NOT NULL,
  reservation_result_status text NOT NULL,
  pricing_profile_id text,
  pricing_version smallint,
  pricing_currency char(3),
  pricing_verified_at date,
  pricing_source_url text,
  input_rate_micros numeric(38,0),
  output_rate_micros numeric(38,0),
  cached_input_rate_micros numeric(38,0),
  input_tokens bigint,
  output_tokens bigint,
  cached_input_tokens bigint,
  actual_estimate_micros numeric(38,0),
  per_task_overrun boolean,
  daily_overrun boolean,
  mismatch_fields text[] NOT NULL DEFAULT ARRAY[]::text[],
  outcome text NOT NULL,
  decision_reason text NOT NULL,
  actor_id text NOT NULL,
  verifier_id text NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  -- Reservation/task identifiers remain in the immutable audit without blocking site deletion.
  CHECK (attempt BETWEEN 1 AND 1000),
  CHECK (operation IN ('page_draft','content_assist','seo','translate')),
  CHECK (currency ~ '^[A-Z]{3}$'),
  CHECK (provider_account_ref IS NULL OR provider_account_ref ~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$'),
  CHECK (evidence_provider_account_ref IS NULL OR evidence_provider_account_ref ~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$'),
  CHECK (provider_event_id IS NULL OR provider_event_id ~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$'),
  CHECK (invoice_line_id IS NULL OR invoice_line_id ~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$'),
  CHECK (evidence_type IN ('provider_usage_export','provider_invoice_usage_detail')),
  CHECK (billing_period_end >= billing_period_start),
  CHECK (
    evidence_source_ref ~ '^https://[^/@[:space:]?#]+(/[^[:space:]?#]*)?$' OR
    evidence_source_ref ~ '^evidence://[A-Za-z0-9][A-Za-z0-9._:-]{0,191}$'
  ),
  CHECK (content_sha256 ~ '^[0-9a-f]{64}$'),
  CHECK (jsonb_typeof(observed_identity) = 'object'),
  CHECK (reservation_prior_status IN ('reserved','quarantined','reconciled')),
  CHECK (reservation_result_status IN ('reserved','quarantined','reconciled')),
  CHECK (
    (pricing_version IS NULL AND pricing_currency IS NULL AND pricing_verified_at IS NULL AND
     pricing_source_url IS NULL AND input_rate_micros IS NULL AND output_rate_micros IS NULL AND
     cached_input_rate_micros IS NULL AND pricing_profile_id IS NULL)
    OR
    (pricing_version IS NOT NULL AND pricing_version BETWEEN 1 AND 32767 AND pricing_currency ~ '^[A-Z]{3}$' AND
     pricing_verified_at IS NOT NULL AND pricing_source_url IS NOT NULL AND
     input_rate_micros IS NOT NULL AND input_rate_micros >= 0 AND
     output_rate_micros IS NOT NULL AND output_rate_micros >= 0 AND
     cached_input_rate_micros IS NOT NULL AND cached_input_rate_micros >= 0 AND
     pricing_profile_id IS NOT NULL)
  ),
  CHECK (input_tokens IS NULL OR input_tokens >= 0),
  CHECK (output_tokens IS NULL OR output_tokens >= 0),
  CHECK (cached_input_tokens IS NULL OR cached_input_tokens >= 0),
  CHECK (actual_estimate_micros IS NULL OR actual_estimate_micros >= 0),
  CHECK (outcome IN ('inconclusive','reconciled','duplicate','conflict')),
  CHECK (length(decision_reason) BETWEEN 1 AND 512),
  CHECK (length(actor_id) BETWEEN 1 AND 128),
  CHECK (length(verifier_id) BETWEEN 1 AND 128)
);

CREATE INDEX ai_provider_budget_usage_evidence_task_idx
  ON public.ai_provider_budget_usage_evidence_events(task_id, attempt, recorded_at DESC);
CREATE INDEX ai_provider_budget_usage_evidence_digest_idx
  ON public.ai_provider_budget_usage_evidence_events(task_id, attempt, content_sha256);
CREATE INDEX ai_provider_budget_usage_evidence_provider_event_idx
  ON public.ai_provider_budget_usage_evidence_events(provider, evidence_provider_account_ref, provider_event_id)
  WHERE provider_event_id IS NOT NULL;
CREATE INDEX ai_provider_budget_usage_evidence_invoice_line_idx
  ON public.ai_provider_budget_usage_evidence_events(provider, evidence_provider_account_ref, invoice_line_id)
  WHERE invoice_line_id IS NOT NULL;

-- Evidence decisions are append-only even if a future grant accidentally exposes DML.
CREATE FUNCTION public.reject_ai_provider_budget_usage_evidence_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $function$
BEGIN
  RAISE EXCEPTION USING ERRCODE = '55000',
    MESSAGE = 'AI provider usage evidence events are append-only.';
END;
$function$;

CREATE TRIGGER ai_provider_budget_usage_evidence_append_only
  BEFORE UPDATE OR DELETE ON public.ai_provider_budget_usage_evidence_events
  FOR EACH ROW EXECUTE FUNCTION public.reject_ai_provider_budget_usage_evidence_mutation();

REVOKE ALL ON public.ai_provider_budget_usage_evidence_events FROM PUBLIC;
REVOKE ALL ON FUNCTION public.reject_ai_provider_budget_usage_evidence_mutation() FROM PUBLIC;

-- Operator evidence is bound to an existing reservation and the exact account/profile/model/protocol/operation/currency.
-- The caller submits normalized token counters and immutable evidence provenance, never a monetary cost.
CREATE FUNCTION public.reconcile_ai_provider_budget_usage_evidence(
  p_task_id uuid,
  p_attempt integer,
  p_site_id uuid,
  p_profile_id text,
  p_provider text,
  p_model text,
  p_protocol text,
  p_operation text,
  p_currency text,
  p_provider_account_ref text,
  p_provider_event_id text,
  p_invoice_line_id text,
  p_evidence_type text,
  p_billing_period_start date,
  p_billing_period_end date,
  p_evidence_source_ref text,
  p_evidence_retrieved_at timestamptz,
  p_content_sha256 text,
  p_input_tokens bigint,
  p_output_tokens bigint,
  p_cached_input_tokens bigint
)
RETURNS TABLE (
  event_id uuid,
  reservation_found boolean,
  outcome text,
  reservation_status text,
  duplicate boolean,
  estimated_cost_micros text,
  per_task_overrun boolean,
  daily_overrun boolean,
  reason text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_res public.ai_provider_budget_reservations%ROWTYPE;
  v_daily public.ai_provider_budget_daily%ROWTYPE;
  v_digest_event public.ai_provider_budget_usage_evidence_events%ROWTYPE;
  v_provider_event public.ai_provider_budget_usage_evidence_events%ROWTYPE;
  v_event public.ai_provider_budget_usage_evidence_events%ROWTYPE;
  v_identity jsonb;
  v_mismatch_fields text[] := ARRAY[]::text[];
  v_usage_complete boolean := false;
  v_pricing_complete boolean := false;
  v_conflict boolean := false;
  v_outcome text;
  v_reason text;
  v_result_status text;
  v_actual numeric;
  v_overrun numeric;
  v_per_task_overrun boolean;
  v_daily_overrun boolean;
  v_actor text := session_user::text;
  v_verifier text := nullif(current_setting('virgoscorpio_hub.ai_usage_evidence_reviewer', true), '');
BEGIN
  IF p_task_id IS NULL OR p_site_id IS NULL OR p_attempt IS NULL OR p_attempt NOT BETWEEN 1 AND 1000 OR
     p_profile_id IS NULL OR p_profile_id !~ '^[a-z][a-z0-9-]{0,62}$' OR
     p_provider IS NULL OR length(p_provider) NOT BETWEEN 1 AND 200 OR p_provider ~ '[[:cntrl:]]' OR
     p_model IS NULL OR length(p_model) NOT BETWEEN 1 AND 200 OR p_model ~ '[[:cntrl:]]' OR
     p_protocol IS NULL OR p_protocol !~ '^[a-z][a-z0-9._-]{0,199}$' OR
     p_operation IS NULL OR p_operation NOT IN ('page_draft','content_assist','seo','translate') OR
     p_currency IS NULL OR p_currency !~ '^[A-Z]{3}$' OR
     (p_provider_account_ref IS NOT NULL AND p_provider_account_ref !~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$') OR
     (p_provider_event_id IS NOT NULL AND p_provider_event_id !~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$') OR
     (p_invoice_line_id IS NOT NULL AND p_invoice_line_id !~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$') OR
     p_evidence_type IS NULL OR p_evidence_type NOT IN ('provider_usage_export','provider_invoice_usage_detail') OR
     p_billing_period_start IS NULL OR p_billing_period_end IS NULL OR
     p_billing_period_end < p_billing_period_start OR
     p_evidence_source_ref IS NULL OR length(p_evidence_source_ref) > 2048 OR
     p_evidence_source_ref <> btrim(p_evidence_source_ref) OR
     NOT (p_evidence_source_ref ~ '^https://[^/@[:space:]?#]+(/[^[:space:]?#]*)?$' OR
          p_evidence_source_ref ~ '^evidence://[A-Za-z0-9][A-Za-z0-9._:-]{0,191}$') OR
     p_evidence_retrieved_at IS NULL OR p_evidence_retrieved_at > clock_timestamp() OR
     p_content_sha256 IS NULL OR p_content_sha256 !~ '^[0-9a-f]{64}$' OR
     (p_input_tokens IS NOT NULL AND p_input_tokens < 0) OR
     (p_output_tokens IS NOT NULL AND p_output_tokens < 0) OR
     (p_cached_input_tokens IS NOT NULL AND p_cached_input_tokens < 0) OR
     v_actor IS NULL OR length(v_actor) NOT BETWEEN 1 AND 128 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Invalid AI provider usage evidence submission.';
  END IF;

  -- The inner decision function requires an unconsumed immutable approval for the
  -- exact normalized proposal, artifact digest, submitter and independently
  -- authenticated reviewer. The operator never supplies reviewer identity.
  IF to_regrole('ai_usage_reconciliation_reviewer') IS NULL OR
     to_regrole('ai_usage_reconciliation_executor') IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '42501',
      MESSAGE = 'The separate reconciliation executor and reviewer groups must be provisioned.';
  END IF;
  IF v_verifier IS NULL OR v_verifier = v_actor OR
     NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = v_verifier) OR
     NOT pg_has_role(v_verifier::name, 'ai_usage_reconciliation_reviewer', 'MEMBER') OR
     pg_has_role(v_verifier::name, 'ai_usage_reconciliation_executor', 'MEMBER') OR
     NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = v_verifier AND rolcanlogin AND
       NOT rolsuper AND NOT rolbypassrls AND NOT rolcreaterole AND NOT rolcreatedb) OR
     NOT EXISTS (
       SELECT 1
         FROM public.ai_provider_budget_usage_evidence_proposals AS p
         JOIN public.ai_provider_budget_usage_evidence_approvals AS a
           ON a.proposal_id = p.proposal_id
         JOIN public.ai_provider_budget_usage_evidence_application_claims AS claim
           ON claim.proposal_id = p.proposal_id
          AND claim.approval_id = a.approval_id
          AND claim.submitter_id = p.submitter_id
          AND claim.reviewer_id = a.reviewer_id
        WHERE p.task_id = p_task_id
          AND p.attempt = p_attempt
          AND p.submitter_id = v_actor
          AND p.content_sha256 = p_content_sha256
          AND claim.submitter_id = v_actor
          AND claim.reviewer_id = v_verifier
          AND a.reviewer_id = v_verifier
          AND a.content_sha256 = p.content_sha256
          AND a.manifest = p.manifest
          AND a.expires_at > clock_timestamp()
          AND p.manifest->>'taskId' = p_task_id::text
          AND p.manifest->>'attempt' = p_attempt::text
          AND p.manifest->>'siteId' = p_site_id::text
          AND p.manifest->>'profileId' = p_profile_id
          AND p.manifest->>'provider' = p_provider
          AND p.manifest->>'model' = p_model
          AND p.manifest->>'protocol' = p_protocol
          AND p.manifest->>'operation' = p_operation
          AND p.manifest->>'currency' = p_currency
          AND p.manifest->>'providerAccountRef' = p_provider_account_ref
          AND p.manifest->>'providerEventId' IS NOT DISTINCT FROM p_provider_event_id
          AND p.manifest->>'invoiceLineId' IS NOT DISTINCT FROM p_invoice_line_id
          AND p.manifest->>'evidenceType' = p_evidence_type
          AND p.manifest->>'billingPeriodStart' = p_billing_period_start::text
          AND p.manifest->>'billingPeriodEnd' = p_billing_period_end::text
          AND p.manifest->>'evidenceSourceRef' = p_evidence_source_ref
          AND (p.manifest->>'evidenceRetrievedAt')::timestamptz = p_evidence_retrieved_at
          AND p.manifest->>'inputTokens' = p_input_tokens::text
          AND p.manifest->>'outputTokens' = p_output_tokens::text
          AND p.manifest->>'cachedInputTokens' = p_cached_input_tokens::text
          AND NOT EXISTS (
            SELECT 1 FROM public.ai_provider_budget_usage_evidence_consumptions AS c
             WHERE c.proposal_id = p.proposal_id
          )
     ) THEN
    RAISE EXCEPTION USING ERRCODE = '42501',
      MESSAGE = 'A matching, unexpired, independently authenticated reviewer approval is required.';
  END IF;

  v_identity := jsonb_build_object(
    'task_id', p_task_id, 'attempt', p_attempt, 'site_id', p_site_id, 'profile_id', p_profile_id, 'provider', p_provider,
    'model', p_model, 'protocol', p_protocol, 'operation', p_operation,
    'currency', p_currency, 'provider_account_ref', p_provider_account_ref
  );

  SELECT r.* INTO v_res
    FROM public.ai_provider_budget_reservations AS r
    WHERE r.task_id = p_task_id AND r.attempt = p_attempt;
  IF NOT FOUND THEN
    RETURN QUERY SELECT NULL::uuid, false, 'missing'::text, NULL::text, false,
      NULL::text, NULL::boolean, NULL::boolean, 'No matching AI provider budget reservation exists.'::text;
    RETURN;
  END IF;

  -- Keep the established lock order: daily aggregate first, reservation second.
  PERFORM pg_advisory_xact_lock(hashtextextended(
    'ai-provider-budget-evidence:' || p_task_id::text || ':' || p_attempt::text || ':' || p_content_sha256, 0));
  PERFORM d.site_id
    FROM public.ai_provider_budget_daily AS d
    WHERE d.site_id = v_res.site_id AND d.usage_date = v_res.usage_date AND d.currency = v_res.currency
    FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'The AI provider daily budget row is missing during evidence reconciliation.';
  END IF;
  SELECT r.* INTO v_res
    FROM public.ai_provider_budget_reservations AS r
    WHERE r.task_id = p_task_id AND r.attempt = p_attempt
    FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT NULL::uuid, false, 'missing'::text, NULL::text, false,
      NULL::text, NULL::boolean, NULL::boolean, 'The reservation no longer exists.'::text;
    RETURN;
  END IF;

  -- Same reservation + digest + exact metadata is idempotent; digest reuse with changed metadata conflicts.
  SELECT e.* INTO v_digest_event
    FROM public.ai_provider_budget_usage_evidence_events AS e
    WHERE e.task_id = p_task_id AND e.attempt = p_attempt AND e.content_sha256 = p_content_sha256
    ORDER BY e.recorded_at, e.event_id LIMIT 1;
  IF FOUND THEN
    IF v_digest_event.observed_identity = v_identity AND
       v_digest_event.evidence_provider_account_ref IS NOT DISTINCT FROM p_provider_account_ref AND
       v_digest_event.provider_event_id IS NOT DISTINCT FROM p_provider_event_id AND
       v_digest_event.invoice_line_id IS NOT DISTINCT FROM p_invoice_line_id AND
       v_digest_event.evidence_type = p_evidence_type AND
       v_digest_event.billing_period_start = p_billing_period_start AND
       v_digest_event.billing_period_end = p_billing_period_end AND
       v_digest_event.evidence_source_ref = p_evidence_source_ref AND
       v_digest_event.evidence_retrieved_at = p_evidence_retrieved_at AND
       v_digest_event.input_tokens IS NOT DISTINCT FROM p_input_tokens AND
       v_digest_event.output_tokens IS NOT DISTINCT FROM p_output_tokens AND
       v_digest_event.cached_input_tokens IS NOT DISTINCT FROM p_cached_input_tokens THEN
      RETURN QUERY SELECT v_digest_event.event_id, true, v_digest_event.outcome,
        v_digest_event.reservation_result_status, true, v_digest_event.actual_estimate_micros::text,
        v_digest_event.per_task_overrun, v_digest_event.daily_overrun, v_digest_event.decision_reason;
      RETURN;
    END IF;
    v_conflict := true;
    v_mismatch_fields := array_append(v_mismatch_fields, 'content_sha256');
    v_reason := 'The same evidence digest was resubmitted with different metadata or usage counters.';
  END IF;

  -- Provider event and invoice-line references cannot be rebound to another task or changed usage.
  IF p_provider_event_id IS NOT NULL AND p_provider_account_ref IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(
      'ai-provider-event:' || p_provider || ':' || p_provider_account_ref || ':' || p_provider_event_id, 0));
    SELECT e.* INTO v_provider_event FROM public.ai_provider_budget_usage_evidence_events AS e
      WHERE e.provider = p_provider AND e.evidence_provider_account_ref = p_provider_account_ref
        AND e.provider_event_id = p_provider_event_id ORDER BY e.recorded_at, e.event_id LIMIT 1;
    IF FOUND AND (v_provider_event.task_id <> p_task_id OR v_provider_event.attempt <> p_attempt OR
      v_provider_event.observed_identity <> v_identity OR
      v_provider_event.input_tokens IS DISTINCT FROM p_input_tokens OR
      v_provider_event.output_tokens IS DISTINCT FROM p_output_tokens OR
      v_provider_event.cached_input_tokens IS DISTINCT FROM p_cached_input_tokens OR
      v_provider_event.content_sha256 <> p_content_sha256) THEN
      v_conflict := true;
      v_mismatch_fields := array_append(v_mismatch_fields, 'provider_event_id');
      v_reason := 'The provider event identifier is already associated with another task or different evidence.';
    END IF;
  END IF;
  IF p_invoice_line_id IS NOT NULL AND p_provider_account_ref IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(
      'ai-invoice-line:' || p_provider || ':' || p_provider_account_ref || ':' || p_invoice_line_id, 0));
    SELECT e.* INTO v_provider_event FROM public.ai_provider_budget_usage_evidence_events AS e
      WHERE e.provider = p_provider AND e.evidence_provider_account_ref = p_provider_account_ref
        AND e.invoice_line_id = p_invoice_line_id ORDER BY e.recorded_at, e.event_id LIMIT 1;
    IF FOUND AND (v_provider_event.task_id <> p_task_id OR v_provider_event.attempt <> p_attempt OR
      v_provider_event.observed_identity <> v_identity OR
      v_provider_event.input_tokens IS DISTINCT FROM p_input_tokens OR
      v_provider_event.output_tokens IS DISTINCT FROM p_output_tokens OR
      v_provider_event.cached_input_tokens IS DISTINCT FROM p_cached_input_tokens OR
      v_provider_event.content_sha256 <> p_content_sha256) THEN
      v_conflict := true;
      v_mismatch_fields := array_append(v_mismatch_fields, 'invoice_line_id');
      v_reason := 'The invoice-line identifier is already associated with another task or different evidence.';
    END IF;
  END IF;
  IF p_provider_event_id IS NULL AND p_invoice_line_id IS NULL THEN
    v_mismatch_fields := array_append(v_mismatch_fields, 'provider_record_reference');
  END IF;
  IF v_res.usage_date < p_billing_period_start OR v_res.usage_date > p_billing_period_end THEN
    v_mismatch_fields := array_append(v_mismatch_fields, 'billing_period');
  END IF;
  IF p_site_id IS DISTINCT FROM v_res.site_id THEN v_mismatch_fields := array_append(v_mismatch_fields, 'site_id'); END IF;
  IF p_profile_id IS DISTINCT FROM v_res.profile_id THEN v_mismatch_fields := array_append(v_mismatch_fields, 'profile_id'); END IF;
  IF p_provider IS DISTINCT FROM v_res.provider THEN v_mismatch_fields := array_append(v_mismatch_fields, 'provider'); END IF;
  IF p_model IS DISTINCT FROM v_res.model THEN v_mismatch_fields := array_append(v_mismatch_fields, 'model'); END IF;
  IF p_protocol IS DISTINCT FROM v_res.protocol THEN v_mismatch_fields := array_append(v_mismatch_fields, 'protocol'); END IF;
  IF p_operation IS DISTINCT FROM v_res.operation THEN v_mismatch_fields := array_append(v_mismatch_fields, 'operation'); END IF;
  IF p_currency IS DISTINCT FROM v_res.currency::text THEN v_mismatch_fields := array_append(v_mismatch_fields, 'currency'); END IF;
  IF v_res.provider_account_ref IS NULL OR p_provider_account_ref IS DISTINCT FROM v_res.provider_account_ref THEN
    v_mismatch_fields := array_append(v_mismatch_fields, 'provider_account_ref');
  END IF;
  IF p_input_tokens IS NULL OR p_output_tokens IS NULL OR p_cached_input_tokens IS NULL THEN
    v_mismatch_fields := array_append(v_mismatch_fields, 'usage_counters');
  ELSIF p_cached_input_tokens > p_input_tokens THEN
    v_mismatch_fields := array_append(v_mismatch_fields, 'cached_input_tokens');
  ELSE
    v_usage_complete := true;
  END IF;
  v_pricing_complete := v_res.pricing_version IS NOT NULL AND v_res.pricing_verified_at IS NOT NULL AND
    v_res.pricing_source_url IS NOT NULL AND v_res.input_rate_micros IS NOT NULL AND
    v_res.output_rate_micros IS NOT NULL AND v_res.cached_input_rate_micros IS NOT NULL;
  IF NOT v_pricing_complete THEN
    v_mismatch_fields := array_append(v_mismatch_fields, 'pricing_snapshot');
  END IF;

  IF cardinality(v_mismatch_fields) = 0 AND v_usage_complete AND v_pricing_complete AND NOT v_conflict THEN
    v_actual :=
      ceil((p_input_tokens - p_cached_input_tokens)::numeric * v_res.input_rate_micros / 1000000) +
      ceil(p_cached_input_tokens::numeric * v_res.cached_input_rate_micros / 1000000) +
      ceil(p_output_tokens::numeric * v_res.output_rate_micros / 1000000);
    IF v_actual > 99999999999999999999999999999999999999::numeric THEN
      v_actual := NULL;
      v_usage_complete := false;
      v_mismatch_fields := array_append(v_mismatch_fields, 'estimated_cost_overflow');
    END IF;
  END IF;

  v_result_status := v_res.status;
  v_per_task_overrun := NULL;
  v_daily_overrun := NULL;
  IF v_conflict THEN
    v_outcome := 'conflict';
    v_reason := coalesce(v_reason, 'Evidence conflicts with a prior immutable evidence decision.');
  ELSIF v_res.status = 'reconciled' THEN
    IF cardinality(v_mismatch_fields) > 0 OR v_actual IS NULL THEN
      v_outcome := 'conflict';
      v_reason := 'New evidence does not exactly confirm the already reconciled reservation.';
    ELSIF v_actual = v_res.actual_cost_micros THEN
      v_outcome := 'duplicate';
      v_reason := 'The reservation is already reconciled to the same pinned-price estimate.';
      v_per_task_overrun := v_res.per_task_overrun;
    ELSE
      v_outcome := 'conflict';
      v_reason := 'New evidence produces a different estimate from the already reconciled reservation.';
    END IF;
  ELSIF cardinality(v_mismatch_fields) > 0 OR v_actual IS NULL THEN
    v_outcome := 'inconclusive';
    IF v_reason IS NULL THEN
      v_reason := 'Evidence is incomplete or does not exactly match the reservation identity and pinned pricing snapshot.';
    END IF;
  ELSE
    -- Estimate from the persisted rate snapshot; do not accept a caller-supplied cost.
    v_overrun := greatest(v_actual - v_res.reserved_cost_micros, 0);
    v_per_task_overrun := v_actual > v_res.max_cost_per_task_micros;
    UPDATE public.ai_provider_budget_daily AS d
      SET reserved_cost_micros = d.reserved_cost_micros - v_res.reserved_cost_micros,
          actual_cost_micros = d.actual_cost_micros + v_actual,
          overrun_cost_micros = d.overrun_cost_micros + v_overrun,
          updated_at = clock_timestamp()
      WHERE d.site_id = v_res.site_id AND d.usage_date = v_res.usage_date AND d.currency = v_res.currency
      RETURNING d.daily_limit_micros, d.reserved_cost_micros, d.actual_cost_micros
        INTO v_daily.daily_limit_micros, v_daily.reserved_cost_micros, v_daily.actual_cost_micros;
    IF NOT FOUND THEN
      RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'The AI provider daily aggregate disappeared during evidence reconciliation.';
    END IF;
    v_daily_overrun := v_daily.reserved_cost_micros + v_daily.actual_cost_micros > v_daily.daily_limit_micros;
    UPDATE public.ai_provider_budget_reservations AS r
      SET status = 'reconciled', actual_cost_micros = v_actual, per_task_overrun = v_per_task_overrun,
          reconciled_at = clock_timestamp(), updated_at = clock_timestamp()
      WHERE r.task_id = p_task_id AND r.attempt = p_attempt
      RETURNING r.status INTO v_result_status;
    v_outcome := 'reconciled';
    v_reason := CASE
      WHEN v_per_task_overrun THEN 'Evidence reconciled; actual estimate exceeds the per-task limit.'
      WHEN v_overrun > 0 THEN 'Evidence reconciled; actual estimate exceeds the reserved amount.'
      ELSE 'Evidence reconciled using the reservation-pinned pricing snapshot.'
    END;
  END IF;

  IF v_result_status = 'reserved' AND v_outcome IN ('inconclusive','conflict') THEN
    UPDATE public.ai_provider_budget_reservations AS r
      SET status = 'quarantined', updated_at = clock_timestamp()
      WHERE r.task_id = p_task_id AND r.attempt = p_attempt AND r.status = 'reserved'
      RETURNING r.status INTO v_result_status;
  END IF;

  -- Audit insertion and aggregate/reservation updates share this statement transaction.
  INSERT INTO public.ai_provider_budget_usage_evidence_events (
    task_id, attempt, site_id, profile_id, provider, model, protocol, operation, currency,
    provider_account_ref, evidence_provider_account_ref, provider_event_id, invoice_line_id, evidence_type,
    billing_period_start, billing_period_end, evidence_source_ref, evidence_retrieved_at, content_sha256,
    observed_identity, reservation_prior_status, reservation_result_status,
    pricing_profile_id, pricing_version, pricing_currency, pricing_verified_at, pricing_source_url,
    input_rate_micros, output_rate_micros, cached_input_rate_micros,
    input_tokens, output_tokens, cached_input_tokens, actual_estimate_micros,
    per_task_overrun, daily_overrun, mismatch_fields, outcome, decision_reason, actor_id, verifier_id
  ) VALUES (
    v_res.task_id, v_res.attempt, v_res.site_id, v_res.profile_id, v_res.provider, v_res.model, v_res.protocol,
    v_res.operation, v_res.currency, v_res.provider_account_ref, p_provider_account_ref, p_provider_event_id,
    p_invoice_line_id, p_evidence_type, p_billing_period_start, p_billing_period_end, p_evidence_source_ref,
    p_evidence_retrieved_at, p_content_sha256, v_identity, v_res.status, v_result_status,
    CASE WHEN v_res.pricing_version IS NULL THEN NULL ELSE v_res.profile_id END,
    v_res.pricing_version, CASE WHEN v_res.pricing_version IS NULL THEN NULL ELSE v_res.currency END,
    v_res.pricing_verified_at, v_res.pricing_source_url, v_res.input_rate_micros, v_res.output_rate_micros,
    v_res.cached_input_rate_micros, p_input_tokens, p_output_tokens, p_cached_input_tokens, v_actual,
    v_per_task_overrun, v_daily_overrun, v_mismatch_fields, v_outcome, v_reason, v_actor, v_verifier
  ) RETURNING * INTO v_event;

  RETURN QUERY SELECT v_event.event_id, true, v_outcome, v_result_status, false,
    v_actual::text, v_per_task_overrun, v_daily_overrun, v_reason;
END;
$function$;

-- No application role or PUBLIC caller can invoke this operator mutation function by default.
-- Provision a dedicated operator role/login separately, then grant EXECUTE after reviewing that deployment's role membership.
REVOKE ALL ON FUNCTION public.reconcile_ai_provider_budget_usage_evidence(
  uuid, integer, uuid, text, text, text, text, text, text, text, text, text, text, date, date, text, timestamptz, text, bigint, bigint, bigint
) FROM PUBLIC;
