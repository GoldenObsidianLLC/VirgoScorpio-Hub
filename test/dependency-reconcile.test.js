'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const {
  packageNameFromInstallPath,
  packageNameFromPurl,
  packageVersionFromPurl,
  auditSummary,
  auditGateExitCode,
  indexLockfile,
  indexSbom,
  buildLockfileDependencyGraph,
  buildSbomDependencyGraph,
  compareDependencyGraphs,
  indexAudit,
  compareInstalledTree,
  reconcileEvidence,
  renderAuditSummary,
  readJsonInput
} = require('../scripts/security/dependency-reconcile');

const manifest = {
  name: 'virgoscorpio-hub',
  version: '0.6.2',
  license: 'GPL-2.0-or-later',
  dependencies: { express: '4.18.2', 'enginex-ai-native': 'file:vendor/enginex' },
  devDependencies: { acorn: '8.19.0' },
  optionalDependencies: { sharp: '0.35.5' }
};

function makeLockfile() {
  return {
    name: manifest.name,
    version: manifest.version,
    lockfileVersion: 3,
    packages: {
      '': {
        name: manifest.name,
        version: manifest.version,
        dependencies: manifest.dependencies,
        devDependencies: manifest.devDependencies,
        optionalDependencies: manifest.optionalDependencies
      },
      'node_modules/express': {
        version: '4.18.2',
        license: 'MIT',
        integrity: 'sha512-express',
        dependencies: { 'body-parser': '1.20.3' }
      },
      'node_modules/express/node_modules/body-parser': {
        version: '1.20.3',
        license: 'MIT',
        integrity: 'sha512-body-parser'
      },
      'node_modules/express/node_modules/express': {
        version: '4.17.0',
        license: 'MIT',
        integrity: 'sha512-nested-express'
      },
      'node_modules/acorn': {
        version: '8.19.0',
        dev: true,
        license: 'MIT',
        integrity: 'sha512-acorn'
      },
      'node_modules/sharp': {
        version: '0.35.5',
        optional: true,
        license: 'Apache-2.0',
        integrity: 'sha512-sharp',
        dependencies: { 'sharp-libvips': '1.0.0' }
      },
      'node_modules/sharp/node_modules/sharp-libvips': {
        version: '1.0.0',
        optional: true,
        license: 'LGPL-3.0-or-later',
        integrity: 'sha512-sharp-libvips'
      },
      'node_modules/dev-optional-helper': {
        version: '1.0.0',
        devOptional: true,
        optional: true,
        license: 'MIT',
        integrity: 'sha512-dev-optional'
      },
      'node_modules/enginex-ai-native': {
        resolved: 'vendor/enginex',
        link: true
      },
      'vendor/enginex': {
        name: 'enginex-ai-native',
        version: '7.0.0',
        license: 'MIT',
        integrity: 'sha512-enginex'
      }
    }
  };
}


function makeInstalledLockfile(lockfile = makeLockfile(), {
  omitPaths = [],
  extras = {},
  overrides = {}
} = {}) {
  const packages = { '': { name: manifest.name, version: manifest.version } };
  for (const [installPath, entry] of Object.entries(lockfile.packages)) {
    if (!installPath.startsWith('node_modules/') || omitPaths.includes(installPath)) continue;
    packages[installPath] = {
      ...structuredClone(entry),
      ...(overrides[installPath] || {})
    };
  }
  for (const [installPath, entry] of Object.entries(extras)) {
    packages[installPath] = structuredClone(entry);
  }
  return {
    name: manifest.name,
    version: manifest.version,
    lockfileVersion: 3,
    packages
  };
}

function component(name, version, license) {
  return {
    type: 'library',
    name,
    version,
    purl: 'pkg:npm/' + name + '@' + version,
    'bom-ref': 'pkg:npm/' + name + '@' + version,
    licenses: license ? [{ license: { id: license } }] : []
  };
}

