'use strict';

const KEY_ID_PATTERN = /^[A-Za-z0-9._-]{1,32}$/;

function getAITaskPayloadCipherOptions(env = process.env) {
  const encryptionKey = env.VIRGOSCORPIO_HUB_AI_QUEUE_ENCRYPTION_KEY;
  const encryptionKeyId = env.VIRGOSCORPIO_HUB_AI_QUEUE_ENCRYPTION_KEY_ID || 'legacy';
  const legacyKeyId = env.VIRGOSCORPIO_HUB_AI_QUEUE_LEGACY_KEY_ID || 'legacy';
  let decryptionKeys = {};
  const rawKeyring = env.VIRGOSCORPIO_HUB_AI_QUEUE_ENCRYPTION_KEYRING;
  if (rawKeyring) {
    try { decryptionKeys = JSON.parse(rawKeyring); }
    catch { throw Object.assign(new Error('AI task encryption keyring must be valid JSON.'), { code: 'ERR_VIRGOSCORPIO_HUB_AI_QUEUE_KEY_INVALID' }); }
  }
  if (!decryptionKeys || typeof decryptionKeys !== 'object' || Array.isArray(decryptionKeys) ||
      Object.getPrototypeOf(decryptionKeys) !== Object.prototype || Object.keys(decryptionKeys).length > 7 ||
      Object.keys(decryptionKeys).some(id => !KEY_ID_PATTERN.test(id))) {
    throw Object.assign(new Error('AI task encryption keyring must be a plain map of at most seven safe key IDs.'), { code: 'ERR_VIRGOSCORPIO_HUB_AI_QUEUE_KEY_INVALID' });
  }
  return { encryptionKey, encryptionKeyId, legacyKeyId, decryptionKeys };
}

module.exports = { getAITaskPayloadCipherOptions };
