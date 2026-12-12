# Internal Dependency and SBOM Evidence Reconciliation

> **Current mainline checkpoint (2026-12-12):** Current `main` is `50c928a896e90d5d7d932a9d526d1f26fe18a39a` after runtime PR #475. Exact-SHA push workflow [#48922499991](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/48922499991) completed 7/7, including Node 22.23.4 and Node 24.22.1 dependency checks, CodeQL, PostgreSQL/Memgraph integration, browser/accessibility smoke, lockfile/SBOM attestation and evidence consolidation. This confirms configured CI and revision-bound evidence passed on this SHA; it does not replace qualified human review of SPDX/license compatibility, distribution obligations, dependency-risk dispositions, SBOM completeness policy or provenance governance. Issue #23 remains OPEN / PARTIAL pending those decisions. Reconciliation counts and detailed comparator outcomes below remain bound to their original source revisions and retained artifacts unless explicitly identified as current.
> **Status and historical evidence:** Phase 3 dependency reconciliation and the optional installed-tree metadata comparator are on main through PRs #447, #448 and #449. PR #451 merged non-blocking capture of fresh npm hidden lockfiles, full/production audit JSON, comparator reports and command exit metadata for Node 22/24. At the PR #451 evidence snapshot, hosted PR run #47702555694 and post-merge mainline workflow #47704295681 both passed 7/7; both runtimes reported `overallStatus=CLEAN`: 200/200 production SBOM identities, 428/428 dependency edges, installed-tree `MATCHED` (205 expected / 182 installed / 23 permitted optional omissions / zero required gaps, extras or mismatches), and zero audit vulnerabilities. Those historical counts are not asserted as a recalculation for PR #475. The comparator remains non-blocking and issue #23 remains OPEN / PARTIAL pending qualified human dependency/license/distribution/SBOM/provenance review.
> **Status:** Phase 3 dependency reconciliation and the optional installed-tree metadata comparator are on main through PRs #447, #448 and #449. PR #451 merged non-blocking capture of fresh npm hidden lockfiles, full/production audit JSON, comparator reports and command exit metadata for Node 22/24. Final hosted PR run #47702555694 and post-merge mainline workflow #47704295681 both passed 7/7; mainline also verified signed SLSA provenance/SBOM attestations and evidence checksums. Both runtimes report `overallStatus=CLEAN`: 200/200 production SBOM identities, 428/428 dependency edges, installed-tree `MATCHED` (205 expected / 182 installed / 23 permitted optional omissions / zero required gaps, extras or mismatches), and zero audit vulnerabilities. The comparator remains non-blocking and issue #23 remains OPEN / PARTIAL pending qualified human dependency/license/distribution/SBOM/provenance review.
> **Scope:** Read-only analysis of package-lock v3, CycloneDX, full/production npm audit JSON and, when explicitly supplied, npm's hidden installed lockfile (`node_modules/.package-lock.json`). No registry or advisory-feed requests are made by the reconciler.
> **Assurance boundary:** This is a maintainer-owned evidence aid. Qualified dependency/license/SBOM review #23 and independent assurance #14/#25 remain open.

## 1.1 Current exact-main dependency evidence — PR #475 merge SHA

The exact-main workflow #48922499991 generated and verified dependency/supply-chain evidence for source SHA `50c928a896e90d5d7d932a9d526d1f26fe18a39a`. The Node 22.23.4 and 24.22.1 artifacts were inspected side by side:

| Evidence | Node 22.23.4 | Node 24.22.1 |
|---|---:|---:|
| Package-lock SHA-256 | `b5895e89891bfe1b665128b5e64f48371b09b7e25c1c03756d9c3bb83eb318ed` | same |
| CycloneDX components / dependency records | 200 / 201 | 200 / 201 |
| CycloneDX SHA-256 | `629e427d38daac749e4a189957f2b6c706d686eff0432af5556d9a8119ea43a9` | `ea727033ed78e517de06d10068288bb62c856159618e788ac4ec32b02ce42ee2` |
| Full npm audit | 0 vulnerabilities | 0 vulnerabilities |
| Production npm audit | 0 vulnerabilities | 0 vulnerabilities |
| Lockfile install-script flags | 0 | 0 |