function makeSbom({ omit = [], omitLicense = [], omitEdges = [], extraEdges = [] } = {}) {
  const packages = [
    ['express', '4.18.2', 'MIT'],
    ['express', '4.17.0', 'MIT'],
    ['body-parser', '1.20.3', 'MIT'],
    ['sharp', '0.35.5', 'Apache-2.0'],
    ['sharp-libvips', '1.0.0', 'LGPL-3.0-or-later'],
    ['enginex-ai-native', '7.0.0', 'MIT']
  ];
  const identities = packages.map(([name, version]) => name + '@' + version);
  const refFor = identity => {
    const [name, version] = [identity.slice(0, identity.lastIndexOf('@')), identity.slice(identity.lastIndexOf('@') + 1)];
    return 'pkg:npm/' + name + '@' + version;
  };
  const rootRef = manifest.name + '@' + manifest.version;
  const isOmitted = identity => omit.includes(identity.slice(0, identity.lastIndexOf('@')));
  const allEdges = [
    [rootRef, 'express@4.18.2'],
    [rootRef, 'sharp@0.35.5'],
    [rootRef, 'enginex-ai-native@7.0.0'],
    ['express@4.18.2', 'body-parser@1.20.3'],
    ['sharp@0.35.5', 'sharp-libvips@1.0.0'],
    ...extraEdges
  ].filter(([from, to]) =>
    !omitEdges.some(([omitFrom, omitTo]) => omitFrom === from && omitTo === to) &&
    (from === rootRef || !isOmitted(from)) &&
    !isOmitted(to)
  );
  const dependencies = [
    { ref: rootRef, dependsOn: allEdges.filter(([from]) => from === rootRef).map(([, to]) => refFor(to)) },
    ...identities
      .filter(identity => !omit.includes(identity.slice(0, identity.lastIndexOf('@'))))
      .map(identity => ({
        ref: refFor(identity),
        dependsOn: allEdges.filter(([from]) => from === identity).map(([, to]) => refFor(to))
      }))
  ];

  return {
    bomFormat: 'CycloneDX',
    specVersion: '1.5',
    metadata: {
      component: {
        type: 'library',
        name: manifest.name,
        version: manifest.version,
        purl: 'pkg:npm/' + manifest.name + '@' + manifest.version,
        'bom-ref': manifest.name + '@' + manifest.version,
        licenses: [{ license: { id: manifest.license } }]
      }
    },
    components: packages
      .filter(([name]) => !omit.includes(name))
      .map(([name, version, license]) => component(
        name, version, omitLicense.includes(name) ? null : license
      )),
    dependencies
  };
}

function auditReport({ scope = 'all', includeUnmatchedNode = false } = {}) {
  const isFull = scope === 'all';
  const vulnerabilities = {
    express: {
      name: 'express',
      severity: 'high',
      isDirect: true,
      via: [{
        source: 12345,
        name: 'express',
        title: 'Synthetic Express advisory',
        url: 'https://example.invalid/advisory/12345',
        severity: 'high',
        range: '<4.18.3',
        cwe: ['CWE-79']
      }],
      effects: [],
      range: '<4.18.3',
      nodes: [includeUnmatchedNode ? 'node_modules/missing-package' : 'node_modules/express'],
      fixAvailable: { name: 'express', version: '4.18.3', isSemVerMajor: false }
    },
    'body-parser': {
      name: 'body-parser',
      severity: 'high',
      isDirect: false,
      via: ['express'],
      effects: ['express'],
      range: '*',
      nodes: ['node_modules/express/node_modules/body-parser'],
      fixAvailable: false
    }
  };
  if (isFull) {
    vulnerabilities.acorn = {
      name: 'acorn',
      severity: 'low',
      isDirect: true,
      via: [{
        source: 67890,
        name: 'acorn',
        title: 'Synthetic Acorn advisory',
        url: 'https://example.invalid/advisory/67890',
        severity: 'low',
        range: '<8.19.1',
        cwe: []
      }],
      effects: [],
      range: '<8.19.1',
      nodes: ['node_modules/acorn'],
      fixAvailable: true
    };
  }
  const total = Object.keys(vulnerabilities).length;
  return {
    auditReportVersion: 2,
    vulnerabilities,
    metadata: {
      vulnerabilities: {
        info: 0,
        low: isFull ? 1 : 0,
        moderate: 0,
        high: 2,
        critical: 0,
        total
      },
      dependencies: { prod: 12, dev: 2, optional: 1, peer: 0, peerOptional: 0, total: 15 }
    }
  };
}

