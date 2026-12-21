'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseBatchSize, main } = require('../scripts/rotate-ai-task-encryption-keys');

test('AI task key rotation batch size is bounded and deterministic', () => {
  assert.equal(parseBatchSize(undefined), 50);
  assert.equal(parseBatchSize('1'), 1);
  assert.equal(parseBatchSize('500'), 500);
  for (const value of ['0', '501', '-1', '1.5', 'NaN', '']) {
    assert.throws(() => parseBatchSize(value), /between 1 and 500/);
  }
});

test('AI task key rotation refuses to run while queue admission or consumption is enabled', async () => {
  await assert.rejects(main({
    VIRGOSCORPIO_HUB_AI_QUEUE_ADMISSION_ENABLED: 'true'
  }, { info() {} }), /Disable AI queue admission and worker consumption/);
  await assert.rejects(main({
    VIRGOSCORPIO_HUB_AI_QUEUE_WORKER_ENABLED: 'true'
  }, { info() {} }), /Disable AI queue admission and worker consumption/);
});
