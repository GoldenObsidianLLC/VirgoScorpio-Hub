'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { median, summarizeMeasurements } = require('../scripts/security/sast-diagnostics-metrics');

test('median sorts samples and handles odd/even counts', () => {
  assert.equal(median([9, 1, 5]), 5);
  assert.equal(median([8, 2, 4, 6]), 5);
  assert.equal(median([]), null);
});

test('summarizes three measured scans and excludes the warm-up pass', () => {
  const result = summarizeMeasurements([
    { mode: 'warmup', elapsedMs: 900, status: 'CLEAN', findingsCount: 0, coverageComplete: true, sourceRevision: 'abc' },
    { mode: 'measurement', elapsedMs: 420, status: 'CLEAN', findingsCount: 0, coverageComplete: true, sourceRevision: 'abc' },
    { mode: 'measurement', elapsedMs: 380, status: 'CLEAN', findingsCount: 0, coverageComplete: true, sourceRevision: 'abc' },
    { mode: 'measurement', elapsedMs: 400, status: 'CLEAN', findingsCount: 0, coverageComplete: true, sourceRevision: 'abc' }
  ]);

  assert.deepEqual(result, {
    sampleCount: 3,
    elapsedMs: { min: 380, median: 400, max: 420 },
    statusValues: ['CLEAN'],
    findingCountValues: [0],
    coverageCompleteValues: [true],
    sourceRevisionCount: 1,
    sourceRevisionKnown: true,
    stable: true
  });
});

test('reports inconsistent scan results without hiding their variation', () => {
  const result = summarizeMeasurements([
    { mode: 'measurement', elapsedMs: 10, status: 'CLEAN', findingsCount: 0, coverageComplete: true, sourceRevision: 'abc' },
    { mode: 'measurement', elapsedMs: 12, status: 'PARTIAL', findingsCount: 1, coverageComplete: false, sourceRevision: 'def' }
  ]);

  assert.equal(result.stable, false);
  assert.equal(result.sourceRevisionKnown, false);
  assert.deepEqual(result.statusValues, ['CLEAN', 'PARTIAL']);
  assert.deepEqual(result.findingCountValues, [0, 1]);
  assert.deepEqual(result.coverageCompleteValues, [false, true]);
  assert.equal(result.sourceRevisionCount, 2);
});

test('does not claim stability when the source revision is unavailable', () => {
  const result = summarizeMeasurements([
    { mode: 'measurement', elapsedMs: 10, status: 'CLEAN', findingsCount: 0, coverageComplete: true },
    { mode: 'measurement', elapsedMs: 11, status: 'CLEAN', findingsCount: 0, coverageComplete: true }
  ]);

  assert.equal(result.sourceRevisionKnown, false);
  assert.equal(result.stable, false);
});

test('returns a non-stable empty summary when no measured samples exist', () => {
  const result = summarizeMeasurements([
    { mode: 'warmup', elapsedMs: 10, status: 'CLEAN', findingsCount: 0, coverageComplete: true, sourceRevision: 'abc' }
  ]);

  assert.deepEqual(result, {
    sampleCount: 0,
    elapsedMs: { min: null, median: null, max: null },
    statusValues: [],
    findingCountValues: [],
    coverageCompleteValues: [],
    sourceRevisionCount: 0,
    sourceRevisionKnown: false,
    stable: false
  });
});
