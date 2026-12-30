'use strict';

const path = require('node:path');
const fs = require('node:fs');
const { createHash } = require('node:crypto');
const { loadEnvFile } = require('./load-env');
const { createPostgresPool } = require('../packages/db/src/postgres-store');
const { createAIProviderBudgetEvidenceStore } = require('../packages/db/src/ai-provider-budget-evidence-store');

const DATABASE_URL_ENV = 'VIRGOSCORPIO_HUB_AI_USAGE_RECONCILIATION_DATABASE_URL';
const REVIEW_DATABASE_URL_ENV = 'VIRGOSCORPIO_HUB_AI_USAGE_REVIEW_DATABASE_URL';
const EVIDENCE_ROOT_ENV = 'VIRGOSCORPIO_HUB_AI_USAGE_EVIDENCE_ROOT';
const MAX_MANIFEST_BYTES = 64 * 1024;
const MAX_EVIDENCE_BYTES = 10 * 1024 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PROFILE_ID = /^[a-z][a-z0-9-]{0,62}$/;
const IDENTIFIER = /^[a-z][a-z0-9._-]{0,199}$/;
const ACCOUNT_REF = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/;
const RECORD_REF = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/;
const OPERATIONS = new Set(['page_draft', 'content_assist', 'seo', 'translate']);
const EVIDENCE_TYPES = new Set(['provider_usage_export', 'provider_invoice_usage_detail']);
const MANIFEST_FIELDS = Object.freeze([
  'taskId', 'attempt', 'siteId', 'profileId', 'provider', 'model', 'protocol', 'operation',
  'currency', 'providerAccountRef', 'providerEventId', 'invoiceLineId', 'evidenceType',
  'billingPeriodStart', 'billingPeriodEnd', 'evidenceSourceRef', 'evidenceRetrievedAt',
  'evidenceFile', 'inputTokens', 'outputTokens', 'cachedInputTokens'
]);

function cliError(message, code = 'ERR_VIRGOSCORPIO_HUB_AI_USAGE_RECONCILIATION_INVALID') {
  return Object.assign(new Error(message), { code });
}

function parseCommand(argv = []) {
  const action = Array.isArray(argv) ? argv[0] : null;
  const allowed = {
    submit: ['--manifest', '--confirm-task', '--confirm-attempt'],
    approve: ['--proposal', '--manifest', '--confirm-task', '--confirm-attempt'],
    apply: ['--proposal', '--confirm-task', '--confirm-attempt']
  };
  if (!Object.hasOwn(allowed, action)) {
    throw cliError(
      'Usage: npm run ai:usage-reconcile -- <submit|approve|apply> with the action-specific manifest, proposal and task/attempt arguments.',
      'ERR_VIRGOSCORPIO_HUB_AI_USAGE_RECONCILIATION_USAGE'
    );
  }

  const options = new Map();
  for (let index = 1; index < argv.length; index += 2) {
    const key = argv[index];
    const value = argv[index + 1];
    if (!allowed[action].includes(key) || typeof value !== 'string' || !value || options.has(key)) {
      throw cliError('Only the documented action arguments are accepted, once each.',
        'ERR_VIRGOSCORPIO_HUB_AI_USAGE_RECONCILIATION_USAGE');
    }
    options.set(key, value);
  }
  const required = action === 'submit'
    ? ['--manifest', '--confirm-task', '--confirm-attempt']
    : action === 'approve'
      ? ['--proposal', '--manifest', '--confirm-task', '--confirm-attempt']
      : ['--proposal', '--confirm-task', '--confirm-attempt'];
  if (options.size !== required.length || required.some(key => !options.has(key))) {
    throw cliError('The action requires all of its exact arguments.',
      'ERR_VIRGOSCORPIO_HUB_AI_USAGE_RECONCILIATION_USAGE');
  }
  if (!UUID.test(options.get('--confirm-task')) ||
      !/^[1-9][0-9]{0,3}$/.test(options.get('--confirm-attempt')) ||
      Number(options.get('--confirm-attempt')) > 1000 ||
      (options.has('--proposal') && !UUID.test(options.get('--proposal')))) {
    throw cliError('The proposal/task/attempt confirmation is invalid.',
      'ERR_VIRGOSCORPIO_HUB_AI_USAGE_RECONCILIATION_USAGE');
  }
  return Object.freeze({
    action,
    proposalId: options.has('--proposal') ? options.get('--proposal').toLowerCase() : null,
    manifestPath: options.get('--manifest') ?? null,
    confirmTaskId: options.get('--confirm-task').toLowerCase(),
    confirmAttempt: Number(options.get('--confirm-attempt'))
  });
}