test('installed hidden lockfile matches exact package install paths and workspace aliases', () => {
  const lockfile = makeLockfile();
  const installed = makeInstalledLockfile(lockfile);
  const result = compareInstalledTree({ lockfile, installedLockfile: installed, manifest });

  assert.equal(result.status, 'MATCHED');
  assert.equal(result.expectedInstallPathCount, 8);
  assert.equal(result.installedInstallPathCount, 8);
  assert.equal(result.matchedInstallPathCount, 8);
  assert.deepEqual(result.missingRequired, []);
  assert.deepEqual(result.optionalOmissions, []);
  assert.deepEqual(result.extraInstallPaths, []);
  assert.deepEqual(result.mismatches, []);
});

test('installed-tree comparison accepts omitted optional package and descendants only when parent is absent', () => {
  const lockfile = makeLockfile();
  const installed = makeInstalledLockfile(lockfile, {
    omitPaths: [
      'node_modules/sharp',
      'node_modules/sharp/node_modules/sharp-libvips'
    ]
  });
  const result = compareInstalledTree({ lockfile, installedLockfile: installed, manifest });

  assert.equal(result.status, 'MATCHED');
  assert.deepEqual(result.missingRequired, []);
  assert.deepEqual(result.optionalOmissions.map(item => item.installPath), [
    'node_modules/sharp',
    'node_modules/sharp/node_modules/sharp-libvips'
  ]);
  assert.deepEqual(result.issues, []);
});

test('installed-tree comparison resolves optional descendants independent of lexical install-path order', () => {
  const lockfile = makeLockfile();
  lockfile.packages[''].optionalDependencies = {
    ...lockfile.packages[''].optionalDependencies,
    '@zz-optional-parent': '1.0.0'
  };
  lockfile.packages['node_modules/@zz-optional-parent'] = {
    name: '@zz-optional-parent',
    version: '1.0.0',
    optional: true,
    dependencies: { '@aa-optional-child': '1.0.0' }
  };
  lockfile.packages['node_modules/@aa-optional-child'] = {
    name: '@aa-optional-child',
    version: '1.0.0',
    optional: true
  };

  const installed = makeInstalledLockfile(lockfile, {
    omitPaths: [
      'node_modules/@aa-optional-child',
      'node_modules/@zz-optional-parent'
    ]
  });
  const result = compareInstalledTree({ lockfile, installedLockfile: installed, manifest });

  assert.equal(result.status, 'MATCHED');
  assert.deepEqual(result.missingRequired, []);
  assert.deepEqual(result.optionalOmissions.map(item => item.installPath), [
    'node_modules/@aa-optional-child',
    'node_modules/@zz-optional-parent'
  ]);
  assert.deepEqual(result.issues, []);
});

test('installed-tree comparison keeps required child paths when an optional parent is present', () => {
  const lockfile = makeLockfile();
  const installed = makeInstalledLockfile(lockfile, {
    omitPaths: ['node_modules/sharp/node_modules/sharp-libvips']
  });
  const result = compareInstalledTree({ lockfile, installedLockfile: installed, manifest });

  assert.equal(result.status, 'PARTIAL');
  assert.deepEqual(result.missingRequired.map(item => item.installPath), [
    'node_modules/sharp/node_modules/sharp-libvips'
  ]);
  assert.deepEqual(result.optionalOmissions, []);
  assert.ok(result.issues.some(issue =>
    issue.code === 'INSTALLED_TREE_REQUIRED_PACKAGE_MISSING'
  ));
});

