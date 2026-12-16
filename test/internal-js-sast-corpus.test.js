'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { RULES, analyzeSource } = require('../scripts/security/sast-scan');
const fixtures = require('./fixtures/internal-sast-fixture-corpus');

test('synthetic SAST corpus reports per-rule fixture precision and recall without claiming field accuracy', t => {
  assert.equal(fixtures.length, 20, 'the labeled corpus size is intentionally fixed and reviewable');
  const ruleIds = RULES.map(rule => rule.id).sort();
  const metrics = new Map(ruleIds.map(ruleId => [ruleId, {
    truePositive: 0,
    falsePositive: 0,
    falseNegative: 0,
    trueNegative: 0,
    expectedPositive: 0,
    expectedNegative: 0
  }]));

  for (const fixture of fixtures) {
    assert.ok(fixture.id && fixture.filePath && typeof fixture.source === 'string', 'fixture metadata is complete');
    const expected = [...fixture.expectedRuleIds].sort();
    for (const ruleId of expected) assert.ok(metrics.has(ruleId), fixture.id + ' references a declared rule');

    const result = analyzeSource(fixture.source, fixture.filePath);
    assert.equal(result.complete, true, fixture.id + ' must be fully analyzed');
    const actual = [...new Set(result.findings.map(finding => finding.ruleId))].sort();
    assert.deepEqual(actual, expected, fixture.id + ' must match its labeled finding set');

    for (const ruleId of ruleIds) {
      const metric = metrics.get(ruleId);
      const expectedPositive = expected.includes(ruleId);
      const actualPositive = actual.includes(ruleId);
      if (expectedPositive) metric.expectedPositive += 1;
      else metric.expectedNegative += 1;

      if (expectedPositive && actualPositive) metric.truePositive += 1;
      else if (!expectedPositive && actualPositive) metric.falsePositive += 1;
      else if (expectedPositive && !actualPositive) metric.falseNegative += 1;
      else metric.trueNegative += 1;
    }
  }

  for (const [ruleId, metric] of metrics) {
    assert.ok(metric.expectedPositive >= 2, ruleId + ' needs at least two positive fixtures');
    assert.ok(metric.expectedNegative >= 2, ruleId + ' needs at least two negative controls');
    const precision = metric.truePositive / (metric.truePositive + metric.falsePositive);
    const recall = metric.truePositive / (metric.truePositive + metric.falseNegative);
    const specificity = metric.trueNegative / (metric.trueNegative + metric.falsePositive);
    t.diagnostic(
      ruleId + ': fixtures=' + (metric.expectedPositive + metric.expectedNegative) +
      ', TP=' + metric.truePositive +
      ', FP=' + metric.falsePositive +
      ', FN=' + metric.falseNegative +
      ', TN=' + metric.trueNegative +
      ', synthetic precision=' + (precision * 100).toFixed(1) + '%' +
      ', synthetic recall=' + (recall * 100).toFixed(1) + '%' +
      ', synthetic specificity=' + (specificity * 100).toFixed(1) + '%'
    );
    assert.equal(metric.falsePositive, 0, ruleId + ' synthetic false-positive count');
    assert.equal(metric.falseNegative, 0, ruleId + ' synthetic false-negative count');
  }

  t.diagnostic(
    'Corpus boundary: 20 hand-labeled synthetic snippets across five rules; these fixture metrics are not production precision/recall, prevalence estimates, or evidence that unmodeled syntax and flows are covered.'
  );
});
