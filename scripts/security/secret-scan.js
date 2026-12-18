'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { spawnSync } = require('node:child_process');

const SCANNER_NAME = 'virgoscorpio-internal-secret-scan';
const SCANNER_VERSION = '0.1.0';
const SCHEMA_VERSION = 'virgoscorpio.security-findings/v1';
const DEFAULT_MAX_FILE_BYTES = 1024 * 1024;
const DEFAULT_MAX_HISTORY_COMMITS = 5000;
const DEFAULT_MAX_HISTORY_OUTPUT_BYTES = 128 * 1024 * 1024;
const DEFAULT_GIT_TIMEOUT_MS = 60_000;
const MAX_FINDINGS = 5000;
const MAX_RECORDED_SOURCES = 5;
const MAX_RECORDED_SKIPPED_PATHS = 50;

const RULES = Object.freeze([
  {
    id: 'VSSEC-SECRET-001',
    name: 'Private key material',
    description: 'A private-key PEM header was found in repository content.',
    severity: 'high',
    confidence: 'high'
  },
  {
    id: 'VSSEC-SECRET-002',
    name: 'AWS access key identifier',
    description: 'An AWS access-key identifier pattern was found.',
    severity: 'high',
    confidence: 'high'
  },
  {
    id: 'VSSEC-SECRET-003',
    name: 'GitHub access token',
    description: 'A GitHub token pattern was found.',
    severity: 'high',
    confidence: 'high'
  },
  {
    id: 'VSSEC-SECRET-004',
    name: 'Stripe live secret',
    description: 'A Stripe live secret-key pattern was found.',
    severity: 'high',
    confidence: 'high'
  },
  {
    id: 'VSSEC-SECRET-005',
    name: 'Slack access token',
    description: 'A Slack access-token pattern was found.',
    severity: 'high',
    confidence: 'high'
  },
  {
    id: 'VSSEC-SECRET-006',
    name: 'npm access token',
    description: 'An npm access-token pattern was found.',
    severity: 'high',
    confidence: 'high'
  },
  {
    id: 'VSSEC-SECRET-007',
    name: 'Google API key',
    description: 'A Google API-key pattern was found.',
    severity: 'medium',
    confidence: 'high'
  },
  {
    id: 'VSSEC-SECRET-008',
    name: 'High-entropy credential assignment',
    description: 'A credential-named assignment contains a high-entropy literal value.',
    severity: 'medium',
    confidence: 'medium'
  }
]);

const RULE_BY_ID = new Map(RULES.map(rule => [rule.id, rule]));

const DETECTORS = Object.freeze([
  {
    ruleId: 'VSSEC-SECRET-001',
    pattern: /-----BEGIN (?:RSA |EC |OPENSSH |DSA |ENCRYPTED )?PRIVATE KEY-----/
  },
  { ruleId: 'VSSEC-SECRET-002', pattern: /\bAKIA[0-9A-Z]{16}\b/ },
  { ruleId: 'VSSEC-SECRET-003', pattern: /\bgh[pousr]_[A-Za-z0-9]{30,255}\b/ },
  { ruleId: 'VSSEC-SECRET-003', pattern: /\bgithub_pat_[A-Za-z0-9_]{40,255}\b/ },
  { ruleId: 'VSSEC-SECRET-004', pattern: /\b(?:sk|rk)_live_[A-Za-z0-9]{16,255}\b/ },
  { ruleId: 'VSSEC-SECRET-005', pattern: /\bxox[baprs]-[A-Za-z0-9-]{10,255}\b/ },
  { ruleId: 'VSSEC-SECRET-006', pattern: /\bnpm_[A-Za-z0-9]{36}\b/ },
  { ruleId: 'VSSEC-SECRET-007', pattern: /\bAIza[0-9A-Za-z_-]{35}\b/ }
]);

