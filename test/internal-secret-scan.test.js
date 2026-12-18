'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const {
  detectLine,
  scanRepository,
  toSarif,
  parseArguments
} = require('../scripts/security/secret-scan');

function git(root, args) {
  const result = spawnSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    timeout: 15_000,
    maxBuffer: 4 * 1024 * 1024,
    windowsHide: true,
    shell: false
  });
  assert.equal(result.error, undefined, result.error && result.error.message);
  assert.equal(result.status, 0, result.stderr);
  return String(result.stdout || '').trim();
}

function makeGitHubToken() {
  return 'gh' + 'p' + '_' + 'A'.repeat(36);
}

function makeHighEntropyValue() {
  return ['Qw9!', 'Er7@', 'Ty5#', 'Ui3$', 'Op1%', 'As2^'].join('');
}

function createRepository(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virgoscorpio-secret-scan-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  git(root, ['init', '--quiet']);
  git(root, ['config', 'user.name', 'Internal Security Scanner Tests']);
  git(root, ['config', 'user.email', 'internal-security-tests@example.invalid']);
  return root;
}

function commitFile(root, relativePath, content, message) {
  const absolutePath = path.join(root, relativePath);
  fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
  fs.writeFileSync(absolutePath, content, 'utf8');
  git(root, ['add', '--', relativePath]);
  git(root, ['commit', '--quiet', '-m', message]);
}

function createMergeResolutionRepository(t) {
  const root = createRepository(t);
  const relativePath = 'config/runtime.js';
  const token = makeGitHubToken();
  commitFile(root, relativePath, 'const serviceToken = process.env.SERVICE_TOKEN;\n', 'base configuration');
  const baseRevision = git(root, ['rev-parse', 'HEAD']);

  git(root, ['checkout', '-b', 'feature']);
  commitFile(root, relativePath, 'const serviceToken = process.env.FEATURE_TOKEN;\n', 'feature configuration');

  git(root, ['checkout', '-b', 'mainline', baseRevision]);
  commitFile(root, relativePath, 'const serviceToken = process.env.MAINLINE_TOKEN;\n', 'mainline configuration');

  const merge = spawnSync('git', ['merge', '--no-ff', 'feature'], {
    cwd: root,
    encoding: 'utf8',
    timeout: 15_000,
    maxBuffer: 4 * 1024 * 1024,
    windowsHide: true,
    shell: false
  });
  assert.equal(merge.status, 1, merge.stderr || merge.stdout);
  assert.match(String(merge.stdout || '') + String(merge.stderr || ''), /CONFLICT/);

  fs.writeFileSync(
    path.join(root, relativePath),
    'const serviceToken = ' + JSON.stringify(token) + ';\n',
    'utf8'
  );
  git(root, ['add', '--', relativePath]);
  git(root, ['commit', '--quiet', '-m', 'resolve synthetic merge with credential']);

  return {
    root,
    token,
    mergeRevision: git(root, ['rev-parse', 'HEAD'])
  };
}

test('high-confidence token patterns are detected without retaining their values', () => {
  const token = makeGitHubToken();
  const ruleIds = detectLine('const accessToken = ' + JSON.stringify(token) + ';');

  assert.deepEqual(ruleIds, ['VSSEC-SECRET-003']);
});

test('credential assignments require a non-placeholder high-entropy literal', () => {
  const candidate = makeHighEntropyValue();
  assert.deepEqual(
    detectLine('password = ' + JSON.stringify(candidate)),
    ['VSSEC-SECRET-008']
  );
  assert.deepEqual(
    detectLine('password = "example-password-for-documentation-only"'),
    []
  );
  assert.deepEqual(
    detectLine('const password = process.env.PASSWORD;'),
    []
  );
});

test('working-tree findings contain only redacted metadata and stable fingerprints', t => {
  const root = createRepository(t);
  const token = makeGitHubToken();
  commitFile(root, 'config/runtime.js', [
    "'use strict';",
    'const serviceToken = ' + JSON.stringify(token) + ';',
    'module.exports = { ready: true };'
  ].join('\n'), 'add synthetic fixture');

  const report = scanRepository(root);
  const serialized = JSON.stringify(report);

  assert.equal(report.status, 'FINDINGS');
  assert.equal(report.coverage.complete, true);
  assert.equal(report.findings.length, 1);
  assert.equal(report.findings[0].path, 'config/runtime.js');
  assert.equal(report.findings[0].line, 2);
  assert.equal(report.findings[0].ruleId, 'VSSEC-SECRET-003');
  assert.match(report.findings[0].fingerprint, /^[a-f0-9]{64}$/);
  assert.equal(serialized.includes(token), false);
  assert.equal(serialized.includes('serviceToken'), false);
});

