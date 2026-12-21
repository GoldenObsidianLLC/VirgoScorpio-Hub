'use strict';

const WORKER_ID_PATTERN = /^[A-Za-z0-9._:-]{1,100}$/;
const INSTANCE_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SERVICE_VERSION_PATTERN = /^[A-Za-z0-9.+-]{1,64}$/;
const WORKER_STATUSES = new Set(['starting', 'running', 'draining', 'stopped', 'failed']);
const DEFAULT_LIST_LIMIT = 500;

function validateWorkerIdentity({ workerId, instanceId, serviceVersion } = {}) {
  if (typeof workerId !== 'string' || !WORKER_ID_PATTERN.test(workerId)) {
    throw new TypeError('workerId must be a safe 1-100 character identifier.');
  }
  if (typeof instanceId !== 'string' || !INSTANCE_ID_PATTERN.test(instanceId)) {
    throw new TypeError('instanceId must be a UUID.');
  }
  if (typeof serviceVersion !== 'string' || !SERVICE_VERSION_PATTERN.test(serviceVersion)) {
    throw new TypeError('serviceVersion must be a safe 1-64 character version identifier.');
  }
}

function validateStatus(status) {
  if (!WORKER_STATUSES.has(status)) throw new TypeError('Unsupported AI worker heartbeat status.');
}

function validateStaleAfterMs(value) {
  if (!Number.isSafeInteger(value) || value < 1_000 || value > 3_600_000) {
    throw new RangeError('staleAfterMs must be between 1000 and 3600000 milliseconds.');
  }
}

function mapHeartbeatRow(row) {
  return Object.freeze({
    workerId: row.worker_id,
    instanceId: row.instance_id,
    serviceVersion: row.service_version,
    status: row.status,
    stale: row.is_stale === true,
    startedAt: row.started_at,
    lastSeenAt: row.last_seen_at,
    stoppedAt: row.stopped_at || null
  });
}

function createAITaskWorkerHeartbeatStore({ pool } = {}) {
  if (!pool || typeof pool.query !== 'function') {
    throw new TypeError('A PostgreSQL pool with query() is required for AI worker heartbeats.');
  }

  return Object.freeze({
    async isAvailable() {
      const result = await pool.query(
        "SELECT to_regclass('ai_task_worker_heartbeats') AS heartbeat_table, " +
        "(SELECT count(*)=7 FROM information_schema.columns WHERE table_schema=current_schema() " +
        "AND table_name='ai_task_worker_heartbeats' AND column_name IN " +
        "('worker_id','instance_id','service_version','status','started_at','last_seen_at','stopped_at')) AS heartbeat_columns"
      );
      return Boolean(result.rows[0]?.heartbeat_table && result.rows[0]?.heartbeat_columns);
    },

    async upsert({ workerId, instanceId, serviceVersion, status } = {}) {
      validateWorkerIdentity({ workerId, instanceId, serviceVersion });
      validateStatus(status);
      const result = await pool.query(
        `INSERT INTO ai_task_worker_heartbeats (
           worker_id, instance_id, service_version, status, started_at, last_seen_at, stopped_at
         ) VALUES ($1, $2::uuid, $3, $4, now(), now(),
           CASE WHEN $4 IN ('stopped','failed') THEN now() ELSE NULL END)
         ON CONFLICT (worker_id, instance_id) DO UPDATE SET
           service_version=EXCLUDED.service_version,
           status=EXCLUDED.status,
           last_seen_at=now(),
           stopped_at=CASE WHEN EXCLUDED.status IN ('stopped','failed') THEN now() ELSE NULL END
         RETURNING worker_id, instance_id, service_version, status, started_at, last_seen_at, stopped_at`,
        [workerId, instanceId, serviceVersion, status]
      );
      return mapHeartbeatRow({ ...result.rows[0], is_stale: false });
    },

    async pruneStale({ staleAfterMs, limit = 100 } = {}) {
      validateStaleAfterMs(staleAfterMs);
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1_000) {
        throw new RangeError('limit must be between 1 and 1000.');
      }
      const result = await pool.query(
        `WITH stale AS (
           SELECT worker_id, instance_id
           FROM ai_task_worker_heartbeats
           WHERE status IN ('stopped','failed')
              OR last_seen_at < now() - ($1::bigint * interval '1 millisecond')
           ORDER BY last_seen_at ASC
           LIMIT $2
         )
         DELETE FROM ai_task_worker_heartbeats h
         USING stale s
         WHERE h.worker_id=s.worker_id AND h.instance_id=s.instance_id
         RETURNING h.instance_id`,
        [staleAfterMs, limit]
      );
      return result.rowCount || 0;
    },

    async list({ staleAfterMs, limit = DEFAULT_LIST_LIMIT } = {}) {
      validateStaleAfterMs(staleAfterMs);
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > DEFAULT_LIST_LIMIT) {
        throw new RangeError('limit must be between 1 and 500.');
      }
      const result = await pool.query(
        `SELECT worker_id, instance_id, service_version, status, started_at, last_seen_at, stopped_at,
           (status NOT IN ('stopped','failed') AND
             last_seen_at < now() - ($1::bigint * interval '1 millisecond')) AS is_stale,
           count(*) OVER()::integer AS total_count
         FROM ai_task_worker_heartbeats
         ORDER BY last_seen_at DESC, worker_id ASC
         LIMIT $2`,
        [staleAfterMs, limit]
      );
      return Object.freeze({
        workers: Object.freeze(result.rows.map(mapHeartbeatRow)),
        totalCount: Number(result.rows[0]?.total_count || 0),
        truncated: Number(result.rows[0]?.total_count || 0) > limit
      });
    }
  });
}

module.exports = {
  createAITaskWorkerHeartbeatStore,
  validateWorkerIdentity,
  validateStatus,
  validateStaleAfterMs,
  WORKER_STATUSES,
  DEFAULT_LIST_LIMIT
};
