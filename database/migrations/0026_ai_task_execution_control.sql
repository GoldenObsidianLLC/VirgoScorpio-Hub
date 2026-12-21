-- Record the execution-dispatch linearization point for lease-safe task cancellation.
ALTER TABLE ai_task_queue
  ADD COLUMN IF NOT EXISTS execution_started_at timestamptz;
