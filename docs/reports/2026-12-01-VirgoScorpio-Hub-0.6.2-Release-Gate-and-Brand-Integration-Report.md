# VirgoScorpio Hub 0.6.2 — Release-Gate and Brand-Integration Report

- **Report date:** 1 December 2026 (America/Chicago)
- **Repository:** `GoldenObsidianLLC/VirgoScorpio-Hub`
- **Current main:** `cde32e8bb68dd3d2fe5f6c13c2be79ecc0f0c725`
- **Latest merged security increments:** PR #373 (`fast-xml-parser@5.12.1`) and PR #371 (`ws@8.23.1`); PR #368 remains the previous bounded media-authorization increment.
- **Exact-main workflow:** [#46801506174](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46801506174) — all 7/7 jobs passed.
- **Canonical readiness artifact:** [#15565954498](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46801506174/artifacts/15565954498) — SHA-256 `9ee9b737b959cc6d7690ce83d947dd1677f17200b8a567a51fd10029583f1bd5`.
- **Signed supply-chain attestations:** [artifact #15567225593](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46801506174/artifacts/15567225593).
- **Live database evidence:** [artifact #15565859298](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46801506174/artifacts/15565859298).
- **Decision:** **NO-GO — `NOT_PRODUCTION_CERTIFIED`**

## 1. Current executive decision — 1 December 2026

Current main is `cde32e8bb68dd3d2fe5f6c13c2be79ecc0f0c725` after PR #373. Exact-main [workflow #46801506174](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46801506174) completed all 7/7 jobs successfully: Node.js 22.23.4 and 24.22.1 unit/security/dependency checks, hosted PostgreSQL/Memgraph integration, browser editor/accessibility smoke, CodeQL, signed lockfile/SBOM attestation, and final evidence consolidation.

PR #373 upgrades transitive runtime dependency `fast-xml-parser` from `5.12.0` to patched `5.12.1`, and its required `fast-xml-builder` child to `1.3.2`, addressing GHSA-7cfw-w2rf-f3jc / CVE-2026-141469. PR #371 separately upgrades exact-pinned `ws` from `8.22.0` to `8.23.1`. The merged source introduces no API, schema, migration, runtime-code or SemVer change. Both supported Node runtimes passed 1,171/1,171 Hub tests and 94/94 EnginEx tests; both dependency-audit jobs passed.

The hosted PostgreSQL/Memgraph producer passed 236/236 live integration tests with zero failures/skips; 22/22 migrations applied fresh and 22/22 idempotent re-entry checks passed. Browser/accessibility smoke and CodeQL passed. Mainline lockfile/SBOM identity, SLSA provenance, signed SBOM attestation, signature verification and revision-bound evidence consolidation passed. CycloneDX component inventories and dependency graphs matched on both runtimes.

The canonical [release-readiness artifact #15565954498](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46801506174/artifacts/15565954498) is source-bound to this exact main SHA. It reports 8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN; `readyForProduction=false`; `NOT_PRODUCTION_CERTIFIED` / **NO-GO**. The two PARTIAL entries are qualified human dependency/license review and service-less integration diagnostics (1 pass / 58 skips); hosted live-database validation is separate. The 14 missing evidence gates remain unresolved and are detailed in the current [release-readiness record](../RELEASE_READINESS.md) and [evidence register](../RELEASE-EVIDENCE.md).

Dependabot alert #1 was still OPEN when this report was updated; issue #372 remains open until the alert naturally reports resolved. Issue #374 tracks the independent CI audit-evidence parser compatibility defect for npm's moderate-only summary format. PR #369's brand/documentation integration remains an open docs/static-asset candidate and is not part of main yet.

Independent tenant/site review #14 and platform security assessment #25 remain OPEN / NOT PERFORMED; human dependency/license review #23 remains OPEN / PARTIAL. Provider/product scope #13, resilience/load/restore #24, operations/release approval #26, governance/funding #32, scanner follow-ups #234/#235/#277 and issue #124 remain separate open obligations. The merged maintainer fixes do not substitute for independent assurance.

Package `virgoscorpio-hub@0.6.2` remains `private: true` and unreleased. No SemVer increment, release tag, GitHub Release, npm publication, deployment, production-data use, or production promotion is authorized.

## Historical snapshot — PR #368 executive decision (1 December 2026; superseded by PR #371)

The `virgoscorpio-hub@0.6.2` package remains marked `private: true` and unreleased; the project remains a developer-preview candidate. The exact-main CI run for `b47902b68f939550fce3740e6559db9a5e07e67c` completed all seven jobs successfully, including both supported Node.js matrices, hosted PostgreSQL/Memgraph integration, browser/accessibility smoke, CodeQL, signed lockfile/SBOM attestation, and evidence consolidation. The canonical release-readiness record nevertheless reports **8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN**, sets `readyForProduction=false`, and classifies the release as `NOT_PRODUCTION_CERTIFIED`.

This is not a CI failure. It is a release-evidence failure: material independent, provider, product, operational, governance, and human-review obligations remain incomplete. A passing CI pipeline and maintainer-authored regressions are not substitutes for those obligations.

No SemVer increment, release tag, GitHub Release, npm publication, deployment, production-data use, or production promotion is authorized by this report.

## 2. Historical source and exact-main CI — PR #368 snapshot (1 December 2026)

### 2.1 Source provenance

| Item | Exact evidence |
|---|---|
| Main SHA | `b47902b68f939550fce3740e6559db9a5e07e67c` |
| Source tree | Clean; zero changed paths |
| EnginEx submodule | Clean at pinned commit `d99e021f55664f006b5e65b4a58202f9c7bc4f4b` |
| Package | `virgoscorpio-hub@0.6.2`, `private: true` |
| CI run | [#46712559784](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46712559784), attempt 1 |
| CI artifact archive | `virgoscorpio_hub-release-readiness-ci`, artifact ID `15522513174` |
| CI finalization | `FINALIZED_AFTER_PRODUCER_VALIDATION`; attestation job `success` |

The downloaded readiness archive SHA-256 is `b2cf025c31c6b93797978b2ed9196463d1ec0c5150f055366f283af6654ecb52`. Within it, `release-readiness.json` SHA-256 is `5a63297577f21ef0a13bc0b490cbad1c7536ee28db09d44f224e402a701aec5d`, and `release-readiness.md` SHA-256 is `eb1838a2ff41075de3be59e1538fe63423851a9c539ad36eaa003df0afc1f4bf`.

### 2.2 CI job results

All seven jobs in exact-main workflow #46712559784 completed successfully:

| Job | Result |
|---|---|
| Unit, security, and dependency checks — Node.js 22.23.4 | PASS |
| Unit, security, and dependency checks — Node.js 24.22.1 | PASS |
| PostgreSQL and Memgraph integration | PASS |
| Browser editor and accessibility smoke tests | PASS |
| CodeQL security analysis | PASS |
| Dependency lockfile and SBOM attestation | PASS |
| Consolidated candidate CI evidence | PASS |

Source-bound test and migration results:

| Area | Result |
|---|---:|
| Hub unit/security tests — Node 22.23.4 | 1,170/1,170; zero failures/skips |
| Hub unit/security tests — Node 24.22.1 | 1,170/1,170; zero failures/skips |
| EnginEx tests — Node 22.23.4 | 94/94; zero failures/skips |
| EnginEx tests — Node 24.22.1 | 94/94; zero failures/skips |
| Hosted PostgreSQL/Memgraph integration | 236/236; zero failures/skips |
| Fresh PostgreSQL migrations | 22/22 applied |
| Idempotent migration re-entry | 22/22 skipped as expected |
| Browser/editor/accessibility smoke | Job passed; smoke evidence only |
| CodeQL | Job passed |
| Lockfile/SBOM attestation | Job passed |
| Evidence consolidation | Finalized successfully |

The hosted database producer manifest SHA-256 is `3e1cc869fe8ce4e55c16c85dd3ccd1a978f3740c23250abe0b906e610bdc8622`. The live integration evidence and migration suite are distinct from the service-less diagnostic subset described below.

### 2.3 Readiness classification

| Classification | Count | Interpretation |
|---|---:|---|
| PASS | 8 | Automated and source-bound checks accepted by the readiness evaluator |
| PARTIAL | 2 | Human dependency review and service-less diagnostics remain incomplete |
| BLOCKED | 0 | No gate is classified as blocked in the consolidated snapshot |
| MISSING_EVIDENCE | 14 | Required assurance/provider/product/operations evidence is absent |
| NOT_RUN | 0 | All readiness records were evaluated |

Two important qualifications:

1. The service-less integration diagnostic ran 59 tests: 1 passed and 58 were skipped because external services were not configured in that subset. It remains PARTIAL and is not production validation. The separately hosted PostgreSQL/Memgraph producer passed 236/236 with zero skips.
2. The lockfile is present and a fresh isolated `npm ci` passed, but qualified human review of direct/transitive dependencies, licenses, install scripts, SBOM, provenance and advisories is still required. Automated scanning and signed attestations do not complete that human review.

## 3. Merged development increment — PR #368

PR #368, `fix(security): serialize media inventory reads with capability revocation`, merged at `b47902b68f939550fce3740e6559db9a5e07e67c`. It closes one bounded tenant-read authorization gap tracked by issue #124.

### Finding and correction

Before the change, authenticated `GET /api/v1/media` resolved the site and performed a request-time `media:manage` capability check, then executed the site-scoped inventory list through the media store's pool. A concurrent membership or role-capability revocation could commit after the preflight and before the protected SELECT.

The merged route now retains the existing request-level preflight and also calls `assertSiteCapabilityInTransaction` inside the existing short PostgreSQL transaction. The `mediaStore.list` query receives the exact same transaction queryable. Both local-filesystem and S3 media stores accept an optional `queryable` parameter that defaults to the existing pool, preserving compatibility for other callers. The list transaction performs no object-storage I/O.

### Regression and validation

- Local and S3 provider tests verify that a supplied transaction queryable is used without pool fallback, while callers that omit it retain existing pool-backed behavior: 2/2 passed.
- The hosted PostgreSQL tenant-isolation test includes a positive control and a deterministic race that revokes the explicit `media:manage` capability after preflight, confirms the role-row lock wait, and expects a 403 without an `assets` response field.
- The fixture grants only the capability under test; wildcard or site-manager grants cannot mask the revocation.
- The tenant-isolation inventory was regenerated and checked: 28 route/flow families, 80 route patterns, 22 implementation source files and 61 referenced test files.
- Exact-head PR workflows [#46711190492](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46711190492) and [#46711461605](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46711461605) passed. The tenant-library/media integration file passed 16/16 with zero skips in hosted CI.
- Exact-main workflow #46712559784 then passed the new mainline evidence and attestation jobs.

The change adds no schema/migration, dependency, lockfile, public API response, package-version or SemVer modification. It reuses existing transaction and authorization primitives instead of introducing a second authorization abstraction.

### Scope boundary

The separate source review found that current public library asset, variant and media byte readers include their current publication/visibility predicate in the same SQL statement used to select storage metadata. No analogous separate stale capability-preflight/read gap was identified in those reviewed public-byte paths, so they were not changed by PR #368. This is a bounded maintainer review, not proof of exhaustive read-path coverage or an independent assessment. Parent issue #124 remains OPEN.

## 4. Remaining missing-evidence gates

The exact readiness artifact lists fourteen missing gates:

| # | Gate ID | Gate / related issue | Missing evidence path | Required evidence / owner boundary |
|---:|---|---|---|---|
| 1 | `tenant-isolation-review` | Independent tenant/site isolation review — #14 | `artifacts/evidence/tenant-isolation-review.json` | Independent qualified review across API authorization, PostgreSQL scoping, object storage, workers/outbox/graph, caches, realtime, privileged paths and negative side effects. Maintainer tests do not satisfy this gate. |
| 2 | `identity-provider-e2e` | OIDC/SAML/email/MFA recovery end-to-end | `artifacts/evidence/identity-provider-e2e.json` | Supported OIDC/SAML, email delivery and MFA recovery flows with real provider/configuration evidence. |
| 3 | `clamav-corpus` | Live ClamAV and legacy quarantine | `artifacts/evidence/clamav-corpus.json` | Live ClamAV malicious corpus, upload/download policy checks, and legacy-asset quarantine/release evidence. |
| 4 | `cloud-live-providers` | Live S3/GCS/Azure/S3-compatible providers | `artifacts/evidence/cloud-live-providers.json` | Real provider credentials, least-privilege operations, failure handling and cleanup evidence. |
| 5 | `stripe-live-lifecycle` | Stripe/payment lifecycle | `artifacts/evidence/stripe-live-lifecycle.json` | Webhook replay, idempotency, ambiguous provider outcomes, refunds, inventory and reconciliation evidence with approved provider scope. |
| 6 | `browser-accessibility` | Full browser/accessibility acceptance | `artifacts/evidence/browser-accessibility.json` | Representative editor journeys and WCAG-focused manual keyboard, focus, zoom/reflow and screen-reader acceptance. Passing Chromium smoke is not full conformance. |
| 7 | `commerce-parity-acceptance` | Commerce parity acceptance | `artifacts/evidence/commerce-parity-acceptance.json` | Tax, shipping, coupons, refunds, fulfillment, downloads and subscription lifecycle acceptance. |
| 8 | `community-parity-acceptance` | Community parity acceptance | `artifacts/evidence/community-parity-acceptance.json` | Group privacy, spam/abuse, search/discovery, export/deletion, forums and moderation/appeal acceptance. |
| 9 | `plugin-container-isolation` | Plugin/container isolation | `artifacts/evidence/plugin-container-isolation.json` | Signed plugin pipeline and adversarial container isolation evidence; plugin execution remains disabled by default. |
| 10 | `dependency-sbom-codeql` | Qualified dependency/SBOM/CodeQL review — #23 | `artifacts/evidence/dependency-sbom-codeql.json` | Human review of lockfile, transitive dependencies, optional/native packages, install scripts, licenses, advisories, SBOM, provenance and CodeQL findings. |
| 11 | `load-backup-restore` | Load, fault and recovery — #24 | `artifacts/evidence/load-backup-restore.json` | Defined workload/SLOs, load/soak, resource exhaustion, fault injection, complete backup/restore, data integrity, RPO/RTO and recovery drills. |
| 12 | `independent-security-review` | Independent platform security assessment — #25 | `artifacts/evidence/independent-security-review.json` | Independent methodology and exact scope/revision, severity-ranked findings, critical/high remediation and retesting or authorized risk acceptance. |
| 13 | `operations-release-approval` | Operations/release approval — #26 | `artifacts/evidence/operations-release-approval.json` | Named owners, supported topology, incident/monitoring, secret rotation, deployment/rollback and backup procedures, and exact-SHA release-owner approval. |
| 14 | `observability-production` | Production observability/governance | `artifacts/evidence/observability-production.json` | Approved OTLP backend and evidence of transport security, retention, access, ownership, alert delivery and governance. |

The two PARTIAL records remain separate from these missing gates. No status should be upgraded based solely on a green job, a maintainer assertion, the existence of an integration adapter, or the completion/closure of an unrelated PR.

## 5. Issue and governance disposition

| Issue | Status at this report | Next required action |
|---:|---|---|
| #124 | OPEN | Continue only with a concrete, source-anchored tenant/auth invariant and a focused regression. PRs #366–#368 close bounded tranches, not the parent scope. |
| #14 | OPEN / NOT PERFORMED | Independent tenant/site assessment using an agreed scope and evidence protocol. |
| #25 | OPEN / NOT PERFORMED | Independent platform security assessment, distinct from #14. |
| #23 | OPEN / PARTIAL | Qualified human dependency/license/SBOM/provenance review and disposition. |
| #13 | OPEN | Release-owner approval of the 0.6.2 preview scope and provider matrix. |
| #24 | OPEN | Load, fault, backup/restore and recovery evidence. |
| #26 | OPEN | Named operations ownership and release approval for a specific topology/revision. |
| #32 | OPEN | Adopted zero-reserve operating, compensation and capital controls before any spending commitment. |
| #234 / #235 / #277 | OPEN | Scanner fingerprint mapping, scan freshness and finding dispositions; PR-state counts are not scanner evidence. |

Issue #32 records that the company has no approved reserve or transaction-specific authority for paid assessors, vendors, contractors or other spend. This report authorizes no outreach, quote request, paid engagement, productive unpaid assessment, borrowing, or commitment. Independent review work must wait for lawful authorization and an approved scope/resource path. Do not represent an assessor as engaged or a review as completed before evidence exists.

## 6. Brand assets and legal-reference integration

The supplied logo files are prepared for the repository under `assets/brand/`; a white-background display derivative is also provided for README compatibility across GitHub themes:

| Asset | Prepared path | SHA-256 |
|---|---|---|
| Supplied vector logo | `assets/brand/virgoscorpio-hub-logo.svg` | `c87d8c5b2b8639a3bc2cab15bea29e20ae3d1c0ac8609ad482f81f08cebc6a53` |
| Losslessly optimized supplied PNG | `assets/brand/virgoscorpio-hub-logo.png` | `f2fb0d51f53b03cd01c3d43afaa1f8699e4ec37b266beb759d42d7b14679d80e` |
| White-background display derivative | `assets/brand/virgoscorpio-hub-logo-on-white.png` | `63f19884b3548a78c4a9e3ce1854c1ad4d52e4c4760e15cdaf7a9dad6dd916b1` |

The transparent prepared PNG is 59,111 bytes versus 107,838 bytes for the upload, approximately 45.2% smaller; decoded RGBA pixels are identical. The vector source was copied without artwork changes. Both supplied source assets are black artwork on transparency and should be used on sufficiently light backgrounds. The additional 1024 × 1024 white-background display derivative composites the transparent logo over white without changing its silhouette; it is used for the root README and documentation index. This repository change references the logo from the root and documentation READMEs, adds a concise brand-asset guide, and adds asset references to `TRADEMARKS.md`, `COPYRIGHT`, and `NOTICE.md`.

The legal wording intentionally distinguishes software licensing from brand rights. It does not claim that any mark is registered or grant trademark rights through the GPL. The trademark notice remains qualified by actual company ownership/control and applicable law.

## 7. Local validation and limitations

The pre-merge maintainer workstation validation recorded for PR #368 was:

- Full serial top-level Node.js 26.12.1 suite: 1,167 passed / 1,170 total, zero failures and three platform/environment-conditional skips.
- `node scripts/verify.js`: 241 required paths passed and 322 JavaScript files syntax-checked.
- Tenant-isolation inventory check: 28 families, 80 route patterns, 22 source files, 61 test references.
- Focused local/S3 queryable provider tests: 2/2.
- `node --check` on modified source/test files and `git diff --check`: passed.
- Local PostgreSQL/Memgraph was not configured; no local live-database pass is claimed. The 236/236 live result comes from the exact-main hosted integration producer.

These local and hosted results are not substitutes for independent assessment or production operations acceptance.

## 8. Recommended next step and release boundary

1. Keep production at **NO-GO** and keep package `0.6.2` private/unreleased.
2. Reconcile the release/brand documentation against this exact source snapshot and merge it as a documentation/assets-only change after its own diff, links, artifact hashes, and CI checks are verified.
3. For release assurance, resolve the funding/governance prerequisite #32 before making any assessor/vendor commitment. Then authorize independent tenant review #14 and the separate platform review #25 with exact revision, scope, methodology, exclusions, evidence handling and report expectations.
4. Complete the human dependency/license review #23 and obtain the product/provider decision #13 and operations approval #26. Schedule #24 drills against the selected topology, not an assumed production stack.
5. Continue issue #124 only when further source review identifies a concrete tenant or authorization gap. Do not create speculative F1 follow-ons or duplicate transaction/authorization helpers without a reproduced invariant.
6. Keep scanner evidence #234/#235/#277 tied to current fingerprints and exact source revisions.

No schema, runtime behavior, dependency, lockfile, API contract, package version or SemVer change is proposed by the brand/documentation update. This report records an engineering and release-evidence snapshot; it is not a certification, legal opinion, release authorization, or spending authorization.