test('installed-tree comparison reports missing, extra, version, integrity and workspace-link drift', () => {
  const lockfile = makeLockfile();
  const installed = makeInstalledLockfile(lockfile, {
    omitPaths: ['node_modules/express'],
    extras: {
      'node_modules/injected-extra': {
        version: '1.0.0',
        integrity: 'sha512-extra'
      }
    },
    overrides: {
      'node_modules/express/node_modules/express': { version: '4.17.1' },
      'node_modules/express/node_modules/body-parser': { integrity: 'sha512-drifted' },
      'node_modules/enginex-ai-native': { resolved: 'vendor/other-target' }
    }
  });
  const result = compareInstalledTree({ lockfile, installedLockfile: installed, manifest });

  assert.equal(result.status, 'PARTIAL');
  assert.ok(result.missingRequired.some(item => item.installPath === 'node_modules/express'));
  assert.deepEqual(result.extraInstallPaths, ['node_modules/injected-extra']);
  assert.ok(result.mismatches.some(item =>
    item.installPath === 'node_modules/express/node_modules/express' &&
    item.differences.includes('version')
  ));
  assert.ok(result.mismatches.some(item =>
    item.installPath === 'node_modules/express/node_modules/body-parser' &&
    item.differences.includes('integrity')
  ));
  assert.ok(result.mismatches.some(item =>
    item.installPath === 'node_modules/enginex-ai-native' &&
    item.differences.includes('linkTarget')
  ));
});

test('npm package path and PURL parsers support nested and scoped package identities', () => {
  assert.equal(packageNameFromInstallPath('node_modules/@scope/pkg'), '@scope/pkg');
  assert.equal(packageNameFromInstallPath('node_modules/a/node_modules/@scope/pkg'), '@scope/pkg');
  assert.equal(packageNameFromInstallPath('node_modules/express'), 'express');
  assert.equal(packageNameFromPurl('pkg:npm/%40scope/pkg@1.2.3'), '@scope/pkg');
  assert.equal(packageVersionFromPurl('pkg:npm/%40scope/pkg@1.2.3'), '1.2.3');
  assert.equal(packageNameFromPurl('pkg:generic/foo@1.0.0'), null);
});

test('lockfile index derives missing package names and classifies direct, transitive, dev and optional entries', () => {
  const indexed = indexLockfile(makeLockfile(), manifest);

  assert.equal(indexed.packages.get('node_modules/express').name, 'express');
  assert.equal(indexed.packages.get('node_modules/express').direct, true);
  assert.equal(indexed.packages.get('node_modules/express').directType, 'production');
  assert.equal(indexed.packages.get('node_modules/express/node_modules/body-parser').direct, false);
  assert.equal(indexed.packages.get('node_modules/express/node_modules/express').direct, false);
  assert.equal(indexed.packages.get('node_modules/express/node_modules/express').directType, null);
  assert.equal(indexed.packages.get('node_modules/acorn').development, true);
  assert.equal(indexed.packages.get('node_modules/sharp').optional, true);
  assert.equal(indexed.packages.get('node_modules/dev-optional-helper').development, true);
  assert.equal(indexed.packages.get('node_modules/dev-optional-helper').devOptional, true);
  assert.equal(indexed.packages.get('node_modules/enginex-ai-native').direct, true);
  assert.equal(indexed.packages.get('node_modules/enginex-ai-native').directType, 'production');
  assert.equal(indexed.packages.get('node_modules/enginex-ai-native').linkedTarget, 'vendor/enginex');
  assert.deepEqual(indexed.issues, []);
});

test('CycloneDX index rejects root identity drift and records component license evidence', () => {
  const indexed = indexSbom(makeSbom(), manifest);
  assert.equal(indexed.components.size, 6);
  assert.deepEqual(indexed.components.get('express@4.18.2').licenses, ['MIT']);
  assert.throws(() => indexSbom({
    ...makeSbom(),
    metadata: { component: { ...makeSbom().metadata.component, version: '9.9.9' } }
  }, manifest), /root package identity/);

  const mismatchedRootLicense = makeSbom();
  mismatchedRootLicense.metadata.component.licenses = [{ license: { id: 'MIT' } }];
  assert.throws(() => indexSbom(mismatchedRootLicense, manifest), /root license does not match/);
});

