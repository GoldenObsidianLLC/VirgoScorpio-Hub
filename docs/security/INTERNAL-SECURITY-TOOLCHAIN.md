# Internal Security Assurance Toolchain

> **Status:** Phase 1 secret-scanner and Phase 2 initial SAST candidates are on unmerged feature branches; they do not replace every historical Aikido capability.
> **Scope:** Read-only, internal developer-preview security checks.
> **External assurance:** Independent tenant review #14 and platform review #25 remain separate, incomplete gates.

## 1. Objective and verified baseline

The project is moving its scanner logic, policy, evidence normalization and remediation workflow in-house. The product mainline does not currently depend on Aikido as an npm package, runtime import, application API, build dependency or lockfile entry. The remaining Aikido reliance is historical scanner evidence, a set of tracker issues and documentation/process references. The unmerged vendor API collector PR #442 is superseded by the internal program in issue #443 and is not part of the replacement design.

Existing controls must be reused rather than cloned:

| Capability | Existing internal control | Replacement status |
|---|---|---|
| Dependency vulnerabilities | Pinned npm graph; full and production `npm audit` in CI | Existing control retained; internal normalized reconciliation planned |
| Dependency inventory | `scripts/generate-sbom.js`, CycloneDX, lockfile checks | Existing control retained; evidence enrichment planned |
| Provenance and build integrity | Signed provenance/SBOM attestations and evidence consolidation | Existing control retained |
| Source security analysis | Hosted CodeQL / GitHub Advanced Security | Keep enabled as a supplemental check; add internal rule pack |
| Secret detection | No source-controlled internal scanner identified in the reviewed mainline | Phase 1 scanner candidate below |
| Git-history secret review | No source-controlled internal scanner identified in the reviewed mainline | Phase 1 bounded Git-history scan candidate below |
| Domain/asset-surface checks | Legacy vendor snapshot only; exact asset authorization not evidenced | Internal asset registry and safe checks planned; no active probing yet |
| Auto-remediation | 40 historical proposals reconciled as PR state, not finding closure | Reviewed source-native remediation only; no auto-merge |

This is a migration roadmap, not equivalence certification. Internal scanners can have false negatives and false positives. Each capability remains partial until its rules, coverage, performance and operating controls are tested and documented.

## 2. Phase 1: internal secret scanner

The first code increment adds the dependency-free Node CLI at `scripts/security/secret-scan.js`, with the npm command `security:secrets`.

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

**Phase 2 implementation preview (five initial AST rules; feature branch, not merged):** [Internal SAST Source Map and Parser Decision](INTERNAL-SAST-SOURCE-MAP.md) records the tracked JavaScript inventory, real source/sink locations, known-safe wrappers, false-positive examples and five initial rule candidates. The first-party application snapshot contained 140 relevant JavaScript files at discovery. The source inventory remains a navigation aid, not a vulnerability report.

Acorn 8.19.0 is now pinned as an exact development-only dependency. Installation used the already-authorized native `node.exe` to invoke npm's CLI JavaScript entry point with `--ignore-scripts`; Windows `.cmd` launchers are not native executables accepted by Local Commander. No permission widening or interpreter bypass was used. npm 11.20.0 audited 181 packages and reported zero vulnerabilities; Acorn is MIT-licensed and has no package dependencies.

The new read-only CLI is `scripts/security/sast-scan.js`, invoked with `npm run security:sast`. It reuses Phase 1's working-tree inventory, ignore policy, path normalization, redacted finding/fingerprint contract and configurable JSON/SARIF writer rather than duplicating a second report framework. Each rule now has immutable declarative metadata for owner, threat, sources, sinks, safe wrappers, severity rationale, confidence, CWE references, limitations and first supported scanner version. The same catalog is included in canonical JSON and SARIF driver rule properties; regression tests require all five entries and verify JSON/SARIF metadata parity. Enabled rules are `VSSEC-SAST-001` (global dynamic JavaScript evaluation and imported `node:vm` execution APIs), `VSSEC-SAST-002` (dynamic `child_process` shell execution), `VSSEC-SAST-003` (dynamic DOM HTML insertion), `VSSEC-SAST-004` (request-derived outbound HTTP destinations), and `VSSEC-SAST-005` (request-derived filesystem paths). The shared AST scope/import resolver handles CommonJS and ESM aliases, lexical shadowing and known-safe `shell:false` patterns; Redis `client.eval()` is a negative control. Rule 003 detects dynamic `innerHTML`/`outerHTML` assignments, dynamic `insertAdjacentHTML` content and dynamic global `document.write/writeln` arguments. It ignores static content, `textContent`, unrelated `.write()` methods and shadowed `document`. Its only trusted HTML exception is the exact math-render client response in `apps/admin/assets/platform.js`: a unique `const` initialized by `await json('/api/v1/math/render', ...)`, consumed only in the `if (data.rendered)` consequent, and backed by a cross-file regression of the API route, formula validation, KaTeX trust/strict/size/expansion settings and escaped fallback. It does not trust sanitizer-like function names or suppress all HTML sinks. Rule 004 traces recognized request fields rooted at `req`/`request` function parameters through unique `const` aliases to server-side global `fetch` or imported `node:http`/`node:https` `request`/`get` calls, including URL constructor expressions. For Node HTTP options it inspects destination-affecting `hostname`, `host`, `protocol`, `port` and `socketPath` properties, including const aliases and object spreads, and also checks the second options argument in `request(url, options[, callback])` / `get(url, options[, callback])` overloads where options override URL-derived destinations. Callback functions and request data confined to `headers`/`path` are not treated as destination overrides. It excludes browser asset paths, static/config-only URL values, shadowed `fetch`, `fetchImpl` injection and invalid object-literal `fetch` inputs. It is bounded syntactic source tracing, not arbitrary interprocedural taint analysis or universal HTTP-client coverage. The current app-source review found no direct request-parameter flow into the covered outbound sinks. Rule 005 checks direct request-derived path arguments to Node `fs` and `fs/promises` APIs across read, write, delete, open, stream, directory, permission, metadata, path-inspection, link and symlink operations; it inspects both path arguments for `rename`, `copyFile`, `link` and `symlink`. Sources are bounded to recognized `req`/`request` fields and unique local `const` aliases. A narrow exception accepts a same-block fail-closed `startsWith(root + path.sep)` guard only when its root structurally matches the base `path.resolve` used to build the file path. Synthetic fixtures also verify that a mismatched-root guard remains reportable. This is not arbitrary interprocedural path tracing and does not establish symlink containment; `realpath`/`lstat` and symlink semantics need separate analysis. The scan has explicit file/AST/findings bounds, never prints source values, and reports parse errors or unsupported syntax as `PARTIAL`.

