-- Trusted provider context is captured for new attempts before the first Checkout
-- dispatch. Historical rows remain NULL and cannot be reconciled by guessing.
ALTER TABLE membership_checkout_attempts
  ADD COLUMN IF NOT EXISTS stripe_account_id text,
  ADD COLUMN IF NOT EXISTS stripe_livemode boolean;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint
     WHERE conname = 'membership_checkout_attempts_stripe_context_check'
       AND conrelid = 'membership_checkout_attempts'::regclass
  ) THEN
    ALTER TABLE membership_checkout_attempts
      ADD CONSTRAINT membership_checkout_attempts_stripe_context_check
      CHECK (
        (stripe_account_id IS NULL AND stripe_livemode IS NULL)
        OR
        (stripe_account_id ~ '^acct_[A-Za-z0-9_]+$' AND stripe_livemode IS NOT NULL)
      );
  END IF;
END
$$;

CREATE TABLE IF NOT EXISTS membership_checkout_reconciliations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id uuid NOT NULL,
  attempt_id uuid NOT NULL,
  operator_key_digest text NOT NULL
    CHECK (operator_key_digest ~ '^[a-f0-9]{64}$'),
  action text NOT NULL
    CHECK (action IN ('attach_matching_session', 'confirm_no_session')),
  classification text NOT NULL
    CHECK (classification IN (
      'exact_match',
      'no_match_complete',
      'ambiguous',
      'conflict',
      'search_incomplete'
    )),
  result_status text NOT NULL
    CHECK (result_status IN ('applied', 'rejected')),
  reason text
    CHECK (reason IS NULL OR length(reason) BETWEEN 1 AND 500),
  evidence_reference text
    CHECK (evidence_reference IS NULL OR evidence_reference ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{2,159}$'),
  previous_status text NOT NULL,
  new_status text NOT NULL,
  stripe_account_id text,
  stripe_livemode boolean,
  stripe_checkout_session_id text,
  stripe_customer_id text,
  stripe_subscription_id text,
  error_code text
    CHECK (error_code IS NULL OR length(error_code) <= 120),
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  request_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(site_id, attempt_id, operator_key_digest),
  FOREIGN KEY (site_id, attempt_id)
    REFERENCES membership_checkout_attempts(site_id, id)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS membership_checkout_reconciliations_site_attempt_idx
  ON membership_checkout_reconciliations(site_id, attempt_id, created_at DESC);