test('CycloneDX PURL remains canonical when a local workspace uses a different display name', () => {
  const sbom = makeSbom();
  const workspace = sbom.components.find(component =>
    component['bom-ref'] === 'pkg:npm/enginex-ai-native@7.0.0'
  );
  assert.ok(workspace);
  workspace.name = 'enginex';

  const indexed = indexSbom(sbom, manifest);
  const identity = 'enginex-ai-native@7.0.0';
  assert.ok(indexed.components.has(identity));
  assert.deepEqual(indexed.components.get(identity).displayNames, ['enginex']);
  assert.ok(!indexed.issues.some(issue =>
    issue.code === 'SBOM_COMPONENT_PURL_MISMATCH'
  ));

  const sbomGraph = buildSbomDependencyGraph(sbom, indexed);
  const lockIndex = indexLockfile(makeLockfile(), manifest);
  const lockGraph = buildLockfileDependencyGraph(lockIndex, manifest);
  const comparison = compareDependencyGraphs(lockGraph, sbomGraph, indexed.components);

  assert.deepEqual(sbomGraph.issues, []);
  assert.equal(comparison.status, 'MATCHED');
  assert.deepEqual(comparison.missingEdges, []);
  assert.deepEqual(comparison.extraEdges, []);
});

test('the current committed package-lock dependency graph resolves every required edge', () => {
  const actualManifest = require('../package.json');
  const actualLockfile = require('../package-lock.json');
  const indexed = indexLockfile(actualLockfile, actualManifest);
  const graph = buildLockfileDependencyGraph(indexed, actualManifest);
  const rootIdentity = actualManifest.name + '@' + actualManifest.version;

  assert.deepEqual(indexed.issues, []);
  assert.deepEqual(graph.issues, []);
  assert.ok(graph.edges.length > 0);
  assert.ok(graph.edges.some(edge =>
    edge.from === rootIdentity &&
    edge.dependencyName === 'enginex-ai-native' &&
    edge.to.startsWith('enginex-ai-native@')
  ), 'the root file: workspace dependency resolves through its node_modules link to the pinned target');
});

test('CycloneDX dependency graph requires a dependency node for every component, including leaves', () => {
  const sbom = makeSbom();
  const omittedLeaf = 'pkg:npm/express@4.17.0';
  sbom.dependencies = sbom.dependencies.filter(dependency => dependency.ref !== omittedLeaf);

  const indexed = indexSbom(sbom, manifest);
  const graph = buildSbomDependencyGraph(sbom, indexed);

  assert.ok(graph.issues.some(issue =>
    issue.code === 'SBOM_DEPENDENCY_NODE_MISSING' &&
    issue.identity === 'express@4.17.0'
  ));
});

test('npm audit JSON summary validates severity counts and renders the existing CI summary format', () => {
  const report = auditReport();
  const summary = auditSummary(report, 'all');

  assert.equal(summary.total, 3);
  assert.equal(summary.high, 2);
  assert.equal(summary.low, 1);
  assert.equal(renderAuditSummary(report), 'found 3 vulnerabilities (1 low, 2 high)');
  assert.equal(auditGateExitCode(report), 1, 'high findings retain the npm audit --audit-level=high failure policy');

  const moderateOnly = structuredClone(report);
  moderateOnly.metadata.vulnerabilities = {
    info: 0, low: 0, moderate: 3, high: 0, critical: 0, total: 3
  };
  for (const vulnerability of Object.values(moderateOnly.vulnerabilities)) {
    vulnerability.severity = 'moderate';
    for (const item of vulnerability.via) {
      if (typeof item === 'object') item.severity = 'moderate';
    }
  }
  assert.equal(auditGateExitCode(moderateOnly), 0, 'moderate findings remain below the current high-level gate');
  assert.equal(renderAuditSummary({
    auditReportVersion: 2,
    metadata: { vulnerabilities: { info: 0, low: 0, moderate: 0, high: 0, critical: 0, total: 0 } },
    vulnerabilities: {}
  }), 'found 0 vulnerabilities');
  assert.throws(() => auditSummary({
    metadata: { vulnerabilities: { low: 2, total: 1 } },
    vulnerabilities: {}
  }, 'all'), /do not reconcile/);
});

