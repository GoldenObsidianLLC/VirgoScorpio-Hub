'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const REPOSITORY_ROOT = path.resolve(__dirname, '../..');
const { spawnSync } = require('node:child_process');

const SERVICES = Object.freeze({
  postgres: Object.freeze({
    image: 'postgres:18-alpine',
    containerName: 'virgoscorpio-hub-postgres-test',
    containerIdEnv: 'VIRGOSCORPIO_HUB_TEST_POSTGRES_CONTAINER_ID',
    dockerEnv: Object.freeze([
      'POSTGRES_DB=virgoscorpio_hub',
      'POSTGRES_USER=virgoscorpio_hub',
      'POSTGRES_PASSWORD=virgoscorpio_hub_test',
    ]),
  }),
  redis: Object.freeze({
    image: 'redis:7.4-alpine',
    containerName: 'virgoscorpio-hub-redis-test',
    containerIdEnv: 'VIRGOSCORPIO_HUB_TEST_REDIS_CONTAINER_ID',
    dockerEnv: Object.freeze([]),
  }),
  memgraph: Object.freeze({
    image: 'memgraph/memgraph:3.13.1',
    containerName: 'virgoscorpio-hub-memgraph-test',
    containerIdEnv: 'MEMGRAPH_TEST_CONTAINER_ID',
    dockerEnv: Object.freeze([]),
  }),
  nginx: Object.freeze({
    image: 'nginx:1.29-alpine',
    containerName: 'virgoscorpio-hub-nginx-test',
    containerIdEnv: 'VIRGOSCORPIO_HUB_TEST_NGINX_CONTAINER_ID',
    imageDigestEnv: 'VIRGOSCORPIO_HUB_TEST_NGINX_IMAGE_DIGEST',
    dockerEnv: Object.freeze([]),
    mounts: Object.freeze([Object.freeze({
      source: 'docker/nginx/ai-stream-proxy.conf',
      target: '/etc/nginx/conf.d/default.conf',
    })]),
    dockerArgs: Object.freeze([
      '--read-only',
      '--user', '101:101',
      '--cap-drop', 'ALL',
      '--security-opt', 'no-new-privileges:true',
      '--tmpfs', '/var/run:rw,noexec,nosuid,size=1m,uid=101,gid=101',
      '--tmpfs', '/var/cache/nginx:rw,noexec,nosuid,size=16m,uid=101,gid=101',
      '--entrypoint', '/usr/sbin/nginx',
    ]),
    command: Object.freeze(['-g', 'daemon off;']),
  }),
});

const FULL_CONTAINER_ID = /^[a-f0-9]{64}$/i;
const delay = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

function parseCommandArgs(argv) {
  const [command, ...serviceNames] = argv;
  if (!['start', 'stop'].includes(command) || !serviceNames.length) {
    throw new Error('Usage: node scripts/ci/docker-test-services.js <start|stop> <postgres|redis|memgraph|nginx> [...]');
  }
  if (new Set(serviceNames).size !== serviceNames.length ||
      serviceNames.some(name => !Object.hasOwn(SERVICES, name))) {
    throw new Error('Docker test-service names must be unique members of the fixed service allowlist.');
  }
  return { command, serviceNames };
}

function runDocker(args, { dockerConfig, quiet = false } = {}) {
  const env = { ...process.env };
  if (dockerConfig) env.DOCKER_CONFIG = dockerConfig;
  const result = spawnSync('docker', args, {
    encoding: 'utf8',
    env,
    windowsHide: true,
    maxBuffer: 4 * 1024 * 1024,
  });
  if (!quiet && result.stdout) process.stdout.write(result.stdout);
  if (!quiet && result.stderr) process.stderr.write(result.stderr);
  if (result.error || result.status !== 0) {
    const code = result.error?.code || ('EXIT_' + (result.status ?? 'UNKNOWN'));
    throw new Error('Docker test-service operation failed (' + code + '): docker ' + args[0]);
  }
  return String(result.stdout || '').trim();
}

function appendGitHubFile(fileVariable, content) {
  const target = process.env[fileVariable];
  if (!target) throw new Error(fileVariable + ' is required for GitHub Actions test-service orchestration.');
  fs.appendFileSync(target, content, { encoding: 'utf8' });
}

function inspectExactContainer(containerId, expectedImage, dockerConfig) {
  if (!FULL_CONTAINER_ID.test(containerId)) {
    throw new Error('Docker test-service operation requires an exact full 64-character container ID.');
  }
  const output = runDocker([
    'inspect',
    '--format',
    '{{.Id}}|{{.Config.Image}}',
    containerId,
  ], { dockerConfig, quiet: true });
  const [fullId, image] = output.split('|');
  if (fullId?.toLowerCase() !== containerId.toLowerCase() || image !== expectedImage) {
    throw new Error('Docker test-service container identity/image mismatch; refusing further action.');
  }
  return { fullId, image };
}

