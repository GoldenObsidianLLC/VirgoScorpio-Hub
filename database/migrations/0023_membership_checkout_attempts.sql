-- Durable, tenant-scoped membership Checkout attempts.
-- Client keys are stored only as SHA-256 digests. Attempts are retained so a
-- replay cannot accidentally become a second purchase after a cleanup window.

CREATE UNIQUE INDEX IF NOT EXISTS membership_plans_site_id_id_idx
  ON membership_plans(site_id, id);

CREATE TABLE IF NOT EXISTS membership_checkout_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id uuid NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  plan_id uuid NOT NULL,
  client_key_digest text NOT NULL
    CHECK (client_key_digest ~ '^[a-f0-9]{64}$'),
  request_fingerprint text NOT NULL
    CHECK (request_fingerprint ~ '^[a-f0-9]{64}$'),
  stripe_idempotency_key text NOT NULL UNIQUE
    CHECK (length(stripe_idempotency_key) BETWEEN 1 AND 255),
  status text NOT NULL DEFAULT 'prepared'
    CHECK (status IN (
      'prepared',
      'dispatching',
      'outcome_unknown',
      'session_created',
      'completed',
      'expired',
      'failed'
    )),
  plan_snapshot jsonb NOT NULL
    CHECK (jsonb_typeof(plan_snapshot) = 'object'),
  stripe_checkout_session_id text,
  stripe_customer_id text,
  stripe_subscription_id text,
  checkout_url text,
  provider_expires_at timestamptz,
  dispatch_lease_token uuid,
  dispatch_lease_until timestamptz,
  dispatch_started_at timestamptz,
  last_error_code text
    CHECK (last_error_code IS NULL OR length(last_error_code) <= 120),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(site_id, id),
  FOREIGN KEY (site_id, plan_id)
    REFERENCES membership_plans(site_id, id)
    ON DELETE RESTRICT,
  CHECK (
    (status = 'dispatching'
      AND dispatch_lease_token IS NOT NULL
      AND dispatch_lease_until IS NOT NULL)
    OR
    (status <> 'dispatching'
      AND dispatch_lease_token IS NULL
      AND dispatch_lease_until IS NULL)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS membership_checkout_attempts_client_key_idx
  ON membership_checkout_attempts(site_id, user_id, plan_id, client_key_digest);

CREATE UNIQUE INDEX IF NOT EXISTS membership_checkout_attempts_session_idx
  ON membership_checkout_attempts(stripe_checkout_session_id)
  WHERE stripe_checkout_session_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS membership_checkout_attempts_subscription_idx
  ON membership_checkout_attempts(stripe_subscription_id)
  WHERE stripe_subscription_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS membership_checkout_attempts_one_unresolved_idx
  ON membership_checkout_attempts(site_id, user_id, plan_id)
  WHERE status IN ('prepared', 'dispatching', 'outcome_unknown', 'session_created');

CREATE INDEX IF NOT EXISTS membership_checkout_attempts_customer_created_idx
  ON membership_checkout_attempts(site_id, user_id, created_at DESC);

ALTER TABLE paid_memberships
  ADD COLUMN IF NOT EXISTS checkout_attempt_id uuid;

CREATE UNIQUE INDEX IF NOT EXISTS paid_memberships_checkout_attempt_idx
  ON paid_memberships(checkout_attempt_id)
  WHERE checkout_attempt_id IS NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint
     WHERE conname = 'paid_memberships_checkout_attempt_tenant_fk'
       AND conrelid = 'paid_memberships'::regclass
  ) THEN
    ALTER TABLE paid_memberships
      ADD CONSTRAINT paid_memberships_checkout_attempt_tenant_fk
      FOREIGN KEY (site_id, checkout_attempt_id)
      REFERENCES membership_checkout_attempts(site_id, id)
      ON DELETE CASCADE;
  END IF;
END
$$;