The two SBOMs have identical normalized component/license identities (200/200) and dependency records/edges (201/201). The lockfile contains 210 non-root package paths, 209 distinct package identities, 108 optional entries and 25 OS/CPU-constrained entries. The package declares 16 direct production dependencies, four optional direct dependencies, and three development dependencies. Fresh isolated `npm ci` passed on both supported Node versions. The run-bound provenance/SBOM verification summary binds the exact source revision and verifies both `package-lock.json` and the generated CycloneDX SBOM subjects; the attestation artifact is retained with workflow #48922499991.

### License inventory requiring human disposition

- The product root declares `GPL-2.0-or-later`; vendored `enginex-ai-native@7.0.0` is also identified as `GPL-2.0-or-later`.
- The SBOM identifies 14 optional Sharp platform packages with LGPL-bearing expressions: ten `@img/sharp-libvips-*@1.3.4` components under `LGPL-3.0-or-later`, plus `@img/sharp-wasm32@0.35.5` and three Windows Sharp platform packages carrying combined Apache-2.0/LGPL-3.0-or-later/MIT expressions. The parent `sharp@0.35.5` is an optional dependency and declares Apache-2.0. These are platform-specific optional lockfile/SBOM components, not evidence that every binary is installed or distributed on every target.
- The SBOM reports an identified license expression for all 200 components; no component is missing license metadata. This is metadata completeness only, not verification of the upstream license text, bundled notices, source correspondence or distribution compliance.
- No dependency is automatically removed or downgraded on this evidence. Before any external binary/source distribution, a qualified reviewer must assess the GPL/LGPL version/compatibility choices, Sharp/libvips linking and packaging model, which optional platform artifacts are shipped, required notices/source offers, modification status, and the vendored EnginEx license and notices. Confirm that distribution policy and the chosen project license election satisfy all applicable obligations.

### Maintainer disposition and remaining scope

This is an evidence-backed maintainer technical pre-review, not a qualified legal opinion, independent assessment or formal acceptance. The current automated evidence supports clean lockfile installation, SBOM graph parity, zero reported npm audit vulnerabilities and successful provenance/SBOM subject verification on the exact main SHA. It does not satisfy issue #23's qualified human review of license compatibility/distribution obligations, individual historic Aikido dependency-finding reconciliation, risk acceptance or provenance governance. Keep #23 OPEN / PARTIAL and package `0.6.2` private/unreleased.

## 1. Purpose and reuse

Phase 3 extends the existing supply-chain pipeline rather than creating a second audit, SBOM generator or advisory database.

Existing repository controls remain authoritative for generating inputs:

- `npm audit` full and production scopes remain the source of advisory observations and continue to run in hosted CI.
- `scripts/generate-sbom.js` and `scripts/normalize-sbom.js` remain the CycloneDX generator and canonical root-identity/license validator.
- `package-lock.json` remains the pinned npm dependency graph.
- Existing CI revision-bound evidence staging, candidate aggregation, signed mainline attestations and provenance checks remain authoritative. PR #451 adds a separate non-blocking capture of the installed hidden lockfile, full/production audit JSON, reconciliation report and exit metadata to each Node 22/24 dependency-evidence artifact.

The new CLI is `scripts/security/dependency-reconcile.js`, exposed as `npm run security:dependencies`. It reuses the package-lock and CycloneDX validators and does not add a dependency.

## 2. Inputs and usage

Run from the repository root. The default input paths are:

| Input | Default path | Required contract |
|---|---|---|
| Lockfile | `package-lock.json` | npm lockfile v3; root name/version must match package.json |
| CycloneDX | `artifacts/virgoscorpio-hub.sbom.cdx.json` | CycloneDX component/dependency arrays; root package identity and declared license must match package.json |
| Full audit | `artifacts/evidence/npm-audit-all.json` | `npm audit --json` report |
| Production audit | `artifacts/evidence/npm-audit-production.json` | `npm audit --omit=dev --json` report |
| Optional installed tree | `node_modules/.package-lock.json` | npm hidden lockfile from a fresh, isolated `npm ci`; supplied with `--installed-lockfile`; exact package install paths are compared |

Example workflow:

```sh
mkdir -p artifacts/evidence
npm audit --json > artifacts/evidence/npm-audit-all.json
npm audit --omit=dev --json > artifacts/evidence/npm-audit-production.json
npm run sbom
# Optional: retain the hidden lockfile after a fresh, isolated npm ci.
npm run security:dependencies -- --installed-lockfile node_modules/.package-lock.json \
  --output artifacts/evidence/dependency-reconciliation.json
```

npm can return a non-zero exit code when an audit crosses its configured threshold while still writing a valid JSON report. Capture and retain each audit command's exit status separately; do not replace it with the reconciler's exit status or discard the report. Use the exact same package-lock, SBOM and source revision for both audit scopes. The default source revision is `git rev-parse HEAD`; a full 40-character revision may be supplied explicitly.

Each input is opened once before any path metadata check, then validated and read only through that descriptor. The reader uses `O_NOFOLLOW` where the platform provides it; immediately after opening, it compares the descriptor's file identity with a non-following path stat and rejects symlinks or path changes. Reads are streamed under a 64 MiB cap, and a second descriptor stat rejects in-place changes observed during the read. No path-based open/read occurs after validation, so a later pathname replacement cannot redirect the bytes being consumed.

The tool accepts explicit input overrides:

```sh
npm run security:dependencies -- \
  --lockfile package-lock.json \
  --sbom artifacts/virgoscorpio-hub.sbom.cdx.json \
  --audit-all artifacts/evidence/npm-audit-all.json \
  --audit-production artifacts/evidence/npm-audit-production.json \
  --source-revision <40-character-git-sha> \
  --output artifacts/evidence/dependency-reconciliation.json
```

To render an npm-compatible severity summary from one existing audit JSON file without running a new audit:

```sh
node scripts/security/dependency-reconcile.js --audit-summary artifacts/evidence/npm-audit-all.json
```

Summary-only mode retains the existing `npm audit --audit-level=high` threshold: high/critical findings return exit code 1; lower severities return 0; invalid input returns 2.

## 3. Reconciliation behavior

The merged reconciler and current installed-tree follow-on:

