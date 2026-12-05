# Dependency, SBOM and Scanner Evidence — Maintainer Pre-Review

**Disposition:** Maintainer pre-review complete; qualified human/license review remains outstanding.<br>
**Formal gate:** [Issue #23](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/23) remains OPEN / PARTIAL.<br>
**Dependency/source review baseline:** `84eea318a372356f38621c83c98cbcf1ffc9de37` (runtime/dependency graph inspected).<br>
**Current mainline after documentation-only PR #381:** `ad09c21379943e5d5af5e8d341fc8269c0a60bf0`; package manifest, lockfile, runtime source and EnginEx gitlink are unchanged from the reviewed dependency baseline.<br>
**Review evidence run:** [Workflow #46823552995](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46823552995) — 7/7 jobs passed.<br>
**Latest exact-main revalidation:** [Workflow #46832602310](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46832602310) — 7/7 jobs passed on `ad09c21379943e5d5af5e8d341fc8269c0a60bf0`.<br>
**Canonical readiness:** [Review artifact #15576627008](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46823552995/artifacts/15576627008); [latest mainline artifact #15581295468](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46832602310/artifacts/15581295468).

## 1. Scope and limits

This review inspects the exact-main dependency graph, a clean local lockfile install, full and production npm audit results, exact-main CycloneDX SBOMs, signed supply-chain evidence, repository Dependabot/CodeQL alert inventories, package license metadata, and the November Aikido aggregate report available in the project Library. It is a maintainer-produced evidence reconciliation, **not** legal advice, a qualified legal opinion, an independent dependency/license assessment, or a distribution approval.

No source code, package manifest, package lock, dependency version, submodule gitlink, schema, migration, API contract or package SemVer was changed. No formal dependency-SBOM-CodeQL acceptance artifact was created. Issue #23 is deliberately not closed.

## 2. Exact-source CI and provenance identity

Main at this review is `84eea318a372356f38621c83c98cbcf1ffc9de37`. Exact-main workflow [#46823552995](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46823552995) completed all 7/7 jobs successfully.

| Evidence | Result |
|---|---|
| Node.js 22.23.4 Hub tests | 1,172/1,172 passed |
| Node.js 24.22.1 Hub tests | 1,172/1,172 passed |
| EnginEx tests | 94/94 passed per supported Node runtime |
| Full and production npm audits | 0 vulnerabilities on both supported runtimes |
| Hosted PostgreSQL/Memgraph integration | 236/236 passed; zero failures/skips |
| Fresh migrations / idempotent re-entry | 22/22 applied / 22/22 re-entry checks passed |
| Browser editor/accessibility | PASS |
| CodeQL | PASS; current open CodeQL alert inventory is 0 |
| Dependabot | Current open alert inventory is 0 |
| Signed lockfile/SBOM attestation and provenance | PASS on mainline |
| Candidate CI evidence consolidation | PASS; exact source, run, attempts and producer checksums verified |

### Lockfile identity

- `package-lock.json` normalized-LF SHA-256: `2080a3b11b5cfac93beb49ddabe76b62b9f644857a431544da671b20c87222b4`.
- The committed lockfile matches the CI-produced Node 22 lockfile byte-for-byte after CRLF normalization.
- The attestation verification summary names repository `GoldenObsidianLLC/VirgoScorpio-Hub`, workflow `.github/workflows/ci.yml`, source ref `refs/heads/main`, source revision `84eea318a372356f38621c83c98cbcf1ffc9de37`, and package `virgoscorpio-hub@0.6.2`.
- The attestation summary verifies `package-lock.json` and `virgoscorpio-hub.sbom.cdx.json` as provenance subjects; the CycloneDX predicate matches the generated SBOM.
- Mainline signed supply-chain evidence is retained in [artifact #15575794157](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46823552995/artifacts/15575794157); archive digest `sha256:9c0d1bcef3b1422609a37c06f04d03d33abc6ece1f12a771c70121ac4762b273`.

### Canonical readiness

- Readiness archive [#15576627008](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46823552995/artifacts/15576627008) digest: `sha256:0326faf25d0ae7dd0db65a628b73a470219279b4028cdd110948dbd00affaa05`.
- `release-readiness-ci.json` SHA-256: `aaadc973a1c3fe85b8c1e43402e68b65cf67ae32b5423e28c4bd5b43a983dd46`.
- `release-readiness-ci.md` SHA-256: `1a9de536582cf4d2f7656c784b7eef7b5323882b5f1370833646331bed86cc72`.
- Formal result remains **8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN**, `readyForProduction=false`, `NOT_PRODUCTION_CERTIFIED` / NO-GO.
- The two PARTIAL gates are qualified human dependency/license review and service-less integration diagnostics (1 pass / 58 conditional skips). The 236/236 hosted PostgreSQL/Memgraph producer result is separate and had zero skips.

## 3. Clean-install and dependency-graph inspection

A clean `npm ci --no-audit --no-fund` succeeded locally on Windows using Node.js `v26.12.1` and npm `11.20.0`. This local runtime is outside the repository-supported CI matrix and is recorded as an additional install check, not as a replacement for Node 22/24 CI. It installed 178 packages. The only lifecycle output was the repository-owned postinstall (`scripts/materialize-katex-assets.js`), which materializes KaTeX assets. Generated CSS and submodule line-ending changes were restored; the review branch is clean and the lockfile is unchanged.

- `npm ls --all --json`: exit 0; 424 dependency edges; 205 unique package-name/version pairs; no missing, invalid or extraneous nodes.
- Lockfile v3: 205 non-root package entries; 108 marked optional; 25 platform-constrained entries; zero `hasInstallScript` flags.
- Direct dependencies are exact-pinned. Optional direct dependencies are `@azure/storage-blob@12.34.0`, `@google-cloud/storage@8.4.0`, `katex@0.19.1` and `sharp@0.35.5`.
- Five package names occur at multiple locked versions: `@types/node` (26.6.5, 25.9.9), `undici-types` (7.24.6, 8.9.0), `gaxios` (7.3.1, 8.3.2), `xpath` (0.0.32, 0.0.33, 0.0.34) and `xmlbuilder` (11.0.1, 15.1.1). Different peer/dependency ranges may make parallel versions necessary; count alone is not a defect.
- The installed graph contains transitive `node-domexception@1.0.0`, reached through `@google-cloud/storage@8.4.0 -> gaxios@7.3.1 -> node-fetch@3.3.2 -> fetch-blob@3.2.0`. npm emits the deprecation notice “Use your platform’s native DOMException instead”. It is not an npm audit vulnerability.

### Dedupe and refresh opportunities — not applied

`npm dedupe --dry-run --json` exited 0 and proposed four location changes (zero additions, two removals): two `gaxios` copies from 8.3.2 to 8.3.3, one `undici-types` copy from 8.9.0 to 7.24.6, and one `@types/node` copy from 26.6.5 to 25.9.12. This is a candidate optimization only. It was a dry run; no `npm dedupe` mutation was applied. Any future dedupe requires type/peer compatibility and the full Node 22/24, EnginEx, browser and hosted integration matrix.

`npm outdated --json` also reports 15 exact-pinned direct packages with newer registry releases. Fourteen are within their current major line; `@google-cloud/storage` has a newer major (8.4.0 -> 9.0.0). Examples include OpenTelemetry 3.0.0 -> 3.1.1 / exporter 0.300.0 -> 0.301.2, `pg` 8.16.3 -> 8.23.1, `neo4j-driver` 6.0.1 -> 6.3.2, `redis` 6.3.1 -> 6.4.0, `sharp` 0.35.5 -> 0.35.6 and `zod` 4.6.6 -> 4.6.7. `wanted` equals `current` for these exact pins. These are maintenance candidates, not vulnerabilities or a reason to bulk-update production dependencies in this evidence-only change.

## 4. CycloneDX SBOM review

Both supported Node runtime producers generated CycloneDX 1.5 SBOMs with 200 components and 201 dependency records. Their sorted `components` and `dependencies` arrays are equal; their bytes differ because each generated SBOM has its own `serialNumber` UUID.

| Producer | SBOM SHA-256 | Attestation status |
|---|---|---|
| Node 22.23.4 | `2ff127948a0c56ea1a790a0deb73b57ea41ee3507cc8e17f74e4818985e59be7` | This exact SBOM is the mainline-attested subject |
| Node 24.22.1 | `7e25dd0920c6a037ac192189d602e87ee11e0ba0402110327c40a29033e512b5` | Component/dependency graph parity confirmed; distinct UUID/hash |

The generation command is `npm sbom --sbom-format=cyclonedx --package-lock-only --omit=dev`. It represents the lockfile production dependency graph, including optional platform variants, rather than claiming every OS/CPU-specific binary is installed in a given deployment. The 200-component SBOM count is therefore not expected to equal `npm ls`’s 205 unique installed/locked name-version pairs across dev/test and production scope.

**Completeness question for the qualified reviewer:** the packaged `@img/sharp-libvips-linux-x64@1.3.4` README enumerates 26 bundled third-party libraries and their license families (including LGPLv3, MPL 1.1, BSD, MIT and other terms). The package-level CycloneDX component carries `LGPL-3.0-or-later`, but the individual embedded libraries are not separate components in this generated SBOM. Review whether the release/distribution BOM needs nested components and whether all corresponding license/notice/source materials are retained in every applicable distribution format. This report does not conclude that the current SBOM is invalid; it records a required human completeness decision.

## 5. License and distribution review items

The CycloneDX metadata identifies a license expression for every component (zero components without an identified license). The 200-component inventory contains:

| SPDX expression | Component count |
|---|---:|
| MIT | 106 |
| Apache-2.0 | 69 |
| LGPL-3.0-or-later | 10 |
| Apache-2.0 AND LGPL-3.0-or-later | 3 |
| Apache-2.0 AND LGPL-3.0-or-later AND MIT | 1 |
| BSD-3-Clause | 2 |
| ISC | 6 |
| BlueOak-1.0.0 | 1 |
| 0BSD | 1 |
| GPL-2.0-or-later | 1 |

The 15 GPL/LGPL-bearing package components break down as follows:

- Ten optional `@img/sharp-libvips-*` platform packages at 1.3.4, marked `LGPL-3.0-or-later`.
- Four optional Sharp platform packages at 0.35.5: `@img/sharp-wasm32` (Apache-2.0 AND LGPL-3.0-or-later AND MIT) and `@img/sharp-win32-arm64`, `@img/sharp-win32-ia32`, `@img/sharp-win32-x64` (Apache-2.0 AND LGPL-3.0-or-later).
- One required vendored dependency, `enginex-ai-native@7.0.0`, marked `GPL-2.0-or-later`.

EnginEx is not an unused or development-only package: `packages/render/src/index.js` imports `vendor/enginex` and uses `compileSource` in the renderer path. The root project and vendored EnginEx are both marked GPL-2.0-or-later. A qualified reviewer must assess the actual distribution model, combined-work/linking architecture, source/notice delivery and all applicable obligations; this report makes no legal determination.

Sharp remains an optional direct dependency. `packages/media/src/optimizer.js` lazy-loads `sharp` and returns the original buffer with `optimized:false` and reason `optimizer-unavailable` when it is absent. This fallback preserves media handling when the optional optimizer is unavailable. The presence of optional platform packages in a lockfile SBOM does not mean all of them are installed or shipped in every target environment; distribution-specific packaging must still be checked.

The npm tarballs inspected included Apache-2.0 LICENSE text and README license tables for the Sharp Windows x64 and WASM packages. The libvips Linux x64 package README itself lists bundled third-party libraries and their terms; it did not include a separate top-level LICENSE file in the inspected tarball. Confirm that the project’s distribution process preserves the relevant notices and, where required, corresponding source/access materials.

## 6. External scanner reconciliation

The project Library contains `Security Audit Report GoldenObsidianLLC - November 2026.pdf`, generated 20 November 2026. Its pages 35–37 show the scan inventory and aggregate status at that date:

- Seven GitHub Action packages and 205 JavaScript packages monitored; 212 OSS licenses monitored weekly; the last dependency/license scan shown was 20 November 2026.
- Three-month insights: four new open-source dependency findings, zero false positives and zero handled. The open snapshot lists 0 Critical / 0 High / 3 Medium / 1 Low open-source dependency findings.
- The same snapshot lists 0 Critical / 3 High / 5 Medium / 4 Low SAST findings and one Low secret-history finding. The three-month SAST insight lists 40 new, 28 false positives and zero handled.
- The license issue row shows zero Aikido license findings. That is a scanner-policy finding count, not a legal approval or proof that GPL/LGPL notices have been assessed against the project’s distribution model.
- The PDF contains aggregate counts only for the four dependency findings; it does not expose the affected package names, installed versions, manifest paths, advisory/CVE identifiers, affected ranges, fixed versions, or per-finding dispositions. A search of the report found no `CVE-` identifiers.

The 20 November Aikido report is a historical, separate scanner snapshot and is not current GitHub Dependabot or CodeQL state. At this review, current mainline GitHub inventories show zero open Dependabot alerts and zero open CodeQL alerts; exact-main CI/npm audit is clean. Those facts do not reconcile or close the four individual historical Aikido dependency findings or the separate Aikido SAST/secret findings. Obtain the Aikido export/API records for each finding and tie them to the exact `84eea318a372356f38621c83c98cbcf1ffc9de37` lockfile/source revision before disposition.

## 7. Required qualified reviewer decisions and acceptance evidence

Issue #23 should remain OPEN / PARTIAL until a named, qualified reviewer records at least:

1. **Four Aikido dependency records:** finding ID, package/PURL, direct/transitive path, manifest, detected version/range, advisory/CVE, severity, exploitability/EPSS/KEV context if applicable, fixed version, disposition and evidence that the disposition applies to `84eea318a372356f38621c83c98cbcf1ffc9de37`.
2. **License and notices review:** explicit decision for required GPL-2.0-or-later EnginEx and the optional LGPL/combined Sharp/libvips platform binaries, including bundled transitive license notices, project license compatibility, architecture/deployment scope, source/notice delivery and release packaging.
3. **SBOM completeness decision:** whether the bundled libraries listed in Sharp/libvips package READMEs must be represented as nested CycloneDX components; document the rationale and any required generator change.
4. **Supply-chain verification record:** retain exact-main workflow #46823552995, artifact #15575794157, source revision, lockfile/SBOM hashes, signature/provenance verifier outputs and the mainline readiness artifact identity.
5. **Scanner reconciliation:** distinguish GitHub Dependabot, CodeQL and Aikido records; obtain current Aikido export, classify stale findings individually, and link each finding to a current disposition. Do not bulk-dismiss on the basis of zero GitHub alerts.
6. **Human sign-off:** reviewer name, role/qualification, date, scope, methods, exclusions, reviewed SHA, report references and any risk acceptance/approval owner. Maintainer-generated evidence alone must not satisfy this criterion.

## 8. Disposition

**Maintainer pre-review: completed for source and evidence reconciliation. Formal dependency/license gate #23: OPEN / PARTIAL.** The reproducible install, clean npm audit, exact-source CI, source-bound SBOM/provenance and zero current GitHub Dependabot/CodeQL alerts are positive evidence. They do not substitute for the missing Aikido finding-level export, qualified license/distribution determination, SBOM nested-component decision or named reviewer sign-off.

No dependency/lockfile changes were applied. No SemVer increment, release tag, publication, deployment or production promotion is authorized. `virgoscorpio-hub@0.6.2` remains private/unreleased and the overall project remains `NOT_PRODUCTION_CERTIFIED` / NO-GO.

## 9. Latest mainline revalidation after documentation-only PR #381

PR #381 was documentation-only. The merge to current main `ad09c21379943e5d5af5e8d341fc8269c0a60bf0` did not change package.json, package-lock.json, source code, migrations, schemas, API contracts or the EnginEx submodule gitlink. The same locked dependency graph is revalidated against current main by exact-main workflow [#46832602310](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46832602310), which completed all 7/7 jobs successfully:

- Node 22.23.4 and Node 24.22.1 each passed 1,172/1,172 Hub tests and 94/94 EnginEx tests.
- Full and production npm audit jobs reported zero vulnerabilities on both supported Node runtimes.
- Hosted PostgreSQL/Memgraph integration passed 236/236 tests with zero failures/skips; 22/22 fresh migration applications and 22/22 idempotent re-entry checks passed.
- Browser/accessibility, CodeQL, mainline lockfile/SBOM attestation, provenance verification and candidate CI evidence consolidation passed.

Current mainline supply-chain [artifact #15581240658](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46832602310/artifacts/15581240658) confirms:
- source revision `ad09c21379943e5d5af5e8d341fc8269c0a60bf0` and package `virgoscorpio-hub@0.6.2`;
- unchanged lockfile SHA-256 `2080a3b11b5cfac93beb49ddabe76b62b9f644857a431544da671b20c87222b4`;
- generated and attested Node 22 CycloneDX SBOM SHA-256 `d095a18e0b72b1a7135a706fb36f876ceb6bec8ac123950dee4d79f3b5cabd3d`;
- Node 24 SBOM has an identical sorted component/dependency graph (200 components / 201 dependency records), with a different UUID serial and file hash `f0164678e278aefc6fe76160c4ba9d74b8c939d294f8ee2b780fc37ff110f315`.

Current canonical readiness [artifact #15581295468](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46832602310/artifacts/15581295468) remains 8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN, `readyForProduction=false`, `NOT_PRODUCTION_CERTIFIED` / NO-GO. This revalidation strengthens exact-main provenance for the maintainer pre-review; it does not replace the four missing Aikido finding-level records, qualified license/distribution assessment, nested-SBOM completeness decision, or named human sign-off. Issue #23 therefore remains OPEN / PARTIAL.


## 10. Latest exact-main revalidation after documentation-only PR #424

The dependency-bearing source and dependency graph remain those reviewed above. Documentation-only PR #424 merged as current main `62af7bef0036368c9808bbe9b6842c7943a5db9c`; it did not change package.json, package-lock.json, runtime source, migrations, schema, public API or the EnginEx submodule gitlink. The exact-main [workflow #47456603181](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47456603181) completed **7/7 jobs successfully** on that exact SHA.

- Node 22.23.4 and Node 24.22.1 each passed 1,189/1,189 Hub unit/security tests and 94/94 EnginEx tests, with zero failures or skips.
- Full and production `npm audit` scopes each reported zero vulnerabilities on both Node runtimes.
- Hosted PostgreSQL/Memgraph integration passed 273/273 tests with zero skips; 22/22 migrations applied to a fresh disposable database and 22/22 idempotently skipped on re-entry. The run also exercised Redis outage/recovery, Memgraph outage/outbox recovery, canonical graph rebuild and PostgreSQL-backed multi-node collaboration.
- Browser/accessibility and CodeQL jobs passed.
- Exact-main signed lockfile/SLSA provenance and CycloneDX SBOM attestations passed; candidate evidence consolidation passed.

### Exact-main supply-chain identity

Supply-chain attestation artifact [#15903544577](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47456603181/artifacts/15903544577) contains `verification-summary.json` binding both `package-lock.json` and `virgoscorpio-hub.sbom.cdx.json` to source revision `62af7bef0036368c9808bbe9b6842c7943a5db9c`, repository `GoldenObsidianLLC/VirgoScorpio-Hub`, workflow `.github/workflows/ci.yml`, and package `virgoscorpio-hub@0.6.2`. It records `sbomPredicateMatchesGeneratedFile=true`.

- `package-lock.json` SHA-256: `2161e973aa69dd39bff238fbc6815b29511fbf636ca5ada5242b5860229adc72`.
- Node 22.23.4 CycloneDX 1.5 SBOM SHA-256: `9b9bcdf9da31955d6e23250f56dca412dd2de3ab71b14306c0628165de9c3b85`.
- Node 24.22.1 CycloneDX 1.5 SBOM SHA-256: `2e47e55f97dd42d0294e36996c3157168fbe569f6048272313c215402413a81f`.
- Both SBOMs contain 200 components and 201 dependency records; their sorted component and dependency arrays are identical. Every component has identified license metadata.
- The root component remains `virgoscorpio-hub@0.6.2` / `GPL-2.0-or-later`; required `enginex@7.0.0` remains `GPL-2.0-or-later`; the same 14 optional LGPL-bearing Sharp/libvips platform packages remain in the inventory.

### Readiness boundary and disposition

The exact-source release-readiness report [artifact #15904594412](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47456603181/artifacts/15904594412) records **8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN**, `readyForProduction=false`, and `NOT_PRODUCTION_CERTIFIED` / NO-GO. The two PARTIAL areas include the service-less integration diagnostic (66 conditional skips) and human review of the committed lockfile; live hosted integration is a separate passing result.

This revalidation confirms the exact-main dependency graph and source-bound attestations after PR #424. It does not provide the four missing Aikido finding-level records, a qualified GPL/LGPL distribution and compatibility determination, a decision on nested libvips component/notice completeness, or a named human reviewer/date/sign-off. **Issue #23 remains OPEN / PARTIAL.** Tenant/site review #14 and platform assessment #25 remain separate NOT PERFORMED gates. The source pointer here is a maintainer hand-off; an independent reviewer must fetch and record their own exact revision and conclusions.

Package 0.6.2 remains private/unreleased. No dependency changes, SemVer increment, tag, publication, deployment or production promotion were made or authorized.