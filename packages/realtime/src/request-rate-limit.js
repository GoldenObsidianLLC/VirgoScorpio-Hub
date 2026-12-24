'use strict';

const { createHash } = require('node:crypto');
const { instrumentRedisClient } = require('../../observability/src/tracing');
const { closeRedisClient } = require('./redis-client-lifecycle');

const KEY_PREFIX_RE = /^[A-Za-z0-9:_-]{1,96}$/;
const CONSUME_SCRIPT = `-- VSH_AI_STREAM_RATE_LIMIT_CONSUME
local count = redis.call('INCR', KEYS[1])
local windowMs = tonumber(ARGV[1])
if count == 1 then
  redis.call('PEXPIRE', KEYS[1], windowMs)
end
local ttl = redis.call('PTTL', KEYS[1])
if ttl < 0 then
  redis.call('PEXPIRE', KEYS[1], windowMs)
  ttl = windowMs
end
return {count, ttl}`;

function rateLimitError(statusCode, code, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  error.code = code;
  return error;
}

function normalizeOptions({ maxRequests = 5, windowMs = 60_000 } = {}) {
  if (!Number.isInteger(maxRequests) || maxRequests < 1 || maxRequests > 10_000) {
    throw new RangeError('maxRequests must be an integer between 1 and 10000.');
  }
  if (!Number.isInteger(windowMs) || windowMs < 1_000 || windowMs > 3_600_000) {
    throw new RangeError('windowMs must be an integer between 1000 and 3600000.');
  }
  return { maxRequests, windowMs };
}

function normalizeScope({ siteId, principalId } = {}) {
  if (typeof siteId !== 'string' || !siteId.trim() || siteId.length > 128) {
    throw rateLimitError(400, 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_RATE_LIMIT_SCOPE', 'A valid site scope is required.');
  }
  if (typeof principalId !== 'string' || !principalId.trim() || principalId.length > 128) {
    throw rateLimitError(401, 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_PRINCIPAL_REQUIRED', 'An authenticated principal is required.');
  }
  return { siteId: siteId.trim(), principalId: principalId.trim() };
}

function digestScope(scope) {
  return createHash('sha256')
    .update(scope.siteId)
    .update('\0')
    .update(scope.principalId)
    .digest('hex');
}

function incrementMetric(metrics, name, amount = 1) {
  try { metrics?.increment?.(name, amount); } catch {}
}

/**
 * Redis-backed fixed-window request limiter for authenticated AI streaming.
 * Keys contain only a digest of the tenant/principal pair and expire in Redis.
 */
async function createRedisAIStreamRequestRateLimiter({
  url,
  maxRequests = 5,
  windowMs = 60_000,
  keyPrefix = 'virgoscorpio_hub:ai-stream:v1:requests',
  createClient: createClientOverride,
  metrics = null
} = {}) {
  if (typeof url !== 'string' || !url) {
    throw new Error('A Redis URL is required for distributed AI streaming request limits.');
  }
  let parsed;
  try { parsed = new URL(url); } catch {
    throw new TypeError('The AI streaming rate-limit Redis URL must be valid.');
  }
  if (!['redis:', 'rediss:'].includes(parsed.protocol) || !parsed.hostname) {
    throw new TypeError('The AI streaming rate-limit Redis URL must use redis:// or rediss://.');
  }
  if (typeof keyPrefix !== 'string' || !KEY_PREFIX_RE.test(keyPrefix)) {
    throw new TypeError('keyPrefix must be a 1-96 character Redis-safe prefix.');
  }
  const normalized = normalizeOptions({ maxRequests, windowMs });
  const createClient = createClientOverride || require('redis').createClient;
  const client = instrumentRedisClient(createClient({
    url,
    socket: {
      connectTimeout: 5_000,
      reconnectStrategy(retries) {
        incrementMetric(metrics, 'redis_reconnect_attempts_total');
        if (retries > 10) return new Error('Redis AI streaming rate-limit reconnect limit reached.');
        return Math.min(100 * (2 ** Math.min(retries, 5)), 2_000);
      }
    }
  }));
  client.on?.('error', () => incrementMetric(metrics, 'ai_stream_rate_limit_store_errors_total'));

  try {
    await client.connect();
  } catch {
    await closeRedisClient(client);
    incrementMetric(metrics, 'ai_stream_rate_limit_store_errors_total');
    throw rateLimitError(503, 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_RATE_LIMIT_UNAVAILABLE', 'The distributed AI streaming request limiter is unavailable.');
  }

  let closed = false;

  async function consume(input) {
    if (closed) {
      throw rateLimitError(503, 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_RATE_LIMIT_CLOSED', 'The distributed AI streaming request limiter is closed.');
    }
    const scope = normalizeScope(input || {});
    const key = keyPrefix + ':' + digestScope(scope);
    let result;
    try {
      result = await client.eval(CONSUME_SCRIPT, {
        keys: [key],
        arguments: [String(normalized.windowMs)]
      });
    } catch {
      incrementMetric(metrics, 'ai_stream_rate_limit_store_errors_total');
      throw rateLimitError(503, 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_RATE_LIMIT_UNAVAILABLE', 'The distributed AI streaming request limiter is unavailable.');
    }
    if (!Array.isArray(result) || result.length < 2) {
      incrementMetric(metrics, 'ai_stream_rate_limit_store_errors_total');
      throw rateLimitError(503, 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_RATE_LIMIT_UNAVAILABLE', 'The distributed AI streaming request limiter returned an invalid result.');
    }
    const count = Number(result[0]);
    const ttlMs = Number(result[1]);
    if (!Number.isSafeInteger(count) || count < 1 || !Number.isFinite(ttlMs) || ttlMs < 0) {
      incrementMetric(metrics, 'ai_stream_rate_limit_store_errors_total');
      throw rateLimitError(503, 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_RATE_LIMIT_UNAVAILABLE', 'The distributed AI streaming request limiter returned an invalid result.');
    }
    const allowed = count <= normalized.maxRequests;
    incrementMetric(metrics, 'ai_stream_rate_limit_requests_total');
    if (!allowed) incrementMetric(metrics, 'ai_stream_rate_limit_rejections_total');
    return Object.freeze({
      allowed,
      remaining: Math.max(0, normalized.maxRequests - count),
      retryAfterSeconds: allowed ? 0 : Math.max(1, Math.ceil(ttlMs / 1_000))
    });
  }

  async function close() {
    if (closed) return;
    closed = true;
    await closeRedisClient(client, {
      onError: () => incrementMetric(metrics, 'ai_stream_rate_limit_store_errors_total')
    });
  }

  return Object.freeze({
    consume,
    close,
    get isReady() { return !closed && Boolean(client.isReady ?? client.isOpen); }
  });
}

module.exports = { createRedisAIStreamRequestRateLimiter };