function assertNoDuplicateJsonKeys(source) {
  let cursor = 0;
  function whitespace() { while (cursor < source.length && /\s/.test(source[cursor])) cursor += 1; }
  function stringValue() {
    const start = cursor;
    cursor += 1;
    while (cursor < source.length) {
      const code = source.charCodeAt(cursor);
      if (code === 92) { cursor += 2; continue; }
      if (code === 34) { cursor += 1; return JSON.parse(source.slice(start, cursor)); }
      if (code < 32) throw new Error("Invalid JSON string.");
      cursor += 1;
    }
    throw new Error("Unterminated JSON string.");
  }
  function value(depth = 0) {
    if (depth > 32) throw new Error("JSON nesting is too deep.");
    whitespace();
    const code = source.charCodeAt(cursor);
    if (code === 123) return object(depth + 1);
    if (code === 91) return array(depth + 1);
    if (code === 34) { stringValue(); return; }
    const start = cursor;
    while (cursor < source.length && !/[\s,\]}]/.test(source[cursor])) cursor += 1;
    if (cursor === start) throw new Error("Invalid JSON value.");
  }
  function object(depth) {
    cursor += 1;
    whitespace();
    if (source.charCodeAt(cursor) === 125) { cursor += 1; return; }
    const keys = new Set();
    while (cursor < source.length) {
      if (source.charCodeAt(cursor) !== 34) throw new Error("Invalid JSON object key.");
      const key = stringValue();
      if (keys.has(key)) throw cliError("The evidence manifest contains a duplicate JSON key: " + key + ".",
        "ERR_VIRGOSCORPIO_HUB_AI_USAGE_RECONCILIATION_MANIFEST");
      keys.add(key);
      whitespace();
      if (source.charCodeAt(cursor) !== 58) throw new Error("Invalid JSON object separator.");
      cursor += 1;
      value(depth);
      whitespace();
      if (source.charCodeAt(cursor) === 125) { cursor += 1; return; }
      if (source.charCodeAt(cursor) !== 44) throw new Error("Invalid JSON object delimiter.");
      cursor += 1;
      whitespace();
    }
    throw new Error("Unterminated JSON object.");
  }
  function array(depth) {
    cursor += 1;
    whitespace();
    if (source.charCodeAt(cursor) === 93) { cursor += 1; return; }
    while (cursor < source.length) {
      value(depth);
      whitespace();
      if (source.charCodeAt(cursor) === 93) { cursor += 1; return; }
      if (source.charCodeAt(cursor) !== 44) throw new Error("Invalid JSON array delimiter.");
      cursor += 1;
    }
    throw new Error("Unterminated JSON array.");
  }
  value();
  whitespace();
  if (cursor !== source.length) throw new Error("Trailing JSON content.");
}
function assertExactManifestKeys(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw cliError('The evidence manifest must be a JSON object.');
  }
  const keys = Object.keys(value);
  if (keys.length !== MANIFEST_FIELDS.length ||
      keys.some(key => !MANIFEST_FIELDS.includes(key))) {
    throw cliError('The evidence manifest contains missing or unsupported fields.');
  }
}

function validateDate(value, field) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw cliError(field + ' must be an ISO calendar date (YYYY-MM-DD).');
  }
  const parsed = Date.parse(value + 'T00:00:00.000Z');
  if (!Number.isFinite(parsed) || new Date(parsed).toISOString().slice(0, 10) !== value) {
    throw cliError(field + ' is not a valid calendar date.');
  }
  return value;
}

