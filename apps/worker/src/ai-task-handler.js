'use strict';

const { validateAITaskPayload } = require('../../../packages/ai/src/task-contracts');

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
          prompt: input.prompt, siteContext: input.siteContext, actor, signal
        });
      case 'content_assist':
        return aiService.assistContent({
          text: input.text, operation: input.operation,
          tone: input.tone, actor, signal
        });
      case 'seo':
        return aiService.generateSeo({ title: input.title, content: input.content, actor, signal });
      case 'translate':
        return aiService.translate({
          text: input.text, targetLanguage: input.targetLanguage, actor, signal
        });
      default:
        throw Object.assign(new Error('The AI task type is not supported.'), {
          code: 'ERR_VIRGOSCORPIO_HUB_AI_TASK_PAYLOAD_INVALID',
          statusCode: 400
        });
    }
  };
}

module.exports = { createAITaskHandler };