test('Git-history mode detects a removed synthetic token without disclosing it', t => {
  const root = createRepository(t);
  const token = makeGitHubToken();

  commitFile(root, 'config/legacy.js', 'const token = ' + JSON.stringify(token) + ';\n', 'add synthetic historical token');
  commitFile(root, 'config/legacy.js', 'const token = process.env.SERVICE_TOKEN;\n', 'remove synthetic token');

  const report = scanRepository(root, { includeHistory: true, maxHistoryCommits: 20 });
  const serialized = JSON.stringify(report);

  assert.equal(report.status, 'FINDINGS');
  assert.equal(report.coverage.complete, true);
  assert.equal(report.coverage.history.commitsScanned, 2);
  assert.equal(report.findings.length, 1);
  assert.equal(report.findings[0].path, 'config/legacy.js');
  assert.ok(report.findings[0].sources.some(source => source.kind === 'git_history'));
  assert.equal(serialized.includes(token), false);
});

test('Git-history mode scans merge resolutions with first-parent diffs and deduplicates findings', t => {
  const { root, token, mergeRevision } = createMergeResolutionRepository(t);
  const report = scanRepository(root, { includeHistory: true, maxHistoryCommits: 20 });
  const serialized = JSON.stringify(report);
  const finding = report.findings.find(item => item.ruleId === 'VSSEC-SECRET-003');

  assert.equal(report.status, 'FINDINGS');
  assert.equal(report.coverage.complete, true);
  assert.equal(report.coverage.history.commitsAvailable, 4);
  assert.equal(report.coverage.history.commitsScanned, 4);
  assert.equal(report.findings.length, 1);
  assert.ok(finding.sources.some(source =>
    source.kind === 'git_history' && source.revision === mergeRevision));
  assert.equal(serialized.includes(token), false);
});

test('history commit limits include merge commits and preserve partial-coverage reporting', t => {
  const { root, token, mergeRevision } = createMergeResolutionRepository(t);
  const report = scanRepository(root, { includeHistory: true, maxHistoryCommits: 3 });
  const serialized = JSON.stringify(report);
  const finding = report.findings.find(item => item.ruleId === 'VSSEC-SECRET-003');

  assert.equal(report.status, 'PARTIAL');
  assert.equal(report.coverage.complete, false);
  assert.equal(report.coverage.history.errorCode, 'HISTORY_COMMIT_LIMIT_REACHED');
  assert.equal(report.coverage.history.commitsAvailable, 4);
  assert.equal(report.coverage.history.commitsScanned, 3);
  assert.ok(finding.sources.some(source =>
    source.kind === 'git_history' && source.revision === mergeRevision));
  assert.equal(serialized.includes(token), false);
});

test('history coverage is explicitly partial when the commit limit is exceeded', t => {
  const root = createRepository(t);
  commitFile(root, 'one.js', 'module.exports = 1;\n', 'first');
  commitFile(root, 'one.js', 'module.exports = 2;\n', 'second');

  const report = scanRepository(root, { includeHistory: true, maxHistoryCommits: 1 });

  assert.equal(report.status, 'PARTIAL');
  assert.equal(report.coverage.complete, false);
  assert.equal(report.coverage.history.errorCode, 'HISTORY_COMMIT_LIMIT_REACHED');
  assert.equal(report.coverage.history.commitsAvailable, 2);
  assert.equal(report.coverage.history.commitsScanned, 1);
});

test('oversized files make working-tree coverage partial instead of silently passing', t => {
  const root = createRepository(t);
  commitFile(root, 'large.txt', '0123456789abcdef\n', 'add bounded fixture');

  const report = scanRepository(root, { maxFileBytes: 8 });

  assert.equal(report.status, 'PARTIAL');
  assert.equal(report.coverage.complete, false);
  assert.equal(report.coverage.workingTree.skipped.oversized, 1);
});

test('heuristic assignments skip test fixtures while provider tokens remain detectable', t => {
  const root = createRepository(t);
  const password = makeHighEntropyValue();
  const token = makeGitHubToken();
  commitFile(root, 'test/session-auth.test.js', [
    'const password = ' + JSON.stringify(password) + ';',
    'const serviceToken = ' + JSON.stringify(token) + ';'
  ].join('\n'), 'add synthetic test credentials');

  const report = scanRepository(root);
  assert.equal(report.findings.length, 1);
  assert.equal(report.findings[0].ruleId, 'VSSEC-SECRET-003');
  assert.equal(JSON.stringify(report).includes(password), false);
  assert.equal(JSON.stringify(report).includes(token), false);
});

