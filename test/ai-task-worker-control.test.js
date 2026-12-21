'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createAITaskWorkerControlStore, validateReason } = require('../packages/db/src/ai-task-worker-control');

function createPool() {
  const calls = [];
  const state = { paused: true, revision: 0 };
  const events = [];
  const client = {
    async query(sql, params = []) {
      calls.push({ sql, params });
      if (sql.startsWith('SELECT * FROM public.set_ai_task_worker_paused')) {
        const changed = state.paused !== params[0];
        Object.assign(state, { paused: params[0], reason: params[1], updated_by: 'ai_worker_operator', revision: state.revision + 1 });
        events.push({ paused: state.paused, reason: state.reason, operator_id: state.updated_by, revision: state.revision });
        return { rows: [{ ...state, updated_at: '2026-12-21T00:00:00.000Z', changed }] };
      }
      if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] };
      throw new Error('Unexpected client query: ' + sql);
    },
    release() { calls.push({ release: true }); }
  };
  return {
    calls, state, events,
    async query(sql, params = []) {
      calls.push({ sql, params });
      if (sql.includes('to_regclass')) return { rows: [{ control_table: 'ai_task_worker_control', events_table: 'ai_task_worker_control_events', control_function: 'set_ai_task_worker_paused(boolean,text)' }] };
      if (sql.includes('information_schema.columns')) return { rows: [{ valid: true }] };
      if (sql.includes('EXISTS (SELECT 1 FROM public.ai_task_worker_control')) return { rows: [{ present: true }] };
      if (sql.startsWith('SELECT paused,reason')) return { rows: [{ paused: state.paused, reason: 'test', updated_by: 'operator', updated_at: 'now', revision: state.revision }] };
      if (sql.includes('FROM public.ai_task_worker_control_events')) return { rows: events.map((event, index) => ({ ...event, event_id: String(index), created_at: 'now' })) };
      throw new Error('Unexpected pool query: ' + sql);
    },
    async connect() { return client; },
    async end() {}
  };
}

test('AI worker control reason validation rejects empty, oversized, and control-character values', () => {
  assert.equal(validateReason(' scheduled maintenance '), 'scheduled maintenance');
  assert.throws(() => validateReason('  '), /1-500 printable/);
  assert.throws(() => validateReason('invalid\nreason'), /1-500 printable/);
  assert.throws(() => validateReason('x'.repeat(501)), /1-500 printable/);
});

test('AI worker control store verifies schema and reads the singleton state', async () => {
  const pool = createPool();
  const store = createAITaskWorkerControlStore({ pool });
  assert.equal(await store.isAvailable(), true);
  assert.equal((await store.get()).paused, true);
});

test('AI worker control store serializes operator writes and records database session identity', async () => {
  const pool = createPool();
  const store = createAITaskWorkerControlStore({ pool });
  const result = await store.setPaused({ paused: false, reason: 'approved maintenance complete' });
  assert.equal(result.paused, false);
  assert.equal(result.changed, true);
  assert.equal(result.updatedBy, 'ai_worker_operator');
  assert.equal(result.revision, 1);
  assert.equal(pool.events.length, 1);
  assert.deepEqual(pool.events[0], {
    paused: false, reason: 'approved maintenance complete', operator_id: 'ai_worker_operator', revision: 1
  });
  assert.ok(pool.calls.some(call => call.sql === 'SELECT * FROM public.set_ai_task_worker_paused($1,$2)'));
  assert.equal(pool.calls.some(call => call.sql?.startsWith('UPDATE ai_task_worker_control')), false);
  assert.equal(pool.calls.some(call => call.sql?.startsWith('INSERT INTO ai_task_worker_control_events')), false);
  assert.ok(pool.calls.some(call => call.sql === 'COMMIT'));
});

test('AI worker control store rejects unbounded event limits and invalid state changes', async () => {
  const store = createAITaskWorkerControlStore({ pool: createPool() });
  await assert.rejects(store.listEvents({ limit: 101 }), /between 1 and 100/);
  await assert.rejects(store.setPaused({ paused: 'false', reason: 'not a boolean' }), /boolean/);
  await assert.rejects(store.setPaused({ paused: true, reason: '' }), /reason/);
});