test('audit node paths resolve to lockfile versions and preserve advisory/fix metadata', () => {
  const indexedLock = indexLockfile(makeLockfile(), manifest);
  const indexedAudit = indexAudit(auditReport(), 'all', indexedLock);
  const expressFinding = indexedAudit.findings.find(finding => finding.packageName === 'express');

  assert.equal(indexedAudit.findings.length, 3);
  assert.equal(expressFinding.version, '4.18.2');
  assert.equal(expressFinding.advisoryId, '12345');
  assert.equal(expressFinding.direct, true);
  assert.equal(expressFinding.fixAvailable.version, '4.18.3');
  assert.equal(indexedAudit.issues.length, 0);
});

test('reconciliation distinguishes a complete advisory report from outstanding vulnerabilities', () => {
  const report = reconcileEvidence({
    manifest,
    lockfile: makeLockfile(),
    sbom: makeSbom(),
    auditAll: auditReport(),
    auditProduction: auditReport({ scope: 'production' }),
    sourceRevision: 'a'.repeat(40),
    installedLockfile: makeInstalledLockfile(makeLockfile()),
    inputDigests: {
      packageLockSha256: '1'.repeat(64),
      sbomSha256: '2'.repeat(64),
      auditAllSha256: '3'.repeat(64),
      auditProductionSha256: '4'.repeat(64)
    }
  });

  assert.equal(report.status, 'FINDINGS');
  assert.equal(report.coverage.complete, true);
  assert.equal(report.package.version, '0.6.2');
  assert.equal(report.sbom.matchedProductionPackageIdentities, 6);
  assert.equal(report.sbom.missingPackages.length, 0);
  assert.equal(report.sbom.unidentifiedLicenses.length, 0);
  assert.equal(report.dependencyGraph.status, 'MATCHED');
  assert.equal(report.installedTree.status, 'MATCHED');
  assert.equal(report.coverage.installedTree, 'MATCHED');
  assert.equal(report.inputs.installedLockfileSha256, null);
  assert.equal(report.dependencyGraph.lockfileEdgeCount, 5);
  assert.equal(report.dependencyGraph.sbomEdgeCount, 5);
  assert.deepEqual(report.dependencyGraph.missingEdges, []);
  assert.deepEqual(report.dependencyGraph.extraEdges, []);
  assert.equal(report.audits.all.total, 3);
  assert.equal(report.audits.production.total, 2);
  assert.equal(report.severityCounts.high, 2);
  assert.equal(report.findings.some(finding => finding.packageName === 'acorn' && finding.scope === 'all'), true);
  assert.equal(report.reconciliationIssues.length, 0);
});

test('reconciliation reports missing SBOM packages, unidentified licenses and unmatched audit paths as PARTIAL', () => {
  const report = reconcileEvidence({
    manifest,
    lockfile: makeLockfile(),
    sbom: makeSbom({ omit: ['body-parser'], omitLicense: ['sharp'] }),
    auditAll: auditReport({ includeUnmatchedNode: true }),
    auditProduction: auditReport({ scope: 'production' }),
    sourceRevision: 'b'.repeat(40)
  });

  assert.equal(report.status, 'PARTIAL');
  assert.equal(report.coverage.complete, false);
  assert.equal(report.installedTree.status, 'NOT_RUN');
  assert.equal(report.coverage.installedTree, 'NOT_RUN');
  assert.deepEqual(report.sbom.missingPackages.map(item => item.identity), ['body-parser@1.20.3']);
  assert.equal(report.sbom.missingPackages[0].name, 'body-parser');
  assert.equal(report.sbom.optionalComponentsOmitted.length, 0);
  assert.equal(report.sbom.unidentifiedLicenses.length, 1);
  assert.ok(report.reconciliationIssues.some(issue => issue.code === 'SBOM_MISSING_LOCKFILE_PACKAGE'));
  assert.ok(report.reconciliationIssues.some(issue => issue.code === 'SBOM_LICENSE_UNIDENTIFIED'));
  assert.ok(report.reconciliationIssues.some(issue => issue.code === 'AUDIT_NODE_NOT_IN_LOCKFILE'));
});

