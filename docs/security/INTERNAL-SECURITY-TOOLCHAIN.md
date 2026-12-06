# Internal Security Assurance Toolchain

> **Status:** Phases 1 and 2 are merged to mainline through PRs #444 and #446. Phase 3 dependency/SBOM reconciliation and the optional installed-tree metadata comparator are merged through PRs #447, #448 and #449. PR #451 merged the non-blocking CI capture of hidden installed lockfiles, audit JSON and comparator reports across Node 22/24. Post-merge workflow #47704295681 passed 7/7, including signed mainline SLSA provenance/SBOM attestation verification and evidence consolidation. Both runtime reconciliation reports are CLEAN. The comparator remains non-blocking, and the internal toolchain does not replace every historical Aikido capability or the qualified human review required under #23.
> **Scope:** Read-only, internal developer-preview security checks.
> **External assurance:** Independent tenant review #14 and platform review #25 remain separate, incomplete gates.

## 1. Objective and verified baseline

The project is moving its scanner logic, policy, evidence normalization and remediation workflow in-house. The product mainline does not currently depend on Aikido as an npm package, runtime import, application API, build dependency or lockfile entry. The remaining Aikido reliance is historical scanner evidence, a set of tracker issues and documentation/process references. The unmerged vendor API collector PR #442 is superseded by the internal program in issue #443 and is not part of the replacement design.

Existing controls must be reused rather than cloned:

| Capability | Existing internal control | Replacement status |
|---|---|---|
| Dependency vulnerabilities | Pinned npm graph; full and production `npm audit` in CI | Existing CI control retained; initial offline audit/lockfile reconciliation preview available, expanded coverage pending |
| Dependency inventory | `scripts/generate-sbom.js`, CycloneDX, lockfile checks | Existing generator retained; initial package identity/license metadata reconciliation preview available |
| Provenance and build integrity | Signed provenance/SBOM attestations and evidence consolidation | Existing control retained |
| Source security analysis | Hosted CodeQL / GitHub Advanced Security | Keep enabled; five internal JavaScript AST rules are merged as a supplemental non-blocking check |
| Secret detection | Internal read-only secret scanner (`scripts/security/secret-scan.js`, `security:secrets`) | Phase 1 merged; bounded patterns and partial-coverage reporting |
| Git-history secret review | Bounded read-only reachable non-merge Git-history scan | Phase 1 merged; binary/unsupported/history-limit gaps remain `PARTIAL` |
| Domain/asset-surface checks | Legacy vendor snapshot only; exact asset authorization not evidenced | Internal asset registry and safe checks planned; no active probing yet |
| Auto-remediation | 40 historical proposals reconciled as PR state, not finding closure | Reviewed source-native remediation only; no auto-merge |

This is a migration roadmap, not equivalence certification. Internal scanners can have false negatives and false positives. Each capability remains partial until its rules, coverage, performance and operating controls are tested and documented.

## 2. Phase 1: internal secret scanner

The merged Phase 1 implementation provides the dependency-free Node CLI at `scripts/security/secret-scan.js`, with the npm command `security:secrets`.

### Usage

Run from the repository root:

```sh
npm run security:secrets
npm run security:secrets -- --history
npm run security:secrets -- --history --format=sarif
```

The default scans Git-tracked and non-ignored untracked regular files in the current worktree. `--history` additionally examines added patch lines from reachable non-merge Git commits. The default history limit is 5,000 commits and the aggregate patch-output ceiling is 128 MiB, processed in 25-commit batches with a 16 MiB per-batch process-output cap; exceeding a configured bound produces a `PARTIAL` report, never a clean result.

Supported output formats are deterministic, sorted JSON and SARIF 2.1.0. Findings contain rule identifiers, severity, confidence, repository-relative path, line, a non-secret location fingerprint and source references. No matched value, source excerpt or candidate hash is emitted. The fingerprint hashes only rule ID, path and line; it deliberately does not hash the secret value, avoiding offline guessing of weak credentials.

