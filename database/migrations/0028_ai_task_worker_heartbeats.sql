-- Persist bounded, content-free liveness records for dedicated AI worker instances.
-- Rows describe current/recent process state only; they contain no tenant or task identifiers.
CREATE TABLE IF NOT EXISTS ai_task_worker_heartbeats (
  worker_id text NOT NULL CHECK (worker_id ~ '^[A-Za-z0-9._:-]{1,100}$'),
  instance_id uuid NOT NULL,
  service_version text NOT NULL CHECK (service_version ~ '^[A-Za-z0-9.+-]{1,64}$'),
  status text NOT NULL CHECK (status IN ('starting','running','draining','stopped','failed')),
  started_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  stopped_at timestamptz,
  PRIMARY KEY (worker_id, instance_id),
  CHECK (
    (status IN ('stopped','failed') AND stopped_at IS NOT NULL) OR
    (status NOT IN ('stopped','failed') AND stopped_at IS NULL)
  )
);

CREATE INDEX IF NOT EXISTS ai_task_worker_heartbeats_last_seen_idx
  ON ai_task_worker_heartbeats(last_seen_at DESC);
