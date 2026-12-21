-- Database-authorized, audited pause/resume control for dedicated AI task workers.
-- A new installation starts paused; operator credentials are provisioned separately.
CREATE TABLE IF NOT EXISTS public.ai_task_worker_control (
  control_id smallint PRIMARY KEY CHECK (control_id = 1),
  paused boolean NOT NULL DEFAULT true,
  reason text NOT NULL DEFAULT 'initially paused' CHECK (length(reason) BETWEEN 1 AND 500),
  updated_by text NOT NULL DEFAULT session_user CHECK (length(updated_by) BETWEEN 1 AND 128),
  updated_at timestamptz NOT NULL DEFAULT now(),
  revision bigint NOT NULL DEFAULT 0 CHECK (revision >= 0)
);

INSERT INTO public.ai_task_worker_control(control_id, paused, reason, updated_by, revision)
VALUES (1, true, 'initially paused', session_user, 0)
ON CONFLICT (control_id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.ai_task_worker_control_events (
  event_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  paused boolean NOT NULL,
  reason text NOT NULL CHECK (length(reason) BETWEEN 1 AND 500),
  operator_id text NOT NULL CHECK (length(operator_id) BETWEEN 1 AND 128),
  revision bigint NOT NULL CHECK (revision > 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ai_task_worker_control_events_created_idx
  ON public.ai_task_worker_control_events(created_at DESC, event_id);

-- Worker/application sessions may observe the state but cannot change it.
REVOKE ALL ON public.ai_task_worker_control FROM PUBLIC;
GRANT SELECT ON public.ai_task_worker_control TO PUBLIC;
REVOKE ALL ON public.ai_task_worker_control_events FROM PUBLIC;

-- A SECURITY DEFINER function is the only supported operator write path.
-- Its owner is the trusted migration/DB-owner role; EXECUTE is granted only
-- to the deployment's dedicated operator role after provisioning.
CREATE OR REPLACE FUNCTION public.set_ai_task_worker_paused(p_paused boolean, p_reason text)
RETURNS TABLE (
  paused boolean,
  reason text,
  updated_by text,
  updated_at timestamptz,
  revision bigint,
  changed boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_previous_paused boolean;
  v_operator text := session_user;
  v_reason text := btrim(p_reason);
  v_revision bigint;
  v_changed boolean;
BEGIN
  IF p_paused IS NULL OR v_reason IS NULL OR length(v_reason) < 1 OR
     length(v_reason) > 500 OR v_reason ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Invalid AI worker control action.';
  END IF;
  IF v_operator IS NULL OR length(v_operator) < 1 OR length(v_operator) > 128 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Invalid authenticated operator identity.';
  END IF;

  PERFORM pg_advisory_xact_lock(57493100, 2);
  SELECT c.paused, c.revision
    INTO v_previous_paused, v_revision
    FROM public.ai_task_worker_control AS c
    WHERE c.control_id = 1
    FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'AI worker control state is unavailable.';
  END IF;

  v_changed := v_previous_paused IS DISTINCT FROM p_paused;
  v_revision := v_revision + 1;
  UPDATE public.ai_task_worker_control AS c
    SET paused = p_paused, reason = v_reason, updated_by = v_operator,
        updated_at = now(), revision = v_revision
    WHERE c.control_id = 1;
  INSERT INTO public.ai_task_worker_control_events(paused, reason, operator_id, revision)
    VALUES (p_paused, v_reason, v_operator, v_revision);

  RETURN QUERY
    SELECT c.paused, c.reason, c.updated_by, c.updated_at, c.revision, v_changed
    FROM public.ai_task_worker_control AS c
    WHERE c.control_id = 1;
END;
$$;

REVOKE ALL ON FUNCTION public.set_ai_task_worker_paused(boolean, text) FROM PUBLIC;