async function pullImage(image, dockerConfig) {
  const delays = [0, 2_000, 5_000];
  let lastError;
  for (let attempt = 0; attempt < delays.length; attempt += 1) {
    if (delays[attempt]) await delay(delays[attempt]);
    try {
      runDocker(['pull', image], { dockerConfig });
      return;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError || new Error('Docker image pull failed.');
}

async function startServices(serviceNames) {
  const dockerConfig = fs.mkdtempSync(path.join(os.tmpdir(), 'virgoscorpio-hub-docker-config-'));
  try {
    for (const serviceName of serviceNames) {
      await pullImage(SERVICES[serviceName].image, dockerConfig);
    }

    for (const serviceName of serviceNames) {
      const service = SERVICES[serviceName];
      const existing = runDocker([
        'ps', '--all', '--quiet', '--no-trunc',
        '--filter', 'name=^/' + service.containerName + '$',
      ], { dockerConfig, quiet: true });
      if (existing) {
        throw new Error('Refusing to reuse an existing Docker test-service container name: ' + service.containerName);
      }

      const args = [
        'run', '--pull=never', '--detach',
        '--name', service.containerName,
        '--network', 'host',
      ];
      for (const mount of service.mounts || []) {
        if (typeof mount.source !== 'string' || typeof mount.target !== 'string' || !mount.target.startsWith('/')) {
          throw new Error('Docker test-service mount configuration is invalid.');
        }
        const sourcePath = path.resolve(REPOSITORY_ROOT, mount.source);
        const relativeSource = path.relative(REPOSITORY_ROOT, sourcePath);
        if (!relativeSource || relativeSource.startsWith('..') || path.isAbsolute(relativeSource)) {
          throw new Error('Docker test-service mount source must remain inside the repository.');
        }
        const sourceStat = fs.lstatSync(sourcePath);
        if (!sourceStat.isFile() || sourceStat.isSymbolicLink()) {
          throw new Error('Docker test-service mount source must be a regular non-symlink file.');
        }
        args.push('--mount', 'type=bind,source=' + sourcePath + ',target=' + mount.target + ',readonly');
      }
      args.push(...(service.dockerArgs || []));
      for (const entry of service.dockerEnv) args.push('--env', entry);
      args.push(service.image, ...(service.command || []));

      const containerId = runDocker(args, { dockerConfig, quiet: true });
      if (!FULL_CONTAINER_ID.test(containerId)) {
        throw new Error('Docker did not return a full container ID for ' + serviceName + '.');
      }
      inspectExactContainer(containerId, service.image, dockerConfig);
      appendGitHubFile('GITHUB_ENV', service.containerIdEnv + '=' + containerId + '\n');

      const digest = runDocker([
        'image', 'inspect',
        '--format', '{{index .RepoDigests 0}}',
        service.image,
      ], { dockerConfig, quiet: true });
      if (!/@sha256:[a-f0-9]{64}$/i.test(digest)) {
        throw new Error('Docker did not return a content digest for ' + service.image + '.');
      }
      if (service.imageDigestEnv) appendGitHubFile('GITHUB_ENV', service.imageDigestEnv + '=' + digest + '\n');
      if (process.env.GITHUB_STEP_SUMMARY) {
        appendGitHubFile('GITHUB_STEP_SUMMARY', '- ' + serviceName + ': `' + digest + '` (container `' + containerId.slice(0, 12) + '`)\n');
      }
      process.stdout.write('Started verified disposable ' + serviceName + ' container ' + containerId.slice(0, 12) + '.\n');
    }
  } finally {
    fs.rmSync(dockerConfig, { recursive: true, force: true });
  }
}

function stopServices(serviceNames) {
  for (const serviceName of serviceNames) {
    const service = SERVICES[serviceName];
    const containerId = process.env[service.containerIdEnv];
    if (!containerId) {
      process.stdout.write('No recorded ' + serviceName + ' container; skipping cleanup.\n');
      continue;
    }
    if (!FULL_CONTAINER_ID.test(containerId)) {
      throw new Error('Refusing cleanup with an invalid ' + serviceName + ' container ID.');
    }

    const existing = runDocker([
      'ps', '--all', '--quiet', '--no-trunc',
      '--filter', 'id=' + containerId,
    ], { quiet: true });
    if (!existing) {
      process.stdout.write('The exact ' + serviceName + ' container is already absent.\n');
      continue;
    }
    inspectExactContainer(containerId, service.image);
    runDocker(['rm', '--force', containerId]);
    process.stdout.write('Removed verified disposable ' + serviceName + ' container.\n');
  }
}

async function main() {
  const { command, serviceNames } = parseCommandArgs(process.argv.slice(2));
  if (command === 'start') await startServices(serviceNames);
  else stopServices(serviceNames);
}

if (require.main === module) {
  main().catch(error => {
    process.stderr.write(String(error?.message || error) + '\n');
    process.exitCode = 1;
  });
}

module.exports = {
  SERVICES,
  parseCommandArgs,
  startServices,
  stopServices,
};
