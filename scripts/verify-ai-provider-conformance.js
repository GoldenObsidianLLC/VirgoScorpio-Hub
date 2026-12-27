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
const ADAPTER_ID_PATTERN = /^[a-z][a-z0-9-]{0,63}$/;

function splitMarkdownTableRow(line, context) {
  const value = String(line).trim();
  if (!value.startsWith('|') || !value.endsWith('|')) {
    throw new Error(`AI provider conformance matrix has a malformed ${context} row.`);
  }

  return value.slice(1, -1).split('|').map(cell => cell.trim());
}

function parseAdapterMatrix(markdown) {
  if (typeof markdown !== 'string') {
    throw new TypeError('AI provider conformance Markdown must be a string.');
  }

  const lines = markdown.split(/\r?\n/);
  const headingIndex = lines.findIndex(line => line.trim() === MATRIX_HEADING);
  if (headingIndex < 0) {
    throw new Error(`AI provider conformance matrix is missing the "${MATRIX_HEADING}" section.`);
  }

  let index = headingIndex + 1;
  while (index < lines.length && lines[index].trim() === '') index += 1;
  if (index >= lines.length) {
    throw new Error('AI provider conformance matrix is missing its table header.');
  }

  const headers = splitMarkdownTableRow(lines[index], 'header');
  if (headers.length !== MATRIX_COLUMNS.length ||
      headers.some((header, column) => header !== MATRIX_COLUMNS[column])) {
    throw new Error(
      `AI provider conformance matrix header must be: ${MATRIX_COLUMNS.join(' | ')}.`
    );
  }

  index += 1;
  if (index >= lines.length) {
    throw new Error('AI provider conformance matrix is missing its table separator.');
  }

  const separator = splitMarkdownTableRow(lines[index], 'separator');
  if (separator.length !== MATRIX_COLUMNS.length ||
      separator.some(cell => !/^:?-{3,}:?$/.test(cell))) {
    throw new Error('AI provider conformance matrix has an invalid table separator.');
  }

  index += 1;
  const rows = [];
  while (index < lines.length && lines[index].trim().startsWith('|')) {
    const cells = splitMarkdownTableRow(lines[index], 'data');
    if (cells.length !== MATRIX_COLUMNS.length) {
      throw new Error(
        `AI provider conformance matrix row ${rows.length + 1} has ${cells.length} columns; expected ${MATRIX_COLUMNS.length}.`
      );
    }

    const adapterCell = cells[0];
    const adapterMatch = adapterCell.match(/^`([a-z][a-z0-9-]{0,63})`$/);
    if (!adapterMatch || !ADAPTER_ID_PATTERN.test(adapterMatch[1])) {
      throw new Error(
        `AI provider conformance matrix row ${rows.length + 1} must declare an exact backtick-quoted adapter ID.`
      );
    }

    rows.push(Object.freeze({ id: adapterMatch[1], cells: Object.freeze(cells) }));
    index += 1;
  }

  if (rows.length === 0) {
    throw new Error('AI provider conformance matrix must document at least one external adapter.');
  }

  return rows;
}

function assertAdapterMatrixCoverage(markdown, adapterDescriptors) {
  if (!Array.isArray(adapterDescriptors)) {
    throw new TypeError('AI provider adapter descriptors must be an array.');
  }

  const registeredIds = adapterDescriptors
    .filter(adapter => adapter && adapter.id !== 'mock')
    .map(adapter => adapter?.id);

  if (registeredIds.some(id => typeof id !== 'string' || !ADAPTER_ID_PATTERN.test(id))) {
    throw new Error('AI provider registry contains an invalid adapter ID.');
  }

  const duplicateRegistered = registeredIds.filter((id, index) => registeredIds.indexOf(id) !== index);
  if (duplicateRegistered.length > 0) {
    throw new Error(`AI provider registry contains duplicate adapter IDs: ${[...new Set(duplicateRegistered)].join(', ')}.`);
  }

  const rows = parseAdapterMatrix(markdown);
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
    throw new Error(`AI provider conformance matrix is out of sync with the adapter registry (${problems.join('; ')}).`);
  }

  return Object.freeze({
    adapterCount: registeredIds.length,
    adapterIds: Object.freeze([...registeredIds].sort())
  });
}

function verifyAIProviderConformance({
  root = path.resolve(__dirname, '..'),
  adapters = listAIProviderAdapters()
} = {}) {
  const matrixPath = path.join(root, 'docs', 'AI-PROVIDER-CONFORMANCE.md');
  const markdown = fs.readFileSync(matrixPath, 'utf8');
  return assertAdapterMatrixCoverage(markdown, adapters);
}

if (require.main === module) {
  try {
    const result = verifyAIProviderConformance();
    console.log(`AI provider conformance matrix is synchronized (${result.adapterCount} external adapters).`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = {
  parseAdapterMatrix,
  assertAdapterMatrixCoverage,
  verifyAIProviderConformance
};
