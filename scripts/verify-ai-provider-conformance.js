'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { listAIProviderAdapters } = require('../packages/ai/src/provider-factory');

const MATRIX_HEADING = '## Implemented adapter matrix';
const MATRIX_COLUMNS = Object.freeze([
  'Adapter ID',
  'Adapter / protocol',
  'Request path',
  'Authentication',
  'Enforced output bound',
  'Usage normalization',
  'Streaming'
]);
const CAPABILITY_MATRIX_HEADING = '## Registered adapter capability matrix';
const CAPABILITY_MATRIX_COLUMNS = Object.freeze([
  'Adapter ID',
  'JSON Schema',
  'Responses strict member',
  'Streaming',
  'JSON Schema streaming',
  'Tools',
  'Images',
  'Cancellation',
  'Provider usage normalization'
]);
const CAPABILITY_FIELDS = Object.freeze([
  Object.freeze({ header: 'JSON Schema', source: 'capabilities', key: 'jsonSchema' }),
  Object.freeze({ header: 'Responses strict member', source: 'capabilities', key: 'responsesStrict', optional: true }),
  Object.freeze({ header: 'Streaming', source: 'capabilities', key: 'streaming' }),
  Object.freeze({ header: 'JSON Schema streaming', source: 'capabilities', key: 'jsonSchemaStreaming', optional: true }),
  Object.freeze({ header: 'Tools', source: 'capabilities', key: 'tools' }),
  Object.freeze({ header: 'Images', source: 'capabilities', key: 'images' }),
  Object.freeze({ header: 'Cancellation', source: 'capabilities', key: 'cancellation' }),
  Object.freeze({ header: 'Provider usage normalization', source: 'metadataCapabilities', key: 'usage' })
]);
const ADAPTER_ID_PATTERN = /^[a-z][a-z0-9-]{0,63}$/;

function splitMarkdownTableRow(line, context, matrixName) {
  const value = String(line).trim();
  if (!value.startsWith('|') || !value.endsWith('|')) {
    throw new Error(`${matrixName} has a malformed ${context} row.`);
  }

  return value.slice(1, -1).split('|').map(cell => cell.trim());
}

/**
 * Parse one deliberately constrained Markdown table.
 * Keep the structural rules shared by the protocol and capability matrices.
 */
function parseMarkdownMatrix(markdown, { heading, columns, matrixName } = {}) {
  if (typeof markdown !== 'string') {
    throw new TypeError('AI provider conformance Markdown must be a string.');
  }

  const lines = markdown.split(/\r?\n/);
  const headingIndex = lines.findIndex(line => line.trim() === heading);
  if (headingIndex < 0) {
    throw new Error(`${matrixName} is missing the "${heading}" section.`);
  }

  let index = headingIndex + 1;
  while (index < lines.length && lines[index].trim() === '') index += 1;
  if (index >= lines.length) {
    throw new Error(`${matrixName} is missing its table header.`);
  }

  const headers = splitMarkdownTableRow(lines[index], 'header', matrixName);
  if (headers.length !== columns.length ||
      headers.some((header, column) => header !== columns[column])) {
    throw new Error(
      `${matrixName} header must be: ${columns.join(' | ')}.`
    );
  }

  index += 1;
  if (index >= lines.length) {
    throw new Error(`${matrixName} is missing its table separator.`);
  }

  const separator = splitMarkdownTableRow(lines[index], 'separator', matrixName);
  if (separator.length !== columns.length ||
      separator.some(cell => !/^:?-{3,}:?$/.test(cell))) {
    throw new Error(`${matrixName} has an invalid table separator.`);
  }

  index += 1;
  const rows = [];
  while (index < lines.length && lines[index].trim().startsWith('|')) {
    const cells = splitMarkdownTableRow(lines[index], 'data', matrixName);
    if (cells.length !== columns.length) {
      throw new Error(
        `${matrixName} row ${rows.length + 1} has ${cells.length} columns; expected ${columns.length}.`
      );
    }

    const adapterMatch = cells[0].match(/^`([a-z][a-z0-9-]{0,63})`$/);
    if (!adapterMatch || !ADAPTER_ID_PATTERN.test(adapterMatch[1])) {
      throw new Error(
        `${matrixName} row ${rows.length + 1} must declare an exact backtick-quoted adapter ID.`
      );
    }

    rows.push(Object.freeze({ id: adapterMatch[1], cells: Object.freeze(cells) }));
    index += 1;
  }

  if (rows.length === 0) {
    throw new Error(`${matrixName} must document at least one external adapter.`);
  }

  return rows;
}

function parseAdapterMatrix(markdown) {
  return parseMarkdownMatrix(markdown, {
    heading: MATRIX_HEADING,
    columns: MATRIX_COLUMNS,
    matrixName: 'AI provider conformance matrix'
  });
}

function parseCapabilityMatrix(markdown) {
  return parseMarkdownMatrix(markdown, {
    heading: CAPABILITY_MATRIX_HEADING,
    columns: CAPABILITY_MATRIX_COLUMNS,
    matrixName: 'AI provider capability matrix'
  });
}