test('high-entropy assignment heuristic remains active for non-test source', t => {
  const root = createRepository(t);
  const password = makeHighEntropyValue();
  commitFile(root, 'src/config.js', 'const password = ' + JSON.stringify(password) + ';\n', 'add synthetic source fixture');

  const report = scanRepository(root);
  assert.equal(report.findings.length, 1);
  assert.equal(report.findings[0].ruleId, 'VSSEC-SECRET-008');
});

test('binary repository files make current-tree coverage partial', t => {
  const root = createRepository(t);
  const relativePath = 'assets/unknown.bin';
  const absolutePath = path.join(root, relativePath);
  fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
  fs.writeFileSync(absolutePath, Buffer.from([0, 1, 2, 255]));
  git(root, ['add', '--', relativePath]);
  git(root, ['commit', '--quiet', '-m', 'add synthetic binary fixture']);

  const report = scanRepository(root);
  assert.equal(report.status, 'PARTIAL');
  assert.equal(report.coverage.complete, false);
  assert.equal(report.coverage.workingTree.skipped.binary, 1);
});

test('binary skipped paths are reported in sorted redacted form', t => {
  const root = createRepository(t);
  const token = makeGitHubToken();
  const relativePath = 'assets/' + token + '.bin';
  const absolutePath = path.join(root, relativePath);
  fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
  fs.writeFileSync(absolutePath, Buffer.from([0, 1, 2, 255]));
  git(root, ['add', '--', relativePath]);
  git(root, ['commit', '--quiet', '-m', 'add redacted binary path']);

  const report = scanRepository(root);
  const serialized = JSON.stringify(report);
  assert.equal(report.coverage.workingTree.skipped.binary, 1);
  assert.deepEqual(report.coverage.workingTree.skippedPaths.binary, ['assets/[REDACTED].bin']);
  assert.equal(serialized.includes(token), false);
});

test('skipped path reports are bounded and expose truncation counts', t => {
  const root = createRepository(t);
  const paths = Array.from({ length: 55 }, (_, index) => `assets/binary-${String(index).padStart(2, '0')}.bin`);
  for (const relativePath of paths) {
    const absolutePath = path.join(root, relativePath);
    fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
    fs.writeFileSync(absolutePath, Buffer.from([0, 1, 2, 255]));
  }
  git(root, ['add', '--', 'assets']);
  git(root, ['commit', '--quiet', '-m', 'add binary path inventory']);

  const report = scanRepository(root);
  const skipped = report.coverage.workingTree;
  assert.equal(skipped.skipped.binary, 55);
  assert.equal(skipped.skippedPaths.binary.length, 50);
  assert.equal(skipped.skippedPaths.truncated.binary, 5);
  assert.deepEqual(skipped.skippedPaths.binary, [...skipped.skippedPaths.binary].sort());
});

test('gitlink entries are identified as submodules and remain unscanned', t => {
  const root = createRepository(t);
  const submoduleRoot = createRepository(t);
  commitFile(submoduleRoot, 'index.js', 'module.exports = true;\\n', 'submodule fixture');
  const submoduleRevision = git(submoduleRoot, ['rev-parse', 'HEAD']);
  fs.mkdirSync(path.join(root, 'vendor', 'enginex'), { recursive: true });
  git(root, ['update-index', '--add', '--cacheinfo', `160000,${submoduleRevision},vendor/enginex`]);
  git(root, ['commit', '--quiet', '-m', 'add synthetic gitlink']);

  const report = scanRepository(root);
  assert.equal(report.status, 'PARTIAL');
  assert.equal(report.coverage.workingTree.skipped.submodule, 1);
  assert.deepEqual(report.coverage.workingTree.skippedPaths.submodule, ['vendor/enginex']);
  assert.equal(report.coverage.workingTree.submoduleInventoryComplete, true);
});

test('binary history paths are captured without parsing quoted diff headers', t => {
  const root = createRepository(t);
  const token = makeGitHubToken();
  const relativePath = `assets/${token}.bin`;
  const absolutePath = path.join(root, relativePath);
  fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
  fs.writeFileSync(absolutePath, Buffer.from([0, 1, 2, 255]));
  git(root, ['add', '--', relativePath]);
  git(root, ['commit', '--quiet', '-m', 'add synthetic binary history']);

  const report = scanRepository(root, { includeHistory: true, maxHistoryCommits: 20 });
  const serialized = JSON.stringify(report);
  assert.equal(report.coverage.history.complete, false);
  assert.equal(report.coverage.history.binaryPatches, 1);
  assert.deepEqual(report.coverage.history.binaryPaths, ['assets/[REDACTED].bin']);
  assert.equal(serialized.includes(token), false);
});

