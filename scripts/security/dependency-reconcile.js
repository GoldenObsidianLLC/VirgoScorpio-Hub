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
      realInstallPath: installPath,
      direct: Boolean(directType),
      directType,
      dependencies: isObject(entry.dependencies) ? entry.dependencies : {},
      optionalDependencies: isObject(entry.optionalDependencies) ? entry.optionalDependencies : {},
      peerDependencies: isObject(entry.peerDependencies) ? entry.peerDependencies : {},
      peerDependenciesMeta: isObject(entry.peerDependenciesMeta) ? entry.peerDependenciesMeta : {},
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
        realInstallPath: targetPath,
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
  const refToIdentity = new Map();
  const issues = [];

  const registerRef = (reference, identity) => {
    if (typeof reference !== 'string' || !reference.trim()) return;
    const existing = refToIdentity.get(reference);
    if (existing && existing !== identity) {
      issues.push({
        code: 'SBOM_REFERENCE_IDENTITY_CONFLICT',
        severity: 'warning',
        reference,
        identities: sortedUnique([existing, identity])
      });
      return;
    }
    refToIdentity.set(reference, identity);
  };

  registerRef(root['bom-ref'], rootIdentity);
  registerRef(root.purl, rootIdentity);
  registerRef(rootIdentity, rootIdentity);
  for (const component of sbom.components) {
    if (!isObject(component)) {
      issues.push({ code: 'SBOM_COMPONENT_INVALID', severity: 'warning' });
      continue;
    }
    const displayName = typeof component.name === 'string' && component.name.trim()
      ? component.name.trim() : null;
    const purlName = packageNameFromPurl(component.purl);
    const purlVersion = packageVersionFromPurl(component.purl);
    // A CycloneDX component name is a display label, not necessarily the
    // package identity (for example, a local file: workspace can be displayed
    // using its directory name). Prefer the canonical package URL when present.
    // Preserve the original label for reviewer visibility without allowing it
    // to split the lockfile/SBOM identity graph.
    const name = purlName || displayName;
    const componentVersion = typeof component.version === 'string' && component.version.trim()
      ? component.version.trim() : null;
    const version = purlVersion || componentVersion;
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

    if (purlVersion && componentVersion && purlVersion !== componentVersion) {
      issues.push({
        code: 'SBOM_COMPONENT_PURL_MISMATCH',
        severity: 'warning',
        identity,
        componentVersion,
        purlVersion,
        bomRef: typeof component['bom-ref'] === 'string' ? component['bom-ref'] : null
      });
    }

    const displayNames = displayName && displayName !== name ? [displayName] : [];
    const existing = components.get(identity);
    if (!existing) {
      components.set(identity, {
        name,
        version,
        identity,
        displayNames,
        licenses: licenseLabels(component),
        bomRefs: typeof component['bom-ref'] === 'string' ? [component['bom-ref']] : []
      });
    } else {
      existing.displayNames = sortedUnique([...existing.displayNames, ...displayNames]);
      existing.licenses = sortedUnique([...existing.licenses, ...licenseLabels(component)]);
      if (typeof component['bom-ref'] === 'string') existing.bomRefs.push(component['bom-ref']);
    }
    registerRef(component['bom-ref'], identity);
    registerRef(component.purl, identity);
    registerRef(identity, identity);
  }
  return { root, components, refToIdentity, issues };
}

function resolveInstalledDependencyPath(packages, parentInstallPath, dependencyName) {
  const parent = packages.get(parentInstallPath);
  let current = parent?.realInstallPath || parentInstallPath || '';
  current = String(current).replace(/\/+$/, '');

  while (true) {
    const base = current ? current + '/node_modules' : 'node_modules';
    const candidate = base + '/' + dependencyName;
    if (packages.has(candidate)) return candidate;
    if (!current) break;

    current = path.posix.dirname(current);
    // A node_modules directory is a lookup boundary, not a package parent.
    if (path.posix.basename(current) === 'node_modules') {
      current = path.posix.dirname(current);
    }
    if (current === '.') current = '';
  }
  return null;
}

