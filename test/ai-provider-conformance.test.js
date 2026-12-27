'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  assertAdapterMatrixCoverage,
  assertAdapterCapabilityCoverage,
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
const CAPABILITY_HEADERS = [
  'Adapter ID',
  'JSON Schema',
  'Responses strict member',
  'Streaming',
  'JSON Schema streaming',
  'Tools',
  'Images',
  'Cancellation',
  'Provider usage normalization'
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

function makeAdapter(id, {
  capabilities: overrides = {},
  usage = true,
  jsonSchemaStreaming
} = {}) {
  const capabilities = {
    jsonSchema: false,
    streaming: false,
    tools: false,
    images: false,
    cancellation: true,
    ...overrides
  };
  if (jsonSchemaStreaming !== undefined) {
    capabilities.jsonSchemaStreaming = jsonSchemaStreaming;
  }

  return {
    id,
    capabilities,
    metadataCapabilities: { usage }
  };
}

function makeCapabilityRow(adapter) {
  const capabilities = adapter.capabilities;
  return {
    id: adapter.id,
    values: [
      String(capabilities.jsonSchema),
      Object.hasOwn(capabilities, 'responsesStrict') ? String(capabilities.responsesStrict) : 'not-declared',
      String(capabilities.streaming),
      Object.hasOwn(capabilities, 'jsonSchemaStreaming')
        ? String(capabilities.jsonSchemaStreaming)
        : 'not-declared',
      String(capabilities.tools),
      String(capabilities.images),
      String(capabilities.cancellation),
      String(adapter.metadataCapabilities.usage)
    ]
  };
}

function makeCapabilityMatrix(rows, {
  headers = CAPABILITY_HEADERS,
  section = true
} = {}) {
  const lines = [];
  if (section) lines.push('## Registered adapter capability matrix', '');
  lines.push(
    `| ${headers.join(' | ')} |`,
    `| ${headers.map(() => '---').join(' | ')} |`
  );

  for (const row of rows) {
    lines.push(`| \`${row.id}\` | ${row.values.join(' | ')} |`);
  }

  return lines.join('\n') + '\n';
}

test('repository AI provider conformance documents every registered external adapter and capability', () => {
  const result = verifyAIProviderConformance();
  assert.equal(result.adapterCount, 7);
  assert.equal(result.capabilityCount, 7);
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

test('capability matrix exactly reflects registry declarations and excludes mock', () => {
  const adapter = makeAdapter('alpha', {
    capabilities: { jsonSchema: 'configured', streaming: 'endpoint-dependent' },
    jsonSchemaStreaming: false
  });
  const mock = makeAdapter('mock');
  const matrix = makeCapabilityMatrix([makeCapabilityRow(adapter)]);

  const result = assertAdapterCapabilityCoverage(matrix, [mock, adapter]);
  assert.equal(result.capabilityCount, 1);
  assert.deepEqual(result.adapterIds, ['alpha']);
});

test('capability matrix rejects missing, duplicate and unknown adapter IDs', () => {
  const alpha = makeAdapter('alpha');
  const beta = makeAdapter('beta');
  const alphaRow = makeCapabilityRow(alpha);

  assert.throws(
    () => assertAdapterCapabilityCoverage(makeCapabilityMatrix([alphaRow]), [alpha, beta]),
    /missing registered IDs: beta/
  );
  assert.throws(
    () => assertAdapterCapabilityCoverage(makeCapabilityMatrix([alphaRow, alphaRow]), [alpha]),
    /duplicate documented IDs: alpha/
  );
  assert.throws(
    () => assertAdapterCapabilityCoverage(makeCapabilityMatrix([
      alphaRow,
      { ...alphaRow, id: 'gamma' }
    ]), [alpha]),
    /unregistered documented IDs: gamma/
  );
});

test('capability matrix rejects JSON Schema and streaming declaration drift', () => {
  const adapter = makeAdapter('alpha', {
    capabilities: { jsonSchema: true, streaming: 'endpoint-dependent' }
  });
  const row = makeCapabilityRow(adapter);

  const schemaMismatch = { ...row, values: [...row.values] };
  schemaMismatch.values[0] = 'false';
  assert.throws(
    () => assertAdapterCapabilityCoverage(makeCapabilityMatrix([schemaMismatch]), [adapter]),
    /alpha JSON Schema: documented "false", registry declares "true"/
  );

  const streamingMismatch = { ...row, values: [...row.values] };
  streamingMismatch.values[2] = 'false';
  assert.throws(
    () => assertAdapterCapabilityCoverage(makeCapabilityMatrix([streamingMismatch]), [adapter]),
    /alpha Streaming: documented "false", registry declares "endpoint-dependent"/
  );
});

test('capability matrix explicitly distinguishes an undeclared JSON Schema streaming field', () => {
  const undeclared = makeAdapter('alpha');
  const undeclaredRow = makeCapabilityRow(undeclared);
  assert.equal(undeclaredRow.values[3], 'not-declared');
  assertAdapterCapabilityCoverage(makeCapabilityMatrix([undeclaredRow]), [undeclared]);

  const incorrectlyFalse = { ...undeclaredRow, values: [...undeclaredRow.values] };
  incorrectlyFalse.values[3] = 'false';
  assert.throws(
    () => assertAdapterCapabilityCoverage(makeCapabilityMatrix([incorrectlyFalse]), [undeclared]),
    /alpha JSON Schema streaming: documented "false", registry declares "not-declared"/
  );

  const explicitlyFalse = makeAdapter('alpha', { jsonSchemaStreaming: false });
  const explicitRow = makeCapabilityRow(explicitlyFalse);
  assert.equal(explicitRow.values[3], 'false');
  assertAdapterCapabilityCoverage(makeCapabilityMatrix([explicitRow]), [explicitlyFalse]);
});

test('capability matrix rejects tools, images, cancellation and usage-normalizer drift', () => {
  const adapter = makeAdapter('alpha', {
    capabilities: { tools: false, images: false, cancellation: true },
    usage: true
  });
  const mismatches = [
    ['tools', 4, 'true', /alpha Tools: documented "true", registry declares "false"/],
    ['images', 5, 'true', /alpha Images: documented "true", registry declares "false"/],
    ['cancellation', 6, 'false', /alpha Cancellation: documented "false", registry declares "true"/],
    ['usage', 7, 'false', /alpha Provider usage normalization: documented "false", registry declares "true"/]
  ];

  for (const [, index, value, expected] of mismatches) {
    const row = makeCapabilityRow(adapter);
    row.values[index] = value;
    assert.throws(
      () => assertAdapterCapabilityCoverage(makeCapabilityMatrix([row]), [adapter]),
      expected
    );
  }
});

test('capability matrix rejects missing and invalid registry capability declarations', () => {
  const missing = {
    id: 'alpha',
    capabilities: { streaming: false, tools: false, images: false, cancellation: true },
    metadataCapabilities: { usage: true }
  };
  assert.throws(
    () => assertAdapterCapabilityCoverage(
      makeCapabilityMatrix([{ id: 'alpha', values: ['false', 'not-declared', 'false', 'not-declared', 'false', 'false', 'true', 'true'] }]),
      [missing]
    ),
    /missing required capability "jsonSchema"/
  );

  const invalid = makeAdapter('alpha', { capabilities: { jsonSchema: 'sometimes' } });
  assert.throws(
    () => assertAdapterCapabilityCoverage(
      makeCapabilityMatrix([makeCapabilityRow(invalid)]),
      [invalid]
    ),
    /invalid capabilities.jsonSchema capability value/
  );
});


test('capability matrix checks the separate Responses strict member ceiling', () => {
  const adapter = makeAdapter('openai-responses', {
    capabilities: {
      jsonSchema: 'endpoint-dependent',
      responsesStrict: 'endpoint-dependent'
    }
  });
  const row = makeCapabilityRow(adapter);
  assert.equal(row.values[0], 'endpoint-dependent');
  assert.equal(row.values[1], 'endpoint-dependent');
  assertAdapterCapabilityCoverage(makeCapabilityMatrix([row]), [adapter]);

  const mismatch = { ...row, values: [...row.values] };
  mismatch.values[1] = 'true';
  assert.throws(
    () => assertAdapterCapabilityCoverage(makeCapabilityMatrix([mismatch]), [adapter]),
    /openai-responses Responses strict member: documented "true", registry declares "endpoint-dependent"/
  );
});

test('capability matrix rejects malformed or incomplete table structure', () => {
  const adapter = makeAdapter('alpha');
  const row = makeCapabilityRow(adapter);

  assert.throws(
    () => assertAdapterCapabilityCoverage(
      makeCapabilityMatrix([row], { section: false }),
      [adapter]
    ),
    /missing the "## Registered adapter capability matrix" section/
  );

  const malformedHeader = makeCapabilityMatrix([row], {
    headers: ['Wrong ID', ...CAPABILITY_HEADERS.slice(1)]
  });
  assert.throws(
    () => assertAdapterCapabilityCoverage(malformedHeader, [adapter]),
    /header must be/
  );

  const malformedRow = makeCapabilityMatrix([{ ...row, values: row.values.slice(0, -1) }]);
  assert.throws(
    () => assertAdapterCapabilityCoverage(malformedRow, [adapter]),
    /has 8 columns; expected 9/
  );
});
