'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const {
  APPROVED_GENERATED_OUTPUTS,
  assessSourceTreeStatus,
  assessPinnedSubmodule,
  hasNoHighAuditFindings,
  parseNpmAuditSummary,
  hasSuccessfulPlaywrightSummary,
  isCurrentReleaseEvidence,
  isFreshMigrationEvidence,
  parseGitPorcelainStatus,
  parseTapSummary,
  parseTapSummaryTotals,
} = require('../scripts/release-readiness-validation');

function git(cwd, args) {
  const result = spawnSync('git', ['-c', 'core.autocrlf=false', ...args], {
    cwd,
    encoding: 'utf8',
    windowsHide: true,
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return result.stdout;
}

test('release evidence must be versioned and bound to the exact source revision', () => {
  const current = {
    schemaVersion: 1,
    product: 'VirgoScorpio Hub',
    version: '0.6.2',
    sourceRevision: 'a'.repeat(40),
  };
  assert.equal(isCurrentReleaseEvidence(current, '0.6.2', 'a'.repeat(40)), true);
  assert.equal(isCurrentReleaseEvidence(current, '0.6.1', 'a'.repeat(40)), false);
  assert.equal(isCurrentReleaseEvidence(current, '0.6.2', 'b'.repeat(40)), false);
  assert.equal(isCurrentReleaseEvidence({ ...current, sourceRevision: undefined }, '0.6.2', 'a'.repeat(40)), false);
  assert.equal(isCurrentReleaseEvidence({ ...current, schemaVersion: 0 }, '0.6.2', 'a'.repeat(40)), false);
});

test('fresh migration evidence must match version, source revision, migration inventory, and idempotency result', () => {
  const current = {
    schemaVersion: 1,
    product: 'VirgoScorpio Hub',
    version: '0.6.2',
    sourceRevision: 'a'.repeat(40),
    gate: 'fresh-migrations',
    status: 'PASS',
    migrationCount: 19,
    firstPass: '19/19 migrations applied',
    secondPass: '19/19 migrations skipped as already applied',
    cleanup: 'disposable database dropped',
  };
  assert.equal(isFreshMigrationEvidence(current, 19, '0.6.2', 'a'.repeat(40)), true);
  assert.equal(isFreshMigrationEvidence(current, 18, '0.6.2', 'a'.repeat(40)), false, 'the previous 18-migration inventory must not satisfy current evidence');
  assert.equal(isFreshMigrationEvidence(current, 19, '0.6.1', 'a'.repeat(40)), false);
  assert.equal(isFreshMigrationEvidence(current, 19, '0.6.2', 'b'.repeat(40)), false);
  assert.equal(isFreshMigrationEvidence({ ...current, version: '0.5.1', migrationCount: 14 }, 19, '0.6.2', 'a'.repeat(40)), false);
  assert.equal(isFreshMigrationEvidence({ ...current, secondPass: '15/15 migrations skipped as already applied' }, 19, '0.6.2', 'a'.repeat(40)), false);
  assert.equal(isFreshMigrationEvidence({ ...current, status: 'BLOCKED' }, 19, '0.6.2', 'a'.repeat(40)), false);
});

test('Playwright validation requires a positive passed count and rejects failures or skips', () => {
  assert.equal(hasSuccessfulPlaywrightSummary('Running 9 tests\n9 passed (35.2s)\n'), true);
  assert.equal(hasSuccessfulPlaywrightSummary('Running 4 tests\n4 passed (18.4s)\n'), true);
  assert.equal(hasSuccessfulPlaywrightSummary('Running 9 tests\n8 passed\n1 failed\n'), false);
  assert.equal(hasSuccessfulPlaywrightSummary('Running 9 tests\n9 passed\n1 skipped\n'), false);
  assert.equal(hasSuccessfulPlaywrightSummary('Running 0 tests\n'), false);
  assert.equal(hasSuccessfulPlaywrightSummary('9 passed\n1 skipped\n'), false);
});

test('npm audit parser retains severity counts across legacy and npm 11 text summaries', () => {
  assert.deepEqual(parseNpmAuditSummary('found 0 vulnerabilities'), {
    format: 'found-summary', total: 0, info: 0, low: 0, moderate: 0, high: 0, critical: 0,
  });
  assert.deepEqual(parseNpmAuditSummary('found 4 vulnerabilities (2 low, 2 moderate)'), {
    format: 'found-summary', total: 4, info: 0, low: 2, moderate: 2, high: 0, critical: 0,
  });
  assert.equal(hasNoHighAuditFindings('found 1 vulnerability (1 moderate)'), true);

  const moderateOnly = [
    '# npm audit report', '', 'fast-xml-parser <=5.12.0', 'Severity: moderate',
    'advisory detail', '1 moderate severity vulnerability', '',
    'To address all issues, run:', '  npm audit fix',
  ].join('\n');
  assert.deepEqual(parseNpmAuditSummary(moderateOnly), {
    format: 'npm-audit-report', total: 1, info: 0, low: 0, moderate: 1, high: 0, critical: 0,
  });
  assert.equal(hasNoHighAuditFindings(moderateOnly), true);

  const mixed = [
    '# npm audit report', '', 'package details', '',
    '1 low severity vulnerability', '2 moderate severity vulnerabilities', '',
    'To address all issues, run:', '  npm audit fix --force',
  ].join('\n');
  assert.deepEqual(parseNpmAuditSummary(mixed), {
    format: 'npm-audit-report', total: 3, info: 0, low: 1, moderate: 2, high: 0, critical: 0,
  });
  assert.equal(hasNoHighAuditFindings(mixed), true);

  const high = moderateOnly.replace('1 moderate severity vulnerability', '1 high severity vulnerability');
  const critical = moderateOnly.replace('1 moderate severity vulnerability', '1 critical severity vulnerability');
  assert.equal(hasNoHighAuditFindings(high), false);
  assert.equal(hasNoHighAuditFindings(critical), false);
  assert.equal(parseNpmAuditSummary('found 4 vulnerabilities (2 low, 1 moderate, 1 high)').high, 1);
  assert.equal(hasNoHighAuditFindings('found 4 vulnerabilities (2 low, 1 moderate, 1 high)'), false);
  assert.equal(hasNoHighAuditFindings('found 2 vulnerabilities (1 moderate, 1 critical)'), false);

  assert.equal(parseNpmAuditSummary('audit completed without a summary'), null);
  assert.equal(parseNpmAuditSummary(''), null);
  assert.equal(parseNpmAuditSummary('found 1 vulnerability'), null);
  assert.equal(parseNpmAuditSummary('found 3 vulnerabilities (2 low, 2 moderate)'), null, 'breakdown counts must reconcile with total');
  assert.equal(parseNpmAuditSummary('found 2 vulnerabilities (1 moderate, 1 moderate)'), null, 'duplicate severity entries are malformed');
  assert.equal(parseNpmAuditSummary('# npm audit report\n\npackage detail\n1 moderate severity vulnerability'), null, 'truncated output without a footer is rejected');
  assert.equal(parseNpmAuditSummary('# npm audit report\n\n1 moderate severity vulnerability'), null, 'missing remediation footer is rejected');
  assert.equal(parseNpmAuditSummary('1 moderate severity vulnerability\nTo address all issues, run:\n  npm audit fix'), null, 'an unheaded summary is rejected');
  assert.equal(parseNpmAuditSummary('# npm audit report\n\nTo address all issues, run:\n  npm audit fix'), null, 'a report without a severity summary is rejected');
});

test('TAP summary parser reports each counter and leaves absent counters unknown', () => {
  const summary = parseTapSummary([
    'TAP version 13',
    '# tests 22',
    '# pass 22',
    '# fail 0',
    '# cancelled 0',
    '# skipped 0',
    '# todo 0',
  ].join('\n'));
  assert.deepEqual(summary, { tests: 22, pass: 22, fail: 0, cancelled: 0, skipped: 0, todo: 0 });
  assert.equal(parseTapSummary('# tests 2\n').pass, null);
  assert.deepEqual(parseTapSummary(['ℹ tests 22', 'ℹ pass 21', 'ℹ fail 1', 'ℹ cancelled 0', 'ℹ skipped 0', 'ℹ todo 0'].join('\n')),
    { tests: 22, pass: 21, fail: 1, cancelled: 0, skipped: 0, todo: 0 });
});

test('TAP aggregate parser sums complete per-file summaries and rejects incomplete transcripts', () => {
  const combined = [
    '===== test/integration/first.integration.test.js =====',
    'TAP version 13',
    '# tests 9',
    '# pass 9',
    '# fail 0',
    '# cancelled 0',
    '# skipped 0',
    '# todo 0',
    '',
    '===== test/integration/second.integration.test.js =====',
    'TAP version 13',
    'ℹ tests 13',
    'ℹ pass 12',
    'ℹ fail 0',
    'ℹ cancelled 0',
    'ℹ skipped 1',
    'ℹ todo 0',
  ].join('\n');
  assert.deepEqual(parseTapSummaryTotals(combined), {
    summaryCount: 2,
    tests: 22,
    pass: 21,
    fail: 0,
    cancelled: 0,
    skipped: 1,
    todo: 0,
  });
  assert.deepEqual(parseTapSummaryTotals([
    'TAP version 13',
    '# tests 4',
    '# pass 4',
    '# fail 0',
    '# cancelled 0',
    '# skipped 0',
    '# todo 0',
  ].join('\n')), {
    summaryCount: 1,
    tests: 4,
    pass: 4,
    fail: 0,
    cancelled: 0,
    skipped: 0,
    todo: 0,
  });
  assert.equal(parseTapSummaryTotals('# tests 2\n# pass 2\n'), null);
  assert.equal(parseTapSummaryTotals('no TAP summary'), null);
});

test('only exact, enumerated generated outputs are non-blocking', () => {
  assert.ok(APPROVED_GENERATED_OUTPUTS.has('artifacts/release-readiness.json'));
  assert.ok(APPROVED_GENERATED_OUTPUTS.has('artifacts/evidence/integration-tests.tap.log'));
  const result = assessSourceTreeStatus([
    ' M artifacts/release-readiness.json',
    ' M artifacts/evidence/npm-audit.log',
    ' M artifacts/evidence/unapproved-report.json',
  ].join('\0') + '\0');
  assert.equal(result.clean, false);
  assert.deepEqual(result.generatedPaths, [
    'artifacts/evidence/npm-audit.log',
    'artifacts/release-readiness.json',
  ]);
  assert.deepEqual(result.sourcePaths, ['artifacts/evidence/unapproved-report.json']);
});

test('EnginEx submodule cleanliness requires the indexed gitlink, checked-out HEAD, and a clean nested worktree', () => {
  const commit = 'a'.repeat(40);
  const clean = assessPinnedSubmodule({
    pinnedCommit: commit,
    worktreeCommit: commit,
    statusOutput: '',
    statusExitCode: 0,
  });
  assert.equal(clean.clean, true);
  assert.deepEqual(clean.errors, []);

  const wrongRevision = assessPinnedSubmodule({
    pinnedCommit: commit,
    worktreeCommit: 'b'.repeat(40),
    statusOutput: '',
    statusExitCode: 0,
  });
  assert.equal(wrongRevision.clean, false);
  assert.match(wrongRevision.errors.join(' '), /differs from the pinned gitlink/);

  const dirty = assessPinnedSubmodule({
    pinnedCommit: commit,
    worktreeCommit: commit,
    statusOutput: ' M engine.js\0?? new-file.js\0',
    statusExitCode: 0,
  });
  assert.equal(dirty.clean, false);
  assert.deepEqual(dirty.changedPaths, ['engine.js', 'new-file.js']);

  const unavailable = assessPinnedSubmodule({
    pinnedCommit: commit,
    worktreeCommit: commit,
    statusOutput: '',
    statusExitCode: 128,
  });
  assert.equal(unavailable.clean, false);
  assert.match(unavailable.errors.join(' '), /status could not be verified/);
});

test('untracked source and tracked source edits remain blocking, including filenames with spaces', () => {
  const result = assessSourceTreeStatus(' M packages/domain/src/model.js\0?? new source file.js\0');
  assert.equal(result.clean, false);
  assert.deepEqual(result.changedPaths, ['new source file.js', 'packages/domain/src/model.js']);
  assert.deepEqual(result.sourcePaths, result.changedPaths);
});

test('NUL porcelain parser handles rename records and Windows-style separators', () => {
  const entries = parseGitPorcelainStatus('R  docs/new name.md\0docs/old name.md\0 M scripts\\new-file.js\0');
  assert.deepEqual(entries, [
    { path: 'docs/new name.md', status: 'R ' },
    { path: 'docs/old name.md', status: 'rename-source' },
    { path: 'scripts/new-file.js', status: ' M' },
  ]);
});

test('NUL porcelain parser rejects malformed, absolute and traversal paths', () => {
  assert.throws(() => parseGitPorcelainStatus('malformed\0'), /malformed/);
  assert.throws(() => parseGitPorcelainStatus('?? ../outside.js\0'), /unsafe/);
  assert.throws(() => parseGitPorcelainStatus('?? C:/outside.js\0'), /unsafe/);
  assert.throws(() => parseGitPorcelainStatus('R  new.js\0'), /incomplete/);
});

test('real Git status detects source changes and line-ending-only edits on Windows and Linux', t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'virgoscorpio_hub-git-status-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));

  git(directory, ['init', '--quiet']);
  git(directory, ['config', 'user.name', 'VirgoScorpio Hub Test']);
  git(directory, ['config', 'user.email', 'virgoscorpio_hub-test@example.invalid']);
  git(directory, ['config', 'core.autocrlf', 'false']);

  const tracked = path.join(directory, 'tracked.txt');
  fs.writeFileSync(tracked, 'first\nsecond\n', 'utf8');
  git(directory, ['add', '--', 'tracked.txt']);
  git(directory, ['commit', '--quiet', '-m', 'baseline']);

  const cleanOutput = git(directory, ['status', '--porcelain=v1', '-z', '--untracked-files=all']);
  assert.equal(assessSourceTreeStatus(cleanOutput).clean, true);

  // Recreate a deterministic postinstall copy: the file timestamp changes,
  // but the committed blob does not. Refresh Git's cached stat data before the
  // source-tree gate so this byte-identical output is not a false dirty edit.
  fs.writeFileSync(tracked, 'first\nsecond\n', 'utf8');
  git(directory, ['update-index', '--refresh']);
  const refreshedOutput = git(directory, ['status', '--porcelain=v1', '-z', '--untracked-files=all']);
  assert.equal(assessSourceTreeStatus(refreshedOutput).clean, true);

  fs.writeFileSync(tracked, 'first\r\nsecond\r\n', 'utf8');
  fs.writeFileSync(path.join(directory, 'untracked source.js'), 'module.exports = true;\n', 'utf8');
  const changedOutput = git(directory, ['status', '--porcelain=v1', '-z', '--untracked-files=all']);
  const assessment = assessSourceTreeStatus(changedOutput);
  assert.equal(assessment.clean, false);
  assert.deepEqual(assessment.sourcePaths, ['tracked.txt', 'untracked source.js']);
});
