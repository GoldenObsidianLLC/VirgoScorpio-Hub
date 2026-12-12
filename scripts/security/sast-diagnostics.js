#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { performance } = require('node:perf_hooks');
const { summarizeMeasurements } = require('./sast-diagnostics-metrics');
let scannerMetadata = {
  name: 'virgoscorpio-internal-js-sast',
  version: 'unavailable',
  rulesVersion: 'unavailable'
};

const RUN_ID = process.env.GITHUB_RUN_ID || `local-${process.pid}`;
const RUN_ATTEMPT = process.env.GITHUB_RUN_ATTEMPT || '1';
const OUTPUT_DIRECTORY = fs.mkdtempSync(path.join(
  process.env.RUNNER_TEMP || os.tmpdir(),
  `virgoscorpio-hub-sast-diagnostics-${RUN_ID}-${RUN_ATTEMPT}-`
));
const OUTPUT_PATH = path.join(OUTPUT_DIRECTORY, 'sast-diagnostics.json');
const ITERATIONS = 4;
const MAX_RECORDED_FINDINGS = 1000;

function roundMilliseconds(value) {
  return Number(value.toFixed(2));
}

function summarizeFindings(findings) {
  const byRule = {};
  const bySeverity = {};
  for (const finding of findings) {
    byRule[finding.ruleId] = (byRule[finding.ruleId] || 0) + 1;
    bySeverity[finding.severity] = (bySeverity[finding.severity] || 0) + 1;
  }
  return {
    total: findings.length,
    byRule: Object.fromEntries(Object.entries(byRule).sort(([a], [b]) => a.localeCompare(b))),
    bySeverity: Object.fromEntries(Object.entries(bySeverity).sort(([a], [b]) => a.localeCompare(b))),
    samples: findings.slice(0, MAX_RECORDED_FINDINGS).map(finding => ({
      ruleId: finding.ruleId || null,
      severity: finding.severity || null,
      confidence: finding.confidence || null,
      path: finding.path || null,
      line: Number.isInteger(finding.line) ? finding.line : null,
      fingerprint: finding.fingerprint || null
    })),
    samplesTruncated: findings.length > MAX_RECORDED_FINDINGS
  };
}

function writeReport(report) {
  const temporaryPath = OUTPUT_PATH + `.tmp-${process.pid}`;
  fs.writeFileSync(temporaryPath, JSON.stringify(report, null, 2) + '\n', {
    encoding: 'utf8',
    flag: 'wx',
    mode: 0o600
  });
  fs.renameSync(temporaryPath, OUTPUT_PATH);
}

function buildFailureReport(error, startedAt) {
  return {
    schemaVersion: 1,
    diagnosticStatus: 'ERROR',
    generatedAt: new Date().toISOString(),
    scanner: {
      name: scannerMetadata.name,
      version: scannerMetadata.version,
      rulesVersion: scannerMetadata.rulesVersion
    },
    revision: {
      checkoutSha: process.env.GITHUB_SHA || null,
      eventHeadSha: process.env.VIRGOSCORPIO_HUB_CI_HEAD_SHA || null
    },
    runtime: {
      node: process.version,
      platform: os.platform(),
      architecture: os.arch(),
      npmVersion: process.env.VIRGOSCORPIO_HUB_NPM_VERSION || 'unavailable',
      runnerImage: process.env.VIRGOSCORPIO_HUB_RUNNER_IMAGE || 'unavailable'
    },
    metrics: {
      elapsedMs: roundMilliseconds(performance.now() - startedAt),
      rssAfterBytes: process.memoryUsage().rss,
      peakRssKiB: process.resourceUsage().maxRSS,
      peakRssUnit: 'KiB on the Ubuntu runner'
    },
    error: {
      name: error && typeof error.name === 'string' ? error.name : 'Error',
      code: error && typeof error.code === 'string' ? error.code : 'UNCLASSIFIED'
    }
  };
}

function main() {
  const root = process.cwd();
  const startedAt = performance.now();
  const iterations = [];
  let finalReport = null;

  try {
    const scanner = require('./sast-scan');
    scannerMetadata = {
      name: scanner.SCANNER_NAME,
      version: scanner.SCANNER_VERSION,
      rulesVersion: scanner.RULES_VERSION
    };
    for (let iteration = 0; iteration < ITERATIONS; iteration += 1) {
      const rssBeforeBytes = process.memoryUsage().rss;
      const resourceBefore = process.resourceUsage();
      const started = performance.now();
      finalReport = scanner.scanRepository(root);
      const elapsedMs = roundMilliseconds(performance.now() - started);
      const resourceAfter = process.resourceUsage();
      const iterationFindings = Array.isArray(finalReport.findings) ? finalReport.findings : [];
      iterations.push({
        index: iteration + 1,
        mode: iteration === 0 ? 'warmup' : 'measurement',
        sampleIndex: iteration === 0 ? null : iteration,
        status: finalReport.status,
        elapsedMs,
        findingsCount: iterationFindings.length,
        coverageComplete: finalReport.coverage?.complete === true,
        sourceRevision: finalReport.sourceRevision || null,
        rssBeforeBytes,
        rssAfterBytes: process.memoryUsage().rss,
        peakRssBeforeKiB: resourceBefore.maxRSS,
        peakRssAfterKiB: resourceAfter.maxRSS
      });
    }

    const findings = Array.isArray(finalReport.findings) ? finalReport.findings : [];
    const report = {
      schemaVersion: 1,
      diagnosticStatus: 'COMPLETED',
      generatedAt: new Date().toISOString(),
      scanner: finalReport.scanner,
      revision: {
        sourceRevision: finalReport.sourceRevision || null,
        checkoutSha: process.env.GITHUB_SHA || null,
        eventHeadSha: process.env.VIRGOSCORPIO_HUB_CI_HEAD_SHA || null
      },
      workflow: {
        runId: process.env.GITHUB_RUN_ID || null,
        runAttempt: process.env.GITHUB_RUN_ATTEMPT || null,
        eventName: process.env.GITHUB_EVENT_NAME || null
      },
      runtime: {
        node: process.version,
        platform: os.platform(),
        architecture: os.arch(),
        npmVersion: process.env.VIRGOSCORPIO_HUB_NPM_VERSION || 'unavailable',
        runnerImage: process.env.VIRGOSCORPIO_HUB_RUNNER_IMAGE || 'unavailable'
      },
      metrics: {
        iterations,
        measurementSummary: summarizeMeasurements(iterations),
        warmupIterations: 1,
        measuredIterations: ITERATIONS - 1,
        totalElapsedMs: roundMilliseconds(performance.now() - startedAt),
        peakRssKiB: process.resourceUsage().maxRSS,
        peakRssUnit: 'KiB on the Ubuntu runner'
      },
      scan: {
        status: finalReport.status,
        coverage: finalReport.coverage,
        findings: summarizeFindings(findings)
      }
    };

    writeReport(report);
  } catch (error) {
    writeReport(buildFailureReport(error, startedAt));
  }
}

main();
