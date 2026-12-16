'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { SERVICES, parseCommandArgs } = require('../scripts/ci/docker-test-services');

test('CI Docker test services use fixed upstream images and exact disposable names', () => {
  assert.deepEqual(
    Object.fromEntries(Object.entries(SERVICES).map(([name, service]) => [name, {
      image: service.image,
      containerName: service.containerName,
      containerIdEnv: service.containerIdEnv,
    }])),
    {
      postgres: {
        image: 'postgres:18-alpine',
        containerName: 'virgoscorpio-hub-postgres-test',
        containerIdEnv: 'VIRGOSCORPIO_HUB_TEST_POSTGRES_CONTAINER_ID',
      },
      redis: {
        image: 'redis:7.4-alpine',
        containerName: 'virgoscorpio-hub-redis-test',
        containerIdEnv: 'VIRGOSCORPIO_HUB_TEST_REDIS_CONTAINER_ID',
      },
      memgraph: {
        image: 'memgraph/memgraph:3.13.1',
        containerName: 'virgoscorpio-hub-memgraph-test',
        containerIdEnv: 'MEMGRAPH_TEST_CONTAINER_ID',
      },
    },
  );
});

test('CI Docker test-service CLI accepts only unique fixed service names', () => {
  assert.deepEqual(parseCommandArgs(['start', 'postgres', 'redis', 'memgraph']), {
    command: 'start',
    serviceNames: ['postgres', 'redis', 'memgraph'],
  });
  assert.deepEqual(parseCommandArgs(['stop', 'redis']), {
    command: 'stop',
    serviceNames: ['redis'],
  });
  assert.throws(() => parseCommandArgs(['start']));
  assert.throws(() => parseCommandArgs(['start', 'redis', 'redis']));
  assert.throws(() => parseCommandArgs(['start', 'postgres', 'arbitrary-container']));
  assert.throws(() => parseCommandArgs(['remove', 'redis']));
});
