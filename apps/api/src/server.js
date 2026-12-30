'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { readRegularFileWithinRoot } = require('./static-asset-files');
const { randomUUID, timingSafeEqual } = require('node:crypto');
const { assertSupportedNodeRuntime } = require('../../../scripts/node-runtime-policy');
assertSupportedNodeRuntime();
const { loadEnvFile } = require('../../../scripts/load-env');
const { createAIService, CONTENT_OPERATIONS } = require('../../../packages/ai/src/service');
const { createAIProviderHealthMonitor } = require('../../../packages/ai/src/provider-health');
const { parseAIProviderHealthProbe } = require('../../../packages/ai/src/provider-profiles');
const { createAIModelCatalog, parseAIModelCatalogRequired } = require('../../../packages/ai/src/model-catalog');
const { createAIDataProcessingPolicy, parseAIDataProcessingPolicyRequired } = require('../../../packages/ai/src/data-processing-policy');
const { createAIProviderPricingCatalog, parseAIProviderPricingRequired } = require('../../../packages/ai/src/provider-pricing');
const { createAIProviderBudgetCatalog, parseAIProviderBudgetRequired } = require('../../../packages/ai/src/provider-budget');
const { createAIProviderOperationsPolicy, parseAIProviderOperationsPolicyRequired } = require('../../../packages/ai/src/provider-operations-policy');
const { normalizeAIProviderUsageEvent } = require('../../../packages/ai/src/usage');
const { createAIStreamWriter } = require('../../../packages/ai/src/sse');
const { assertAIRequestAllowed, AI_PROVIDERS, DATA_CLASSIFICATION_RANK } = require('../../../packages/ai/src/governance');
const { createPostgresPool, createPostgresStore, extractPageText } = require('../../../packages/db/src/postgres-store');
const { recordAIProviderExecution, assertAIProviderUsageSchemaAvailable } = require('../../../packages/db/src/ai-usage-store');
const { assertAIProviderBudgetSchemaAvailable, reconcileAIProviderBudgetReservation, reserveAIProviderBudget } = require('../../../packages/db/src/ai-provider-budget-store');
const { withTransaction } = require('../../../packages/db/src/transaction');
const { parseAIContextContentIds, buildAIPageContext, MAX_AI_CONTEXT_CHARS } = require('../../../packages/ai/src/context-assembler');
const { createAITaskStore } = require('../../../packages/db/src/ai-task-store');
const { createAITaskQueueStore } = require('../../../packages/db/src/ai-task-queue');
const { getAITaskPayloadCipherOptions } = require('../../../packages/security/src/ai-task-keyring');
const { isAIQueueAdmissionEnabled, createAITaskAdmissionService } = require('./ai-task-admission');
const { createIdentityService } = require('../../../packages/auth/src/service');
const { assertSiteCapabilityInTransaction, getContentReadScopeInTransaction, getContentEditScopeInTransaction } = require('../../../packages/community/src/workflows');
const { createAuthRouteHandlers } = require('./auth-routes');
const { handleSiteMembershipRoute } = require('./site-membership-routes');
const { createContentTypeRouteHandler } = require('./content-type-routes');
const { createAITaskRouteHandlers } = require('./ai-task-routes');
const { createAITaskSubmissionRouteHandlers, MAX_REQUEST_BYTES: MAX_AI_TASK_BODY_BYTES } = require('./ai-task-submission-routes');
const { parseCookies, safeCsrfCookie } = require('./auth-cookies');
const { createSamlAuthenticator } = require('../../../packages/auth/src/saml');
const { verifyPluginArtifactSignature, trustedKeysFromEnv, digestForArtifact } = require('../../../packages/plugins/src/provenance');
const { createRemotePluginRunner } = require('../../../packages/plugins/src/remote-runner');
const { createLocalMediaStore } = require('../../../packages/media/src/local-store');
const { createS3MediaStore } = require('../../../packages/media/src/s3-store');
const { createLibraryStore, DEFAULT_MAX_SITE_BYTES, DEFAULT_MAX_SITE_OBJECTS } = require('../../../packages/library/src/file-store');
const { createClamDScanScanner } = require('../../../packages/security/src/malware-scanner');
const { createCloudStorageAdapterFromEnv } = require('../../../packages/cloud/src/storage-adapters');
const { createFirewall } = require('../../../packages/security/src/firewall');
const { handlePlatformRoute, withIdentityAuditTransaction } = require('./platform-routes');
const { verifyStripeSignature, digestWebhookBody, normalizeStripeRefundStatus } = require('../../../packages/billing/src/stripe');
const {
  reconcileMembershipCheckoutSuccess,
  reconcileMembershipCheckoutFailure,
  reconcileMembershipSubscription,
} = require('../../../packages/billing/src/membership-webhooks');
const { releaseOrderStockReservations, commitOrderStockReservations } = require('../../../packages/commerce/src/stock-reservations');
const { validatePluginManifest, validatePinnedImageDigest } = require('../../../packages/plugins/src/manifest');
const { createWidgetRegistry } = require('../../../packages/widgets/src/registry');
const { validatePageDocument, MAX_QUERY_LOOPS } = require('../../../packages/domain/src/page-document');
const { validateDesignTokens } = require('../../../packages/domain/src/design-system');
const { validateMenuItems } = require('../../../packages/domain/src/navigation');
const { renderPageDocument, rendererInfo } = require('../../../packages/render/src');
const { createRequestMetrics, createRealtimeMetrics } = require('../../../packages/observability/src/metrics');
const { createTraceContext } = require('../../../packages/observability/src/trace-context');
const { createStructuredLogger } = require('../../../packages/observability/src/structured-logger');
const { initializeTracing, runWithServerSpan, setHttpStatus } = require('../../../packages/observability/src/tracing');
const { initializeLogExport } = require('../../../packages/observability/src/otel-logs');
const { createRealtimeHub } = require('../../../packages/realtime/src/event-hub');
const { createMemoryPresenceAdapter, createPresenceService } = require('../../../packages/realtime/src/presence');
const { createRedisPresenceService } = require('../../../packages/realtime/src/redis-presence');
const { createRedisRealtimeBridge } = require('../../../packages/realtime/src/redis-realtime');
const { createSseGateway } = require('../../../packages/realtime/src/sse-gateway');
const { createWebSocketGateway } = require('../../../packages/realtime/src/websocket-gateway');
const { createMemoryRealtimeConnectionLimiter, createRedisRealtimeConnectionLimiter } = require('../../../packages/realtime/src/connection-quota');
const { createRedisAIStreamRequestRateLimiter } = require('../../../packages/realtime/src/request-rate-limit');
const { boundedInt } = require('../../../packages/ai/src/config');
const VIRGOSCORPIO_HUB_VERSION = require('../../../package.json').version;

const MAX_BODY_DEFAULT = 1_048_576;
const MAX_MEDIA_BODY = 16 * 1024 * 1024;
const MAX_LIBRARY_BODY_DEFAULT = 72 * 1024 * 1024;
const { UUID_RE: ID_RE } = require('../../../packages/domain/src/identifiers');
const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function sendJson(res, statusCode, payload) {
  const body = Buffer.from(JSON.stringify(payload));
  res.writeHead(statusCode, {
    'content-type': 'application/json; charset=utf-8', 'content-length': body.length,
    'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer'
  });
  res.end(body);
  return true;
}
function sendHtml(res, statusCode, html, csp) {
  const body = Buffer.from(html);
  res.writeHead(statusCode, { 'content-type': 'text/html; charset=utf-8', 'content-length': body.length, 'cache-control': 'no-store', 'content-security-policy': csp, 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-frame-options': 'SAMEORIGIN' });
  res.end(body);
}
function sameSecret(candidate, expected) {
  if (typeof candidate !== 'string' || typeof expected !== 'string' || expected.length === 0) return false;
  // These are opaque bearer/configuration secrets, not human passwords. Compare
  // their UTF-8 bytes directly; no password-derived hash is stored or required.
  const left = Buffer.from(candidate, 'utf8');
  const right = Buffer.from(expected, 'utf8');
  return left.length === right.length && timingSafeEqual(left, right);
}
function parseBearer(req) { const header = req.headers.authorization; return typeof header === 'string' && header.startsWith('Bearer ') ? header.slice(7) : null; }
function normalizeSlug(value) {
  return String(value || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 180);
}
// Read bounded request bytes by events so timeout/overflow errors can be returned before closing the connection.
async function readRawBody(req, maxBytes, { timeoutMs = 0 } = {}) {
  const declared = Number(req.headers['content-length'] || 0);
  if (declared > maxBytes) {
    req.pause();
    // The response closes the connection while the oversized request may still be
    // draining. Keep an error listener until close so the socket teardown cannot emit
    // an unhandled IncomingMessage error after the response path has settled.
    const ignoreRequestError = () => {};
    req.on('error', ignoreRequestError);
    req.once('close', () => req.off('error', ignoreRequestError));
    const error = fail(413, 'ERR_VIRGOSCORPIO_HUB_BODY_TOO_LARGE', `Request body exceeds ${maxBytes} bytes.`);
    error.closeConnection = true;
    throw error;
  }
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0; let settled = false; let timer = null;
    const cleanup = ({ preserveError = false } = {}) => {
      if (timer) clearTimeout(timer);
      req.off('data', onData); req.off('end', onEnd); req.off('aborted', onAborted);
      if (preserveError) req.once('close', () => req.off('error', onError));
      else req.off('error', onError);
    };
    const finish = (callback, value, options) => { if (settled) return; settled = true; cleanup(options); callback(value); };
    const onData = chunk => {
      size += chunk.length;
      if (size > maxBytes) {
        req.pause();
        const error = fail(413, 'ERR_VIRGOSCORPIO_HUB_BODY_TOO_LARGE', `Request body exceeds ${maxBytes} bytes.`);
        error.closeConnection = true; finish(reject, error, { preserveError: true }); return;
      }
      chunks.push(chunk);
    };
    const onEnd = () => finish(resolve, Buffer.concat(chunks));
    const onError = error => finish(reject, error, { preserveError: true });
    const onAborted = () => {
      const error = fail(408, 'ERR_VIRGOSCORPIO_HUB_BODY_ABORTED', 'Request body was interrupted before it was received.');
      error.closeConnection = true; finish(reject, error, { preserveError: true });
    };
    req.on('data', onData); req.once('end', onEnd); req.once('error', onError); req.once('aborted', onAborted);
    if (timeoutMs > 0) timer = setTimeout(() => {
      req.pause();
      const error = fail(408, 'ERR_VIRGOSCORPIO_HUB_BODY_TIMEOUT', 'Request body was not received before the deadline.');
      error.closeConnection = true; finish(reject, error, { preserveError: true });
    }, timeoutMs);
  });
}
async function readForm(req, maxBytes) {
  if (!String(req.headers['content-type'] || '').toLowerCase().startsWith('application/x-www-form-urlencoded')) throw fail(415, 'ERR_VIRGOSCORPIO_HUB_FORM_CONTENT_TYPE', 'Expected application/x-www-form-urlencoded.');
  const raw = (await readRawBody(req, maxBytes)).toString('utf8');
  const params = new URLSearchParams(raw); const result = Object.create(null);
  for (const key of ['SAMLResponse', 'RelayState']) { const values = params.getAll(key); if (values.length > 1) throw fail(400, 'ERR_VIRGOSCORPIO_HUB_SAML_FORM', `Duplicate ${key} form fields are not allowed.`); if (values.length === 1) result[key] = values[0]; }
  if (!result.SAMLResponse || !result.RelayState) throw fail(400, 'ERR_VIRGOSCORPIO_HUB_SAML_FORM', 'SAMLResponse and RelayState are required.');
  return result;
}
async function readJson(req, maxBytes) {
  const rawBody = await readRawBody(req, maxBytes);
  if (!rawBody.length) return {};
  try { return JSON.parse(rawBody.toString('utf8')); }
  catch { throw fail(400, 'ERR_VIRGOSCORPIO_HUB_INVALID_JSON', 'Request body must be valid JSON.'); }
}
function createRateLimiter(env, {
  maxKey = 'RATE_LIMIT_MAX_REQUESTS',
  defaultMax = 60,
  windowKey = 'RATE_LIMIT_WINDOW_MS',
  defaultWindowMs = 60_000
} = {}) {
  const buckets = new Map();
  const windowMs = boundedInt(env[windowKey], defaultWindowMs, 1_000, 3_600_000, windowKey);
  const maxRequests = boundedInt(env[maxKey], defaultMax, 1, 10_000, maxKey);
  let lastSweep = 0;
  return function allow(key) {
    const now = Date.now();
    if (now - lastSweep > windowMs) {
      for (const [k, entry] of buckets) if (entry.resetAt <= now) buckets.delete(k);
      // Bound attacker-controlled key cardinality so rate limiting cannot itself exhaust memory.
      while (buckets.size >= 10_000 && !buckets.has(key)) buckets.delete(buckets.keys().next().value);
      lastSweep = now;
    }
    const entry = buckets.get(key);
    if (!entry || entry.resetAt <= now) {
      if (buckets.size >= 10_000 && !buckets.has(key)) buckets.delete(buckets.keys().next().value);
      buckets.set(key, { count: 1, resetAt: now + windowMs }); return { allowed: true, remaining: maxRequests - 1 };
    }
    if (entry.count >= maxRequests) return { allowed: false, remaining: 0, retryAfterSeconds: Math.ceil((entry.resetAt - now) / 1000) };
    entry.count += 1; return { allowed: true, remaining: maxRequests - entry.count };
  };
}
function fail(statusCode, code, message, details) {
  const error = new Error(message); error.statusCode = statusCode; error.code = code; if (details) error.details = details; return error;
}
function validateSaveDraftBody(body) {
  if (!body || typeof body !== 'object' || !body.document || typeof body.document !== 'object') throw fail(400, 'ERR_VIRGOSCORPIO_HUB_DOCUMENT_REQUIRED', 'document is required.');
  const validation = validatePageDocument(body.document);
  if (!validation.valid) throw fail(422, 'ERR_VIRGOSCORPIO_HUB_INVALID_DOCUMENT', 'Page document failed validation.', validation.errors);
  const slug = normalizeSlug(body.slug || body.document.title);
  if (body.id !== undefined && (typeof body.id !== 'string' || !ID_RE.test(body.id))) throw fail(400, 'ERR_VIRGOSCORPIO_HUB_INVALID_ID', 'id must be a valid UUID when provided.');
  if (body.siteId !== undefined && (typeof body.siteId !== 'string' || !ID_RE.test(body.siteId))) throw fail(400, 'ERR_VIRGOSCORPIO_HUB_INVALID_SITE_ID', 'siteId must be a valid UUID.');
  if (body.locale !== undefined && (typeof body.locale !== 'string' || !/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(body.locale))) throw fail(400, 'ERR_VIRGOSCORPIO_HUB_INVALID_LOCALE', 'locale must be a valid language tag.');
  if (!slug) throw fail(400, 'ERR_VIRGOSCORPIO_HUB_INVALID_SLUG', 'A valid page slug is required.');
  if (body.aiGenerated === true && body.reviewed !== true) throw fail(409, 'ERR_VIRGOSCORPIO_HUB_REVIEW_REQUIRED', 'Set reviewed=true after reviewing the AI proposal.');
  return { document: body.document, slug, locale: typeof body.locale === 'string' ? body.locale.slice(0, 20) : 'en', id: body.id, siteId: body.siteId, expectedVersion: body.expectedVersion === undefined ? undefined : Number(body.expectedVersion), note: typeof body.note === 'string' ? body.note.slice(0, 2000) : null };
}
function htmlCspPreview() { return "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' https:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'; script-src 'none'; connect-src 'none'"; }
function htmlCspAdmin() { return "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data: blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'self'; form-action 'self'"; }

