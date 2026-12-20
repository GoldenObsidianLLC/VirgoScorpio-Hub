'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createAITaskRequestFingerprint,
  canonicalizeJson,
  MAX_PAYLOAD_BYTES
} = require('../packages/security/src/ai-task-request-fingerprint');

test('AI request fingerprints are stable across object insertion order', () => {
  const first = createAITaskRequestFingerprint({
    taskType: 'page_draft',
    inputChars: 42,
    payload: { prompt: 'draft', options: { tone: 'calm', locale: 'en' } }
  });
  const reordered = createAITaskRequestFingerprint({
    taskType: 'page_draft',
    inputChars: 42,
    payload: { options: { locale: 'en', tone: 'calm' }, prompt: 'draft' }
  });

  assert.match(first, /^[a-f0-9]{64}$/);
  assert.equal(first, reordered);
});

test('AI request fingerprints bind task type, input accounting, and payload', () => {
  const baseline = createAITaskRequestFingerprint({
    taskType: 'page_draft', inputChars: 42, payload: { prompt: 'draft' }
  });
  assert.notEqual(baseline, createAITaskRequestFingerprint({
    taskType: 'content_assist', inputChars: 42, payload: { prompt: 'draft' }
  }));
  assert.notEqual(baseline, createAITaskRequestFingerprint({
    taskType: 'page_draft', inputChars: 43, payload: { prompt: 'draft' }
  }));
  assert.notEqual(baseline, createAITaskRequestFingerprint({
    taskType: 'page_draft', inputChars: 42, payload: { prompt: 'different' }
  }));
});

test('canonical JSON sorts nested keys and preserves array order', () => {
  assert.equal(
    canonicalizeJson({ z: 1, a: { y: true, b: null }, list: ['x', 'y'] }),
    '{"a":{"b":null,"y":true},"list":["x","y"],"z":1}'
  );
  assert.notEqual(
    canonicalizeJson({ list: ['x', 'y'] }),
    canonicalizeJson({ list: ['y', 'x'] })
  );
});

test('AI request fingerprint rejects non-JSON values and unsafe object shapes', () => {
  const circular = {};
  circular.self = circular;
  const withGetter = Object.defineProperty({}, 'prompt', {
    enumerable: true, get() { throw new Error('must not invoke getter'); }
  });
  const arrayWithGetter = [];
  Object.defineProperty(arrayWithGetter, 0, {
    enumerable: true, get() { throw new Error('must not invoke array getter'); }
  });
  const arrayWithCustomProperty = [];
  arrayWithCustomProperty.extra = 'not JSON';

  for (const payload of [
    null, [], { value: undefined }, { value: Number.NaN }, circular, withGetter,
    { value: arrayWithGetter }, { value: arrayWithCustomProperty }, { value: new Array(2) },
    new Date('2026-01-01T00:00:00.000Z')
  ]) {
    assert.throws(() => createAITaskRequestFingerprint({
      taskType: 'page_draft', inputChars: 1, payload
    }), error => error.code === 'ERR_VIRGOSCORPIO_HUB_AI_REQUEST_FINGERPRINT_INVALID');
  }
});

test('AI request fingerprint enforces the durable payload size and input contract', () => {
  assert.throws(() => createAITaskRequestFingerprint({
    taskType: 'page_draft', inputChars: 1,
    payload: { prompt: 'x'.repeat(MAX_PAYLOAD_BYTES + 1) }
  }), /128 KiB/);
  assert.throws(() => createAITaskRequestFingerprint({
    taskType: 'unsupported', inputChars: 1, payload: {}
  }), /taskType/);
  assert.throws(() => createAITaskRequestFingerprint({
    taskType: 'page_draft', inputChars: -1, payload: {}
  }), /inputChars/);
});
