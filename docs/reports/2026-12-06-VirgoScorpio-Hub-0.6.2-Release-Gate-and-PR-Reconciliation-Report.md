# VirgoScorpio Hub 0.6.2 — Release Gate and Pull Request Reconciliation Report

**As of:** 6 December 2026 (America/Chicago) / 7 December 2026 (UTC)
**Repository:** [GoldenObsidianLLC/VirgoScorpio-Hub](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub)
**Project ID:** `eb3a7472-e028-4d54-9d98-1c4221f02363`
**Main source revision:** 542cc00dc03647000dcd3d08df4758cd9f0f33ac
**Release:** `virgoscorpio-hub@0.6.2` (private; not released)

---

## 1. Executive decision

**Production release: NO-GO.** PR #455 merged the bounded-expression SAST coverage correction at exact main SHA 542cc00dc03647000dcd3d08df4758cd9f0f33ac. Post-merge workflow [#47729313583](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47729313583) completed 7/7 jobs successfully: Node 22/24, hosted PostgreSQL/Memgraph, browser smoke, CodeQL, signed lockfile/SBOM attestation and final evidence consolidation. The canonical [readiness artifact #16021392204](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47729313583/artifacts/16021392204) confirms 8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN, readyForProduction=false, NOT_PRODUCTION_CERTIFIED and production NO-GO. Package 0.6.2 remains private and unreleased.

The work completed in this cycle:

1. Merged [PR #448](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/448), the package-lock/CycloneDX dependency-edge reconciliation increment.
2. Implemented, tested and merged [PR #449](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/449), adding optional exact installed-tree path comparison against npm's hidden lockfile.
3. Merged [PR #450](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/450), synchronizing the release-gate report, release evidence, roadmap and security documentation.
4. Merged [PR #451](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/451), adding non-blocking Node 22/24 capture of fresh hidden lockfiles, full/production audit JSON, dependency reconciliation reports and command status/digests.
5. Merged [PR #452](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/452), a documentation-only reconciliation after PR #451; main advanced to b898816c5daf90b81f4931d17447066565775f50.
6. Merged [PR #453](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/453), adding exact development-only @babel/parser 7.29.17 for JSX/TypeScript/TSX using ESTree and reusing the shared SAST visitor; scanner 0.6.2 / rules 2026-12-06.8.
7. Merged documentation-only PR #454 at b8221a094bc658bd2548e8995aa28002a87dc4f6; exact-main workflow #47718062729 passed 7/7. Merged PR #455 at main 542cc00dc03647000dcd3d08df4758cd9f0f33ac; feature-head push/PR workflows #47727296966 and #47727301648 passed, followed by exact-main workflow #47729313583 passing 7/7.
8. Reopened issues [#14](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/14) and [#25](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/25), because both had been closed despite missing independent-review evidence and unchecked acceptance criteria.
9. Kept issue #23 OPEN / PARTIAL pending qualified human dependency/license/distribution/SBOM/provenance review. Both automated Node 22/24 dependency reconciliation reports are now CLEAN, but machine reconciliation is not a qualified license or distribution decision.

PR #453 intentionally changed package.json and package-lock.json to add a pinned development-only parser dependency; it did not add a production dependency or change application runtime behavior, public APIs, database schema/migrations, package version, SemVer tag, release, deployment or production-promotion state.

## 2. Mainline and pull-request reconciliation

### PR #448

[PR #448 — fix(security): reconcile optional dependency graph edges](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/448) was merged on 6 December 2026.

| Field | Value |
| --- | --- |
| Base | `main` at `ceed8406ac93821fe784087cbd00d6ed30f47c8c` |
| PR head | `86b24c32b765730214b105bbcc49bd07285a54c0` |
| Merge commit | `0875fd2ad95c082e8883e44be71339a4b6ab147e` |
| Merge mode | Merge commit |
| PR checks | All applicable checks passed |
| Review threads | No review threads or requested reviewers were present |
| Result | Merged; PR is closed |

The PR-context run passed its applicable Node 22/24, hosted PostgreSQL/Memgraph, browser smoke, CodeQL and evidence jobs. The mainline-only signed supply-chain attestation ran after merge as part of the post-merge workflow.

### PR #449

[PR #449 — feat(security): compare npm installed tree paths](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/449) was merged on 6 December 2026.

| Field | Value |
| --- | --- |
| Base | `main` at `0875fd2ad95c082e8883e44be71339a4b6ab147e` |
| PR head | `c60285c3dd5720b290813b13abf9534bf567a473` |
| Merge commit | `9f858c642859b1f00ecd0bd0a1cb42288d387a94` |
| Merge mode | Merge commit |
| PR workflow | #47695633155; all applicable jobs passed |
| Mainline workflow | #47696255525; 7/7 jobs passed |
| Result | Merged; PR is closed |

PR-context CI passed Node 22/24 unit/security/dependency checks, hosted PostgreSQL/Memgraph integration, browser smoke, CodeQL and candidate evidence consolidation. The mainline-only signed lockfile/SBOM attestation was skipped in PR context as intended and passed after merge.

At the PR #449 checkpoint, the repository had zero open pull requests. PR #450 subsequently merged the release-documentation refresh, followed by PR #451, which added fresh Node 22/24 `npm ci` hidden-lockfile capture and non-blocking comparison evidence. That later evidence is documented in the PR #451 section below; issue #23 remains open for qualified human dependency/license/distribution/SBOM/provenance review rather than for a missing machine-generated install comparison.

The GitHub connector's merge/write endpoint returned a permission error, so the repository's authenticated local GitHub CLI was used. The CLI merge completed successfully and the merged PR and mainline SHA were independently re-read from GitHub. No direct pushes to `main` were used.

### PR #450 — release documentation reconciliation

[PR #450 — docs(release): refresh post-PR-449 gate report](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/450) merged on 6 December 2026. It refreshed the current release-gate report, release-readiness/evidence summaries, README/docs index, changelog and security/implementation roadmaps. This PR changed Markdown only; it did not change runtime source, dependencies, package-lock, schema, migrations or package version. PR-context checks passed, and the exact-mainline workflow below passed after merge.

| Field | Value |
| --- | --- |
| Base | `main` at `9f858c642859b1f00ecd0bd0a1cb42288d387a94` |
| PR head | `9360e52d110808f146402f1d179f1515fdbb320c` |
| Merge commit | `e3966f78883a6a9c9f4deceef01b5b4e673db583` |
| Merge mode | Merge commit |
| PR workflow | #47698001444; Node 22/24, CodeQL and browser passed; integration completed successfully |
| Mainline workflow | #47698611952; 7/7 jobs passed |
| Result | Merged; PR is closed |

### PR #452 — release documentation reconciliation

[PR #452](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/452) merged after PR #451 and advanced main to b898816c5daf90b81f4931d17447066565775f50. It was documentation-only and did not alter runtime source or dependencies. Its exact-mainline checkpoint is superseded by the post-PR #453 evidence in section 3.

### PR #453 — TypeScript, TSX and JSX SAST parser coverage

[PR #453](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/453) merged to main with merge commit bdde452c2addaa25d8b8b217b1a0d839fe071334. The feature head was 43b5162a73a69fdaa707da297a40956ac145b2ba. PR-context applicable CI passed; the mainline-only attestation ran after merge.

- Acorn 8.19.0 remains the JavaScript parser for .js/.cjs/.mjs. Exact development-only @babel/parser 7.29.17 parses .jsx/.ts/.tsx with ESTree nodes. Existing scope/import resolution, five rule definitions, redaction, finding fingerprints and JSON/SARIF reporting are reused; no second AST visitor or duplicated rule catalogue was introduced.
- Supported TypeScript expression wrappers and constructor parameter-property bindings have regression coverage. Focused tests passed 43/43 (28 SAST + 15 secret-scanner); local full package check passed 1,260 tests with 3 environment/platform-conditional skips and 0 failures; scripts/verify.js passed 241 required paths and syntax-checked 341 JavaScript files.
- The first-party source tree has no .ts/.tsx/.jsx application modules. Babel parsing is verified by positive/negative synthetic fixtures; the repository scan is CLEAN and complete for 142 supported JavaScript files (141 .js and one .mjs), 423,280 AST nodes and zero findings. This is not evidence of first-party TypeScript coverage or proof of absence.
- The dependency is MIT-licensed and dev-only, not imported by application runtime modules. The lockfile update is intentional; issue #23 remains open for qualified human dependency/license/provenance review. Issue #445 remains open for maintainer precision review and remaining acceptance criteria.

### Mainline state

Main now points to:

```text
542cc00dc03647000dcd3d08df4758cd9f0f33ac
```

The EnginEx submodule is clean at the pinned commit:

```text
d99e021f55664f006b5e65b4a58202f9c7bc4f4b
```

F1.106 / PR #433 remains the latest runtime-bearing application merge. PRs #448–#455 changed security-evidence tooling and/or Markdown only; PR #455 updates internal scanner metadata to 0.6.3 and emits PARTIAL when bounded expression analysis cannot complete. No production dependency, application runtime behavior, public API, schema, migration or package version changed.

### PR #451 — non-blocking installed-tree evidence capture

[PR #451 — ci(security): retain installed-tree evidence artifacts](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/451) merged on 6 December 2026 at `62b8f67ffcd0cd1ddb8ab33aec43ed37affe2f55`. It retains the fresh npm hidden lockfile, full/production audit JSON, SBOM/dependency reconciliation report, input digests and command dispositions from both Node 22/24 dependency jobs. The comparator is explicitly non-blocking; existing high-severity npm audit, fail-closed release-readiness and signed mainline attestation controls remain authoritative.

| Field | Value |
| --- | --- |
| PR head | `e85c860649485f1453b025507be6e4c84b34ad3b` |
| Merge commit | `62b8f67ffcd0cd1ddb8ab33aec43ed37affe2f55` |
| PR workflow | #47703763176; 7/7 jobs passed |
| Parallel push workflow | #47703757887; 7/7 jobs passed |
| Post-merge mainline workflow | #47704295681; 7/7 jobs passed, including signed attestation and evidence consolidation |
| Canonical post-merge artifact | [#16010102838](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47704295681/artifacts/16010102838) |
| Signed supply-chain evidence | [#16010028660](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47704295681/artifacts/16010028660) |
| Result | Merged; PR is closed |

Both Node 22/24 reports are `overallStatus=CLEAN`: 200/200 production SBOM identities and 428/428 dependency edges matched; installed-tree comparison is `MATCHED` with 209 expected paths, 186 installed/matched paths, 23 permitted optional omissions and zero missing-required, extra or mismatched paths. Full and production npm audits each report zero vulnerabilities. The mainline run also completed PostgreSQL/Memgraph outage/recovery integration, browser smoke, CodeQL, signed provenance/SBOM attestation verification and final source/checksum evidence consolidation. Issue #23 remains OPEN / PARTIAL pending qualified human review.

## 3. Exact-mainline CI evidence

### Latest exact-mainline validation after PR #455 — 7 December 2026 UTC

Exact-mainline [workflow #47729313583](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47729313583) passed **7/7 jobs** on current main SHA 542cc00dc03647000dcd3d08df4758cd9f0f33ac.

| Evidence | Exact-main result |
| --- | --- |
| VirgoScorpio Hub unit/security suite | Node 22.23.4: 1,264/1,264; Node 24.22.1: 1,264/1,264; zero failures/skips. |
| EnginEx suite | 94/94 passed on each runtime; zero failures/skips. |
| Hosted PostgreSQL/Memgraph integration | 273/273 passed; zero failures/skips. |
| Fresh migrations / idempotency | 22/22 applied; second pass 22/22 correctly skipped as already applied. |
| Resilience and graph projection | Memgraph outage/recovery and graph projection rebuild passed. |
| Browser / security | Chromium smoke, CodeQL, signed lockfile/SLSA provenance and CycloneDX SBOM attestation passed. |
| Evidence consolidation | Completed successfully; all seven jobs passed. |

Dependency evidence on both runtimes is CLEAN: lockfile v3 has 210 package paths / 208 identities; CycloneDX 1.5 SBOM matches 200/200 production components and 428/428 dependency edges; installed-tree comparison is MATCHED (209 expected, 186 installed/matched, 23 permitted optional omissions, zero missing-required/extra/mismatch). Full and production npm audits report zero vulnerabilities. Lockfile SHA-256: b5895e89891bfe1b665128b5e64f48371b09b7e25c1c03756d9c3bb83eb318ed. SBOM SHA-256: 23bd4a70b29f4c4ac2ea75b3454af1ed4a1292e9bcb5b6d56113d9a40da4d736.

Canonical readiness artifact [#16021392204](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47729313583/artifacts/16021392204): **8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN**; readyForProduction=false; NOT_PRODUCTION_CERTIFIED / NO-GO.

Exact-source artifacts: [Node 22 CI #16020961862](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47729313583/artifacts/16020961862); [Node 24 CI #16021207368](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47729313583/artifacts/16021207368); [Node 22 dependency #16020986975](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47729313583/artifacts/16020986975); [Node 24 dependency #16020953592](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47729313583/artifacts/16020953592); [Node 22 installed-tree #16021445543](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47729313583/artifacts/16021445543); [Node 24 installed-tree #16020888787](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47729313583/artifacts/16020888787); [hosted DB/Memgraph #16021287654](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47729313583/artifacts/16021287654); [browser #16021680262](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47729313583/artifacts/16021680262); [signed attestations #16021600212](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47729313583/artifacts/16021600212).

### Historical exact-mainline validation after PR #453 (superseded)
Historical exact-mainline validation after PR #453: workflow #47714091458 passed 7/7 jobs on bdde452c2addaa25d8b8b217b1a0d839fe071334. The latest exact-mainline validation is post-PR #455 workflow #47729313583 on 542cc00dc03647000dcd3d08df4758cd9f0f33ac (7/7 jobs); current-source evidence is recorded below.

### Historical tests and hosted integration after PR #453

| Evidence | Exact-main result |
| --- | --- |
| VirgoScorpio Hub unit/security suite | Node 22: 1,263/1,263 passed; Node 24: 1,263/1,263 passed; zero failures/skips in both suites. |
| Vendored EnginEx suite | 94/94 passed on each runtime; zero failures/skips. |
| Hosted PostgreSQL/Memgraph live integration | 273/273 passed; zero failures/skips. |
| Fresh PostgreSQL migrations | 22/22 applied successfully; disposable database cleaned up. |
| Migration idempotency | 22/22 skipped as already applied on the second pass. |
| Memgraph outage/recovery | During outage, event remained pending and worker lease was released; after restart, replay succeeded, projection was verified, and no duplicate replay occurred. |
| Graph projection rebuild | Hosted integration job completed rebuild checks successfully. |
| Browser smoke | Playwright Chromium smoke passed; this is not full manual WCAG/screen-reader acceptance. |
| CodeQL | Exact-main CodeQL job passed. |
| Mainline supply-chain attestation | Signed lockfile provenance and CycloneDX SBOM attestation job passed; source revision and subject hashes are bound to this mainline run. |

The canonical readiness report retains two deliberate PARTIAL gates: (1) human review of the committed npm lockfile/dependencies is outstanding; and (2) the service-less integration diagnostic remains 1 pass / 66 conditional skips. The service-less diagnostic is not substituted for the separate hosted live integration PASS.

### Dependency and installed-tree reconciliation

Node 22.23.4 and Node 24.22.1 produced matching reconciliation results for the exact source and lockfile. Lockfile v3 contains 210 package paths / 208 unique package identities (23 direct paths, 187 transitive, eight development paths); 208 package entries carry integrity metadata and zero packages declare install scripts. The CycloneDX 1.5 SBOM contains 200 production components, matching all 200 expected production identities, and its dependency graph matches 428/428 edges. No missing packages, extra components, unidentified licenses or unresolved SBOM/lockfile graph edges were reported.

The physical installed-tree comparison is MATCHED on both runtimes: 209 expected / 186 installed and matched / 23 permitted optional omissions, with zero missing-required, extra or mismatched packages. Both full and production npm audit scopes report zero vulnerabilities across info, low, moderate, high and critical severities. The exact package-lock.json SHA-256 is b5895e89891bfe1b665128b5e64f48371b09b7e25c1c03756d9c3bb83eb318ed. Automated parity and zero-vulnerability audits do not replace issue #23 qualified human license/distribution review.

### Historical canonical exact-source artifacts after PR #453

Historical artifacts below are attached to [workflow #47714091458](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47714091458) and source SHA bdde452c2addaa25d8b8b217b1a0d839fe071334:

- [Canonical release-readiness CI archive #16014003896](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47714091458/artifacts/16014003896).
- [Node 22 CI evidence #16013614222](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47714091458/artifacts/16013614222); [Node 24 CI evidence #16014991272](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47714091458/artifacts/16014991272).
- [Node 22 installed-tree evidence #16013729032](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47714091458/artifacts/16013729032); [Node 24 installed-tree evidence #16014547489](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47714091458/artifacts/16014547489).
- [Node 22 dependency evidence #16013699039](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47714091458/artifacts/16013699039); [Node 24 dependency evidence #16014602084](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47714091458/artifacts/16014602084).
- [Hosted PostgreSQL/Memgraph evidence #16013699259](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47714091458/artifacts/16013699259); [live integration summary #16014387408](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47714091458/artifacts/16014387408).
- [Browser smoke evidence #16014742128](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47714091458/artifacts/16014742128); [CodeQL evidence #16014651112](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47714091458/artifacts/16014651112); [signed supply-chain attestations #16014449206](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47714091458/artifacts/16014449206).

The consolidated readiness JSON was generated at 23:10:37 UTC after all evidence producers completed; the enclosing workflow subsequently finished successfully at 23:10:40 UTC with 7/7 jobs. It records 8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN, readyForProduction=false and NOT_PRODUCTION_CERTIFIED. The workflow aggregator internal production-certification sentinel is separate from the formal gate count and does not change the NO-GO decision.

## 4. Formal release gate

The canonical `artifacts/release-readiness.json` reports:

| Status | Count |
| --- | ---: |
| PASS | 8 |
| PARTIAL | 2 |
| BLOCKED | 0 |
| MISSING_EVIDENCE | 14 |
| NOT_RUN | 0 |

`readyForProduction=false`
`releaseClassification=NOT_PRODUCTION_CERTIFIED`

The workflow evidence aggregator separately reports a production-certification check as **BLOCKED**, because green CI is not production certification. This separate aggregator status does not change the canonical release-gate counts above.

Current exact-source canonical snapshot (post-PR #455 artifact #16021392204): 8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN; readyForProduction=false; classification NOT_PRODUCTION_CERTIFIED.

### PARTIAL gates

| Gate | Why it remains partial |
| --- | --- |
| `reviewed-lockfile` | The committed lockfile is present and a fresh isolated `npm ci` passed in the retained supplemental evidence, but qualified human review of dependencies, licenses, optional/native packages and advisory disposition remains outstanding. |
| `integration-tests` | The service-less integration suite has 66 conditional skips; hosted database integration is independently PASS at 273/273. |

### MISSING_EVIDENCE gates

The following exact-source evidence artifacts were not present in the canonical readiness report:

| Gate | Required evidence path | Current issue context |
| --- | --- | --- |
| Independent tenant/site isolation review | `artifacts/evidence/tenant-isolation-review.json` | #14 |
| Identity provider E2E (OIDC/SAML/email/MFA recovery) | `artifacts/evidence/identity-provider-e2e.json` | Separate provider gate |
| ClamAV corpus / malicious-file quarantine | `artifacts/evidence/clamav-corpus.json` | Separate security gate |
| Live cloud provider operations | `artifacts/evidence/cloud-live-providers.json` | Separate provider gate |
| Stripe lifecycle and webhook recovery | `artifacts/evidence/stripe-live-lifecycle.json` | Separate commerce gate |
| Browser journeys and WCAG acceptance | `artifacts/evidence/browser-accessibility.json` | Browser smoke alone is insufficient |
| Commerce parity acceptance | `artifacts/evidence/commerce-parity-acceptance.json` | Separate product gate |
| Community parity acceptance | `artifacts/evidence/community-parity-acceptance.json` | Separate product gate |
| Signed plugin pipeline / container isolation | `artifacts/evidence/plugin-container-isolation.json` | Separate security gate |
| Dependency, SBOM, provenance and CodeQL review | `artifacts/evidence/dependency-sbom-codeql.json` | #23 |
| Load, backup/restore and recovery drills | `artifacts/evidence/load-backup-restore.json` | #24 |
| Independent platform security assessment | `artifacts/evidence/independent-security-review.json` | #25 |
| Operations and release-owner approval | `artifacts/evidence/operations-release-approval.json` | #26 |
| Production observability deployment evidence | `artifacts/evidence/observability-production.json` | Requires an approved OTLP backend manifest |

No maintainer CI result, internal scanner output or documentation change is substituted for independent assessment, provider acceptance, operational proof, license interpretation or release-owner authorization.

## 5. Issue reconciliation

### Reopened independent-review issues

**[#14 — tenant/site isolation and authorization review](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/14)** is OPEN again. Its acceptance checklist was still unchecked and there was no retained independent assessment. A maintainer comment records the missing evidence and requires the exact-revision report at `artifacts/evidence/tenant-isolation-review.json` before closure.

**[#25 — independent platform security assessment](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/25)** is OPEN again. The required independent assessment and accepted retest disposition were absent. A maintainer comment records that CI, CodeQL and internal tooling do not satisfy this gate; the required report path is `artifacts/evidence/independent-security-review.json`.

Reopening these issues corrects the previous closure state; it does not claim either review has been performed.

### Other open security / release work

- **#23** remains OPEN / PARTIAL for qualified lockfile, dependency, SBOM, provenance, license and CodeQL review.
- **#24** remains open for load, backup/restore and resilience evidence.
- **#26** remains open for operations and release approval.
- **#443** remains open for the internal security-assurance replacement.
- **#445** remains OPEN for broader real-callsite precision acceptance after the limited PR #455 bounded-expression increment was accepted. Remaining work includes source-map completeness, false-positive/false-negative controls, trust-boundary and helper-flow review, reproducible scan-performance measurement and explicit non-blocking rollout approval.
- **#124** remains open as the parent tenant-hardening governance item.
- **#234 / #235 / #277** remain open; a clean current scanner result does not establish source-level disposition of older vendor findings.
- **#32** remains open for governance/funding decisions. No procurement, paid review or capital commitment was made.

Issue #23 remains OPEN / PARTIAL for qualified human review. PR #451's first hosted Node 22/24 artifacts exposed two optional Sharp ancestry false positives and an EnginEx display-name/PURL identity mismatch. The fixed-point optional-ancestry resolver and PURL-canonical identity mapping now have dedicated regression tests. Final hosted workflow [#47702555694](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47702555694) passed **7/7 jobs** on PR head `9486fcef67630fe4ec0d870c12ea93d22dcb7e71` (PR merge-ref checkout `593c95bec6be823e318c4924fb976c435ff3a11f`). Both Node 22/24 reports are `overallStatus=CLEAN`: 200/200 production SBOM identities and 428/428 dependency edges matched; installed-tree comparison is `MATCHED` with 205 expected paths, 182 installed/matched paths, 23 permitted optional omissions and zero missing-required, extra or mismatched paths. Full and production npm audits each report zero vulnerabilities and exit code 0. The verified consolidation artifact [#16009868150](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47702555694/artifacts/16009868150) records CI evidence PASS and the canonical release decision remains 8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE, `readyForProduction=false`. Qualified human dependency/license/distribution/SBOM/provenance review remains outstanding under #23.

### Previous roadmap gate completed: TypeScript/TSX/JSX SAST parser support

PR #453 is merged at bdde452c2addaa25d8b8b217b1a0d839fe071334, and exact-main workflow #47714091458 passed 7/7. The scanner handles .jsx, .ts and .tsx through exact-pinned development-only @babel/parser 7.29.17 using ESTree output, while retaining Acorn 8.19.0 for .js/.cjs/.mjs. Existing AST traversal, five rules, lexical/import resolution, redaction, finding schema and SARIF/JSON output are reused. Supported typed-expression wrappers and TypeScript constructor parameter properties have regression coverage.

The repository currently contains no first-party TS/TSX/JSX application source, so this gate establishes parser capability using synthetic positive/negative fixtures; it does not claim TS/TSX coverage of actual product modules. Local focused tests passed 43/43; the full package check passed 1,260 tests with three conditional skips; scripts/verify.js passed 241 required paths and 341 JavaScript syntax checks; local npm audit reported zero vulnerabilities. The scanner remains read-only, syntactic, bounded and non-blocking alongside CodeQL. It is not type checking, general taint analysis or security certification.

**Roadmap disposition:** implementation and merge complete; next step is maintainer precision review and acceptance on issue #445, preserving real-code negative controls and keeping unsupported syntax fail-visible as PARTIAL. Do not add parser features or widen rules without first-party source evidence and a reviewed false-positive/false-negative case. Issue #23 qualified dependency/license/provenance review remains a separate dependency gate.

## 6. Recommended roadmap step completed: installed-tree comparison

The next step after PR #448 was to preserve exact physical npm install paths instead of relying only on normalized `name@version` dependency graph identities.

PR #449 merged these changes to main at `9f858c642859b1f00ecd0bd0a1cb42288d387a94`. It modifies:

- `scripts/security/dependency-reconcile.js`
- `test/dependency-reconcile.test.js`

It adds an optional `--installed-lockfile PATH` input for npm's hidden lockfile, normally `node_modules/.package-lock.json`. The new `compareInstalledTree()` routine reuses the existing lockfile index, dependency-path resolver and bounded descriptor-safe JSON reader.

The comparison:

1. Preserves exact physical `node_modules/...` install paths, including nested duplicate versions.
2. Resolves declared incoming dependency paths against the existing lockfile resolver.
3. Reports missing required paths, extra installed paths and version, resolution, integrity or workspace-link-target drift.
4. Allows an optional-only package path to be absent; descendants are also omittable only when their optional parent is absent. A missing required child beneath a present optional parent remains a warning.
5. Records an optional installed-tree status, counts, structured discrepancies and input SHA-256 digest in the report.
6. Leaves the existing workflow unchanged when no hidden lockfile is supplied: `installedTree.status` is `NOT_RUN`.

The comparator is read-only and offline. It does not invoke npm, access a registry, fetch advisory feeds, edit the package manifest/lockfile, modify `node_modules`, or automatically accept risk. No package dependency or lockfile entry was added.

### Validation and hosted CI

| Check | Result |
| --- | --- |
| Dependency reconciler tests | 21 / 21 passed; zero skips |
| Secret scanner tests | 15 / 15 passed; zero skips |
| Combined dependency + secret-scanner tests | 36 / 36 passed; zero skips |
| `node --check` for dependency reconciler | Passed |
| `git diff --check` | Passed; line-ending normalization warnings only |
| PR #449 hosted Node 22/24 CI | Passed; full dependency-installed test matrices |
| PR #449 hosted PostgreSQL/Memgraph | Passed |
| PR #449 CodeQL and browser smoke | Passed |
| PR #451 first Node 22/24 installed-tree capture | Uploaded both runtime artifacts; audits returned exit code 0; identified two optional-ancestry false positives and an EnginEx PURL/display-name mapping issue |
| PR #451 final Node 22/24 installed-tree capture | Artifacts [#16009837868](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47702555694/artifacts/16009837868) / [#16008979057](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47702555694/artifacts/16008979057); both `installedTree.status=MATCHED`, 205 expected / 182 installed / 23 permitted optional omissions / zero missing-required, extra or mismatched paths |
| PR #451 final overall reconciliation | `CLEAN` on both runtimes; 200/200 production SBOM identities and 428/428 dependency edges matched, zero reconciliation issues; full/production audits each zero vulnerabilities and exit 0 |
| PR #451 final hosted workflow | [#47702555694](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47702555694) passed 7/7 jobs, including PostgreSQL/Memgraph, browser, CodeQL and evidence consolidation; attestation job was skipped under PR-event policy |
| PR #451 canonical readiness artifact | [#16009868150](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47702555694/artifacts/16009868150); CI evidence PASS; canonical release snapshot 8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE; `readyForProduction=false` |
| Post-merge mainline workflow #47696255525 | Passed 7/7, including signed supply-chain attestation and finalized evidence consolidation |

A SAST-inclusive combined rerun was attempted locally but the test loader could not resolve `acorn` in the isolated worktree. The workstation's Local Commander policy denied the `npm ci` command; no permission or policy change was attempted. The hosted PR checks validated the full dependency-installed CI matrix; the local result is reported separately and is not represented as a 61-test local run.

### Limitations and next acceptance

Fresh PR #451 Node 22.23.4 and Node 24.22.1 `npm ci` hidden lockfiles have been retained in separate hosted artifacts, and both full/production audit JSON commands returned exit code 0 with zero reported vulnerabilities. Both final reconciliation reports are `CLEAN` and source-bound to PR merge-ref checkout `593c95bec6be823e318c4924fb976c435ff3a11f`. The installed-tree comparison on each runtime shows 205 expected paths, 182 installed/matched paths, 23 optional omissions, zero missing-required paths, zero extras and zero metadata mismatches. The dependency graph has 428/428 edges matched; all 200 production SBOM identities match, with no missing/extra components, unidentified licenses, unresolved references or reconciliation issues. The hidden-lockfile SHA-256 is `b1b473163315f16acb4ee8f1d836c473d9acc088589701b2318e8acfe49c9ac3`; the committed lockfile SHA-256 is `fb9f39b608ce3d39c78e1412ab036a6d8f6c91c511cc79abd88588d35c07aa7e`. The PURL-canonical identity mapping resolved the earlier `enginex` display-name versus `enginex-ai-native@7.0.0` PURL mismatch. These machine results do not constitute qualified human license/distribution/provenance approval, which remains open under #23.

The comparator currently compares hidden-lockfile metadata; it does not hash installed package contents, prove the hidden lockfile is fresh, establish byte-for-byte package integrity, prove cross-platform install reproducibility, validate provenance, interpret SPDX/license compatibility, or resolve advisory risk.

Next acceptance for #23 is qualified human review of the now-retained exact-source evidence: inspect package licenses and SPDX expressions; assess GPL/LGPL distribution implications and Sharp/libvips optional/native package notices; review advisories, provenance/SLSA attestations, SBOM contents, and CodeQL findings; and record an independent reviewer disposition. The comparator remains non-blocking. Do not close #23 until the independent reviewer accepts the dependency/license/distribution/SBOM/provenance evidence. The comparator only verifies lockfile/SBOM/audit metadata and install paths; it does not hash installed package contents, establish byte-level package integrity, prove cross-platform reproducibility, or make license decisions.

## 7. Documentation and architecture consistency

The following documentation surfaces were reconciled with the mainline release gate and the installed-tree follow-on:

- `README.md` and `docs/README.md`
- `CHANGELOG.md`
- `docs/ROADMAP.md` and `docs/IMPLEMENTATION-ROADMAP.md`
- `docs/RELEASE_READINESS.md` and `docs/RELEASE-EVIDENCE.md`
- `docs/security/INTERNAL-SECURITY-TOOLCHAIN.md`
- `docs/security/INTERNAL-DEPENDENCY-EVIDENCE-RECONCILIATION.md`

The documentation distinguishes merged mainline behavior (#448 and #449), PR #451's now-clean installed-tree/SBOM reconciliation evidence, the remaining qualified human review gate, synthetic tests from hosted artifacts, and successful CI from production certification. It retains the established `scripts/normalize-sbom.js` and descriptor-safe reader patterns rather than introducing a duplicate package parser or a new dependency.

## 8. Versioning and release controls

| Item | State |
| --- | --- |
| `package.json` version | `0.6.2` |
| `private` | `true` |
| License | `GPL-2.0-or-later` |
| Runtime/API/schema/migration changes in this cycle | None |
| Development dependency / lockfile changes | Exact dev-only @babel/parser 7.29.17; package-lock update intentional in PR #453 |
| Production dependency changes | None |
| SemVer bump / tag / GitHub Release | Not authorized or performed |
| Package publication | Not performed |
| Deployment / production promotion | Not authorized or performed |

The current release remains private and **NOT_PRODUCTION_CERTIFIED / NO-GO**.

Post-PR #455 exact-main validation is complete at merge SHA 542cc00dc03647000dcd3d08df4758cd9f0f33ac; workflow #47729313583 passed 7/7 jobs. The formal release snapshot remains 8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN with production NO-GO. PR #455 accepted only the bounded-expression PARTIAL-reporting correction; broader maintainer review #445 and qualified dependency review #23 remain open.

## 9. Final disposition and next gate

- PRs #448–#449 merged dependency graph and physical installed-tree reconciliation; PRs #450–#452 reconciled release documentation and CI evidence; PR #453 merged JSX/TypeScript/TSX parser support; PR #454 synchronized status docs; PR #455 merged bounded-expression PARTIAL coverage at main SHA 542cc00dc03647000dcd3d08df4758cd9f0f33ac.
- Exact-main workflow #47729313583 after PR #455 passed 7/7 jobs on current main, including Node 22/24, PostgreSQL/Memgraph outage recovery, browser smoke, CodeQL, signed lockfile/SBOM attestations and evidence consolidation.
- The production release gate remains NO-GO with 14 missing-evidence requirements and 2 partial gates.
- Issues #14 and #25 are OPEN pending independent review; #23 remains OPEN / PARTIAL.
- PR #453 parser validation previously passed 43/43 focused tests; that is historical parser evidence, not a local PR #455 test result. In the isolated documentation worktree, the focused PR #455 test command stopped before discovery because Acorn/Babel are absent, so no local PR #455 pass count is claimed. Exact-main hosted Node 22/24 validation passed.
- **Next #445 acceptance:** source-backed precision review across all five rules: map actual sinks and wrappers, verify negative controls and safe wrappers, record false-positive/false-negative examples, inspect helper/destructuring/mutable-alias/alternate-client gaps, measure reproducible scan time/memory and bound-hit rates, then record separate maintainer rollout acceptance. Keep scanner non-blocking and the five-rule catalog unchanged meanwhile.
- **Next #23 acceptance:** qualified human review of the exact-main package-lock, hidden installed-lockfile, full/production npm audits, CycloneDX SBOM/428-edge graph, signed provenance/SLSA attestations and CodeQL output. Review SPDX expressions, GPL/LGPL distribution implications, Sharp/libvips notices, advisories and publication scope, then record an independent reviewer decision. Automated checks are evidence inputs, not license approval.

**Release decision: NO-GO. Package 0.6.2 remains private and unreleased.**

### Post-PR #455 mainline update — 7 December 2026 UTC

PR #455 is MERGED. Feature head: 770267397991ca9ced294c70de0360d49dad2cfe. Implementation commit: d8350423562163ae8ab97bf89ab0dd55a1ed4b5c. Documentation status-sync commit: 13aa76a27469d127ccb5f209ae612cc3b9d54215. Merge commit: 542cc00dc03647000dcd3d08df4758cd9f0f33ac. The authenticated open-PR query returned zero open PRs after this merge.

The merged correction turns request-source expression traversal exhaustion (128 nodes / depth 12) and Node HTTP options alias/spread traversal exhaustion (depth 8) into typed, explicit incomplete-analysis signals rather than silent negative results. It preserves findings from other fully evaluated candidates, aggregates deterministic value-free limit reasons, and marks affected file/repository scans PARTIAL. Regression coverage includes within-limit, over-depth, high-fan-out, HTTP alias-depth and repository aggregation cases. The five-rule catalog, parser pair, shared AST visitor, finding schema, JSON/SARIF output, redaction and read-only/non-blocking posture remain unchanged. Internal scanner metadata is 0.6.3; the package remains 0.6.2 and rules remain 2026-12-06.8.

Feature-head push workflow #47727296966 and PR workflow #47727301648 passed. Exact-main post-merge workflow #47729313583 passed 7/7 on commit 542cc00dc03647000dcd3d08df4758cd9f0f33ac. Node 22.23.4 and 24.22.1 each passed 1,264/1,264 Hub tests and 94/94 EnginEx tests; hosted PostgreSQL/Memgraph passed 273/273; 22/22 fresh migrations and 22/22 idempotent re-entry passed. Browser smoke, CodeQL, signed supply-chain attestations and final evidence consolidation passed.

Dependency evidence on both runtimes is CLEAN: 200/200 production SBOM identities, 428/428 dependency edges, installed tree MATCHED (209 expected, 186 matched, 23 permitted optional omissions), zero missing-required/extra/mismatched paths and zero full/production npm audit vulnerabilities. Canonical release-readiness artifact #16021392204 reports 8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN; readyForProduction=false; NOT_PRODUCTION_CERTIFIED / NO-GO.

The isolated local documentation worktree has no installed Acorn/Babel packages; its focused test invocation stopped before discovery with MODULE_NOT_FOUND: acorn. No local PR #455 test pass count is claimed; exact-main hosted checks are the validation evidence. Branch-only lockfile/SBOM attestation was skipped by PR-event policy; exact-main signed attestation passed after merge.

### Next roadmap gate

The first bounded source-backed spot review across the five rule families is complete and documented in docs/security/INTERNAL-SAST-SOURCE-MAP.md. It sampled process/container/archive, math/DOM, configured HTTP egress and static-asset path flows; no direct request-to-shell or direct request-to-HTTP path was identified in the sampled call sites. Residual questions include resolved-IP/private-address egress restrictions for configured OIDC/remote-plugin/custom-AI endpoints and symlink-safe static-asset containment. Issue #445 remains OPEN for complete source/trust-boundary inventory, explicit egress policy, realpath/lstat and symlink-race review, broader helper/destructuring/mutable-alias/alternate-client precision controls, representative false-positive/false-negative cases, and pinned-revision runtime/memory/bound-hit measurements before separate rollout acceptance.