async function writeTaxonomyOutboxEvent(client, { term, status, actorId = null, correlationId = null }) {
  if (!term || !['active', 'deleted'].includes(status)) {
    throw new TypeError('A taxonomy term and an active/deleted status are required.');
  }
  const eventType = status === 'deleted' ? 'taxonomy.delete' : 'taxonomy.upsert';
  await client.query(
    "INSERT INTO outbox_events(aggregate_type,aggregate_id,aggregate_version,event_type,payload,site_id,actor_id,correlation_id,classification) VALUES('taxonomy-term',$1,$2,$3,$4::jsonb,$5,$6,$7,'site-private') ON CONFLICT(aggregate_type,aggregate_id,aggregate_version,event_type) DO NOTHING",
    [
      term.id,
      term.version,
      eventType,
      JSON.stringify({ id: term.id, siteId: term.site_id, taxonomy: term.taxonomy, slug: term.slug, label: term.label, metadata: term.metadata, version: term.version, status }),
      term.site_id,
      actorId || null,
      correlationId || null
    ]
  );
}
function createApiServer({ env = process.env, aiService, aiProviderHealthFetch = globalThis.fetch, aiStreamLimiter: injectedAIStreamLimiter, aiStreamRateLimiter: injectedAIStreamRateLimiter, aiTaskStore: injectedAITaskStore, aiTaskQueueStore: injectedAITaskQueueStore, contentStore, pool, identityService, pluginRunner, mediaStore: injectedMediaStore, libraryStore: injectedLibraryStore, libraryOptimizer = null, stripeFetch = fetch, realtimeHub: injectedRealtimeHub, presenceService: injectedPresenceService, realtimeBridge: injectedRealtimeBridge, realtimeMetrics: injectedRealtimeMetrics, realtimeConnectionLimiter: injectedRealtimeConnectionLimiter, publishDocumentOperation: injectedDocumentPublisher, realtimeHeartbeatMs = 15_000, logger = console, otelLogger = null, structuredLogger: suppliedStructuredLogger = null, onTestInternalError = null } = {}) {
  if (onTestInternalError !== null && (env.NODE_ENV !== 'test' || typeof onTestInternalError !== 'function')) {
    throw new TypeError('onTestInternalError is available only as a function in test environments.');
  }
  if (env.NODE_ENV === 'production') {
    const missing = [];
    if (!env.DATABASE_URL && !pool) missing.push('DATABASE_URL');
    if (env.SESSION_COOKIE_SECURE !== 'true') missing.push('SESSION_COOKIE_SECURE=true');
    if (env.REQUIRE_VERIFIED_EMAIL !== 'true') missing.push('REQUIRE_VERIFIED_EMAIL=true');
    if (!env.VIRGOSCORPIO_HUB_MFA_ENCRYPTION_KEY) missing.push('VIRGOSCORPIO_HUB_MFA_ENCRYPTION_KEY (32-byte base64url key)');
    if (env.VIRGOSCORPIO_HUB_METRICS_ENABLED === 'true' && (!env.VIRGOSCORPIO_HUB_METRICS_TOKEN || env.VIRGOSCORPIO_HUB_METRICS_TOKEN.length < 32)) missing.push('VIRGOSCORPIO_HUB_METRICS_TOKEN (at least 32 characters when metrics are enabled)');
    if ((env.AI_PROVIDER || 'mock') === 'mock' && env.VIRGOSCORPIO_HUB_ALLOW_MOCK_AI_IN_PRODUCTION !== 'true') missing.push('a reviewed AI_PROVIDER or VIRGOSCORPIO_HUB_ALLOW_MOCK_AI_IN_PRODUCTION=true for an explicitly mock-only deployment');
    if (env.VIRGOSCORPIO_HUB_PLUGIN_EXECUTION_ENABLED === 'true' && (!env.VIRGOSCORPIO_HUB_PLUGIN_TRUSTED_PUBLIC_KEYS || !env.VIRGOSCORPIO_HUB_PLUGIN_RUNNER_URL || !env.VIRGOSCORPIO_HUB_PLUGIN_RUNNER_TOKEN || env.VIRGOSCORPIO_HUB_PLUGIN_RUNNER_TOKEN.length < 32)) missing.push('plugin trusted public keys, runner URL, and strong runner token when plugin execution is enabled');
    if (missing.length) throw new Error(`VirgoScorpio Hub is not production-ready: configure ${missing.join(', ')} and complete deployment review before starting.`);
  }

  const structuredLogger = suppliedStructuredLogger || createStructuredLogger({
    logger,
    otelLogger,
    service: 'virgoscorpio-hub-api',
    environment: env.NODE_ENV || 'development',
    accessLogsEnabled: env.VIRGOSCORPIO_HUB_HTTP_ACCESS_LOGS_ENABLED === 'true'
  });
  const devToken = env.VIRGOSCORPIO_HUB_API_TOKEN;
  const realtimeBridge = injectedRealtimeBridge || null;
  if (injectedDocumentPublisher !== undefined && injectedDocumentPublisher !== null && typeof injectedDocumentPublisher !== 'function') {
    throw new TypeError('publishDocumentOperation must be a function when provided.');
  }
  let realtimeHub = null;
  const maxBody = boundedInt(env.MAX_REQUEST_BYTES, MAX_BODY_DEFAULT, 1_024, 16 * 1024 * 1024, 'MAX_REQUEST_BYTES');
  const maxMediaBody = Math.max(maxBody, MAX_MEDIA_BODY);
  const allowRequest = createRateLimiter(env);
  const allowAIStreamRequest = createRateLimiter(env, {
    maxKey: 'VIRGOSCORPIO_HUB_AI_STREAM_RATE_LIMIT_MAX_REQUESTS',
    defaultMax: 5,
    windowKey: 'VIRGOSCORPIO_HUB_AI_STREAM_RATE_LIMIT_WINDOW_MS',
    defaultWindowMs: 60_000
  });
  const aiStreamingEnabled = env.VIRGOSCORPIO_HUB_AI_STREAMING_ENABLED === 'true';
  const aiStreamMaxDurationMs = boundedInt(env.VIRGOSCORPIO_HUB_AI_STREAM_MAX_DURATION_MS, 60_000, 5_000, 120_000, 'VIRGOSCORPIO_HUB_AI_STREAM_MAX_DURATION_MS');
  const aiStreamMaxDrainMs = boundedInt(env.VIRGOSCORPIO_HUB_AI_STREAM_MAX_DRAIN_MS, 10_000, 1_000, 30_000, 'VIRGOSCORPIO_HUB_AI_STREAM_MAX_DRAIN_MS');
  const aiStreamMaxEventBytes = boundedInt(env.VIRGOSCORPIO_HUB_AI_STREAM_MAX_EVENT_BYTES, 160 * 1024, 1024, 256 * 1024, 'VIRGOSCORPIO_HUB_AI_STREAM_MAX_EVENT_BYTES');
  const aiStreamMaxTotalBytes = boundedInt(env.VIRGOSCORPIO_HUB_AI_STREAM_MAX_TOTAL_BYTES, 192 * 1024, 1024, 512 * 1024, 'VIRGOSCORPIO_HUB_AI_STREAM_MAX_TOTAL_BYTES');
  const aiStreamMaxRequestBytes = boundedInt(env.VIRGOSCORPIO_HUB_AI_STREAM_MAX_REQUEST_BYTES, 64 * 1024, 1024, 256 * 1024, 'VIRGOSCORPIO_HUB_AI_STREAM_MAX_REQUEST_BYTES');
  const aiStreamLimits = {
    maxGlobal: boundedInt(env.VIRGOSCORPIO_HUB_AI_STREAM_MAX_GLOBAL, 4, 1, 100, 'VIRGOSCORPIO_HUB_AI_STREAM_MAX_GLOBAL'),
    maxPerSite: boundedInt(env.VIRGOSCORPIO_HUB_AI_STREAM_MAX_PER_SITE, 2, 1, 50, 'VIRGOSCORPIO_HUB_AI_STREAM_MAX_PER_SITE'),
    maxPerPrincipal: boundedInt(env.VIRGOSCORPIO_HUB_AI_STREAM_MAX_PER_PRINCIPAL, 1, 1, 10, 'VIRGOSCORPIO_HUB_AI_STREAM_MAX_PER_PRINCIPAL')
  };
  if (aiStreamMaxTotalBytes < aiStreamMaxEventBytes + 512) throw new Error('VIRGOSCORPIO_HUB_AI_STREAM_MAX_TOTAL_BYTES must exceed MAX_EVENT_BYTES by at least 512 bytes.');
  if (aiStreamingEnabled && env.NODE_ENV === 'production' && (!injectedAIStreamLimiter || typeof injectedAIStreamLimiter.acquire !== 'function')) {
    throw new Error('Public AI streaming in production requires an injected distributed aiStreamLimiter; process-local quotas are not production-safe.');
  }
  if (aiStreamingEnabled && env.NODE_ENV === 'production' && (!injectedAIStreamRateLimiter || typeof injectedAIStreamRateLimiter.consume !== 'function')) {
    throw new Error('Public AI streaming in production requires an injected distributed aiStreamRateLimiter; process-local request limits are not production-safe.');
  }
  const aiStreamLimiter = injectedAIStreamLimiter || (aiStreamingEnabled && env.NODE_ENV !== 'production'
    ? createMemoryRealtimeConnectionLimiter({ limits: aiStreamLimits, leaseMs: aiStreamMaxDurationMs + (2 * aiStreamMaxDrainMs) + 5_000 })
    : null);
  const aiStreamRequestRateLimiter = injectedAIStreamRateLimiter || (aiStreamingEnabled && env.NODE_ENV !== 'production'
    ? Object.freeze({ consume: async ({ siteId, principalId }) => allowAIStreamRequest(siteId + ':' + principalId) })
    : null);
  // Dedicated per-IP budget for the unauthenticated Stripe webhook, enforced before its body is buffered.
  const allowWebhookRequest = createRateLimiter(env, { maxKey: 'STRIPE_WEBHOOK_RATE_LIMIT_MAX_REQUESTS', defaultMax: 300 });
  const webhookBodyTimeoutMs = boundedInt(env.STRIPE_WEBHOOK_BODY_TIMEOUT_MS, 10_000, 1_000, 60_000, 'STRIPE_WEBHOOK_BODY_TIMEOUT_MS');
  // Process-wide cap on simultaneous anonymous asset deliveries. Each delivery buffers a whole object
  // (up to the library ceiling), so bounding concurrency bounds aggregate memory, storage reads and hashing.
  const maxPublicDeliveries = boundedInt(env.PUBLIC_ASSET_MAX_CONCURRENCY, 4, 1, 8, 'PUBLIC_ASSET_MAX_CONCURRENCY');
  let activePublicDeliveries = 0;
  function reservePublicDelivery(res, requestId) {
    if (activePublicDeliveries >= maxPublicDeliveries) {
      res.setHeader('retry-after', '1');
      sendJson(res, 503, { error: 'Public asset delivery capacity is exhausted. Retry shortly.', code: 'ERR_VIRGOSCORPIO_HUB_PUBLIC_ASSET_BUSY', requestId });
      return false;
    }
    activePublicDeliveries += 1;
    let released = false;
    // The slot is held until the response is fully flushed or the connection is closed, because the buffer is retained until then.
    const release = () => { if (!released) { released = true; activePublicDeliveries -= 1; } };
    res.once('close', release);
    res.once('finish', release);
    return true;
  }
  const ai = aiService || createAIService({
    env,
    audit: event => structuredLogger.emit(event.succeeded ? 'info' : 'warn', 'virgoscorpio_hub.ai.audit', {
      component: 'ai',
      operation: event.action,
      outcome: event.succeeded ? 'success' : 'failure',
      elapsedMs: event.elapsedMs,
      code: event.errorCode
    })
  });
  const modelCatalogRequired = parseAIModelCatalogRequired(env.AI_MODEL_CATALOG_REQUIRED);
  const modelCatalogConfigured = env.AI_MODEL_CATALOG_JSON !== undefined && env.AI_MODEL_CATALOG_JSON !== '';
  const providerPricingRequired = parseAIProviderPricingRequired(env.AI_PROVIDER_PRICING_REQUIRED);
  const providerPricingConfigured = env.AI_PROVIDER_PRICING_JSON !== undefined && env.AI_PROVIDER_PRICING_JSON !== '';
  const providerBudgetRequired = parseAIProviderBudgetRequired(env.AI_PROVIDER_BUDGET_REQUIRED);
  const providerBudgetConfigured = env.AI_PROVIDER_BUDGET_JSON !== undefined && env.AI_PROVIDER_BUDGET_JSON !== '';
  const defaultHealthProbeConfigured = env.AI_PROVIDER_HEALTH_PROBE_JSON !== undefined && env.AI_PROVIDER_HEALTH_PROBE_JSON !== '';
  const defaultAIProviderInfo = modelCatalogRequired || modelCatalogConfigured || defaultHealthProbeConfigured ||
    providerPricingRequired || providerPricingConfigured || providerBudgetRequired || providerBudgetConfigured
    ? { ...ai.providerInfo(), ...(env.AI_PROVIDER_ACCOUNT_REF !== undefined
      ? { providerAccountRef: env.AI_PROVIDER_ACCOUNT_REF } : {}) }
    : null;
  const aiModelCatalog = modelCatalogRequired || modelCatalogConfigured
    ? createAIModelCatalog({
      rawJson: env.AI_MODEL_CATALOG_JSON,
      required: modelCatalogRequired,
      scope: 'api',
      providers: [{ profileId: 'api-default', providerInfo: defaultAIProviderInfo }]
    })
    : null;
  const dataProcessingPolicyRequired = parseAIDataProcessingPolicyRequired(env.AI_DATA_PROCESSING_POLICY_REQUIRED);
  const dataProcessingPolicyConfigured = env.AI_DATA_PROCESSING_POLICY_JSON !== undefined &&
    env.AI_DATA_PROCESSING_POLICY_JSON !== '';
  if ((dataProcessingPolicyRequired || dataProcessingPolicyConfigured) &&
      typeof ai.deploymentInfo !== 'function') {
    throw fail(500, 'ERR_VIRGOSCORPIO_HUB_AI_DATA_PROCESSING_POLICY',
      'The configured AI service does not expose a validated deployment binding for data-processing policy enforcement.');
  }
  const aiDataProcessingPolicy = dataProcessingPolicyRequired || dataProcessingPolicyConfigured
    ? createAIDataProcessingPolicy({
      rawJson: env.AI_DATA_PROCESSING_POLICY_JSON,
      required: dataProcessingPolicyRequired,
      scope: 'api',
      providers: [{ profileId: 'api-default', providerInfo: ai.deploymentInfo() }]
    })
    : null;
  const aiProviderPricingCatalog = providerPricingRequired || providerPricingConfigured
    ? createAIProviderPricingCatalog({
      rawJson: env.AI_PROVIDER_PRICING_JSON,
      required: providerPricingRequired,
      scope: 'api',
      providers: [{ profileId: 'api-default', providerInfo: defaultAIProviderInfo }]
    })
    : null;
  const aiProviderBudgetCatalog = providerBudgetRequired || providerBudgetConfigured
    ? createAIProviderBudgetCatalog({
      rawJson: env.AI_PROVIDER_BUDGET_JSON,
      required: providerBudgetRequired,
      scope: 'api',
      providers: [{ profileId: 'api-default', providerInfo: defaultAIProviderInfo }],
      pricingCatalog: aiProviderPricingCatalog,
      modelCatalog: aiModelCatalog,
      maxOutputTokens: boundedInt(env.AI_MAX_OUTPUT_TOKENS, 6_000, 1, 128_000, 'AI_MAX_OUTPUT_TOKENS')
    })
    : null;
  const providerOperationsPolicyRequired = parseAIProviderOperationsPolicyRequired(
    env.AI_PROVIDER_OPERATIONS_POLICY_REQUIRED
  );
  const providerOperationsPolicyConfigured = env.AI_PROVIDER_OPERATIONS_POLICY_JSON !== undefined &&
    env.AI_PROVIDER_OPERATIONS_POLICY_JSON !== '';
  if ((providerOperationsPolicyRequired || providerOperationsPolicyConfigured) &&
      typeof ai.deploymentInfo !== 'function') {
    throw fail(500, 'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_OPERATIONS_POLICY',
      'The configured AI service does not expose a validated deployment binding for operations ownership enforcement.');
  }
  if (providerOperationsPolicyRequired || providerOperationsPolicyConfigured) {
    createAIProviderOperationsPolicy({
      rawJson: env.AI_PROVIDER_OPERATIONS_POLICY_JSON,
      required: providerOperationsPolicyRequired,
      scope: 'api',
      providers: [{ profileId: 'api-default', providerInfo: ai.deploymentInfo() }]
    });
  }
  let defaultAIProviderHealthProbe = null;
  if (defaultHealthProbeConfigured) {
    const rawHealthProbe = env.AI_PROVIDER_HEALTH_PROBE_JSON;
    if (typeof rawHealthProbe !== 'string' || Buffer.byteLength(rawHealthProbe, 'utf8') > 4096) {
      throw fail(500, 'ERR_VIRGOSCORPIO_HUB_AI_HEALTH_CONFIG',
        'AI_PROVIDER_HEALTH_PROBE_JSON must be a JSON object no larger than 4096 bytes.');
    }
    let parsedHealthProbe;
    try {
      parsedHealthProbe = JSON.parse(rawHealthProbe);
    } catch {
      throw fail(500, 'ERR_VIRGOSCORPIO_HUB_AI_HEALTH_CONFIG',
        'AI_PROVIDER_HEALTH_PROBE_JSON must contain valid JSON.');
    }
    try {
      defaultAIProviderHealthProbe = parseAIProviderHealthProbe(parsedHealthProbe, {
        adapter: defaultAIProviderInfo.provider,
        baseUrl: env.AI_BASE_URL
      });
    } catch {
      throw fail(500, 'ERR_VIRGOSCORPIO_HUB_AI_HEALTH_CONFIG',
        'AI_PROVIDER_HEALTH_PROBE_JSON is invalid for the configured default AI provider.');
    }
  }
  const defaultAIProviderHealthProfile = defaultAIProviderHealthProbe
    ? Object.freeze({
      id: 'api-default',
      adapter: defaultAIProviderInfo.provider,
      baseUrl: env.AI_BASE_URL,
      healthProbe: defaultAIProviderHealthProbe
    })
    : null;
  const defaultAIProviderHealthMonitor = defaultAIProviderHealthProfile
    ? createAIProviderHealthMonitor({ fetchImpl: aiProviderHealthFetch })
    : null;
  async function assertDefaultAIProviderHealthEligible() {
    if (!defaultAIProviderHealthMonitor) return null;
    const health = await defaultAIProviderHealthMonitor.evaluate(defaultAIProviderHealthProfile);
    structuredLogger.emit(health.state === 'healthy' ? 'info' : 'warn',
      'virgoscorpio_hub.ai.provider_health_eligibility', {
        component: 'ai',
        operation: 'provider_health_eligibility',
        profileId: 'api-default',
        healthState: health.state,
        healthReason: health.reason,
        eligible: health.eligible,
        ...(Number.isFinite(health.ageMs) ? { ageMs: health.ageMs } : {}),
        ...(Number.isFinite(health.latencyMs) ? { latencyMs: health.latencyMs } : {})
      });
    if (!health.eligible) {
      throw fail(503, 'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_UNAVAILABLE',
        'The configured AI provider is not currently health-eligible.');
    }
    return health;
  }
  const registry = createWidgetRegistry();
  let localPool = pool || null; let store = contentStore || null;
  if (!store && env.DATABASE_URL) { localPool = localPool || createPostgresPool(env); store = createPostgresStore({ pool: localPool }); }
  if (aiProviderBudgetCatalog?.configured && (!localPool || typeof localPool.connect !== 'function')) {
    throw fail(500, 'ERR_VIRGOSCORPIO_HUB_AI_BUDGET_DATABASE_REQUIRED',
      'AI provider budgets require transactional PostgreSQL and durable AI task records.');
  }
  const aiTaskStore = injectedAITaskStore || (localPool ? createAITaskStore({ pool: localPool }) : null);
  const aiTaskQueueStore = injectedAITaskQueueStore || (localPool && env.VIRGOSCORPIO_HUB_AI_QUEUE_ENCRYPTION_KEY
    ? createAITaskQueueStore({
      pool: localPool, ...getAITaskPayloadCipherOptions(env),
      budgetReservationsEnabled: providerBudgetRequired || providerBudgetConfigured
    })
    : null);
  async function getAvailableAITaskStore() {
    if (!aiTaskStore) return null;
    if (typeof aiTaskStore.isAvailable !== 'function') return aiTaskStore;
    try {
      return await aiTaskStore.isAvailable() ? aiTaskStore : null;
    } catch (error) {
      structuredLogger.emit('warn', 'virgoscorpio_hub.ai.task_store_unavailable', {
        component: 'ai',
        operation: 'task_store_availability',
        code: error?.code || 'ERR_VIRGOSCORPIO_HUB_AI_TASKS_UNAVAILABLE'
      });
      return null;
    }
  }
  async function getAvailableAITaskQueueStore() {
    if (!aiTaskQueueStore) return null;
    if (typeof aiTaskQueueStore.isAvailable !== 'function') return aiTaskQueueStore;
    try {
      return await aiTaskQueueStore.isAvailable() ? aiTaskQueueStore : null;
    } catch (error) {
      structuredLogger.emit('warn', 'virgoscorpio_hub.ai.queue_store_unavailable', {
        component: 'ai',
        operation: 'queue_store_availability',
        code: error?.code || 'ERR_VIRGOSCORPIO_HUB_AI_QUEUE_UNAVAILABLE'
      });
      return null;
    }
  }
  async function getAvailableAIAdmissionQueueStore() {
    if (!isAIQueueAdmissionEnabled(env)) return null;
    return getAvailableAITaskQueueStore();
  }
  const identity = identityService || (localPool ? createIdentityService({
    pool: localPool,
    env,
    onAuthorizationChange: async change => {
      try {
        if (realtimeBridge) await realtimeBridge.invalidateAuthorization(change);
        else realtimeHub?.invalidateAuthorization?.(change);
      } catch (error) {
        structuredLogger.emit('error', 'virgoscorpio_hub.realtime.authorization_invalidation_failed', { component: 'realtime', code: error?.code || 'ERR_REALTIME_INVALIDATION' });
        realtimeHub?.invalidateAuthorization?.(change);
      }
    }
  }) : null);
  // Use a shared PostgreSQL-backed SAML cache so request IDs are validated and consumed across replicas.
  const samlAuth = env.SAML_ENABLED === 'true' ? createSamlAuthenticator({ env, pool: localPool }) : null;
  const mediaStore = injectedMediaStore || (localPool ? (env.MEDIA_DRIVER === 's3' ? createS3MediaStore({ pool: localPool, env }) : createLocalMediaStore({ pool: localPool, root: env.MEDIA_ROOT || path.resolve(process.cwd(), 'var', 'media') })) : null);
  const maxLibraryFileBytes = boundedInt(env.VIRGOSCORPIO_HUB_LIBRARY_MAX_FILE_BYTES, 50 * 1024 * 1024, 1024, 50 * 1024 * 1024, 'VIRGOSCORPIO_HUB_LIBRARY_MAX_FILE_BYTES');
  const maxLibraryBody = boundedInt(env.VIRGOSCORPIO_HUB_LIBRARY_MAX_BODY_BYTES, MAX_LIBRARY_BODY_DEFAULT, 16 * 1024 * 1024, 80 * 1024 * 1024, 'VIRGOSCORPIO_HUB_LIBRARY_MAX_BODY_BYTES');
  const maxLibrarySiteBytes = boundedInt(env.VIRGOSCORPIO_HUB_LIBRARY_MAX_SITE_BYTES, DEFAULT_MAX_SITE_BYTES, 1024 * 1024, Number.MAX_SAFE_INTEGER, 'VIRGOSCORPIO_HUB_LIBRARY_MAX_SITE_BYTES');
  const maxLibrarySiteObjects = boundedInt(env.VIRGOSCORPIO_HUB_LIBRARY_MAX_SITE_OBJECTS, DEFAULT_MAX_SITE_OBJECTS, 1, 10_000_000, 'VIRGOSCORPIO_HUB_LIBRARY_MAX_SITE_OBJECTS');
  const libraryStorageAdapter = createCloudStorageAdapterFromEnv({ env });
  const malwareScanner = String(env.LIBRARY_MALWARE_SCANNER || '').toLowerCase() === 'clamdscan' ? createClamDScanScanner({ executable: env.CLAMDSCAN_PATH || 'clamdscan', timeoutMs: Number(env.LIBRARY_MALWARE_SCAN_TIMEOUT_MS || 20000), maxBytes: maxLibraryFileBytes }) : null;
  const libraryStore = injectedLibraryStore || (localPool ? createLibraryStore({ pool: localPool, root: env.LIBRARY_ROOT || path.resolve(process.cwd(), 'var', 'library'), maxFileBytes: maxLibraryFileBytes, maxSiteBytes: maxLibrarySiteBytes, maxSiteObjects: maxLibrarySiteObjects, storageAdapter: libraryStorageAdapter, malwareScanner, requireMalwareScan: env.NODE_ENV === 'production' }) : null);
  const firewall = createFirewall({ pool: localPool, env, cacheTtlMs: boundedInt(env.VIRGOSCORPIO_HUB_FIREWALL_CACHE_MS, 5000, 500, 60_000, 'VIRGOSCORPIO_HUB_FIREWALL_CACHE_MS') });
  const sandboxRunner = pluginRunner || createRemotePluginRunner({
    url: env.VIRGOSCORPIO_HUB_PLUGIN_RUNNER_URL, token: env.VIRGOSCORPIO_HUB_PLUGIN_RUNNER_TOKEN,
    timeoutMs: boundedInt(env.PLUGIN_TIMEOUT_MS, 8000, 100, 30_000, 'PLUGIN_TIMEOUT_MS'),
    allowHttpInternal: env.PLUGIN_RUNNER_ALLOW_HTTP_INTERNAL === 'true'
  });
  const secureCookies = env.NODE_ENV === 'production' || env.SESSION_COOKIE_SECURE === 'true';
  const authRoutes = createAuthRouteHandlers({
    identity, samlAuth, env, secureCookies, maxBody, allowRequest,
    sendJson, fail, readJson, readForm, sameSecret
  });
  const contentTypeRouteHandler = createContentTypeRouteHandler({ normalizeSlug });
  const requestMetrics = createRequestMetrics();
  const realtimeMetrics = injectedRealtimeMetrics || createRealtimeMetrics();
  const realtimeEnabled = env.VIRGOSCORPIO_HUB_REALTIME_ENABLED === 'true';
  const configuredPresenceStore = String(env.VIRGOSCORPIO_HUB_PRESENCE_STORE || 'memory').toLowerCase();
  if (!['memory', 'redis'].includes(configuredPresenceStore)) {
    throw new Error('VIRGOSCORPIO_HUB_PRESENCE_STORE must be memory or redis.');
  }
  if (realtimeEnabled && env.NODE_ENV === 'production' && (!injectedRealtimeHub || typeof injectedRealtimeHub.invalidateAuthorization !== 'function' || !injectedPresenceService || !injectedRealtimeConnectionLimiter)) {
    throw new Error('Real-time services in production require injected distributed event, presence and connection-quota adapters with authorization invalidation support; in-memory preview adapters are not production-safe.');
  }
  if (realtimeEnabled && configuredPresenceStore === 'redis' && !injectedPresenceService) {
    throw new Error('The Redis presence store requires an asynchronously connected presenceService to be injected.');
  }
  if (realtimeEnabled && configuredPresenceStore === 'redis' && !injectedRealtimeBridge) {
    throw new Error('The Redis presence store requires an attached cross-instance realtimeBridge for Pub/Sub fan-out.');
  }
  if (realtimeEnabled && configuredPresenceStore === 'redis' && !injectedRealtimeConnectionLimiter) {
    throw new Error('Redis-backed real-time requires a distributed connection-quota adapter; memory quotas are not valid for multi-instance mode.');
  }
  if (realtimeEnabled && configuredPresenceStore === 'redis' &&
      typeof realtimeBridge?.publishDocumentOperation !== 'function') {
    throw new Error('Redis-backed real-time requires a realtimeBridge with publishDocumentOperation().');
  }
  if (realtimeEnabled && env.NODE_ENV === 'production' &&
      (realtimeBridge
        ? typeof realtimeBridge.publishDocumentOperation !== 'function'
        : typeof injectedDocumentPublisher !== 'function')) {
    throw new Error('Production real-time requires a document publisher backed by the distributed realtime bridge.');
  }
  realtimeHub = injectedRealtimeHub || (realtimeEnabled && env.NODE_ENV !== 'production'
    ? createRealtimeHub({
      authorizeSubscribe: async ({ principal, sessionId, siteId, topic }) => {
        if (topic === 'presence') {
          if (principal.isDeveloper) return env.NODE_ENV !== 'production';
          if (!identity || !sessionId || typeof identity.isSessionActive !== 'function') return false;
          if (!(await identity.isSessionActive({ userId: principal.id, sessionId }))) return false;
          return Boolean(await identity.authorizeSite(principal.id, siteId, 'content:read'));
        }
        const documentMatch = /^document:([0-9a-f-]{36})$/i.exec(topic);
        if (!documentMatch || !store) return false;
        const document = await store.getById({ siteId, id: documentMatch[1] }).catch(() => null);
        if (!document || document.content_type !== 'page' || document.status !== 'draft') return false;
        if (principal.isDeveloper) return env.NODE_ENV !== 'production';
        if (!identity || !sessionId || typeof identity.isSessionActive !== 'function') return false;
        if (!(await identity.isSessionActive({ userId: principal.id, sessionId }))) return false;
        if (await identity.authorizeSite(principal.id, siteId, 'content:edit')) return true;
        return document.created_by === principal.id &&
          Boolean(await identity.authorizeSite(principal.id, siteId, 'content:edit:own'));
      },
      metrics: realtimeMetrics
    })
    : null);
  const presence = injectedPresenceService || (realtimeEnabled && env.NODE_ENV !== 'production' && configuredPresenceStore === 'memory'
    ? createPresenceService({
      adapter: createMemoryPresenceAdapter({ metrics: realtimeMetrics }),
      metrics: realtimeMetrics
    })
    : null);
  const realtimeConnectionLimiter = injectedRealtimeConnectionLimiter || (realtimeEnabled && env.NODE_ENV !== 'production'
    ? createMemoryRealtimeConnectionLimiter({
      limits: {
        maxGlobal: boundedInt(env.VIRGOSCORPIO_HUB_REALTIME_MAX_CONNECTIONS, 10_000, 1, 100_000, 'VIRGOSCORPIO_HUB_REALTIME_MAX_CONNECTIONS'),
        maxPerSite: boundedInt(env.VIRGOSCORPIO_HUB_REALTIME_MAX_CONNECTIONS_PER_SITE, 500, 1, 100_000, 'VIRGOSCORPIO_HUB_REALTIME_MAX_CONNECTIONS_PER_SITE'),
        maxPerPrincipal: boundedInt(env.VIRGOSCORPIO_HUB_REALTIME_MAX_CONNECTIONS_PER_PRINCIPAL, 4, 1, 1_000, 'VIRGOSCORPIO_HUB_REALTIME_MAX_CONNECTIONS_PER_PRINCIPAL')
      },
      leaseMs: boundedInt(env.VIRGOSCORPIO_HUB_REALTIME_CONNECTION_LEASE_MS, 45_000, 5_000, 300_000, 'VIRGOSCORPIO_HUB_REALTIME_CONNECTION_LEASE_MS'),
      metrics: realtimeMetrics
    }) : null);
  const documentPublisher = injectedDocumentPublisher
    || (realtimeBridge && typeof realtimeBridge.publishDocumentOperation === 'function'
      ? input => realtimeBridge.publishDocumentOperation(input)
      : realtimeHub
        ? async ({ siteId, contentId, sequence, originConnectionId = null, operation }) => {
          const local = await realtimeHub.publish({
            siteId,
            topic: 'document:' + contentId,
            payload: {
              kind: 'document.operation',
              sequence,
              originConnectionId,
              operation
            }
          });
          return { ...local, relayPublished: null, degraded: false };
        }
        : null);
  const realtimeGateway = realtimeHub ? createSseGateway({ hub: realtimeHub, metrics: realtimeMetrics, connectionLimiter: realtimeConnectionLimiter }) : null;
  const realtimeWebSocketGateway = realtimeHub && presence ? createWebSocketGateway({
    hub: realtimeHub,
    presence,
    store,
    authorizeDocument: authorizeCollaborationDocument,
    applyDocumentOperation: applyAuthorizedCollaborationOperation,
    connectionLimiter: realtimeConnectionLimiter,
    publishPresence: realtimeBridge ? input => realtimeBridge.publish(input) : input => realtimeHub.publish(input),
    publishDocumentOperation: documentPublisher,
    heartbeatMs: realtimeHeartbeatMs,
    metrics: realtimeMetrics
  }) : null;
  const realtimeBridgeReady = realtimeBridge ? Promise.resolve().then(() => realtimeBridge.attach(realtimeHub)) : Promise.resolve();

  async function authenticate(req) {
    const cookies = parseCookies(req.headers.cookie || '');
    const bearer = parseBearer(req);
    if (identity) {
      // A valid explicit bearer credential is non-ambient authentication; browser
      // cookies are handled separately and always receive CSRF checks on writes.
      // Authenticate the candidate credential through the identity store; only
      // the returned server-side session record can establish bearer identity.
      const bearerSession = await identity.authenticate(bearer || '');
      if (bearerSession) {
        return { mode: 'session', sessionToken: bearer, sessionId: bearerSession.sessionId, expiresAt: bearerSession.expiresAt, user: bearerSession.user, memberships: bearerSession.memberships };
      }
      const cookieSessionToken = cookies.vsh_session;
      if (cookieSessionToken) {
        const cookieSession = await identity.authenticate(cookieSessionToken);
        if (cookieSession) {
          if (UNSAFE_METHODS.has(req.method)) {
            const origin = req.headers.origin;
            const expectedOrigin = `${secureCookies ? 'https' : (req.socket.encrypted ? 'https' : 'http')}://${req.headers.host}`;
            if (typeof origin !== 'string' || origin !== expectedOrigin) throw fail(403, 'ERR_VIRGOSCORPIO_HUB_CSRF', 'A matching same-origin Origin header is required for cookie-authenticated writes.');
            const header = req.headers['x-csrf-token'];
            if (!header || !safeCsrfCookie(cookies.vsh_csrf, header) || !(await identity.validateCsrf(cookieSessionToken, header))) throw fail(403, 'ERR_VIRGOSCORPIO_HUB_CSRF', 'A valid CSRF token is required.');
          }
          return { mode: 'session', sessionToken: cookieSessionToken, sessionId: cookieSession.sessionId, expiresAt: cookieSession.expiresAt, user: cookieSession.user, memberships: cookieSession.memberships };
        }
      }
    }
    if (env.NODE_ENV !== 'production' && devToken && sameSecret(bearer, devToken)) {
      return { mode: 'development-token', user: { id: null, email: 'developer@localhost', displayName: 'Local Developer', status: 'active' }, memberships: [], isDeveloper: true };
    }
    return null;
  }
  async function enforceSiteFirewall(req, url, siteId) {
    const result = await firewall.evaluate({ ip: req?.socket?.remoteAddress || 'unknown', path: url.pathname, userAgent: String(req?.headers?.['user-agent'] || '').slice(0, 500), siteId: String(siteId || '').toLowerCase() || null });
    if (result.action === 'deny') throw fail(403, 'ERR_VIRGOSCORPIO_HUB_FIREWALL_DENY', 'Request blocked by VirgoScorpio Hub firewall policy.');
    if (result.action === 'challenge') throw fail(403, 'ERR_VIRGOSCORPIO_HUB_FIREWALL_CHALLENGE', 'This request requires an additional verification step.');
    if (result.action === 'rate_limit') throw fail(429, 'ERR_VIRGOSCORPIO_HUB_FIREWALL_RATE_LIMIT', 'Firewall rate limit exceeded.');
  }
  async function siteIdFor({ req, url, body, actor, required = true, routeSiteId, requireMembership = true }) {
    const querySiteIds = url.searchParams.getAll('siteId');
    if (querySiteIds.length > 1) {
      throw fail(400, 'ERR_VIRGOSCORPIO_HUB_SITE_CONTEXT_MISMATCH', 'Provide a siteId query parameter only once.');
    }
    const selectorEntries = [
      ['route', routeSiteId],
      ['header', req.headers['x-virgoscorpio-hub-site-id']],
      ['query', querySiteIds[0]],
      ['body', body?.siteId],
    ].filter(([, value]) => value !== undefined && value !== null && value !== '');
    if (selectorEntries.some(([, value]) => typeof value !== 'string')) {
      throw fail(400, 'ERR_VIRGOSCORPIO_HUB_INVALID_SITE_ID', 'siteId must be a valid UUID.');
    }
    const distinctSiteIds = new Set(selectorEntries.map(([, value]) => value.toLowerCase()));
    if (distinctSiteIds.size > 1) {
      throw fail(400, 'ERR_VIRGOSCORPIO_HUB_SITE_CONTEXT_MISMATCH', 'All site selectors in the request must identify the same site.');
    }
    const fromRequest = selectorEntries[0]?.[1];
    let siteId = typeof fromRequest === 'string' ? fromRequest : '';
    if (!siteId && actor.isDeveloper) siteId = env.VIRGOSCORPIO_HUB_DEFAULT_SITE_ID || '';
    if (!siteId && actor.memberships.length === 1) siteId = actor.memberships[0].siteId;
    if (!siteId && !required) return null;
    if (!siteId && actor.memberships.length > 1) throw fail(400, 'ERR_VIRGOSCORPIO_HUB_SITE_REQUIRED', 'Select a site using x-virgoscorpio-hub-site-id or siteId.');
    if (!siteId) throw fail(400, 'ERR_VIRGOSCORPIO_HUB_SITE_REQUIRED', 'A siteId is required for this operation.');
    if (!ID_RE.test(siteId)) throw fail(400, 'ERR_VIRGOSCORPIO_HUB_INVALID_SITE_ID', 'siteId must be a valid UUID.');

    // Re-evaluate the firewall with the resolved site so site-scoped rules apply to routes
    // that select the tenant by query, header, body or membership rather than by path.
    await enforceSiteFirewall(req, url, siteId);

    if (requireMembership && !actor.isDeveloper && !(await identity.authorizeSite(actor.user.id, siteId, 'content:read'))) {
      // Read membership directly; the requested capability is checked by route-specific authorization below.
      const hasMembership = actor.memberships.some(item => item.siteId === siteId);
      if (!hasMembership) throw fail(403, 'ERR_VIRGOSCORPIO_HUB_TENANT_FORBIDDEN', 'You are not a member of this site.');
    }
    return siteId;
  }
  async function requireCapability(actor, siteId, capability) {
    if (actor.isDeveloper) return true;
    if (!identity || !(await identity.authorizeSite(actor.user.id, siteId, capability))) throw fail(403, 'ERR_VIRGOSCORPIO_HUB_FORBIDDEN', `The ${capability} capability is required for this site.`);
    return true;
  }
  async function requireRealtimeCapability(actor, siteId) {
    try {
      return await requireCapability(actor, siteId, 'content:read');
    } catch (error) {
      try { realtimeMetrics.increment('authorization_denials_total'); } catch {}
      throw error;
    }
  }
  async function authorizeCollaborationDocument({ principal, sessionId, siteId, contentId }) {
    if (!store || typeof store.getById !== 'function') return false;
    const document = await store.getById({ siteId, id: contentId }).catch(() => null);
    if (!document || document.content_type !== 'page' || document.status !== 'draft') return false;
    if (principal?.isDeveloper === true) return env.NODE_ENV !== 'production';
    if (!identity || !sessionId || typeof identity.isSessionActive !== 'function') return false;
    if (!(await identity.isSessionActive({ userId: principal?.id, sessionId }))) return false;
    if (await identity.authorizeSite(principal.id, siteId, 'content:edit')) return true;
    return document.created_by === principal.id &&
      Boolean(await identity.authorizeSite(principal.id, siteId, 'content:edit:own'));
  }
  async function applyAuthorizedCollaborationOperation({ principal, sessionId, siteId, contentId, operation }) {
    if (!store || typeof store.getById !== 'function' ||
        typeof store.applyCollaborationOperation !== 'function') {
      throw fail(503, 'ERR_VIRGOSCORPIO_HUB_REALTIME_UNAVAILABLE', 'Transactional collaboration writes are unavailable.');
    }
    const developer = principal?.isDeveloper === true;
    const actorId = developer ? null : principal?.id;
    if (!developer) {
      if (!actorId || !identity || !sessionId ||
          typeof identity.isSessionActive !== 'function' ||
          !(await identity.isSessionActive({ userId: actorId, sessionId }))) {
        throw fail(403, 'ERR_VIRGOSCORPIO_HUB_REALTIME_FORBIDDEN', 'The authenticated session is no longer active.');
      }
    }

    const append = async queryable => {
      let ownOnly = false;
      if (!developer) {
        try {
          const scope = await getContentEditScopeInTransaction(
            queryable,
            { actor: { isDeveloper: false, user: { id: actorId } }, fail },
            siteId,
            actorId
          );
          ownOnly = scope.ownOnly;
        } catch (error) {
          if (error?.statusCode === 403 || error?.code === 'ERR_VIRGOSCORPIO_HUB_FORBIDDEN') {
            throw fail(403, 'ERR_VIRGOSCORPIO_HUB_REALTIME_FORBIDDEN', 'The principal no longer has collaboration edit permission.');
          }
          throw error;
        }
        // Lock session revocation against the definitive append as well. The
        // session row remains shared-locked until this transaction commits.
        if (!(await identity.isSessionActive({ userId: actorId, sessionId }, queryable))) {
          throw fail(403, 'ERR_VIRGOSCORPIO_HUB_REALTIME_FORBIDDEN', 'The authenticated session is no longer active.');
        }
      }

      const document = await store.getById({
        siteId,
        id: contentId,
        queryable,
        forUpdate: true
      });
      if (!document || String(document.site_id).toLowerCase() !== String(siteId).toLowerCase() ||
          document.content_type !== 'page') {
        throw fail(404, 'ERR_VIRGOSCORPIO_HUB_CONTENT_NOT_FOUND', 'Page not found.');
      }
      if (document.status !== 'draft') {
        throw fail(409, 'ERR_VIRGOSCORPIO_HUB_COLLABORATION_NOT_DRAFT', 'Collaborative editing is available only while content is a draft.');
      }
      if (ownOnly && String(document.created_by).toLowerCase() !== String(actorId).toLowerCase()) {
        throw fail(403, 'ERR_VIRGOSCORPIO_HUB_REALTIME_FORBIDDEN', 'The principal cannot edit another author draft.');
      }

      return store.applyCollaborationOperation({
        siteId,
        contentId,
        actorId,
        operation,
        queryable
      });
    };

    if (canUseTransactionalContentAccess()) {
      return withTransaction(localPool, append);
    }
    if (env.NODE_ENV === 'production') {
      throw fail(503, 'ERR_VIRGOSCORPIO_HUB_REALTIME_UNAVAILABLE', 'Production WebSocket collaboration writes require transaction-bound edit authorization.');
    }
    // Keep non-production injected-store compatibility, but do not mistake this
    // pool-backed fallback for the production authorization boundary.
    if (!(await authorizeCollaborationDocument({ principal, sessionId, siteId, contentId }))) {
      throw fail(403, 'ERR_VIRGOSCORPIO_HUB_REALTIME_FORBIDDEN', 'The principal cannot edit this draft.');
    }
    return store.applyCollaborationOperation({ siteId, contentId, actorId, operation });
  }
  async function canEditContent(actor, siteId, content) {
    if (actor.isDeveloper) return;
    if (await identity.authorizeSite(actor.user.id, siteId, 'content:edit')) return;
    if (content?.created_by === actor.user.id && await identity.authorizeSite(actor.user.id, siteId, 'content:edit:own')) return;
    throw fail(403, 'ERR_VIRGOSCORPIO_HUB_FORBIDDEN', 'You cannot edit this content.');
  }
  function assertPageContent(content) {
    if (!content || content.content_type !== 'page') {
      throw fail(404, 'ERR_VIRGOSCORPIO_HUB_CONTENT_NOT_FOUND', 'Page not found.');
    }
    return content;
  }
  async function ensureSiteCapabilityForAI(actor, url, body, capability = 'ai:use', req = null) {
    const siteId = await siteIdFor({ req: req || { headers: {} }, url, body, actor, required: false });
    if (siteId) await requireCapability(actor, siteId, capability);
    else if (!actor.isDeveloper) {
      const allowed = actor.memberships.some(m => m.capabilities.includes(capability) || m.capabilities.includes('site:manage'));
      if (!allowed) throw fail(403, 'ERR_VIRGOSCORPIO_HUB_FORBIDDEN', `The ${capability} capability is required.`);
    }
    return siteId;
  }
  const aiTaskRoutes = createAITaskRouteHandlers({
    getTaskStore: getAvailableAITaskStore,
    getQueueStore: getAvailableAITaskQueueStore,
    getProviderInfo: () => ai.providerInfo(),
    ensureSiteCapability: (actor, url, req) => ensureSiteCapabilityForAI(actor, url, {}, 'ai:use', req),
    readWithSiteCapabilityInTransaction: async ({ actor, siteId, capability, read }) => {
      if (!localPool) {
        throw fail(503, 'ERR_VIRGOSCORPIO_HUB_AI_TASKS_UNAVAILABLE', 'Transaction-bound AI task authorization requires PostgreSQL.');
      }
      return withTransaction(localPool, async client => {
        await assertSiteCapabilityInTransaction(
          client,
          { actor, fail },
          siteId,
          actor.user?.id || null,
          capability
        );
        return read(client);
      });
    },
    sendJson,
    fail
  });
  const aiTaskAdmission = localPool && typeof localPool.connect === 'function' ? createAITaskAdmissionService({
    pool: localPool,
    withTransaction,
    getQueueStore: getAvailableAIAdmissionQueueStore,
    authorizeCapability: async ({ queryable, actor, siteId, capability }) => {
      await assertSiteCapabilityInTransaction(
        queryable,
        { actor, fail },
        siteId,
        actor.user?.id || null,
        capability
      );
    },
    authorizeRequest: ({ queryable, siteId, payload }) =>
      getAIRequestGovernance({ siteId, body: payload, queryable }),
    reserveUsage: ({ queryable, actor, siteId, body, action, inputChars, governance }) =>
      reserveAIUsage({ actor, siteId, body, action, inputChars, queryable, governance })
  }) : null;
  const aiTaskSubmissionRoutes = createAITaskSubmissionRouteHandlers({
    readJson,
    maxBodyBytes: Math.min(maxBody, MAX_AI_TASK_BODY_BYTES),
    ensureSiteCapability: (actor, url, body, req) =>
      ensureSiteCapabilityForAI(actor, url, body, 'ai:use', req),
    admit: options => {
      if (!aiTaskAdmission) {
        throw fail(503, 'ERR_VIRGOSCORPIO_HUB_AI_QUEUE_UNAVAILABLE',
          'Durable AI task admission requires PostgreSQL and encrypted queue configuration.');
      }
      return aiTaskAdmission.admit(options);
    },
    sendJson,
    fail
  });
  async function prepareAIPageDraftContext({ actor, siteId, body }) {
    const contentIds = parseAIContextContentIds(body.contextContentIds);
    if (contentIds.length === 0) {
      return {
        body,
        siteContext: body.siteContext || '',
        inputChars: String(body.prompt || '').length + String(body.siteContext || '').length
      };
    }
    if (!siteId) {
      throw fail(400, 'ERR_VIRGOSCORPIO_HUB_AI_CONTEXT_SITE_REQUIRED', 'A siteId is required when selecting saved pages as AI context.');
    }
    if (!store) {
      throw fail(503, 'ERR_VIRGOSCORPIO_HUB_AI_CONTEXT_UNAVAILABLE', 'Saved-page context requires the site-scoped content store.');
    }

    const readSelectedPages = async queryable => {
      let canReadAll = actor.isDeveloper === true;
      let canReadOwn = false;
      if (!canReadAll) {
        if (!identity || !actor.user?.id) {
          throw fail(403, 'ERR_VIRGOSCORPIO_HUB_FORBIDDEN', 'An authenticated site member is required to use saved-page context.');
        }
        if (queryable) {
          // Revalidate the selected-page capability in the same short, site-first
          // transaction as the page reads. The initial request check is only a
          // fast membership/preflight guard and must not authorize sensitive context.
          const scope = await getContentReadScopeInTransaction(
            queryable,
            { actor, fail },
            siteId,
            actor.user.id
          );
          canReadAll = !scope.ownOnly;
          canReadOwn = scope.ownOnly;
        } else {
          // Non-production injected-store compatibility path. Production never
          // falls back to a separate authorization query followed by a page read.
          canReadAll = await identity.authorizeSite(actor.user.id, siteId, 'content:read');
          if (!canReadAll) canReadOwn = await identity.authorizeSite(actor.user.id, siteId, 'content:read:own');
          if (!canReadAll && !canReadOwn) {
            throw fail(403, 'ERR_VIRGOSCORPIO_HUB_FORBIDDEN', 'Reading saved-page AI context requires content:read or content:read:own.');
          }
        }
      }

      if (canReadAll && typeof store.getById !== 'function') {
        throw fail(503, 'ERR_VIRGOSCORPIO_HUB_AI_CONTEXT_UNAVAILABLE', 'The content store does not support site-scoped page reads.');
      }
      if (!canReadAll && typeof store.getByIdForOwner !== 'function') {
        throw fail(503, 'ERR_VIRGOSCORPIO_HUB_AI_CONTEXT_UNAVAILABLE', 'The content store does not support owner-scoped page reads.');
      }

      const sources = [];
      for (const id of contentIds) {
        const readOptions = { siteId, id, ...(queryable ? { queryable } : {}) };
        const source = canReadAll
          ? await store.getById(readOptions)
          : await store.getByIdForOwner({ ...readOptions, actorId: actor.user.id });
        const siteMatches = source && String(source.site_id).toLowerCase() === String(siteId).toLowerCase();
        const ownerMatches = canReadAll || (source && String(source.created_by).toLowerCase() === String(actor.user.id).toLowerCase());
        if (!source || !siteMatches || !ownerMatches || source.content_type !== 'page') {
          throw fail(404, 'ERR_VIRGOSCORPIO_HUB_AI_CONTEXT_SOURCE_NOT_FOUND', 'One or more selected pages were not found or are not readable.');
        }
        sources.push({
          title: source.title,
          text: extractPageText(source.body, MAX_AI_CONTEXT_CHARS)
        });
      }
      return sources;
    };

    let sources;
    if (canUseTransactionalContentAccess()) {
      sources = await withTransaction(localPool, queryable => readSelectedPages(queryable));
    } else {
      if (env.NODE_ENV === 'production') {
        throw fail(503, 'ERR_VIRGOSCORPIO_HUB_AI_CONTEXT_UNAVAILABLE', 'Production saved-page AI context requires transaction-bound authorization and content reads.');
      }
      sources = await readSelectedPages(null);
    }

    const siteContext = buildAIPageContext({ siteContext: body.siteContext || '', sources });
    return {
      body: { ...body, dataClassification: 'confidential' },
      siteContext,
      inputChars: String(body.prompt || '').length + siteContext.length
    };
  }
  async function getSiteAIPolicy(siteId, queryable = localPool) {
    if (!queryable) return null;
    await queryable.query('INSERT INTO site_ai_policies(site_id) VALUES($1) ON CONFLICT(site_id) DO NOTHING', [siteId]);
    const result = await queryable.query('SELECT site_id,enabled,allow_external_content,allowed_providers,max_data_classification,daily_request_limit,daily_input_chars_limit,require_human_review,updated_by,updated_at FROM site_ai_policies WHERE site_id=$1 FOR SHARE', [siteId]);
    return result.rows[0] || null;
  }
  async function getAIRequestGovernance({ siteId, body, queryable = localPool }) {
    if (!siteId || !queryable) {
      if (env.NODE_ENV === 'production') throw fail(503, 'ERR_VIRGOSCORPIO_HUB_AI_GOVERNANCE_UNAVAILABLE', 'AI governance requires a site-scoped PostgreSQL policy.');
      const providerInfo = ai.providerInfo();
      return { siteId: null, policy: null, provider: providerInfo.provider, model: providerInfo.model,
        protocol: providerInfo.protocol || null, profileId: 'api-default', classification: null };
    }
    const policy = await getSiteAIPolicy(siteId, queryable);
    const providerInfo = ai.providerInfo();
    const { classification } = assertAIRequestAllowed({
      policy,
      provider: providerInfo.provider,
      globalAllowedProviders: new Set(String(env.AI_ALLOWED_PROVIDERS || 'mock').split(',').map(item => item.trim()).filter(Boolean)),
      allowExternalContent: env.AI_ALLOW_EXTERNAL_CONTENT === 'true',
      body,
      fail
    });
    return { siteId, policy, provider: providerInfo.provider, model: providerInfo.model,
      protocol: providerInfo.protocol || null, profileId: 'api-default', classification };
  }
  async function reserveAIUsage({ actor, siteId, body, action, inputChars, queryable = localPool, governance = null }) {
    if (!siteId || !queryable) {
      if (env.NODE_ENV === 'production') throw fail(503, 'ERR_VIRGOSCORPIO_HUB_AI_GOVERNANCE_UNAVAILABLE', 'AI governance requires a site-scoped PostgreSQL policy.');
      return { siteId: null, policy: null };
    }
    const decision = governance || await getAIRequestGovernance({ siteId, body, queryable });
    const { policy, provider, model, classification } = decision;
    const chars = Math.max(0, Math.min(100_000_000, Number(inputChars) || 0));
    const reserved = await queryable.query(
      `INSERT INTO ai_usage_daily(site_id,usage_date,requests,input_chars) VALUES($1,current_date,1,$2)
       ON CONFLICT(site_id,usage_date) DO UPDATE SET requests=ai_usage_daily.requests+1,input_chars=ai_usage_daily.input_chars+EXCLUDED.input_chars,updated_at=now()
       WHERE ai_usage_daily.requests < $3 AND ai_usage_daily.input_chars + EXCLUDED.input_chars <= $4
       RETURNING requests,input_chars,usage_date::text AS usage_date`,
      [siteId, chars, policy.daily_request_limit, Number(policy.daily_input_chars_limit)]
    );
    if (!reserved.rows[0]) throw fail(429, 'ERR_VIRGOSCORPIO_HUB_AI_DAILY_BUDGET_EXCEEDED', 'The site has reached its daily AI request or input-character budget.');
    return {
      siteId, policy, provider, model, protocol: decision.protocol || null,
      profileId: decision.profileId || 'api-default', chars, action, classification,
      userId: actor.user?.id || null,
      usageDate: reserved.rows[0].usage_date
    };
  }
  async function recordAIUsage(context, {
    status, error, outputChars = 0, elapsedMs = 0, requestId,
    taskId = null, attempt = 1, providerUsage = null
  }) {
    if (!localPool || !context?.siteId) return;
    try {
      const usageEvent = normalizeAIProviderUsageEvent(providerUsage);
      const provider = usageEvent?.provider || context.provider || ai.providerInfo().provider;
      const model = usageEvent?.model || context.model || ai.providerInfo().model;
      const estimatedCost = usageEvent && aiProviderPricingCatalog
        ? aiProviderPricingCatalog.estimate(usageEvent.profileId || context.profileId || 'api-default', usageEvent.usage, {
          provider: usageEvent.provider,
          model: usageEvent.model,
          protocol: usageEvent.protocol || context.protocol
        })
        : null;
      const dispatchAttempted = context.providerDispatchAttempted === true || Boolean(providerUsage);
      const result = taskId && dispatchAttempted
        ? await recordAIProviderExecution(localPool, {
          siteId: context.siteId,
          actorId: context.userId,
          requestId,
          taskId,
          attempt,
          provider,
          model,
          profileId: usageEvent?.profileId || context.profileId || (aiProviderPricingCatalog ? 'api-default' : null),
          protocol: usageEvent?.protocol || context.protocol,
          action: context.action,
          status,
          providerOutcome: status === 'succeeded' || providerUsage ? 'succeeded' : 'unknown',
          latencyMs: Math.max(0, Math.min(3_600_000, Math.floor(elapsedMs))),
          inputChars: context.chars || 0,
          outputChars: Math.max(0, Number(outputChars) || 0),
          errorCode: error ? String(error.code || 'ERR_VIRGOSCORPIO_HUB_AI_FAILURE').slice(0, 100) : null,
          usageDate: context.usageDate,
          usage: usageEvent?.usage || null,
          estimatedCost
        })
        : { inserted: false };
      if (context.budgetReservation && dispatchAttempted && aiProviderBudgetCatalog?.configured && taskId) {
        const budgetResult = await reconcileAIProviderBudgetReservation(localPool, {
          taskId, attempt, operation: context.action,
          providerOutcome: status === 'succeeded' || providerUsage ? 'succeeded' : 'unknown',
          estimatedCost
        });
        if (budgetResult.overrun || budgetResult.perTaskOverrun || budgetResult.dailyOverrun) {
          structuredLogger.emit(
            budgetResult.perTaskOverrun || budgetResult.dailyOverrun ? 'error' : 'warn',
            'virgoscorpio_hub.ai.provider_budget_overrun', {
              component: 'ai', operation: 'provider_budget_reconcile',
              taskId, attempt, profileId: context.profileId || 'api-default',
              reservationOverrun: Boolean(budgetResult.overrun),
              perTaskOverrun: Boolean(budgetResult.perTaskOverrun),
              dailyOverrun: Boolean(budgetResult.dailyOverrun)
            });
        }
      }
      if (result.inserted && usageEvent) {
        structuredLogger.emit('info', 'virgoscorpio_hub.ai.provider_usage_recorded', {
          component: 'ai',
          operation: 'provider_usage',
          provider,
          model,
          ...(usageEvent.profileId ? { profileId: usageEvent.profileId } : {}),
          inputTokens: usageEvent.usage.inputTokens,
          outputTokens: usageEvent.usage.outputTokens,
          totalTokens: usageEvent.usage.totalTokens,
          cachedInputTokens: usageEvent.usage.cachedInputTokens,
          reasoningTokens: usageEvent.usage.reasoningTokens,
          toolUseTokens: usageEvent.usage.toolUseTokens,
          ...(estimatedCost ? {
            estimatedCostMicros: estimatedCost.estimatedCostMicros,
            costCurrency: estimatedCost.currency,
            pricingVerifiedAt: estimatedCost.pricingVerifiedAt
          } : {})
        });
      }
    } catch (auditError) {
      structuredLogger.emit('error', 'virgoscorpio_hub.ai.audit_persist_failed', {
        component: 'ai', operation: 'audit_persist',
        code: auditError.code || 'ERR_VIRGOSCORPIO_HUB_AI_AUDIT_FAILED'
      });
    }
  }
  async function runGovernedAI({ actor, siteId, body, action, inputChars, requestId, signal, run }) {
    const started = Date.now();
    let context = null;
    let taskStore = null;
    let task = null;
    let taskStatus = 'queued';
    let providerUsage = null;
    const onUsage = value => {
      const normalized = normalizeAIProviderUsageEvent(value);
      if (normalized) providerUsage = normalized;
    };
    const providerInfo = ai.providerInfo();
    const cancellationError = cause => Object.assign(
      new Error('AI task was cancelled because the requesting client disconnected.'),
      { code: 'ERR_VIRGOSCORPIO_HUB_AI_CANCELLED', statusCode: 499, ...(cause ? { cause } : {}) }
    );
    const throwIfCancelled = () => {
      if (signal?.aborted) throw cancellationError(signal.reason);
    };
    const persistTaskFailure = async failure => {
      if (!task || !taskStore || taskStatus === 'succeeded' || taskStatus === 'failed' ||
          taskStatus === 'cancelled' || taskStatus === 'blocked') return;
      const status = failure.code === 'ERR_VIRGOSCORPIO_HUB_AI_CANCELLED'
        ? 'cancelled'
        : failure.statusCode === 403 || failure.statusCode === 429 ? 'blocked' : 'failed';
      try {
        await taskStore.finish({
          taskId: task.id,
          siteId,
          status,
          outputChars: 0,
          latencyMs: Date.now() - started,
          errorCode: failure.code || 'ERR_VIRGOSCORPIO_HUB_AI_FAILURE'
        });
        taskStatus = status;
      } catch (taskError) {
        structuredLogger.emit('error', 'virgoscorpio_hub.ai.task_state_persist_failed', {
          component: 'ai',
          operation: 'task_terminal_transition',
          code: taskError.code || 'ERR_VIRGOSCORPIO_HUB_AI_TASK_STATE_FAILED'
        });
      }
    };
    try {
      throwIfCancelled();
      taskStore = await getAvailableAITaskStore();
      if (siteId && localPool && typeof localPool.connect === 'function') {
        const admission = await withTransaction(localPool, async client => {
          await assertSiteCapabilityInTransaction(
            client,
            { actor, fail },
            siteId,
            actor.user?.id || null,
            'ai:use'
          );
          const reservedContext = await reserveAIUsage({
            actor, siteId, body, action, inputChars, queryable: client
          });
          const reservedTask = taskStore?.supportsTransactionQueryables === true
            ? await taskStore.create({
              siteId,
              actorId: actor.user?.id || null,
              requestId,
              taskType: action,
              inputChars: Math.max(0, Math.floor(Number(inputChars) || 0)),
              queryable: client
            })
            : null;
          return { context: reservedContext, task: reservedTask };
        });
        context = admission.context;
        task = admission.task;
        if (!task && taskStore) {
          task = await taskStore.create({
            siteId,
            actorId: actor.user?.id || null,
            requestId,
            taskType: action,
            inputChars: Math.max(0, Math.floor(Number(inputChars) || 0))
          });
        }
      } else {
        if (siteId && env.NODE_ENV === 'production') {
          throw fail(503, 'ERR_VIRGOSCORPIO_HUB_AI_GOVERNANCE_UNAVAILABLE', 'Site-scoped AI generation requires transactional PostgreSQL authorization and quota admission.');
        }
        if (taskStore && siteId) {
          task = await taskStore.create({
            siteId,
            actorId: actor.user?.id || null,
            requestId,
            taskType: action,
            inputChars: Math.max(0, Math.floor(Number(inputChars) || 0))
          });
        }
        context = await reserveAIUsage({ actor, siteId, body, action, inputChars });
      }
      throwIfCancelled();
      await assertDefaultAIProviderHealthEligible();
      throwIfCancelled();
      if (task) {
        await taskStore.start({
          taskId: task.id,
          siteId,
          provider: context.provider || providerInfo.provider,
          model: context.model || providerInfo.model
        });
        taskStatus = 'running';
      }
      if (aiProviderBudgetCatalog?.configured && context.provider !== 'mock') {
        if (!task || !context.siteId || !localPool) {
          throw fail(503, 'ERR_VIRGOSCORPIO_HUB_AI_BUDGET_TASK_REQUIRED',
            'AI provider budgets require a durable site-scoped task before provider dispatch.');
        }
        const budget = aiProviderBudgetCatalog.get(context.profileId || 'api-default', context.action);
        if (!budget) {
          throw fail(503, 'ERR_VIRGOSCORPIO_HUB_AI_BUDGET_OPERATION_UNSUPPORTED',
            'The selected external AI provider has no validated monetary budget for this task operation.');
        }
        const budgetReservation = await withTransaction(localPool, client => reserveAIProviderBudget(client, {
          siteId: context.siteId, taskId: task.id, attempt: 1,
          profileId: budget.profileId, provider: budget.provider, model: budget.model,
          protocol: budget.protocol, operation: context.action, currency: budget.currency,
          reservedCostMicros: budget.reservedCostMicros,
          maxCostPerTaskMicros: budget.maxCostPerTaskMicros,
          maxCostPerSiteDayMicros: budget.maxCostPerSiteDayMicros,
          providerAccountRef: budget.providerAccountRef, pricingVersion: budget.pricingVersion,
          pricingVerifiedAt: budget.pricingVerifiedAt, pricingSourceUrl: budget.pricingSourceUrl,
          inputRateMicros: budget.inputRateMicros, outputRateMicros: budget.outputRateMicros,
          cachedInputRateMicros: budget.cachedInputRateMicros
        }));
        if (budgetReservation.dispatchAllowed !== true) {
          throw fail(409, 'ERR_VIRGOSCORPIO_HUB_AI_BUDGET_POST_DISPATCH_RETRY_FORBIDDEN',
            'A durable AI task reservation already exists; provider redispatch is forbidden.');
        }
        context.budgetReservation = true;
      }
      context.providerDispatchAttempted = true;
      const result = await run(signal, onUsage);
      throwIfCancelled();
      const outputChars = typeof result === 'string' ? result.length : JSON.stringify(result).length;
      let persistedTaskId = task?.id;
      if (task) {
        try {
          await taskStore.finish({
            taskId: task.id,
            siteId,
            status: 'succeeded',
            outputChars,
            latencyMs: Date.now() - started
          });
        } catch (taskError) {
          // A completed provider result must not be turned into a failed generation
          // merely because its optional status metadata could not be finalized.
          persistedTaskId = undefined;
          structuredLogger.emit('error', 'virgoscorpio_hub.ai.task_state_persist_failed', {
            component: 'ai',
            operation: 'task_success_transition',
            code: taskError.code || 'ERR_VIRGOSCORPIO_HUB_AI_TASK_STATE_FAILED'
          });
        }
        taskStatus = 'succeeded';
      }
      await recordAIUsage(context, {
        status: 'succeeded', outputChars, elapsedMs: Date.now() - started,
        requestId, taskId: task?.id, attempt: 1, providerUsage
      });
      if (identity && context.siteId && actor.user.id) await identity.audit({ siteId: context.siteId, actorId: actor.user.id, action: `ai.${action}`, targetType: 'ai-run', requestId, details: { provider: providerUsage?.provider || context.provider, model: providerUsage?.model || context.model, classification: context.classification, inputChars: context.chars, outputChars, usageReported: Boolean(providerUsage) } });
      return { result, taskId: persistedTaskId };
    } catch (error) {
      const failure = signal?.aborted && error.code !== 'ERR_VIRGOSCORPIO_HUB_AI_CANCELLED'
        ? cancellationError(error)
        : error;
      if (context) await recordAIUsage(context, {
        status: failure.statusCode === 403 || failure.statusCode === 429 ? 'blocked' : 'failed',
        error: failure, elapsedMs: Date.now() - started, requestId,
        taskId: task?.id, attempt: 1, providerUsage
      });
      await persistTaskFailure(failure);
      throw failure;
    }
  }
  async function runGovernedAIForRequest({ req, res, ...options }) {
    const controller = new AbortController();
    const abortOnDisconnect = () => {
      if (!res.writableEnded && !controller.signal.aborted) {
        controller.abort(new Error('The HTTP client disconnected before the AI task completed.'));
      }
    };
    req.once('aborted', abortOnDisconnect);
    res.once('close', abortOnDisconnect);
    if (req.aborted || res.destroyed) abortOnDisconnect();
    try {
      return await runGovernedAI({
        ...options,
        signal: controller.signal,
        run: (_signal, onUsage) => options.run(controller.signal, onUsage)
      });
    } finally {
      req.removeListener('aborted', abortOnDisconnect);
      res.removeListener('close', abortOnDisconnect);
    }
  }

  async function getPlugin(siteId, pluginId, { queryable = localPool, forUpdate = false } = {}) {
    const lockClause = forUpdate ? ' FOR UPDATE' : '';
    const result = await queryable.query(
      'SELECT * FROM plugin_installs WHERE site_id=$1 AND id=$2' + lockClause,
      [siteId, pluginId],
    );
    return result.rows[0] || null;
  }
  // Shared by legacy page/revision/workflow read handlers that still live in
  // the API composition module. The extracted custom content-type route family
  // keeps its own equivalent policy helper behind its explicit context.
  async function getContentReadScope(actor, siteId) {
    if (actor.isDeveloper) return { ownOnly: false };
    if (await identity.authorizeSite(actor.user.id, siteId, 'content:read')) return { ownOnly: false };
    if (await identity.authorizeSite(actor.user.id, siteId, 'content:read:own')) return { ownOnly: true };
    return null;
  }
  async function hasContentRead(actor, siteId) {
    return (await getContentReadScope(actor, siteId)) !== null;
  }
  function canUseTransactionalContentAccess() {
    return Boolean(localPool && store?.supportsTransactionQueryables === true);
  }
  async function handler(req, res) {
    const requestId = typeof req.headers['x-request-id'] === 'string' && /^[A-Za-z0-9_-]{8,80}$/.test(req.headers['x-request-id']) ? req.headers['x-request-id'] : randomUUID();
    const traceContext = createTraceContext({
      requestId,
      incomingTraceparent: req.headers.traceparent,
      trustRemote: env.VIRGOSCORPIO_HUB_TRACE_CONTEXT_TRUST_REMOTE === 'true'
    });
    res.setHeader('x-request-id', requestId); res.setHeader('x-trace-id', traceContext.traceId); res.setHeader('x-content-type-options', 'nosniff'); res.setHeader('referrer-policy', 'strict-origin-when-cross-origin');
    res.setHeader('x-frame-options', 'SAMEORIGIN'); res.setHeader('permissions-policy', 'camera=(), microphone=(), geolocation=(), payment=()');
    res.setHeader('cross-origin-opener-policy', 'same-origin'); res.setHeader('x-permitted-cross-domain-policies', 'none');
    if (env.NODE_ENV === 'production' && secureCookies) res.setHeader('strict-transport-security', `max-age=${boundedInt(env.VIRGOSCORPIO_HUB_HSTS_MAX_AGE, 15552000, 0, 63072000, 'VIRGOSCORPIO_HUB_HSTS_MAX_AGE')}; includeSubDomains`);
    return runWithServerSpan(traceContext, async requestSpan => {
      const started = Date.now();
      const originalWriteHead = res.writeHead;
      res.writeHead = function (statusCode, ...args) {
        setHttpStatus(requestSpan, statusCode);
        return originalWriteHead.call(this, statusCode, ...args);
      };
      res.once('finish', () => {
        setHttpStatus(requestSpan, res.statusCode);
        const pathname = (() => { try { return new URL(req.url, 'http://localhost').pathname; } catch { return '/other'; } })();
        const durationMs = Date.now() - started;
        requestMetrics.record({ method: req.method, pathname, statusCode: res.statusCode, durationMs });
        structuredLogger.requestCompleted({ requestId, method: req.method, route: requestMetrics.normalizeRoute(pathname), statusCode: res.statusCode, elapsedMs: durationMs });
      });
      try {
      const url = new URL(req.url, 'http://localhost');
      const firewallSite = url.pathname.match(/\/sites\/([0-9a-f-]{36})(?:\/|$)/i)?.[1]?.toLowerCase() || null;
      const firewallResult = await firewall.evaluate({ ip: req?.socket?.remoteAddress || 'unknown', path: url.pathname, userAgent: String(req?.headers?.['user-agent'] || '').slice(0, 500), siteId: firewallSite });
      if (firewallResult.action === 'deny') return sendJson(res, 403, { error: 'Request blocked by VirgoScorpio Hub firewall policy.', code: 'ERR_VIRGOSCORPIO_HUB_FIREWALL_DENY', requestId });
      if (firewallResult.action === 'challenge') return sendJson(res, 403, { error: 'This request requires an additional verification step.', code: 'ERR_VIRGOSCORPIO_HUB_FIREWALL_CHALLENGE', requestId });
      if (firewallResult.action === 'rate_limit') return sendJson(res, 429, { error: 'Firewall rate limit exceeded.', code: 'ERR_VIRGOSCORPIO_HUB_FIREWALL_RATE_LIMIT', requestId });
      if (url.pathname === '/metrics') {
        if (env.VIRGOSCORPIO_HUB_METRICS_ENABLED !== 'true') return sendJson(res, 404, { error: 'Not found.', code: 'ERR_VIRGOSCORPIO_HUB_NOT_FOUND', requestId });
        if (!sameSecret(parseBearer(req), env.VIRGOSCORPIO_HUB_METRICS_TOKEN)) return sendJson(res, 401, { error: 'Metrics authorization required.', code: 'ERR_VIRGOSCORPIO_HUB_METRICS_UNAUTHORIZED', requestId });
        const output = Buffer.from(requestMetrics.renderPrometheus() + realtimeMetrics.renderPrometheus());
        res.writeHead(200, { 'content-type': 'text/plain; version=0.0.4; charset=utf-8', 'content-length': output.length, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
        return res.end(output);
      }
      if (req.method === 'GET' && url.pathname === '/health') return sendJson(res, 200, { status: 'ok', service: 'virgoscorpio-hub-api', version: VIRGOSCORPIO_HUB_VERSION, renderer: rendererInfo, ai: ai.providerInfo(), features: ['sessions','tenant-memberships','password-reset','email-verification','totp-mfa','oidc-sso','saml-sso-optional','drafts','revision-history','publication-workflows','visual-builder','taxonomy-relationships','media-library','document-library','file-library','video-assets','icon-library','math-formulas','media-optimization-optional','mega-menus','commerce','paid-memberships','community','firewall-rules','cloud-storage-adapters','ai-governance','plugin-provenance','sandboxed-plugins','mcp','ai-assistance'], requestId });
      if (req.method === 'GET' && url.pathname === '/platform') {
        const file = path.resolve(__dirname, '../../admin/platform.html');
        if (!fs.existsSync(file)) return sendJson(res, 404, { error: 'Platform console not found.', requestId });
        return sendHtml(res, 200, fs.readFileSync(file, 'utf8'), htmlCspAdmin());
      }
      if (req.method === 'GET' && url.pathname === '/admin') {
        const file = path.resolve(__dirname, '../../admin/index.html');
        if (!fs.existsSync(file)) return sendJson(res, 404, { error: 'Admin console not found.', requestId });
        const html = fs.readFileSync(file, 'utf8').replace('id="saml-link" class="oidc-link hidden"', `id="saml-link" class="oidc-link${samlAuth ? '' : ' hidden'}"`);
        return sendHtml(res, 200, html, htmlCspAdmin());
      }
      if (req.method === 'GET' && ['/reset-password','/verify-email','/accept-invitation'].includes(url.pathname)) {
        const file = path.resolve(__dirname, '../../admin/account.html');
        if (!fs.existsSync(file)) return sendJson(res, 404, { error: 'Account page not found.', requestId });
        return sendHtml(res, 200, fs.readFileSync(file), htmlCspAdmin());
      }
      if (req.method === 'GET' && url.pathname.startsWith('/assets/katex/')) {
        const relative = url.pathname.slice('/assets/katex/'.length);
        if (!/^(?:katex\.min\.css|fonts\/KaTeX_[A-Za-z0-9_-]+\.(?:woff2?|ttf))$/.test(relative)) return sendJson(res, 404, { error: 'Asset not found.', requestId });
        const root = path.resolve(__dirname, '../../admin/assets/katex');
        let content;
        try {
          content = readRegularFileWithinRoot(root, relative);
        } catch {
          return sendJson(res, 404, { error: 'Asset not found.', requestId });
        }
        const css = relative.endsWith('.css');
        res.writeHead(200, { 'content-type': css ? 'text/css; charset=utf-8' : 'font/' + (relative.endsWith('.woff2') ? 'woff2' : relative.endsWith('.woff') ? 'woff' : 'ttf'), 'content-length': content.length, 'cache-control': 'public, max-age=31536000, immutable', 'x-content-type-options': 'nosniff' });
        return res.end(content);
      }
      if (req.method === 'GET' && url.pathname.startsWith('/assets/')) {
        const name = url.pathname.slice('/assets/'.length);
        if (!/^[a-z0-9._-]+\.(?:js|css)$/i.test(name)) return sendJson(res, 404, { error: 'Asset not found.', requestId });
        const root = path.resolve(__dirname, '../../admin/assets');
        let content;
        try {
          content = readRegularFileWithinRoot(root, name);
        } catch {
          return sendJson(res, 404, { error: 'Asset not found.', requestId });
        }
        res.writeHead(200, { 'content-type': name.endsWith('.css') ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8', 'content-length': content.length, 'cache-control': 'public, max-age=300', 'x-content-type-options': 'nosniff' }); return res.end(content);
      }
      if (req.method === 'GET' && url.pathname === '/ready') {
        if (!localPool) return sendJson(res, 200, { status: 'degraded-local-mode', database: 'not-configured', graph: env.MEMGRAPH_ENABLED === 'true' ? 'configured' : 'disabled', requestId });
        try { await localPool.query('SELECT 1'); return sendJson(res, 200, { status: 'ready', database: 'reachable', requestId }); }
        catch { return sendJson(res, 503, { status: 'not-ready', database: 'unreachable', requestId }); }
      }

      if (await authRoutes.handlePublic({ req, res, url, requestId })) return;

      // Per-IP limits cover both successful and failed authentication and all authenticated routes.
      const clientKey = req.socket.remoteAddress || 'unknown'; const limit = allowRequest(clientKey);
      res.setHeader('x-ratelimit-remaining', String(limit.remaining));
      if (!limit.allowed) { res.setHeader('retry-after', String(limit.retryAfterSeconds)); return sendJson(res, 429, { error: 'Request rate limit exceeded.', code: 'ERR_VIRGOSCORPIO_HUB_RATE_LIMIT', requestId }); }

      // Public published-page delivery only reads immutable published snapshots, never drafts.
      const publicPageMatch = url.pathname.match(/^\/public\/([a-z0-9][a-z0-9-]{0,62})\/pages\/(.+)$/);
      if (req.method === 'GET' && publicPageMatch) {
        if (!store) return sendJson(res, 503, { error: 'Published page delivery requires PostgreSQL.', code: 'ERR_VIRGOSCORPIO_HUB_DATABASE_DISABLED', requestId });
        const site = await store.getSiteBySlug(publicPageMatch[1]); if (!site) return sendJson(res, 404, { error: 'Page not found.', requestId });
        await enforceSiteFirewall(req, url, site.id);
        const slug = decodeURIComponent(publicPageMatch[2]).replace(/^\/+|\/+$/g, '');
        const locale = url.searchParams.get('locale') || site.default_locale || 'en';
        const page = await store.getPublishedBySlug({ siteId: site.id, slug, locale });
        if (!page) return sendJson(res, 404, { error: 'Page not found.', requestId });
        const dynamicData = Object.create(null);
        const queryNodes = [];
        const visit = nodes => { for (const node of Array.isArray(nodes) ? nodes : []) { if (node?.type === 'widget.query-loop') queryNodes.push(node); visit(node?.children); } };
        visit(page.body?.children);
        // Queries are always tenant-scoped and read only published snapshots. Each loop has a hard limit of 12.
        // Page-level work budget: loops sharing a content type are served by a single query (rows are ordered
        // identically, so a node's rows are a prefix of the widest result), and at most MAX_PUBLIC_QUERY_LOOP_QUERIES
        // distinct queries run per request. This also bounds pages published before validation capped query loops.
        const MAX_PUBLIC_QUERY_LOOP_QUERIES = MAX_QUERY_LOOPS;
        const queryGroups = new Map();
        for (const node of queryNodes) {
          const contentType = node.props?.contentType;
          if (typeof contentType !== 'string') continue;
          const limit = Math.min(12, Math.max(1, Number.isInteger(node.props.limit) ? node.props.limit : 3));
          if (!queryGroups.has(contentType) && queryGroups.size >= MAX_PUBLIC_QUERY_LOOP_QUERIES) continue;
          queryGroups.set(contentType, Math.max(queryGroups.get(contentType) || 0, limit));
        }
        const groupRows = new Map();
        for (const [contentType, limit] of queryGroups) {
          groupRows.set(contentType, await store.listPublished({ siteId: site.id, contentType, locale, limit, excludeId: page.id }));
        }
        for (const node of queryNodes) {
          const allRows = groupRows.get(node.props?.contentType);
          if (!allRows) continue;
          const nodeLimit = Math.min(12, Math.max(1, Number.isInteger(node.props.limit) ? node.props.limit : 3));
          dynamicData[node.id] = allRows.slice(0, nodeLimit).map(item => ({
            title: item.title,
            excerpt: item.excerpt,
            url: `/public/${site.slug}/pages/${encodeURIComponent(item.slug)}`
          }));
        }
        let designTokens = {};
        if (localPool) {
          const design = await localPool.query('SELECT tokens FROM site_design_systems WHERE site_id=$1', [site.id]);
          if (design.rows[0]?.tokens) {
            const checked = validateDesignTokens(design.rows[0].tokens);
            if (!checked.valid) throw fail(500, 'ERR_VIRGOSCORPIO_HUB_DESIGN_SYSTEM_CORRUPT', 'Published design tokens failed validation.');
            designTokens = design.rows[0].tokens;
          }
        }
        return sendHtml(res, 200, renderPageDocument(page.body, { dynamicData, designTokens, allowLegacyQueryLoops: true }), "default-src 'self'; style-src 'unsafe-inline'; img-src 'self' https:; base-uri 'none'; object-src 'none'; form-action 'none'; frame-ancestors 'self'; script-src 'none'; connect-src 'none'");
      }
      const mediaPublicMatch = url.pathname.match(/^\/media\/([0-9a-f-]{36})$/i);
      if (req.method === 'GET' && mediaPublicMatch) {
        if (!mediaStore) return sendJson(res, 404, { error: 'Media not found.', requestId });
        if (!reservePublicDelivery(res, requestId)) return;
        const asset = await mediaStore.readPublic(mediaPublicMatch[1]);
        if (!asset) return sendJson(res, 404, { error: 'Media not found.', requestId });
        res.writeHead(200, { 'content-type': asset.mime_type, 'content-length': asset.data.length, 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox", 'cross-origin-resource-policy': 'same-site', 'content-disposition': 'inline' });
        return res.end(asset.data);
      }
      const publicSearchMatch = url.pathname.match(/^\/api\/v1\/public\/([a-z0-9][a-z0-9-]{0,62})\/search$/);
      if (req.method === 'GET' && publicSearchMatch) {
        if (!store) return sendJson(res, 503, { error: 'Search requires PostgreSQL.', code: 'ERR_VIRGOSCORPIO_HUB_DATABASE_DISABLED', requestId });
        const site = await store.getSiteBySlug(publicSearchMatch[1]); if (!site) return sendJson(res, 404, { error: 'Site not found.', requestId });
        await enforceSiteFirewall(req, url, site.id);
        const query = url.searchParams.get('q') || ''; if (!query.trim() || query.length > 500) return sendJson(res, 400, { error: 'q is required and must be at most 500 characters.', requestId });
        return sendJson(res, 200, { results: await store.search({ siteId: site.id, query, locale: url.searchParams.get('locale') || null, limit: url.searchParams.get('limit') || 20 }), requestId });
      }

      const libraryVariantMatch = url.pathname.match(/^\/library\/public\/([0-9a-f-]{36})\/variants\/([a-z0-9][a-z0-9_-]{0,60})$/i);
      if (req.method === 'GET' && libraryVariantMatch) {
        if (!libraryStore) return sendJson(res, 404, { error: 'Asset variant not found.', code: 'ERR_VIRGOSCORPIO_HUB_LIBRARY_NOT_FOUND', requestId });
        if (!reservePublicDelivery(res, requestId)) return;
        const variant = await libraryStore.readPublicVariant({ assetId: libraryVariantMatch[1], variantKey: libraryVariantMatch[2] });
        if (!variant) return sendJson(res, 404, { error: 'Asset variant not found.', code: 'ERR_VIRGOSCORPIO_HUB_LIBRARY_NOT_FOUND', requestId });
        res.writeHead(200, { 'content-type': variant.mime_type, 'content-length': variant.data.length, 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox", 'cross-origin-resource-policy': 'same-site', 'content-disposition': 'inline' });
        return res.end(variant.data);
      }
      const libraryPublicMatch = url.pathname.match(/^\/library\/public\/([0-9a-f-]{36})$/i);
      if (req.method === 'GET' && libraryPublicMatch) {
        if (!libraryStore) return sendJson(res, 404, { error: 'Asset not found.', code: 'ERR_VIRGOSCORPIO_HUB_LIBRARY_NOT_FOUND', requestId });
        if (!reservePublicDelivery(res, requestId)) return;
        const asset = await libraryStore.readPublic(libraryPublicMatch[1]);
        if (!asset) return sendJson(res, 404, { error: 'Asset not found.', code: 'ERR_VIRGOSCORPIO_HUB_LIBRARY_NOT_FOUND', requestId });
        const disposition = /^(?:image|video|audio|font)\//.test(asset.mime_type) ? 'inline' : 'attachment';
        res.writeHead(200, { 'content-type': asset.mime_type, 'content-length': asset.data.length, 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox", 'cross-origin-resource-policy': 'same-site', 'content-disposition': disposition });
        return res.end(asset.data);
      }
      const publicProductsMatch = url.pathname.match(/^\/api\/v1\/public\/([a-z0-9][a-z0-9-]{0,62})\/products$/);
      if (req.method === 'GET' && publicProductsMatch) {
        if (!localPool) return sendJson(res, 503, { error: 'Storefront requires PostgreSQL.', code: 'ERR_VIRGOSCORPIO_HUB_DATABASE_DISABLED', requestId });
        const site = await localPool.query('SELECT id,slug FROM sites WHERE slug=$1', [publicProductsMatch[1]]);
        if (!site.rows[0]) return sendJson(res, 404, { error: 'Store not found.', requestId });
        await enforceSiteFirewall(req, url, site.rows[0].id);
        const result = await localPool.query("SELECT id,slug,name,description,product_type,currency,price_minor,compare_at_price_minor,sku,stock_status,requires_shipping,weight_grams,images,attributes,version,updated_at FROM commerce_products WHERE site_id=$1 AND status='published' ORDER BY created_at DESC LIMIT $2", [site.rows[0].id, Math.min(100, Math.max(1, Number(url.searchParams.get('limit')) || 50))]);
        return sendJson(res, 200, { siteSlug: site.rows[0].slug, products: result.rows, requestId });
      }
      const publicPlansMatch = url.pathname.match(/^\/api\/v1\/public\/([a-z0-9][a-z0-9-]{0,62})\/membership-plans$/);
      if (req.method === 'GET' && publicPlansMatch) {
        if (!localPool) return sendJson(res, 503, { error: 'Membership plans require PostgreSQL.', code: 'ERR_VIRGOSCORPIO_HUB_DATABASE_DISABLED', requestId });
        const site = await localPool.query('SELECT id,slug FROM sites WHERE slug=$1', [publicPlansMatch[1]]); if (!site.rows[0]) return sendJson(res, 404, { error: 'Site not found.', requestId });
        await enforceSiteFirewall(req, url, site.rows[0].id);
        const plans = await localPool.query('SELECT id,slug,name,description,price_minor,currency,interval_unit,interval_count FROM membership_plans WHERE site_id=$1 AND active=true ORDER BY price_minor', [site.rows[0].id]);
        return sendJson(res, 200, { siteSlug: site.rows[0].slug, plans: plans.rows, requestId });
      }
      if (req.method === 'POST' && url.pathname === '/api/v1/billing/stripe/webhook') {
        if (!localPool || !env.STRIPE_WEBHOOK_SECRET) return sendJson(res, 503, { error: 'Payment webhook is not configured.', code: 'ERR_VIRGOSCORPIO_HUB_BILLING_DISABLED', requestId });
        if (typeof req.headers['stripe-signature'] !== 'string' || !req.headers['stripe-signature']) return sendJson(res, 400, { error: 'Stripe signature is invalid or outside its timestamp tolerance.', code: 'ERR_VIRGOSCORPIO_HUB_BILLING_SIGNATURE', requestId });
        const webhookLimit = allowWebhookRequest(req.socket.remoteAddress || 'unknown');
        if (!webhookLimit.allowed) { res.setHeader('retry-after', String(webhookLimit.retryAfterSeconds)); return sendJson(res, 429, { error: 'Request rate limit exceeded.', code: 'ERR_VIRGOSCORPIO_HUB_RATE_LIMIT', requestId }); }
        const rawBody = await readRawBody(req, 2 * 1024 * 1024, { timeoutMs: webhookBodyTimeoutMs });
        if (!verifyStripeSignature(rawBody, req.headers['stripe-signature'], env.STRIPE_WEBHOOK_SECRET)) return sendJson(res, 400, { error: 'Stripe signature is invalid or outside its timestamp tolerance.', code: 'ERR_VIRGOSCORPIO_HUB_BILLING_SIGNATURE', requestId });
        let event; try { event = JSON.parse(rawBody.toString('utf8')); } catch { return sendJson(res, 400, { error: 'Webhook body must be JSON.', code: 'ERR_VIRGOSCORPIO_HUB_BILLING_WEBHOOK_JSON', requestId }); }
        if (typeof event.id !== 'string' || typeof event.type !== 'string' || !event.data?.object) return sendJson(res, 400, { error: 'Webhook event structure is invalid.', code: 'ERR_VIRGOSCORPIO_HUB_BILLING_WEBHOOK_INVALID', requestId });
        const client = await localPool.connect();
        try {
          await client.query('BEGIN');
          const inserted = await client.query("INSERT INTO billing_webhook_events(provider,provider_event_id,event_type,payload_digest,status) VALUES('stripe',$1,$2,$3,'received') ON CONFLICT(provider,provider_event_id) DO NOTHING RETURNING provider_event_id", [event.id,event.type,digestWebhookBody(rawBody)]);
          if (!inserted.rows[0]) {
            const prior = await client.query(
              "SELECT status FROM billing_webhook_events WHERE provider='stripe' AND provider_event_id=$1 FOR UPDATE",
              [event.id],
            );
            if (prior.rows[0]?.status !== 'failed') {
              await client.query('ROLLBACK');
              return sendJson(res, 200, { received: true, duplicate: true, requestId });
            }
            // Failed reconciliation receipts are retried when Stripe redelivers
            // the event; a processed event remains an idempotent duplicate.
            await client.query(
              "UPDATE billing_webhook_events SET status='received',last_error_code=NULL,processed_at=NULL,payload_digest=$2 WHERE provider='stripe' AND provider_event_id=$1",
              [event.id, digestWebhookBody(rawBody)],
            );
          }
          const object = event.data.object;
          if (['checkout.session.completed','checkout.session.async_payment_succeeded'].includes(event.type)) {
            const md = object.metadata || {};
            const orderSiteId = ID_RE.test(md.site_id || '') ? md.site_id : null;
            const orderId = ID_RE.test(md.order_id || '') ? md.order_id : null;
            const sessionId = typeof object.id === 'string' && object.id.length > 0 ? object.id : null;
            if (sessionId && (event.type !== 'checkout.session.completed' || ['paid','no_payment_required'].includes(object.payment_status))) {
              // A checkout event may arrive before the API saves provider_session_id.
              // In that case, use the complete site/order metadata tuple only while the
              // local order is still unlinked. A different linked session must never
              // pay this order, even when its metadata names the same order.
              const paidOrder = await client.query(
                `UPDATE commerce_orders
                    SET status='paid',provider='stripe',provider_session_id=$3,
                        provider_payment_id=$4,updated_at=now()
                  WHERE provider='stripe' AND status IN ('pending_payment','processing')
                    AND (provider_session_id=$3 OR (provider_session_id IS NULL AND site_id=$1 AND id=$2))
                  RETURNING id,site_id`,
                [orderSiteId, orderId, sessionId, typeof object.payment_intent === 'string' ? object.payment_intent : null]
              );
              if (paidOrder.rows[0]) await commitOrderStockReservations(client, {
                siteId: paidOrder.rows[0].site_id,
                orderId: paidOrder.rows[0].id
              });
            }
            if (
              md.purchase_type === 'membership' &&
              (event.type !== 'checkout.session.completed' || ['paid', 'no_payment_required'].includes(object.payment_status))
            ) {
              await reconcileMembershipCheckoutSuccess(client, {
                eventType: event.type,
                object,
                fail,
              });
            }
          }
          if (['checkout.session.expired','checkout.session.async_payment_failed'].includes(event.type)) {
            const md = object.metadata || {};
            const orderSiteId = ID_RE.test(md.site_id || '') ? md.site_id : null;
            const orderId = ID_RE.test(md.order_id || '') ? md.order_id : null;
            const sessionId = typeof object.id === 'string' && object.id.length > 0 ? object.id : null;
            if (sessionId) {
              // Match the provider's exact session, or the signed metadata tuple when
              // the session ID has not yet been persisted. Never let a mismatched
              // session ID or incomplete site binding release another order's stock.
              const found = await client.query(
                `UPDATE commerce_orders
                    SET status='failed',provider='stripe',provider_session_id=COALESCE(provider_session_id,$1),updated_at=now()
                  WHERE provider='stripe' AND status='pending_payment'
                    AND (provider_session_id=$1 OR (provider_session_id IS NULL AND site_id=$2 AND id=$3))
                  RETURNING id,site_id`,
                [sessionId, orderSiteId, orderId]
              );
              for (const row of found.rows) await releaseOrderStockReservations(client, {
                siteId: row.site_id,
                orderId: row.id,
                status: 'released'
              });
            }
            if (md.purchase_type === 'membership') {
              await reconcileMembershipCheckoutFailure(client, {
                eventType: event.type,
                object,
                fail,
              });
            }
          }
          if (['refund.created', 'refund.updated', 'refund.failed'].includes(event.type)) {
            const md = object.metadata || {};
            const siteId = ID_RE.test(md.site_id || '') ? md.site_id : null;
            const orderId = ID_RE.test(md.order_id || '') ? md.order_id : null;
            const refundId = ID_RE.test(md.refund_id || '') ? md.refund_id : null;
            const providerRefundId = typeof object.id === 'string' && /^re_[A-Za-z0-9]+$/.test(object.id)
              ? object.id
              : null;
            const paymentIntentId = typeof object.payment_intent === 'string'
              ? object.payment_intent
              : object.payment_intent && typeof object.payment_intent.id === 'string'
                ? object.payment_intent.id
                : null;
            const amountMinor = Number.isSafeInteger(object.amount) && object.amount > 0
              ? object.amount
              : null;
            const currency = typeof object.currency === 'string' && /^[a-zA-Z]{3}$/.test(object.currency)
              ? object.currency.toUpperCase()
              : null;
            const providerStatus = event.type === 'refund.failed' ? 'failed' : object.status;
            const refundStatus = normalizeStripeRefundStatus(providerStatus);

            // All refund mutations acquire locks in the same order as the API:
            // order first, refund row second. This prevents an API retry and a
            // webhook from deadlocking while each tries to update the other row.
            // Provider IDs alone are never used as tenant selectors.
            if (siteId && orderId && refundId && providerRefundId && paymentIntentId && amountMinor && currency) {
              const boundOrder = await client.query(
                `SELECT id,site_id,total_minor,status
                   FROM commerce_orders
                  WHERE site_id=$1 AND id=$2 AND provider='stripe' AND provider_payment_id=$3
                  FOR UPDATE`,
                [siteId, orderId, paymentIntentId]
              );
              const order = boundOrder.rows[0];
              if (order) {
                const applied = await client.query(
                `UPDATE commerce_refunds
                    SET provider_refund_id=COALESCE(provider_refund_id,$1),
                        status=CASE WHEN status IN ('succeeded','failed','cancelled') THEN status ELSE $7 END,
                        updated_at=now()
                  WHERE site_id=$2 AND order_id=$3 AND provider='stripe'
                    AND amount_minor=$4 AND upper(currency)=$5
                    AND (provider_refund_id=$1 OR (provider_refund_id IS NULL AND id=$6))
                  RETURNING id,site_id,order_id,status`,
                [providerRefundId, siteId, orderId, amountMinor, currency, refundId, refundStatus]
              );
              const refund = applied.rows[0];
              if (refund?.status === 'succeeded') {
                await client.query(
                  `UPDATE commerce_orders
                      SET status='refunded',updated_at=now()
                    WHERE site_id=$1 AND id=$2 AND provider='stripe'
                      AND status IN ('paid','processing','fulfilled')
                      AND (SELECT COALESCE(SUM(r.amount_minor),0)
                             FROM commerce_refunds r
                            WHERE r.site_id=$1 AND r.order_id=$2
                              AND r.provider='stripe' AND r.status='succeeded') >= total_minor`,
                  [refund.site_id, refund.order_id]
                );
                }
              }
            }
          }
          const isSubscriptionLifecycleEvent = event.type.startsWith('customer.subscription.');
          const isSubscriptionInvoiceEvent = [
            'invoice.paid',
            'invoice.payment_succeeded',
            'invoice.payment_failed',
            'invoice.payment_action_required'
          ].includes(event.type);
          if (isSubscriptionLifecycleEvent || isSubscriptionInvoiceEvent) {
            const invoiceDetails = object.parent?.subscription_details ||
              object.subscription_details || {};
            const subscriptionReference = isSubscriptionLifecycleEvent
              ? object.id
              : (invoiceDetails.subscription || object.subscription);
            const subscriptionId = typeof subscriptionReference === 'string'
              ? subscriptionReference
              : subscriptionReference && typeof subscriptionReference.id === 'string'
                ? subscriptionReference.id
                : null;
            const md = isSubscriptionLifecycleEvent
              ? (object.metadata || {})
              : (invoiceDetails.metadata || {});

            if (md.purchase_type === 'membership') {
              await reconcileMembershipSubscription(client, {
                metadata: { ...md, customer: object.customer || invoiceDetails.customer },
                subscriptionId,
                secretKey: env.STRIPE_SECRET_KEY,
                fetchImpl: stripeFetch,
                fail,
              });
            }
          }
          await client.query("UPDATE billing_webhook_events SET status='processed',processed_at=now() WHERE provider='stripe' AND provider_event_id=$1",[event.id]);
          await client.query('COMMIT'); return sendJson(res,200,{received:true,requestId});
        } catch (error) {
          await client.query('ROLLBACK').catch(() => {});
          try {
            await client.query('BEGIN');
            await client.query(
              `INSERT INTO billing_webhook_events
                (provider,provider_event_id,event_type,payload_digest,status,last_error_code)
               VALUES('stripe',$1,$2,$3,'failed',$4)
               ON CONFLICT(provider,provider_event_id)
               DO UPDATE SET event_type=EXCLUDED.event_type,payload_digest=EXCLUDED.payload_digest,
                 status='failed',last_error_code=EXCLUDED.last_error_code,processed_at=NULL`,
              [
                event.id,
                event.type,
                digestWebhookBody(rawBody),
                String(error.code || 'ERR_VIRGOSCORPIO_HUB_BILLING_WEBHOOK_RECONCILIATION').slice(0, 120),
              ],
            );
            await client.query('COMMIT');
          } catch {
            await client.query('ROLLBACK').catch(() => {});
          }
          throw error;
        } finally {
          client.release();
        }
      }

      const publicProductPath = url.pathname.match(/^\/api\/v1\/public\/sites\/([0-9a-f-]{36})\/products(?:\/([a-z0-9][a-z0-9-]{0,180}))?$/i);
      if (req.method === 'GET' && publicProductPath) {
        if (!localPool) return sendJson(res, 503, { error: 'Public product catalog requires PostgreSQL.', code: 'ERR_VIRGOSCORPIO_HUB_DATABASE_DISABLED', requestId });
        const siteId = publicProductPath[1];
        if (!ID_RE.test(siteId)) return sendJson(res, 400, { error: 'Site identifier is invalid.', code: 'ERR_VIRGOSCORPIO_HUB_INVALID_ID', requestId });
        if (publicProductPath[2]) {
          const found = await localPool.query("SELECT id,slug,name,description,product_type,currency,price_minor,compare_at_price_minor,sku,stock_status,requires_shipping,weight_grams,images,attributes,created_at,updated_at FROM commerce_products WHERE site_id=$1 AND slug=$2 AND status='published' LIMIT 1", [siteId, publicProductPath[2]]);
          if (!found.rows[0]) return sendJson(res, 404, { error: 'Product not found.', code: 'ERR_VIRGOSCORPIO_HUB_PRODUCT_NOT_FOUND', requestId });
          return sendJson(res, 200, { product: found.rows[0], requestId });
        }
        const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit')) || 24));
        const offset = Math.max(0, Math.min(100000, Number(url.searchParams.get('offset')) || 0));
        const found = await localPool.query("SELECT id,slug,name,description,product_type,currency,price_minor,compare_at_price_minor,sku,stock_status,requires_shipping,weight_grams,images,attributes,created_at,updated_at FROM commerce_products WHERE site_id=$1 AND status='published' ORDER BY created_at DESC LIMIT $2 OFFSET $3", [siteId, limit, offset]);
        return sendJson(res, 200, { products: found.rows, limit, offset, requestId });
      }
      const publicPlansPath = url.pathname.match(/^\/api\/v1\/public\/sites\/([0-9a-f-]{36})\/membership-plans$/i);
      if (req.method === 'GET' && publicPlansPath) {
        if (!localPool) return sendJson(res, 503, { error: 'Public membership plans require PostgreSQL.', code: 'ERR_VIRGOSCORPIO_HUB_DATABASE_DISABLED', requestId });
        if (!ID_RE.test(publicPlansPath[1])) return sendJson(res, 400, { error: 'Site identifier is invalid.', code: 'ERR_VIRGOSCORPIO_HUB_INVALID_ID', requestId });
        const found = await localPool.query('SELECT id,slug,name,description,price_minor,currency,interval_unit,interval_count FROM membership_plans WHERE site_id=$1 AND active=true ORDER BY price_minor,name LIMIT 100', [publicPlansPath[1]]);
        return sendJson(res, 200, { plans: found.rows, requestId });
      }

      const auth = await authenticate(req);
      if (!auth) return sendJson(res, 401, { error: 'Authentication required.', code: 'ERR_VIRGOSCORPIO_HUB_UNAUTHORIZED', requestId });
      const actor = { ...auth, isDeveloper: auth.mode === 'development-token' };
      // Server-level routes need the minimal context consumed by transactional authorization.
      const transactionAuthorizationContext = { actor, fail };

      // Validate path/header/query context without changing each route family's
      // established capability authorization or forbidden-response contract.
      async function reconcileRouteSiteContext(routeSiteId, body = {}) {
        return siteIdFor({ req, url, body, actor, routeSiteId, requireMembership: false });
      }

      const presenceMatch = url.pathname.match(/^\/api\/v1\/sites\/([0-9a-f-]{36})\/presence$/i);
      const presenceHeartbeatMatch = url.pathname.match(/^\/api\/v1\/sites\/([0-9a-f-]{36})\/presence\/heartbeat$/i);
      const realtimeEventsMatch = url.pathname.match(/^\/api\/v1\/sites\/([0-9a-f-]{36})\/realtime\/events$/i);

      function presencePrincipal() {
        const principalId = actor.user.id || (actor.isDeveloper ? 'local-developer' : null);
        const sessionId = actor.sessionId || (actor.isDeveloper ? 'local-developer-session' : null);
        if (!principalId || !sessionId) throw fail(401, 'ERR_VIRGOSCORPIO_HUB_PRESENCE_PRINCIPAL_REQUIRED', 'A persistent authenticated session is required.');
        return { principalId, sessionId };
      }

      if (req.method === 'GET' && presenceMatch) {
        if (!presence) return sendJson(res, 503, { error: 'Real-time presence is not configured.', code: 'ERR_VIRGOSCORPIO_HUB_REALTIME_DISABLED', requestId });
        const siteId = presenceMatch[1];
        if (!ID_RE.test(siteId)) throw fail(400, 'ERR_VIRGOSCORPIO_HUB_INVALID_SITE_ID', 'siteId must be a valid UUID.');
        await reconcileRouteSiteContext(siteId);
        await requireRealtimeCapability(actor, siteId);
        const { principalId } = presencePrincipal();
        const members = await presence.list({ siteId, viewerId: principalId });
        return sendJson(res, 200, { presence: members, requestId });
      }

      if (req.method === 'POST' && presenceHeartbeatMatch) {
        if (!presence) return sendJson(res, 503, { error: 'Real-time presence is not configured.', code: 'ERR_VIRGOSCORPIO_HUB_REALTIME_DISABLED', requestId });
        const siteId = presenceHeartbeatMatch[1];
        if (!ID_RE.test(siteId)) throw fail(400, 'ERR_VIRGOSCORPIO_HUB_INVALID_SITE_ID', 'siteId must be a valid UUID.');
        await reconcileRouteSiteContext(siteId);
        await requireRealtimeCapability(actor, siteId);
        const { principalId, sessionId } = presencePrincipal();
        const limit = allowRequest('realtime-presence:' + siteId + ':' + principalId);
        if (!limit.allowed) {
          res.setHeader('retry-after', String(limit.retryAfterSeconds));
          return sendJson(res, 429, { error: 'Presence heartbeat rate limit exceeded.', code: 'ERR_VIRGOSCORPIO_HUB_REALTIME_RATE_LIMIT', requestId });
        }
        const body = await readJson(req, 8_192);
        await reconcileRouteSiteContext(siteId, body);
        if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(key => key !== 'availability')) {
          throw fail(400, 'ERR_VIRGOSCORPIO_HUB_PRESENCE_BODY_INVALID', 'Only the availability field is accepted.');
        }
        const saved = await presence.heartbeat({ siteId, principalId, sessionId, availability: body.availability === undefined ? 'active' : body.availability });
        if (realtimeBridge || realtimeHub) await (realtimeBridge || realtimeHub).publish({ siteId, topic: 'presence', payload: { kind: 'presence.refresh' } });
        return sendJson(res, 200, { presence: saved, requestId });
      }

      if (req.method === 'DELETE' && presenceHeartbeatMatch) {
        if (!presence) return sendJson(res, 503, { error: 'Real-time presence is not configured.', code: 'ERR_VIRGOSCORPIO_HUB_REALTIME_DISABLED', requestId });
        const siteId = presenceHeartbeatMatch[1];
        if (!ID_RE.test(siteId)) throw fail(400, 'ERR_VIRGOSCORPIO_HUB_INVALID_SITE_ID', 'siteId must be a valid UUID.');
        await reconcileRouteSiteContext(siteId);
        await requireRealtimeCapability(actor, siteId);
        const { principalId, sessionId } = presencePrincipal();
        await presence.leave({ siteId, principalId, sessionId });
        if (realtimeBridge || realtimeHub) await (realtimeBridge || realtimeHub).publish({ siteId, topic: 'presence', payload: { kind: 'presence.refresh' } });
        return sendJson(res, 200, { left: true, requestId });
      }

      if (req.method === 'GET' && realtimeEventsMatch) {
        if (!realtimeGateway) return sendJson(res, 503, { error: 'Real-time event delivery is not configured.', code: 'ERR_VIRGOSCORPIO_HUB_REALTIME_DISABLED', requestId });
        const siteId = realtimeEventsMatch[1];
        if (!ID_RE.test(siteId)) throw fail(400, 'ERR_VIRGOSCORPIO_HUB_INVALID_SITE_ID', 'siteId must be a valid UUID.');
        await reconcileRouteSiteContext(siteId);
        await requireRealtimeCapability(actor, siteId);
        const requestedTopics = url.searchParams.getAll('topic');
        if (requestedTopics.length > 1 || (requestedTopics.length === 1 && requestedTopics[0] !== 'presence')) {
          throw fail(400, 'ERR_VIRGOSCORPIO_HUB_REALTIME_TOPIC_INVALID', 'The initial real-time preview supports only the presence topic.');
        }
        const { principalId } = presencePrincipal();
        const limit = allowRequest('realtime-connect:' + siteId + ':' + principalId);
        if (!limit.allowed) {
          res.setHeader('retry-after', String(limit.retryAfterSeconds));
          return sendJson(res, 429, { error: 'Real-time connection rate limit exceeded.', code: 'ERR_VIRGOSCORPIO_HUB_REALTIME_RATE_LIMIT', requestId });
        }
        return await realtimeGateway.handle(req, res, {
          principal: { id: principalId, isDeveloper: actor.isDeveloper },
          sessionId: actor.sessionId || null,
          expiresAt: actor.expiresAt || null,
          siteId,
          topic: 'presence'
        });
      }

      const platformHandled = await handlePlatformRoute({ req, res, url, actor, siteIdFor, requireCapability, readJson, sendJson, fail, requestId, localPool, libraryStore, firewall, env, identity, maxBody, maxLibraryBody, maxOptimizerBytes: maxLibraryFileBytes, libraryOptimizer, store });
      if (platformHandled) return;

      if (await authRoutes.handleAuthenticated({ req, res, url, actor, requestId })) return;

      if (await aiTaskSubmissionRoutes.handle({ req, res, url, actor, requestId })) return;
      if (await aiTaskRoutes.handle({ req, res, url, actor, requestId })) return;
      if (req.method === 'GET' && url.pathname === '/api/v1/widgets') return sendJson(res, 200, { apiVersion: 1, widgets: registry.list(), requestId });

      if (req.method === 'GET' && url.pathname === '/api/v1/sites') {
        if (actor.isDeveloper) return sendJson(res, 200, { sites: env.VIRGOSCORPIO_HUB_DEFAULT_SITE_ID ? [{ id: env.VIRGOSCORPIO_HUB_DEFAULT_SITE_ID, slug: 'local', name: 'Local Site', defaultLocale: 'en' }] : [], requestId });
        return sendJson(res, 200, { sites: await identity.listSites(actor.user.id), requestId });
      }
      if (req.method === 'POST' && url.pathname === '/api/v1/sites') {
        if (actor.isDeveloper) throw fail(403, 'ERR_VIRGOSCORPIO_HUB_FORBIDDEN', 'Site creation requires an authenticated site owner.');
        const body = await readJson(req, Math.min(maxBody, 16_384));
        const site = await identity.createSite({ actorId: actor.user.id, slug: normalizeSlug(body.slug), name: body.name, requestId });
        return sendJson(res, 201, { site, requestId });
      }

      const designSystemMatch = url.pathname.match(/^\/api\/v1\/sites\/([0-9a-f-]{36})\/design-system$/i);
      if (designSystemMatch && ['GET','PUT'].includes(req.method)) {
        if (!localPool) return sendJson(res, 503, { error: 'Design systems require PostgreSQL.', code: 'ERR_VIRGOSCORPIO_HUB_DATABASE_DISABLED', requestId });
        const siteId = designSystemMatch[1]; await reconcileRouteSiteContext(siteId); await requireCapability(actor, siteId, req.method === 'GET' ? 'content:read' : 'site:manage');
        if (req.method === 'GET') {
          const designSystem = await withTransaction(localPool, async client => {
            await assertSiteCapabilityInTransaction(client, transactionAuthorizationContext, siteId, actor.user.id, 'content:read');
            const result = await client.query(
              'SELECT version,tokens,updated_at FROM site_design_systems WHERE site_id=$1',
              [siteId],
            );
            return result.rows[0] || null;
          });
          return sendJson(res, 200, { designSystem: designSystem || { version: 0, tokens: {} }, requestId });
        }
        const body = await readJson(req, Math.min(maxBody, 64_000)); await reconcileRouteSiteContext(siteId, body); const validation = validateDesignTokens(body.tokens || {});
        if (!validation.valid) throw fail(422, 'ERR_VIRGOSCORPIO_HUB_DESIGN_TOKENS_INVALID', 'Design tokens failed validation.', validation.errors);
        const designSystem = await withTransaction(localPool, async client => {
          const current = await client.query('SELECT version FROM site_design_systems WHERE site_id=$1 FOR UPDATE', [siteId]);
          const version = current.rows[0]?.version || 0; const expected = body.expectedVersion === undefined ? version : Number(body.expectedVersion);
          if (!Number.isInteger(expected) || expected !== version) throw fail(409, 'ERR_VIRGOSCORPIO_HUB_VERSION_CONFLICT', 'The design system changed since it was loaded.', { expectedVersion: expected, currentVersion: version });
          const saved = await client.query(`INSERT INTO site_design_systems(site_id,version,tokens,updated_by,updated_at) VALUES($1,1,$2::jsonb,$3,now())
            ON CONFLICT(site_id) DO UPDATE SET version=site_design_systems.version+1,tokens=EXCLUDED.tokens,updated_by=EXCLUDED.updated_by,updated_at=now() RETURNING version,tokens,updated_at`, [siteId, JSON.stringify(body.tokens || {}), actor.user.id]);
          const updated = saved.rows[0];
          await identity?.audit(
            { siteId, actorId: actor.user.id, action: 'design_system.updated', targetType: 'design_system', requestId, details: { version: updated.version } },
            { queryable: client },
          );
          return updated;
        });
        return sendJson(res, 200, { designSystem, requestId });
      }

      const reusableCollectionMatch = url.pathname.match(/^\/api\/v1\/sites\/([0-9a-f-]{36})\/reusable-components$/i);
      const reusableItemMatch = url.pathname.match(/^\/api\/v1\/sites\/([0-9a-f-]{36})\/reusable-components\/([0-9a-f-]{36})$/i);
      if ((reusableCollectionMatch && ['GET','POST'].includes(req.method)) || (reusableItemMatch && ['PUT','DELETE'].includes(req.method))) {
        if (!localPool) return sendJson(res, 503, { error: 'Reusable components require PostgreSQL.', code: 'ERR_VIRGOSCORPIO_HUB_DATABASE_DISABLED', requestId });
        const siteId = reusableCollectionMatch?.[1] || reusableItemMatch[1]; await reconcileRouteSiteContext(siteId); await requireCapability(actor, siteId, req.method === 'GET' ? 'content:read' : 'content:edit');
        const auditMutation = async (action, component, queryable) => {
          if (!identity || !actor.user.id) return;
          await identity.audit({
            siteId,
            actorId: actor.user.id,
            action,
            targetType: 'reusable-component',
            targetId: component.id,
            requestId,
            details: { slug: component.slug, version: component.version },
          }, { queryable });
        };
        if (req.method === 'GET') {
          const components = await withTransaction(localPool, async client => {
            await assertSiteCapabilityInTransaction(client, transactionAuthorizationContext, siteId, actor.user.id, 'content:read');
            const result = await client.query(
              'SELECT id,slug,name,version,document,created_at,updated_at FROM reusable_components WHERE site_id=$1 ORDER BY name',
              [siteId],
            );
            return result.rows;
          });
          return sendJson(res, 200, { components, requestId });
        }
        if (req.method === 'DELETE') {
          const deleted = await withTransaction(localPool, async client => {
            const result = await client.query('DELETE FROM reusable_components WHERE site_id=$1 AND id=$2 RETURNING id,slug,version', [siteId, reusableItemMatch[2]]);
            const component = result.rows[0];
            if (!component) throw fail(404, 'ERR_VIRGOSCORPIO_HUB_COMPONENT_NOT_FOUND', 'Reusable component not found.');
            await auditMutation('reusable_component.deleted', component, client);
            return component;
          });
          return sendJson(res, 200, { deleted: true, requestId });
        }
        const body = await readJson(req, Math.min(maxBody, 1_000_000)); await reconcileRouteSiteContext(siteId, body); const validation = validatePageDocument(body.document);
        if (!validation.valid) throw fail(422, 'ERR_VIRGOSCORPIO_HUB_INVALID_DOCUMENT', 'Reusable component document failed validation.', validation.errors);
        if (!/^[a-z0-9][a-z0-9-]{0,100}$/.test(String(body.slug || '')) || typeof body.name !== 'string' || !body.name.trim() || body.name.length > 180) throw fail(400, 'ERR_VIRGOSCORPIO_HUB_COMPONENT_METADATA_INVALID', 'A safe slug and component name are required.');
        if (req.method === 'POST') {
          const component = await withTransaction(localPool, async client => {
            const result = await client.query('INSERT INTO reusable_components(site_id,slug,name,document,created_by,updated_by) VALUES($1,$2,$3,$4::jsonb,$5,$5) RETURNING id,slug,name,version,document,created_at,updated_at', [siteId, body.slug, body.name.trim(), JSON.stringify(body.document), actor.user.id]);
            const savedComponent = result.rows[0];
            await auditMutation('reusable_component.created', savedComponent, client);
            return savedComponent;
          });
          return sendJson(res, 201, { component, requestId });
        }
        const expected = Number(body.expectedVersion);
        const component = await withTransaction(localPool, async client => {
          const result = await client.query('UPDATE reusable_components SET slug=$3,name=$4,document=$5::jsonb,version=version+1,updated_by=$6,updated_at=now() WHERE site_id=$1 AND id=$2 AND version=$7 RETURNING id,slug,name,version,document,updated_at', [siteId, reusableItemMatch[2], body.slug, body.name.trim(), JSON.stringify(body.document), actor.user.id, expected]);
          const savedComponent = result.rows[0];
          if (!savedComponent) throw fail(409, 'ERR_VIRGOSCORPIO_HUB_VERSION_CONFLICT', 'The reusable component changed or was removed since it was loaded.');
          await auditMutation('reusable_component.updated', savedComponent, client);
          return savedComponent;
        });
        return sendJson(res, 200, { component, requestId });
      }

      const templateCollectionMatch = url.pathname.match(/^\/api\/v1\/sites\/([0-9a-f-]{36})\/templates$/i);
      const templateItemMatch = url.pathname.match(/^\/api\/v1\/sites\/([0-9a-f-]{36})\/templates\/([0-9a-f-]{36})$/i);
      if ((templateCollectionMatch && ['GET','POST'].includes(req.method)) || (templateItemMatch && ['PUT','DELETE'].includes(req.method))) {
        if (!localPool) return sendJson(res, 503, { error: 'Site templates require PostgreSQL.', code: 'ERR_VIRGOSCORPIO_HUB_DATABASE_DISABLED', requestId });
        const siteId = templateCollectionMatch?.[1] || templateItemMatch[1]; await reconcileRouteSiteContext(siteId); await requireCapability(actor, siteId, req.method === 'GET' ? 'content:read' : 'site:manage');
        if (req.method === 'GET') {
          const templates = await withTransaction(localPool, async client => {
            await assertSiteCapabilityInTransaction(client, transactionAuthorizationContext, siteId, actor.user.id, 'content:read');
            const result = await client.query(
              'SELECT id,slug,name,template_type,version,active,document,created_at,updated_at FROM site_templates WHERE site_id=$1 ORDER BY template_type,name',
              [siteId],
            );
            return result.rows;
          });
          return sendJson(res, 200, { templates, requestId });
        }
        if (req.method === 'DELETE') { const deleted = await localPool.query('DELETE FROM site_templates WHERE site_id=$1 AND id=$2 AND active=false RETURNING id', [siteId, templateItemMatch[2]]); if (!deleted.rows[0]) throw fail(409, 'ERR_VIRGOSCORPIO_HUB_TEMPLATE_ACTIVE_OR_MISSING', 'Only an inactive template can be deleted.'); return sendJson(res, 200, { deleted: true, requestId }); }
        const body = await readJson(req, Math.min(maxBody, 1_000_000)); await reconcileRouteSiteContext(siteId, body); const validation = validatePageDocument(body.document);
        if (!validation.valid) throw fail(422, 'ERR_VIRGOSCORPIO_HUB_INVALID_DOCUMENT', 'Template document failed validation.', validation.errors);
        if (!/^[a-z0-9][a-z0-9-]{0,100}$/.test(String(body.slug || '')) || typeof body.name !== 'string' || !body.name.trim() || body.name.length > 180 || !['single','archive','header','footer','404','search','page'].includes(body.templateType)) throw fail(400, 'ERR_VIRGOSCORPIO_HUB_TEMPLATE_METADATA_INVALID', 'Template slug, name, or type is invalid.');
        const client = await localPool.connect();
        try {
          await client.query('BEGIN');
          let result;
          if (req.method === 'POST') {
            result = await client.query('INSERT INTO site_templates(site_id,slug,name,template_type,document,active,created_by,updated_by) VALUES($1,$2,$3,$4,$5::jsonb,false,$6,$6) RETURNING id,slug,name,template_type,version,active,document,updated_at', [siteId, body.slug, body.name.trim(), body.templateType, JSON.stringify(body.document), actor.user.id]);
          } else {
            const current = await client.query('SELECT template_type,version FROM site_templates WHERE site_id=$1 AND id=$2 FOR UPDATE', [siteId, templateItemMatch[2]]);
            if (!current.rows[0] || Number(body.expectedVersion) !== current.rows[0].version) throw fail(409, 'ERR_VIRGOSCORPIO_HUB_VERSION_CONFLICT', 'The template changed or was removed since it was loaded.');
            const type = body.templateType || current.rows[0].template_type;
            if (body.active === true) await client.query('UPDATE site_templates SET active=false,updated_at=now() WHERE site_id=$1 AND template_type=$2 AND active=true', [siteId, type]);
            result = await client.query('UPDATE site_templates SET slug=$3,name=$4,template_type=$5,document=$6::jsonb,active=$7,version=version+1,updated_by=$8,updated_at=now() WHERE site_id=$1 AND id=$2 RETURNING id,slug,name,template_type,version,active,document,updated_at', [siteId, templateItemMatch[2], body.slug, body.name.trim(), type, JSON.stringify(body.document), body.active === true, actor.user.id]);
          }
          await client.query('COMMIT'); return sendJson(res, req.method === 'POST' ? 201 : 200, { template: result.rows[0], requestId });
        } catch (error) { await client.query('ROLLBACK').catch(() => {}); throw error; } finally { client.release(); }
      }

      const termsCollectionMatch = url.pathname.match(/^\/api\/v1\/sites\/([0-9a-f-]{36})\/terms$/i);
      const termItemMatch = url.pathname.match(/^\/api\/v1\/sites\/([0-9a-f-]{36})\/terms\/([0-9a-f-]{36})$/i);
      if ((termsCollectionMatch && ['GET', 'POST'].includes(req.method)) || (termItemMatch && ['PUT', 'DELETE'].includes(req.method))) {
        if (!localPool) throw fail(503, 'ERR_VIRGOSCORPIO_HUB_DATABASE_DISABLED', 'Taxonomy management requires PostgreSQL.');
        const siteId = termsCollectionMatch?.[1] || termItemMatch[1];
        const body = ['POST', 'PUT'].includes(req.method) ? await readJson(req, Math.min(maxBody, 64_000)) : {};
        await siteIdFor({ req, url, body, actor, routeSiteId: siteId });
        await requireCapability(actor, siteId, req.method === 'GET' ? 'content:read' : 'content:edit');
        if (req.method === 'GET') {
          const taxonomy = url.searchParams.get('taxonomy');
          if (taxonomy && !/^[a-z][a-z0-9_-]{0,62}$/.test(taxonomy)) throw fail(400, 'ERR_VIRGOSCORPIO_HUB_TAXONOMY_INVALID', 'taxonomy must be a lowercase identifier.');
          const values = taxonomy ? [siteId, taxonomy] : [siteId];
          const terms = await withTransaction(localPool, async client => {
            await assertSiteCapabilityInTransaction(client, transactionAuthorizationContext, siteId, actor.user.id, 'content:read');
            const result = await client.query(
              `SELECT id,site_id,taxonomy,slug,label,version,metadata FROM taxonomy_terms WHERE site_id=$1 AND deleted_at IS NULL ${taxonomy ? 'AND taxonomy=$2' : ''} ORDER BY taxonomy,label LIMIT 500`,
              values,
            );
            return result.rows;
          });
          return sendJson(res, 200, { terms, requestId });
        }
        if (req.method === 'POST') {
          // The bounded body was parsed before site-context validation.
          const taxonomy = String(body.taxonomy || 'category').toLowerCase();
          const slug = normalizeSlug(body.slug || body.label);
          if (!/^[a-z][a-z0-9_-]{0,62}$/.test(taxonomy) || !slug || slug.length > 180 || typeof body.label !== 'string' || !body.label.trim() || body.label.length > 180) throw fail(400, 'ERR_VIRGOSCORPIO_HUB_TAXONOMY_INVALID', 'taxonomy, slug and label are required and must be valid.');
          const metadata = body.metadata === undefined ? {} : body.metadata;
          if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata) || JSON.stringify(metadata).length > 16_000) throw fail(400, 'ERR_VIRGOSCORPIO_HUB_TAXONOMY_METADATA_INVALID', 'metadata must be a JSON object up to 16 KB.');
          const client = await localPool.connect();
          try {
            await client.query('BEGIN');
            const result = await client.query('INSERT INTO taxonomy_terms(site_id,taxonomy,slug,label,metadata) VALUES($1,$2,$3,$4,$5::jsonb) RETURNING id,site_id,taxonomy,slug,label,version,metadata', [siteId, taxonomy, slug, body.label.trim(), JSON.stringify(metadata)]);
            const term = result.rows[0];
            await writeTaxonomyOutboxEvent(client, { term, status: 'active', actorId: actor.user.id, correlationId: requestId });
            if (identity && actor.user.id) await identity.audit({ siteId, actorId: actor.user.id, action: 'taxonomy.created', targetType: 'taxonomy-term', targetId: term.id, requestId, details: { taxonomy, slug } }, { queryable: client });
            await client.query('COMMIT');
            return sendJson(res, 201, { term, requestId });
          } catch (error) { await client.query('ROLLBACK').catch(() => {}); if (error.code === '23505') throw fail(409, 'ERR_VIRGOSCORPIO_HUB_TAXONOMY_CONFLICT', 'A term with this slug already exists in the taxonomy.'); throw error; }
          finally { client.release(); }
        }
        const termId = termItemMatch[2];
        const client = await localPool.connect();
        try {
          await client.query('BEGIN');
          const selected = await client.query('SELECT id,site_id,taxonomy,slug,label,version,metadata FROM taxonomy_terms WHERE site_id=$1 AND id=$2 AND deleted_at IS NULL FOR UPDATE', [siteId, termId]);
          const existing = selected.rows[0];
          if (!existing) throw fail(404, 'ERR_VIRGOSCORPIO_HUB_TAXONOMY_TERM_NOT_FOUND', 'Taxonomy term not found.');
          if (req.method === 'PUT') {
            // The bounded body was parsed before site-context validation.
            if (!Number.isInteger(Number(body.expectedVersion)) || Number(body.expectedVersion) !== existing.version) throw fail(409, 'ERR_VIRGOSCORPIO_HUB_VERSION_CONFLICT', 'Taxonomy term changed since it was loaded. Reload before retrying.');
            const label = body.label === undefined ? existing.label : body.label;
            const slug = body.slug === undefined ? existing.slug : normalizeSlug(body.slug);
            const metadata = body.metadata === undefined ? existing.metadata : body.metadata;
            if (typeof label !== 'string' || !label.trim() || label.length > 180 || !slug || slug.length > 180 || !metadata || typeof metadata !== 'object' || Array.isArray(metadata) || JSON.stringify(metadata).length > 16_000) throw fail(400, 'ERR_VIRGOSCORPIO_HUB_TAXONOMY_INVALID', 'Term label, slug or metadata is invalid.');
            const updated = await client.query('UPDATE taxonomy_terms SET slug=$3,label=$4,metadata=$5::jsonb,version=version+1 WHERE site_id=$1 AND id=$2 RETURNING id,site_id,taxonomy,slug,label,version,metadata', [siteId, termId, slug, label.trim(), JSON.stringify(metadata)]);
            const term = updated.rows[0];
            await writeTaxonomyOutboxEvent(client, { term, status: 'active', actorId: actor.user.id, correlationId: requestId });
            if (identity && actor.user.id) await identity.audit({ siteId, actorId: actor.user.id, action: 'taxonomy.updated', targetType: 'taxonomy-term', targetId: term.id, requestId }, { queryable: client });
            await client.query('COMMIT');
            return sendJson(res, 200, { term, requestId });
          }
          const updated = await client.query('UPDATE taxonomy_terms SET version=version+1,deleted_at=now() WHERE site_id=$1 AND id=$2 RETURNING id,site_id,taxonomy,slug,label,version,metadata', [siteId, termId]);
          const term = updated.rows[0];
          await writeTaxonomyOutboxEvent(client, { term, status: 'deleted', actorId: actor.user.id, correlationId: requestId });
          if (identity && actor.user.id) await identity.audit({ siteId, actorId: actor.user.id, action: 'taxonomy.deleted', targetType: 'taxonomy-term', targetId: term.id, requestId }, { queryable: client });
          await client.query('COMMIT');
          return sendJson(res, 200, { deleted: true, termId, requestId });
        } catch (error) { await client.query('ROLLBACK').catch(() => {}); if (error.code === '23505') throw fail(409, 'ERR_VIRGOSCORPIO_HUB_TAXONOMY_CONFLICT', 'A term with this slug already exists.'); throw error; }
        finally { client.release(); }
      }

      const relationshipsCollectionMatch = url.pathname.match(/^\/api\/v1\/sites\/([0-9a-f-]{36})\/relationships$/i);
      const relationshipItemMatch = url.pathname.match(/^\/api\/v1\/sites\/([0-9a-f-]{36})\/relationships\/([0-9a-f-]{36})$/i);
      if ((relationshipsCollectionMatch && ['GET', 'POST'].includes(req.method)) || (relationshipItemMatch && req.method === 'DELETE')) {
        if (!localPool) throw fail(503, 'ERR_VIRGOSCORPIO_HUB_DATABASE_DISABLED', 'Relationship management requires PostgreSQL.');
        const siteId = relationshipsCollectionMatch?.[1] || relationshipItemMatch[1];
        const body = req.method === 'POST' ? await readJson(req, Math.min(maxBody, 32_000)) : {};
        await siteIdFor({ req, url, body, actor, routeSiteId: siteId });
        await requireCapability(actor, siteId, req.method === 'GET' ? 'content:read' : 'content:edit');
        if (req.method === 'GET') {
          const relationships = await withTransaction(localPool, async client => {
            await assertSiteCapabilityInTransaction(client, transactionAuthorizationContext, siteId, actor.user.id, 'content:read');
            const result = await client.query(
              'SELECT id,source_id,target_id,kind,metadata,version,created_at,deleted_at FROM content_relationships WHERE site_id=$1 AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 500',
              [siteId],
            );
            return result.rows;
          });
          return sendJson(res, 200, { relationships, requestId });
        }
        if (req.method === 'POST') {
          if (!ID_RE.test(String(body.sourceId || '')) || !ID_RE.test(String(body.targetId || '')) || body.sourceId === body.targetId || !['HAS_TERM','PARENT_OF','RELATED_TO','LOCALIZED_AS','NAVIGATES_TO'].includes(body.kind)) throw fail(400, 'ERR_VIRGOSCORPIO_HUB_RELATIONSHIP_INVALID', 'sourceId, targetId and an approved relationship kind are required.');
          const client = await localPool.connect();
          try {
            await client.query('BEGIN');
            const src = await client.query(`SELECT id,'content'::text AS node_type FROM content_items WHERE site_id=$1 AND id=$2 AND deleted_at IS NULL UNION ALL SELECT id,'term'::text AS node_type FROM taxonomy_terms WHERE site_id=$1 AND id=$2 AND deleted_at IS NULL LIMIT 1`, [siteId, body.sourceId]);
            const dst = await client.query(`SELECT id,'content'::text AS node_type FROM content_items WHERE site_id=$1 AND id=$2 AND deleted_at IS NULL UNION ALL SELECT id,'term'::text AS node_type FROM taxonomy_terms WHERE site_id=$1 AND id=$2 AND deleted_at IS NULL LIMIT 1`, [siteId, body.targetId]);
            if (!src.rows[0] || !dst.rows[0]) throw fail(404, 'ERR_VIRGOSCORPIO_HUB_RELATIONSHIP_ENDPOINT_NOT_FOUND', 'Both relationship endpoints must exist in the selected site.');
            const sourceType = src.rows[0].node_type; const targetType = dst.rows[0].node_type;
            if (body.kind === 'HAS_TERM' && (sourceType !== 'content' || targetType !== 'term')) throw fail(422, 'ERR_VIRGOSCORPIO_HUB_RELATIONSHIP_TYPE', 'HAS_TERM must connect content to a taxonomy term.');
            if (body.kind === 'PARENT_OF' && sourceType !== targetType) throw fail(422, 'ERR_VIRGOSCORPIO_HUB_RELATIONSHIP_TYPE', 'PARENT_OF endpoints must both be content or both be taxonomy terms.');
            if (!['HAS_TERM','PARENT_OF'].includes(body.kind) && (sourceType !== 'content' || targetType !== 'content')) throw fail(422, 'ERR_VIRGOSCORPIO_HUB_RELATIONSHIP_TYPE', 'This relation kind must connect content records.');
            const metadata = body.metadata === undefined ? {} : body.metadata;
            if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata) || JSON.stringify(metadata).length > 16_000) throw fail(400, 'ERR_VIRGOSCORPIO_HUB_RELATIONSHIP_METADATA', 'metadata must be a JSON object up to 16 KB.');
            const inserted = await client.query('INSERT INTO content_relationships(site_id,source_id,target_id,kind,metadata) VALUES($1,$2,$3,$4,$5::jsonb) RETURNING id,site_id,source_id,target_id,kind,metadata,version,created_at', [siteId, body.sourceId, body.targetId, body.kind, JSON.stringify(metadata)]);
            const rel = inserted.rows[0];
            await client.query(
              "INSERT INTO outbox_events(aggregate_type,aggregate_id,aggregate_version,event_type,payload,site_id,actor_id,correlation_id,classification) VALUES('relationship',$1,$2,'relationship.upsert',$3::jsonb,$4,$5,$6,'site-private') ON CONFLICT(aggregate_type,aggregate_id,aggregate_version,event_type) DO NOTHING",
              [rel.id, rel.version, JSON.stringify({ relationshipId: rel.id, siteId, sourceId: rel.source_id, targetId: rel.target_id, sourceType, targetType, kind: rel.kind, version: rel.version }), siteId, actor.user.id || null, requestId || null]
            );
            if (identity && actor.user.id) await identity.audit({ siteId, actorId: actor.user.id, action: 'relationship.created', targetType: 'relationship', targetId: rel.id, requestId, details: { kind: rel.kind } }, { queryable: client });
            await client.query('COMMIT');
            return sendJson(res, 201, { relationship: rel, requestId });
          } catch (error) { await client.query('ROLLBACK').catch(() => {}); if (error.code === '23505') throw fail(409, 'ERR_VIRGOSCORPIO_HUB_RELATIONSHIP_EXISTS', 'This relationship already exists.'); throw error; }
          finally { client.release(); }
        }
        const relationshipId = relationshipItemMatch[2]; const client = await localPool.connect();
        try {
          await client.query('BEGIN');
          const found = await client.query('SELECT * FROM content_relationships WHERE site_id=$1 AND id=$2 AND deleted_at IS NULL FOR UPDATE', [siteId, relationshipId]);
          const rel = found.rows[0]; if (!rel) throw fail(404, 'ERR_VIRGOSCORPIO_HUB_RELATIONSHIP_NOT_FOUND', 'Relationship not found.');
          const src = await client.query("SELECT id,'content'::text AS node_type FROM content_items WHERE site_id=$1 AND id=$2 UNION ALL SELECT id,'term'::text AS node_type FROM taxonomy_terms WHERE site_id=$1 AND id=$2 LIMIT 1", [siteId, rel.source_id]);
          const dst = await client.query("SELECT id,'content'::text AS node_type FROM content_items WHERE site_id=$1 AND id=$2 UNION ALL SELECT id,'term'::text AS node_type FROM taxonomy_terms WHERE site_id=$1 AND id=$2 LIMIT 1", [siteId, rel.target_id]);
          const version = rel.version + 1;
          await client.query('UPDATE content_relationships SET version=$3,deleted_at=now() WHERE site_id=$1 AND id=$2', [siteId, relationshipId, version]);
          await client.query(
            "INSERT INTO outbox_events(aggregate_type,aggregate_id,aggregate_version,event_type,payload,site_id,actor_id,correlation_id,classification) VALUES('relationship',$1,$2,'relationship.delete',$3::jsonb,$4,$5,$6,'site-private') ON CONFLICT(aggregate_type,aggregate_id,aggregate_version,event_type) DO NOTHING",
            [rel.id, version, JSON.stringify({ relationshipId: rel.id, siteId, sourceId: rel.source_id, targetId: rel.target_id, sourceType: src.rows[0]?.node_type || 'content', targetType: dst.rows[0]?.node_type || (rel.kind === 'HAS_TERM' ? 'term' : 'content'), kind: rel.kind, version }), siteId, actor.user.id || null, requestId || null]
          );
          if (identity && actor.user.id) await identity.audit({ siteId, actorId: actor.user.id, action: 'relationship.deleted', targetType: 'relationship', targetId: rel.id, requestId }, { queryable: client });
          await client.query('COMMIT');
          return sendJson(res, 200, { deleted: true, relationshipId, requestId });
        } catch (error) { await client.query('ROLLBACK').catch(() => {}); throw error; }
        finally { client.release(); }
      }

      const menuCollectionMatch = url.pathname.match(/^\/api\/v1\/sites\/([0-9a-f-]{36})\/menus$/i);
      const menuItemMatch = url.pathname.match(/^\/api\/v1\/sites\/([0-9a-f-]{36})\/menus\/([a-z0-9][a-z0-9-]{0,100})$/i);
      if ((menuCollectionMatch && ['GET','POST'].includes(req.method)) || (menuItemMatch && ['PUT','DELETE'].includes(req.method))) {
        if (!localPool) return sendJson(res, 503, { error: 'Navigation menus require PostgreSQL.', code: 'ERR_VIRGOSCORPIO_HUB_DATABASE_DISABLED', requestId });
        const siteId = menuCollectionMatch?.[1] || menuItemMatch[1]; await reconcileRouteSiteContext(siteId); await requireCapability(actor, siteId, req.method === 'GET' ? 'content:read' : 'site:manage');
        if (req.method === 'GET') {
          const menus = await withTransaction(localPool, async client => {
            await assertSiteCapabilityInTransaction(client, transactionAuthorizationContext, siteId, actor.user.id, 'content:read');
            const result = await client.query(
              'SELECT id,slug,name,version,items,presentation,created_at,updated_at FROM navigation_menus WHERE site_id=$1 ORDER BY name',
              [siteId],
            );
            return result.rows;
          });
          return sendJson(res, 200, { menus, requestId });
        }
        if (req.method === 'DELETE') {
          await withIdentityAuditTransaction({
            localPool,
            identity,
            fail,
            unavailableMessage: 'Navigation menu changes require the identity audit service.',
            mutate: async queryable => {
              const deleted = await queryable.query(
                'DELETE FROM navigation_menus WHERE site_id=$1 AND slug=$2 RETURNING id,slug,version',
                [siteId, menuItemMatch[2]],
              );
              if (!deleted.rows[0]) {
                throw fail(404, 'ERR_VIRGOSCORPIO_HUB_MENU_NOT_FOUND', 'Navigation menu not found.');
              }
              return deleted.rows[0];
            },
            audit: menu => ({
              siteId,
              actorId: actor.user.id,
              action: 'navigation.menu_deleted',
              targetType: 'navigation-menu',
              targetId: menu.id,
              requestId,
              details: { slug: menu.slug, version: menu.version },
            }),
          });
          return sendJson(res, 200, { deleted: true, requestId });
        }

        const body = await readJson(req, Math.min(maxBody, 256_000));
        await reconcileRouteSiteContext(siteId, body);
        const validation = validateMenuItems(body.items || []);
        if (!validation.valid) throw fail(422, 'ERR_VIRGOSCORPIO_HUB_MENU_INVALID', 'Navigation menu failed validation.', validation.errors);
        if (!/^[a-z0-9][a-z0-9-]{0,100}$/.test(String(body.slug || '')) || typeof body.name !== 'string' || !body.name.trim() || body.name.length > 180) throw fail(400, 'ERR_VIRGOSCORPIO_HUB_MENU_METADATA_INVALID', 'Menu slug and name are required.');
        const presentation = body.presentation === undefined ? {} : body.presentation;
        if (!presentation || typeof presentation !== 'object' || Array.isArray(presentation) || Buffer.byteLength(JSON.stringify(presentation)) > 16_384) throw fail(400, 'ERR_VIRGOSCORPIO_HUB_MENU_PRESENTATION_INVALID', 'presentation must be a small JSON object.');
        const expected = req.method === 'PUT' ? Number(body.expectedVersion) : null;
        const saved = await withIdentityAuditTransaction({
          localPool,
          identity,
          fail,
          unavailableMessage: 'Navigation menu changes require the identity audit service.',
          mutate: async queryable => {
            const result = req.method === 'POST'
              ? await queryable.query(
                'INSERT INTO navigation_menus(site_id,slug,name,items,presentation,updated_by) VALUES($1,$2,$3,$4::jsonb,$5::jsonb,$6) RETURNING id,slug,name,version,items,presentation,updated_at',
                [siteId, body.slug, body.name.trim(), JSON.stringify(body.items || []), JSON.stringify(presentation), actor.user.id],
              )
              : await queryable.query(
                'UPDATE navigation_menus SET name=$3,items=$4::jsonb,presentation=$5::jsonb,version=version+1,updated_by=$6,updated_at=now() WHERE site_id=$1 AND slug=$2 AND version=$7 RETURNING id,slug,name,version,items,presentation,updated_at',
                [siteId, menuItemMatch[2], body.name.trim(), JSON.stringify(body.items || []), JSON.stringify(presentation), actor.user.id, expected],
              );
            if (!result.rows[0]) {
              throw fail(409, 'ERR_VIRGOSCORPIO_HUB_VERSION_CONFLICT', 'Menu already exists or changed since it was loaded.');
            }
            return result.rows[0];
          },
          audit: menu => ({
            siteId,
            actorId: actor.user.id,
            action: req.method === 'POST' ? 'navigation.menu_created' : 'navigation.menu_updated',
            targetType: 'navigation-menu',
            targetId: menu.id,
            requestId,
            details: { slug: menu.slug, version: menu.version },
          }),
        });
        return sendJson(res, req.method === 'POST' ? 201 : 200, { menu: saved, requestId });
      }

      const aiPolicyMatch = url.pathname.match(/^\/api\/v1\/sites\/([0-9a-f-]{36})\/ai-policy$/i);
      if (aiPolicyMatch && ['GET','PUT'].includes(req.method)) {
        if (!localPool) throw fail(503, 'ERR_VIRGOSCORPIO_HUB_DATABASE_DISABLED', 'AI governance configuration requires PostgreSQL.');
        const siteId = aiPolicyMatch[1]; await reconcileRouteSiteContext(siteId); await requireCapability(actor, siteId, 'site:manage');
        if (req.method === 'GET') {
          const policy = await withTransaction(localPool, async client => {
            await assertSiteCapabilityInTransaction(client, transactionAuthorizationContext, siteId, actor.user.id, 'site:manage');
            await client.query(
              'INSERT INTO site_ai_policies(site_id) VALUES($1) ON CONFLICT(site_id) DO NOTHING',
              [siteId],
            );
            const result = await client.query(
              'SELECT site_id,enabled,allow_external_content,allowed_providers,max_data_classification,daily_request_limit,daily_input_chars_limit,require_human_review,updated_by,updated_at FROM site_ai_policies WHERE site_id=$1',
              [siteId],
            );
            return result.rows[0] || null;
          });
          return sendJson(res, 200, { policy, availableProviders: [...AI_PROVIDERS], classificationLevels: Object.keys(DATA_CLASSIFICATION_RANK), requestId });
        }
        const body = await readJson(req, Math.min(maxBody, 32_000));
        await reconcileRouteSiteContext(siteId, body);
        const allowedProviders = body.allowedProviders;
        if (!Array.isArray(allowedProviders) || allowedProviders.length < 1 || allowedProviders.length > AI_PROVIDERS.size || allowedProviders.some(provider => typeof provider !== 'string' || !AI_PROVIDERS.has(provider)) || new Set(allowedProviders).size !== allowedProviders.length) throw fail(400, 'ERR_VIRGOSCORPIO_HUB_AI_POLICY_INVALID', 'allowedProviders must contain unique supported provider names.');
        if (typeof body.enabled !== 'boolean' || typeof body.allowExternalContent !== 'boolean' || !Object.hasOwn(DATA_CLASSIFICATION_RANK, body.maxDataClassification)) throw fail(400, 'ERR_VIRGOSCORPIO_HUB_AI_POLICY_INVALID', 'enabled, allowExternalContent and maxDataClassification are required.');
        if (body.requireHumanReview !== undefined && body.requireHumanReview !== true) throw fail(400, 'ERR_VIRGOSCORPIO_HUB_AI_REVIEW_REQUIRED', 'Human review is mandatory for AI-generated content.');
        const dailyRequests = Number(body.dailyRequestLimit); const dailyChars = Number(body.dailyInputCharsLimit);
        if (!Number.isInteger(dailyRequests) || dailyRequests < 1 || dailyRequests > 100_000 || !Number.isInteger(dailyChars) || dailyChars < 1000 || dailyChars > 100_000_000) throw fail(400, 'ERR_VIRGOSCORPIO_HUB_AI_POLICY_INVALID', 'dailyRequestLimit must be 1â€“100000 and dailyInputCharsLimit must be 1000â€“100000000.');
        if (body.allowExternalContent && env.AI_ALLOW_EXTERNAL_CONTENT !== 'true') throw fail(409, 'ERR_VIRGOSCORPIO_HUB_AI_EXTERNAL_APPROVAL_REQUIRED', 'Set AI_ALLOW_EXTERNAL_CONTENT=true in deployment configuration before enabling external content processing for a site.');
        const globalAllow = new Set(String(env.AI_ALLOWED_PROVIDERS || 'mock').split(',').map(item => item.trim()).filter(Boolean));
        if (allowedProviders.some(provider => !globalAllow.has(provider))) throw fail(409, 'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_GLOBAL_POLICY', 'A site policy cannot grant a provider that the global deployment allowlist excludes.');
        const updated = await withTransaction(localPool, async client => {
          const result = await client.query(`INSERT INTO site_ai_policies(site_id,enabled,allow_external_content,allowed_providers,max_data_classification,daily_request_limit,daily_input_chars_limit,require_human_review,updated_by,updated_at)
            VALUES($1,$2,$3,$4::jsonb,$5,$6,$7,true,$8,now())
            ON CONFLICT(site_id) DO UPDATE SET enabled=EXCLUDED.enabled,allow_external_content=EXCLUDED.allow_external_content,allowed_providers=EXCLUDED.allowed_providers,max_data_classification=EXCLUDED.max_data_classification,daily_request_limit=EXCLUDED.daily_request_limit,daily_input_chars_limit=EXCLUDED.daily_input_chars_limit,require_human_review=true,updated_by=EXCLUDED.updated_by,updated_at=now()
            RETURNING site_id,enabled,allow_external_content,allowed_providers,max_data_classification,daily_request_limit,daily_input_chars_limit,require_human_review,updated_by,updated_at`, [siteId, body.enabled, body.allowExternalContent, JSON.stringify(allowedProviders), body.maxDataClassification, dailyRequests, dailyChars, actor.user.id || null]);
          const policy = result.rows[0];
          if (identity && actor.user.id) {
            await identity.audit(
              { siteId, actorId: actor.user.id, action: 'ai.policy_updated', targetType: 'ai-policy', requestId, details: { enabled: body.enabled, allowedProviders, maxDataClassification: body.maxDataClassification } },
              { queryable: client },
            );
          }
          return policy;
        });
        return sendJson(res, 200, { policy: updated, requestId });
      }

      if (req.method === 'POST' && url.pathname === '/api/v1/ai/page-draft') {
        const body = await readJson(req, maxBody);
        const siteId = await ensureSiteCapabilityForAI(actor, url, body, 'ai:use', req);
        const context = await prepareAIPageDraftContext({ actor, siteId, body });
        const { result, taskId } = await runGovernedAIForRequest({
          req, res, actor, siteId, body: context.body, action: 'page_draft',
          inputChars: context.inputChars, requestId,
          run: (signal, onUsage) => ai.generatePageDraft({
            prompt: body.prompt,
            siteContext: context.siteContext,
            actor: actor.user.id || 'local-development-token',
            signal,
            onUsage
          })
        });
        return sendJson(res, 200, { ...result, requestId, taskId, humanReviewRequired: true });
      }
      if (req.method === 'POST' && url.pathname === '/api/v1/ai/content-assist/stream') {
        if (!aiStreamingEnabled) {
          return sendJson(res, 503, {
            error: 'Consumer-facing AI streaming is disabled by deployment policy.',
            code: 'ERR_VIRGOSCORPIO_HUB_AI_STREAMING_DISABLED',
            requestId
          });
        }
        if (!/^application\/json(?:\s*;|$)/i.test(String(req.headers['content-type'] || ''))) {
          throw fail(415, 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_CONTENT_TYPE', 'AI streaming requests require application/json.');
        }
        const body = await readJson(req, aiStreamMaxRequestBytes);
        if (!body || typeof body !== 'object' || Array.isArray(body) ||
            Object.keys(body).some(key => !['siteId', 'dataClassification', 'text', 'operation', 'tone'].includes(key))) {
          throw fail(400, 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_REQUEST_INVALID', 'The AI streaming request contains unsupported fields.');
        }
        if (typeof body.text !== 'string' || body.text.length < 1 || body.text.length > 12_000) {
          throw fail(400, 'ERR_VIRGOSCORPIO_HUB_AI_INPUT_LIMIT', 'text must be a non-empty string up to 12000 characters.');
        }
        const operation = body.operation === undefined ? 'make-clearer' : body.operation;
        const tone = body.tone === undefined ? 'clear and professional' : body.tone;
        if (!CONTENT_OPERATIONS.has(operation)) {
          throw fail(400, 'ERR_VIRGOSCORPIO_HUB_AI_OPERATION', 'Unsupported content operation.');
        }
        if (typeof tone !== 'string' || tone.length > 120) {
          throw fail(400, 'ERR_VIRGOSCORPIO_HUB_AI_INPUT_LIMIT', 'tone must be a string up to 120 characters.');
        }
        const siteId = await ensureSiteCapabilityForAI(actor, url, body, 'ai:use', req);
        const providerInfo = ai.providerInfo();
        if (typeof ai.assistContentStream !== 'function' || providerInfo?.capabilities?.streaming !== true) {
          throw fail(503, 'ERR_VIRGOSCORPIO_HUB_AI_STREAMING_UNAVAILABLE', 'The selected AI deployment does not support the validated content streaming contract.');
        }
        const principalId = actor.user?.id || (actor.isDeveloper ? 'local-developer' : null);
        if (!principalId) throw fail(401, 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_PRINCIPAL_REQUIRED', 'A persistent authenticated principal is required for AI streaming.');
        let streamRate;
        try {
          streamRate = await aiStreamRequestRateLimiter.consume({
            siteId: siteId || 'local',
            principalId
          });
        } catch (error) {
          if (error?.statusCode === 429) throw error;
          throw fail(503, 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_RATE_LIMIT_UNAVAILABLE', 'AI streaming request admission is unavailable.');
        }
        if (!streamRate || typeof streamRate.allowed !== 'boolean') {
          throw fail(503, 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_RATE_LIMIT_UNAVAILABLE', 'AI streaming request admission returned an invalid decision.');
        }
        if (!streamRate.allowed) {
          res.setHeader('retry-after', String(Math.max(1, Number(streamRate?.retryAfterSeconds) || 1)));
          return sendJson(res, 429, {
            error: 'The AI streaming request rate limit has been reached.',
            code: 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_RATE_LIMIT',
            requestId
          });
        }
        const quotaSiteId = siteId || '00000000-0000-4000-8000-000000000000';
        let lease;
        try {
          lease = await aiStreamLimiter.acquire({ siteId: quotaSiteId, principalId });
          if (!lease || typeof lease.renew !== 'function' || typeof lease.release !== 'function') {
            throw new Error('The AI stream quota adapter returned an invalid lease.');
          }
        } catch (error) {
          if (error?.statusCode === 429) throw error;
          throw fail(503, 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_QUOTA_UNAVAILABLE', 'AI streaming capacity is unavailable.');
        }

        let writer = null;
        let startedEventWritten = false;
        let parentSignal = null;
        let timedOut = false;
        try {
          const governed = await runGovernedAIForRequest({
            req, res, actor, siteId, body, action: 'content_assist',
            inputChars: body.text.length, requestId,
            run: async (signal, onUsage) => {
              parentSignal = signal;
              let renewed;
              try {
                renewed = await lease.renew();
              } catch {
                throw fail(503, 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_QUOTA_UNAVAILABLE', 'AI streaming capacity is unavailable.');
              }
              if (!renewed) throw fail(429, 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_QUOTA_EXPIRED', 'AI streaming capacity expired during preflight.');
              writer = createAIStreamWriter({
                response: res,
                requestId,
                maxEventBytes: aiStreamMaxEventBytes,
                maxTotalBytes: aiStreamMaxTotalBytes,
                maxDrainMs: aiStreamMaxDrainMs,
                signal
              });
              writer.begin();
              await writer.emit('stream.started', {
                taskType: 'content_assist',
                outputMode: 'validated-result'
              });
              startedEventWritten = true;

              const timeoutController = new AbortController();
              const timer = setTimeout(() => {
                timedOut = true;
                timeoutController.abort(new Error('The AI stream exceeded its configured duration.'));
              }, aiStreamMaxDurationMs);
              try {
                const serviceSignal = AbortSignal.any([signal, timeoutController.signal]);
                return await ai.assistContentStream({
                  text: body.text,
                  operation,
                  tone,
                  actor: actor.user.id || 'local-development-token',
                  signal: serviceSignal,
                  onUsage
                });
              } finally {
                clearTimeout(timer);
              }
            }
          });
          await writer.complete({
            result: { ...governed.result.result, humanReviewRequired: true },
            ...(governed.taskId ? { taskId: governed.taskId } : {}),
            validation: { valid: true },
            ...(governed.result.usage ? { usage: governed.result.usage } : {})
          });
          return;
        } catch (error) {
          if (writer?.started && !startedEventWritten && !res.destroyed && !res.writableEnded) {
            res.destroy();
            return;
          }
          if (writer?.started && !res.destroyed && !res.writableEnded) {
            if (writer.terminal || error?.code === 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_WRITE_TIMEOUT' ||
                error?.code === 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_WRITE_FAILED') {
              res.destroy();
              return;
            }
            try {
              if (timedOut) {
                await writer.cancel({ reason: 'timeout', providerOutcome: 'unknown' });
              } else if (parentSignal?.aborted || error?.code === 'ERR_VIRGOSCORPIO_HUB_AI_CANCELLED') {
                await writer.cancel({ reason: 'client_disconnect', providerOutcome: 'unknown' });
              } else {
                const code = typeof error?.code === 'string' && /^ERR_VIRGOSCORPIO_HUB_[A-Z0-9_]{1,100}$/.test(error.code)
                  ? error.code
                  : 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_FAILED';
                const category = error?.statusCode === 403 || error?.statusCode === 429 ||
                  /PROVIDER_NOT_ALLOWED|EXTERNAL_CONTENT|AI_POLICY/.test(code)
                  ? 'policy'
                  : error?.statusCode === 400 || error?.statusCode === 422 ||
                    /AI_SCHEMA|INVALID_JSON|JSON_INVALID|AI_OUTPUT_LIMIT|AI_INPUT_LIMIT/.test(code)
                    ? 'validation'
                    : /TIMEOUT/.test(code)
                      ? 'timeout'
                      : /STREAM|TRANSPORT|INCOMPLETE/.test(code)
                        ? 'transport'
                        : 'provider';
                await writer.fail({
                  error: { code, category },
                  partialOutputDisposition: 'discard'
                });
              }
            } catch {
              if (!res.destroyed && !res.writableEnded) res.destroy();
            }
            return;
          }
          throw error;
        } finally {
          try {
            await lease?.release?.();
          } catch {
            structuredLogger.emit('error', 'virgoscorpio_hub.ai.stream_quota_release_failed', {
              component: 'ai',
              operation: 'stream_quota_release',
              code: 'ERR_VIRGOSCORPIO_HUB_AI_STREAM_QUOTA_RELEASE'
            });
          }
        }
      }

      if (req.method === 'POST' && url.pathname === '/api/v1/ai/content-assist') {
        const body = await readJson(req, maxBody); const siteId = await ensureSiteCapabilityForAI(actor, url, body, 'ai:use', req);
        const { result, taskId } = await runGovernedAIForRequest({ req, res, actor, siteId, body, action: 'content_assist', inputChars: String(body.text || '').length, requestId, run: (signal, onUsage) => ai.assistContent({ text: body.text, operation: body.operation || 'make-clearer', tone: body.tone || 'clear and professional', actor: actor.user.id || 'local-development-token', signal, onUsage }) });
        return sendJson(res, 200, { ...result, requestId, taskId, humanReviewRequired: true });
      }
      if (req.method === 'POST' && url.pathname === '/api/v1/ai/seo') {
        const body = await readJson(req, maxBody); const siteId = await ensureSiteCapabilityForAI(actor, url, body, 'ai:use', req);
        const { result, taskId } = await runGovernedAIForRequest({ req, res, actor, siteId, body, action: 'seo', inputChars: String(body.title || '').length + String(body.content || '').length, requestId, run: (signal, onUsage) => ai.generateSeo({ title: body.title, content: body.content, actor: actor.user.id || 'local-development-token', signal, onUsage }) });
        return sendJson(res, 200, { ...result, requestId, taskId, humanReviewRequired: true });
      }
      if (req.method === 'POST' && url.pathname === '/api/v1/ai/translate') {
        const body = await readJson(req, maxBody); const siteId = await ensureSiteCapabilityForAI(actor, url, body, 'ai:use', req);
        const { result, taskId } = await runGovernedAIForRequest({ req, res, actor, siteId, body, action: 'translate', inputChars: String(body.text || '').length, requestId, run: (signal, onUsage) => ai.translate({ text: body.text, targetLanguage: body.targetLanguage, actor: actor.user.id || 'local-development-token', signal, onUsage }) });
        return sendJson(res, 200, { ...result, requestId, taskId, humanReviewRequired: true });
      }

      if (req.method === 'POST' && url.pathname === '/api/v1/pages/validate') {
        const body = await readJson(req, maxBody); const validation = validatePageDocument(body.document);
        return sendJson(res, validation.valid ? 200 : 422, { ...validation, requestId });
      }
      if (req.method === 'POST' && url.pathname === '/api/v1/preview') {
        const body = await readJson(req, maxBody); const html = renderPageDocument(body.document);
        return sendHtml(res, 200, html, htmlCspPreview());
      }

      const contentTypeHandled = await contentTypeRouteHandler({
        req, res, url, actor, siteIdFor, requireCapability, readJson,
        sendJson, fail, requestId, localPool, store, maxBody,
        contentReadScope: getContentReadScope,
        contentReadScopeInTransaction: ({ queryable, actor: readActor, siteId: readSiteId }) =>
          getContentReadScopeInTransaction(
            queryable,
            { actor: readActor, fail },
            readSiteId,
            readActor.user.id,
          ),
        supportsTransactionQueryables: canUseTransactionalContentAccess(),
      });
      if (contentTypeHandled) return;

      // Asset uploads are image-only, MIME-sniffed, path-safe, and stored outside the web root.
      if (req.method === 'GET' && url.pathname === '/api/v1/media') {
        if (!mediaStore || !localPool) return sendJson(res, 503, { error: 'Media storage requires PostgreSQL.', code: 'ERR_VIRGOSCORPIO_HUB_DATABASE_DISABLED', requestId });
        const siteId = await siteIdFor({ req, url, actor });
        await requireCapability(actor, siteId, 'media:manage');
        const assets = await withTransaction(localPool, async queryable => {
          await assertSiteCapabilityInTransaction(queryable, transactionAuthorizationContext, siteId, actor.user.id, 'media:manage');
          return mediaStore.list({ siteId, limit: url.searchParams.get('limit') || 50, queryable });
        });
        return sendJson(res, 200, { assets, requestId });
      }
      if (req.method === 'POST' && url.pathname === '/api/v1/media/uploads') {
        if (!mediaStore) return sendJson(res, 503, { error: 'Media storage requires PostgreSQL.', code: 'ERR_VIRGOSCORPIO_HUB_DATABASE_DISABLED', requestId });
        const body = await readJson(req, maxMediaBody); const siteId = await siteIdFor({ req, url, body, actor }); await requireCapability(actor, siteId, 'media:manage');
        const authorizeUpload = identity && actor.user.id && !actor.isDeveloper
          ? async ({ queryable }) => assertSiteCapabilityInTransaction(
            queryable,
            transactionAuthorizationContext,
            siteId,
            actor.user.id,
            'media:manage',
          )
          : undefined;
        const onAssetUploaded = identity && actor.user.id
          ? async ({ queryable, result }) => identity.audit(
            { siteId, actorId: actor.user.id, action: 'media.uploaded', targetType: 'media', targetId: result.id, requestId, details: { mimeType: result.mime_type, byteSize: result.byte_size } },
            { queryable },
          )
          : undefined;
        const asset = await mediaStore.upload({
          siteId,
          actorId: actor.user.id,
          dataBase64: body.dataBase64,
          mimeType: body.mimeType,
          altText: body.altText || '',
          isPublic: body.public !== false,
          authorizeUpload,
          onAssetUploaded,
        });
        return sendJson(res, 201, { asset, url: mediaStore.publicUrl ? mediaStore.publicUrl(asset) : `/media/${asset.id}`, requestId });
      }

      // All data and workflow operations are scoped to an explicit site membership.
      if (req.method === 'GET' && url.pathname === '/api/v1/pages') {
        if (!store) return sendJson(res, 503, { error: 'PostgreSQL is not configured.', code: 'ERR_VIRGOSCORPIO_HUB_DATABASE_DISABLED', requestId });
        const siteId = await siteIdFor({ req, url, actor });
        const preflightScope = await getContentReadScope(actor, siteId);
        if (!preflightScope) throw fail(403, 'ERR_VIRGOSCORPIO_HUB_FORBIDDEN', 'Content read permission is required.');
        if (!canUseTransactionalContentAccess()) {
          // Preserve injected non-PostgreSQL store compatibility; the PostgreSQL-backed production path below
          // rechecks the effective scope and reads through the same transaction-bound queryable.
          return sendJson(res, 200, { items: await store.listContent({ siteId, status: url.searchParams.get('status'), contentType: 'page', limit: url.searchParams.get('limit') || 50, offset: url.searchParams.get('offset') || 0, actorId: preflightScope.ownOnly ? actor.user.id : null }), requestId });
        }
        const items = await withTransaction(localPool, async queryable => {
          const scope = await getContentReadScopeInTransaction(queryable, transactionAuthorizationContext, siteId, actor.user.id);
          return store.listContent({
            siteId,
            status: url.searchParams.get('status'),
            contentType: 'page',
            limit: url.searchParams.get('limit') || 50,
            offset: url.searchParams.get('offset') || 0,
            actorId: scope.ownOnly ? actor.user.id : null,
            queryable,
          });
        });
        return sendJson(res, 200, { items, requestId });
      }
      if (req.method === 'GET' && url.pathname === '/api/v1/pages/drafts') {
        if (!store) return sendJson(res, 503, { error: 'PostgreSQL is not configured.', code: 'ERR_VIRGOSCORPIO_HUB_DATABASE_DISABLED', requestId });
        const siteId = await siteIdFor({ req, url, actor });
        await requireCapability(actor, siteId, 'content:read');
        if (!canUseTransactionalContentAccess()) {
          // Non-PostgreSQL injected stores retain the pre-existing adapter contract.
          return sendJson(res, 200, { drafts: await store.listContent({ siteId, status: 'draft', contentType: 'page', limit: url.searchParams.get('limit') || 50 }), requestId });
        }
        const drafts = await withTransaction(localPool, async queryable => {
          await assertSiteCapabilityInTransaction(queryable, transactionAuthorizationContext, siteId, actor.user.id, 'content:read');
          return store.listContent({ siteId, status: 'draft', contentType: 'page', limit: url.searchParams.get('limit') || 50, queryable });
        });
        return sendJson(res, 200, { drafts, requestId });
      }
      if (req.method === 'POST' && url.pathname === '/api/v1/pages/drafts') {
        if (!store) return sendJson(res, 503, { error: 'PostgreSQL is not configured; draft persistence is disabled.', code: 'ERR_VIRGOSCORPIO_HUB_DATABASE_DISABLED', requestId });
        const body = await readJson(req, maxBody); const safe = validateSaveDraftBody(body); const siteId = await siteIdFor({ req, url, body: safe, actor });
        if (safe.id) {
          const current = await store.getById({ siteId, id: safe.id });
          await canEditContent(actor, siteId, current);
          assertPageContent(current);
        } else await requireCapability(actor, siteId, 'content:create');
        const onDraftSaved = identity && actor.user.id
          ? async ({ queryable, result }) => identity.audit(
            { siteId, actorId: actor.user.id, action: 'content.draft_saved', targetType: 'content', targetId: result.id, requestId, details: { version: result.version } },
            { queryable },
          )
          : undefined;
        const saved = await store.saveDraft({ siteId, id: safe.id, title: safe.document.title, slug: safe.slug, locale: safe.locale, contentType: 'page', document: safe.document, authorId: actor.user.id, expectedVersion: safe.expectedVersion, expectedContentType: 'page', note: safe.note, correlationId: requestId, onDraftSaved });
        return sendJson(res, 201, { status: 'draft', persisted: true, published: Boolean(saved.published_version), content: saved, requestId });
      }

      const collaborationMatch = url.pathname.match(/^\/api\/v1\/pages\/([0-9a-f-]{36})\/collaboration\/(operations|sync)$/i);
      if (collaborationMatch) {
        if (!store || typeof store.getCollaborationSync !== 'function' || typeof store.applyCollaborationOperation !== 'function') {
          return sendJson(res, 503, { error: 'Collaborative editing requires the PostgreSQL-backed content store.', code: 'ERR_VIRGOSCORPIO_HUB_COLLABORATION_DISABLED', requestId });
        }
        const contentId = collaborationMatch[1];
        const action = collaborationMatch[2];
        if ((action === 'operations' && req.method !== 'POST') || (action === 'sync' && req.method !== 'GET')) {
          throw fail(405, 'ERR_VIRGOSCORPIO_HUB_METHOD_NOT_ALLOWED', 'Use POST for operations and GET for collaboration sync.');
        }
        const siteId = await siteIdFor({ req, url, actor });
        if (!canUseTransactionalContentAccess() && env.NODE_ENV === 'production') {
          throw fail(503, 'ERR_VIRGOSCORPIO_HUB_COLLABORATION_UNAVAILABLE', 'Collaboration requires transaction-bound authorization and data access.');
        }
        const current = await store.getById({ siteId, id: contentId });
        if (!current || current.content_type !== 'page') {
          throw fail(404, 'ERR_VIRGOSCORPIO_HUB_CONTENT_NOT_FOUND', 'Page not found.');
        }
        await canEditContent(actor, siteId, current);
        if (current.status !== 'draft') {
          throw fail(409, 'ERR_VIRGOSCORPIO_HUB_COLLABORATION_NOT_DRAFT', 'Collaborative editing is available only while the page is a draft.');
        }

        if (action === 'operations') {
          const body = await readJson(req, Math.min(maxBody, 12 * 1024));
          if (!body || typeof body !== 'object' || Array.isArray(body) ||
              Object.keys(body).length !== 1 || !Object.hasOwn(body, 'operation')) {
            throw fail(400, 'ERR_VIRGOSCORPIO_HUB_COLLABORATION_BODY_INVALID', 'Only the operation field is accepted.');
          }
          const result = canUseTransactionalContentAccess()
            ? await withTransaction(localPool, async queryable => {
              const scope = await getContentEditScopeInTransaction(
                queryable, transactionAuthorizationContext, siteId, actor.user.id,
              );
              const transactionCurrent = await store.getById({
                siteId, id: contentId, queryable, forUpdate: true,
              });
              if (!transactionCurrent || transactionCurrent.content_type !== 'page') {
                throw fail(404, 'ERR_VIRGOSCORPIO_HUB_CONTENT_NOT_FOUND', 'Page not found.');
              }
              if (transactionCurrent.status !== 'draft') {
                throw fail(409, 'ERR_VIRGOSCORPIO_HUB_COLLABORATION_NOT_DRAFT', 'Collaborative editing is available only while the page is a draft.');
              }
              if (scope.ownOnly && transactionCurrent.created_by !== actor.user.id) {
                throw fail(403, 'ERR_VIRGOSCORPIO_HUB_FORBIDDEN', 'You cannot edit this content.');
              }
              return store.applyCollaborationOperation({
                siteId, contentId, actorId: actor.user.id || null,
                operation: body.operation, correlationId: requestId, queryable,
              });
            })
            : await store.applyCollaborationOperation({
              siteId, contentId, actorId: actor.user.id || null,
              operation: body.operation, correlationId: requestId,
            });
          if (result.reloadRequired) {
            return sendJson(res, 409, { ...result, code: 'ERR_VIRGOSCORPIO_HUB_COLLABORATION_RELOAD_REQUIRED', requestId });
          }
          let fanoutDegraded = false;
          if (!result.duplicate && documentPublisher) {
            try {
              const publication = await documentPublisher({
                siteId,
                contentId,
                sequence: result.sequence,
                originConnectionId: null,
                operation: result.operation
              });
              fanoutDegraded = publication?.degraded === true;
            } catch {
              fanoutDegraded = true;
            }
          }
          return sendJson(res, 200, { ...result, fanoutDegraded, requestId });
        }

        const cursorValues = url.searchParams.getAll('afterSequence');
        if (cursorValues.length !== 1 || !/^(0|[1-9]\\d*)$/.test(cursorValues[0])) {
          throw fail(400, 'ERR_VIRGOSCORPIO_HUB_INVALID_COLLABORATION_SEQUENCE', 'Provide one non-negative afterSequence query parameter.');
        }
        const afterSequence = Number(cursorValues[0]);
        if (!Number.isSafeInteger(afterSequence)) {
          throw fail(400, 'ERR_VIRGOSCORPIO_HUB_INVALID_COLLABORATION_SEQUENCE', 'afterSequence must be a safe integer.');
        }
        const sync = canUseTransactionalContentAccess()
          ? await withTransaction(localPool, async queryable => {
            const scope = await getContentEditScopeInTransaction(
              queryable, transactionAuthorizationContext, siteId, actor.user.id,
            );
            const transactionCurrent = await store.getById({ siteId, id: contentId, queryable });
            if (!transactionCurrent || transactionCurrent.content_type !== 'page') {
              throw fail(404, 'ERR_VIRGOSCORPIO_HUB_CONTENT_NOT_FOUND', 'Page not found.');
            }
            if (transactionCurrent.status !== 'draft') {
              throw fail(409, 'ERR_VIRGOSCORPIO_HUB_COLLABORATION_NOT_DRAFT', 'Collaborative sync is available only while the page is a draft.');
            }
            if (scope.ownOnly && transactionCurrent.created_by !== actor.user.id) {
              throw fail(403, 'ERR_VIRGOSCORPIO_HUB_FORBIDDEN', 'You cannot edit this content.');
            }
            return store.getCollaborationSync({ siteId, contentId, afterSequence, queryable });
          })
          : await store.getCollaborationSync({ siteId, contentId, afterSequence });
        return sendJson(res, 200, { ...sync, requestId });
      }

      const pageIdMatch = url.pathname.match(/^\/api\/v1\/pages\/([0-9a-f-]{36})$/i);
      if (req.method === 'GET' && pageIdMatch) {
        if (!store) return sendJson(res, 503, { error: 'PostgreSQL is not configured.', code: 'ERR_VIRGOSCORPIO_HUB_DATABASE_DISABLED', requestId });
        const siteId = await siteIdFor({ req, url, actor });
        const scope = await getContentReadScope(actor, siteId);
        if (!scope) throw fail(403, 'ERR_VIRGOSCORPIO_HUB_FORBIDDEN', 'Content read permission is required.');
        if (!canUseTransactionalContentAccess()) {
          const current = await store.getById({ siteId, id: pageIdMatch[1] });
          if (scope.ownOnly && (!current || current.created_by !== actor.user.id)) {
            throw fail(403, 'ERR_VIRGOSCORPIO_HUB_FORBIDDEN', 'Content read permission is required.');
          }
          const content = assertPageContent(current);
          return sendJson(res, 200, { content, requestId });
        }
        const content = await withTransaction(localPool, async queryable => {
          const transactionScope = await getContentReadScopeInTransaction(
            queryable, transactionAuthorizationContext, siteId, actor.user.id,
          );
          const current = await store.getById({ siteId, id: pageIdMatch[1], queryable });
          if (transactionScope.ownOnly && (!current || current.created_by !== actor.user.id)) {
            throw fail(403, 'ERR_VIRGOSCORPIO_HUB_FORBIDDEN', 'Content read permission is required.');
          }
          return assertPageContent(current);
        });
        return sendJson(res, 200, { content, requestId });
      }

      const revisionsMatch = url.pathname.match(/^\/api\/v1\/pages\/([0-9a-f-]{36})\/revisions$/i);
      if (req.method === 'GET' && revisionsMatch) {
        if (!store) return sendJson(res, 503, { error: 'PostgreSQL is not configured.', code: 'ERR_VIRGOSCORPIO_HUB_DATABASE_DISABLED', requestId });
        const siteId = await siteIdFor({ req, url, actor });
        const scope = await getContentReadScope(actor, siteId);
        if (!scope) throw fail(403, 'ERR_VIRGOSCORPIO_HUB_FORBIDDEN', 'Content read permission is required.');
        if (!canUseTransactionalContentAccess()) {
          const current = assertPageContent(await store.getById({ siteId, id: revisionsMatch[1] }));
          if (scope.ownOnly && current.created_by !== actor.user.id) {
            throw fail(403, 'ERR_VIRGOSCORPIO_HUB_FORBIDDEN', 'You cannot read revisions for this content.');
          }
          const revisions = await store.listRevisions({ siteId, contentId: revisionsMatch[1], contentType: 'page' });
          return sendJson(res, 200, { revisions, requestId });
        }
        const revisions = await withTransaction(localPool, async queryable => {
          const transactionScope = await getContentReadScopeInTransaction(
            queryable, transactionAuthorizationContext, siteId, actor.user.id,
          );
          const current = assertPageContent(await store.getById({ siteId, id: revisionsMatch[1], queryable }));
          if (transactionScope.ownOnly && current.created_by !== actor.user.id) {
            throw fail(403, 'ERR_VIRGOSCORPIO_HUB_FORBIDDEN', 'You cannot read revisions for this content.');
          }
          return store.listRevisions({
            siteId, contentId: revisionsMatch[1], contentType: 'page', queryable,
          });
        });
        return sendJson(res, 200, { revisions, requestId });
      }

      const restoreMatch = url.pathname.match(/^\/api\/v1\/pages\/([0-9a-f-]{36})\/restore\/(\d+)$/i);
      if (req.method === 'POST' && restoreMatch) {
        const body = await readJson(req, maxBody); const siteId = await siteIdFor({ req, url, body, actor });
        const current = await store.getById({ siteId, id: restoreMatch[1] });
        await canEditContent(actor, siteId, current);
        assertPageContent(current);
        const revision = await store.getRevision({ siteId, contentId: restoreMatch[1], version: Number(restoreMatch[2]), contentType: 'page' });
        if (!revision) return sendJson(res, 404, { error: 'Revision not found.', code: 'ERR_VIRGOSCORPIO_HUB_REVISION_NOT_FOUND', requestId });
        const snap = revision.snapshot;
        const onDraftSaved = identity && actor.user.id
          ? async ({ queryable, result }) => identity.audit(
            { siteId, actorId: actor.user.id, action: 'content.draft_saved', targetType: 'content', targetId: result.id, requestId, details: { version: result.version } },
            { queryable },
          )
          : undefined;
        const saved = await store.saveDraft({ siteId, id: restoreMatch[1], title: snap.title, slug: snap.slug, locale: snap.locale, contentType: 'page', document: snap.document, authorId: actor.user.id, expectedVersion: body.expectedVersion, expectedContentType: 'page', note: `Restored revision ${revision.version}`, correlationId: requestId, onDraftSaved });
        return sendJson(res, 200, { status: 'draft', restoredFromVersion: revision.version, content: saved, requestId });
      }

      const workflowMatch = url.pathname.match(/^\/api\/v1\/(?:pages|content)\/([0-9a-f-]{36})\/(submit-review|approve|reject|publish|schedule|archive|unpublish)$/i);
      if (req.method === 'POST' && workflowMatch) {
        if (!store) return sendJson(res, 503, { error: 'PostgreSQL is not configured.', code: 'ERR_VIRGOSCORPIO_HUB_DATABASE_DISABLED', requestId });
        const body = await readJson(req, Math.min(maxBody, 64_000)); const siteId = await siteIdFor({ req, url, body, actor });
        const [, id, action] = workflowMatch; const expectedVersion = body.expectedVersion === undefined ? undefined : Number(body.expectedVersion); const note = body.note;
        const caps = { 'submit-review': 'content:submit-review', approve: 'content:approve', reject: 'content:approve', publish: 'content:publish', schedule: 'content:publish', archive: 'content:archive', unpublish: 'content:publish' };
        await requireCapability(actor, siteId, caps[action]);
        const pageScopedWorkflow = /^\/api\/v1\/pages\//i.test(url.pathname);
        // Load the site-scoped record before evaluating its type policy. Reuse
        // this exact row for the author check and constrain the later locked
        // transition to its content_type to prevent a type-change TOCTOU bypass.
        const current = await store.getById({ siteId, id });
        if (pageScopedWorkflow) assertPageContent(current);
        await contentTypeRouteHandler.authorizeWorkflowAction({
          actor, siteId, action, record: current, localPool, fail,
          hasSiteCapability: async capability => Boolean(await identity?.authorizeSite(actor.user.id, siteId, capability)),
        });
        if (action === 'submit-review') await canEditContent(actor, siteId, current);
        const onTransition = identity && actor.user.id
          ? async ({ queryable, result }) => identity.audit(
            { siteId, actorId: actor.user.id, action: `content.${action}`, targetType: 'content', targetId: id, requestId, details: { version: result.version, status: result.status } },
            { queryable },
          )
          : undefined;
        const transitionInput = {
          siteId,
          id,
          actorId: actor.user.id,
          correlationId: requestId,
          expectedVersion,
          expectedContentType: current?.content_type || (pageScopedWorkflow ? 'page' : null),
          note,
          onTransition,
        };
        const operations = {
          'submit-review': () => store.submitForReview(transitionInput),
          approve: () => store.approve(transitionInput),
          reject: () => store.rejectReview(transitionInput),
          publish: () => store.publishContent(transitionInput),
          schedule: () => store.scheduleContent({ ...transitionInput, scheduledAt: body.scheduledAt }),
          archive: () => store.archiveContent(transitionInput),
          unpublish: () => store.unpublishContent(transitionInput)
        };
        const result = await operations[action]();
        return sendJson(res, 200, { status: result.status, content: result, requestId });
      }

      const siteMembershipHandled = await handleSiteMembershipRoute({
        req,
        res,
        url,
        actor,
        siteIdFor,
        requireCapability,
        readJson,
        sendJson,
        fail,
        requestId,
        identity,
        maxBody,
      });
      if (siteMembershipHandled) return;

      // Plugin registry. Activation requires admin approval plus an immutable OCI image digest.
      if (req.method === 'GET' && url.pathname === '/api/v1/plugins') {
        if (!localPool) return sendJson(res, 503, { error: 'Plugin registry requires PostgreSQL.', code: 'ERR_VIRGOSCORPIO_HUB_DATABASE_DISABLED', requestId });
        const siteId = await siteIdFor({ req, url, actor }); await requireCapability(actor, siteId, 'plugins:read');
        const parseListParam = (name, fallback, min, max) => {
          const raw = url.searchParams.get(name);
          if (raw === null || raw === '') return fallback;
          if (!/^\d{1,9}$/.test(raw)) throw fail(400, 'ERR_VIRGOSCORPIO_HUB_PLUGIN_PAGINATION_INVALID', `${name} must be an integer between ${min} and ${max}.`);
          const value = Number(raw);
          if (value < min || value > max) throw fail(400, 'ERR_VIRGOSCORPIO_HUB_PLUGIN_PAGINATION_INVALID', `${name} must be an integer between ${min} and ${max}.`);
          return value;
        };
        const listLimit = parseListParam('limit', 100, 1, 100);
        const listOffset = parseListParam('offset', 0, 0, 1_000_000);
        const result = await withTransaction(localPool, async client => {
          await assertSiteCapabilityInTransaction(
            client,
            transactionAuthorizationContext,
            siteId,
            actor.user.id,
            'plugins:read',
          );
          return client.query(
            'SELECT id,name,version,api_version,status,source_type,package_sha256,image_digest,artifact_digest,sbom_reference,provenance,signature_verified,security_reviewed_at,security_reviewed_by,manifest,requested_capabilities,approved_capabilities,created_at,updated_at FROM plugin_installs WHERE site_id=$1 ORDER BY name,id LIMIT $2 OFFSET $3',
            [siteId, listLimit + 1, listOffset],
          );
        });
        const hasMore = result.rows.length > listLimit;
        return sendJson(res, 200, { plugins: hasMore ? result.rows.slice(0, listLimit) : result.rows, limit: listLimit, offset: listOffset, hasMore, requestId });
      }
      if (req.method === 'POST' && url.pathname === '/api/v1/plugins/register') {
        const body = await readJson(req, Math.min(maxBody, 256_000)); const siteId = await siteIdFor({ req, url, body, actor }); await requireCapability(actor, siteId, 'plugins:manage');
        const validation = validatePluginManifest(body.manifest);
        if (!validation.valid) throw fail(422, 'ERR_VIRGOSCORPIO_HUB_PLUGIN_MANIFEST_INVALID', 'Plugin manifest failed validation.', validation.errors);
        if (!['npm-archive','oci-image'].includes(body.sourceType)) throw fail(400, 'ERR_VIRGOSCORPIO_HUB_PLUGIN_SOURCE_INVALID', 'sourceType must be npm-archive or oci-image.');
        if (body.sourceType === 'oci-image' && !validatePinnedImageDigest(body.imageDigest)) throw fail(400, 'ERR_VIRGOSCORPIO_HUB_PLUGIN_IMAGE_NOT_PINNED', 'OCI image must be pinned by SHA-256 digest.');
        if (body.sourceType === 'npm-archive' && !/^[a-f0-9]{64}$/i.test(body.packageSha256 || '')) throw fail(400, 'ERR_VIRGOSCORPIO_HUB_PLUGIN_HASH_REQUIRED', 'npm-archive registration requires a SHA-256 package hash.');
        const artifactDigest = body.sourceType === 'npm-archive' ? String(body.packageSha256).toLowerCase() : digestForArtifact(body.imageDigest);
        const trustedKeys = trustedKeysFromEnv(env.VIRGOSCORPIO_HUB_PLUGIN_TRUSTED_PUBLIC_KEYS);
        let signatureResult = { valid: false, reason: 'ERR_VIRGOSCORPIO_HUB_PLUGIN_SIGNATURE_MISSING_OR_INVALID' };
        if (body.signature !== undefined || body.keyId !== undefined) {
          signatureResult = verifyPluginArtifactSignature({ manifest: body.manifest, artifactDigest, sbomDigest: body.sbomDigest, sourceType: body.sourceType, keyId: body.keyId, signature: body.signature, trustedKeys });
          if (!signatureResult.valid) throw fail(422, signatureResult.reason || 'ERR_VIRGOSCORPIO_HUB_PLUGIN_SIGNATURE_INVALID', 'Plugin artifact signature is invalid or its signing key is not trusted.');
        }
        if (body.provenance !== undefined && (!body.provenance || typeof body.provenance !== 'object' || Array.isArray(body.provenance) || JSON.stringify(body.provenance).length > 32_000)) throw fail(400, 'ERR_VIRGOSCORPIO_HUB_PLUGIN_PROVENANCE_INVALID', 'provenance must be a JSON object up to 32 KB.');
        if (body.sbomReference !== undefined && (typeof body.sbomReference !== 'string' || body.sbomReference.length > 2048 || /[\r\n]/.test(body.sbomReference))) throw fail(400, 'ERR_VIRGOSCORPIO_HUB_PLUGIN_SBOM_INVALID', 'sbomReference must be a safe artifact reference.');
        if (body.sbomDigest !== undefined && !/^[a-f0-9]{64}$/i.test(body.sbomDigest)) throw fail(400, 'ERR_VIRGOSCORPIO_HUB_PLUGIN_SBOM_INVALID', 'sbomDigest must be a SHA-256 digest.');
        if (signatureResult.valid && (!body.sbomReference || !body.sbomDigest)) throw fail(400, 'ERR_VIRGOSCORPIO_HUB_PLUGIN_SBOM_REQUIRED', 'Signed plugin registration must include a verifiable SBOM reference and SHA-256 digest.');
        const provenance = { ...(body.provenance || {}), signingKeyId: signatureResult.valid ? body.keyId : null, signatureVerification: signatureResult.valid ? 'verified' : 'not-verified', signatureReason: signatureResult.valid ? null : signatureResult.reason };
        const plugin = await withTransaction(localPool, async client => {
          // Revalidate before acquiring the plugin quota lock or changing registry state.
          await assertSiteCapabilityInTransaction(
            client,
            transactionAuthorizationContext,
            siteId,
            actor.user.id,
            'plugins:manage',
          );
          // Cumulative per-site quota: serialize concurrent registrations for the site, then
          // refuse new plugin names once the quota is reached. Re-registration of an existing name is unaffected.
          await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`plugin_installs:${siteId}`]);
          const quota = await client.query('SELECT count(*)::int AS total, COALESCE(bool_or(name=$2), false) AS present FROM plugin_installs WHERE site_id=$1', [siteId, body.manifest.name]);
          if (!quota.rows[0].present && quota.rows[0].total >= 100) throw fail(409, 'ERR_VIRGOSCORPIO_HUB_PLUGIN_QUOTA_EXCEEDED', 'This site has reached the maximum of 100 registered plugins.');
          const result = await client.query(
            `INSERT INTO plugin_installs(site_id,name,version,api_version,status,source_type,package_sha256,image_digest,artifact_digest,sbom_reference,sbom_digest,provenance,signature_verified,security_reviewed_at,security_reviewed_by,manifest,requested_capabilities,installed_by)
             VALUES($1,$2,$3,$4,'pending',$5,$6,$7,$8,$9,$10,$11::jsonb,$12,NULL,NULL,$13::jsonb,$14::jsonb,$15)
             ON CONFLICT(site_id,name) DO UPDATE SET version=EXCLUDED.version,api_version=EXCLUDED.api_version,status='pending',source_type=EXCLUDED.source_type,package_sha256=EXCLUDED.package_sha256,image_digest=EXCLUDED.image_digest,artifact_digest=EXCLUDED.artifact_digest,sbom_reference=EXCLUDED.sbom_reference,sbom_digest=EXCLUDED.sbom_digest,provenance=EXCLUDED.provenance,signature_verified=EXCLUDED.signature_verified,security_reviewed_at=NULL,security_reviewed_by=NULL,manifest=EXCLUDED.manifest,requested_capabilities=EXCLUDED.requested_capabilities,approved_capabilities='[]'::jsonb,approved_by=NULL,updated_at=now()
             RETURNING id,name,version,status,source_type,image_digest,artifact_digest,sbom_reference,sbom_digest,signature_verified,security_reviewed_at,requested_capabilities`,
            [siteId, body.manifest.name, body.manifest.version, body.manifest.apiVersion, body.sourceType, body.packageSha256 || null, body.imageDigest || null, artifactDigest, body.sbomReference || null, body.sbomDigest ? String(body.sbomDigest).toLowerCase() : null, JSON.stringify(provenance), signatureResult.valid, JSON.stringify(body.manifest), JSON.stringify(body.manifest.capabilities), actor.user.id]
          );
          const registered = result.rows[0];
          await identity?.audit(
            { siteId, actorId: actor.user.id, action: 'plugin.registered', targetType: 'plugin', targetId: registered.id, requestId, details: { name: registered.name, signatureVerified: signatureResult.valid } },
            { queryable: client },
          );
          return registered;
        });
        return sendJson(res, 201, { plugin, requestId });

      }
      const pluginActionMatch = url.pathname.match(/^\/api\/v1\/plugins\/([0-9a-f-]{36})\/(approve|security-review|activate|disable|invoke)$/i);
      if (req.method === 'POST' && pluginActionMatch) {
        const body = await readJson(req, Math.min(maxBody, 256_000)); const siteId = await siteIdFor({ req, url, body, actor }); await requireCapability(actor, siteId, 'plugins:manage');
        const [, pluginId, action] = pluginActionMatch;
        if (action === 'invoke') {
          // Admission is serialized with role revocation and plugin lifecycle changes.
          // Commit this short transaction before any external runner I/O.
          const plugin = await withTransaction(localPool, async client => {
            await assertSiteCapabilityInTransaction(
              client,
              transactionAuthorizationContext,
              siteId,
              actor.user.id,
              'plugins:manage',
            );
            return getPlugin(siteId, pluginId, { queryable: client, forUpdate: true });
          });
          if (!plugin) return sendJson(res, 404, { error: 'Plugin not found.', code: 'ERR_VIRGOSCORPIO_HUB_PLUGIN_NOT_FOUND', requestId });
          if (env.VIRGOSCORPIO_HUB_PLUGIN_EXECUTION_ENABLED !== 'true') throw fail(503, 'ERR_VIRGOSCORPIO_HUB_PLUGIN_EXECUTION_DISABLED', 'Plugin execution is disabled by policy.');
          if (plugin.status !== 'active' || !validatePinnedImageDigest(plugin.image_digest) || plugin.signature_verified !== true || !plugin.security_reviewed_at) throw fail(409, 'ERR_VIRGOSCORPIO_HUB_PLUGIN_INACTIVE', 'Only reviewed, signed, active plugins with pinned images may execute.');
          const started = Date.now();
          try {
            const output = await sandboxRunner.invoke({ imageDigest: plugin.image_digest, action: body.action, input: body.input, requestId });
            await localPool.query("INSERT INTO plugin_invocations(site_id,plugin_id,action,result,elapsed_ms,request_id) VALUES($1,$2,$3,'success',$4,$5)", [siteId, pluginId, body.action, Date.now() - started, requestId]);
            return sendJson(res, 200, { result: output, requestId });
          } catch (error) {
            await localPool.query("INSERT INTO plugin_invocations(site_id,plugin_id,action,result,elapsed_ms,request_id,error_code) VALUES($1,$2,$3,$4,$5,$6,$7)", [siteId, pluginId, body.action || 'unknown', error.code === 'ERR_VIRGOSCORPIO_HUB_PLUGIN_TIMEOUT' ? 'timeout' : 'failure', Date.now() - started, requestId, error.code || 'ERR_VIRGOSCORPIO_HUB_PLUGIN_FAILED']);
            throw error;
          }
        }

        const plugin = await withTransaction(localPool, async client => {
          // Revalidate authorization before acquiring the plugin row lock. This preserves
          // site-first lock ordering and prevents a stale request-time grant from authorizing mutation.
          await assertSiteCapabilityInTransaction(
            client,
            transactionAuthorizationContext,
            siteId,
            actor.user.id,
            'plugins:manage',
          );
          // Validate current state only after locking the site-scoped row.
          // Re-registration and lifecycle actions therefore cannot race stale validation.
          const current = await getPlugin(siteId, pluginId, { queryable: client, forUpdate: true });
          if (!current) return null;

          let result;
          if (action === 'approve') {
            const requested = Array.isArray(current.requested_capabilities) ? current.requested_capabilities : [];
            const approved = body.approvedCapabilities === undefined ? requested : body.approvedCapabilities;
            if (!Array.isArray(approved) || approved.some(cap => !requested.includes(cap))) throw fail(400, 'ERR_VIRGOSCORPIO_HUB_PLUGIN_CAPABILITY_INVALID', 'Approved capabilities must be a subset of requested capabilities.');
            result = await client.query("UPDATE plugin_installs SET status='approved',approved_capabilities=$3::jsonb,approved_by=$4,updated_at=now() WHERE site_id=$1 AND id=$2 RETURNING id,name,status,approved_capabilities,image_digest,signature_verified", [siteId, pluginId, JSON.stringify(approved), actor.user.id]);
          } else if (action === 'security-review') {
            if (current.status !== 'approved') throw fail(409, 'ERR_VIRGOSCORPIO_HUB_PLUGIN_NOT_APPROVED', 'Plugin must be approved before security review.');
            if (current.approved_by && current.approved_by === actor.user.id) throw fail(403, 'ERR_VIRGOSCORPIO_HUB_PLUGIN_REVIEW_INDEPENDENCE', 'A different administrator must perform the security review.');
            if (current.signature_verified !== true || !current.artifact_digest) throw fail(409, 'ERR_VIRGOSCORPIO_HUB_PLUGIN_SIGNATURE_REQUIRED', 'A verified signature and immutable artifact digest are required before security review.');
            if (!current.sbom_reference || !current.sbom_digest || !/^[a-f0-9]{64}$/i.test(String(current.sbom_digest))) throw fail(409, 'ERR_VIRGOSCORPIO_HUB_PLUGIN_SBOM_REQUIRED', 'A signed software bill of materials reference and SHA-256 digest are required before activation.');
            if (current.source_type !== 'oci-image' || !validatePinnedImageDigest(current.image_digest)) throw fail(409, 'ERR_VIRGOSCORPIO_HUB_PLUGIN_IMAGE_REQUIRED', 'Only a pinned OCI image can pass the execution security review.');
            result = await client.query('UPDATE plugin_installs SET security_reviewed_at=now(),security_reviewed_by=$3,updated_at=now() WHERE site_id=$1 AND id=$2 RETURNING id,name,status,signature_verified,security_reviewed_at,security_reviewed_by,image_digest', [siteId, pluginId, actor.user.id]);
          } else if (action === 'activate') {
            if (env.VIRGOSCORPIO_HUB_PLUGIN_EXECUTION_ENABLED !== 'true') throw fail(503, 'ERR_VIRGOSCORPIO_HUB_PLUGIN_EXECUTION_DISABLED', 'Plugin execution is disabled until an isolated runner, trusted signing keys, and security policies are configured.');
            if (current.status !== 'approved') throw fail(409, 'ERR_VIRGOSCORPIO_HUB_PLUGIN_NOT_APPROVED', 'Plugin must be approved before activation.');
            if (current.signature_verified !== true || !current.artifact_digest) throw fail(409, 'ERR_VIRGOSCORPIO_HUB_PLUGIN_SIGNATURE_REQUIRED', 'The exact plugin artifact must have a verified trusted signature.');
            if (!current.sbom_reference) throw fail(409, 'ERR_VIRGOSCORPIO_HUB_PLUGIN_SBOM_REQUIRED', 'An SBOM artifact reference is required before activation.');
            if (!current.security_reviewed_at || !current.security_reviewed_by || (current.approved_by && current.security_reviewed_by === current.approved_by)) throw fail(409, 'ERR_VIRGOSCORPIO_HUB_PLUGIN_SECURITY_REVIEW_REQUIRED', 'A second administrator must review the exact artifact before activation.');
            if (!validatePinnedImageDigest(current.image_digest) || digestForArtifact(current.image_digest) !== String(current.artifact_digest).toLowerCase()) throw fail(409, 'ERR_VIRGOSCORPIO_HUB_PLUGIN_IMAGE_DIGEST_MISMATCH', 'The reviewed OCI image digest must match the signed artifact digest.');
            result = await client.query("UPDATE plugin_installs SET status='active',updated_at=now() WHERE site_id=$1 AND id=$2 AND signature_verified=true AND security_reviewed_at IS NOT NULL RETURNING id,name,status,image_digest,approved_capabilities,signature_verified,security_reviewed_at", [siteId, pluginId]);
          } else if (action === 'disable') {
            result = await client.query("UPDATE plugin_installs SET status='disabled',updated_at=now() WHERE site_id=$1 AND id=$2 RETURNING id,name,status", [siteId, pluginId]);
          }

          const updated = result?.rows[0];
          if (!updated) return null;
          await identity?.audit(
            { siteId, actorId: actor.user.id, action: `plugin.${action}`, targetType: 'plugin', targetId: pluginId, requestId, details: { status: updated.status, signatureVerified: Boolean(updated.signature_verified) } },
            { queryable: client },
          );
          return updated;
        });
        if (!plugin) return sendJson(res, 404, { error: 'Plugin not found.', code: 'ERR_VIRGOSCORPIO_HUB_PLUGIN_NOT_FOUND', requestId });
        return sendJson(res, 200, { plugin, requestId });

      }

      return sendJson(res, 404, { error: 'Route not found.', code: 'ERR_VIRGOSCORPIO_HUB_NOT_FOUND', requestId });
    } catch (error) {
      if (req.aborted || res.destroyed || res.writableEnded) {
        if (error.code === 'ERR_VIRGOSCORPIO_HUB_AI_CANCELLED') {
          structuredLogger.emit('info', 'virgoscorpio_hub.ai.request_cancelled', {
            component: 'ai',
            operation: 'request',
            code: error.code
          });
        }
        return;
      }
      const status = Number.isInteger(error.statusCode) ? error.statusCode : error.code === 'ERR_VIRGOSCORPIO_HUB_INVALID_DOCUMENT' ? 422 : 500;
      const errorPath = (() => { try { return new URL(req.url, 'http://localhost').pathname; } catch { return '/other'; } })();
      setHttpStatus(requestSpan, status);
      if (error.closeConnection) { res.shouldKeepAlive = false; res.setHeader('connection', 'close'); }
      structuredLogger.emit('error', 'virgoscorpio_hub.http.error', {
        requestId,
        method: req.method,
        route: requestMetrics.normalizeRoute(errorPath),
        code: error.code || 'ERR_VIRGOSCORPIO_HUB_INTERNAL',
        statusCode: status,
        elapsedMs: Date.now() - started,
        errorType: error.name || 'Error'
      });
      if (status >= 500 && !error.statusCode && onTestInternalError) {
        const stackFrames = typeof error?.stack === 'string'
          ? error.stack.split('\n').slice(1, 7).map(frame => frame.trim())
          : [];
        // Preserve only the shape of a standard Node argument-type failure; never
        // emit the received value, SQL, parameters, request data, or raw message.
        const errorMessage = String(error?.message || '');
        const errorContract = error instanceof TypeError
          ? Object.freeze({
            code: typeof error.code === 'string' && error.code.startsWith('ERR_') && error.code.length <= 80 ? error.code : null,
            messageClass: errorMessage.includes('function () { [native code] }') ? 'native-function-received' : 'unclassified-type-error'
          })
          : null;
        const storeContext = error?.libraryStoreContext;
        const libraryStoreContext = storeContext && typeof storeContext === 'object'
          ? Object.freeze({
            method: typeof storeContext.method === 'string' ? storeContext.method.slice(0, 60) : null,
            poolType: typeof storeContext.poolType === 'string' ? storeContext.poolType : null,
            poolConstructor: typeof storeContext.poolConstructor === 'string' ? storeContext.poolConstructor.slice(0, 60) : null,
            poolQueryType: typeof storeContext.poolQueryType === 'string' ? storeContext.poolQueryType : null,
            poolConnectType: typeof storeContext.poolConnectType === 'string' ? storeContext.poolConnectType : null,
            queryableType: typeof storeContext.queryableType === 'string' ? storeContext.queryableType : null,
            queryableConstructor: typeof storeContext.queryableConstructor === 'string' ? storeContext.queryableConstructor.slice(0, 60) : null,
            queryMethodType: typeof storeContext.queryMethodType === 'string' ? storeContext.queryMethodType : null,
            optionTypes: storeContext.optionTypes && typeof storeContext.optionTypes === 'object'
              ? Object.freeze(Object.fromEntries(
                ['siteId', 'id', 'assetId', 'variantKey', 'category', 'query', 'limit', 'offset', 'mimeType', 'fileName', 'storageKey']
                  .map(key => [key, typeof storeContext.optionTypes[key] === 'string' ? storeContext.optionTypes[key] : null])
              ))
              : null,
          })
          : null;
        try {
          onTestInternalError(Object.freeze({
            requestId, method: req.method, route: requestMetrics.normalizeRoute(errorPath),
            errorType: error.name || 'Error', errorContract, libraryStoreContext, stackFrames: Object.freeze(stackFrames)
          }));
        } catch { /* Test diagnostics must never change request behavior. */ }
      }
      if (status >= 500 && !error.statusCode) return sendJson(res, status, { error: 'An internal error occurred.', code: error.code || 'ERR_VIRGOSCORPIO_HUB_INTERNAL', requestId });
      if (status === 429 && error.retryAfterSeconds) res.setHeader('retry-after', String(error.retryAfterSeconds));
      return sendJson(res, status, { error: error.message, code: error.code || 'ERR_VIRGOSCORPIO_HUB_REQUEST', details: error.details, requestId });
      }
    }, {
      'virgoscorpio_hub.component': 'api',
      'virgoscorpio_hub.operation': 'http_request',
      'http.request.method': req.method
    });
  }

  const server = http.createServer((req, res) => { void handler(req, res); });

  function rejectWebSocketUpgrade(socket, error) {
    if (!socket || socket.destroyed) return;
    const status = Number.isInteger(error?.statusCode) && error.statusCode >= 400 && error.statusCode <= 599 ? error.statusCode : 500;
    const statusText = ({ 400: 'Bad Request', 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found', 405: 'Method Not Allowed', 429: 'Too Many Requests', 503: 'Service Unavailable' })[status] || 'Internal Server Error';
    const payload = Buffer.from(JSON.stringify({
      error: status >= 500 ? 'Real-time connection is unavailable.' : String(error?.message || 'WebSocket upgrade rejected.'),
      code: String(error?.code || 'ERR_VIRGOSCORPIO_HUB_REALTIME_UPGRADE').slice(0, 100)
    }));
    try {
      socket.end('HTTP/1.1 ' + status + ' ' + statusText + '\r\n' +
        'Connection: close\r\n' +
        'Content-Type: application/json; charset=utf-8\r\n' +
        'Content-Length: ' + payload.length + '\r\n' +
        (error?.retryAfterSeconds ? 'Retry-After: ' + error.retryAfterSeconds + '\r\n' : '') +
        'Cache-Control: no-store\r\n\r\n' + payload);
    } catch { socket.destroy(); }
  }

  server.on('upgrade', (req, socket, head) => {
    const requestId = typeof req.headers['x-request-id'] === 'string' && /^[A-Za-z0-9_-]{8,80}$/.test(req.headers['x-request-id']) ? req.headers['x-request-id'] : randomUUID();
    const traceContext = createTraceContext({
      requestId,
      incomingTraceparent: req.headers.traceparent,
      trustRemote: env.VIRGOSCORPIO_HUB_TRACE_CONTEXT_TRUST_REMOTE === 'true'
    });
    void runWithServerSpan(traceContext, async upgradeSpan => {
      const started = Date.now();
      let upgradePath = '/other';
      try {
      const url = new URL(req.url || '/', 'http://localhost');
      upgradePath = url.pathname;
      const match = url.pathname.match(/^\/api\/v1\/sites\/([0-9a-f-]{36})\/realtime\/ws$/i);
      if (!match) throw fail(404, 'ERR_VIRGOSCORPIO_HUB_NOT_FOUND', 'The WebSocket route was not found.');
      if (req.method !== 'GET') throw fail(405, 'ERR_VIRGOSCORPIO_HUB_METHOD_NOT_ALLOWED', 'WebSocket upgrades require GET.');
      if (!realtimeWebSocketGateway) throw fail(503, 'ERR_VIRGOSCORPIO_HUB_REALTIME_DISABLED', 'The real-time WebSocket gateway is not configured.');
      const siteId = match[1];
      if (!ID_RE.test(siteId)) throw fail(400, 'ERR_VIRGOSCORPIO_HUB_INVALID_SITE_ID', 'siteId must be a valid UUID.');

      const origin = req.headers.origin;
      const expectedOrigin = `${secureCookies ? 'https' : (req.socket.encrypted ? 'https' : 'http')}://${req.headers.host}`;
      if (typeof origin !== 'string' || origin !== expectedOrigin) {
        throw fail(403, 'ERR_VIRGOSCORPIO_HUB_REALTIME_ORIGIN_FORBIDDEN', 'A same-origin WebSocket request is required.');
      }

      const firewallResult = await firewall.evaluate({
        ip: req?.socket?.remoteAddress || 'unknown',
        path: url.pathname,
        userAgent: String(req?.headers?.['user-agent'] || '').slice(0, 500),
        siteId
      });
      if (firewallResult.action === 'deny' || firewallResult.action === 'challenge') {
        throw fail(403, 'ERR_VIRGOSCORPIO_HUB_FIREWALL_DENY', 'The WebSocket request is blocked by site security policy.');
      }
      if (firewallResult.action === 'rate_limit') {
        throw fail(429, 'ERR_VIRGOSCORPIO_HUB_FIREWALL_RATE_LIMIT', 'The WebSocket request exceeded the firewall rate limit.');
      }

      const auth = await authenticate(req);
      if (!auth) throw fail(401, 'ERR_VIRGOSCORPIO_HUB_UNAUTHORIZED', 'Authentication is required for WebSocket connections.');
      const actor = { ...auth, isDeveloper: auth.mode === 'development-token' };
      await siteIdFor({ req, url, actor, routeSiteId: siteId, requireMembership: false });
      await requireRealtimeCapability(actor, siteId);
      const principalId = actor.user.id || (actor.isDeveloper ? 'local-developer' : null);
      const sessionId = actor.sessionId || (actor.isDeveloper ? 'local-developer-session' : null);
      if (!principalId || !sessionId) throw fail(401, 'ERR_VIRGOSCORPIO_HUB_REALTIME_PRINCIPAL_REQUIRED', 'A persistent authenticated session is required.');

      const limit = allowRequest('realtime-connect:' + siteId + ':' + principalId);
      if (!limit.allowed) {
        const error = fail(429, 'ERR_VIRGOSCORPIO_HUB_REALTIME_RATE_LIMIT', 'Real-time connection rate limit exceeded.');
        error.retryAfterSeconds = limit.retryAfterSeconds;
        throw error;
      }

      await realtimeWebSocketGateway.handleUpgrade(req, socket, head, {
        principal: { id: principalId, isDeveloper: actor.isDeveloper },
        principalId,
        sessionId,
        expiresAt: actor.expiresAt || null,
        siteId,
        topic: 'presence'
      });
      setHttpStatus(upgradeSpan, 101);
      structuredLogger.requestCompleted({ requestId, method: req.method, route: requestMetrics.normalizeRoute(upgradePath), statusCode: 101, elapsedMs: Date.now() - started });
    } catch (error) {
      const status = Number.isInteger(error.statusCode) ? error.statusCode : 500;
      setHttpStatus(upgradeSpan, status);
      structuredLogger.emit('warn', 'virgoscorpio_hub.http.websocket_upgrade_rejected', {
        requestId,
        method: req.method,
        route: requestMetrics.normalizeRoute(upgradePath),
        code: error.code || 'ERR_VIRGOSCORPIO_HUB_REALTIME_UPGRADE',
        statusCode: status,
        elapsedMs: Date.now() - started,
        errorType: error.name || 'Error'
      });
      rejectWebSocketUpgrade(socket, error);
    }
    }, {
      'virgoscorpio_hub.component': 'realtime',
      'virgoscorpio_hub.operation': 'websocket_upgrade',
      'http.request.method': req.method
    });
  });

  server.virgoScorpioHub = {
    get contentStore() { return store; }, get pool() { return localPool; }, get identityService() { return identity; }, get aiTaskStore() { return aiTaskStore; }, get aiModelCatalog() { return aiModelCatalog; }, get aiDataProcessingPolicy() { return aiDataProcessingPolicy; }, get libraryStore() { return libraryStore; }, get firewall() { return firewall; },
    get realtimeHub() { return realtimeHub; }, get realtimeBridge() { return realtimeBridge; }, get presenceService() { return presence; }, get realtimeConnectionLimiter() { return realtimeConnectionLimiter; }, get realtimeMetrics() { return realtimeMetrics.snapshot(); },
    ready() {
      return Promise.all([
        realtimeBridgeReady,
        localPool ? assertAIProviderUsageSchemaAvailable(localPool) : Promise.resolve(true),
        aiProviderBudgetCatalog?.configured
          ? assertAIProviderBudgetSchemaAvailable(localPool)
          : Promise.resolve(true)
      ]).then(() => true);
    },
    get realtimeMode() {
      if (injectedRealtimeHub && injectedPresenceService) return 'injected-adapters';
      if (!realtimeEnabled) return 'disabled';
      if (realtimeBridge) return 'redis-shared-realtime-pubsub';
      return configuredPresenceStore === 'redis' ? 'single-process-hub-shared-redis-presence' : 'single-process-preview';
    },
    get presenceStore() {
      if (injectedPresenceService && configuredPresenceStore === 'redis') return 'redis';
      return injectedPresenceService ? 'injected' : configuredPresenceStore;
    },
    async close() {
      await realtimeGateway?.close?.().catch(() => {});
      await realtimeWebSocketGateway?.close?.().catch(() => {});
      if (aiStreamLimiter && typeof aiStreamLimiter.close === 'function') await Promise.resolve(aiStreamLimiter.close()).catch(() => {});
      if (aiStreamRequestRateLimiter && typeof aiStreamRequestRateLimiter.close === 'function') await Promise.resolve(aiStreamRequestRateLimiter.close()).catch(() => {});
      realtimeHub?.close?.();
      if (realtimeBridge && typeof realtimeBridge.close === 'function') await Promise.resolve(realtimeBridge.close()).catch(() => {});
      if (presence && typeof presence.close === 'function') await Promise.resolve(presence.close()).catch(() => {});
      if (realtimeConnectionLimiter && typeof realtimeConnectionLimiter.close === 'function') await Promise.resolve(realtimeConnectionLimiter.close()).catch(() => {});
      samlAuth?.close?.();
      if (typeof libraryStorageAdapter?.close === 'function') await libraryStorageAdapter.close().catch(()=>{});
      if (localPool && !pool) await localPool.end();
    }
  };
  return server;
}

async function main() {
  loadEnvFile(path.resolve(process.cwd(), '.env'));
  let tracingRuntime = null;
  let logRuntime = null;
  try {
    tracingRuntime = initializeTracing({ env: process.env, serviceName: 'virgoscorpio-hub-api', serviceVersion: VIRGOSCORPIO_HUB_VERSION });
    logRuntime = initializeLogExport({ env: process.env, serviceName: 'virgoscorpio-hub-api', serviceVersion: VIRGOSCORPIO_HUB_VERSION });
  } catch (error) {
    await Promise.all([
      tracingRuntime?.shutdown?.().catch(() => {}),
      logRuntime?.shutdown?.().catch(() => {})
    ]);
    throw error;
  }
  const structuredLogger = createStructuredLogger({
    logger: console,
    otelLogger: logRuntime.logger,
    service: 'virgoscorpio-hub-api',
    environment: process.env.NODE_ENV || 'development',
    accessLogsEnabled: process.env.VIRGOSCORPIO_HUB_HTTP_ACCESS_LOGS_ENABLED === 'true'
  });
  try {
  let presenceService = null;
  let realtimeBridge = null;
  let realtimeConnectionLimiter = null;
  const realtimeEnabled = process.env.VIRGOSCORPIO_HUB_REALTIME_ENABLED === 'true';
  const realtimeMetrics = createRealtimeMetrics();
  const presenceStore = String(process.env.VIRGOSCORPIO_HUB_PRESENCE_STORE || 'memory').toLowerCase();
  if (!['memory', 'redis'].includes(presenceStore)) {
    throw new Error('VIRGOSCORPIO_HUB_PRESENCE_STORE must be memory or redis.');
  }
  if (realtimeEnabled && process.env.NODE_ENV === 'production') {
    throw new Error('The standalone API entry point does not yet provide distributed event, presence and connection-quota adapters. Inject all three through the production host bootstrap.');
  }
  if (realtimeEnabled && presenceStore === 'redis') {
    try {
      const redisUrl = process.env.VIRGOSCORPIO_HUB_PRESENCE_REDIS_URL;
      realtimeConnectionLimiter = await createRedisRealtimeConnectionLimiter({
        url: redisUrl,
        limits: {
          maxGlobal: boundedInt(process.env.VIRGOSCORPIO_HUB_REALTIME_MAX_CONNECTIONS, 10_000, 1, 100_000, 'VIRGOSCORPIO_HUB_REALTIME_MAX_CONNECTIONS'),
          maxPerSite: boundedInt(process.env.VIRGOSCORPIO_HUB_REALTIME_MAX_CONNECTIONS_PER_SITE, 500, 1, 100_000, 'VIRGOSCORPIO_HUB_REALTIME_MAX_CONNECTIONS_PER_SITE'),
          maxPerPrincipal: boundedInt(process.env.VIRGOSCORPIO_HUB_REALTIME_MAX_CONNECTIONS_PER_PRINCIPAL, 4, 1, 1_000, 'VIRGOSCORPIO_HUB_REALTIME_MAX_CONNECTIONS_PER_PRINCIPAL')
        },
        leaseMs: boundedInt(process.env.VIRGOSCORPIO_HUB_REALTIME_CONNECTION_LEASE_MS, 45_000, 5_000, 300_000, 'VIRGOSCORPIO_HUB_REALTIME_CONNECTION_LEASE_MS'),
        metrics: realtimeMetrics
      });
      realtimeBridge = await createRedisRealtimeBridge({
        url: redisUrl,
        metrics: realtimeMetrics,
        onError: event => structuredLogger.emit('error', 'virgoscorpio_hub.realtime.redis_error', {
          component: 'realtime',
          code: event?.code
        })
      });
    presenceService = await createRedisPresenceService({
      url: redisUrl,
      leaseMs: boundedInt(process.env.VIRGOSCORPIO_HUB_PRESENCE_LEASE_MS, 30_000, 5_000, 120_000, 'VIRGOSCORPIO_HUB_PRESENCE_LEASE_MS'),
      maxEntriesPerSite: boundedInt(process.env.VIRGOSCORPIO_HUB_PRESENCE_MAX_SESSIONS_PER_SITE, 10_000, 1, 100_000, 'VIRGOSCORPIO_HUB_PRESENCE_MAX_SESSIONS_PER_SITE'),
      expiryRetentionMs: boundedInt(process.env.VIRGOSCORPIO_HUB_PRESENCE_EXPIRY_RETENTION_MS, 30_000, 1_000, 300_000, 'VIRGOSCORPIO_HUB_PRESENCE_EXPIRY_RETENTION_MS'),
      metrics: realtimeMetrics,
      onError: event => structuredLogger.emit('error', 'virgoscorpio_hub.presence.redis_error', {
        component: 'presence',
        code: event?.code
      }),
      onExpired: event => {
        structuredLogger.emit('info', 'virgoscorpio_hub.presence.lease_expired', {
          component: 'presence',
          operation: 'lease_expired'
        });
        return realtimeBridge.publish({ siteId: event.siteId, topic: 'presence', payload: { kind: 'presence.refresh' } })
          .catch(error => structuredLogger.emit('error', 'virgoscorpio_hub.realtime.expiry_publish_failed', {
            component: 'realtime',
            operation: 'expiry_publish',
            code: error?.code
          }));
      }
      });
    } catch (error) {
      await Promise.all([
        presenceService?.close?.().catch(() => {}),
        realtimeBridge?.close?.().catch(() => {}),
        realtimeConnectionLimiter?.close?.().catch(() => {})
      ]);
      throw error;
    }
  }
  let aiStreamLimiter = null;
  let aiStreamRequestRateLimiter = null;
  if (process.env.NODE_ENV === 'production' && process.env.VIRGOSCORPIO_HUB_AI_STREAMING_ENABLED === 'true') {
    const redisUrl = process.env.VIRGOSCORPIO_HUB_AI_STREAM_REDIS_URL;
    try {
      aiStreamLimiter = await createRedisRealtimeConnectionLimiter({
        url: redisUrl,
        keyPrefix: 'virgoscorpio_hub:ai-stream:v1:connections',
        limits: {
          maxGlobal: boundedInt(process.env.VIRGOSCORPIO_HUB_AI_STREAM_MAX_GLOBAL, 4, 1, 100, 'VIRGOSCORPIO_HUB_AI_STREAM_MAX_GLOBAL'),
          maxPerSite: boundedInt(process.env.VIRGOSCORPIO_HUB_AI_STREAM_MAX_PER_SITE, 2, 1, 50, 'VIRGOSCORPIO_HUB_AI_STREAM_MAX_PER_SITE'),
          maxPerPrincipal: boundedInt(process.env.VIRGOSCORPIO_HUB_AI_STREAM_MAX_PER_PRINCIPAL, 1, 1, 10, 'VIRGOSCORPIO_HUB_AI_STREAM_MAX_PER_PRINCIPAL')
        },
        leaseMs: boundedInt(process.env.VIRGOSCORPIO_HUB_AI_STREAM_MAX_DURATION_MS, 60_000, 5_000, 120_000, 'VIRGOSCORPIO_HUB_AI_STREAM_MAX_DURATION_MS') +
          (2 * boundedInt(process.env.VIRGOSCORPIO_HUB_AI_STREAM_MAX_DRAIN_MS, 10_000, 1_000, 30_000, 'VIRGOSCORPIO_HUB_AI_STREAM_MAX_DRAIN_MS')) + 5_000,
        metrics: realtimeMetrics
      });
      aiStreamRequestRateLimiter = await createRedisAIStreamRequestRateLimiter({
        url: redisUrl,
        maxRequests: boundedInt(process.env.VIRGOSCORPIO_HUB_AI_STREAM_RATE_LIMIT_MAX_REQUESTS, 5, 1, 10_000, 'VIRGOSCORPIO_HUB_AI_STREAM_RATE_LIMIT_MAX_REQUESTS'),
        windowMs: boundedInt(process.env.VIRGOSCORPIO_HUB_AI_STREAM_RATE_LIMIT_WINDOW_MS, 60_000, 1_000, 3_600_000, 'VIRGOSCORPIO_HUB_AI_STREAM_RATE_LIMIT_WINDOW_MS'),
        keyPrefix: 'virgoscorpio_hub:ai-stream:v1:requests',
        metrics: realtimeMetrics
      });
    } catch (error) {
      await Promise.all([
        aiStreamLimiter?.close?.().catch(() => {}),
        aiStreamRequestRateLimiter?.close?.().catch(() => {})
      ]);
      throw error;
    }
  }
  let server;
  try {
    server = createApiServer({ presenceService, realtimeBridge, realtimeMetrics, realtimeConnectionLimiter, aiStreamLimiter, aiStreamRateLimiter: aiStreamRequestRateLimiter, structuredLogger });
    await server.virgoScorpioHub.ready();
  } catch (error) {
    await Promise.all([
      presenceService?.close?.().catch(() => {}),
      realtimeBridge?.close?.().catch(() => {}),
      realtimeConnectionLimiter?.close?.().catch(() => {}),
      aiStreamLimiter?.close?.().catch(() => {}),
      aiStreamRequestRateLimiter?.close?.().catch(() => {})
    ]);
    throw error;
  }
  const host = process.env.HOST || '127.0.0.1'; const port = Number(process.env.PORT || 8787);
  server.listen(port, host, () => structuredLogger.emit('info', 'virgoscorpio_hub.api.started', {
    component: 'api', operation: 'startup', outcome: 'success'
  }));
  const shutdown = async () => { server.close(async () => {
    await server.virgoScorpioHub.close().catch(() => {});
    await Promise.all([
      tracingRuntime.shutdown().catch(() => {}),
      logRuntime.shutdown().catch(() => {})
    ]);
    process.exit(0);
  }); setTimeout(() => process.exit(1), 5000).unref(); };
  process.on('SIGINT', shutdown); process.on('SIGTERM', shutdown);
  } catch (error) {
    structuredLogger.emit('error', 'virgoscorpio_hub.api.start_failed', {
      component: 'api', operation: 'startup', outcome: 'failure',
      code: error?.code, errorType: error?.name || 'Error'
    });
    await Promise.all([tracingRuntime.shutdown().catch(() => {}), logRuntime.shutdown().catch(() => {})]);
    throw error;
  }
}
if (require.main === module) void main().catch(() => { process.exitCode = 1; });
module.exports = { createApiServer, readJson, normalizeSlug, validateSaveDraftBody, sameSecret, parseCookies, ID_RE };
