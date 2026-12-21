'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { assertAIQueueSchemaAvailable } = require('../apps/worker/src/ai-task-worker');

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