1. Validates lockfile v3 and package root identity; indexes package install paths, versions, direct/transitive classification and dev/optional/peer/install-script/integrity metadata. Linked workspace/local-file packages are resolved through their lockfile link target and reclassified at their installed alias; top-level direct classification requires an exact one-hop `node_modules/<package>` path, so nested duplicates keep their own locked version and remain transitive even when the package name is also a root dependency; npm `devOptional` entries are treated as development scope and excluded from the production SBOM comparison.
2. Uses the shared CycloneDX normalizer on a clone of the input, validating root type, package URL, `bom-ref`, version and root SPDX license without mutating the caller's object.
3. Parses and reconciles full and production npm audit severity totals, advisory metadata, affected package node paths, lockfile versions and suggested fixes.
4. Compares unique `name@version` identities between non-development lockfile entries and CycloneDX components; records required missing/extraneous components and component license metadata gaps. Optional-only package omissions are surfaced separately; an identity remains required if any of its installed paths is non-optional.
5. Builds normalized directed dependency edges from the root manifest and production lockfile packages, resolving declared dependencies with nearest-ancestor `node_modules` lookup (including workspace/local-file targets and nested duplicate versions). Resolves CycloneDX `dependencies[].ref` and `dependsOn` references through the BOM reference/PURL identity index, then compares `from name@version → to name@version` edge sets. Every root/component identity must also have a dependency record, including leaf nodes with an empty `dependsOn` list; missing node records produce `SBOM_DEPENDENCY_NODE_MISSING`. Required missing and extra edges produce `SBOM_DEPENDENCY_EDGE_MISSING` and `SBOM_DEPENDENCY_EDGE_EXTRA`. Optional-only component and edge omissions are retained separately rather than treated as required gaps. An optional dependency edge may be omitted when the dependency itself is absent, and descendants may be omitted when their optional parent is absent; when that optional parent is present in the SBOM, its required child edges remain required and missing edges are reported.
6. When `--installed-lockfile` is supplied, compares exact physical `node_modules/...` install paths between the committed lockfile and npm's hidden installed lockfile. It preserves nested duplicates instead of collapsing them to `name@version`, checks missing required paths, optional-only omissions, extra paths, workspace link targets, versions, registry resolution strings and integrity metadata, and treats a missing required child under a present optional parent as a real gap. Optional package paths may be absent only when every incoming declaration is optional or their optional parent is itself absent. The hidden lockfile is optional: without it, `installedTree.status` and `coverage.installedTree` are `NOT_RUN` and the existing offline reconciliation behavior is preserved.
7. Checks whether production-scope audit findings are represented in the full-scope audit report.
8. Emits deterministically sorted JSON with the exact source revision and SHA-256 digests of all supplied input files.

The canonical report distinguishes npm's source summary counters (`severityCounts`) from expanded per-path/advisory rows (`findingCountsBySeverity`). One npm audit package record can resolve to multiple lockfile install paths; expanded finding counts must not be misread as npm's unique vulnerability total.

## 4. Status and exit codes

| Status / code | Meaning |
|---|---|
| `CLEAN` / 0 | Inputs reconcile completely and the audit reports no findings |
| `FINDINGS` / 1 | Inputs reconcile completely but one or more audit finding rows exist; human disposition is required |
| `PARTIAL` / 2 | A required input is invalid or coverage/mapping is incomplete; a clean conclusion is not available |

The JSON report includes:

- Package name/version/license and exact source revision.
- SHA-256 digests for lockfile, SBOM, full audit and production audit, plus the optional hidden installed lockfile.
- Optional `installedTree` status, expected/observed/matched install-path counts, missing required paths, permitted optional omissions, extra install paths and package/link metadata mismatches.
- Lockfile package-path and package-identity counts plus direct/transitive/dev/optional/peer/install-script/integrity summaries.
- CycloneDX component coverage, required missing and unexpected package identities, known optional-only omissions, and component-license gaps.
- Normalized production dependency-edge counts, required missing/extra directed edges, optional edge omissions, and unresolved lockfile/SBOM references.
- Full/production npm audit summary counts and per-path/advisory findings.
- Explicit reconciliation issue codes for unmapped nodes, package-name mismatches, missing SBOM components, extra SBOM components and unidentified component licenses.

## 5. Limitations and safe-use boundaries

This is a first implementation increment, not complete dependency assurance:

- The reconciler is offline. It does not run npm, contact registries, fetch advisory feeds, verify advisory freshness, or validate whether a suggested fix is currently available. The optional hidden-lockfile comparison reads an existing file only; it does not execute `npm ci` or modify the install tree.
- It does not replace `npm audit`, the package manager's dependency resolution, CycloneDX generation, SBOM attestation, signed provenance, CodeQL or the existing CI evidence pipeline.
- SBOM comparison uses normalized dependency edge sets keyed by `name@version` identities and therefore collapses duplicate install paths at the SBOM graph layer. The optional hidden-lockfile comparison separately preserves and compares physical install paths, duplicate versions, workspace aliases, versions, registry resolution metadata and lockfile integrity strings. It does not hash installed package contents, verify file bytes against integrity values, establish npm install reproducibility, prove hidden-lockfile freshness, or replace signed build provenance.
- Optional-only package/component and edge omissions are reported separately from required graph gaps. A dependency identity or edge is still required when any resolved install path provides a non-optional path.
- License labels are surfaced and missing component license records are reported. The tool does not interpret SPDX expressions, decide GPL/LGPL compatibility, evaluate distribution obligations or replace a qualified legal/license reviewer.
- Audit advisory identifiers, ranges, URL/title/CWE metadata and lockfile path mappings are carried as supplied by npm. No historic Aikido fingerprint or legacy finding is inferred or declared resolved.
- A zero-finding/complete result applies only to these input files and this reconciler's current matching rules. It is not proof of absence, independent review, risk acceptance, production certification or Aikido parity.
- The CLI is read-only with respect to package manifest, lockfile, source and dependencies. It writes a report only when an explicit `--output` is supplied; no automatic fixes, package changes, issue closures or risk acceptances occur.

## 6. Validation and next acceptance gates

Current synthetic coverage verifies nested/scoped package parsing, nearest-ancestor lockfile dependency resolution, workspace aliases, nested duplicate versions and paths, `devOptional` classification, CycloneDX root identity/license validation, PURL-canonical workspace identity with separate display labels, npm audit summary parsing and threshold behavior, audit node-path mapping, full/production reconciliation, missing/extra graph edges, required leaf dependency-node records, optional-only component/edge omissions, missing-SBOM/license conditions, unresolved install paths, exact source-revision validation, descriptor-bound input handling and symlink rejection. The installed-tree fixtures cover exact path matching, duplicate package paths, workspace link targets, optional-only omissions, required children under present optional parents, same-depth optional ancestry independent of lexical order, missing/extra packages, version/integrity drift and the optional-not-run state. The focused reconciler suite passes 21/21 with zero skips; the separate secret-scanner suite passes 15/15 and combined tests pass 36/36. Final hosted PR #451 run #47702555694 passed 7/7 jobs. Both Node 22/24 artifacts are `overallStatus=CLEAN`: 200/200 production SBOM identities, 428/428 dependency edges, installed-tree `MATCHED` with 205 expected / 182 installed / 23 permitted optional omissions / zero discrepancies, and zero full/production npm audit vulnerabilities. The run-bound evidence consolidation verified source revisions and checksums, including the clean source tree. A local SAST-inclusive combined rerun was not completed because `acorn` was absent from this isolated worktree and workstation policy denied `npm ci`; the hosted dependency-installed Node 22/24 matrices passed. These artifacts retain fresh hidden lockfiles from `npm ci`, though the comparator does not hash installed package contents. Qualified license/distribution/SBOM/provenance review remains open under #23.

Before closing #23:

- PR #451 generates these inputs inside each supported Node 22/24 hosted dependency job after a fresh `npm ci`: retains `node_modules/.package-lock.json`, full/production audit JSON, generated CycloneDX SBOM, comparator report, npm/Node versions and command exit statuses in revision-bound CI artifacts. The comparator step remains non-blocking and records its disposition explicitly.
- Review the retained artifacts from the merged exact-mainline workflow, verify source-revision and input-digest equality, compare install-path counts/missing/extra/mismatch arrays for both runtimes, and investigate every discrepancy before recording an accepted exact-tree result.
- Review component license findings and optional/native package distribution notices (including Sharp/libvips) with a qualified reviewer; do not infer SPDX compatibility from labels.
- Bind the reconciler output to revision-bound CI evidence only after accuracy, resource bounds and failure modes are independently checked. Keep this preview non-blocking.

## 7. Tracking

- #443 — internal security assurance replacement program.
- #23 — qualified dependency, lockfile, license, SBOM and provenance review.
- #14 / #25 — independent tenant/site and platform security assurance.
- #234 / #235 / #277 — historical vendor records requiring individual evidence-based reconciliation.