function collectDeclaredDependencies(source) {
  const declared = new Map();
  for (const [field, type] of [
    ['dependencies', 'required'],
    ['optionalDependencies', 'optional'],
    ['peerDependencies', 'peer']
  ]) {
    const group = isObject(source?.[field]) ? source[field] : {};
    for (const [name, range] of Object.entries(group)) {
      const existing = declared.get(name);
      if (!existing || type === 'optional') {
        const peerMeta = isObject(source?.peerDependenciesMeta?.[name])
          ? source.peerDependenciesMeta[name] : {};
        declared.set(name, {
          name,
          range: typeof range === 'string' ? range : null,
          type,
          optional: type === 'optional' || (type === 'peer' && peerMeta.optional === true)
        });
      }
    }
  }
  return [...declared.values()].sort((a, b) => compareText(a.name, b.name));
}

function dependencyEdgeKey(from, to) {
  return from + '\\u001f' + to;
}

function buildLockfileDependencyGraph(lockIndex, manifest) {
  const edges = new Map();
  const optionalOmissions = [];
  const issues = [];
  const parents = [{
    identity: identityOf(manifest.name, manifest.version),
    installPath: '',
    realInstallPath: '',
    source: manifest
  }];

  for (const record of lockIndex.packages.values()) {
    // Workspace/local-file packages are represented by both the real target
    // record and an installed symlink alias; only count the real package once.
    if (record.installPath !== record.realInstallPath) continue;
    if (record.development) continue;
    parents.push({
      identity: record.identity,
      installPath: record.installPath,
      realInstallPath: record.realInstallPath,
      optional: record.optional === true,
      source: {
        dependencies: record.dependencies,
        optionalDependencies: record.optionalDependencies,
        peerDependencies: record.peerDependencies,
        peerDependenciesMeta: record.peerDependenciesMeta
      }
    });
  }

  for (const parent of parents) {
    const dependencies = collectDeclaredDependencies(parent.source);
    for (const dependency of dependencies) {
      const targetPath = resolveInstalledDependencyPath(
        lockIndex.packages, parent.installPath, dependency.name
      );
      if (!targetPath) {
        if (dependency.optional || parent.optional) {
          optionalOmissions.push({
            from: parent.identity,
            fromInstallPath: parent.installPath || null,
            dependencyName: dependency.name,
            type: dependency.type
          });
        } else {
          issues.push({
            code: 'LOCKFILE_DEPENDENCY_TARGET_MISSING',
            severity: 'warning',
            from: parent.identity,
            fromInstallPath: parent.installPath || null,
            dependencyName: dependency.name
          });
        }
        continue;
      }

      const target = lockIndex.packages.get(targetPath);
      if (!target) continue;
      if (target.development) {
        if (dependency.optional || parent.optional) {
          optionalOmissions.push({
            from: parent.identity,
            fromInstallPath: parent.installPath || null,
            dependencyName: dependency.name,
            targetInstallPath: targetPath,
            type: dependency.type,
            omittedBecause: 'development-only lockfile entry'
          });
        } else {
          issues.push({
            code: 'LOCKFILE_PRODUCTION_EDGE_TARGETS_DEVELOPMENT_PACKAGE',
            severity: 'warning',
            from: parent.identity,
            fromInstallPath: parent.installPath || null,
            dependencyName: dependency.name,
            target: target.identity,
            targetInstallPath: targetPath
          });
        }
        continue;
      }

      const key = dependencyEdgeKey(parent.identity, target.identity);
      if (!edges.has(key)) {
        edges.set(key, {
          from: parent.identity,
          to: target.identity,
          dependencyName: dependency.name,
          fromInstallPath: parent.installPath || null,
          toInstallPath: targetPath,
          type: dependency.type,
          // Keep the source of optionality separate: an optional parent does not
          // make its own required child optional when that parent is present.
          dependencyOptional: dependency.optional === true,
          parentOptional: parent.optional === true,
          optional: dependency.optional || parent.optional
        });
      } else {
        // Merge install-path variants conservatively: an edge is omissible only
        // when every observed package path declares it optional and every
        // observed parent path is itself optional.
        const existing = edges.get(key);
        existing.dependencyOptional = existing.dependencyOptional && dependency.optional === true;
        existing.parentOptional = existing.parentOptional && parent.optional === true;
        existing.optional = existing.dependencyOptional || existing.parentOptional;
      }
    }
  }

  const sortedEdges = [...edges.values()].sort((a, b) =>
    compareText(a.from, b.from) || compareText(a.to, b.to) ||
    compareText(a.dependencyName, b.dependencyName)
  );
  optionalOmissions.sort((a, b) =>
    compareText(a.from, b.from) || compareText(a.dependencyName, b.dependencyName)
  );
  issues.sort((a, b) =>
    compareText(a.code, b.code) || compareText(a.from, b.from) ||
    compareText(a.dependencyName, b.dependencyName)
  );
  return { edges: sortedEdges, optionalOmissions, issues };
}

