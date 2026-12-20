'use strict';

const { createHash } = require('node:crypto');

const TASK_TYPES = new Set(['page_draft', 'content_assist', 'seo', 'translate']);
const MAX_PAYLOAD_BYTES = 128 * 1024;
const MAX_POSTGRES_INTEGER = 2_147_483_647;

function invalid(message) {
  return Object.assign(new TypeError(message), {
    code: 'ERR_VIRGOSCORPIO_HUB_AI_REQUEST_FINGERPRINT_INVALID'
  });
}

/**
 * Serialize JSON data deterministically without invoking getters or accepting
 * class instances, sparse arrays, cyclic references, or non-JSON values.
 */
function canonicalizeJson(value, path = '$', seen = new Set()) {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') {
    return JSON.stringify(value);
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw invalid(path + ' must not contain a non-finite number.');
    return JSON.stringify(value);
  }
  if (typeof value !== 'object') {
    throw invalid(path + ' contains a value that is not JSON serializable.');
  }
  if (seen.has(value)) throw invalid(path + ' must not contain circular references.');
  seen.add(value);

  try {
    if (Array.isArray(value)) {
      const parts = [];
      for (let index = 0; index < value.length; index += 1) {
        const descriptor = Object.getOwnPropertyDescriptor(value, index);
        if (!descriptor || !descriptor.enumerable || !Object.hasOwn(descriptor, 'value')) {
          throw invalid(path + ' must contain only dense arrays of enumerable data properties.');
        }
        parts.push(canonicalizeJson(descriptor.value, path + '[' + index + ']', seen));
      }
      const allowedKeys = new Set(['length', ...Array.from({ length: value.length }, (_, index) => String(index))]);
      if (Reflect.ownKeys(value).some(key => !allowedKeys.has(key))) {
        throw invalid(path + ' must not contain custom array properties.');
      }
      return '[' + parts.join(',') + ']';
    }

    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
      throw invalid(path + ' must contain only plain JSON objects.');
    }
    const keys = Reflect.ownKeys(value);
    if (keys.some(key => typeof key !== 'string')) {
      throw invalid(path + ' must not contain symbol properties.');
    }
    const orderedKeys = keys.sort();
    const entries = [];
    for (const key of orderedKeys) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor || !descriptor.enumerable || !Object.hasOwn(descriptor, 'value')) {
        throw invalid(path + '.' + key + ' must be an enumerable data property.');
      }
      entries.push(JSON.stringify(key) + ':' + canonicalizeJson(descriptor.value, path + '.' + key, seen));
    }
    return '{' + entries.join(',') + '}';
  } finally {
    seen.delete(value);
  }
}

/**
 * Produce a stable, content-only SHA-256 fingerprint for a normalized AI task.
 *
 * The versioned envelope binds task type and input character accounting to the
 * payload. The digest is safe to persist as metadata; the payload itself is not.
 */
function createAITaskRequestFingerprint({ taskType, inputChars, payload } = {}) {
  if (!TASK_TYPES.has(taskType)) throw invalid('taskType is not supported.');
  if (!Number.isSafeInteger(inputChars) || inputChars < 0 || inputChars > MAX_POSTGRES_INTEGER) {
    throw invalid('inputChars must be a non-negative PostgreSQL integer.');
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw invalid('payload must be a plain JSON object.');
  }

  const canonicalPayload = canonicalizeJson(payload);
  if (Buffer.byteLength(canonicalPayload, 'utf8') > MAX_PAYLOAD_BYTES) {
    throw invalid('payload exceeds the 128 KiB durable AI task limit.');
  }
  const canonicalRequest = '{"v":1,"taskType":' + JSON.stringify(taskType) +
    ',"inputChars":' + inputChars + ',"payload":' + canonicalPayload + '}';
  return createHash('sha256').update(canonicalRequest, 'utf8').digest('hex');
}

module.exports = { createAITaskRequestFingerprint, canonicalizeJson, MAX_PAYLOAD_BYTES };
