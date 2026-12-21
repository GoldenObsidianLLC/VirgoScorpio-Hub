'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseControlCommand, main, CONTROL_DATABASE_URL_ENV } = require('../scripts/control-ai-task-worker');

test('AI worker control CLI accepts only status, pause, and resume contracts', () => {
  assert.deepEqual(parseControlCommand(['status']), { command: 'status', reason: null });
  assert.deepEqual(parseControlCommand(['pause', '--reason', 'planned maintenance']), {
    command: 'pause', reason: 'planned maintenance'
  });
  assert.deepEqual(parseControlCommand(['resume', '--reason', 'maintenance complete']), {
    command: 'resume', reason: 'maintenance complete'
  });
  for (const argv of [[], ['restart'], ['status', '--reason', 'x'], ['pause'], ['resume', '--reason']]) {
    assert.throws(() => parseControlCommand(argv), error => error.code === 'ERR_VIRGOSCORPIO_HUB_AI_WORKER_CONTROL_USAGE');
  }
});

test('AI worker control CLI requires a separate operator database URL before creating a pool', async () => {
  let poolCreated = false;
  await assert.rejects(main(['status'], {}, () => { poolCreated = true; }), error =>
    error.code === 'ERR_VIRGOSCORPIO_HUB_AI_WORKER_CONTROL_DATABASE_REQUIRED'
  );
  assert.equal(poolCreated, false);
  assert.equal(CONTROL_DATABASE_URL_ENV, 'VIRGOSCORPIO_HUB_AI_WORKER_CONTROL_DATABASE_URL');
});
