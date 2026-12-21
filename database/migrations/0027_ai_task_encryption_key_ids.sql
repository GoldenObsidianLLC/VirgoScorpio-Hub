-- Add explicit encryption key IDs for safe, staged key rotation.
-- NULL identifies pre-rotation ciphertext and is read using the configured legacy key ID.
ALTER TABLE ai_task_queue
  ADD COLUMN IF NOT EXISTS payload_key_id text,
  ADD COLUMN IF NOT EXISTS result_key_id text;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='ai_task_queue_payload_key_id_check' AND conrelid='ai_task_queue'::regclass) THEN
    ALTER TABLE ai_task_queue ADD CONSTRAINT ai_task_queue_payload_key_id_check
      CHECK (payload_key_id IS NULL OR payload_key_id ~ '^[A-Za-z0-9._-]{1,32}$');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='ai_task_queue_result_key_id_check' AND conrelid='ai_task_queue'::regclass) THEN
    ALTER TABLE ai_task_queue ADD CONSTRAINT ai_task_queue_result_key_id_check
      CHECK (result_key_id IS NULL OR result_key_id ~ '^[A-Za-z0-9._-]{1,32}$');
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS ai_task_queue_payload_key_rotation_idx
  ON ai_task_queue(payload_key_id,updated_at,task_id)
  WHERE payload_ciphertext IS NOT NULL;

CREATE INDEX IF NOT EXISTS ai_task_queue_result_key_rotation_idx
  ON ai_task_queue(result_key_id,updated_at,task_id)
  WHERE result_ciphertext IS NOT NULL;