function buildSbomDependencyGraph(sbom, sbomIndex) {
  const edges = new Map();
  const representedIdentities = new Set();
  const issues = [];
  for (const dependency of sbom.dependencies) {
    if (!isObject(dependency) || typeof dependency.ref !== 'string') {
      issues.push({ code: 'SBOM_DEPENDENCY_RECORD_INVALID', severity: 'warning' });
      continue;
    }
    const from = sbomIndex.refToIdentity.get(dependency.ref);
    if (!from) {
      issues.push({
        code: 'SBOM_DEPENDENCY_REFERENCE_UNRESOLVED',
        severity: 'warning',
        reference: dependency.ref
      });
      continue;
    }
    representedIdentities.add(from);
    if (!Array.isArray(dependency.dependsOn)) {
      issues.push({
        code: 'SBOM_DEPENDENCY_TARGETS_INVALID',
        severity: 'warning',
        reference: dependency.ref
      });
      continue;
    }
    for (const targetRef of dependency.dependsOn) {
      const to = sbomIndex.refToIdentity.get(targetRef);
      if (!to) {
        issues.push({
          code: 'SBOM_DEPENDENCY_TARGET_UNRESOLVED',
          severity: 'warning',
          from,
          reference: dependency.ref,
          targetReference: targetRef
        });
        continue;
      }
      const key = dependencyEdgeKey(from, to);
      edges.set(key, { from, to });
    }
  }
  const rootIdentity = identityOf(sbomIndex.root.name, sbomIndex.root.version);
  const expectedNodes = new Set([rootIdentity, ...sbomIndex.components.keys()]);
  for (const identity of expectedNodes) {
    if (!representedIdentities.has(identity)) {
      issues.push({
        code: 'SBOM_DEPENDENCY_NODE_MISSING',
        severity: 'warning',
        identity
      });
    }
  }

  return {
    edges: [...edges.values()].sort((a, b) =>
      compareText(a.from, b.from) || compareText(a.to, b.to)
    ),
    issues: issues.sort((a, b) =>
      compareText(a.code, b.code) ||
      compareText(a.from, b.from) ||
      compareText(a.reference, b.reference) ||
      compareText(a.identity, b.identity)
    )
  };
}