function validateEvidenceSourceRef(value) {
  if (typeof value !== 'string' || value.length > 2048 || value.trim() !== value) {
    throw cliError('evidenceSourceRef must be a bounded HTTPS or evidence URI.');
  }
  if (/^evidence:\/\/[A-Za-z0-9][A-Za-z0-9._:-]{0,191}$/.test(value)) return value;
  let parsed;
  try { parsed = new URL(value); } catch {
    throw cliError('evidenceSourceRef must be an absolute HTTPS or evidence URI.');
  }
  if (parsed.protocol !== 'https:' || !parsed.hostname || parsed.username ||
      parsed.password || parsed.search || parsed.hash) {
    throw cliError('evidenceSourceRef must be HTTPS without credentials, query or fragment.');
  }
  return parsed.toString();
}

function validateEvidenceFile(value) {
  if (typeof value !== 'string' || value.length > 512 || value.trim() !== value ||
      /[\u0000-\u001f\u007f]/.test(value) || value.includes('\\') ||
      path.posix.isAbsolute(value) || path.win32.isAbsolute(value)) {
    throw cliError('evidenceFile must be a portable relative path under the configured evidence root.');
  }
  const parts = value.split('/');
  if (parts.some(part => !part || part === '.' || part === '..')) {
    throw cliError('evidenceFile cannot contain empty, dot or parent-directory path segments.');
  }
  return value;
}

function normalizeManifest(value) {
  assertExactManifestKeys(value);
  if (!UUID.test(value.taskId) || !UUID.test(value.siteId) ||
      !Number.isSafeInteger(value.attempt) || value.attempt < 1 || value.attempt > 1000) {
    throw cliError('The task, site or attempt identity is invalid.');
  }
  if (typeof value.profileId !== 'string' || !PROFILE_ID.test(value.profileId) ||
      typeof value.provider !== 'string' || !IDENTIFIER.test(value.provider) ||
      typeof value.protocol !== 'string' || !IDENTIFIER.test(value.protocol) ||
      typeof value.model !== 'string' || !value.model.trim() || value.model.length > 200 ||
      value.model.trim() !== value.model || /[\u0000-\u001f\u007f]/.test(value.model)) {
    throw cliError('The provider/profile/model/protocol identity is invalid.');
  }
  if (!OPERATIONS.has(value.operation) || typeof value.currency !== 'string' ||
      !/^[A-Z]{3}$/.test(value.currency) || typeof value.providerAccountRef !== 'string' ||
      !ACCOUNT_REF.test(value.providerAccountRef)) {
    throw cliError('The operation, currency or provider account scope is invalid.');
  }
  if (value.providerEventId !== null && (typeof value.providerEventId !== 'string' || !RECORD_REF.test(value.providerEventId))) {
    throw cliError('providerEventId must be null or a bounded provider record identifier.');
  }
  if (value.invoiceLineId !== null && (typeof value.invoiceLineId !== 'string' || !RECORD_REF.test(value.invoiceLineId))) {
    throw cliError('invoiceLineId must be null or a bounded invoice-line identifier.');
  }
  if (value.providerEventId === null && value.invoiceLineId === null) {
    throw cliError('A provider event ID or invoice line ID is required to correlate the export.');
  }
  if (!EVIDENCE_TYPES.has(value.evidenceType)) throw cliError('evidenceType is unsupported.');
  const billingPeriodStart = validateDate(value.billingPeriodStart, 'billingPeriodStart');
  const billingPeriodEnd = validateDate(value.billingPeriodEnd, 'billingPeriodEnd');
  if (billingPeriodEnd < billingPeriodStart) throw cliError('billingPeriodEnd must not precede billingPeriodStart.');
  const evidenceSourceRef = validateEvidenceSourceRef(value.evidenceSourceRef);
  if (typeof value.evidenceRetrievedAt !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value.evidenceRetrievedAt) ||
      !Number.isFinite(Date.parse(value.evidenceRetrievedAt)) ||
      new Date(value.evidenceRetrievedAt).toISOString() !== value.evidenceRetrievedAt ||
      Date.parse(value.evidenceRetrievedAt) > Date.now()) {
    throw cliError('evidenceRetrievedAt must be a valid, non-future UTC ISO timestamp.');
  }
  const counters = [value.inputTokens, value.outputTokens, value.cachedInputTokens];
  if (!counters.every(counter => Number.isSafeInteger(counter) && counter >= 0) ||
      value.cachedInputTokens > value.inputTokens) {
    throw cliError('Complete non-negative token counters are required; cached input cannot exceed input.');
  }
  return Object.freeze({
    taskId: value.taskId.toLowerCase(),
    attempt: value.attempt,
    siteId: value.siteId.toLowerCase(),
    profileId: value.profileId,
    provider: value.provider,
    model: value.model,
    protocol: value.protocol,
    operation: value.operation,
    currency: value.currency,
    providerAccountRef: value.providerAccountRef,
    providerEventId: value.providerEventId,
    invoiceLineId: value.invoiceLineId,
    evidenceType: value.evidenceType,
    billingPeriodStart,
    billingPeriodEnd,
    evidenceSourceRef,
    evidenceRetrievedAt: value.evidenceRetrievedAt,
    evidenceFile: validateEvidenceFile(value.evidenceFile),
    inputTokens: value.inputTokens,
    outputTokens: value.outputTokens,
    cachedInputTokens: value.cachedInputTokens
  });
}

