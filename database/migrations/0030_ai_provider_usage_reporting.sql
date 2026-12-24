ALTER TABLE ai_run_audit
  ADD COLUMN IF NOT EXISTS request_id uuid,
  ADD COLUMN IF NOT EXISTS task_id uuid REFERENCES ai_tasks(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS attempt integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS provider_outcome text NOT NULL DEFAULT 'unknown',
  ADD COLUMN IF NOT EXISTS profile_id text,
  ADD COLUMN IF NOT EXISTS protocol text,
  ADD COLUMN IF NOT EXISTS usage_reported boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS reported_input_tokens bigint,
  ADD COLUMN IF NOT EXISTS reported_output_tokens bigint,
  ADD COLUMN IF NOT EXISTS reported_total_tokens bigint,
  ADD COLUMN IF NOT EXISTS reported_cached_input_tokens bigint,
  ADD COLUMN IF NOT EXISTS reported_reasoning_tokens bigint,
  ADD COLUMN IF NOT EXISTS reported_tool_use_tokens bigint;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ai_run_audit_attempt_positive'
  ) THEN
    ALTER TABLE ai_run_audit
      ADD CONSTRAINT ai_run_audit_attempt_positive CHECK (attempt >= 1);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ai_run_audit_provider_outcome_valid'
  ) THEN
    ALTER TABLE ai_run_audit
      ADD CONSTRAINT ai_run_audit_provider_outcome_valid CHECK (provider_outcome IN ('unknown', 'succeeded'));
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ai_run_audit_reported_tokens_nonnegative'
  ) THEN
    ALTER TABLE ai_run_audit
      ADD CONSTRAINT ai_run_audit_reported_tokens_nonnegative CHECK (
        (reported_input_tokens IS NULL OR reported_input_tokens >= 0) AND
        (reported_output_tokens IS NULL OR reported_output_tokens >= 0) AND
        (reported_total_tokens IS NULL OR reported_total_tokens >= 0) AND
        (reported_cached_input_tokens IS NULL OR reported_cached_input_tokens >= 0) AND
        (reported_reasoning_tokens IS NULL OR reported_reasoning_tokens >= 0) AND
        (reported_tool_use_tokens IS NULL OR reported_tool_use_tokens >= 0)
      );
  END IF;
END
$$;

CREATE UNIQUE INDEX IF NOT EXISTS ai_run_audit_task_attempt_uidx
  ON ai_run_audit(task_id, attempt)
  WHERE task_id IS NOT NULL;

ALTER TABLE ai_usage_daily
  ADD COLUMN IF NOT EXISTS reported_input_tokens bigint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS reported_output_tokens bigint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS reported_total_tokens bigint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS reported_cached_input_tokens bigint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS reported_reasoning_tokens bigint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS reported_tool_use_tokens bigint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS usage_reported_calls bigint NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ai_usage_daily_reported_tokens_nonnegative'
  ) THEN
    ALTER TABLE ai_usage_daily
      ADD CONSTRAINT ai_usage_daily_reported_tokens_nonnegative CHECK (
        reported_input_tokens >= 0 AND
        reported_output_tokens >= 0 AND
        reported_total_tokens >= 0 AND
        reported_cached_input_tokens >= 0 AND
        reported_reasoning_tokens >= 0 AND
        reported_tool_use_tokens >= 0 AND
        usage_reported_calls >= 0
      );
  END IF;
END
$$;