function compareDependencyGraphs(lockGraph, sbomGraph, sbomComponents) {
  const lockEdges = new Map(lockGraph.edges.map(edge => [dependencyEdgeKey(edge.from, edge.to), edge]));
  const sbomEdges = new Map(sbomGraph.edges.map(edge => [dependencyEdgeKey(edge.from, edge.to), edge]));
  const missingEdges = [];
  const optionalEdgeOmissions = [];

  for (const [key, edge] of lockEdges) {
    if (sbomEdges.has(key)) continue;
    const sourcePresent = sbomComponents.has(edge.from);
    const targetPresent = sbomComponents.has(edge.to);
    const optionalDependencyOmitted = edge.dependencyOptional && !targetPresent;
    const optionalParentOmitted = edge.parentOptional && !sourcePresent;
    if (optionalDependencyOmitted || optionalParentOmitted) {
      optionalEdgeOmissions.push(edge);
    } else {
      // A required child of an optional package remains required in the SBOM
      // whenever the optional parent itself is present in that SBOM.
      missingEdges.push(edge);
    }
  }

  const extraEdges = [...sbomEdges.entries()]
    .filter(([key]) => !lockEdges.has(key))
    .map(([, edge]) => edge);
  return {
    status: missingEdges.length || extraEdges.length || lockGraph.issues.length || sbomGraph.issues.length
      ? 'PARTIAL' : 'MATCHED',
    lockfileEdgeCount: lockGraph.edges.length,
    sbomEdgeCount: sbomGraph.edges.length,
    matchedEdgeCount: lockGraph.edges.length - missingEdges.length - optionalEdgeOmissions.length,
    missingEdges,
    extraEdges,
    optionalOmissions: lockGraph.optionalOmissions,
    optionalEdgeOmissions,
    unresolvedLockfileEdges: lockGraph.issues,
    unresolvedSbomReferences: sbomGraph.issues
  };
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

function normalizeInstallPath(installPath) {
  return String(installPath || '').replace(/\\/g, '/');
}

function compareInstalledTree({ lockfile, installedLockfile, manifest }) {
  if (!isObject(lockfile) || lockfile.lockfileVersion !== 3 || !isObject(lockfile.packages)) {
    throw new TypeError('Committed package-lock must be npm lockfile version 3.');
  }
  if (!isObject(installedLockfile) || installedLockfile.lockfileVersion !== 3 ||
      !isObject(installedLockfile.packages)) {
    throw new TypeError('Installed hidden package-lock must be npm lockfile version 3.');
  }

  const lockIndex = indexLockfile(lockfile, manifest);
  const expected = new Map();
  const installed = new Map();
  const issues = [];
  const optionalOmissions = [];
  const missingRequired = [];
  const extraInstallPaths = [];
  const mismatches = [];
  const incoming = new Map();

  const normalizePackages = (source, label, destination) => {
    for (const [rawPath, entry] of Object.entries(source.packages)) {
      const installPath = normalizeInstallPath(rawPath);
      if (!installPath.startsWith('node_modules/')) continue;
      if (!isObject(entry)) {
        issues.push({ code: 'INSTALLED_TREE_PACKAGE_RECORD_INVALID', severity: 'warning', label, installPath });
        continue;
      }
      if (destination.has(installPath)) {
        issues.push({ code: 'INSTALLED_TREE_PACKAGE_PATH_DUPLICATE', severity: 'warning', label, installPath });
        continue;
      }
      destination.set(installPath, entry);
    }
  };

  normalizePackages(lockfile, 'committed', expected);
  normalizePackages(installedLockfile, 'installed', installed);

  if (isObject(installedLockfile.packages['']) &&
      (installedLockfile.packages[''].name !== manifest.name ||
       installedLockfile.packages[''].version !== manifest.version)) {
    issues.push({
      code: 'INSTALLED_TREE_ROOT_IDENTITY_MISMATCH',
      severity: 'warning',
      expected: identityOf(manifest.name, manifest.version),
      actual: identityOf(installedLockfile.packages[''].name, installedLockfile.packages[''].version)
    });
  }

  // Build path-specific incoming declarations using the existing lockfile
  // resolver. This preserves duplicate install paths instead of collapsing
  // them to name@version identity pairs.
  const parents = [{
    installPath: '',
    optional: false,
    dependencies: isObject(lockIndex.root.dependencies) ? lockIndex.root.dependencies : {},
    optionalDependencies: isObject(lockIndex.root.optionalDependencies) ? lockIndex.root.optionalDependencies : {},
    peerDependencies: isObject(lockIndex.root.peerDependencies) ? lockIndex.root.peerDependencies : {},
    peerDependenciesMeta: isObject(lockIndex.root.peerDependenciesMeta) ? lockIndex.root.peerDependenciesMeta : {}
  }];
  for (const record of lockIndex.packages.values()) {
    if (record.installPath !== record.realInstallPath) continue;
    parents.push({
      installPath: record.installPath,
      optional: record.optional === true,
      dependencies: record.dependencies,
      optionalDependencies: record.optionalDependencies,
      peerDependencies: record.peerDependencies,
      peerDependenciesMeta: record.peerDependenciesMeta
    });
  }

  for (const parent of parents) {
    const declarations = collectDeclaredDependencies(parent);
    for (const dependency of declarations) {
      const targetPath = resolveInstalledDependencyPath(
        lockIndex.packages, parent.installPath, dependency.name
      );
      if (!targetPath || !expected.has(targetPath)) continue;
      if (!incoming.has(targetPath)) incoming.set(targetPath, []);
      incoming.get(targetPath).push({
        fromInstallPath: parent.installPath,
        dependencyName: dependency.name,
        dependencyOptional: dependency.optional === true
      });
    }
  }

  // Determine optional-only missing paths to a fixed point instead of
  // depending on lexical ordering within a single node_modules depth. This is
  // important for peer/transitive package trees where a missing optional
  // parent's child can sort before the parent itself.
  //
  // A missing path is optional only when every incoming declaration is
  // optional, or comes from another path already proven absent-optional.
  // A present optional parent therefore never suppresses a required child.
  const missingPaths = new Set(
    [...expected.keys()].filter(installPath => !installed.has(installPath))
  );
  const optionalMissingPaths = new Set();
  let discoveredOptionalPath = true;
  while (discoveredOptionalPath) {
    discoveredOptionalPath = false;
    for (const installPath of missingPaths) {
      if (optionalMissingPaths.has(installPath)) continue;
      const declarations = incoming.get(installPath) || [];
      const optionalOnly = declarations.length > 0 && declarations.every(declaration =>
        declaration.dependencyOptional ||
        (declaration.fromInstallPath !== '' &&
          optionalMissingPaths.has(declaration.fromInstallPath))
      );
      if (optionalOnly) {
        optionalMissingPaths.add(installPath);
        discoveredOptionalPath = true;
      }
    }
  }

  for (const installPath of [...missingPaths].sort(compareText)) {
    const expectedEntry = expected.get(installPath);
    const packageName = typeof expectedEntry.name === 'string' && expectedEntry.name.trim()
      ? expectedEntry.name.trim() : packageNameFromInstallPath(installPath);
    const identity = identityOf(packageName, expectedEntry.version);
    const record = { installPath, identity, name: packageName, version: expectedEntry.version };

    if (optionalMissingPaths.has(installPath)) {
      optionalOmissions.push({ ...record, reason: 'optional dependency or absent optional parent' });
      continue;
    }
    missingRequired.push(record);
    issues.push({
      code: 'INSTALLED_TREE_REQUIRED_PACKAGE_MISSING',
      severity: 'warning',
      installPath,
      packageName,
      version: expectedEntry.version || null
    });
  }

  for (const installPath of installed.keys()) {
    if (!expected.has(installPath)) {
      extraInstallPaths.push(installPath);
      issues.push({
        code: 'INSTALLED_TREE_EXTRA_PACKAGE',
        severity: 'warning',
        installPath
      });
    }
  }

  for (const installPath of expected.keys()) {
    if (!installed.has(installPath)) continue;
    const expectedEntry = expected.get(installPath);
    const installedEntry = installed.get(installPath);
    const expectedIsLink = expectedEntry.link === true;
    const installedIsLink = installedEntry.link === true;
    const differences = [];

    if (expectedIsLink !== installedIsLink) differences.push('link');
    if (expectedIsLink && normalizeInstallPath(expectedEntry.resolved) !==
        normalizeInstallPath(installedEntry.resolved)) differences.push('linkTarget');
    if (!expectedIsLink && expectedEntry.version !== installedEntry.version) differences.push('version');

    for (const field of ['resolved', 'integrity']) {
      if (typeof expectedEntry[field] === 'string' && expectedEntry[field] &&
          expectedEntry[field] !== installedEntry[field]) {
        differences.push(field);
      }
    }

    if (differences.length) {
      const expectedName = typeof expectedEntry.name === 'string' && expectedEntry.name.trim()
        ? expectedEntry.name.trim() : packageNameFromInstallPath(installPath);
      const item = {
        installPath,
        expected: identityOf(expectedName, expectedEntry.version) ||
          (expectedIsLink ? expectedEntry.resolved : null),
        actual: identityOf(
          typeof installedEntry.name === 'string' && installedEntry.name.trim()
            ? installedEntry.name.trim() : packageNameFromInstallPath(installPath),
          installedEntry.version
        ) || (installedIsLink ? installedEntry.resolved : null),
        differences: sortedUnique(differences)
      };
      mismatches.push(item);
      issues.push({
        code: 'INSTALLED_TREE_PACKAGE_MISMATCH',
        severity: 'warning',
        ...item
      });
    }
  }

  issues.sort((a, b) =>
    compareText(a.code, b.code) || compareText(a.installPath, b.installPath)
  );
  optionalOmissions.sort((a, b) => compareText(a.installPath, b.installPath));
  missingRequired.sort((a, b) => compareText(a.installPath, b.installPath));
  extraInstallPaths.sort(compareText);
  mismatches.sort((a, b) => compareText(a.installPath, b.installPath));

  return {
    status: issues.length ? 'PARTIAL' : 'MATCHED',
    expectedInstallPathCount: expected.size,
    installedInstallPathCount: installed.size,
    matchedInstallPathCount: [...expected.keys()].filter(key => installed.has(key) &&
      !mismatches.some(item => item.installPath === key)).length,
    missingRequired,
    optionalOmissions,
    extraInstallPaths,
    mismatches,
    issues
  };
}

function reconcileEvidence({
  manifest,
  lockfile,
  sbom,
  auditAll,
  auditProduction,
  sourceRevision,
  installedLockfile = null,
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
  const lockGraph = buildLockfileDependencyGraph(lockIndex, manifest);
  const sbomGraph = buildSbomDependencyGraph(sbom, sbomIndex);
  const dependencyGraph = compareDependencyGraphs(lockGraph, sbomGraph, sbomIndex.components);
  const installedTree = installedLockfile
    ? compareInstalledTree({ lockfile, installedLockfile, manifest })
    : {
      status: 'NOT_RUN',
      expectedInstallPathCount: 0,
      installedInstallPathCount: 0,
      matchedInstallPathCount: 0,
      missingRequired: [],
      optionalOmissions: [],
      extraInstallPaths: [],
      mismatches: [],
      issues: []
    };
  const allAudit = indexAudit(auditAll, 'all', lockIndex);
  const productionAudit = indexAudit(auditProduction, 'production', lockIndex);

  const issues = [
    ...lockIndex.issues,
    ...sbomIndex.issues,
    ...lockGraph.issues,
    ...sbomGraph.issues,
    ...allAudit.issues,
    ...productionAudit.issues,
    ...installedTree.issues
  ];
  for (const edge of dependencyGraph.missingEdges) {
    issues.push({
      code: 'SBOM_DEPENDENCY_EDGE_MISSING',
      severity: 'warning',
      from: edge.from,
      to: edge.to
    });
  }
  for (const edge of dependencyGraph.extraEdges) {
    issues.push({
      code: 'SBOM_DEPENDENCY_EDGE_EXTRA',
      severity: 'warning',
      from: edge.from,
      to: edge.to
    });
  }
  const expectedProduction = new Map();
  for (const record of lockIndex.packages.values()) {
    if (record.development) continue;
    const existing = expectedProduction.get(record.identity);
    if (!existing) {
      expectedProduction.set(record.identity, {
        ...record,
        installPaths: [record.installPath],
        // An identity is optional only when every installed path is optional.
        optional: record.optional
      });
    } else {
      existing.installPaths.push(record.installPath);
      existing.optional = existing.optional && record.optional;
    }
  }

  const missingPackages = [];
  const optionalComponentsOmitted = [];
  for (const [identity, record] of expectedProduction) {
    if (sbomIndex.components.has(identity)) continue;
    const missing = {
      identity,
      name: record.name,
      version: record.version,
      installPath: record.installPath,
      installPaths: sortedUnique(record.installPaths)
    };
    if (record.optional) {
      optionalComponentsOmitted.push(missing);
      continue;
    }
    missingPackages.push(missing);
    issues.push({
      code: 'SBOM_MISSING_LOCKFILE_PACKAGE',
      severity: 'warning',
      packageName: record.name,
      version: record.version,
      installPath: record.installPath
    });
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
      auditProduction: true,
      installedTree: installedLockfile ? installedTree.status : 'NOT_RUN'
    },
    inputs: {
      packageLockSha256: inputDigests.packageLockSha256 || null,
      sbomSha256: inputDigests.sbomSha256 || null,
      auditAllSha256: inputDigests.auditAllSha256 || null,
      auditProductionSha256: inputDigests.auditProductionSha256 || null,
      installedLockfileSha256: inputDigests.installedLockfileSha256 || null
    },
    package: { name: manifest.name, version: manifest.version, license: manifest.license || null },
    lockfile: summarizeLockfile(lockIndex),
    sbom: {
      format: 'CycloneDX',
      specVersion: sbom.specVersion || null,
      components: sbomIndex.components.size,
      expectedProductionPackageIdentities: expectedProduction.size,
      matchedProductionPackageIdentities: expectedProduction.size - missingPackages.length - optionalComponentsOmitted.length,
      missingPackages,
      optionalComponentsOmitted,
      extraComponents: extraComponents.sort(compareText),
      unidentifiedLicenses
    },
    dependencyGraph,
    installedTree,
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
    '--installed-lockfile', '--source-revision', '--output', '--audit-summary'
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
    '  --installed-lockfile PATH npm ci hidden lockfile (node_modules/.package-lock.json)',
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
  const installedLock = options['--installed-lockfile']
    ? readJsonInput(options['--installed-lockfile'], 'Installed npm hidden lockfile')
    : null;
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
    installedLockfile: installedLock?.value || null,
    inputDigests: {
      packageLockSha256: lock.digest,
      sbomSha256: sbom.digest,
      auditAllSha256: auditAll.digest,
      auditProductionSha256: auditProduction.digest,
      installedLockfileSha256: installedLock?.digest || null
    }
  });
  const serialized = JSON.stringify(report, null, 2) + '\n';
  if (options['--output'] && options['--output'] !== '-') {
    const output = path.resolve(options['--output']);
    if ([lock.path, sbom.path, auditAll.path, auditProduction.path, installedLock?.path].filter(Boolean).includes(output)) {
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
  resolveInstalledDependencyPath,
  buildLockfileDependencyGraph,
  buildSbomDependencyGraph,
  compareDependencyGraphs,
  compareInstalledTree,
  reconcileEvidence,
  renderAuditSummary,
  readJsonInput,
  parseArguments,
  usage
};