async function readBoundedFileHandle(filePath, maximumBytes, field, pathToValidate = filePath) {
  let handle;
  try {
    const noFollow = fs.constants.O_NOFOLLOW || 0;
    handle = await fs.promises.open(filePath, fs.constants.O_RDONLY | noFollow);
    const before = await handle.stat({ bigint: true });
    if (!before.isFile() || before.size < 1n || before.size > BigInt(maximumBytes)) {
      throw cliError(field + ' must be a non-empty regular file within the configured size limit.',
        'ERR_VIRGOSCORPIO_HUB_AI_USAGE_RECONCILIATION_FILE');
    }

    // Bind the pathname to the already-open descriptor. O_NOFOLLOW protects the final
    // component where supported; the post-open lstat also rejects symlink aliases on
    // platforms that do not expose O_NOFOLLOW (including Windows).
    const pathStat = await fs.promises.lstat(pathToValidate, { bigint: true });
    if (!pathStat.isFile() || pathStat.isSymbolicLink() ||
        pathStat.dev !== before.dev || pathStat.ino !== before.ino) {
      throw cliError(field + ' must not be a symbolic link or change while being opened.',
        'ERR_VIRGOSCORPIO_HUB_AI_USAGE_RECONCILIATION_FILE');
    }

    // Read at most limit + 1 bytes from this descriptor so concurrent growth cannot
    // turn the configured bound into an unbounded allocation.
    const buffer = Buffer.allocUnsafe(maximumBytes + 1);
    let bytesRead = 0;
    while (bytesRead < buffer.length) {
      const result = await handle.read(buffer, bytesRead, buffer.length - bytesRead, bytesRead);
      if (result.bytesRead === 0) break;
      bytesRead += result.bytesRead;
    }
    if (bytesRead > maximumBytes) {
      throw cliError(field + ' exceeds the configured size limit.',
        'ERR_VIRGOSCORPIO_HUB_AI_USAGE_RECONCILIATION_FILE');
    }

    const after = await handle.stat({ bigint: true });
    if (BigInt(bytesRead) !== before.size || after.size !== before.size ||
        after.dev !== before.dev || after.ino !== before.ino ||
        after.mtimeNs !== before.mtimeNs || after.ctimeNs !== before.ctimeNs) {
      throw cliError(field + ' changed while being read.',
        'ERR_VIRGOSCORPIO_HUB_AI_USAGE_RECONCILIATION_FILE');
    }
    return Buffer.from(buffer.subarray(0, bytesRead));
  } catch (error) {
    if (error?.code?.startsWith('ERR_VIRGOSCORPIO_HUB_')) throw error;
    throw cliError(field + ' could not be securely read.',
      'ERR_VIRGOSCORPIO_HUB_AI_USAGE_RECONCILIATION_FILE');
  } finally {
    await handle?.close().catch(() => {});
  }
}

