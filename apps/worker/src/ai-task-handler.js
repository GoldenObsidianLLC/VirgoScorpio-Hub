'use strict';

const { validateAITaskPayload } = require('../../../packages/ai/src/task-contracts');

function createAITaskHandler({ aiService = null, aiServices = null } = {}) {
  const services = aiServices instanceof Map ? aiServices : null;
  const validService = service => service &&
    ['generatePageDraft', 'assistContent', 'generateSeo', 'translate']
      .every(name => typeof service[name] === 'function');
  if ((!validService(aiService) && !services) ||
      (services && (services.size < 1 || [...services.values()].some(service => !validService(service))))) {
    throw new TypeError('AI task handler requires a valid default service or profile service map.');
  }

  return async function handleAITask({ task, payload, authorization, signal, onUsage } = {}) {
    if (!task || typeof task.taskType !== 'string' || !authorization ||
        authorization.siteId !== task.siteId?.toLowerCase() ||
        authorization.actorId !== task.actorId?.toLowerCase()) {
      throw Object.assign(new Error('AI task handler requires an authorized task context.'), {
        code: 'ERR_VIRGOSCORPIO_HUB_AI_TASK_AUTHORITY_INVALID',
        statusCode: 403
      });
    }
    const service = authorization.profileId && services
      ? services.get(authorization.profileId)
      : aiService;
    if (!validService(service)) {
      throw Object.assign(new Error('The authorized AI provider profile is not available.'), {
        code: 'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_INVALID',
        statusCode: 503
      });
    }
    const input = validateAITaskPayload(task.taskType, payload);
    const actor = task.actorId;
    switch (task.taskType) {
      case 'page_draft':
        return service.generatePageDraft({
          prompt: input.prompt, siteContext: input.siteContext, actor, signal, onUsage
        });
      case 'content_assist':
        return service.assistContent({
          text: input.text, operation: input.operation,
          tone: input.tone, actor, signal, onUsage
        });
      case 'seo':
        return service.generateSeo({ title: input.title, content: input.content, actor, signal, onUsage });
      case 'translate':
        return service.translate({
          text: input.text, targetLanguage: input.targetLanguage, actor, signal, onUsage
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
