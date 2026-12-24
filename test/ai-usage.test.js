'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  normalizeAIUsageMetadata,
  normalizeAIProviderUsageEvent,
  notifyAIProviderUsage
} = require('../packages/ai/src/usage');

test('AI usage metadata preserves only provider-reported safe integer counts', () => {
  assert.deepEqual(normalizeAIUsageMetadata({
    inputTokens: 12,
    outputTokens: 7,
    totalTokens: 19,
    cachedInputTokens: 3,
    reasoningTokens: 2,
    toolUseTokens: 0,
    rawResponse: 'must-not-leak'
  }), {
    inputTokens: 12,
    outputTokens: 7,
    totalTokens: 19,
    cachedInputTokens: 3,
    reasoningTokens: 2,
    toolUseTokens: 0
  });
  assert.deepEqual(normalizeAIUsageMetadata({ inputTokens: 0 }), {
    inputTokens: 0,
    outputTokens: null,
    totalTokens: null
  });
  assert.equal(normalizeAIUsageMetadata({ inputTokens: '12', outputTokens: -1 }), null);
  assert.equal(normalizeAIUsageMetadata({ inputTokens: Number.MAX_SAFE_INTEGER + 1 }), null);
  assert.equal(normalizeAIUsageMetadata(null), null);
});

test('AI provider usage events require bounded provider/model identifiers and never infer total tokens', () => {
  const event = normalizeAIProviderUsageEvent({
    provider: 'openai-compatible',
    model: 'deployment/model-v1',
    profileId: 'primary-prod',
    protocol: 'openai-responses',
    usage: { inputTokens: 10, outputTokens: 4 }
  });
  assert.deepEqual(event, {
    provider: 'openai-compatible',
    model: 'deployment/model-v1',
    profileId: 'primary-prod',
    protocol: 'openai-responses',
    usage: { inputTokens: 10, outputTokens: 4, totalTokens: null }
  });
  assert.equal(event.usage.totalTokens, null);
  assert.equal(normalizeAIProviderUsageEvent({
    provider: 'provider' + String.fromCharCode(10) + 'forged',
    model: 'model-v1',
    usage: { inputTokens: 1 }
  }), null);
  assert.equal(normalizeAIProviderUsageEvent({
    provider: 'provider',
    model: 'x'.repeat(129),
    usage: { inputTokens: 1 }
  }), null);
  assert.equal(normalizeAIProviderUsageEvent({
    provider: 'provider',
    model: 'model',
    usage: { inputTokens: null, outputTokens: null, totalTokens: null }
  }), null);
});

test('AI usage notification isolates callback failures and never forwards raw provider metadata', () => {
  let captured = null;
  const reported = notifyAIProviderUsage(event => { captured = event; }, {
    provider: 'mock',
    model: 'mock-v1',
    usage: { inputTokens: 2, outputTokens: 3, totalTokens: 5, raw: 'secret' },
    rawResponse: 'secret'
  });
  assert.equal(reported, true);
  assert.deepEqual(captured, {
    provider: 'mock',
    model: 'mock-v1',
    usage: { inputTokens: 2, outputTokens: 3, totalTokens: 5 }
  });
  assert.equal(JSON.stringify(captured).includes('secret'), false);
  assert.equal(notifyAIProviderUsage(() => { throw new Error('observer failed'); }, {
    provider: 'mock', model: 'mock-v1', usage: { inputTokens: 1 }
  }), false);
  assert.equal(notifyAIProviderUsage(null, {
    provider: 'mock', model: 'mock-v1', usage: { inputTokens: 1 }
  }), false);
});