Exit codes:

| Code | Meaning |
|---:|---|
| 0 | Scan coverage is complete and no findings were detected |
| 1 | One or more findings were detected |
| 2 | Input, Git, file-size, history or result-limit conditions made the scan incomplete or invalid |

### Current rule pack

| Rule | Detection | Severity / confidence |
|---|---|---|
| VSSEC-SECRET-001 | PEM private-key header | High / high |
| VSSEC-SECRET-002 | AWS access-key identifier pattern | High / high |
| VSSEC-SECRET-003 | GitHub token patterns | High / high |
| VSSEC-SECRET-004 | Stripe live-secret pattern | High / high |
| VSSEC-SECRET-005 | Slack access-token pattern | High / high |
| VSSEC-SECRET-006 | npm access-token pattern | High / high |
| VSSEC-SECRET-007 | Google API-key pattern | Medium / high |
| VSSEC-SECRET-008 | Credential-named assignment with a high-entropy literal | Medium / medium |

This is intentionally a small high-confidence starting set, not exhaustive secret discovery. It does not prove absence of credentials, detect every provider token type, validate token liveness, or inspect arbitrary binary formats.

### Coverage and safety boundaries

- Read-only: no file edits, credential revocation, repository rewrite, external requests or vendor API calls.
- Current-tree enumeration uses Git's tracked and non-ignored untracked inventory.
- Git ignored content, `.git`, `.worktrees`, `.tmp`, `node_modules`, test reports, coverage, build and distribution folders are excluded by policy.
- Files are opened once, validated with `fstat`, checked against the current path identity, and read through the same descriptor to avoid a stat-then-reopen race. Where supported, the open requests no-follow behavior. Symlinks, changed-path identities, non-regular files and binary files are skipped and make current-tree coverage `PARTIAL`; files over the configured 1 MiB limit and unreadable files also make the result partial. The tool does not silently classify unsupported content as clean.
- Git submodules are not recursively scanned. Run the tool separately within an authorized submodule checkout if its history is in scope.
- History scan reads at most 5,000 commits reachable from local refs, excluding merge commits, in batches of 25. Each Git child process has a 16 MiB output ceiling and total collected patch output is capped at 128 MiB. Binary patch entries, skipped batches, commit limits or output limits make history coverage `PARTIAL`. A `CLEAN` history result means only that supported added text lines in the scanned non-merge commits matched no current rules; it is not a proof over merge-only changes, binary content, unreachable commits or every credential format.
- The medium-confidence entropy heuristic is disabled for paths under `test/`, `__tests__/`, `__fixtures__/`, `fixtures/`, and files ending in `.test.*` or `.spec.*`, where synthetic values are common. Exact provider-token patterns still run in those paths. This precision trade-off is explicit and test-covered; it is not a blanket test-directory exclusion.
- All candidate values are transient in process memory only. Output contains no snippets or raw match values. Synthetic fixtures are composed at test runtime rather than stored as realistic credentials.
- This scanner does not upload SARIF to GitHub, change files, open issues or gate CI in Phase 1.

## 3. Remaining replacement phases

### Phase 2 — source/SAST rules