const ASSIGNMENT_PATTERN = /\b(?:api[_-]?key|access[_-]?token|client[_-]?secret|secret[_-]?key|private[_-]?key|auth[_-]?token|password|passwd|token)\b\s*[:=]\s*(['"])([^'"\r\n]{24,256})\1/ig;
const PLACEHOLDER_PATTERN = /^(?:example|dummy|sample|test|changeme|change-me|replace-me|redacted|not-a-secret|your[-_].*|<[^>]+>|\*{4,}|x{8,}|0{8,})$/i;
const IGNORED_DIRECTORY_NAMES = new Set([
  '.git',
  '.worktrees',
  '.tmp',
  'node_modules',
  'test-results',
  'playwright-report',
  'coverage'
]);

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function normalizeRepoPath(value) {
  const normalized = String(value || '').replace(/\\/g, '/').replace(/^\.\/+/, '');
  if (!normalized || normalized.startsWith('/') || normalized.includes('\0')) return null;
  const parts = normalized.split('/');
  if (parts.some(part => !part || part === '.' || part === '..')) return null;
  if (/[\u0000-\u001f\u007f]/.test(normalized)) return null;
  return parts.join('/');
}

function isIgnoredPath(repoPath) {
  const parts = repoPath.split('/');
  return parts.some(part => IGNORED_DIRECTORY_NAMES.has(part)) ||
    parts.some(part => part.toLowerCase() === '.next') ||
    parts.some(part => part.toLowerCase() === 'dist') ||
    parts.some(part => part.toLowerCase() === 'build');
}

function shannonEntropy(value) {
  if (!value) return 0;
  const counts = new Map();
  for (const character of value) counts.set(character, (counts.get(character) || 0) + 1);
  let entropy = 0;
  for (const count of counts.values()) {
    const probability = count / value.length;
    entropy -= probability * Math.log2(probability);
  }
  return entropy;
}

function isPlaceholder(value) {
  const normalized = String(value || '').trim();
  if (!normalized || PLACEHOLDER_PATTERN.test(normalized)) return true;
  if (/^(?:process\.env|env\(|vault:\/\/|secret:\/\/|\$\{[^}]+\})/i.test(normalized)) return true;
  return false;
}

function hasEnoughCharacterClasses(value) {
  let classes = 0;
  if (/[a-z]/.test(value)) classes += 1;
  if (/[A-Z]/.test(value)) classes += 1;
  if (/[0-9]/.test(value)) classes += 1;
  if (/[^A-Za-z0-9]/.test(value)) classes += 1;
  return classes >= 3;
}

function safePathForOutput(repoPath) {
  let output = String(repoPath || '').replace(/\\/g, '/');
  for (const detector of DETECTORS) {
    const flags = detector.pattern.flags.replace(/[gy]/g, '');
    const expression = new RegExp(detector.pattern.source, flags + 'g');
    output = output.replace(expression, '[REDACTED]');
  }
  ASSIGNMENT_PATTERN.lastIndex = 0;
  output = output.replace(ASSIGNMENT_PATTERN, match =>
    match.replace(/(['"])[^'"]+\1$/, quote => quote[0] + '[REDACTED]' + quote[0]));
  return output.slice(0, 512);
}

function createSkippedPathReport() {
  return {
    binary: [],
    changed: [],
    nonRegular: [],
    oversized: [],
    submodule: [],
    symlink: [],
    unreadable: [],
    truncated: {}
  };
}

function recordSkippedPath(report, category, repoPath) {
  const paths = report[category];
  if (!Array.isArray(paths)) return;
  const safePath = safePathForOutput(repoPath);
  if (paths.length < MAX_RECORDED_SKIPPED_PATHS) {
    paths.push(safePath);
  } else {
    report.truncated[category] = (report.truncated[category] || 0) + 1;
  }
}

function finalizeSkippedPathReport(report) {
  for (const category of Object.keys(report)) {
    if (category === 'truncated') continue;
    report[category] = [...new Set(report[category])].sort();
  }
  return report;
}

function fingerprintFor(ruleId, repoPath, lineNumber) {
  // Fingerprints intentionally exclude candidate values to avoid offline guessing of weak secrets.
  return sha256(['virgoscorpio.security-fingerprint.v1', ruleId, repoPath, String(lineNumber)].join('\0'));
}

function detectLine(line, options = {}) {
  const matches = new Set();

  for (const detector of DETECTORS) {
    // Detector expressions are precompiled and non-global, avoiding regex construction per line.
    if (detector.pattern.test(line)) matches.add(detector.ruleId);
  }

  if (options.allowHeuristic !== false) {
    ASSIGNMENT_PATTERN.lastIndex = 0;
    let assignment;
    while ((assignment = ASSIGNMENT_PATTERN.exec(line)) !== null) {
      const candidate = assignment[2];
      if (isPlaceholder(candidate)) continue;
      if (candidate.length >= 24 &&
        shannonEntropy(candidate) >= 3.5 &&
        hasEnoughCharacterClasses(candidate)) {
        matches.add('VSSEC-SECRET-008');
      }
      if (ASSIGNMENT_PATTERN.lastIndex === assignment.index) ASSIGNMENT_PATTERN.lastIndex += 1;
    }
  }

  return [...matches].sort();
}

function createFinding(ruleId, repoPath, lineNumber, source) {
  const rule = RULE_BY_ID.get(ruleId);
  if (!rule) throw new Error('Unknown internal security rule.');
  const safeRepoPath = normalizeRepoPath(repoPath);
  if (!safeRepoPath) throw new Error('Invalid repository-relative path.');
  if (!Number.isInteger(lineNumber) || lineNumber < 1) throw new Error('Invalid source line number.');

  return {
    ruleId: rule.id,
    title: rule.name,
    severity: rule.severity,
    confidence: rule.confidence,
    path: safePathForOutput(safeRepoPath),
    line: lineNumber,
    fingerprint: fingerprintFor(rule.id, safeRepoPath, lineNumber),
    message: 'Potential credential material detected; matched value is intentionally redacted.',
    sources: source ? [{ kind: source.kind, revision: source.revision || null }] : []
  };
}

function addFinding(findings, ruleId, repoPath, lineNumber, source) {
  const finding = createFinding(ruleId, repoPath, lineNumber, source);
  const existing = findings.get(finding.fingerprint);
  if (!existing) {
    if (findings.size >= MAX_FINDINGS) {
      findings.overflow = true;
      return;
    }
    findings.set(finding.fingerprint, finding);
    return;
  }
  const sourceKey = JSON.stringify(source || {});
  if (!existing.sources.some(item => JSON.stringify(item) === sourceKey) &&
    existing.sources.length < MAX_RECORDED_SOURCES) {
    existing.sources.push({ kind: source.kind, revision: source.revision || null });
  }
}

function isTestFixturePath(repoPath) {
  const normalized = String(repoPath || '').toLowerCase().replace(/\\\\/g, '/');
  const parts = normalized.split('/');
  const fileName = parts[parts.length - 1] || '';
  return parts[0] === 'test' ||
    parts.includes('__tests__') ||
    parts.includes('__fixtures__') ||
    parts.includes('fixtures') ||
    /\\.(?:test|spec)\\.[^.]+$/.test(fileName);
}

function scanContent(content, repoPath, source, findings) {
  const lines = String(content).split(/\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index].replace(/\r$/, '');
    const ruleIds = detectLine(line, { allowHeuristic: !isTestFixturePath(repoPath) });
    for (const ruleId of ruleIds) addFinding(findings, ruleId, repoPath, index + 1, source);
  }
}

function gitResult(root, args, options = {}) {
  const result = spawnSync('git', args, {
    cwd: root,
    encoding: options.encoding || 'utf8',
    timeout: options.timeoutMs || DEFAULT_GIT_TIMEOUT_MS,
    maxBuffer: options.maxBuffer || 8 * 1024 * 1024,
    windowsHide: true,
    shell: false
  });

  if (result.error) {
    return { ok: false, code: result.error.code || 'GIT_EXECUTION_ERROR' };
  }
  if (result.status !== 0) {
    return { ok: false, code: 'GIT_EXIT_' + String(result.status) };
  }
  return { ok: true, stdout: result.stdout };
}

function getHeadRevision(root) {
  const result = gitResult(root, ['rev-parse', 'HEAD']);
  return result.ok ? String(result.stdout).trim() : null;
}

function scanWorkingTree(root, findings, maxFileBytes, configuration = {}) {
  const scanFile = typeof configuration.scanFile === 'function' ? configuration.scanFile : scanContent;
  const shouldScanPath = typeof configuration.shouldScanPath === 'function'
    ? configuration.shouldScanPath : () => true;
  const inventory = gitResult(root, ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], {
    encoding: 'buffer',
    maxBuffer: 16 * 1024 * 1024
  });
  if (!inventory.ok) {
    return {
      complete: false,
      errorCode: inventory.code,
      filesEnumerated: 0,
      filesScanned: 0,
      bytesScanned: 0,
      skipped: { ignored: 0, symlink: 0, nonRegular: 0, binary: 0, oversized: 0, unreadable: 0 },
      skippedPaths: createSkippedPathReport()
    };
  }

  const relativePaths = inventory.stdout.toString('utf8').split('\0').filter(Boolean);
  const skipped = { ignored: 0, symlink: 0, nonRegular: 0, changed: 0, binary: 0, oversized: 0, unreadable: 0, submodule: 0 };
  const skippedPaths = createSkippedPathReport();
  const stagedInventory = gitResult(root, ['ls-files', '--stage', '-z'], {
    encoding: 'buffer',
    maxBuffer: 16 * 1024 * 1024
  });
  const submodulePaths = new Set();
  if (stagedInventory.ok) {
    for (const entry of stagedInventory.stdout.toString('utf8').split('\0').filter(Boolean)) {
      const separator = entry.indexOf('\t');
      if (separator < 0 || !entry.slice(0, separator).startsWith('160000 ')) continue;
      const submodulePath = normalizeRepoPath(entry.slice(separator + 1));
      if (submodulePath) submodulePaths.add(submodulePath);
    }
  }
  let filesScanned = 0;
  let bytesScanned = 0;
  let complete = stagedInventory.ok;

  for (const rawPath of relativePaths) {
    const repoPath = normalizeRepoPath(rawPath);
    if (!repoPath) {
      skipped.unreadable += 1;
      complete = false;
      continue;
    }
    if (isIgnoredPath(repoPath) || !shouldScanPath(repoPath)) {
      skipped.ignored += 1;
      continue;
    }
    if (submodulePaths.has(repoPath)) {
      skipped.submodule += 1;
      recordSkippedPath(skippedPaths, 'submodule', repoPath);
      complete = false;
      continue;
    }

    const absolutePath = path.resolve(root, ...repoPath.split('/'));
    const relativeCheck = path.relative(root, absolutePath);
    if (relativeCheck.startsWith('..') || path.isAbsolute(relativeCheck)) {
      skipped.unreadable += 1;
      complete = false;
      continue;
    }

    let fileDescriptor;
    let bytes;
    try {
      // Open once, then validate and read the same handle. This avoids a stat/read
      // time-of-check/time-of-use race when a worktree path is replaced concurrently.
      const noFollowFlag = fs.constants.O_NOFOLLOW || 0;
      fileDescriptor = fs.openSync(absolutePath, fs.constants.O_RDONLY | noFollowFlag);
      const openedMetadata = fs.fstatSync(fileDescriptor);
      const pathMetadata = fs.lstatSync(absolutePath);

      if (pathMetadata.isSymbolicLink()) {
        skipped.symlink += 1;
        recordSkippedPath(skippedPaths, 'symlink', repoPath);
        complete = false;
        continue;
      }
      if (!openedMetadata.isFile() || !pathMetadata.isFile()) {
        skipped.nonRegular += 1;
        recordSkippedPath(skippedPaths, 'nonRegular', repoPath);
        complete = false;
        continue;
      }
      if (openedMetadata.dev !== pathMetadata.dev || openedMetadata.ino !== pathMetadata.ino) {
        // A path identity change during open is not safe to classify as scanned.
        skipped.changed += 1;
        recordSkippedPath(skippedPaths, 'changed', repoPath);
        complete = false;
        continue;
      }
      if (openedMetadata.size > maxFileBytes) {
        skipped.oversized += 1;
        recordSkippedPath(skippedPaths, 'oversized', repoPath);
        complete = false;
        continue;
      }

      // Read through the already-validated descriptor, never by reopening the path.
      bytes = fs.readFileSync(fileDescriptor);
    } catch (error) {
      if (error && (error.code === 'ELOOP' || error.code === 'EMLINK')) {
        skipped.symlink += 1;
        recordSkippedPath(skippedPaths, 'symlink', repoPath);
      } else if (error && error.code === 'EISDIR') {
        skipped.nonRegular += 1;
        recordSkippedPath(skippedPaths, 'nonRegular', repoPath);
      } else {
        skipped.unreadable += 1;
        recordSkippedPath(skippedPaths, 'unreadable', repoPath);
      }
      complete = false;
      continue;
    } finally {
      if (fileDescriptor !== undefined) {
        try {
          fs.closeSync(fileDescriptor);
        } catch {
          // The descriptor is no longer used; close failures are not scan evidence.
        }
      }
    }
    if (bytes.includes(0)) {
      skipped.binary += 1;
      recordSkippedPath(skippedPaths, 'binary', repoPath);
      continue;
    }

    filesScanned += 1;
    bytesScanned += bytes.length;
    scanFile(bytes.toString('utf8'), repoPath, { kind: 'working_tree', revision: null }, findings);
  }

  // Binary, symlink and non-regular entries are intentionally not read. Report partial
  // coverage rather than presenting unsupported repository content as a clean scan.
  complete = complete &&
    skipped.symlink === 0 &&
    skipped.nonRegular === 0 &&
    skipped.submodule === 0 &&
    skipped.binary === 0;

  return {
    complete,
    errorCode: complete ? null : 'UNSCANNED_WORKING_TREE_CONTENT',
    filesEnumerated: relativePaths.length,
    filesScanned,
    bytesScanned,
    skipped,
    skippedPaths: finalizeSkippedPathReport(skippedPaths),
    submoduleInventoryComplete: stagedInventory.ok
  };
}

function parseHistoryPatch(patch, findings) {
  let currentCommit = null;
  let currentPath = null;
  let newLine = 0;
  let inHunk = false;
  let commitsSeen = 0;

  for (const rawLine of patch.split(/\n/)) {
    const line = rawLine.replace(/\r$/, '');
    if (line.startsWith('commit ')) {
      const candidate = line.slice(7).trim();
      currentCommit = /^[a-f0-9]{40,64}$/i.test(candidate) ? candidate : null;
      if (currentCommit) commitsSeen += 1;
      currentPath = null;
      inHunk = false;
      continue;
    }
    if (line.startsWith('+++ b/')) {
      const parsedPath = normalizeRepoPath(line.slice(6));
      currentPath = parsedPath && !isIgnoredPath(parsedPath) ? parsedPath : null;
      inHunk = false;
      continue;
    }
    if (line.startsWith('+++ /dev/null')) {
      currentPath = null;
      inHunk = false;
      continue;
    }
    if (line.startsWith('@@ ')) {
      const match = line.match(/\+\s*(\d+)(?:,\d+)?\s+\@\@/);
      newLine = match ? Number(match[1]) : 0;
      inHunk = Boolean(currentPath && newLine > 0);
      continue;
    }
    if (!inHunk || !currentPath) continue;

    if (line.startsWith('+') && !line.startsWith('+++')) {
      const content = line.slice(1);
      const ruleIds = detectLine(content, { allowHeuristic: !isTestFixturePath(currentPath) });
      for (const ruleId of ruleIds) {
        addFinding(findings, ruleId, currentPath, newLine, {
          kind: 'git_history',
          revision: currentCommit
        });
      }
      newLine += 1;
    } else if (line.startsWith(' ')) {
      newLine += 1;
    } else if (line.startsWith('-') || line.startsWith('\\')) {
      // Removed/context metadata lines do not advance the new-file line number.
    } else if (line.startsWith('diff --git ')) {
      inHunk = false;
      currentPath = null;
    }
  }

  return commitsSeen;
}

function getBinaryHistoryPaths(root, commit, timeoutMs) {
  const result = gitResult(root, [
    '-c', 'core.quotePath=false',
    'show',
    '--numstat',
    '-z',
    '--format=',
    '--no-ext-diff',
    '--no-textconv',
    '--no-renames',
    '--diff-merges=first-parent',
    commit
  ], {
    encoding: 'buffer',
    timeoutMs,
    maxBuffer: 4 * 1024 * 1024
  });
  if (!result.ok) return { ok: false, code: result.code, paths: [] };

  const paths = [];
  for (const entry of result.stdout.toString('utf8').split('\0').filter(Boolean)) {
    const firstTab = entry.indexOf('\t');
    const secondTab = firstTab < 0 ? -1 : entry.indexOf('\t', firstTab + 1);
    if (firstTab < 0 || secondTab < 0 ||
      entry.slice(0, firstTab) !== '-' || entry.slice(firstTab + 1, secondTab) !== '-') continue;
    const repoPath = normalizeRepoPath(entry.slice(secondTab + 1));
    if (repoPath && !isIgnoredPath(repoPath)) paths.push(safePathForOutput(repoPath));
  }
  return { ok: true, paths };
}

function scanGitHistory(root, findings, options) {
  const countResult = gitResult(root, ['rev-list', '--count', '--all'], {
    timeoutMs: options.gitTimeoutMs,
    maxBuffer: 1024 * 1024
  });
  if (!countResult.ok || !/^\d+\s*$/.test(String(countResult.stdout))) {
    return {
      complete: false,
      errorCode: countResult.code || 'INVALID_GIT_HISTORY_COUNT',
      commitsAvailable: null,
      commitsScanned: 0,
      outputBytes: 0
    };
  }

  const commitsAvailable = Number(String(countResult.stdout).trim());
  const historyLimit = Math.min(options.maxHistoryCommits, commitsAvailable);
  const listResult = gitResult(root, [
    'rev-list',
    '--all',
    '--max-count=' + String(historyLimit)
  ], {
    timeoutMs: options.gitTimeoutMs,
    maxBuffer: 4 * 1024 * 1024
  });
  if (!listResult.ok) {
    return {
      complete: false,
      errorCode: listResult.code,
      commitsAvailable,
      commitsScanned: 0,
      outputBytes: 0
    };
  }

  const commits = String(listResult.stdout).split(/\r?\n/).filter(Boolean);
  let commitsScanned = 0;
  let outputBytes = 0;
  let binaryPatches = 0;
  const binaryPaths = new Set();
  const batchSize = 25;
  const perBatchBufferBytes = 16 * 1024 * 1024;

  for (let offset = 0; offset < commits.length; offset += batchSize) {
    const batch = commits.slice(offset, offset + batchSize);
    const patchResult = gitResult(root, [
      '-c', 'core.quotePath=false',
      'show',
      '--format=commit %H',
      '--patch',
      '--no-ext-diff',
      '--no-textconv',
      '--diff-merges=first-parent',
      ...batch
    ], {
      encoding: 'buffer',
      timeoutMs: options.gitTimeoutMs,
      maxBuffer: perBatchBufferBytes
    });

    if (!patchResult.ok) {
      return {
        complete: false,
        errorCode: patchResult.code,
        commitsAvailable,
        commitsScanned,
        outputBytes
      };
    }

    const patchBytes = patchResult.stdout.length;
    if (outputBytes + patchBytes > options.maxHistoryOutputBytes) {
      return {
        complete: false,
        errorCode: 'HISTORY_OUTPUT_LIMIT_REACHED',
        commitsAvailable,
        commitsScanned,
        outputBytes
      };
    }

    const patchText = patchResult.stdout.toString('utf8');
    const batchBinaryPatches = (patchText.match(/^(?:Binary files .+ differ|GIT binary patch)$/gm) || []).length;
    binaryPatches += batchBinaryPatches;
    if (batchBinaryPatches > 0) {
      for (const commit of batch) {
        const binaryPathResult = getBinaryHistoryPaths(root, commit, options.gitTimeoutMs);
        if (!binaryPathResult.ok) {
          return {
            complete: false,
            errorCode: 'HISTORY_BINARY_PATH_INVENTORY_FAILED',
            commitsAvailable,
            commitsScanned,
            binaryPatches,
            binaryPaths: [...binaryPaths].sort().slice(0, MAX_RECORDED_SKIPPED_PATHS),
            binaryPathsTruncated: Math.max(0, binaryPaths.size - MAX_RECORDED_SKIPPED_PATHS),
            outputBytes
          };
        }
        for (const binaryPath of binaryPathResult.paths) binaryPaths.add(binaryPath);
      }
    }
    commitsScanned += parseHistoryPatch(patchText, findings);
    outputBytes += patchBytes;
  }

  const commitLimitReached = commitsAvailable > options.maxHistoryCommits;
  const complete = !commitLimitReached && binaryPatches === 0;
  return {
    complete,
    errorCode: commitLimitReached
      ? 'HISTORY_COMMIT_LIMIT_REACHED'
      : binaryPatches > 0 ? 'HISTORY_BINARY_PATCHES_SKIPPED' : null,
    commitsAvailable,
    commitsScanned,
    binaryPatches,
    binaryPaths: [...binaryPaths].sort().slice(0, MAX_RECORDED_SKIPPED_PATHS),
    binaryPathsTruncated: Math.max(0, binaryPaths.size - MAX_RECORDED_SKIPPED_PATHS),
    outputBytes
  };
}

function finalizeFindings(findings) {
  return [...findings.values()]
    .sort((left, right) =>
      left.path.localeCompare(right.path) ||
      left.line - right.line ||
      left.ruleId.localeCompare(right.ruleId))
    .slice(0, MAX_FINDINGS);
}

function scanRepository(root = process.cwd(), configuration = {}) {
  const resolvedRoot = path.resolve(root);
  const maxFileBytes = Number.isInteger(configuration.maxFileBytes) && configuration.maxFileBytes > 0
    ? configuration.maxFileBytes : DEFAULT_MAX_FILE_BYTES;
  const options = {
    includeHistory: configuration.includeHistory === true,
    maxHistoryCommits: Number.isInteger(configuration.maxHistoryCommits) && configuration.maxHistoryCommits > 0
      ? configuration.maxHistoryCommits : DEFAULT_MAX_HISTORY_COMMITS,
    maxHistoryOutputBytes: Number.isInteger(configuration.maxHistoryOutputBytes) && configuration.maxHistoryOutputBytes > 1024
      ? configuration.maxHistoryOutputBytes : DEFAULT_MAX_HISTORY_OUTPUT_BYTES,
    gitTimeoutMs: Number.isInteger(configuration.gitTimeoutMs) && configuration.gitTimeoutMs > 0
      ? configuration.gitTimeoutMs : DEFAULT_GIT_TIMEOUT_MS
  };

  const sourceRevision = getHeadRevision(resolvedRoot);
  const findings = new Map();
  const workingTree = scanWorkingTree(resolvedRoot, findings, maxFileBytes);
  const history = options.includeHistory
    ? scanGitHistory(resolvedRoot, findings, options)
    : null;
  const finalized = finalizeFindings(findings);
  const truncatedFindings = findings.overflow === true || findings.size > MAX_FINDINGS;
  const complete = workingTree.complete &&
    (!options.includeHistory || (history && history.complete)) &&
    !truncatedFindings;

  return {
    schemaVersion: SCHEMA_VERSION,
    scanner: { name: SCANNER_NAME, version: SCANNER_VERSION, rulesVersion: '2026-12-05.1' },
    sourceRevision,
    status: !complete ? 'PARTIAL' : finalized.length ? 'FINDINGS' : 'CLEAN',
    coverage: {
      complete,
      workingTree,
      history,
      findingsTruncated: truncatedFindings,
      maximumFindings: MAX_FINDINGS
    },
    findings: finalized
  };
}

function toSarif(report, configuration = {}) {
  const rules = Array.isArray(configuration.rules) ? configuration.rules : RULES;
  const scannerName = configuration.scannerName || SCANNER_NAME;
  const scannerVersion = configuration.scannerVersion || SCANNER_VERSION;
  const automationId = configuration.automationId || 'virgoscorpio.internal-secret-scan/v1';
  const ruleIndexes = new Map(rules.map((rule, index) => [rule.id, index]));
  const results = report.findings.map(finding => ({
    ruleId: finding.ruleId,
    ruleIndex: ruleIndexes.has(finding.ruleId) ? ruleIndexes.get(finding.ruleId) : -1,
    level: finding.severity === 'high' ? 'error' : 'warning',
    message: { text: finding.message },
    locations: [{
      physicalLocation: {
        artifactLocation: { uri: finding.path },
        region: { startLine: finding.line }
      }
    }],
    partialFingerprints: { 'virgoscorpio/v1': finding.fingerprint },
    properties: {
      confidence: finding.confidence,
      sources: finding.sources
    }
  }));

  return {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [{
      tool: {
        driver: {
          name: scannerName,
          semanticVersion: scannerVersion,
          rules: rules.map(rule => ({
            id: rule.id,
            name: rule.name,
            shortDescription: { text: rule.description },
            defaultConfiguration: { level: rule.severity === 'high' ? 'error' : 'warning' }
          }))
        }
      },
      automationDetails: { id: automationId },
      properties: {
        schemaVersion: report.schemaVersion,
        sourceRevision: report.sourceRevision,
        status: report.status,
        coverage: report.coverage
      },
      results
    }]
  };
}

function parseArguments(argv) {
  const options = {
    root: process.cwd(),
    format: 'json',
    includeHistory: false,
    maxHistoryCommits: DEFAULT_MAX_HISTORY_COMMITS,
    maxFileBytes: DEFAULT_MAX_FILE_BYTES,
    maxHistoryOutputBytes: DEFAULT_MAX_HISTORY_OUTPUT_BYTES
  };

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--help' || argument === '-h') {
      options.help = true;
    } else if (argument === '--history') {
      options.includeHistory = true;
    } else if (argument === '--root') {
      options.root = argv[++index];
    } else if (argument.startsWith('--root=')) {
      options.root = argument.slice('--root='.length);
    } else if (argument === '--format') {
      options.format = argv[++index];
    } else if (argument.startsWith('--format=')) {
      options.format = argument.slice('--format='.length);
    } else if (argument === '--max-history-commits') {
      options.maxHistoryCommits = Number(argv[++index]);
    } else if (argument.startsWith('--max-history-commits=')) {
      options.maxHistoryCommits = Number(argument.slice('--max-history-commits='.length));
    } else if (argument === '--max-file-bytes') {
      options.maxFileBytes = Number(argv[++index]);
    } else if (argument.startsWith('--max-file-bytes=')) {
      options.maxFileBytes = Number(argument.slice('--max-file-bytes='.length));
    } else {
      throw new Error('Unknown scanner option: ' + argument);
    }
  }

  if (!['json', 'sarif'].includes(options.format)) throw new Error('Format must be json or sarif.');
  if (!Number.isInteger(options.maxHistoryCommits) || options.maxHistoryCommits < 1) {
    throw new Error('Maximum history commits must be a positive integer.');
  }
  if (!Number.isInteger(options.maxFileBytes) || options.maxFileBytes < 1) {
    throw new Error('Maximum file size must be a positive integer.');
  }
  if (typeof options.root !== 'string' || !options.root.trim()) throw new Error('Repository root is required.');
  return options;
}

function renderHelp() {
  return [
    'VirgoScorpio Hub internal secret scanner',
    '',
    'Usage:',
    '  node scripts/security/secret-scan.js [--history] [--format json|sarif]',
    '      [--root PATH] [--max-history-commits N] [--max-file-bytes N]',
    '',
    'The scanner is read-only, dependency-free, and reports locations and redacted fingerprints only.',
    'Git-history scanning is bounded and reports PARTIAL when its configured commit limit is exceeded.',
    'Exit codes: 0 = clean and complete; 1 = findings; 2 = incomplete/error.',
    ''
  ].join('\n');
}

function main(argv = process.argv.slice(2)) {
  let options;
  try {
    options = parseArguments(argv);
  } catch (error) {
    process.stderr.write('Internal secret scanner: ' + error.message + '\n');
    process.exitCode = 2;
    return;
  }

  if (options.help) {
    process.stdout.write(renderHelp());
    return;
  }

  const report = scanRepository(options.root, options);
  const output = options.format === 'sarif' ? toSarif(report) : report;
  process.stdout.write(JSON.stringify(output, null, 2) + '\n');

  if (report.status === 'PARTIAL') process.exitCode = 2;
  else if (report.findings.length) process.exitCode = 1;
}

if (require.main === module) main();

module.exports = {
  SCANNER_NAME,
  SCANNER_VERSION,
  SCHEMA_VERSION,
  RULES,
  detectLine,
  fingerprintFor,
  normalizeRepoPath,
  safePathForOutput,
  isIgnoredPath,
  isTestFixturePath,
  getHeadRevision,
  finalizeFindings,
  scanRepository,
  scanWorkingTree,
  scanGitHistory,
  toSarif,
  parseArguments,
  renderHelp,
  main
};
