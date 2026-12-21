'use strict';

const { CONTENT_OPERATIONS } = require('./service');

const TASK_FIELDS = Object.freeze({
  page_draft: new Set(['prompt', 'siteContext', 'dataClassification']),
  content_assist: new Set(['text', 'operation', 'tone', 'dataClassification']),
  seo: new Set(['title', 'content', 'dataClassification']),
  translate: new Set(['text', 'targetLanguage', 'dataClassification'])
});
const CLASSIFICATIONS = new Set(['public', 'internal', 'confidential']);

function invalidPayload(message) {
  return Object.assign(new Error(message), {
    code: 'ERR_VIRGOSCORPIO_HUB_AI_TASK_PAYLOAD_INVALID',
    statusCode: 400
  });
}

function requireText(value, name, max, { min = 1 } = {}) {
  if (typeof value !== 'string' || value.length < min || value.length > max) {
    throw invalidPayload(name + ' must be a string between ' + min + ' and ' + max + ' characters.');
  }
  return value;
}

/**
 * Validate and normalize the public durable-task payload contract.
 * Defaults are materialized so idempotency fingerprints represent effective
 * task semantics rather than superficial differences in omitted default fields.
 */
function validateAITaskPayload(taskType, payload) {
  const fields = TASK_FIELDS[taskType];
  if (!fields || !payload || typeof payload !== 'object' || Array.isArray(payload) ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(payload))) {
    throw invalidPayload('The AI task type or payload object is not supported.');
  }
  for (const key of Object.keys(payload)) {
    if (!fields.has(key)) throw invalidPayload('The AI task payload contains an unsupported field.');
  }
  if (payload.dataClassification !== undefined && !CLASSIFICATIONS.has(payload.dataClassification)) {
    throw invalidPayload('dataClassification must be public, internal, or confidential.');
  }

  const normalized = { ...payload, dataClassification: payload.dataClassification || 'public' };
  switch (taskType) {
    case 'page_draft':
      requireText(normalized.prompt, 'prompt', 12_000);
      normalized.siteContext = normalized.siteContext === undefined ? '' :
        requireText(normalized.siteContext, 'siteContext', 3_000, { min: 0 });
      break;
    case 'content_assist':
      requireText(normalized.text, 'text', 12_000);
      if (normalized.operation !== undefined && !CONTENT_OPERATIONS.has(normalized.operation)) {
        throw invalidPayload('operation is not supported.');
      }
      if (normalized.tone !== undefined) requireText(normalized.tone, 'tone', 120, { min: 0 });
      normalized.operation = normalized.operation || 'make-clearer';
      normalized.tone = normalized.tone || 'clear and professional';
      break;
    case 'seo':
      requireText(normalized.title, 'title', 180);
      requireText(normalized.content, 'content', 12_000);
      break;
    case 'translate':
      requireText(normalized.text, 'text', 12_000);
      requireText(normalized.targetLanguage, 'targetLanguage', 80, { min: 2 });
      if (/[\r\n\u0000-\u001f]/.test(normalized.targetLanguage)) {
        throw invalidPayload('targetLanguage contains unsupported control characters.');
      }
      break;
    default:
      throw invalidPayload('The AI task type is not supported.');
  }
  return Object.freeze(normalized);
}

function getAITaskInputChars(taskType, payload) {
  switch (taskType) {
    case 'page_draft': return payload.prompt.length + payload.siteContext.length;
    case 'content_assist': return payload.text.length;
    case 'seo': return payload.title.length + payload.content.length;
    case 'translate': return payload.text.length;
    default: throw invalidPayload('The AI task type is not supported.');
  }
}

module.exports = { validateAITaskPayload, getAITaskInputChars };
