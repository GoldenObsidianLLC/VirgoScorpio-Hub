-- Pin the exact deployment-owned price schedule and provider account scope used at dispatch.
-- Historical reservations remain NULL in these columns and are not retroactively attributable.

ALTER TABLE public.ai_provider_budget_reservations
  ADD COLUMN provider_account_ref text,
  ADD COLUMN pricing_version smallint,
  ADD COLUMN pricing_verified_at date,
  ADD COLUMN pricing_source_url text,
  ADD COLUMN input_rate_micros numeric(38,0),
  ADD COLUMN output_rate_micros numeric(38,0),
  ADD COLUMN cached_input_rate_micros numeric(38,0);

ALTER TABLE public.ai_provider_budget_reservations
  ADD CONSTRAINT ai_provider_budget_reservations_account_ref_check
    CHECK (provider_account_ref IS NULL OR provider_account_ref ~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$'),
  ADD CONSTRAINT ai_provider_budget_reservations_pricing_snapshot_check
    CHECK (
      (pricing_version IS NULL AND pricing_verified_at IS NULL AND pricing_source_url IS NULL AND
       input_rate_micros IS NULL AND output_rate_micros IS NULL AND cached_input_rate_micros IS NULL)
      OR
      (pricing_version IS NOT NULL AND pricing_version BETWEEN 1 AND 32767 AND
       pricing_verified_at IS NOT NULL AND pricing_source_url IS NOT NULL AND
       pricing_source_url ~ '^https://[^/@[:space:]?#]+(/[^[:space:]?#]*)?$' AND
       input_rate_micros IS NOT NULL AND input_rate_micros >= 0 AND
       output_rate_micros IS NOT NULL AND output_rate_micros >= 0 AND
       cached_input_rate_micros IS NOT NULL AND cached_input_rate_micros >= 0)
    );
