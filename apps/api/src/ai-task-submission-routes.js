'use strict';

const { UUID_RE } = require('../../../packages/domain/src/identifiers');
const { validateAITaskPayload, getAITaskInputChars } = require('../../../packages/ai/src/task-contracts');

const TASK_COLLECTION_PATH = '/api/v1/ai/tasks';
const IDEMPOTENCY_KEY_RE = /^[A-Za-z0-9._:-]{8,128}$/;
const MAX_REQUEST_BYTES = 160 * 1024;

function invalid(fail, message, code = 'ERR_VIRGOSCORPIO_HUB_AI_TASK_SUBMISSION_INVALID') {
  throw fail(400, code, message);
}

function toPublicTask(task) {
  if (!task || typeof task !== 'object') return null;
  return Object.freeze({
    id: task.id,
    siteId: task.siteId,
    requestId: task.requestId,
    taskType: task.taskType,
    status: task.status,
    provider: task.provider,
    model: task.model,
    inputChars: task.inputChars,
    outputChars: task.outputChars,
    latencyMs: task.latencyMs,
    errorCode: task.errorCode,
    version: task.version,
    createdAt: task.createdAt,
    startedAt: task.startedAt,
    completedAt: task.completedAt,
    updatedAt: task.updatedAt
  });
}

/**
 * Compose the asynchronous AI submission endpoint. Authentication and
 * capability enforcement remain owned by the API server; this module owns
 * strict request validation and the public 202/replay response contract.
 */
function createAITaskSubmissionRouteHandlers(dependencies = {}) {
  const {
    readJson,
    ensureSiteCapability,
    admit,
    sendJson,
    fail,
    maxBodyBytes = MAX_REQUEST_BYTES
  } = dependencies;

  for (const [name, value] of Object.entries({
    readJson, ensureSiteCapability, admit, sendJson, fail
  })) {
    if (typeof value !== 'function') {
      throw new TypeError('AI task submission routes require ' + name + '().');
    }
  }

  if (!Number.isSafeInteger(maxBodyBytes) || maxBodyBytes < 1024 || maxBodyBytes > MAX_REQUEST_BYTES) {
    throw new TypeError('AI task submission maxBodyBytes must be between 1024 and 163840.');
  }

  async function handle({ req, res, url, actor, requestId } = {}) {
    if (!req || !res || !url || !actor) {
      throw new TypeError('AI task submission requires request, response, URL, and authenticated actor context.');
    }
    if (req.method !== 'POST' || url.pathname !== TASK_COLLECTION_PATH) return false;

    const idempotencyKey = req.headers?.['idempotency-key'];
    if (typeof idempotencyKey !== 'string' || !IDEMPOTENCY_KEY_RE.test(idempotencyKey)) {
      invalid(fail, 'The Idempotency-Key header must contain 8-128 safe ASCII characters.',
        'ERR_VIRGOSCORPIO_HUB_AI_IDEMPOTENCY_KEY_REQUIRED');
    }

    const body = await readJson(req, maxBodyBytes);
    if (!body || typeof body !== 'object' || Array.isArray(body) ||
        ![Object.prototype, null].includes(Object.getPrototypeOf(body))) {
      invalid(fail, 'The AI task submission body must be a JSON object.');
    }
    if (Object.keys(body).some(key => !['siteId', 'taskType', 'payload'].includes(key))) {
      invalid(fail, 'The AI task submission contains an unsupported field.');
    }
    if (body.siteId !== undefined && (typeof body.siteId !== 'string' || !UUID_RE.test(body.siteId))) {
      invalid(fail, 'siteId must be a valid UUID.');
    }

    const siteId = await ensureSiteCapability(actor, url, body, req);
    if (!siteId) {
      invalid(fail, 'Select a site using the siteId query parameter or request body.',
        'ERR_VIRGOSCORPIO_HUB_SITE_REQUIRED');
    }
    if (!UUID_RE.test(siteId)) invalid(fail, 'The selected site identifier is invalid.');

    const payload = validateAITaskPayload(body.taskType, body.payload);
    const inputChars = getAITaskInputChars(body.taskType, payload);
    const admission = await admit({
      actor, siteId, taskType: body.taskType, payload, inputChars,
      requestId, idempotencyKey
    });
    const task = toPublicTask(admission?.task);
    if (!task) {
      throw fail(503, 'ERR_VIRGOSCORPIO_HUB_AI_QUEUE_ADMISSION_INVALID',
        'The AI queue did not return a valid task record.');
    }
    const replay = admission.idempotentReplay === true;
    return sendJson(res, replay ? 200 : 202, {
      task,
      idempotentReplay: replay,
      humanReviewRequired: true,
      requestId
    });
  }

  return Object.freeze({ handle });
}

module.exports = { createAITaskSubmissionRouteHandlers, toPublicTask, MAX_REQUEST_BYTES };
