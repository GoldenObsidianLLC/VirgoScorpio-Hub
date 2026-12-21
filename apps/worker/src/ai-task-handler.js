'use strict';

const { CONTENT_OPERATIONS } = require('../../../packages/ai/src/service');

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

  switch (taskType) {
    case 'page_draft':
      requireText(payload.prompt, 'prompt', 12_000);
      if (payload.siteContext !== undefined) requireText(payload.siteContext, 'siteContext', 3_000, { min: 0 });
      break;
    case 'content_assist':
      requireText(payload.text, 'text', 12_000);
      if (payload.operation !== undefined && !CONTENT_OPERATIONS.has(payload.operation)) {
        throw invalidPayload('operation is not supported.');
      }
      if (payload.tone !== undefined) requireText(payload.tone, 'tone', 120, { min: 0 });
      break;
    case 'seo':
      requireText(payload.title, 'title', 180);
      requireText(payload.content, 'content', 12_000);
      break;
    case 'translate':
      requireText(payload.text, 'text', 12_000);
      requireText(payload.targetLanguage, 'targetLanguage', 80, { min: 2 });
      if (/[\r\n\u0000-\u001f]/.test(payload.targetLanguage)) {
        throw invalidPayload('targetLanguage contains unsupported control characters.');
      }
      break;
    default:
      throw invalidPayload('The AI task type is not supported.');
  }
  return Object.freeze({ ...payload });
}

function createAITaskHandler({ aiService } = {}) {
  if (!aiService || ['generatePageDraft', 'assistContent', 'generateSeo', 'translate']
    .some(name => typeof aiService[name] !== 'function')) {
    throw new TypeError('aiService must implement the supported AI generation methods.');
  }

  return async function handleAITask({ task, payload, authorization, signal } = {}) {
    if (!task || typeof task.taskType !== 'string' || !authorization ||
        authorization.siteId !== task.siteId?.toLowerCase() ||
        authorization.actorId !== task.actorId?.toLowerCase()) {
      throw Object.assign(new Error('AI task handler requires an authorized task context.'), {
        code: 'ERR_VIRGOSCORPIO_HUB_AI_TASK_AUTHORITY_INVALID',
        statusCode: 403
      });
    }
    const input = validateAITaskPayload(task.taskType, payload);
    const actor = task.actorId;
    switch (task.taskType) {
      case 'page_draft':
        return aiService.generatePageDraft({
          prompt: input.prompt, siteContext: input.siteContext || '', actor, signal
        });
      case 'content_assist':
        return aiService.assistContent({
          text: input.text, operation: input.operation || 'make-clearer',
          tone: input.tone || 'clear and professional', actor, signal
        });
      case 'seo':
        return aiService.generateSeo({ title: input.title, content: input.content, actor, signal });
      case 'translate':
        return aiService.translate({
          text: input.text, targetLanguage: input.targetLanguage, actor, signal
        });
      default:
        throw invalidPayload('The AI task type is not supported.');
    }
  };
}

module.exports = { TASK_FIELDS, validateAITaskPayload, createAITaskHandler };
