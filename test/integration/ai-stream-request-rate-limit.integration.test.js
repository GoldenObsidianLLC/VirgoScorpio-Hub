'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { createRedisAIStreamRequestRateLimiter } = require('../../packages/realtime/src/request-rate-limit');

const enabled = process.env.VIRGOSCORPIO_HUB_RUN_REDIS_INTEGRATION === 'true';
const redisUrl = process.env.VIRGOSCORPIO_HUB_TEST_REDIS_URL;

test('Redis AI stream actor/site request limits are atomic across independent API instances', {
  skip: !enabled || !redisUrl
}, async () => {
  const prefix = 'virgoscorpio_hub:test:ai-stream-rate:' + randomUUID().replace(/-/g, '');
  const scope = {
    siteId: 'integration-site-' + randomUUID(),
    principalId: 'integration-user-' + randomUUID()
  };
  const options = {
    url: redisUrl,
    keyPrefix: prefix,
    maxRequests: 2,
    windowMs: 1_000
  };
  const firstInstance = await createRedisAIStreamRequestRateLimiter(options);
  let secondInstance;
  try {
    secondInstance = await createRedisAIStreamRequestRateLimiter(options);
    assert.equal((await firstInstance.consume(scope)).allowed, true);
    assert.equal((await secondInstance.consume(scope)).allowed, true);

    const rejected = await firstInstance.consume(scope);
    assert.equal(rejected.allowed, false);
    assert.equal(rejected.remaining, 0);
    assert.ok(rejected.retryAfterSeconds >= 1);

    const isolatedScope = { ...scope, siteId: 'integration-site-' + randomUUID() };
    assert.equal((await secondInstance.consume(isolatedScope)).allowed, true);

    await new Promise(resolve => setTimeout(resolve, 1_100));
    assert.equal((await secondInstance.consume(scope)).allowed, true);
  } finally {
    await Promise.all([
      firstInstance.close(),
      secondInstance?.close?.()
    ]);
  }
});
