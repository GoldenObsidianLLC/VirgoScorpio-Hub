# Internal Dependency and SBOM Evidence Reconciliation

> **Status:** Phase 3 implementation preview — 6 December 2026. The offline reconciler and synthetic tests are on a development branch; they are not a CI gate and do not close issue #23.
> **Scope:** Read-only analysis of user-supplied/current local npm audit JSON, package-lock v3 and CycloneDX SBOM inputs. No registry or advisory-feed requests are made by the reconciler.
> **Assurance boundary:** This is a maintainer-owned evidence aid. Qualified dependency/license/SBOM review #23 and independent assurance #14/#25 remain open.

## 1. Purpose and reuse

Phase 3 extends the existing supply-chain pipeline rather than creating a second audit, SBOM generator or advisory database.

Existing repository controls remain authoritative for generating inputs:

- `npm audit` full and production scopes remain the source of advisory observations and continue to run in hosted CI.
- `scripts/generate-sbom.js` and `scripts/normalize-sbom.js` remain the CycloneDX generator and canonical root-identity/license validator.
- `package-lock.json` remains the pinned npm dependency graph.
- Existing CI revision-bound evidence staging, candidate aggregation, signed mainline attestations and provenance checks remain unchanged.

The new CLI is `scripts/security/dependency-reconcile.js`, exposed as `npm run security:dependencies`. It reuses the package-lock and CycloneDX validators and does not add a dependency.

## 2. Inputs and usage

Run from the repository root. The default input paths are:

| Input | Default path | Required contract |
|---|---|---|
| Lockfile | `package-lock.json` | npm lockfile v3; root name/version must match package.json |
| CycloneDX | `artifacts/virgoscorpio-hub.sbom.cdx.json` | CycloneDX component/dependency arrays; root package identity and declared license must match package.json |
| Full audit | `artifacts/evidence/npm-audit-all.json` | `npm audit --json` report |
| Production audit | `artifacts/evidence/npm-audit-production.json` | `npm audit --omit=dev --json` report |

Example workflow:

```sh
mkdir -p artifacts/evidence
npm audit --json > artifacts/evidence/npm-audit-all.json
npm audit --omit=dev --json > artifacts/evidence/npm-audit-production.json
npm run sbom
npm run security:dependencies -- --output artifacts/evidence/dependency-reconciliation.json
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

The preview:

1. Validates lockfile v3 and package root identity; indexes package install paths, versions, direct/transitive classification and dev/optional/peer/install-script/integrity metadata. Linked workspace/local-file packages are resolved through their lockfile link target and reclassified at their installed alias; top-level direct classification requires an exact one-hop `node_modules/<package>` path, so nested duplicates keep their own locked version and remain transitive even when the package name is also a root dependency; npm `devOptional` entries are treated as development scope and excluded from the production SBOM comparison.
2. Uses the shared CycloneDX normalizer on a clone of the input, validating root type, package URL, `bom-ref`, version and root SPDX license without mutating the caller's object.
3. Parses and reconciles full and production npm audit severity totals, advisory metadata, affected package node paths, lockfile versions and suggested fixes.
4. Compares unique `name@version` identities between non-development lockfile entries and CycloneDX components; records missing/extraneous components and component license metadata gaps.
5. Checks whether production-scope audit findings are represented in the full-scope audit report.
6. Emits deterministically sorted JSON with the exact source revision and SHA-256 digests of the four input files.

The canonical report distinguishes npm's source summary counters (`severityCounts`) from expanded per-path/advisory rows (`findingCountsBySeverity`). One npm audit package record can resolve to multiple lockfile install paths; expanded finding counts must not be misread as npm's unique vulnerability total.

## 4. Status and exit codes

| Status / code | Meaning |
|---|---|
| `CLEAN` / 0 | Inputs reconcile completely and the audit reports no findings |
| `FINDINGS` / 1 | Inputs reconcile completely but one or more audit finding rows exist; human disposition is required |
| `PARTIAL` / 2 | A required input is invalid or coverage/mapping is incomplete; a clean conclusion is not available |

The JSON report includes:

- Package name/version/license and exact source revision.
- SHA-256 digests for lockfile, SBOM, full audit and production audit.
- Lockfile package-path and package-identity counts plus direct/transitive/dev/optional/peer/install-script/integrity summaries.
- CycloneDX component coverage, missing and unexpected package identities, and component-license gaps.
- Full/production npm audit summary counts and per-path/advisory findings.
- Explicit reconciliation issue codes for unmapped nodes, package-name mismatches, missing SBOM components, extra SBOM components and unidentified component licenses.

## 5. Limitations and safe-use boundaries

This is a first implementation increment, not complete dependency assurance:

- The reconciler is offline. It does not run npm, contact registries, fetch advisory feeds, verify advisory freshness, or validate whether a suggested fix is currently available.
- It does not replace `npm audit`, the package manager's dependency resolution, CycloneDX generation, SBOM attestation, signed provenance, CodeQL or the existing CI evidence pipeline.
- Initial SBOM comparison is based on unique package `name@version` identities. It does not yet prove complete dependency-edge equivalence, exact duplicate-install-path parity, package content integrity, clean `npm ci` installation or build provenance. Those are separate checks/evidence sources.
- License labels are surfaced and missing component license records are reported. The tool does not interpret SPDX expressions, decide GPL/LGPL compatibility, evaluate distribution obligations or replace a qualified legal/license reviewer.
- Audit advisory identifiers, ranges, URL/title/CWE metadata and lockfile path mappings are carried as supplied by npm. No historic Aikido fingerprint or legacy finding is inferred or declared resolved.
- A zero-finding/complete result applies only to these input files and this reconciler's current matching rules. It is not proof of absence, independent review, risk acceptance, production certification or Aikido parity.
- The CLI is read-only with respect to package manifest, lockfile, source and dependencies. It writes a report only when an explicit `--output` is supplied; no automatic fixes, package changes, issue closures or risk acceptances occur.

## 6. Validation and next acceptance gates

Current synthetic coverage verifies nested/scoped package parsing, lockfile package classification, CycloneDX root identity/license validation, npm audit summary parsing and threshold behavior, audit node-path mapping, full/production reconciliation, missing-SBOM/license conditions, unresolved install paths, exact source-revision validation, descriptor-bound input handling and symlink rejection. The reconciler's 10/10 tests are included in the combined 52/52 Phase 1/2/3 focused test run.

Before considering CI integration or closing #23:

- Run the tool against fresh full/production audit JSON and the exact-source generated SBOM from a current mainline candidate; retain input hashes and audit command exit statuses.
- Extend fixtures for npm audit report variants, duplicate package installs, scoped/workspace links, advisory aliases, production/dev overlap and SBOM package URL/reference variants.
- Add graph-edge reconciliation and explicit npm `npm ci`/installed-tree comparison or clearly retain those checks as separate evidence.
- Review component license findings and optional/native package distribution notices (including Sharp/libvips) with a qualified reviewer.
- Bind the reconciler output to revision-bound CI evidence only after accuracy, resource bounds and failure modes are independently checked. Keep this preview non-blocking.

## 7. Tracking

- #443 — internal security assurance replacement program.
- #23 — qualified dependency, lockfile, license, SBOM and provenance review.
- #14 / #25 — independent tenant/site and platform security assurance.
- #234 / #235 / #277 — historical vendor records requiring individual evidence-based reconciliation.
