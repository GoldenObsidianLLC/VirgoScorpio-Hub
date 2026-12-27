'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  assertAdapterMatrixCoverage,
  verifyAIProviderConformance
} = require('../scripts/verify-ai-provider-conformance');

const HEADERS = [
  'Adapter ID',
  'Adapter / protocol',
  'Request path',
  'Authentication',
  'Enforced output bound',
  'Usage normalization',
  'Streaming'
];

function makeMatrix(ids, { headers = HEADERS, section = true } = {}) {
  const lines = [];
  if (section) lines.push('## Implemented adapter matrix', '');
  lines.push(
    `| ${headers.join(' | ')} |`,
    `| ${headers.map(() => '---').join(' | ')} |`
  );

  for (const id of ids) {
    lines.push(
      `| \`${id}\` | Example protocol | POST /example | Bearer | max_tokens | Reported only | Not supported |`
    );
  }

  return lines.join('\n') + '\n';
}

test('repository AI provider conformance matrix documents every registered external adapter', () => {
  const result = verifyAIProviderConformance();
  assert.equal(result.adapterCount, 7);
  assert.deepEqual(result.adapterIds, [
    'anthropic',
    'bedrock-converse',
    'cohere',
    'gemini',
    'gemini-generate-content',
    'openai-compatible',
    'openai-responses'
  ]);
});

test('provider conformance matrix excludes the deterministic mock adapter', () => {
  const result = assertAdapterMatrixCoverage(
    makeMatrix(['alpha']),
    [{ id: 'mock' }, { id: 'alpha' }]
  );

  assert.equal(result.adapterCount, 1);
  assert.deepEqual(result.adapterIds, ['alpha']);
});

test('provider conformance matrix rejects a missing registered adapter', () => {
  assert.throws(
    () => assertAdapterMatrixCoverage(makeMatrix(['alpha']), [{ id: 'alpha' }, { id: 'beta' }]),
    /missing registered IDs: beta/
  );
});

test('provider conformance matrix rejects duplicate documented adapter IDs', () => {
  assert.throws(
    () => assertAdapterMatrixCoverage(makeMatrix(['alpha', 'alpha']), [{ id: 'alpha' }]),
    /duplicate documented IDs: alpha/
  );
});

test('provider conformance matrix rejects IDs that are not registered', () => {
  assert.throws(
    () => assertAdapterMatrixCoverage(makeMatrix(['alpha', 'gamma']), [{ id: 'alpha' }]),
    /unregistered documented IDs: gamma/
  );
});

test('provider conformance matrix rejects duplicate registry adapter IDs', () => {
  assert.throws(
    () => assertAdapterMatrixCoverage(makeMatrix(['alpha']), [{ id: 'alpha' }, { id: 'alpha' }]),
    /registry contains duplicate adapter IDs: alpha/
  );
});

test('provider conformance matrix rejects a missing or malformed section header', () => {
  assert.throws(
    () => assertAdapterMatrixCoverage(makeMatrix(['alpha'], { section: false }), [{ id: 'alpha' }]),
    /missing the "## Implemented adapter matrix" section/
  );

  const malformed = makeMatrix(['alpha'], {
    headers: ['Wrong ID', ...HEADERS.slice(1)]
  });
  assert.throws(
    () => assertAdapterMatrixCoverage(malformed, [{ id: 'alpha' }]),
    /header must be/
  );
});

test('provider conformance matrix requires exact backtick-quoted adapter IDs', () => {
  const malformed = makeMatrix(['alpha']).replace('| `alpha` |', '| alpha |');
  assert.throws(
    () => assertAdapterMatrixCoverage(malformed, [{ id: 'alpha' }]),
    /exact backtick-quoted adapter ID/
  );
});