test('binary history patches are explicitly reported as partial', t => {
  const root = createRepository(t);
  const relativePath = 'assets/history.bin';
  const absolutePath = path.join(root, relativePath);
  fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
  fs.writeFileSync(absolutePath, Buffer.from([0, 1, 2, 255]));
  git(root, ['add', '--', relativePath]);
  git(root, ['commit', '--quiet', '-m', 'add synthetic binary history']);

  const report = scanRepository(root, { includeHistory: true, maxHistoryCommits: 20 });
  assert.equal(report.status, 'PARTIAL');
  assert.equal(report.coverage.history.complete, false);
  assert.equal(report.coverage.history.errorCode, 'HISTORY_BINARY_PATCHES_SKIPPED');
  assert.equal(report.coverage.history.binaryPatches, 1);
});

test('symbolic links are not followed and make working-tree coverage partial', t => {
  const root = createRepository(t);
  const externalDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'virgoscorpio-secret-scan-outside-'));
  const externalPath = path.join(externalDirectory, 'outside.js');
  const linkPath = path.join(root, 'config', 'outside.js');
  fs.mkdirSync(path.dirname(linkPath), { recursive: true });
  fs.writeFileSync(externalPath, 'const token = ' + JSON.stringify(makeGitHubToken()) + ';\\n');

  t.after(() => fs.rmSync(externalDirectory, { recursive: true, force: true }));
  try {
    fs.symlinkSync(externalPath, linkPath, 'file');
  } catch (error) {
    t.skip('Symbolic link creation is not permitted in this environment: ' + error.code);
    return;
  }

  git(root, ['add', '--', 'config/outside.js']);
  git(root, ['commit', '--quiet', '-m', 'add synthetic symlink fixture']);

  const report = scanRepository(root);
  assert.equal(report.status, 'PARTIAL');
  assert.equal(report.coverage.workingTree.skipped.symlink, 1);
  assert.equal(report.findings.length, 0);
});

test('matched provider tokens are redacted from repository paths', t => {
  const root = createRepository(t);
  const token = makeGitHubToken();
  const relativePath = 'config/' + token + '.js';
  commitFile(root, relativePath, 'const accessToken = ' + JSON.stringify(token) + ';\\n', 'synthetic path redaction fixture');

  const report = scanRepository(root);
  const serialized = JSON.stringify(report);
  assert.equal(report.findings.length, 1);
  assert.equal(serialized.includes(token), false);
  assert.ok(report.findings[0].path.includes('[REDACTED]'));
});

test('identical repository inputs produce deterministic normalized JSON', t => {
  const root = createRepository(t);
  commitFile(root, 'src/service.js', 'const accessToken = ' + JSON.stringify(makeGitHubToken()) + ';\\n', 'determinism fixture');

  const first = JSON.stringify(scanRepository(root));
  const second = JSON.stringify(scanRepository(root));
  assert.equal(second, first);
});

test('SARIF output retains source coordinates and excludes candidate values', t => {
  const token = makeGitHubToken();
  const report = {
    schemaVersion: 'virgoscorpio.security-findings/v1',
    sourceRevision: 'a'.repeat(40),
    status: 'FINDINGS',
    coverage: { complete: true },
    findings: [{
      ruleId: 'VSSEC-SECRET-003',
      severity: 'high',
      confidence: 'high',
      path: 'config/runtime.js',
      line: 7,
      fingerprint: 'b'.repeat(64),
      message: 'Potential credential material detected; matched value is intentionally redacted.',
      sources: [{ kind: 'working_tree', revision: null }]
    }]
  };

  const serialized = JSON.stringify(toSarif(report));
  assert.match(serialized, /config\/runtime\.js/);
  assert.match(serialized, /"startLine":7/);
  assert.equal(serialized.includes(token), false);
});

test('CLI argument validation rejects unsupported formats and invalid bounds', () => {
  assert.throws(() => parseArguments(['--format=xml']), /Format must be json or sarif/);
  assert.throws(() => parseArguments(['--max-file-bytes=0']), /positive integer/);
  assert.throws(() => parseArguments(['--max-history-commits=NaN']), /positive integer/);
});