test('required descendants of a present optional package cannot be omitted silently', () => {
  const report = reconcileEvidence({
    manifest,
    lockfile: makeLockfile(),
    sbom: makeSbom({ omit: ['sharp-libvips'] }),
    auditAll: auditReport(),
    auditProduction: auditReport({ scope: 'production' }),
    sourceRevision: 'e'.repeat(40)
  });

  assert.equal(report.status, 'PARTIAL');
  assert.equal(report.sbom.optionalComponentsOmitted.length, 1);
  assert.equal(report.sbom.optionalComponentsOmitted[0].identity, 'sharp-libvips@1.0.0');
  assert.equal(report.dependencyGraph.status, 'PARTIAL');
  assert.deepEqual(report.dependencyGraph.missingEdges.map(edge => [edge.from, edge.to]), [
    ['sharp@0.35.5', 'sharp-libvips@1.0.0']
  ]);
  assert.equal(report.dependencyGraph.optionalEdgeOmissions.some(edge =>
    edge.from === 'sharp@0.35.5' && edge.to === 'sharp-libvips@1.0.0'
  ), false);
  assert.ok(report.reconciliationIssues.some(issue => issue.code === 'SBOM_DEPENDENCY_EDGE_MISSING'));
});

test('known optional package omissions do not create false dependency or SBOM gaps', () => {
  const report = reconcileEvidence({
    manifest,
    lockfile: makeLockfile(),
    sbom: makeSbom({ omit: ['sharp', 'sharp-libvips'] }),
    auditAll: auditReport(),
    auditProduction: auditReport({ scope: 'production' }),
    sourceRevision: 'd'.repeat(40)
  });

  assert.equal(report.status, 'FINDINGS', 'audit findings remain visible without fabricating a reconciliation gap');
  assert.equal(report.coverage.complete, true);
  assert.deepEqual(report.sbom.missingPackages, []);
  assert.equal(report.sbom.optionalComponentsOmitted.length, 2);
  assert.deepEqual(report.sbom.optionalComponentsOmitted.map(item => item.identity).sort(), [
    'sharp-libvips@1.0.0', 'sharp@0.35.5'
  ]);
  assert.equal(report.sbom.matchedProductionPackageIdentities, 4);
  assert.equal(report.dependencyGraph.status, 'MATCHED');
  assert.equal(report.dependencyGraph.missingEdges.length, 0);
  assert.equal(report.dependencyGraph.optionalEdgeOmissions.length, 2);
  assert.deepEqual(report.dependencyGraph.optionalEdgeOmissions.map(edge => edge.to).sort(), [
    'sharp-libvips@1.0.0', 'sharp@0.35.5'
  ]);
  assert.equal(report.reconciliationIssues.length, 0);
});

test('reconciliation detects missing and extra CycloneDX dependency edges', () => {
  const common = {
    manifest,
    lockfile: makeLockfile(),
    auditAll: auditReport(),
    auditProduction: auditReport({ scope: 'production' }),
    sourceRevision: 'c'.repeat(40)
  };
  const missing = reconcileEvidence({
    ...common,
    sbom: makeSbom({ omitEdges: [['express@4.18.2', 'body-parser@1.20.3']] })
  });
  assert.equal(missing.dependencyGraph.status, 'PARTIAL');
  assert.equal(missing.dependencyGraph.missingEdges.length, 1);
  assert.equal(missing.dependencyGraph.missingEdges[0].from, 'express@4.18.2');
  assert.equal(missing.dependencyGraph.missingEdges[0].to, 'body-parser@1.20.3');
  assert.ok(missing.reconciliationIssues.some(issue => issue.code === 'SBOM_DEPENDENCY_EDGE_MISSING'));

  const extra = reconcileEvidence({
    ...common,
    sbom: makeSbom({ extraEdges: [['express@4.18.2', 'sharp@0.35.5']] })
  });
  assert.equal(extra.dependencyGraph.status, 'PARTIAL');
  assert.equal(extra.dependencyGraph.extraEdges.length, 1);
  assert.equal(extra.dependencyGraph.extraEdges[0].to, 'sharp@0.35.5');
  assert.ok(extra.reconciliationIssues.some(issue => issue.code === 'SBOM_DEPENDENCY_EDGE_EXTRA'));
});

