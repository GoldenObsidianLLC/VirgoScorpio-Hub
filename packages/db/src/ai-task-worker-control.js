'use strict';

const { withTransaction } = require('./transaction');

const MAX_REASON_LENGTH = 500;
const MAX_OPERATOR_LENGTH = 128;
const CONTROL_LOCK_KEY_A = 57_493_100;
const CONTROL_LOCK_KEY_B = 2;

function controlError(message, code = 'ERR_VIRGOSCORPIO_HUB_AI_WORKER_CONTROL_INVALID') {
  return Object.assign(new Error(message), { code });
}

function validateReason(reason) {
  if (typeof reason !== 'string') throw controlError('An operator reason is required.');
  const normalized = reason.trim();
  if (!normalized || normalized.length > MAX_REASON_LENGTH || /[\u0000-\u001f\u007f]/.test(normalized)) {
    throw controlError('The operator reason must contain 1-500 printable characters.');
  }
  return normalized;
}

function createAITaskWorkerControlStore({ pool } = {}) {
  if (!pool || typeof pool.query !== 'function' || typeof pool.connect !== 'function') {
    throw new TypeError('A PostgreSQL pool with query() and connect() is required.');
  }

  return Object.freeze({
    async isAvailable() {
      const tables = await pool.query(
        "SELECT to_regclass('public.ai_task_worker_control') AS control_table, " +
        "to_regclass('public.ai_task_worker_control_events') AS events_table, " +
        "to_regprocedure('public.set_ai_task_worker_paused(boolean,text)') AS control_function"
      );
      if (!tables.rows[0]?.control_table || !tables.rows[0]?.events_table || !tables.rows[0]?.control_function) return false;
      const schema = await pool.query(
        "SELECT count(*)=5 AS valid FROM information_schema.columns " +
        "WHERE table_schema='public' AND table_name='ai_task_worker_control' " +
        "AND column_name IN ('paused','reason','updated_by','updated_at','revision')"
      );
      if (schema.rows[0]?.valid !== true) return false;
      const singleton = await pool.query(
        'SELECT EXISTS (SELECT 1 FROM public.ai_task_worker_control WHERE control_id=1) AS present'
      );
      return singleton.rows[0]?.present === true;
    },

    async get() {
      const result = await pool.query(
        'SELECT paused,reason,updated_by,updated_at,revision FROM public.ai_task_worker_control WHERE control_id=1'
      );
      const row = result.rows[0];
      if (!row) throw controlError('AI worker control state is unavailable.', 'ERR_VIRGOSCORPIO_HUB_AI_WORKER_CONTROL_NOT_READY');
      return Object.freeze({
        paused: row.paused === true,
        reason: row.reason,
        updatedBy: row.updated_by,
        updatedAt: row.updated_at,
        revision: Number(row.revision)
      });
    },

    async setPaused({ paused, reason } = {}) {
      if (typeof paused !== 'boolean') throw controlError('paused must be a boolean.');
      const note = validateReason(reason);
      return withTransaction(pool, async client => {
        const result = await client.query(
          'SELECT * FROM public.set_ai_task_worker_paused($1,$2)',
          [paused, note]
        );
        const row = result.rows[0];
        if (!row) throw controlError('AI worker control update was not recorded.', 'ERR_VIRGOSCORPIO_HUB_AI_WORKER_CONTROL_WRITE_FAILED');
        return Object.freeze({
          paused: row.paused === true,
          reason: row.reason,
          updatedBy: row.updated_by,
          updatedAt: row.updated_at,
          revision: Number(row.revision),
          changed: row.changed === true
        });
      });
    },

    async listEvents({ limit = 20 } = {}) {
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
        throw controlError('limit must be an integer between 1 and 100.');
      }
      const result = await pool.query(
        'SELECT event_id,paused,reason,operator_id,revision,created_at ' +
        'FROM public.ai_task_worker_control_events ORDER BY created_at DESC,event_id DESC LIMIT $1',
        [limit]
      );
      return result.rows.map(row => ({
        eventId: row.event_id, paused: row.paused === true, reason: row.reason,
        operatorId: row.operator_id, revision: Number(row.revision), createdAt: row.created_at
      }));
    }
  });
}

module.exports = {
  createAITaskWorkerControlStore, validateReason, MAX_REASON_LENGTH, MAX_OPERATOR_LENGTH,
  CONTROL_LOCK_KEY_A, CONTROL_LOCK_KEY_B
};
