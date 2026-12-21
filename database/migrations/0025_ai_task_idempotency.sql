-- Scope asynchronous AI request idempotency to one authenticated actor and site.
-- Fingerprints are SHA-256 digests of the normalized request contract; request
-- content and idempotency keys are not exposed through task metadata responses.
ALTER TABLE ai_tasks
  ADD COLUMN IF NOT EXISTS idempotency_key text,
  ADD COLUMN IF NOT EXISTS request_fingerprint text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'ai_tasks_idempotency_key_format_check'
       AND conrelid = 'ai_tasks'::regclass
  ) THEN
    ALTER TABLE ai_tasks
      ADD CONSTRAINT ai_tasks_idempotency_key_format_check
      CHECK (
        idempotency_key IS NULL
        OR idempotency_key ~ '^[A-Za-z0-9._:-]{8,128}$'
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'ai_tasks_request_fingerprint_format_check'
       AND conrelid = 'ai_tasks'::regclass
  ) THEN
    ALTER TABLE ai_tasks
      ADD CONSTRAINT ai_tasks_request_fingerprint_format_check
      CHECK (
        (idempotency_key IS NULL AND request_fingerprint IS NULL)
        OR
        (idempotency_key IS NOT NULL
         AND request_fingerprint IS NOT NULL
         AND request_fingerprint ~ '^[a-f0-9]{64}$')
      );
  END IF;
END
$$;

CREATE UNIQUE INDEX IF NOT EXISTS ai_tasks_site_actor_idempotency_idx
  ON ai_tasks(site_id, actor_id, idempotency_key)
  WHERE actor_id IS NOT NULL AND idempotency_key IS NOT NULL;
