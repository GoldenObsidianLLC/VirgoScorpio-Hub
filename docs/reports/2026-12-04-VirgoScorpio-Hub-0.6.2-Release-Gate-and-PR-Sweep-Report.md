# VirgoScorpio Hub 0.6.2 — Release Gate and Pull Request Sweep Report

**Report date:** 4 December 2026 (America/Chicago)
**Repository:** [GoldenObsidianLLC/VirgoScorpio-Hub](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub)
**Reviewed branch:** `main`
**Exact reviewed source:** `96758e251a4406a0c87dd259da7349e2b2e1859a`
**Canonical CI:** [workflow run #47460108243](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47460108243)
**Release decision:** **NO-GO — NOT_PRODUCTION_CERTIFIED**
**Package:** `virgoscorpio-hub@0.6.2` (private, unreleased)

> This report separates exact-main CI evidence from release certification. Passing automation is not independent security review, legal/license approval, operational approval, or authorization to deploy.

## 1. Executive decision

The latest merged change at the time of this review is documentation/evidence PR [#425](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/425). It refreshed the dependency pre-review and signed SBOM/source evidence without changing runtime behavior. The baseline pull-request sweep found **zero open pull requests** before this continuation opened the F1.104 candidate. That candidate is now submitted as [PR #427](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/427), the sole open PR, with exact-head hosted CI pending.

Exact-main workflow #47460108243 completed successfully on source `96758e251a4406a0c87dd259da7349e2b2e1859a`, with **7/7 jobs passing**. The run validated the supported Node.js matrix, the hosted PostgreSQL/Memgraph suite, migration application and idempotent re-entry, browser/accessibility smoke, CodeQL, lockfile/provenance/SBOM attestations, and exact-source evidence consolidation.

The canonical readiness artifact reports **8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN**. The automated CI gate is green, but the production-certification decision remains blocked by independent, provider, operational, and release-owner evidence. `readyForProduction=false`.

**Do not release, tag, publish, deploy, promote to production, or increment SemVer.** The 0.6.2 package version remains private and unreleased. There is no approved basis for a version bump.

## 2. Source and pull-request disposition

| Item | Result |
|---|---|
| Default branch | `main` |
| Exact main SHA | `96758e251a4406a0c87dd259da7349e2b2e1859a` |
| Latest merged PR | [#425 — dependency review and signed SBOM evidence](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/425) |
| Open PRs at initial baseline sweep | **0** |
| Current open PR after candidate submission | [#427](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/427) — sole open PR; hosted CI pending |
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

The initial sweep required no existing PR merge action. Follow-up work is tracked under issue #426 and now submitted as PR #427. It remains open until its exact-head required checks and review acceptance complete.

## 3. Exact-main CI and supply-chain evidence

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

## 4. Canonical release-gate disposition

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

## 5. New engineering work recommended under parent #124

A source review found a remaining plugin invocation admission race. The invocation endpoint performs a request-time `plugins:manage` preflight and reads the plugin before external runner dispatch, but did not revalidate that capability in the same short database transaction used to establish the current site-scoped plugin state. Registration and lifecycle mutations already use the shared site-first transaction authorization pattern.

A bounded follow-up is now tracked as [issue #426](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/426):

1. Keep the request-time authorization check as a fast-denial preflight.
2. In a short PostgreSQL transaction, call the shared `assertSiteCapabilityInTransaction` helper and read/lock the site-scoped plugin row with `FOR UPDATE`.
3. Commit and release all database locks before sandbox/runner I/O.
4. Treat the transaction commit as the invocation-admission boundary. An invocation admitted before a later revocation/disable is already in flight; this change does not claim remote cancellation or stronger fencing.
5. Prove the revocation race with a deterministic PostgreSQL barrier: 403, zero runner calls, zero `plugin_invocations` writes. Retain an active-plugin positive control proving one invocation and one outcome record.

The implementation candidate and regression test have been committed and pushed in isolated branch `security/f1-104-plugin-invocation-admission-2026-12-05` as [PR #427](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/427). The candidate's local Node test suite passed **1,186 tests, 0 failures, 3 platform-conditional skips**; JavaScript syntax checks, generated tenant-inventory freshness and `git diff --check` passed. The actual PostgreSQL revocation barrier is not claimed as locally executed: this Windows checkout has no configured `DATABASE_URL`. Exact-head hosted CI is therefore required before review/merge. The npm-script wrapper check was not run because the local execution policy rejected that command; no permissions were bypassed.

Candidate details and test scope are in [the F1.104 implementation-candidate report](2026-12-04-VirgoScorpio-Hub-F1.104-Plugin-Invocation-Admission-Candidate.md). The first PR #427 workflows completed and failed overall: PR run #47465755683 and push run #47465751177 passed Node 22/24, browser/accessibility and CodeQL, but PostgreSQL/Memgraph integration failed at the authorized positive control with HTTP 409 rather than 200 because the fixture lacked the approved signed OCI artifact, SBOM and independent-review metadata required by the invocation guard. Candidate evidence consolidation failed because the live integration artifacts were not produced. The fixture has since been corrected and local checks pass; a fresh exact-head hosted run is required. Until its required checks pass and the PR is reviewed/merged, the candidate is not CI-accepted or part of the exact-main readiness snapshot. Until all required exact-head checks pass and the PR is reviewed/merged, the candidate is not CI-accepted or part of the exact-main readiness snapshot.

## 6. SemVer, compatibility and release controls

- No dependency, lockfile, schema, migration, public API, protocol, or package-version change is part of the F1.104 candidate.
- No SemVer increment is recommended.
- Keep `virgoscorpio-hub@0.6.2` private and unreleased.
- Do not create a release tag, publish an artifact, deploy, use production credentials/data for testing, or promote to production.
- Preserve the distinction between maintainer-led targeted hardening and independent assurance.
- Preserve site-first lock ordering and commit before network, object-store, provider, or runner I/O.
- Do not close issues #14, #23, #24, or #25 until the relevant independent evidence is supplied and reviewed.

## 7. Prioritized next actions

1. Complete the issue #426 F1.104 implementation candidate, update its generated inventory, and run exact-head Node 22/24, PostgreSQL/Memgraph zero-skip integration, browser/accessibility, CodeQL, and candidate evidence-consolidation workflows.
2. Review any CI findings and security comments; merge only when all required checks pass and the final diff is reviewed. Then run exact-main CI and refresh this report with the merge SHA and final canonical artifact.
3. Obtain the four individual Aikido dependency findings and reconcile package, advisory, resolved version, dependency path and fix version against the signed lockfile/SBOM. Complete qualified GPL/LGPL compatibility and nested libvips notice review under #23.
4. Commission independent tenant review #14 and independent platform assessment #25 using a clean checkout and exact reviewed SHA.
5. Complete operational resilience/load/restore and release-owner evidence before making any production-readiness decision.

## 8. Final disposition

**Mainline baseline CI: PASS (7/7) on the reviewed main SHA. F1.104 candidate CI: first attempt FAILED (Node 22/24, browser/accessibility and CodeQL passed; PostgreSQL integration and dependent evidence consolidation failed); its positive-control fixture is corrected and awaits a fresh hosted run. Release readiness: NO-GO.** The repository's main branch is internally consistent at the reviewed SHA; the initial sweep found no existing open PRs, and the next concrete authorization invariant is now submitted as the sole open PR #427 under issue #426. Fourteen evidence gates remain missing and two checks remain partial. The project is **NOT_PRODUCTION_CERTIFIED**. No release, publication, deployment, production promotion, or SemVer change is authorized.
