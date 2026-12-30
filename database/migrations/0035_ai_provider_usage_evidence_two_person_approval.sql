-- Two-principal approval and one-time consumption for late provider usage evidence.
-- The submitter and reviewer are authenticated PostgreSQL session_user principals.
-- No login, group role, password, membership, or EXECUTE grant is provisioned here.

CREATE TABLE public.ai_provider_budget_usage_evidence_proposals (
  proposal_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id uuid NOT NULL,
  attempt integer NOT NULL CHECK (attempt BETWEEN 1 AND 1000),
  content_sha256 char(64) NOT NULL CHECK (content_sha256 ~ '^[0-9a-f]{64}$'),
  manifest jsonb NOT NULL CHECK (jsonb_typeof(manifest) = 'object'),
  submitter_id text NOT NULL CHECK (length(submitter_id) BETWEEN 1 AND 128),
  submitted_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX ai_provider_budget_usage_evidence_proposal_task_idx
  ON public.ai_provider_budget_usage_evidence_proposals(task_id, attempt, submitted_at DESC);

CREATE TABLE public.ai_provider_budget_usage_evidence_approvals (
  approval_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  proposal_id uuid NOT NULL UNIQUE
    REFERENCES public.ai_provider_budget_usage_evidence_proposals(proposal_id) ON DELETE RESTRICT,
  content_sha256 char(64) NOT NULL CHECK (content_sha256 ~ '^[0-9a-f]{64}$'),
  manifest jsonb NOT NULL CHECK (jsonb_typeof(manifest) = 'object'),
  reviewer_id text NOT NULL CHECK (length(reviewer_id) BETWEEN 1 AND 128),
  approved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL,
  CHECK (expires_at > approved_at),
  CHECK (expires_at <= approved_at + interval '30 minutes')
);

CREATE INDEX ai_provider_budget_usage_evidence_approval_expiry_idx
  ON public.ai_provider_budget_usage_evidence_approvals(expires_at);

CREATE TABLE public.ai_provider_budget_usage_evidence_consumptions (
  proposal_id uuid PRIMARY KEY
    REFERENCES public.ai_provider_budget_usage_evidence_proposals(proposal_id) ON DELETE RESTRICT,
  approval_id uuid NOT NULL UNIQUE
    REFERENCES public.ai_provider_budget_usage_evidence_approvals(approval_id) ON DELETE RESTRICT,
  event_id uuid,
  outcome text NOT NULL CHECK (outcome IN ('inconclusive','reconciled','duplicate','conflict','missing')),
  decision jsonb NOT NULL CHECK (jsonb_typeof(decision) = 'object'),
  submitter_id text NOT NULL CHECK (length(submitter_id) BETWEEN 1 AND 128),
  reviewer_id text NOT NULL CHECK (length(reviewer_id) BETWEEN 1 AND 128),
  consumed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (submitter_id <> reviewer_id)
);

-- A claim is created only by the executor-only apply wrapper immediately before
-- the inner decision call, in the same transaction. This prevents an accidentally
-- broadened EXECUTE grant on the inner function from bypassing the one-time wrapper.
CREATE TABLE public.ai_provider_budget_usage_evidence_application_claims (
  proposal_id uuid PRIMARY KEY
    REFERENCES public.ai_provider_budget_usage_evidence_proposals(proposal_id) ON DELETE RESTRICT,
  approval_id uuid NOT NULL UNIQUE
    REFERENCES public.ai_provider_budget_usage_evidence_approvals(approval_id) ON DELETE RESTRICT,
  submitter_id text NOT NULL CHECK (length(submitter_id) BETWEEN 1 AND 128),
  reviewer_id text NOT NULL CHECK (length(reviewer_id) BETWEEN 1 AND 128),
  claimed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (submitter_id <> reviewer_id)
);

CREATE INDEX ai_provider_budget_usage_evidence_consumed_event_idx
  ON public.ai_provider_budget_usage_evidence_consumptions(event_id)
  WHERE event_id IS NOT NULL;

-- Reuse the established append-only trigger; proposals, approvals, and consumption
-- receipts are immutable evidence just like the final decision event.
CREATE TRIGGER ai_provider_budget_usage_evidence_proposal_append_only
  BEFORE UPDATE OR DELETE ON public.ai_provider_budget_usage_evidence_proposals
  FOR EACH ROW EXECUTE FUNCTION public.reject_ai_provider_budget_usage_evidence_mutation();

CREATE TRIGGER ai_provider_budget_usage_evidence_approval_append_only
  BEFORE UPDATE OR DELETE ON public.ai_provider_budget_usage_evidence_approvals
  FOR EACH ROW EXECUTE FUNCTION public.reject_ai_provider_budget_usage_evidence_mutation();

CREATE TRIGGER ai_provider_budget_usage_evidence_consumption_append_only
  BEFORE UPDATE OR DELETE ON public.ai_provider_budget_usage_evidence_consumptions
  FOR EACH ROW EXECUTE FUNCTION public.reject_ai_provider_budget_usage_evidence_mutation();

CREATE TRIGGER ai_provider_budget_usage_evidence_claim_append_only
  BEFORE UPDATE OR DELETE ON public.ai_provider_budget_usage_evidence_application_claims
  FOR EACH ROW EXECUTE FUNCTION public.reject_ai_provider_budget_usage_evidence_mutation();

REVOKE ALL ON public.ai_provider_budget_usage_evidence_proposals FROM PUBLIC;
REVOKE ALL ON public.ai_provider_budget_usage_evidence_approvals FROM PUBLIC;
REVOKE ALL ON public.ai_provider_budget_usage_evidence_consumptions FROM PUBLIC;
REVOKE ALL ON public.ai_provider_budget_usage_evidence_application_claims FROM PUBLIC;

CREATE FUNCTION public.submit_ai_provider_budget_usage_evidence(
  p_manifest jsonb,
  p_content_sha256 text
)
RETURNS TABLE(proposal_id uuid, task_id uuid, attempt integer, submitter_id text, submitted_at timestamptz)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_keys text[];
  v_task_id uuid;
  v_attempt integer;
  v_actor text := session_user::text;
  v_proposal public.ai_provider_budget_usage_evidence_proposals%ROWTYPE;
BEGIN
  IF to_regrole('ai_usage_reconciliation_executor') IS NULL OR
     to_regrole('ai_usage_reconciliation_reviewer') IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '42501',
      MESSAGE = 'The separate reconciliation executor and reviewer groups must be provisioned.';
  END IF;
  IF NOT pg_has_role(session_user, 'ai_usage_reconciliation_executor', 'MEMBER') OR
     pg_has_role(session_user, 'ai_usage_reconciliation_reviewer', 'MEMBER') OR
     NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = v_actor AND rolcanlogin AND
       NOT rolsuper AND NOT rolbypassrls AND NOT rolcreaterole AND NOT rolcreatedb) THEN
    RAISE EXCEPTION USING ERRCODE = '42501',
      MESSAGE = 'A non-privileged, submitter-only reconciliation login is required.';
  END IF;

  IF p_manifest IS NULL OR jsonb_typeof(p_manifest) <> 'object' OR
     p_content_sha256 IS NULL OR p_content_sha256 !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Invalid AI provider evidence proposal.';
  END IF;

  SELECT array_agg(key ORDER BY key) INTO v_keys
    FROM jsonb_object_keys(p_manifest) AS keys(key);
  IF v_keys IS DISTINCT FROM ARRAY[
    'attempt','billingPeriodEnd','billingPeriodStart','cachedInputTokens','currency',
    'evidenceFile','evidenceRetrievedAt','evidenceSourceRef','evidenceType','inputTokens',
    'invoiceLineId','model','operation','outputTokens','profileId','protocol','provider',
    'providerAccountRef','providerEventId','siteId','taskId'
  ]::text[] OR
     EXISTS (
       SELECT 1 FROM unnest(ARRAY[
         'taskId','attempt','siteId','profileId','provider','model','protocol','operation','currency',
         'providerAccountRef','evidenceType','billingPeriodStart','billingPeriodEnd','evidenceSourceRef',
         'evidenceRetrievedAt','evidenceFile','inputTokens','outputTokens','cachedInputTokens'
       ]::text[]) AS required(key)
       WHERE p_manifest->>required.key IS NULL
     ) OR
     p_manifest->>'taskId' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' OR
     p_manifest->>'siteId' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' OR
     p_manifest->>'attempt' !~ '^[1-9][0-9]{0,3}$' OR
     (p_manifest->>'attempt')::integer > 1000 OR
     p_manifest->>'profileId' !~ '^[a-z][a-z0-9-]{0,62}$' OR
     p_manifest->>'provider' ~ '[[:cntrl:]]' OR length(p_manifest->>'provider') NOT BETWEEN 1 AND 200 OR
     p_manifest->>'model' ~ '[[:cntrl:]]' OR
       length(p_manifest->>'model') NOT BETWEEN 1 AND 200 OR
       p_manifest->>'model' <> btrim(p_manifest->>'model') OR
     p_manifest->>'protocol' !~ '^[a-z][a-z0-9._-]{0,199}$' OR
     p_manifest->>'providerAccountRef' !~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$' OR
     (p_manifest->>'providerEventId' IS NULL AND p_manifest->>'invoiceLineId' IS NULL) OR
     (p_manifest->>'providerEventId' IS NOT NULL AND
       p_manifest->>'providerEventId' !~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$') OR
     (p_manifest->>'invoiceLineId' IS NOT NULL AND
       p_manifest->>'invoiceLineId' !~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$') OR
     p_manifest->>'currency' !~ '^[A-Z]{3}$' OR
     p_manifest->>'operation' NOT IN ('page_draft','content_assist','seo','translate') OR
     p_manifest->>'evidenceType' NOT IN ('provider_usage_export','provider_invoice_usage_detail') OR
     length(p_manifest->>'evidenceSourceRef') > 2048 OR
     p_manifest->>'evidenceSourceRef' <> btrim(p_manifest->>'evidenceSourceRef') OR
     NOT (p_manifest->>'evidenceSourceRef' ~ '^https://[^/@[:space:]?#]+(/[^[:space:]?#]*)?$' OR
          p_manifest->>'evidenceSourceRef' ~ '^evidence://[A-Za-z0-9][A-Za-z0-9._:-]{0,191}$') OR
     p_manifest->>'evidenceFile' IS NULL OR
     length(p_manifest->>'evidenceFile') > 512 OR
     p_manifest->>'evidenceFile' !~ '^[A-Za-z0-9][A-Za-z0-9._/-]*$' OR
     strpos(p_manifest->>'evidenceFile', '//') > 0 OR
     EXISTS (
       SELECT 1 FROM unnest(string_to_array(p_manifest->>'evidenceFile', '/')) AS path_segment(segment)
       WHERE segment IN ('', '.', '..')
     ) OR
     p_manifest->>'billingPeriodStart' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' OR
     p_manifest->>'billingPeriodEnd' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' OR
     (p_manifest->>'billingPeriodEnd')::date < (p_manifest->>'billingPeriodStart')::date OR
     p_manifest->>'evidenceRetrievedAt' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z$' OR
     (p_manifest->>'evidenceRetrievedAt')::timestamptz > clock_timestamp() OR
     p_manifest->>'inputTokens' !~ '^(0|[1-9][0-9]{0,15})$' OR
     p_manifest->>'outputTokens' !~ '^(0|[1-9][0-9]{0,15})$' OR
     p_manifest->>'cachedInputTokens' !~ '^(0|[1-9][0-9]{0,15})$' OR
     (p_manifest->>'cachedInputTokens')::numeric > (p_manifest->>'inputTokens')::numeric THEN
    RAISE EXCEPTION USING ERRCODE = '22023',
      MESSAGE = 'The provider evidence proposal manifest is not exact or well formed.';
  END IF;

  v_task_id := (p_manifest->>'taskId')::uuid;
  v_attempt := (p_manifest->>'attempt')::integer;

  INSERT INTO public.ai_provider_budget_usage_evidence_proposals(
    task_id, attempt, content_sha256, manifest, submitter_id
  ) VALUES (
    v_task_id, v_attempt, p_content_sha256, p_manifest, v_actor
  ) RETURNING * INTO v_proposal;

  RETURN QUERY SELECT v_proposal.proposal_id, v_proposal.task_id,
    v_proposal.attempt, v_proposal.submitter_id, v_proposal.submitted_at;
END;
$function$;

CREATE FUNCTION public.approve_ai_provider_budget_usage_evidence(
  p_proposal_id uuid,
  p_manifest jsonb,
  p_content_sha256 text
)
RETURNS TABLE(approval_id uuid, proposal_id uuid, reviewer_id text, approved_at timestamptz, expires_at timestamptz)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_proposal public.ai_provider_budget_usage_evidence_proposals%ROWTYPE;
  v_existing public.ai_provider_budget_usage_evidence_approvals%ROWTYPE;
  v_approval public.ai_provider_budget_usage_evidence_approvals%ROWTYPE;
  v_reviewer text := session_user::text;
  v_approved_at timestamptz;
BEGIN
  IF to_regrole('ai_usage_reconciliation_executor') IS NULL OR
     to_regrole('ai_usage_reconciliation_reviewer') IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '42501',
      MESSAGE = 'The separate reconciliation executor and reviewer groups must be provisioned.';
  END IF;
  IF NOT pg_has_role(session_user, 'ai_usage_reconciliation_reviewer', 'MEMBER') OR
     pg_has_role(session_user, 'ai_usage_reconciliation_executor', 'MEMBER') OR
     NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = v_reviewer AND rolcanlogin AND
       NOT rolsuper AND NOT rolbypassrls AND NOT rolcreaterole AND NOT rolcreatedb) THEN
    RAISE EXCEPTION USING ERRCODE = '42501',
      MESSAGE = 'A non-privileged, reviewer-only reconciliation login is required.';
  END IF;

  SELECT p.* INTO v_proposal
    FROM public.ai_provider_budget_usage_evidence_proposals AS p
    WHERE p.proposal_id = p_proposal_id
    FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'The provider evidence proposal does not exist.';
  END IF;
  IF v_proposal.submitter_id = v_reviewer THEN
    RAISE EXCEPTION USING ERRCODE = '42501',
      MESSAGE = 'The evidence submitter cannot approve their own proposal.';
  END IF;
  IF p_manifest IS DISTINCT FROM v_proposal.manifest OR
     p_content_sha256 IS DISTINCT FROM v_proposal.content_sha256::text THEN
    RAISE EXCEPTION USING ERRCODE = '22023',
      MESSAGE = 'Reviewer evidence does not exactly match the submitted manifest and artifact digest.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.ai_provider_budget_usage_evidence_consumptions AS c
    WHERE c.proposal_id = p_proposal_id
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'The provider evidence proposal was already consumed.';
  END IF;

  SELECT a.* INTO v_existing
    FROM public.ai_provider_budget_usage_evidence_approvals AS a
    WHERE a.proposal_id = p_proposal_id;
  IF FOUND THEN
    IF v_existing.reviewer_id <> v_reviewer OR
       v_existing.manifest IS DISTINCT FROM p_manifest OR
       v_existing.content_sha256 <> p_content_sha256 THEN
      RAISE EXCEPTION USING ERRCODE = '23505',
        MESSAGE = 'The proposal already has a different immutable reviewer approval.';
    END IF;
    RETURN QUERY SELECT v_existing.approval_id, v_existing.proposal_id,
      v_existing.reviewer_id, v_existing.approved_at, v_existing.expires_at;
    RETURN;
  END IF;

  v_approved_at := clock_timestamp();
  INSERT INTO public.ai_provider_budget_usage_evidence_approvals(
    proposal_id, content_sha256, manifest, reviewer_id, approved_at, expires_at
  ) VALUES (
    p_proposal_id, p_content_sha256, p_manifest, v_reviewer,
    v_approved_at, v_approved_at + interval '30 minutes'
  ) RETURNING * INTO v_approval;

  RETURN QUERY SELECT v_approval.approval_id, v_approval.proposal_id,
    v_approval.reviewer_id, v_approval.approved_at, v_approval.expires_at;
END;
$function$;

CREATE FUNCTION public.apply_ai_provider_budget_usage_evidence_approval(
  p_proposal_id uuid,
  p_confirm_task_id uuid,
  p_confirm_attempt integer
)
RETURNS TABLE(
  proposal_id uuid,
  submitter_id text,
  reviewer_id text,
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
  v_proposal public.ai_provider_budget_usage_evidence_proposals%ROWTYPE;
  v_approval public.ai_provider_budget_usage_evidence_approvals%ROWTYPE;
  v_consumed public.ai_provider_budget_usage_evidence_consumptions%ROWTYPE;
  v_decision record;
  v_reviewer_guc text := 'virgoscorpio_hub.ai_usage_evidence_reviewer';
BEGIN
  IF to_regrole('ai_usage_reconciliation_executor') IS NULL OR
     to_regrole('ai_usage_reconciliation_reviewer') IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '42501',
      MESSAGE = 'The separate reconciliation executor and reviewer groups must be provisioned.';
  END IF;
  IF NOT pg_has_role(session_user, 'ai_usage_reconciliation_executor', 'MEMBER') OR
     pg_has_role(session_user, 'ai_usage_reconciliation_reviewer', 'MEMBER') OR
     NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = session_user::text AND rolcanlogin AND
       NOT rolsuper AND NOT rolbypassrls AND NOT rolcreaterole AND NOT rolcreatedb) THEN
    RAISE EXCEPTION USING ERRCODE = '42501',
      MESSAGE = 'A non-privileged, submitter-only reconciliation login is required.';
  END IF;
  IF p_proposal_id IS NULL OR p_confirm_task_id IS NULL OR
     p_confirm_attempt IS NULL OR p_confirm_attempt NOT BETWEEN 1 AND 1000 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'An exact proposal/task/attempt confirmation is required.';
  END IF;

  SELECT p.* INTO v_proposal
    FROM public.ai_provider_budget_usage_evidence_proposals AS p
    WHERE p.proposal_id = p_proposal_id
    FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'The provider evidence proposal does not exist.';
  END IF;
  IF v_proposal.task_id <> p_confirm_task_id OR v_proposal.attempt <> p_confirm_attempt THEN
    RAISE EXCEPTION USING ERRCODE = '22023',
      MESSAGE = 'The explicit task/attempt confirmation does not match the proposal.';
  END IF;
  IF v_proposal.submitter_id <> session_user::text THEN
    RAISE EXCEPTION USING ERRCODE = '42501',
      MESSAGE = 'Only the original evidence submitter may consume the approved proposal.';
  END IF;

  SELECT c.* INTO v_consumed
    FROM public.ai_provider_budget_usage_evidence_consumptions AS c
    WHERE c.proposal_id = p_proposal_id;
  IF FOUND THEN
    RETURN QUERY SELECT p_proposal_id, v_consumed.submitter_id, v_consumed.reviewer_id,
      (v_consumed.decision->>'event_id')::uuid,
      (v_consumed.decision->>'reservation_found')::boolean,
      v_consumed.decision->>'outcome',
      v_consumed.decision->>'reservation_status',
      (v_consumed.decision->>'duplicate')::boolean,
      v_consumed.decision->>'estimated_cost_micros',
      (v_consumed.decision->>'per_task_overrun')::boolean,
      (v_consumed.decision->>'daily_overrun')::boolean,
      v_consumed.decision->>'reason';
    RETURN;
  END IF;

  SELECT a.* INTO v_approval
    FROM public.ai_provider_budget_usage_evidence_approvals AS a
    WHERE a.proposal_id = p_proposal_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = '42501',
      MESSAGE = 'A matching, unexpired, independently authenticated reviewer approval is required.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = v_approval.reviewer_id) OR
     v_approval.reviewer_id = v_proposal.submitter_id OR
     v_approval.manifest IS DISTINCT FROM v_proposal.manifest OR
     v_approval.content_sha256 <> v_proposal.content_sha256 OR
     v_approval.expires_at <= clock_timestamp() THEN
    RAISE EXCEPTION USING ERRCODE = '42501',
      MESSAGE = 'A matching, unexpired, independently authenticated reviewer approval is required.';
  END IF;
  IF NOT pg_has_role(v_approval.reviewer_id::name, 'ai_usage_reconciliation_reviewer', 'MEMBER') OR
     pg_has_role(v_approval.reviewer_id::name, 'ai_usage_reconciliation_executor', 'MEMBER') OR
     NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = v_approval.reviewer_id AND rolcanlogin AND
       NOT rolsuper AND NOT rolbypassrls AND NOT rolcreaterole AND NOT rolcreatedb) THEN
    RAISE EXCEPTION USING ERRCODE = '42501',
      MESSAGE = 'The approved reviewer principal no longer has the isolated reviewer role.';
  END IF;

  -- The immutable claim is inserted by this executor-only wrapper in the
  -- same transaction as the decision. The inner function requires it, so a
  -- direct core-function call cannot bypass one-time application.
  INSERT INTO public.ai_provider_budget_usage_evidence_application_claims(
    proposal_id, approval_id, submitter_id, reviewer_id
  ) VALUES (
    v_proposal.proposal_id, v_approval.approval_id,
    v_proposal.submitter_id, v_approval.reviewer_id
  );

  PERFORM set_config(v_reviewer_guc, v_approval.reviewer_id, true);
  SELECT * INTO v_decision
    FROM public.reconcile_ai_provider_budget_usage_evidence(
      (v_proposal.manifest->>'taskId')::uuid,
      (v_proposal.manifest->>'attempt')::integer,
      (v_proposal.manifest->>'siteId')::uuid,
      v_proposal.manifest->>'profileId',
      v_proposal.manifest->>'provider',
      v_proposal.manifest->>'model',
      v_proposal.manifest->>'protocol',
      v_proposal.manifest->>'operation',
      v_proposal.manifest->>'currency',
      v_proposal.manifest->>'providerAccountRef',
      v_proposal.manifest->>'providerEventId',
      v_proposal.manifest->>'invoiceLineId',
      v_proposal.manifest->>'evidenceType',
      (v_proposal.manifest->>'billingPeriodStart')::date,
      (v_proposal.manifest->>'billingPeriodEnd')::date,
      v_proposal.manifest->>'evidenceSourceRef',
      (v_proposal.manifest->>'evidenceRetrievedAt')::timestamptz,
      v_proposal.content_sha256,
      (v_proposal.manifest->>'inputTokens')::bigint,
      (v_proposal.manifest->>'outputTokens')::bigint,
      (v_proposal.manifest->>'cachedInputTokens')::bigint
    );
  PERFORM set_config(v_reviewer_guc, '', true);

  INSERT INTO public.ai_provider_budget_usage_evidence_consumptions(
    proposal_id, approval_id, event_id, outcome, decision, submitter_id, reviewer_id
  ) VALUES (
    v_proposal.proposal_id, v_approval.approval_id, v_decision.event_id,
    v_decision.outcome, to_jsonb(v_decision), v_proposal.submitter_id, v_approval.reviewer_id
  ) RETURNING * INTO v_consumed;

  RETURN QUERY SELECT v_proposal.proposal_id, v_proposal.submitter_id, v_approval.reviewer_id,
    v_decision.event_id, v_decision.reservation_found, v_decision.outcome,
    v_decision.reservation_status, v_decision.duplicate, v_decision.estimated_cost_micros,
    v_decision.per_task_overrun, v_decision.daily_overrun, v_decision.reason;
END;
$function$;

REVOKE ALL ON FUNCTION public.submit_ai_provider_budget_usage_evidence(jsonb, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.approve_ai_provider_budget_usage_evidence(uuid, jsonb, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.apply_ai_provider_budget_usage_evidence_approval(uuid, uuid, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.reconcile_ai_provider_budget_usage_evidence(
  uuid, integer, uuid, text, text, text, text, text, text, text, text, text, text, date, date,
  text, timestamptz, text, bigint, bigint, bigint
) FROM PUBLIC;

-- A DBA grants submit/apply only to the executor group and approve only to the reviewer group.
-- Never grant table DML, direct access to the inner reconciliation function, or role membership across both groups.
