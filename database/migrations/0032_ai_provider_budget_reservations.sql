-- Forward-only. Atomic deployment-priced token-cost reservations for durable AI tasks.
-- Reservations are committed with the durable execution-start fence. Unknown outcomes
-- retain their hold; only exact provider-reported usage can reconcile and release it.

CREATE TABLE IF NOT EXISTS ai_provider_budget_daily (
  site_id uuid NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  usage_date date NOT NULL,
  currency char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  daily_limit_micros numeric(38,0) NOT NULL CHECK (daily_limit_micros > 0),
  reserved_cost_micros numeric(38,0) NOT NULL DEFAULT 0 CHECK (reserved_cost_micros >= 0),
  actual_cost_micros numeric(38,0) NOT NULL DEFAULT 0 CHECK (actual_cost_micros >= 0),
  overrun_cost_micros numeric(38,0) NOT NULL DEFAULT 0 CHECK (overrun_cost_micros >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (site_id, usage_date, currency)
);

CREATE TABLE IF NOT EXISTS ai_provider_budget_reservations (
  site_id uuid NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  task_id uuid NOT NULL, -- durable task identity retained as audit evidence even if task payloads are later purged
  attempt integer NOT NULL CHECK (attempt BETWEEN 1 AND 1000),
  usage_date date NOT NULL,
  profile_id text NOT NULL CHECK (length(profile_id) BETWEEN 1 AND 63),
  provider text NOT NULL CHECK (length(provider) BETWEEN 1 AND 200),
  model text NOT NULL CHECK (length(model) BETWEEN 1 AND 200),
  protocol text NOT NULL CHECK (length(protocol) BETWEEN 1 AND 200),
  operation text NOT NULL CHECK (operation IN ('page_draft','content_assist','seo','translate')),
  currency char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  reserved_cost_micros numeric(38,0) NOT NULL CHECK (reserved_cost_micros > 0),
  max_cost_per_task_micros numeric(38,0) NOT NULL CHECK (max_cost_per_task_micros > 0),
  max_cost_per_site_day_micros numeric(38,0) NOT NULL CHECK (max_cost_per_site_day_micros > 0),
  status text NOT NULL CHECK (status IN ('reserved','quarantined','reconciled')),
  actual_cost_micros numeric(38,0) CHECK (actual_cost_micros IS NULL OR actual_cost_micros >= 0),
  per_task_overrun boolean NOT NULL DEFAULT false,
  reconciled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (task_id, attempt),
  FOREIGN KEY (site_id, usage_date, currency)
    REFERENCES ai_provider_budget_daily(site_id, usage_date, currency)
    ON DELETE CASCADE,
  CHECK (reserved_cost_micros <= max_cost_per_task_micros),
  CHECK (max_cost_per_task_micros <= max_cost_per_site_day_micros),
  CHECK (
    (status = 'reconciled' AND actual_cost_micros IS NOT NULL AND reconciled_at IS NOT NULL) OR
    (status IN ('reserved','quarantined') AND actual_cost_micros IS NULL AND reconciled_at IS NULL)
  ),
  CHECK (status = 'reconciled' OR per_task_overrun = false)
);

CREATE INDEX IF NOT EXISTS ai_provider_budget_reservations_status_idx
  ON ai_provider_budget_reservations(status, usage_date, site_id);

-- A durable task may have one provider reservation at most. A pre-dispatch retry
-- has no committed reservation because its fence and reservation share a transaction.
CREATE UNIQUE INDEX IF NOT EXISTS ai_provider_budget_reservations_task_once_idx
  ON ai_provider_budget_reservations(task_id);