async function readBoundedJson(filePath, maximumBytes, field) {
  return readBoundedFileHandle(filePath, maximumBytes, field);
}

async function loadManifest(manifestPath, cwd = process.cwd()) {
  const absolutePath = path.resolve(cwd, manifestPath);
  const bytes = await readBoundedJson(absolutePath, MAX_MANIFEST_BYTES, 'manifest');
  let parsed;
  const source = bytes.toString('utf8');
  try { assertNoDuplicateJsonKeys(source); parsed = JSON.parse(source); } catch {
    throw cliError('The evidence manifest is not valid JSON.',
      'ERR_VIRGOSCORPIO_HUB_AI_USAGE_RECONCILIATION_MANIFEST');
  }
  return normalizeManifest(parsed);
}

async function hashEvidenceArtifact(evidenceRoot, relativeFile) {
  if (typeof evidenceRoot !== 'string' || !evidenceRoot.trim() || !path.isAbsolute(evidenceRoot)) {
    throw cliError(EVIDENCE_ROOT_ENV + ' must be an absolute directory path.',
      'ERR_VIRGOSCORPIO_HUB_AI_USAGE_RECONCILIATION_EVIDENCE_ROOT_REQUIRED');
  }
  let rootRealPath;
  try { rootRealPath = await fs.promises.realpath(evidenceRoot); } catch {
    throw cliError('The configured provider evidence root is unavailable.',
      'ERR_VIRGOSCORPIO_HUB_AI_USAGE_RECONCILIATION_EVIDENCE_ROOT');
  }
  const rootStat = await fs.promises.stat(rootRealPath);
  if (!rootStat.isDirectory()) throw cliError('The provider evidence root must be a directory.');
  const candidatePath = path.resolve(rootRealPath, ...relativeFile.split('/'));
  let artifactRealPath;
  try { artifactRealPath = await fs.promises.realpath(candidatePath); } catch {
    throw cliError('The referenced provider evidence artifact is unavailable.',
      'ERR_VIRGOSCORPIO_HUB_AI_USAGE_RECONCILIATION_FILE');
  }
  const relativeRealPath = path.relative(rootRealPath, artifactRealPath);
  if (!relativeRealPath || relativeRealPath === '..' || relativeRealPath.startsWith('..' + path.sep) ||
      path.isAbsolute(relativeRealPath)) {
    throw cliError('The provider evidence artifact resolves outside the configured evidence root.',
      'ERR_VIRGOSCORPIO_HUB_AI_USAGE_RECONCILIATION_PATH');
  }

  const bytes = await readBoundedFileHandle(
    artifactRealPath, MAX_EVIDENCE_BYTES, 'provider evidence artifact', candidatePath
  );
  return Object.freeze({
    contentSha256: createHash('sha256').update(bytes).digest('hex'),
    bytes: bytes.length
  });
}

function validateDatabaseUrl(value, environmentName = DATABASE_URL_ENV) {
  if (typeof value !== 'string' || !value.trim()) {
    throw cliError(environmentName + ' is required; API/worker DATABASE_URL is never used as a fallback.',
      'ERR_VIRGOSCORPIO_HUB_AI_USAGE_RECONCILIATION_DATABASE_REQUIRED');
  }
  let parsed;
  try { parsed = new URL(value); } catch {
    throw cliError(environmentName + ' must be a PostgreSQL connection URL.',
      'ERR_VIRGOSCORPIO_HUB_AI_USAGE_RECONCILIATION_DATABASE_REQUIRED');
  }
  if (!['postgres:', 'postgresql:'].includes(parsed.protocol) || !parsed.hostname || !parsed.username) {
    throw cliError(environmentName + ' must identify a PostgreSQL host and dedicated login role.',
      'ERR_VIRGOSCORPIO_HUB_AI_USAGE_RECONCILIATION_DATABASE_REQUIRED');
  }
  return value;
}