**Phase 2 merged implementation (PR #446; five initial AST rules):** [Internal SAST Source Map and Parser Decision](INTERNAL-SAST-SOURCE-MAP.md) records the tracked JavaScript inventory, real source/sink locations, known-safe wrappers, false-positive examples and five initial rule candidates. The first-party application snapshot contained 140 relevant JavaScript files at discovery. The source inventory remains a navigation aid, not a vulnerability report.

Acorn 8.19.0 is now pinned as an exact development-only dependency. Installation used the already-authorized native `node.exe` to invoke npm's CLI JavaScript entry point with `--ignore-scripts`; Windows `.cmd` launchers are not native executables accepted by Local Commander. No permission widening or interpreter bypass was used. npm 11.20.0 audited 181 packages and reported zero vulnerabilities; Acorn is MIT-licensed and has no package dependencies.

The new read-only CLI is `scripts/security/sast-scan.js`, invoked with `npm run security:sast`. It reuses Phase 1's working-tree inventory, ignore policy, path normalization, redacted finding/fingerprint contract and configurable JSON/SARIF writer rather than duplicating a second report framework. Each rule now has immutable declarative metadata for owner, threat, sources, sinks, safe wrappers, severity rationale, confidence, CWE references, limitations and first supported scanner version. The same catalog is included in canonical JSON and SARIF driver rule properties; regression tests require all five entries and verify JSON/SARIF metadata parity. Enabled rules are `VSSEC-SAST-001` (global dynamic JavaScript evaluation and imported `node:vm` execution APIs), `VSSEC-SAST-002` (dynamic `child_process` shell execution), `VSSEC-SAST-003` (dynamic DOM HTML insertion), `VSSEC-SAST-004` (request-derived outbound HTTP destinations), and `VSSEC-SAST-005` (request-derived filesystem paths). The shared AST scope/import resolver handles CommonJS and ESM aliases, lexical shadowing and known-safe `shell:false` patterns; Redis `client.eval()` is a negative control. Rule 003 detects dynamic `innerHTML`/`outerHTML` assignments, dynamic `insertAdjacentHTML` content and dynamic global `document.write/writeln` arguments. It ignores static content, `textContent`, unrelated `.write()` methods and shadowed `document`. Its only trusted HTML exception is the exact math-render client response in `apps/admin/assets/platform.js`: a unique `const` initialized by `await json('/api/v1/math/render', ...)`, consumed only in the `if (data.rendered)` consequent, and backed by a cross-file regression of the API route, formula validation, KaTeX trust/strict/size/expansion settings and escaped fallback. It does not trust sanitizer-like function names or suppress all HTML sinks. Rule 004 traces recognized request fields rooted at `req`/`request` function parameters through unique `const` aliases to server-side global `fetch` or imported `node:http`/`node:https` `request`/`get` calls, including URL constructor expressions. For Node HTTP options it inspects destination-affecting `hostname`, `host`, `protocol`, `port` and `socketPath` properties, including const aliases and object spreads, and also checks the second options argument in `request(url, options[, callback])` / `get(url, options[, callback])` overloads where options override URL-derived destinations. Callback functions and request data confined to `headers`/`path` are not treated as destination overrides. It excludes browser asset paths, static/config-only URL values, shadowed `fetch`, `fetchImpl` injection and invalid object-literal `fetch` inputs. It is bounded syntactic source tracing, not arbitrary interprocedural taint analysis or universal HTTP-client coverage. The current app-source review found no direct request-parameter flow into the covered outbound sinks. Rule 005 checks direct request-derived path arguments to Node `fs` and `fs/promises` APIs across read, write, delete, open, stream, directory, permission, metadata, path-inspection, link and symlink operations; it inspects both path arguments for `rename`, `copyFile`, `link` and `symlink`. Sources are bounded to recognized `req`/`request` fields and unique local `const` aliases. A narrow exception accepts a same-block fail-closed `startsWith(root + path.sep)` guard only when its root structurally matches the base `path.resolve` used to build the file path. Synthetic fixtures also verify that a mismatched-root guard remains reportable. This is not arbitrary interprocedural path tracing and does not establish symlink containment; `realpath`/`lstat` and symlink semantics need separate analysis. The scan has explicit file/AST/findings bounds, never prints source values, and reports parse errors or unsupported syntax as `PARTIAL`.

The five-rule implementation was developed and merged through PR #446. The final feature head `beaa7561467906484df4865c5acfc2b0b453b722` passed exact-head push workflow [#47671537031](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47671537031) and PR workflow [#47671540211](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47671540211). Mainline merge commit is `434d4ec836664b8bfc4b149a3126f6fa2caa0e4b`; post-merge mainline workflow [#47672066768](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47672066768) passed 7/7, including Node 22/24, CodeQL, browser/accessibility, PostgreSQL/Memgraph integration, mainline signed lockfile/SBOM attestation and evidence consolidation. The scanner 0.6.1 / rules 2026-12-06.7 follow-up adds immutable rule threat metadata to JSON/SARIF, broader Node HTTP destination-overload coverage and expanded Node filesystem path sinks. Local Node 22.23.5 validation passes 42/42 combined Phase 1/Phase 2 focused tests (27 SAST + 15 secret-scanner tests; zero skips). The code scan bound to implementation commit `a406c268f27afb95ffea6b8cff695cde93fd3d7a` is `CLEAN` and complete: 747 paths enumerated, 141 JavaScript files parsed, 1,635,924 bytes scanned (407,534 AST-node visits), no parse/unsupported/limit errors and zero findings for the five enabled rules; metadata/SARIF parity validation also passed. Earlier 0.6.0 baseline full scans measured 1,029 ms, 1,038.7 ms and 1,347.2 ms (median 1,038.7 ms) on this Windows workstation; treat these as baseline sanity samples, not a 0.6.1 performance benchmark, portable performance claim or CI threshold. These results are limited to the supported syntactic rules and scanned files—not proof of absence, general interprocedural taint analysis, TypeScript/TSX coverage, security certification or Aikido parity. Keep #445 open because broader TypeScript/TSX and precision acceptance remains outstanding. Keep the scanner non-blocking; CodeQL and existing supply-chain controls remain enabled.

### Phase 3 — dependency and supply-chain reconciliation

**Initial offline implementation preview:** `scripts/security/dependency-reconcile.js`, invoked with `npm run security:dependencies`, consumes existing package-lock v3, CycloneDX and full/production npm audit JSON inputs. It reuses `scripts/normalize-sbom.js` for root package/SPDX validation; maps audit node paths to lockfile package versions; handles linked local/workspace packages at their installed aliases, treats nested duplicate install paths as transitive with version-specific identity, and classifies npm `devOptional` entries as development scope; compares unique production `name@version` identities against SBOM components; reports license-metadata gaps and audit-scope mismatches; and emits revision-bound JSON with SHA-256 input digests. Summary-only mode reproduces the existing high/critical npm audit threshold. The implementation adds no dependencies and does not run npm, contact registries, fetch advisories, modify packages, suppress findings or accept risk. PR #448 merged the dependency-edge increment to main at `0875fd2ad95c082e8883e44be71339a4b6ab147e`; it builds normalized lockfile and CycloneDX directed edge sets using nearest-ancestor `node_modules` lookup and BOM reference/PURL mapping. PR #449 then merged optional hidden-lockfile comparison at `9f858c642859b1f00ecd0bd0a1cb42288d387a94`, preserving exact physical install paths, nested duplicates, optional omissions, workspace link targets, version and integrity metadata. Required missing/extra relations create explicit issue codes; optional-only component and edge omissions are retained separately, while the presence of any required install path keeps that identity/edge required. The SBOM graph layer still normalizes by `name@version`; the optional hidden-lockfile comparison separately preserves physical duplicate install paths and compares version, resolved/integrity metadata and workspace link targets. It does not hash installed package contents or prove hidden-lockfile freshness. The merged edge reconciler passed 15/15 tests; the installed-tree comparator now passes 21/21 synthetic tests, including fixed-point optional-ancestry and workspace PURL/display-name identity regressions. Initial PR #451 hosted artifacts exposed two false missing-required results for transitive optional Sharp paths; the fixed-point correction now reports `installedTree.status=MATCHED` on both runtimes, with 23 optional omissions and no missing-required/extra/mismatched installed paths. The initial hosted reports also exposed an EnginEx SBOM display-name/PURL identity mismatch (`enginex` versus canonical `enginex-ai-native@7.0.0`). PURL-canonical identity mapping preserves the display name separately and resolves the discrepancy. Final hosted PR #451 run #47702555694 passed 7/7; both Node 22/24 reconciliation reports are CLEAN, with 200/200 production SBOM identities and 428/428 dependency edges matched. Qualified dependency/license/distribution/SBOM/provenance review remains open. The separate secret-scanner suite passes 15/15. PR #449's hosted Node 22/24 test matrix, PostgreSQL/Memgraph integration, CodeQL, browser smoke and candidate evidence consolidation all passed; exact-main workflow #47696255525 passed 7/7 including the signed mainline attestation. Documentation-only PR #450 then merged; exact-main workflow #47698611952 passed 7/7 on the refreshed mainline, including all mainline-only evidence. The SAST-inclusive combined rerun was not completed locally because `acorn` was absent from this isolated worktree and workstation policy denied `npm ci`. Coverage includes workspace links, nested/scoped installs, duplicate versioned package paths, `devOptional`, optional omissions, missing/extra directed edges, absent leaf dependency records, required children of present optional parents, exact install-path parity fixtures, workspace link-target/version/integrity drift, missing/extra physical paths, CLI summary threshold, descriptor-bound bounded input reads and symlink rejection. The pre-follow-on merged Phase 1/2/3 baseline passed 57/57 (27 SAST + 15 secret scanner + 15 reconciler tests). The follow-on adds four reconciler cases. The SAST-inclusive combined rerun for this follow-on was not completed locally because Acorn was absent from the isolated worktree and workstation policy denied `npm ci`; PR #449 hosted CI passed the full dependency-installed Node 22/24 matrix. A local SAST working-tree scan at earlier code/test commit `6928136dc6e67cc7453732f311077eca0ec534bd` was CLEAN/complete: 750 paths, 142 JavaScript files, 1,679,430 bytes and 420,106 AST-node visits, with no parse/unsupported/limit errors and zero findings for the five enabled rules.

The detailed contracts, usage and limitations are in [Internal Dependency and SBOM Evidence Reconciliation](INTERNAL-DEPENDENCY-EVIDENCE-RECONCILIATION.md). PR #448 merged the lockfile/CycloneDX edge comparison to main. PR #449 merged the optional `--installed-lockfile node_modules/.package-lock.json` input to compare exact physical install paths, nested duplicates, optional-only omissions, versions, registry resolution/integrity metadata and workspace link targets. It reuses the existing bounded descriptor-safe JSON reader, adds no dependency or lockfile change, does not run npm and remains non-blocking. The comparator passes 21/21 focused synthetic tests; the reconciler/secret-scanner combined suites pass 36/36. Initial PR #451 artifacts exposed two transitive optional Sharp omissions falsely classified as required because lexical traversal could process a child before its absent optional parent. The fixed-point ancestry resolver and same-depth regression now yield `installedTree.status=MATCHED` on both supported runtimes. The initial overall reports also exposed an EnginEx SBOM display-name/PURL identity mismatch; PURL-canonical identity mapping and a dedicated workspace regression resolved that discrepancy. Final hosted run #47702555694 passed 7/7 jobs, including Node 22/24, PostgreSQL/Memgraph integration, CodeQL, browser smoke and candidate evidence consolidation. Both Node reports are `CLEAN`: 200/200 production SBOM identities, 428/428 dependency edges, 205 expected installed paths, 182 present/matched paths, 23 permitted optional omissions, and zero required gaps, extras, metadata mismatches or reconciliation issues. Full and production npm audits report zero vulnerabilities. The run-bound release-readiness artifact confirms a clean source tree; canonical readiness remains NOT_PRODUCTION_CERTIFIED / NO-GO. The comparator checks hidden-lockfile metadata; it does not hash installed package contents or prove byte-for-byte package integrity, cross-platform install reproducibility or provenance. Qualified human dependency/license/distribution/SBOM/provenance review remains open under #23, as do independent review requirements. Do not replace or duplicate existing npm audit, CycloneDX generation, signed provenance/SBOM attestations or independent review.

### Phase 4 — authorized asset inventory

Create an explicit manifest for canonical hostnames, owner/authorization evidence, allowed checks, exclusions and review/expiry date. Begin with offline and passive metadata checks. Any active DNS/TLS/HTTP request must require an exact approved allowlist, rate limits and a non-invasive probe policy. Do not scan the legacy domain item until its asset identity and authorization are verified. No arbitrary or third-party targets.

### Phase 5 — CI and evidence integration

Only after rule precision, scan duration, resource bounds, false-positive handling and failure behavior are measured should the new scanner become a required CI check. PR #451 has merged optional, non-blocking revision-bound installed-tree reconciliation artifacts for Node 22/24 while retaining the existing CodeQL, dependency-audit threshold and signed supply-chain checks as separate controls. Any later required-check rollout must be explicit.

### Phase 6 — historical finding disposition

- #234: the 12 SAST and one secret-history records are aggregate-only in the retained report. Reassess with internal tools and source-level investigation; keep all individual dispositions explicit. Never infer that a scanner returning zero findings resolves the old vendor records.
- #235: verify the asset owner's exact identity and scope before any active check; explain the 1970 timestamp only with source evidence and a fresh authorized result.
- #277: the 40 AutoFix proposal PRs have a 27 merged / 13 closed-without-merge / 0 open GitHub-state inventory. This is not a mapping to vendor finding fingerprints. Maintain the proposal-to-source audit and resolve only when evidence is available.
- #23: continue human dependency/license/SBOM review separately from automation.
- #14 and #25: independent assurance remains open. Internal code and scans cannot self-certify or substitute for independent review.

## 4. Reporting and remediation policy

Every new internal finding should include scanner/rule version, source SHA, stable rule ID, bounded location, severity, confidence, a safe explanation, deduplication fingerprint, first/last observed metadata, evidence artifact reference and an explicit disposition/owner. JSON is the canonical machine record; SARIF is the interoperability projection. Sort results deterministically and bind manifests to exact source revisions.

Accepted exceptions must be narrowly scoped, justified, owned, time-bounded and tested. Do not suppress rules broadly to make counts smaller. Do not automatically merge changes or accept risk. Secret findings must never be copied into issue bodies, logs, reports, test failure messages or commit diffs; rotate/revoke active credentials through the approved operator process, not the scanner.

## 5. Release and assurance boundary

The toolchain is maintainer engineering, not independent security approval. Release readiness remains **8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN**, `readyForProduction=false`, **NOT_PRODUCTION_CERTIFIED / NO-GO**. Package `virgoscorpio-hub@0.6.2` remains private and unreleased. This effort does not authorize a SemVer increment, release tag, package publication, deployment or production promotion.

Phase 1 itself adds no dependency or lockfile change; Phase 2 separately adds the exact-pinned, development-only Acorn 8.19.0 parser and its lockfile record. Phase 3 adds no dependency or lockfile entry. No runtime/API/schema/migration behavior changed, and package version remains 0.6.2. Any later runtime or production dependency change requires a separate source-backed issue, tests and release analysis.

## 6. Tracking

- #443 — internal security assurance toolchain replacement program.
- #124 — maintainer-led security hardening and continuity.
- #23 — dependency/license/SBOM/provenance review.
- #234 — legacy SAST and secret-history findings.
- #235 — legacy domain freshness and authorized scope.
- #277 — legacy AutoFix proposals and finding reconciliation.
- #14 / #25 — independent tenant and platform assurance.
- #442 — vendor API collector PR, superseded; do not merge.
