-- Forward-only. Adds provider-reported-usage cost estimates; no values are inferred.
-- Cost is calculated only when deployment-owned, recently verified pricing and
-- complete provider-reported input/output token counts are both available.
-- Per-execution rows retain the exact applied rates and HTTPS evidence URL.

ALTER TABLE ai_run_audit
  ADD COLUMN IF NOT EXISTS estimated_cost_micros numeric(38,0),
  ADD COLUMN IF NOT EXISTS cost_currency char(3),
  ADD COLUMN IF NOT EXISTS pricing_profile_id text,
  ADD COLUMN IF NOT EXISTS pricing_verified_at date,
  ADD COLUMN IF NOT EXISTS pricing_source_url text,
  ADD COLUMN IF NOT EXISTS pricing_input_rate_micros numeric(38,0),
  ADD COLUMN IF NOT EXISTS pricing_output_rate_micros numeric(38,0),
  ADD COLUMN IF NOT EXISTS pricing_cached_input_rate_micros numeric(38,0);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ai_run_audit_estimated_cost_valid'
  ) THEN
    ALTER TABLE ai_run_audit
      ADD CONSTRAINT ai_run_audit_estimated_cost_valid CHECK (
        (estimated_cost_micros IS NULL AND cost_currency IS NULL AND
         pricing_profile_id IS NULL AND pricing_verified_at IS NULL AND
         pricing_source_url IS NULL AND pricing_input_rate_micros IS NULL AND
         pricing_output_rate_micros IS NULL AND pricing_cached_input_rate_micros IS NULL) OR
        (estimated_cost_micros IS NOT NULL AND estimated_cost_micros >= 0 AND
         cost_currency ~ '^[A-Z]{3}$' AND
         pricing_profile_id IS NOT NULL AND length(pricing_profile_id) BETWEEN 1 AND 80 AND
         pricing_verified_at IS NOT NULL AND pricing_source_url LIKE 'https://%' AND
         pricing_input_rate_micros IS NOT NULL AND pricing_input_rate_micros >= 0 AND
         pricing_output_rate_micros IS NOT NULL AND pricing_output_rate_micros >= 0 AND
         pricing_cached_input_rate_micros IS NOT NULL AND pricing_cached_input_rate_micros >= 0)
      );
  END IF;
END
$$;

CREATE TABLE IF NOT EXISTS ai_usage_cost_daily (
  site_id uuid NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  usage_date date NOT NULL,
  currency char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  estimated_cost_micros numeric(38,0) NOT NULL DEFAULT 0 CHECK (estimated_cost_micros >= 0),
  estimated_cost_calls bigint NOT NULL DEFAULT 0 CHECK (estimated_cost_calls >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (site_id, usage_date, currency)
);

CREATE INDEX IF NOT EXISTS ai_usage_cost_daily_date_idx
  ON ai_usage_cost_daily(usage_date DESC, site_id);