function getExternalAdapters(adapterDescriptors) {
  if (!Array.isArray(adapterDescriptors)) {
    throw new TypeError('AI provider adapter descriptors must be an array.');
  }

  const externalAdapters = adapterDescriptors.filter(adapter => adapter && adapter.id !== 'mock');
  const registeredIds = externalAdapters.map(adapter => adapter?.id);

  if (registeredIds.some(id => typeof id !== 'string' || !ADAPTER_ID_PATTERN.test(id))) {
    throw new Error('AI provider registry contains an invalid adapter ID.');
  }

  const duplicateRegistered = registeredIds.filter((id, index) => registeredIds.indexOf(id) !== index);
  if (duplicateRegistered.length > 0) {
    throw new Error(`AI provider registry contains duplicate adapter IDs: ${[...new Set(duplicateRegistered)].join(', ')}.`);
  }

  return externalAdapters;
}

function assertAdapterIdCoverage(rows, externalAdapters, matrixName) {
  const registeredIds = externalAdapters.map(adapter => adapter.id);
  const documentedIds = rows.map(row => row.id);
  const duplicateDocumented = documentedIds.filter((id, index) => documentedIds.indexOf(id) !== index);
  const registered = new Set(registeredIds);
  const documented = new Set(documentedIds);
  const missing = registeredIds.filter(id => !documented.has(id));
  const unknown = documentedIds.filter(id => !registered.has(id));
  const problems = [];

  if (duplicateDocumented.length > 0) {
    problems.push(`duplicate documented IDs: ${[...new Set(duplicateDocumented)].join(', ')}`);
  }
  if (missing.length > 0) problems.push(`missing registered IDs: ${missing.join(', ')}`);
  if (unknown.length > 0) problems.push(`unregistered documented IDs: ${[...new Set(unknown)].join(', ')}`);

  if (problems.length > 0) {
    throw new Error(`${matrixName} is out of sync with the adapter registry (${problems.join('; ')}).`);
  }

  return Object.freeze({
    adapterCount: registeredIds.length,
    adapterIds: Object.freeze([...registeredIds].sort())
  });
}

function assertAdapterMatrixCoverage(markdown, adapterDescriptors) {
  const externalAdapters = getExternalAdapters(adapterDescriptors);
  const rows = parseAdapterMatrix(markdown);
  return assertAdapterIdCoverage(rows, externalAdapters, 'AI provider conformance matrix');
}

function normalizeRegistryCapability(adapter, field) {
  const source = adapter?.[field.source];
  if (!source || typeof source !== 'object' || Array.isArray(source)) {
    throw new Error(`AI provider adapter "${adapter?.id || 'unknown'}" is missing its ${field.source} descriptor.`);
  }

  if (field.optional && !Object.hasOwn(source, field.key)) return 'not-declared';
  if (!Object.hasOwn(source, field.key)) {
    throw new Error(`AI provider adapter "${adapter.id}" is missing required capability "${field.key}".`);
  }

  const value = source[field.key];
  if (typeof value === 'boolean') return String(value);

  // These string states are intentionally part of the versioned registry contract.
  if (['jsonSchema', 'responsesStrict'].includes(field.key) && value === 'endpoint-dependent') return value;
  if (field.key === 'jsonSchema' && value === 'configured') return value;
  if (field.key === 'streaming' && value === 'endpoint-dependent') return value;

  throw new Error(`AI provider adapter "${adapter.id}" has an invalid ${field.source}.${field.key} capability value.`);
}

function assertAdapterCapabilityCoverage(markdown, adapterDescriptors) {
  const externalAdapters = getExternalAdapters(adapterDescriptors);
  const rows = parseCapabilityMatrix(markdown);
  const coverage = assertAdapterIdCoverage(rows, externalAdapters, 'AI provider capability matrix');
  const adaptersById = new Map(externalAdapters.map(adapter => [adapter.id, adapter]));
  const mismatches = [];

  for (const row of rows) {
    const adapter = adaptersById.get(row.id);
    for (let index = 0; index < CAPABILITY_FIELDS.length; index += 1) {
      const field = CAPABILITY_FIELDS[index];
      const documented = row.cells[index + 1];
      const declared = normalizeRegistryCapability(adapter, field);
      if (documented !== declared) {
        mismatches.push(`${row.id} ${field.header}: documented "${documented}", registry declares "${declared}"`);
      }
    }
  }

  if (mismatches.length > 0) {
    throw new Error(`AI provider capability matrix disagrees with the adapter registry (${mismatches.join('; ')}).`);
  }

  return Object.freeze({
    capabilityCount: coverage.adapterCount,
    adapterIds: coverage.adapterIds
  });
}

function verifyAIProviderConformance({
  root = path.resolve(__dirname, '..'),
  adapters = listAIProviderAdapters()
} = {}) {
  const matrixPath = path.join(root, 'docs', 'AI-PROVIDER-CONFORMANCE.md');
  const markdown = fs.readFileSync(matrixPath, 'utf8');
  const protocolCoverage = assertAdapterMatrixCoverage(markdown, adapters);
  const capabilityCoverage = assertAdapterCapabilityCoverage(markdown, adapters);
  return Object.freeze({
    adapterCount: protocolCoverage.adapterCount,
    capabilityCount: capabilityCoverage.capabilityCount,
    adapterIds: protocolCoverage.adapterIds
  });
}

if (require.main === module) {
  try {
    const result = verifyAIProviderConformance();
    console.log(
      `AI provider conformance is synchronized (${result.adapterCount} external adapters; ${result.capabilityCount} capability rows).`
    );
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = {
  parseAdapterMatrix,
  parseCapabilityMatrix,
  assertAdapterMatrixCoverage,
  assertAdapterCapabilityCoverage,
  verifyAIProviderConformance
};