The five-rule implementation commit `92682becf46e253b5df19515e170d39626fe5475` passed exact-head push workflow [#47632355650](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47632355650) and PR workflow [#47632360818](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47632360818), including Node 22/24, CodeQL, browser/accessibility, PostgreSQL/Memgraph integration and evidence consolidation; branch-only lockfile/SBOM attestation was skipped by policy. The scanner 0.6.1 / rules 2026-12-06.7 follow-up adds immutable rule threat metadata to JSON/SARIF, broader Node HTTP destination-overload coverage and expanded Node filesystem path sinks. Local Node 22.23.5 validation passes 42/42 combined Phase 1/Phase 2 focused tests (27 SAST + 15 secret-scanner tests; zero skips). The current working-tree scan is `CLEAN` and complete: 747 paths enumerated, 141 JavaScript files parsed, 1,635,924 bytes scanned (407,534 AST-node visits), no parse/unsupported/limit errors and zero findings for the five enabled rules; metadata/SARIF parity validation also passed. Earlier 0.6.0 baseline full scans measured 1,029 ms, 1,038.7 ms and 1,347.2 ms (median 1,038.7 ms) on this Windows workstation; treat these as baseline sanity samples, not a 0.6.1 performance benchmark, portable performance claim or CI threshold. These results are limited to the supported syntactic rules and scanned files—not proof of absence, general interprocedural taint analysis, security certification or Aikido parity. The earlier five-rule baseline and the docs-reconciled head `d3df4b4c7fce8d4e5482b832223ea66b6f282cbe` passed exact-head hosted CI (push #47640949165; PR #47640952987). The subsequent 0.6.1 / rules 2026-12-06.7 URL-overload and `socketPath` precision changes require new exact-head hosted CI and maintainer review; prior green runs do not validate this later code. Keep #445 open and the scanner non-blocking; CodeQL and existing supply-chain controls remain enabled.

### Phase 3 — dependency and supply-chain reconciliation

Extend the existing package-lock, npm audit, CycloneDX, provenance and release-evidence pipeline. Normalize package name/version/parent path, direct/transitive/optional/dev scope, advisory ID/source, affected and fixed version, license evidence, SBOM membership and disposition. Do not embed a stale locally curated CVE database. External feeds may remain advisory data sources; scanner logic, reconciliation, policy and evidence are internally maintained. The qualified human license/distribution and SBOM review in #23 remains required.

### Phase 4 — authorized asset inventory

Create an explicit manifest for canonical hostnames, owner/authorization evidence, allowed checks, exclusions and review/expiry date. Begin with offline and passive metadata checks. Any active DNS/TLS/HTTP request must require an exact approved allowlist, rate limits and a non-invasive probe policy. Do not scan the legacy domain item until its asset identity and authorization are verified. No arbitrary or third-party targets.

### Phase 5 — CI and evidence integration

Only after rule precision, scan duration, resource bounds, false-positive handling and failure behavior are measured should the tool become a CI check. Publish revision-bound JSON/SARIF and coverage manifests with the existing evidence tooling. Required-check rollout must be explicit; retain CodeQL, dependency audit and signed supply-chain checks.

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

No runtime/API/schema/migration/lockfile change is part of the Phase 1 design. The new npm script does not add a dependency or change the package version. Any later runtime or dependency change requires a separate source-backed issue, tests and release analysis.

## 6. Tracking

- #443 — internal security assurance toolchain replacement program.
- #124 — maintainer-led security hardening and continuity.
- #23 — dependency/license/SBOM/provenance review.
- #234 — legacy SAST and secret-history findings.
- #235 — legacy domain freshness and authorized scope.
- #277 — legacy AutoFix proposals and finding reconciliation.
- #14 / #25 — independent tenant and platform assurance.
- #442 — vendor API collector PR, superseded; do not merge.
