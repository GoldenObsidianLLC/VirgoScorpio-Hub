'use strict';

function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[middle - 1] + sorted[middle]) / 2
    : sorted[middle];
}

function summarizeMeasurements(iterations) {
  const measurements = iterations.filter(iteration => iteration.mode === 'measurement');
  const elapsed = measurements
    .map(iteration => iteration.elapsedMs)
    .filter(value => Number.isFinite(value) && value >= 0);
  const statuses = [...new Set(measurements.map(iteration => iteration.status))].sort();
  const findingCounts = [...new Set(measurements.map(iteration => iteration.findingsCount))].sort((a, b) => a - b);
  const coverageStates = [...new Set(measurements.map(iteration => iteration.coverageComplete))].sort();
  const sourceRevisions = [...new Set(measurements.map(iteration => iteration.sourceRevision || null))].sort();
  const sourceRevisionKnown = sourceRevisions.length === 1 && sourceRevisions[0] !== null;

  return {
    sampleCount: elapsed.length,
    elapsedMs: {
      min: elapsed.length ? Math.min(...elapsed) : null,
      median: median(elapsed),
      max: elapsed.length ? Math.max(...elapsed) : null
    },
    statusValues: statuses,
    findingCountValues: findingCounts,
    coverageCompleteValues: coverageStates,
    sourceRevisionCount: sourceRevisions.length,
    sourceRevisionKnown,
    stable: measurements.length > 0
      && elapsed.length === measurements.length
      && statuses.length === 1
      && findingCounts.length === 1
      && coverageStates.length === 1
      && sourceRevisionKnown
  };
}

module.exports = { median, summarizeMeasurements };