test('reconciliation rejects invalid source revisions and mismatched root lockfiles', () => {
  assert.throws(() => reconcileEvidence({
    manifest,
    lockfile: makeLockfile(),
    sbom: makeSbom(),
    auditAll: auditReport(),
    auditProduction: auditReport({ scope: 'production' }),
    sourceRevision: 'not-a-commit'
  }), /40-character Git source revision/);

  const lock = makeLockfile();
  lock.packages[''].version = '0.0.1';
  assert.throws(() => indexLockfile(lock, manifest), /root name\/version/);
});

test('JSON inputs are read through one bounded, identity-checked file descriptor and symlinks are refused', t => {
  const temporaryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'virgoscorpio-dependency-input-'));
  const inputPath = path.join(temporaryDirectory, 'input.json');
  const directoryPath = path.join(temporaryDirectory, 'directory');
  const symlinkPath = path.join(temporaryDirectory, 'input-link.json');

  try {
    fs.writeFileSync(inputPath, JSON.stringify({ safe: true }), 'utf8');
    fs.mkdirSync(directoryPath);

    const input = readJsonInput(inputPath, 'fixture');
    assert.deepEqual(input.value, { safe: true });
    assert.equal(input.path, path.resolve(inputPath));
    assert.match(input.digest, /^[a-f0-9]{64}$/);
    assert.throws(() => readJsonInput(directoryPath, 'directory fixture'), /regular non-symlink file/);

    try {
      fs.symlinkSync(inputPath, symlinkPath, 'file');
    } catch (error) {
      if (['EPERM', 'EACCES', 'ENOTSUP', 'ENOSYS'].includes(error.code)) {
        t.skip('The current platform does not permit creating symlink fixtures.');
        return;
      }
      throw error;
    }
    assert.throws(() => readJsonInput(symlinkPath, 'symlink fixture'), /symbolic link|regular non-symlink file/);
  } finally {
    fs.rmSync(temporaryDirectory, { recursive: true, force: true });
  }
});

test('summary-only CLI preserves npm high/critical audit threshold behavior', () => {
  const temporaryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'virgoscorpio-dependency-audit-'));
  const inputPath = path.join(temporaryDirectory, 'audit.json');
  const scriptPath = path.join(__dirname, '..', 'scripts', 'security', 'dependency-reconcile.js');

  try {
    fs.writeFileSync(inputPath, JSON.stringify(auditReport()), 'utf8');
    const high = spawnSync(process.execPath, [scriptPath, '--audit-summary', inputPath], {
      cwd: path.join(__dirname, '..'),
      encoding: 'utf8',
      timeout: 10000,
      windowsHide: true,
      shell: false
    });
    assert.equal(high.error, undefined);
    assert.equal(high.status, 1);
    assert.match(high.stdout, /found 3 vulnerabilities \(1 low, 2 high\)/);

    const moderate = auditReport();
    moderate.metadata.vulnerabilities = {
      info: 0, low: 0, moderate: 3, high: 0, critical: 0, total: 3
    };
    for (const vulnerability of Object.values(moderate.vulnerabilities)) {
      vulnerability.severity = 'moderate';
      for (const item of vulnerability.via) {
        if (typeof item === 'object') item.severity = 'moderate';
      }
    }
    fs.writeFileSync(inputPath, JSON.stringify(moderate), 'utf8');
    const belowThreshold = spawnSync(process.execPath, [scriptPath, '--audit-summary', inputPath], {
      cwd: path.join(__dirname, '..'),
      encoding: 'utf8',
      timeout: 10000,
      windowsHide: true,
      shell: false
    });
    assert.equal(belowThreshold.error, undefined);
    assert.equal(belowThreshold.status, 0);
    assert.match(belowThreshold.stdout, /found 3 vulnerabilities \(3 moderate\)/);
  } finally {
    fs.rmSync(temporaryDirectory, { recursive: true, force: true });
  }
});
