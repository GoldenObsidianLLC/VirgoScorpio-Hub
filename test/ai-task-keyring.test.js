'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { getAITaskPayloadCipherOptions } = require('../packages/security/src/ai-task-keyring');

test('AI task keyring configuration defaults to the existing legacy key contract', () => {
  const result = getAITaskPayloadCipherOptions({ VIRGOSCORPIO_HUB_AI_QUEUE_ENCRYPTION_KEY: 'secret' });
  assert.deepEqual(result, { encryptionKey: 'secret', encryptionKeyId: 'legacy', legacyKeyId: 'legacy', decryptionKeys: {} });
});

test('AI task keyring configuration parses bounded previous keys without exposing key material', () => {
  const result = getAITaskPayloadCipherOptions({
    VIRGOSCORPIO_HUB_AI_QUEUE_ENCRYPTION_KEY: 'active',
    VIRGOSCORPIO_HUB_AI_QUEUE_ENCRYPTION_KEY_ID: '2026-12',
    VIRGOSCORPIO_HUB_AI_QUEUE_LEGACY_KEY_ID: 'legacy',
    VIRGOSCORPIO_HUB_AI_QUEUE_ENCRYPTION_KEYRING: JSON.stringify({ legacy: 'old-secret' })
  });
  assert.equal(result.encryptionKeyId, '2026-12');
  assert.deepEqual(Object.keys(result.decryptionKeys), ['legacy']);
});

test('AI task keyring configuration fails closed on malformed or unsafe key maps', () => {
  assert.throws(() => getAITaskPayloadCipherOptions({ VIRGOSCORPIO_HUB_AI_QUEUE_ENCRYPTION_KEYRING: '{' }), { code: 'ERR_VIRGOSCORPIO_HUB_AI_QUEUE_KEY_INVALID' });
  assert.throws(() => getAITaskPayloadCipherOptions({ VIRGOSCORPIO_HUB_AI_QUEUE_ENCRYPTION_KEYRING: JSON.stringify({ '../bad': 'secret' }) }), { code: 'ERR_VIRGOSCORPIO_HUB_AI_QUEUE_KEY_INVALID' });
});
