# VirgoScorpio Hub 0.6.2 — Release Gate and Pull Request Sweep Report

**Report date:** 4 December 2026 (America/Chicago)
**Repository:** [GoldenObsidianLLC/VirgoScorpio-Hub](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub)
**Reviewed branch:** `main`
**Exact reviewed source:** `fc571f59d96c4e5435015bf23e2419a6e358c614`
**Canonical CI:** [workflow run #47476797604](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47476797604)
**Release decision:** **NO-GO — NOT_PRODUCTION_CERTIFIED**
**Package:** `virgoscorpio-hub@0.6.2` (private, unreleased)

> This report separates exact-main CI evidence from release certification. Passing automation is not independent security review, legal/license approval, operational approval, or authorization to deploy.

## Current post-merge addendum — 5 December 2026 UTC / 4 December 2026 America/Chicago

The latest merged change is F1.104 / [PR #427](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/427), merged as fc571f59d96c4e5435015bf23e2419a6e358c614 at 2026-12-05T04:05:54Z. Tracking issue [#426](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/426) is CLOSED; parent #124 remains open. The post-merge PR sweep found **zero open pull requests**.

Exact-main workflow [#47476797604](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47476797604) completed with **7/7 jobs successful** on the exact merge SHA. Node 22.23.4 and 24.22.1 each passed 1,189/1,189 Hub tests and 94/94 EnginEx tests. Hosted PostgreSQL/Memgraph passed **273/273** live tests with zero failures/skips. The fresh migration database applied 22/22 migrations and passed 22/22 idempotent re-entry checks. Browser/accessibility, CodeQL, signed lockfile/SLSA provenance, signed CycloneDX SBOM and canonical exact-source evidence consolidation passed. The new tenant plugin registry integration test passed the invocation role-revocation barrier and active-plugin positive control.

The first F1.104 candidate workflow pair exposed incomplete fixture metadata at the authorized positive control (409 instead of 200); after correcting the fixture with the approved signed OCI digest, artifact digest, SBOM reference/digest and reviewer state, exact-head push [#47476261013](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47476261013) and PR-context [#47476268308](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47476268308) passed the required candidate jobs. The exact-main merge workflow then passed all seven jobs, including the mainline signing/attestation job.

Source-bound artifacts: readiness [#15914426242](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47476797604/artifacts/15914426242); signed supply-chain evidence [#15914189603](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47476797604/artifacts/15914189603); live PostgreSQL/Memgraph producer [#15914665387](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47476797604/artifacts/15914665387). The lockfile SHA-256 remains 2161e973aa69dd39bff238fbc6815b29511fbf636ca5ada5242b5860229adc72; the Node 22/24 CycloneDX SBOMs each contain 200 components and 201 dependency records, with matching dependency graphs. Both full and production npm audits reported zero vulnerabilities.

Canonical readiness remains **8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN**; readyForProduction=false; NOT_PRODUCTION_CERTIFIED / NO-GO. The two PARTIAL gates remain qualified dependency/lockfile/license review (#23) and service-less integration diagnostics (1 pass / 66 conditional skips per runtime); those conditional skips are separate from the 273/273 hosted integration PASS. The 14 missing-evidence gates remain unchanged. Independent tenant review #14 and platform assessment #25 remain OPEN / NOT PERFORMED. Package 0.6.2 remains private/unreleased. No SemVer increment, tag, publication, deployment, production-data test or production promotion is authorized.

F1.104 implementation and final acceptance details are in the [post-merge verification report](2026-12-05-VirgoScorpio-Hub-F1.104-Plugin-Invocation-Admission-Post-Merge.md). The earlier sections below preserve the 4 December pre-merge analysis and first-attempt failure chronology; this addendum is the current authoritative disposition.

## Historical pre-merge executive decision — 4 December 2026

The latest merged change at the time of this review is documentation/evidence PR [#425](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/425). It refreshed the dependency pre-review and signed SBOM/source evidence without changing runtime behavior. The baseline pull-request sweep found **zero open pull requests** before this continuation opened the F1.104 candidate. That candidate is now submitted as [PR #427](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/427), the sole open PR, with exact-head hosted CI pending.

Exact-main workflow #47460108243 completed successfully on source `96758e251a4406a0c87dd259da7349e2b2e1859a`, with **7/7 jobs passing**. The run validated the supported Node.js matrix, the hosted PostgreSQL/Memgraph suite, migration application and idempotent re-entry, browser/accessibility smoke, CodeQL, lockfile/provenance/SBOM attestations, and exact-source evidence consolidation.

The canonical readiness artifact reports **8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN**. The automated CI gate is green, but the production-certification decision remains blocked by independent, provider, operational, and release-owner evidence. `readyForProduction=false`.

**Do not release, tag, publish, deploy, promote to production, or increment SemVer.** The 0.6.2 package version remains private and unreleased. There is no approved basis for a version bump.

## Historical pre-merge source and pull-request disposition

| Item | Result |
|---|---|
| Default branch | `main` |
| Exact main SHA | `96758e251a4406a0c87dd259da7349e2b2e1859a` |
| Latest merged PR | [#425 — dependency review and signed SBOM evidence](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/425) |
| Open PRs at initial baseline sweep | **0** |
| Open PR at the pre-merge report snapshot | [#427](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/427) — sole candidate PR at that time; subsequently merged |
| New follow-up issue | [#426 — plugin invocation admission authorization](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/426) |
| Parent security-hardening issue | [#124](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/124), still open |
| Package state | `0.6.2`, `private: true`, unreleased |

Merged PRs relevant to the latest security and evidence tranche:

- [#416](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/416) — media-upload authorization revalidation.
- [#418](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/418) — plugin-registration authorization revalidation.
- [#421](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/421) — plugin lifecycle authorization revalidation.
- [#422](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/422) — documentation and reviewer hand-off reconciliation.
- [#423](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/423) — root SPDX and CycloneDX root-component consistency.
- [#424](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/424) — documentation/assurance hand-off reconciliation.
- [#425](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/425) — dependency review/SBOM evidence refresh.

At the original report snapshot, the baseline sweep found no pre-existing PRs and F1.104 had just been submitted as PR #427 under issue #426. The later post-fix exact-head checks passed, the PR merged at fc571f59d96c4e5435015bf23e2419a6e358c614, and issue #426 is now closed.

## Historical pre-F1.104 exact-main CI and supply-chain evidence

Workflow [#47460108243](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47460108243) ran on the exact main SHA above and completed **7/7 jobs successfully**:

| CI producer | Result | Recorded evidence |
|---|---:|---|
| Node.js 22.23.4 unit, security, dependency | PASS | 1,189/1,189 Hub tests; 94/94 EnginEx tests |
| Node.js 24.22.1 unit, security, dependency | PASS | 1,189/1,189 Hub tests; 94/94 EnginEx tests |
| Hosted PostgreSQL and Memgraph | PASS | 273/273 live integration tests; zero failures/skips |
| Fresh and idempotent migrations | PASS | 22/22 applied; 22/22 re-entry skips |
| Browser editor/accessibility smoke | PASS | Configured smoke suite passed; this is not full WCAG acceptance |
| CodeQL | PASS | Exact-main security analysis completed |
| Lockfile/provenance/SBOM attestation | PASS | Signed evidence verified |
| Evidence consolidation | PASS | Canonical exact-source readiness archive finalized |

### Source-bound artifacts and hashes

- Canonical readiness artifact: [#15907240196](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47460108243/artifacts/15907240196).
- Supply-chain attestation artifact: [#15906654977](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47460108243/artifacts/15906654977).
- `package-lock.json` SHA-256: `2161e973aa69dd39bff238fbc6815b29511fbf636ca5ada5242b5860229adc72`.
- Node 22 CycloneDX SBOM SHA-256: `5ee458b3a76562a16669d8595d1abbb018ef653559d9a38eabeccffe9f65cc18`.
- Node 24 CycloneDX SBOM SHA-256: `0484ff5552924a48ae1d8f499890a29a86b2a2e7d83815929231fb512b1774f6`.

The Node 22 and Node 24 SBOMs have matching CycloneDX 1.5 component/dependency graphs: **200 components and 201 dependency records**. The root package license is consistently identified as `GPL-2.0-or-later`. Full and production npm audit scopes each reported zero vulnerabilities. These automated results do not satisfy the separate human dependency/license review.

## Historical pre-F1.104 canonical release-gate disposition

The source-bound readiness artifact records the following check-level statuses.

| Check | Status | Interpretation |
|---|---:|---|
| Clean, revision-identified source tree | PASS | Exact main source tree and pinned EnginEx submodule are clean |
| Supported Node.js runtime | PASS | Supported runtime matrix completed |
| Reviewed and committed npm lockfile | PARTIAL | Lockfile integrity is verified; qualified human dependency/license review remains open |
| Versioned migration files | PASS | Migration inventory is present |
| Required artifact and JavaScript syntax checks | PASS | Required artifacts/syntax checks passed |
| Hub unit/security tests | PASS | Supported-runtime test jobs passed |
| EnginEx tests | PASS | Vendored dependency test jobs passed |
| PostgreSQL/Memgraph/product integration diagnostic | PARTIAL | Service-less per-runtime diagnostic includes conditional skips |
| Playwright dependency installed | PASS | Availability is not equivalent to full browser/accessibility acceptance |

The separate live PostgreSQL/Memgraph evidence gate is **PASS**: 273/273 tests, no skips, with the 22-migration fresh-apply and idempotent re-entry evidence. Do not conflate that live producer with the service-less diagnostic that remains PARTIAL.

### Fourteen missing-evidence gates

| Evidence gate | Required work / disposition |
|---|---|
| `tenant-isolation-review` | Independent tenant/site-isolation and authorization review. Issue [#14](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/14) remains OPEN / NOT PERFORMED. |
| `identity-provider-e2e` | OIDC/SAML, email delivery, MFA recovery and identity-provider end-to-end evidence. |
| `clamav-corpus` | Live ClamAV, malicious-file corpus, quarantine and legacy-asset disposition evidence. |
| `cloud-live-providers` | Live S3/GCS/Azure/S3-compatible provider credentials, least-privilege checks and provider-operation evidence. |
| `stripe-live-lifecycle` | Stripe webhook replay, ambiguous-outcome recovery and inventory lifecycle evidence. |
| `browser-accessibility` | Broader Playwright editor journeys and WCAG-focused accessibility acceptance; smoke tests alone do not meet this gate. |
| `commerce-parity-acceptance` | Tax, shipping, coupons, refunds, fulfilment, downloads and subscription acceptance. |
| `community-parity-acceptance` | Group privacy, spam/abuse, search, export/deletion and forum acceptance. |
| `plugin-container-isolation` | Signed plugin pipeline and adversarial container-isolation evidence. |
| `dependency-sbom-codeql` | Qualified dependency audit, SBOM/provenance and CodeQL review. Issue [#23](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/23) remains OPEN / PARTIAL. Automated CodeQL and SBOM generation are not independent acceptance. |
| `load-backup-restore` | Load/soak, fault injection, backup/restore and recovery drills. Operations/resilience work remains associated with issue [#24](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/24). |
| `independent-security-review` | Independent platform security assessment and severe-finding remediation. Issue [#25](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/25) remains OPEN / NOT PERFORMED. |
| `operations-release-approval` | Deployment runbooks, production secrets/rollback plan, monitoring and accountable release-owner approval. |
| `observability-production` | Production OTLP backend, transport/security, governance, ownership and delivery evidence. |

The two PARTIAL statuses remain the reviewed-lockfile and service-less integration checks. The fourteen MISSING_EVIDENCE entries remain missing; no maintainer-generated inventory, local test, or automated CI result may be used to mark an independent gate accepted.

## Historical F1.104 engineering plan — now completed

A source review found a remaining plugin invocation admission race. The invocation endpoint performs a request-time `plugins:manage` preflight and reads the plugin before external runner dispatch, but did not revalidate that capability in the same short database transaction used to establish the current site-scoped plugin state. Registration and lifecycle mutations already use the shared site-first transaction authorization pattern.

A bounded follow-up is now tracked as [issue #426](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/426):

1. Keep the request-time authorization check as a fast-denial preflight.
2. In a short PostgreSQL transaction, call the shared `assertSiteCapabilityInTransaction` helper and read/lock the site-scoped plugin row with `FOR UPDATE`.
3. Commit and release all database locks before sandbox/runner I/O.
4. Treat the transaction commit as the invocation-admission boundary. An invocation admitted before a later revocation/disable is already in flight; this change does not claim remote cancellation or stronger fencing.
5. Prove the revocation race with a deterministic PostgreSQL barrier: 403, zero runner calls, zero `plugin_invocations` writes. Retain an active-plugin positive control proving one invocation and one outcome record.

The implementation candidate and regression test were submitted on branch security/f1-104-plugin-invocation-admission-2026-12-05 as PR #427. The initial hosted pair exposed a positive-control fixture missing approved signed OCI/SBOM/reviewer metadata (409 instead of 200); the fixture was corrected and committed as 5139a38409b9edd53a5ea138e8e94363ce71ceb5. Post-fix exact-head push/PR-context workflows #47476261013/#47476268308 passed. PR #427 subsequently merged to main at fc571f59d96c4e5435015bf23e2419a6e358c614, closing issue #426. Exact-main workflow #47476797604 passed 7/7. The local suite passed 1,186 tests, 0 failures and 3 platform-conditional skips; JavaScript syntax checks, generated tenant-inventory freshness and git diff --check passed. The actual PostgreSQL revocation barrier was not executed locally because this Windows checkout had no configured DATABASE_URL; the hosted producer passed 273/273 with zero skips and proves the barrier. The npm-script wrapper check was not run because the local execution policy rejected it; no permissions were bypassed.

Candidate details and test scope are in [the F1.104 implementation-candidate report](2026-12-04-VirgoScorpio-Hub-F1.104-Plugin-Invocation-Admission-Candidate.md). The first PR #427 workflows completed and failed overall: PR run #47465755683 and push run #47465751177 passed Node 22/24, browser/accessibility and CodeQL, but PostgreSQL/Memgraph integration failed at the authorized positive control with HTTP 409 rather than 200 because the fixture lacked the approved signed OCI artifact, SBOM and independent-review metadata required by the invocation guard. Candidate evidence consolidation also failed because the live integration artifacts were not produced. After the fixture correction, exact-head push #47476261013 and PR-context #47476268308 passed the required candidate jobs. PR #427 then merged as fc571f59d96c4e5435015bf23e2419a6e358c614; exact-main workflow #47476797604 passed 7/7, including the hosted PostgreSQL/Memgraph suite, signed supply-chain attestations and evidence consolidation. The original candidate is now accepted on main; independent assurance gates remain separate.

## 6. SemVer, compatibility and release controls

- No dependency, lockfile, schema, migration, public API, protocol, or package-version change is part of the F1.104 candidate.
- No SemVer increment is recommended.
- Keep `virgoscorpio-hub@0.6.2` private and unreleased.
- Do not create a release tag, publish an artifact, deploy, use production credentials/data for testing, or promote to production.
- Preserve the distinction between maintainer-led targeted hardening and independent assurance.
- Preserve site-first lock ordering and commit before network, object-store, provider, or runner I/O.
- Do not close issues #14, #23, #24, or #25 until the relevant independent evidence is supplied and reviewed.

## 7. Prioritized next actions

1. Obtain independent tenant/site-isolation review #14 against a clean checkout of exact main fc571f59d96c4e5435015bf23e2419a6e358c614; require reviewer-owned scope, findings and reproducible evidence.
2. Complete the independent platform security assessment #25 and remediation/retest of severe findings.
3. Complete qualified dependency/license review #23: obtain the four underlying Aikido finding records and resolve GPL/LGPL distribution compatibility and nested SBOM/notice obligations.
4. Close remaining external release gates: identity/provider acceptance, live ClamAV, Stripe lifecycle, full WCAG/product-parity review, plugin-container isolation, load/backup/restore, operational/release-owner approval and production observability.
5. Regenerate exact-source readiness after each accepted evidence producer. Do not infer a SemVer bump or release approval from green CI.

## 8. Final disposition

**F1.104 is merged and exact-main CI is PASS (7/7) on fc571f59d96c4e5435015bf23e2419a6e358c614.** Hosted PostgreSQL/Memgraph passed 273/273 with zero skips; both supported Node runtimes passed 1,189 Hub tests and 94 EnginEx tests; migrations, browser/accessibility, CodeQL, signed provenance/SBOM and canonical evidence consolidation all passed. No pull requests remain open.

**Release readiness remains NO-GO / NOT_PRODUCTION_CERTIFIED.** Canonical readiness reports 8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN and readyForProduction=false. Independent tenant review #14 and security assessment #25 remain NOT PERFORMED; dependency/license review #23 remains PARTIAL. Package 0.6.2 remains private/unreleased. No release, SemVer increment, tag, publication, deployment, production-data test or production promotion is authorized.