async function main(argv = process.argv.slice(2), env = process.env,
  poolFactory = createPostgresPool, logger = console, cwd = process.cwd()) {
  const command = parseCommand(argv);
  const isReviewer = command.action === 'approve';
  const databaseEnvironmentName = isReviewer ? REVIEW_DATABASE_URL_ENV : DATABASE_URL_ENV;
  const databaseUrl = validateDatabaseUrl(env[databaseEnvironmentName], databaseEnvironmentName);
  let manifest = null;
  let artifact = null;

  if (command.action !== 'apply') {
    manifest = await loadManifest(command.manifestPath, cwd);
    if (manifest.taskId !== command.confirmTaskId || manifest.attempt !== command.confirmAttempt) {
      throw cliError('The explicit task/attempt confirmation does not match the manifest.',
        'ERR_VIRGOSCORPIO_HUB_AI_USAGE_RECONCILIATION_CONFIRMATION');
    }
    artifact = await hashEvidenceArtifact(env[EVIDENCE_ROOT_ENV], manifest.evidenceFile);
  }

  const pool = poolFactory({
    ...env,
    DATABASE_URL: databaseUrl,
    DATABASE_POOL_MAX: '1'
  }, {
    applicationName: isReviewer
      ? 'virgoscorpio-hub-ai-usage-review'
      : 'virgoscorpio-hub-ai-usage-reconciliation'
  });
  if (!pool) {
    throw cliError('The dedicated operator/reviewer database pool could not be created.',
      'ERR_VIRGOSCORPIO_HUB_AI_USAGE_RECONCILIATION_DATABASE_REQUIRED');
  }
  try {
    const store = createAIProviderBudgetEvidenceStore({ pool });
    if (!(await store.isAvailable(command.action))) {
      throw cliError('Migration 0035 or this login\'s action-specific EXECUTE grant is unavailable. Use the separate operator or reviewer login; never use API/worker credentials.',
        'ERR_VIRGOSCORPIO_HUB_AI_USAGE_RECONCILIATION_SCHEMA_NOT_READY');
    }

    let output;
    if (command.action === 'submit') {
      const proposal = await store.submit({
        manifest,
        contentSha256: artifact.contentSha256
      });
      output = Object.freeze({
        action: 'submit',
        proposal,
        evidenceSha256: artifact.contentSha256,
        evidenceBytes: artifact.bytes
      });
    } else if (command.action === 'approve') {
      const approval = await store.approve({
        proposalId: command.proposalId,
        manifest,
        contentSha256: artifact.contentSha256
      });
      output = Object.freeze({
        action: 'approve',
        approval,
        evidenceSha256: artifact.contentSha256,
        evidenceBytes: artifact.bytes
      });
    } else {
      const decision = await store.apply({
        proposalId: command.proposalId,
        confirmTaskId: command.confirmTaskId,
        confirmAttempt: command.confirmAttempt
      });
      output = Object.freeze({ action: 'apply', decision });
    }
    logger.log(JSON.stringify(output, null, 2));
    return output;
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  loadEnvFile(path.resolve(process.cwd(), '.env'));
  main().then(output => {
    if (output.action === 'apply' && !['reconciled', 'duplicate'].includes(output.decision.outcome)) {
      process.exitCode = 2;
    }
  }).catch(error => {
    const code = typeof error?.code === 'string' && /^[A-Z0-9_]{1,120}$/.test(error.code)
      ? error.code
      : 'ERR_VIRGOSCORPIO_HUB_AI_USAGE_RECONCILIATION_FAILED';
    console.error('AI provider usage reconciliation failed:', code);
    process.exitCode = 1;
  });
}

module.exports = {
  DATABASE_URL_ENV,
  REVIEW_DATABASE_URL_ENV,
  EVIDENCE_ROOT_ENV,
  MAX_MANIFEST_BYTES,
  MAX_EVIDENCE_BYTES,
  parseCommand,
  normalizeManifest,
  loadManifest,
  hashEvidenceArtifact,
  validateDatabaseUrl,
  main
};
