# VirgoScorpio Hub 0.6.2 — Release Gate & Development Report

> **Historical candidate-state snapshot — superseded 2 December 2026:** This report records the earlier F1.93 pre-merge state on main `8f7b89c` and candidate PR #384. F1.93 and F1.94 are now merged. See the current [F1.93/F1.94 post-merge report](2026-12-02-VirgoScorpio-Hub-F1.93-F1.94-Page-Read-Authorization-Post-Merge-Report.md), [release readiness](../RELEASE_READINESS.md), and [release evidence](../RELEASE-EVIDENCE.md) for main `79feaa7b944a6aa441e46c15b3b13ffa6c81d661` and exact-main workflow #1799.

**Assessment date:** 2 December 2026 (America/Chicago)  
**Repository:** [GoldenObsidianLLC/VirgoScorpio-Hub](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub)  
**Registered project:** VirgoScorpio-Hub (dev) · `eb3a7472-e028-4d54-9d98-1c4221f02363`  
**Release candidate:** `0.6.2` · private / unreleased  
**Verified mainline:** `8f7b89cf62621440050d3b01f69915e73090136b` · [exact-main workflow #1788](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46834908000)  
**F1.93 branch:** `security/f1-93-page-inventory-read-auth-2026-12-02`  
**Tracking:** [issue #383](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/383) · [PR #384 (open for review)](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/384) · parent issue #124

> **Release decision: NO-GO — NOT_PRODUCTION_CERTIFIED.** Mainline CI is green, but the formal readiness artifact still has 14 missing-evidence gates and two partial gates. F1.93 is a maintainer-led security fix in a draft pull request; it is not merged or independently reviewed.

## 1. Executive assessment

The exact-main revision `8f7b89c` passed all seven CI jobs in workflow #1788. Exact-source Node.js 22/24 tests, hosted PostgreSQL/Memgraph integration, fresh and idempotent migrations, browser smoke, CodeQL, signed lockfile/SBOM attestation and evidence consolidation passed.

The canonical [readiness artifact #15582007772](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46834908000/artifacts/15582007772) records:

| Readiness state | Count |
|---|---:|
| PASS | 8 |
| PARTIAL | 2 |
| BLOCKED | 0 |
| MISSING_EVIDENCE | 14 |
| NOT_RUN | 0 |

`readyForProduction=false`; classification is `NOT_PRODUCTION_CERTIFIED`. Green CI is necessary but does not satisfy production certification.

The recommended next engineering increment, F1.93, fixes a reproducible time-of-check/time-of-use authorization gap in the page inventory routes. The vulnerable behavior was reproduced against hosted PostgreSQL before the fix. Implementation, regression tests and generated inventory corrections are pushed to a feature branch and tracked by #383 / PR #384 (open for review). The first exact-head CI attempt (#1790) exposed a stale generated source anchor; that anchor was corrected in commit `45f6ca9`. Exact-head post-correction CI is still required.

## 2. Exact-main verification baseline

**Source:** `8f7b89cf62621440050d3b01f69915e73090136b`  
**Workflow:** [#1788 — VirgoScorpio Hub CI](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46834908000)  
**Result:** 7/7 jobs passed.

| Validation | Result | Assessment |
|---|---|---|
| Node.js 22.23.4 | 1,172/1,172 Hub tests and 94/94 EnginEx tests passed | PASS |
| Node.js 24.22.1 | 1,172/1,172 Hub tests and 94/94 EnginEx tests passed | PASS |
| npm full / production audit | Zero vulnerabilities reported on both supported runtimes | PASS; not legal or human dependency sign-off |
| Hosted PostgreSQL / Memgraph | 236/236 live integration tests, zero failures or skips | PASS |
| Migrations | 22/22 applied on fresh database; 22/22 idempotent re-entry checks passed | PASS |
| Graph resilience | Memgraph outage/replay and canonical graph rebuild passed | PASS |
| Browser smoke | Workflow smoke checks passed | PASS for smoke only; not full WCAG acceptance |
| CodeQL | Workflow job passed | PASS |
| Lockfile/SBOM attestation | Signed exact-source supply-chain attestation passed | PASS for machine-generated evidence |
| Evidence consolidation | Exact-main candidate evidence passed | PASS |

### Artifact scope and qualifications

The canonical readiness archive is artifact #15582007772. It binds to the mainline source above and reports a clean source tree and clean EnginEx submodule at `d99e021f55664f006b5e65b4a58202f9c7bc4f4b`.

The package-lock SHA-256 is `2080a3b11b5cfac93beb49ddabe76b62b9f644857a431544da671b20c87222b4`. CycloneDX 1.5 SBOM has 200 components / 201 dependency records. Node 22/24 SBOM component/dependency parity was verified; different file hashes are expected because generated CycloneDX serial UUIDs differ.

The readiness artifact’s service-less integration snapshot reports one pass and 58 skips (PARTIAL). The separate hosted PostgreSQL/Memgraph workflow passed 236/236 with zero skips (PASS). These are different evidence scopes and must not be conflated.

## 3. Release-gate matrix

### 3.1 Partial gates

| Gate | Status | Remaining requirement |
|---|---|---|
| Reviewed dependency lockfile | PARTIAL | Clean install/audit evidence exists, but named human dependency review remains open under issue #23. |
| Service-less integration snapshot | PARTIAL | 58 tests intentionally skip when external services are absent. Hosted live service evidence passes separately. |

### 3.2 Missing evidence — 14 gates

| Gate | Required evidence |
|---|---|
| Tenant/site isolation review | Independent review on an exact clean revision, issue #14. |
| Identity-provider E2E | OIDC, SAML, email delivery and MFA recovery with supported providers. |
| ClamAV / malicious file corpus | Live scanning, malicious corpus and legacy-asset quarantine proof. |
| Live cloud providers | S3, GCS, Azure and S3-compatible credentials, operational tests and least privilege. |
| Stripe live lifecycle | Webhook replay, ambiguous provider outcome recovery and inventory lifecycle. |
| Browser accessibility | Representative Playwright editor journeys and formal WCAG acceptance; smoke alone is insufficient. |
| Commerce parity | Tax, shipping, coupons, refunds, fulfilment, downloads and subscriptions. |
| Community parity | Group privacy, spam/abuse, search, export/deletion and forum acceptance. |
| Plugin container isolation | Signed plugin pipeline and adversarial isolation qualification. |
| Dependency/SBOM/security human review | Named review of dependency findings, license obligations, SBOM/provenance and scanner findings. |
| Load / backup / restore | Load and soak, fault injection, backup/restore and recovery drills, issue #24. |
| Independent platform security | Independent assessment and severe-finding remediation, issue #25. |
| Operations / release approval | Runbooks, secrets/rollback plan, monitoring, named release owner and approval, issue #26. |
| Production observability | Approved OTLP backend, governance, service ownership and delivery evidence. |

Evidence must match its declared scope and exact revision and be reviewed by an accountable owner. Implementation, a local test, maintainer report or smoke test alone does not satisfy a formal gate.

## 4. F1.93 — transaction-bound page inventory authorization

### 4.1 Finding and reproduction

Two authenticated page inventory endpoints performed a preflight site-capability check and then selected tenant content separately, outside the transaction that held the authorization check:

- `GET /api/v1/pages`: full `content:read` or author-scoped `content:read:own`.
- `GET /api/v1/pages/drafts`: full `content:read`.

A role capability could be revoked between the preflight check and the data query. The in-flight request could therefore return page rows after the capability had been removed.

The shared PostgreSQL barrier regression reproduced both routes before the fix on commit `c952369a17813a80aff5d68353966ee7fd1f924f`, in [workflow #1789](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46845116440). The test pauses after preflight authorization, revokes the role capability in a concurrent transaction, resumes the request, and verifies that the route cannot return rows before revocation commits. Both routes returned HTTP 200 with data in the pre-fix race window.

### 4.2 Implementation and reusable patterns

Branch: `security/f1-93-page-inventory-read-auth-2026-12-02`.

Commits:
- `c952369a` — regression tests for page inventory authorization/revocation races.
- `d30e97c1` — transaction-bound authorization and inventory reads.
- `45f6ca9` — corrected generated inventory source anchors and artifacts after the signature change.

Implementation:
1. `packages/community/src/workflows.js` factors the effective capability predicate into `authorizationHasCapability` and exports `getContentReadScopeInTransaction`. It reuses the existing site-first authorization lock/resolution flow rather than duplicating role-resolution SQL or introducing another locking scheme.
2. The transaction resolver preserves multi-role semantics: full `content:read`, `site:manage` or wildcard access takes precedence; otherwise `content:read:own` remains author-filtered; no qualifying capability returns 403.
3. `apps/api/src/server.js` keeps early preflight denial, then rechecks authorization inside `withTransaction` and performs the inventory SELECT through the same transaction queryable.
4. `packages/db/src/postgres-store.js` adds an optional `queryable` parameter to `listContent`, defaulting to the existing `pool`, preserving existing callers.
5. Both page list and drafts list use transaction-bound authorization. Existing response fields, filters, pagination, ownership predicates, error codes and public API contract remain unchanged.
6. Non-PostgreSQL injected stores retain their prior adapter fallback. This preserves tests/adapters; it is not represented as equivalent to PostgreSQL transaction isolation.

No migration/schema change, dependency, package/lockfile or public API contract change was introduced.

### 4.3 Local and hosted validation

| Validation | Result |
|---|---|
| Pre-fix live PostgreSQL regression | Both affected routes reproduced in workflow #1789 |
| Full local Node suite on Windows / Node 26.12.1 | 1,169 passed, 0 failed, 3 platform-conditional skips |
| Focused API/route tests | 36 passed; DB integration skipped locally without `DATABASE_URL` |
| Tenant inventory generation | 28 route families, 80 declared patterns, 22 source files, 61 test files |
| Inventory freshness/boundary tests | 2/2 passed after the source-anchor refresh |
| JavaScript syntax checks | Passed for server, workflows, store and new integration test |
| Local database barrier test | Not run: local machine has no `DATABASE_URL`; hosted CI is authoritative |

Local Node 26 results are supplemental; they do not replace the required Node 22/24 hosted matrix.

### 4.4 Exact-head CI correction

[Workflow #1790](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46846602185), triggered on implementation commit `d30e97c1`, reported:
- CodeQL: PASS.
- Browser smoke: PASS.
- Node 22 and Node 24: each 1,171/1,172 passed; the single failure was the generated tenant-inventory freshness assertion because the catalog still referenced the previous `listContent` signature.
- PostgreSQL/Memgraph job: cancelled after the required matrix failed, so no post-fix hosted database result was produced.
- Attestation: skipped due to the failed prerequisite matrix.

The stale source anchor was corrected in the canonical catalog and generated outputs in commit `45f6ca9`; the inventory generator and its two freshness/boundary tests then passed locally. Exact-head workflows [#1791](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46847520943) and [#1792](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46847827197) then passed Node 22/24, browser smoke and CodeQL, but both failed in the PostgreSQL/Memgraph job when the live integration runner timed out (`spawnSync ... node ETIMEDOUT`) while executing the new page-inventory integration file. Captured output confirms the page-list revocation subtest passed, but the complete drafts/own-only file results were not produced. Review found the own-only test was accidentally nested inside the drafts test callback; the test structure has now been corrected so the three scenarios are sibling subtests. The exact-head live database result remains unverified until the corrected test completes in hosted CI. **Workflows #1790–#1792 are not green F1.93 validation.**

### 4.5 Architecture, performance and fallback review

- **Reuse/deduplication:** one shared capability predicate and transaction-scoped scope resolver; existing site-first authorization lock sequence remains authoritative.
- **Consistency:** list query and definitive authorization check share the same PostgreSQL transaction queryable.
- **Fallback:** `listContent` retains the pool default; injected non-PostgreSQL stores keep the legacy adapter path.
- **Performance:** preflight early denial remains, with an additional definitive authorization query inside the read transaction. No performance benchmark is claimed. Measure query latency and lock contention as part of issue #24 load/soak work.
- **Compatibility:** no schema, migration, response shape, public route, dependency or version changes.

## 5. GitHub tracking and independent review

- [Issue #383 — F1.93 page inventory transaction-scoped authorization](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/383) tracks the finding and acceptance criteria.
- [PR #384 — serialize page inventory reads with authorization](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/384) is open for review and carries implementation and inventory updates. Exact-head hosted validation and reviewer approval remain pending.
- Parent [issue #124](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/124) remains open for maintainer-led tenant isolation hardening.
- Independent tenant review [#14](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/14) and independent platform security assessment [#25](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/25) remain open / not performed. F1.93 does not close either.
- Dependency/license review #23, resilience/load/restore #24, operations/release approval #26, provider/product scope #13 and governance/funding #32 remain separate obligations. Scanner follow-ups #234/#235/#277 are also separate.

## 6. Other material risks

### Dependency, SBOM and licensing

Issue #23 remains PARTIAL. The 20 November Aikido summary reports four aggregate dependency findings (three medium, one low) but does not include individual package/advisory records; separate SAST and secret-history findings also require source records. Obtain and reconcile the individual findings to the reviewed dependency graph.

The SBOM includes 15 GPL/LGPL-bearing components, including required EnginEx and optional Sharp/libvips platform packages. Bundled notices, nested SBOM component scope and actual distribution obligations require a qualified human license/distribution reviewer. Zero npm advisories is not legal sign-off.

A dedupe dry-run proposed four transitive moves and two removals; it was not applied. Multiple direct dependencies have newer registry candidates, including a major Google Cloud Storage candidate. Do not refresh the lockfile, dedupe or take a major upgrade without a compatibility-reviewed dependency PR.

### Operations and product scope

Load/soak, fault injection, backup/restore, identity provider E2E, anti-malware corpus, container isolation, WCAG acceptance and production observability are not proven by unit tests or green exact-main CI. Named owners and sign-offs remain outstanding. No external assessment spend or engagement is authorized by this report.

### Branch governance

Main was reported protected, but required status-check enforcement was off and no required-check contexts were configured. Treat this as a governance gap for owner review; do not alter branch protection as part of F1.93 without approval.

## 7. Recommended next development sequence

1. **Finish F1.93 validation:** pass Node 22.23.4 and 24.22.1, hosted PostgreSQL/Memgraph (zero skips), browser smoke, CodeQL, SBOM/attestation and exact-source evidence consolidation on the same final PR head. Confirm full-read, own-only, drafts denial and revocation barrier controls.
2. **Merge only after review:** retain #383 and #124 traceability; update this report with merge SHA and exact-main run after any merge.
3. **Continue source-backed read-path review:** use the generated 28-family tenant inventory to inspect remaining community, library/media, cloud and content list/count/search/export/cached reads for transaction/auth boundaries. Add only reproducible, evidence-backed issues; reuse shared site-first helpers and barrier harness.
4. **Close independent security obligations separately:** schedule #14 and #25 with qualified independent reviewers; maintainer tests do not substitute.
5. **Resolve dependency and resilience gates:** complete #23 with individual scanner records and qualified license review; complete measured load/soak/backup/restore under #24.
6. **Complete product and operations approvals:** provider scope #13, release operations #26, governance/funding #32, identity/cloud/Stripe/ClamAV/plugin and accessibility evidence.

## 8. SemVer and release controls

- Package version remains `0.6.2`; no SemVer increment is justified by this unreleased feature branch work.
- No migration/schema change was introduced; no migration version increment is required.
- No Git tag, GitHub Release, package publication, deployment or production promotion was created or authorized.
- `docs/RELEASE-GATE.md` remains a historical 0.5.1 gate; do not rewrite it as though it were the current 0.6.2 gate. This report, `docs/RELEASE_READINESS.md` and `docs/RELEASE-EVIDENCE.md` are the current status surfaces.

## 9. Final decision

**NO-GO / NOT_PRODUCTION_CERTIFIED.** Mainline #1788 is CI-green with strong automated evidence, but 14 missing-evidence and two partial gates remain. F1.93 is a confirmed maintainer finding with implementation and generated inventory correction in PR #384 (open for review). Exact-head post-fix hosted validation and reviewer approval are still mandatory. Do not release, tag, publish, deploy or promote to production until the formal readiness evidence and accountable approvals are complete.
