# F1.95 — Custom Content-Type Read Authorization Race

**Assessment date:** 2 December 2026 (America/Chicago)
**Repository:** GoldenObsidianLLC/VirgoScorpio-Hub
**Package:** `virgoscorpio-hub@0.6.2` (private / unreleased)
**Tracking:** [Issue #388](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/388), closed by [PR #389](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/389), under parent [#124](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/124)
**Merge commit:** `f11982dd2b76fe7836971a21d19b87d1d2399ca9`

> **Status: MERGED.** The pre-fix PostgreSQL race was reproduced; the transaction-bound remediation passed exact-head hosted CI and required GitHub Advanced Security CodeQL; PR #389 merged and the post-merge mainline workflow passed 7/7 jobs. This maintainer-led fix does not satisfy independent assurance #14 or #25 and does not change the production NO-GO disposition.

## 1. Finding and reproduction

The custom content-type route family was extracted into `apps/api/src/content-type-routes.js`. Its authenticated GET handlers originally resolved content-read scope before issuing the protected definition or record SELECTs:

- `GET /api/v1/content-types` — site-scoped registry definitions.
- `GET /api/v1/content-types/:slug/records` — custom record inventory.
- `GET /api/v1/content-types/:slug/records/:id` — custom record detail, including owner-scoped lookup.

A role-capability revocation could commit between the preflight check and the later SELECTs, allowing an in-flight request to serve data using stale authorization.

Pre-fix candidate `2692d11c3712667481a984a63ad250be8b75018e` was tested in [workflow #46865840134](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46865840134). All five PostgreSQL barrier scenarios reproduced the stale-read behavior: the HTTP 200 protected response arrived while the independent role-revocation transaction was still open, instead of waiting for it and returning 403.

| Route / authorization scope | Pre-fix result |
|---|---|
| Registry — `content:read` | Reproduced |
| Record list — `content:read` | Reproduced |
| Record detail — `content:read` | Reproduced |
| Record list — `content:read:own` | Reproduced |
| Record detail — `content:read:own` | Reproduced |

This is a hosted database reproduction, not a hypothetical source-only finding.

## 2. Remediation

The implementation reuses F1.93/F1.94's existing `getContentReadScopeInTransaction` helper and the established site-first site → account/membership/role lock ordering. The existing early preflight denial remains for inexpensive rejection, but it is no longer the final authorization decision on the native PostgreSQL path.

- The API composition layer provides the shared transaction-time content-read callback to the extracted content-type handler.
- Registry GET revalidates the effective content-read scope and performs its site-scoped definition SELECT through the same transaction queryable.
- Record-list GET revalidates scope, loads the selected Git/admin definition, enforces the definition's `read` capability, and performs the record inventory SELECT on the same queryable.
- Record-detail GET performs the same transaction-bound scope/definition checks and calls the full-read or owner-scoped store method using that queryable.
- `getContentTypeDefinition` accepts an optional queryable while preserving its pool default.
- PostgreSQL `getByIdForOwner` accepts an optional queryable while retaining its pool-backed default.
- The native PostgreSQL adapter's explicit `supportsTransactionQueryables` capability controls the transactional path. Injected stores without that capability retain their established preflight/fallback contract.
- Owner-only filtering remains at the SQL/store boundary and is checked again against the transaction-time scope.

No duplicate authorization SQL or new lock order was introduced. The generated tenant-isolation inventory and capability map reference the F1.95 hosted race test and updated owner-read queryable signature.

## 3. Regression coverage

Hosted PostgreSQL integration file: `test/integration/tenant-content-type-read-authorization.integration.test.js`.

It uses the shared `assertCapabilityRevocationBlocksRead` barrier helper and a separate transaction that revokes the capability while the request is paused after its request-time preflight. After the request resumes, the protected read waits on the same role row, observes the committed revocation, returns 403 and omits the protected response field.

Positive controls prove that full-read access remains available, own-only record lists exclude other authors, and own-only detail uses the owner-filtered store method. Additional unit coverage checks transaction-queryable propagation for registry/list/own-only detail, the PostgreSQL owner store's optional queryable, and unchanged pool defaults.

## 4. Local and hosted validation

Local Windows workstation validation (Node.js 26.12.1):

- `node --test test/content-type-routes.test.js test/content-owner-store.test.js`: **44/44 passed**, zero failures/skips.
- `node --test test/api.test.js`: **31/31 passed**, zero failures/skips.
- `node scripts/verify.js`: passed 241 required paths and syntax-checked 325 JavaScript files.
- Tenant-isolation inventory generation: 28 families, 80 declared route patterns, 22 source files, 62 test-file references.
- Inventory freshness, `node --check` on changed route/server/store modules, and `git diff --check` passed.
- Local PostgreSQL credentials/services were unavailable; hosted CI is authoritative for the live race evidence.

Exact-head PR workflow [#46948738144](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46948738144) passed Node 22/24, hosted PostgreSQL/Memgraph, browser smoke, CodeQL workflow analysis and revision-bound evidence consolidation. The separate required GitHub Advanced Security `CodeQL` check #143705749961 passed on the exact PR head. CodeQL 2.27.6 used 103 rules and reported zero findings.

A later full candidate workflow [#46950497968, attempt 3](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46950497968) passed the Node 22/24 suites, hosted PostgreSQL/Memgraph, browser smoke, CodeQL and revision-bound evidence consolidation on head `afa994826e47cc556011371148f8dc97b77aa457`. The initial attempt had been canceled; an attempted failed-jobs-only rerun mixed producer attempts and was correctly rejected by the evidence aggregator. A full attempt regenerated the producer manifests consistently and passed. No checks or evidence gates were bypassed.

After merge, exact-main [workflow #1813 / run 46957513382](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46957513382) passed all 7/7 jobs on merge commit `f11982dd2b76fe7836971a21d19b87d1d2399ca9`:

| Validation | Result |
|---|---|
| Node 22.23.4 | 1,177/1,177 Hub; 94/94 EnginEx; zero failures/skips |
| Node 24.22.1 | 1,177/1,177 Hub; 94/94 EnginEx; zero failures/skips |
| npm full / production audits | Zero vulnerabilities reported on both runtimes |
| Hosted PostgreSQL/Memgraph | 250/250 live integration tests, zero failures/skips |
| Fresh/idempotent migrations | 22/22 applied; 22/22 skipped on second pass |
| Browser smoke | PASS (smoke only) |
| CodeQL | PASS |
| Signed lockfile/SBOM attestation | PASS |
| Exact-source evidence consolidation | PASS |

## 5. Merge, compatibility and scope

PR [#389](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/389) merged normally on 2 December 2026 at `f11982dd2b76fe7836971a21d19b87d1d2399ca9`. Issue #388 is CLOSED / completed. The parent issue #124 remains OPEN.

No schema/migration, dependency, lockfile, package-version, public API or response-contract change was introduced. Existing 403/404 behavior, per-content-type read capability checks, tenant site predicates, owner-only filtering and injected-store fallback remain in place.

This is maintainer-led evidence. It does not satisfy independent tenant/site review #14 or platform assessment #25, and it does not claim exhaustive coverage of all tenant-scoped reads.

## 6. Acceptance and release boundary

- [x] Pre-fix PostgreSQL revocation race reproduced for all five affected route/scope scenarios.
- [x] Post-fix transaction-bound authorization and protected reads passed hosted PostgreSQL coverage.
- [x] Positive controls, tenant/actor filtering, access/denial behavior and adapter/store compatibility passed.
- [x] Store queryables preserve pool-backed defaults and injected-store compatibility.
- [x] Exact-head Node 22/24, hosted PostgreSQL/Memgraph, browser smoke and CodeQL passed.
- [x] Required separate GHAS CodeQL status passed.
- [x] Revision-bound candidate evidence aggregation passed on a consistent run attempt.
- [x] PR #389 merged and exact-main 7/7 CI / attestation / evidence finalization passed.
- [ ] Independent tenant/site assessment #14.
- [ ] Independent platform security assessment #25.

Package `0.6.2` remains private/unreleased. No SemVer increment, migration version, tag, GitHub Release, publication, deployment or production promotion is proposed. The formal release decision remains **NO-GO / NOT_PRODUCTION_CERTIFIED** with 14 missing-evidence gates and two partial gates.
