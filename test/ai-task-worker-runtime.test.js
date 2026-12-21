'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  assertAIQueueSchemaAvailable, assertAIWorkerHeartbeatSchemaAvailable,
  assertAIWorkerControlSchemaAvailable
} = require('../apps/worker/src/ai-task-worker');

test('AI worker refuses to start when the queue execution-control schema is unavailable', async () => {
  await assert.rejects(
    assertAIQueueSchemaAvailable({ async isAvailable() { return false; } }),
    error => error.code === 'ERR_VIRGOSCORPIO_HUB_AI_QUEUE_SCHEMA_NOT_READY'
  );
});

test('AI worker accepts a queue store only after its schema readiness check succeeds', async () => {
  const queueStore = { async isAvailable() { return true; } };
  assert.equal(await assertAIQueueSchemaAvailable(queueStore), queueStore);
});

test('AI worker refuses to start when the heartbeat schema is unavailable', async () => {
  await assert.rejects(
    assertAIWorkerHeartbeatSchemaAvailable({ async isAvailable() { return false; } }),
    error => error.code === 'ERR_VIRGOSCORPIO_HUB_AI_WORKER_HEARTBEAT_SCHEMA_NOT_READY'
  );
});

test('AI worker accepts heartbeat storage only after the migration check succeeds', async () => {
  const store = { async isAvailable() { return true; } };
  assert.equal(await assertAIWorkerHeartbeatSchemaAvailable(store), store);
});

test('AI worker refuses to start when the operator control schema is unavailable', async () => {
  await assert.rejects(
    assertAIWorkerControlSchemaAvailable({ async isAvailable() { return false; } }),
    error => error.code === 'ERR_VIRGOSCORPIO_HUB_AI_WORKER_CONTROL_SCHEMA_NOT_READY'
  );
});

test('AI worker accepts the control store only after its schema readiness check succeeds', async () => {
  const store = { async isAvailable() { return true; } };
  assert.equal(await assertAIWorkerControlSchemaAvailable(store), store);
});
