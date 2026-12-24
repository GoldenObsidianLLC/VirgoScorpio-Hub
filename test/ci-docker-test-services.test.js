'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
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
      nginx: {
        image: 'nginx:1.29-alpine',
        containerName: 'virgoscorpio-hub-nginx-test',
        containerIdEnv: 'VIRGOSCORPIO_HUB_TEST_NGINX_CONTAINER_ID',
      },
    },
  );
});

test('CI Docker test-service CLI accepts only unique fixed service names', () => {
  assert.deepEqual(parseCommandArgs(['start', 'postgres', 'redis', 'memgraph', 'nginx']), {
    command: 'start',
    serviceNames: ['postgres', 'redis', 'memgraph', 'nginx'],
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

test('Nginx qualification service uses a read-only repository config and restricted runtime', () => {
  assert.equal(SERVICES.nginx.imageDigestEnv, 'VIRGOSCORPIO_HUB_TEST_NGINX_IMAGE_DIGEST');
  assert.deepEqual(SERVICES.nginx.mounts, [{
    source: 'docker/nginx/ai-stream-proxy.conf',
    target: '/etc/nginx/conf.d/default.conf',
  }]);
  assert.ok(SERVICES.nginx.dockerArgs.includes('--read-only'));
  assert.ok(SERVICES.nginx.dockerArgs.includes('--cap-drop'));
  assert.ok(SERVICES.nginx.dockerArgs.includes('ALL'));
  assert.ok(SERVICES.nginx.dockerArgs.includes('--security-opt'));
  assert.ok(SERVICES.nginx.dockerArgs.includes('no-new-privileges:true'));
  assert.deepEqual(SERVICES.nginx.command, ['-g', 'daemon off;']);
});

test('Nginx SSE reference configuration disables buffering/compression and bounds proxy timeouts', () => {
  const config = fs.readFileSync(path.join(__dirname, '..', 'docker', 'nginx', 'ai-stream-proxy.conf'), 'utf8');
  for (const directive of [
    'gzip off;',
    'proxy_buffering off;',
    'proxy_request_buffering off;',
    'proxy_ignore_client_abort off;',
    'proxy_connect_timeout 2s;',
    'proxy_send_timeout 5s;',
    'proxy_read_timeout 5s;'
  ]) {
    assert.ok(config.includes(directive), 'Missing Nginx proxy directive: ' + directive);
  }
});
