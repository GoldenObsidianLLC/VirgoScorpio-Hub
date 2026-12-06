'use strict';

/**
 * Offline dependency/SBOM evidence reconciliation.
 *
 * Consumes package-lock, CycloneDX and existing npm audit JSON artifacts.
 * Does not contact registries, mutate dependencies, suppress advisories or
 * claim a human dependency/license review has been completed.
 */

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { normalizeSbom } = require('../normalize-sbom');

const TOOL_NAME = 'virgoscorpio-internal-dependency-reconciler';
const TOOL_VERSION = '0.1.0';
const SCHEMA_VERSION = 1;
const MAX_INPUT_BYTES = 64 * 1024 * 1024;
const SEVERITIES = Object.freeze(['info', 'low', 'moderate', 'high', 'critical']);

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function compareText(left, right) {
  return String(left ?? '').localeCompare(String(right ?? ''));
}

function sortedUnique(values) {
  return [...new Set(values.filter(value => typeof value === 'string' && value.trim()))].sort(compareText);
}

function isObject(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function isCount(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

function identityOf(name, version) {
  if (typeof name !== 'string' || !name.trim() ||
      typeof version !== 'string' || !version.trim()) return null;
  return name.trim() + '@' + version.trim();
}

function packageNameFromInstallPath(installPath) {
  const normalized = String(installPath || '').replace(/\\/g, '/');
  const marker = 'node_modules/';
  const index = normalized.lastIndexOf(marker);
  if (index < 0) return null;
  const parts = normalized.slice(index + marker.length).split('/').filter(Boolean);
  if (!parts.length) return null;
  if (parts[0].startsWith('@')) return parts.length > 1 ? parts[0] + '/' + parts[1] : null;
  return parts[0];
}

function packageNameFromPurl(purl) {
  if (typeof purl !== 'string' || !purl.startsWith('pkg:npm/')) return null;
  const value = purl.slice(8).split(/[?#]/, 1)[0];
  const index = value.lastIndexOf('@');
  if (index <= 0) return null;
  try { return decodeURIComponent(value.slice(0, index)); }
  catch { return null; }
}

function packageVersionFromPurl(purl) {
  if (typeof purl !== 'string' || !purl.startsWith('pkg:npm/')) return null;
  const value = purl.slice(8).split(/[?#]/, 1)[0];
  const index = value.lastIndexOf('@');
  if (index <= 0 || index === value.length - 1) return null;
  try { return decodeURIComponent(value.slice(index + 1)); }
  catch { return null; }
}

function rootDependencyTypes(manifest) {
  const result = new Map();
  for (const [field, kind] of [
    ['dependencies', 'production'],
    ['optionalDependencies', 'optional'],
    ['devDependencies', 'development'],
    ['peerDependencies', 'peer']
  ]) {
    const group = isObject(manifest[field]) ? manifest[field] : {};
    for (const name of Object.keys(group)) {
      if (!result.has(name) || kind === 'optional') result.set(name, kind);
    }
  }
  return result;
}

function indexLockfile(lockfile, manifest) {
  if (!isObject(lockfile) || !isObject(lockfile.packages)) {
    throw new TypeError('package-lock must contain a packages object.');
  }
  if (lockfile.lockfileVersion !== 3) {
    throw new Error('Only package-lock version 3 is supported.');
  }

  const root = lockfile.packages[''];
  if (!isObject(root) || root.name !== manifest.name || root.version !== manifest.version) {
    throw new Error('package-lock root name/version does not match package.json.');
  }

  const directTypes = rootDependencyTypes(manifest);
  const packages = new Map();
  const links = new Map();
  const issues = [];

  for (const [installPath, entry] of Object.entries(lockfile.packages)) {
    if (!installPath || !isObject(entry)) continue;
    if (entry.link === true) {
      if (typeof entry.resolved === 'string') {
        links.set(installPath, entry.resolved.replace(/\\/g, '/').replace(/^\.\//, ''));
      } else {
        issues.push({ code: 'LOCK_LINK_TARGET_MISSING', severity: 'warning', installPath });
      }
      continue;
    }
    if (typeof entry.version !== 'string' || !entry.version.trim()) continue;

    const name = typeof entry.name === 'string' && entry.name.trim()
      ? entry.name.trim() : packageNameFromInstallPath(installPath);
    if (!name) {
      issues.push({ code: 'LOCK_PACKAGE_NAME_UNRESOLVED', severity: 'warning', installPath });
      continue;
    }
    const installName = packageNameFromInstallPath(installPath);
    const directType = installName && installPath === 'node_modules/' + installName
      ? directTypes.get(installName) || null
      : null;
    packages.set(installPath, {
      name,
      version: entry.version,
      identity: identityOf(name, entry.version),
      installPath,
      direct: Boolean(directType),
      directType,
      development: entry.dev === true || entry.devOptional === true,
      devOptional: entry.devOptional === true,
      optional: entry.optional === true,
      peer: entry.peer === true,
      hasInstallScript: entry.hasInstallScript === true,
      license: typeof entry.license === 'string' ? entry.license : null,
      integrityPresent: typeof entry.integrity === 'string' && entry.integrity.length > 0
    });
  }

  for (const [linkPath, targetPath] of links) {
    const target = packages.get(targetPath);
    if (target) {
      const installName = packageNameFromInstallPath(linkPath);
      const directType = installName && linkPath === 'node_modules/' + installName
        ? directTypes.get(installName) || null
        : null;
      packages.set(linkPath, {
        ...target,
        installPath: linkPath,
        direct: Boolean(directType),
        directType,
        linkedTarget: targetPath
      });
    } else {
      issues.push({
        code: 'LOCK_LINK_TARGET_UNRESOLVED',
        severity: 'warning',
        installPath: linkPath,
        targetPath
      });
    }
  }
  return { root, packages, issues };
}

function licenseLabels(component) {
  const values = [];
  for (const entry of (Array.isArray(component?.licenses) ? component.licenses : [])) {
    if (typeof entry?.expression === 'string' && entry.expression.trim()) {
      values.push(entry.expression.trim());
    } else if (typeof entry?.license?.id === 'string' && entry.license.id.trim()) {
      values.push(entry.license.id.trim());
    } else if (typeof entry?.license?.name === 'string' && entry.license.name.trim()) {
      values.push(entry.license.name.trim());
    }
  }
  return sortedUnique(values);
}

function indexSbom(sbom, manifest) {
  if (!isObject(sbom) || sbom.bomFormat !== 'CycloneDX' ||
      !Array.isArray(sbom.components) || !Array.isArray(sbom.dependencies)) {
    throw new TypeError('SBOM must be a CycloneDX document with components and dependencies arrays.');
  }
  // The shared normalizer validates root type, bom-ref, PURL and declared
  // license; retain an explicit version check because it normalizes display fields.
  const inputRoot = sbom.metadata?.component;
  if (!isObject(inputRoot) || inputRoot.version !== manifest.version) {
    throw new Error('CycloneDX root package identity does not match package.json.');
  }
  // Normalize a clone so reconciliation never mutates the caller's parsed evidence.
  const normalizedSbom = normalizeSbom(structuredClone(sbom), manifest);
  const root = normalizedSbom.metadata.component;
  const rootIdentity = identityOf(manifest.name, manifest.version);

  const components = new Map();
  const issues = [];
  for (const component of sbom.components) {
    if (!isObject(component)) {
      issues.push({ code: 'SBOM_COMPONENT_INVALID', severity: 'warning' });
      continue;
    }
    const name = typeof component.name === 'string' && component.name.trim()
      ? component.name.trim() : packageNameFromPurl(component.purl);
    const version = typeof component.version === 'string' && component.version.trim()
      ? component.version.trim() : packageVersionFromPurl(component.purl);
    const identity = identityOf(name, version);
    if (!identity) {
      issues.push({
        code: 'SBOM_COMPONENT_IDENTITY_UNRESOLVED',
        severity: 'warning',
        bomRef: typeof component['bom-ref'] === 'string' ? component['bom-ref'] : null
      });
      continue;
    }
    if (identity === rootIdentity) continue;

    const purlName = packageNameFromPurl(component.purl);
    const purlVersion = packageVersionFromPurl(component.purl);
    if ((purlName && purlName !== name) || (purlVersion && purlVersion !== version)) {
      issues.push({
        code: 'SBOM_COMPONENT_PURL_MISMATCH',
        severity: 'warning',
        identity,
        bomRef: typeof component['bom-ref'] === 'string' ? component['bom-ref'] : null
      });
    }

    const existing = components.get(identity);
    if (!existing) {
      components.set(identity, {
        name,
        version,
        identity,
        licenses: licenseLabels(component),
        bomRefs: typeof component['bom-ref'] === 'string' ? [component['bom-ref']] : []
      });
    } else {
      existing.licenses = sortedUnique([...existing.licenses, ...licenseLabels(component)]);
      if (typeof component['bom-ref'] === 'string') existing.bomRefs.push(component['bom-ref']);
    }
  }
  return { root, components, issues };
}

function auditSummary(report, scope) {
  if (!isObject(report) || !isObject(report.metadata) ||
      !isObject(report.metadata.vulnerabilities) || !isObject(report.vulnerabilities)) {
    throw new TypeError('npm audit JSON must contain metadata.vulnerabilities and vulnerabilities objects.');
  }
  const raw = report.metadata.vulnerabilities;
  const counts = {};
  for (const severity of SEVERITIES) {
    const value = raw[severity] ?? 0;
    if (!isCount(value)) throw new TypeError('Invalid npm audit severity count: ' + severity);
    counts[severity] = value;
  }
  const total = raw.total;
  if (!isCount(total) || SEVERITIES.reduce((sum, key) => sum + counts[key], 0) !== total) {
    throw new TypeError('npm audit severity counters do not reconcile to total.');
  }
  const dependencies = isObject(report.metadata.dependencies) ? report.metadata.dependencies : {};
  return {
    scope,
    auditReportVersion: report.auditReportVersion ?? null,
    total,
    ...counts,
    packageRecords: Object.keys(report.vulnerabilities).length,
    dependencyCounts: {
      prod: dependencies.prod ?? null,
      dev: dependencies.dev ?? null,
      optional: dependencies.optional ?? null,
      peer: dependencies.peer ?? null,
      peerOptional: dependencies.peerOptional ?? null,
      total: dependencies.total ?? null
    }
  };
}

function normalizeVia(value) {
  if (typeof value === 'string' && value.trim()) return { dependencyName: value.trim() };
  if (!isObject(value)) return null;
  return {
    advisoryId: value.source === undefined || value.source === null ? null : String(value.source),
    title: typeof value.title === 'string' ? value.title : null,
    url: typeof value.url === 'string' ? value.url : null,
    severity: typeof value.severity === 'string' ? value.severity.toLowerCase() : null,
    range: typeof value.range === 'string' ? value.range : null,
    cwe: sortedUnique(Array.isArray(value.cwe) ? value.cwe.map(String) : [])
  };
}

function normalizeFixAvailable(value) {
  if (typeof value === 'boolean') return { available: value };
  if (!isObject(value)) return null;
  return {
    available: true,
    name: typeof value.name === 'string' ? value.name : null,
    version: typeof value.version === 'string' ? value.version : null,
    isSemVerMajor: typeof value.isSemVerMajor === 'boolean' ? value.isSemVerMajor : null
  };
}

function indexAudit(report, scope, lockIndex) {
  const summary = auditSummary(report, scope);
  const findings = [];
  const issues = [];

  for (const [packageKey, vulnerability] of Object.entries(report.vulnerabilities)) {
    if (!isObject(vulnerability)) {
      issues.push({ code: 'AUDIT_PACKAGE_RECORD_INVALID', severity: 'warning', scope, packageName: packageKey });
      continue;
    }
    const packageName = typeof vulnerability.name === 'string' && vulnerability.name.trim()
      ? vulnerability.name.trim() : packageKey;
    const via = (Array.isArray(vulnerability.via) ? vulnerability.via : [])
      .map(normalizeVia).filter(Boolean);
    const advisories = via.filter(item => item.advisoryId || item.title || item.url);
    const viaDependencies = sortedUnique(via.map(item => item.dependencyName));
    const nodes = sortedUnique(Array.isArray(vulnerability.nodes) ? vulnerability.nodes : []);

    if (!nodes.length) {
      issues.push({ code: 'AUDIT_NODE_PATHS_MISSING', severity: 'warning', scope, packageName });
    }
    const resolvedNodes = nodes.length ? nodes : [null];
    for (const installPath of resolvedNodes) {
      const locked = installPath ? lockIndex.packages.get(installPath) : null;
      if (installPath && !locked) {
        issues.push({
          code: 'AUDIT_NODE_NOT_IN_LOCKFILE',
          severity: 'warning',
          scope,
          packageName,
          installPath
        });
      } else if (locked && locked.name !== packageName) {
        issues.push({
          code: 'AUDIT_LOCKFILE_PACKAGE_NAME_MISMATCH',
          severity: 'warning',
          scope,
          packageName,
          installPath,
          lockfilePackageName: locked.name
        });
      }
      if (scope === 'production' && locked?.development) {
        issues.push({
          code: 'PRODUCTION_AUDIT_INCLUDES_DEVELOPMENT_PACKAGE',
          severity: 'warning',
          scope,
          packageName,
          installPath
        });
      }

      const base = {
        scope,
        packageName,
        version: locked?.version ?? null,
        installPath,
        direct: locked ? locked.direct : vulnerability.isDirect === true,
        viaDependencies,
        fixAvailable: normalizeFixAvailable(vulnerability.fixAvailable),
        mapping: locked ? 'LOCKFILE_MATCHED' : 'UNRESOLVED'
      };
      const records = advisories.length
        ? advisories
        : [{ advisoryId: null, title: null, url: null, severity: null, range: null, cwe: [] }];
      for (const advisory of records) {
        const severity = advisory.severity ||
          (typeof vulnerability.severity === 'string' ? vulnerability.severity.toLowerCase() : 'unknown');
        const signature = [
          scope, packageName, locked?.version || '', installPath || '', advisory.advisoryId || '', advisory.title || ''
        ].join('\u001f');
        findings.push({
          ...base,
          advisoryId: advisory.advisoryId,
          title: advisory.title,
          url: advisory.url,
          severity,
          range: advisory.range || (typeof vulnerability.range === 'string' ? vulnerability.range : null),
          cwe: advisory.cwe || [],
          fingerprint: sha256(Buffer.from(signature, 'utf8'))
        });
      }
    }
  }

  findings.sort((a, b) =>
    compareText(a.scope, b.scope) ||
    compareText(a.packageName, b.packageName) ||
    compareText(a.installPath, b.installPath) ||
    compareText(a.advisoryId, b.advisoryId)
  );
  issues.sort((a, b) =>
    compareText(a.code, b.code) ||
    compareText(a.packageName, b.packageName) ||
    compareText(a.installPath, b.installPath)
  );
  return { summary, findings, issues };
}

function summarizeLockfile(lockIndex) {
  const records = [...lockIndex.packages.values()];
  return {
    lockfileVersion: 3,
    packagePathCount: records.length,
    uniquePackageIdentities: new Set(records.map(record => record.identity)).size,
    directPackagePaths: records.filter(record => record.direct).length,
    transitivePackagePaths: records.filter(record => !record.direct).length,
    developmentPackagePaths: records.filter(record => record.development).length,
    devOptionalPackagePaths: records.filter(record => record.devOptional).length,
    optionalPackagePaths: records.filter(record => record.optional).length,
    peerPackagePaths: records.filter(record => record.peer).length,
    packagesWithInstallScripts: records.filter(record => record.hasInstallScript).length,
    packagesWithIntegrity: records.filter(record => record.integrityPresent).length
  };
}

function reconcileEvidence({
  manifest,
  lockfile,
  sbom,
  auditAll,
  auditProduction,
  sourceRevision,
  inputDigests = {}
}) {
  if (!isObject(manifest) || typeof manifest.name !== 'string' || typeof manifest.version !== 'string') {
    throw new TypeError('package.json manifest name/version are required.');
  }
  if (typeof sourceRevision !== 'string' || !/^[0-9a-f]{40}$/i.test(sourceRevision)) {
    throw new TypeError('A full 40-character Git source revision is required.');
  }

  const lockIndex = indexLockfile(lockfile, manifest);
  const sbomIndex = indexSbom(sbom, manifest);
  const allAudit = indexAudit(auditAll, 'all', lockIndex);
  const productionAudit = indexAudit(auditProduction, 'production', lockIndex);

  const issues = [
    ...lockIndex.issues,
    ...sbomIndex.issues,
    ...allAudit.issues,
    ...productionAudit.issues
  ];
  const expectedProduction = new Map();
  for (const record of lockIndex.packages.values()) {
    if (!record.development) expectedProduction.set(record.identity, record);
  }

  const missingPackages = [];
  for (const [identity, record] of expectedProduction) {
    if (!sbomIndex.components.has(identity)) {
      const missing = {
        identity,
        name: record.name,
        version: record.version,
        installPath: record.installPath
      };
      missingPackages.push(missing);
      issues.push({
        code: 'SBOM_MISSING_LOCKFILE_PACKAGE',
        severity: 'warning',
        packageName: record.name,
        version: record.version,
        installPath: record.installPath
      });
    }
  }

  const extraComponents = [];
  for (const [identity, component] of sbomIndex.components) {
    if (!expectedProduction.has(identity)) {
      extraComponents.push(identity);
      issues.push({
        code: 'SBOM_COMPONENT_NOT_IN_PRODUCTION_LOCK_SCOPE',
        severity: 'warning',
        packageName: component.name,
        version: component.version,
        bomRefs: component.bomRefs
      });
    }
  }

  const unidentifiedLicenses = [];
  for (const component of sbomIndex.components.values()) {
    if (component.licenses.length) continue;
    const lockRecord = [...lockIndex.packages.values()].find(record => record.identity === component.identity);
    const missing = {
      identity: component.identity,
      name: component.name,
      version: component.version,
      lockfileLicense: lockRecord?.license ?? null,
      bomRefs: component.bomRefs
    };
    unidentifiedLicenses.push(missing);
    issues.push({
      code: 'SBOM_LICENSE_UNIDENTIFIED',
      severity: 'warning',
      packageName: component.name,
      version: component.version,
      lockfileLicense: lockRecord?.license ?? null,
      bomRefs: component.bomRefs
    });
  }

  for (const finding of productionAudit.findings) {
    const existsInFull = allAudit.findings.some(candidate =>
      candidate.packageName === finding.packageName &&
      candidate.version === finding.version &&
      candidate.installPath === finding.installPath &&
      candidate.advisoryId === finding.advisoryId
    );
    if (!existsInFull) {
      issues.push({
        code: 'PRODUCTION_AUDIT_FINDING_NOT_IN_FULL_AUDIT',
        severity: 'warning',
        packageName: finding.packageName,
        version: finding.version,
        installPath: finding.installPath,
        advisoryId: finding.advisoryId
      });
    }
  }

  const findings = [...allAudit.findings, ...productionAudit.findings];
  const severityCounts = Object.fromEntries(SEVERITIES.map(severity => [
    severity,
    allAudit.summary[severity]
  ]));
  const findingCountsBySeverity = Object.fromEntries(SEVERITIES.map(severity => [
    severity,
    allAudit.findings.filter(finding => finding.severity === severity).length
  ]));
  issues.sort((a, b) =>
    compareText(a.code, b.code) ||
    compareText(a.packageName, b.packageName) ||
    compareText(a.installPath, b.installPath)
  );

  const status = issues.length > 0 ? 'PARTIAL' : findings.length > 0 ? 'FINDINGS' : 'CLEAN';
  return {
    schemaVersion: SCHEMA_VERSION,
    tool: { name: TOOL_NAME, version: TOOL_VERSION },
    sourceRevision: sourceRevision.toLowerCase(),
    status,
    coverage: {
      complete: issues.length === 0,
      lockfile: true,
      sbom: true,
      auditAll: true,
      auditProduction: true
    },
    inputs: {
      packageLockSha256: inputDigests.packageLockSha256 || null,
      sbomSha256: inputDigests.sbomSha256 || null,
      auditAllSha256: inputDigests.auditAllSha256 || null,
      auditProductionSha256: inputDigests.auditProductionSha256 || null
    },
    package: { name: manifest.name, version: manifest.version, license: manifest.license || null },
    lockfile: summarizeLockfile(lockIndex),
    sbom: {
      format: 'CycloneDX',
      specVersion: sbom.specVersion || null,
      components: sbomIndex.components.size,
      expectedProductionPackageIdentities: expectedProduction.size,
      matchedProductionPackageIdentities: expectedProduction.size - missingPackages.length,
      missingPackages,
      extraComponents: extraComponents.sort(compareText),
      unidentifiedLicenses
    },
    audits: { all: allAudit.summary, production: productionAudit.summary },
    findings,
    // severityCounts exactly mirrors npm's summary; findingCountsBySeverity counts
    // expanded per-install-path/per-advisory evidence rows.
    severityCounts,
    findingCountsBySeverity,
    reconciliationIssues: issues
  };
}

function renderAuditSummary(report) {
  const summary = auditSummary(report, 'summary');
  if (summary.total === 0) return 'found 0 vulnerabilities';
  const breakdown = SEVERITIES
    .filter(severity => summary[severity] > 0)
    .map(severity => summary[severity] + ' ' + severity);
  return 'found ' + summary.total + ' vulnerabilities (' + breakdown.join(', ') + ')';
}

function auditGateExitCode(report) {
  const summary = auditSummary(report, 'summary');
  // Match the existing npm audit --audit-level=high CI policy.
  return summary.high > 0 || summary.critical > 0 ? 1 : 0;
}

function sameFileIdentity(left, right) {
  return left.dev === right.dev && left.ino === right.ino;
}

function sameFileVersion(left, right) {
  return sameFileIdentity(left, right) &&
    left.size === right.size &&
    left.mtimeMs === right.mtimeMs &&
    left.ctimeMs === right.ctimeMs;
}

function readBoundedDescriptor(descriptor, maximumBytes) {
  const chunks = [];
  const block = Buffer.allocUnsafe(64 * 1024);
  let totalBytes = 0;

  while (true) {
    const remaining = maximumBytes + 1 - totalBytes;
    if (remaining <= 0) {
      throw new Error('Input exceeds the 64 MiB size limit.');
    }
    const bytesRead = fs.readSync(descriptor, block, 0, Math.min(block.length, remaining), null);
    if (bytesRead === 0) break;
    totalBytes += bytesRead;
    if (totalBytes > maximumBytes) {
      throw new Error('Input exceeds the 64 MiB size limit.');
    }
    chunks.push(Buffer.from(block.subarray(0, bytesRead)));
  }
  return Buffer.concat(chunks, totalBytes);
}

function readJsonInput(filePath, label) {
  const absolutePath = path.resolve(filePath);
  let descriptor;

  try {
    // Open first, then validate and read only through the opened descriptor.
    // O_NOFOLLOW prevents symlink traversal where supported; the post-open
    // lstat/fstat identity comparison rejects ordinary symlink inputs on
    // platforms where the flag is unavailable without introducing a
    // path-check-then-path-read race.
    const noFollow = Number.isInteger(fs.constants.O_NOFOLLOW) ? fs.constants.O_NOFOLLOW : 0;
    try {
      descriptor = fs.openSync(absolutePath, fs.constants.O_RDONLY | noFollow);
    } catch (error) {
      if (error?.code === 'ELOOP') {
        throw new Error(label + ' input must not be a symbolic link: ' + filePath);
      }
      throw error;
    }
    const opened = fs.fstatSync(descriptor);
    const pathAfterOpen = fs.lstatSync(absolutePath);
    if (!opened.isFile() ||
        !pathAfterOpen.isFile() ||
        pathAfterOpen.isSymbolicLink() ||
        !sameFileIdentity(opened, pathAfterOpen)) {
      throw new Error(label + ' input is not a stable regular non-symlink file: ' + filePath);
    }
    if (opened.size > MAX_INPUT_BYTES) {
      throw new Error(label + ' exceeds the 64 MiB size limit.');
    }

    // The file remains anchored to descriptor even if its pathname is later
    // replaced; fstat detects in-place mutation while bounded reads are active.
    const bytes = readBoundedDescriptor(descriptor, MAX_INPUT_BYTES);
    const afterRead = fs.fstatSync(descriptor);
    if (!sameFileVersion(opened, afterRead)) {
      throw new Error(label + ' input changed while it was being read.');
    }

    let value;
    try { value = JSON.parse(bytes.toString('utf8')); }
    catch (error) { throw new Error(label + ' is not valid JSON: ' + error.message); }
    return { value, digest: sha256(bytes), path: absolutePath };
  } finally {
    if (descriptor !== undefined) fs.closeSync(descriptor);
  }
}

function gitRevision(root) {
  const result = spawnSync('git', ['rev-parse', 'HEAD'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 1024 * 1024,
    timeout: 5000,
    windowsHide: true,
    shell: false
  });
  if (result.error || result.status !== 0) return null;
  const revision = String(result.stdout || '').trim();
  return /^[0-9a-f]{40}$/i.test(revision) ? revision.toLowerCase() : null;
}

function parseArguments(argv) {
  const allowed = new Set([
    '--lockfile', '--sbom', '--audit-all', '--audit-production',
    '--source-revision', '--output', '--audit-summary'
  ]);
  const result = {};
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (flag === '--help' || flag === '-h') {
      result.help = true;
      continue;
    }
    if (!allowed.has(flag)) throw new Error('Unknown argument: ' + flag);
    if (Object.prototype.hasOwnProperty.call(result, flag)) throw new Error('Duplicate argument: ' + flag);
    const value = argv[index + 1];
    if (!value || value.startsWith('--')) throw new Error('Missing value for ' + flag);
    result[flag] = value;
    index += 1;
  }
  if (result['--audit-summary'] &&
      Object.keys(result).some(key => key !== '--audit-summary' && key !== 'help')) {
    throw new Error('--audit-summary cannot be combined with reconciliation inputs.');
  }
  return result;
}

function writeAtomic(targetPath, content) {
  const absolutePath = path.resolve(targetPath);
  fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
  const temporaryPath = absolutePath + '.' + process.pid + '.tmp';
  try {
    fs.writeFileSync(temporaryPath, content, { flag: 'wx' });
    fs.renameSync(temporaryPath, absolutePath);
  } catch (error) {
    try { fs.rmSync(temporaryPath, { force: true }); } catch {}
    throw error;
  }
}

function usage() {
  return [
    'VirgoScorpio Hub dependency/SBOM evidence reconciler',
    '',
    'Usage:',
    '  node scripts/security/dependency-reconcile.js [options]',
    '  node scripts/security/dependency-reconcile.js --audit-summary REPORT.json',
    '',
    'Options:',
    '  --lockfile PATH          package-lock.json (default: package-lock.json)',
    '  --sbom PATH              CycloneDX SBOM (default: artifacts/virgoscorpio-hub.sbom.cdx.json)',
    '  --audit-all PATH         Full npm audit --json report',
    '  --audit-production PATH  npm audit --omit=dev --json report',
    '  --source-revision SHA    Exact 40-character Git revision (default: git HEAD)',
    '  --output PATH            Write deterministic JSON evidence (default: stdout)',
    '',
    'Offline/read-only. No registry access, dependency changes or automated risk acceptance.'
  ].join('\n') + '\n';
}

function main(argv = process.argv.slice(2)) {
  const options = parseArguments(argv);
  if (options.help) {
    process.stdout.write(usage());
    return 0;
  }
  const root = path.resolve(__dirname, '../..');

  if (options['--audit-summary']) {
    const audit = readJsonInput(options['--audit-summary'], 'npm audit');
    process.stdout.write(renderAuditSummary(audit.value) + '\n');
    return auditGateExitCode(audit.value);
  }

  const lock = readJsonInput(options['--lockfile'] || path.join(root, 'package-lock.json'), 'package-lock');
  const sbom = readJsonInput(options['--sbom'] || path.join(root, 'artifacts/virgoscorpio-hub.sbom.cdx.json'), 'CycloneDX SBOM');
  const auditAll = readJsonInput(options['--audit-all'] || path.join(root, 'artifacts/evidence/npm-audit-all.json'), 'Full npm audit');
  const auditProduction = readJsonInput(options['--audit-production'] || path.join(root, 'artifacts/evidence/npm-audit-production.json'), 'Production npm audit');
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const sourceRevision = options['--source-revision'] || gitRevision(root);
  if (!sourceRevision) throw new Error('Unable to determine an exact Git source revision.');

  const report = reconcileEvidence({
    manifest,
    lockfile: lock.value,
    sbom: sbom.value,
    auditAll: auditAll.value,
    auditProduction: auditProduction.value,
    sourceRevision,
    inputDigests: {
      packageLockSha256: lock.digest,
      sbomSha256: sbom.digest,
      auditAllSha256: auditAll.digest,
      auditProductionSha256: auditProduction.digest
    }
  });
  const serialized = JSON.stringify(report, null, 2) + '\n';
  if (options['--output'] && options['--output'] !== '-') {
    const output = path.resolve(options['--output']);
    if ([lock.path, sbom.path, auditAll.path, auditProduction.path].includes(output)) {
      throw new Error('Output path must not overwrite an evidence input.');
    }
    writeAtomic(output, serialized);
  } else {
    process.stdout.write(serialized);
  }
  if (report.findings.length > 0) return 1;
  return report.status === 'PARTIAL' ? 2 : 0;
}

if (require.main === module) {
  try { process.exitCode = main(); }
  catch (error) {
    console.error('Dependency reconciliation failed: ' + error.message);
    process.exitCode = 2;
  }
}

module.exports = {
  TOOL_NAME,
  TOOL_VERSION,
  packageNameFromInstallPath,
  packageNameFromPurl,
  packageVersionFromPurl,
  indexLockfile,
  indexSbom,
  auditSummary,
  auditGateExitCode,
  indexAudit,
  summarizeLockfile,
  reconcileEvidence,
  renderAuditSummary,
  readJsonInput,
  parseArguments,
  usage
};
