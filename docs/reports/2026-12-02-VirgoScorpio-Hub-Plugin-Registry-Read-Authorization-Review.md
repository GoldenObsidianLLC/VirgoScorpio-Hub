# Plugin Registry Read Authorization Review — 2 December 2026

**Disposition:** bounded maintainer-led finding fixed and merged; no production certification.<br>
**Parent:** [#124 — tenant isolation and authorization](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/124) (remains OPEN).<br>
**Finding:** [#378 — serialize plugin registry listing with capability revocation](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/378) (CLOSED).<br>
**Fix:** [PR #379](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/379) (MERGED).<br>
**Verified main:** d1dcf408bfd61a3b50892562a45243817631e439.<br>
**Exact-main evidence:** [workflow #46821267504](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46821267504); [readiness artifact #15574839090](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46821267504/artifacts/15574839090).

## Scope and baseline

This review is a focused continuation of issue #124 against the then-current main revision 081efea7f2d4c241e76fbcf4a6e649c0c8b38feb. It examined authenticated plugin-registry listing authorization, the existing transaction-bound site-capability helper, and whether a concurrent site-role capability change could race the returned registry data. This is a bounded maintainer review; it is not an independent tenant/site assessment, a complete authorization audit, or production certification.

## Source-backed finding

The authenticated GET /api/v1/plugins path in apps/api/src/server.js performed a request-time plugins:read capability check and then queried plugin_installs through localPool.query. The query was already scoped by site_id; this finding was **not** an unfiltered cross-site SELECT. The problem was the missing transaction boundary between the successful authorization preflight and the data read.

The registry response includes plugin metadata and security-related state such as manifest content, provenance and signature-verification status, plus requested and approved capabilities. If a site role lost plugins:read after the preflight but before the pool-level SELECT completed, the handler could return the registry payload without serializing against that revocation. That creates a time-of-check/time-of-use authorization race.

## Deterministic reproduction

A test-only commit 296db8648be5102a7bc340d8067c195d28d84162 added a barrier regression to test/integration/tenant-plugin-registry-isolation.integration.test.js, reusing test/helpers/tenant-read-authorization.js and its assertCapabilityRevocationBlocksRead helper.

Hosted push workflow [#46820052412](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46820052412) ran the test against PostgreSQL before the runtime fix. The test paused after successful request-time authorization, revoked plugins:read in a separate transaction, and held that transaction open. The pre-fix handler returned HTTP 200 with the plugins response field before the revocation committed, while the barrier helper expected the read to block. This reproduced the race against the source path rather than relying on static inference.

## Fix merged

PR [#379](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/379) merged on 2 December 2026. Its runtime change uses the existing withTransaction and assertSiteCapabilityInTransaction helpers:

1. Acquire the transaction client through withTransaction(localPool, ...).
2. Revalidate plugins:read with assertSiteCapabilityInTransaction using that client and the current site/user context.
3. Execute the existing site-filtered plugin_installs SELECT on the same client, after authorization revalidation.

This reuses the repository established pattern rather than adding a parallel authorization abstraction. The existing SELECT projection, site_id predicate, ordering, limit/offset pagination, and response shape are preserved. A concurrent role update must now serialize on the authorization rows before the listing can proceed.

The hosted regression then passed on the fixed source:
- PR push workflow [#46820707755](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46820707755): successful.
- PR-context workflow [#46820756447](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46820756447): successful.
- In the hosted PostgreSQL/Memgraph suite, tenant-plugin-registry-isolation.integration.test.js passed 1/1 test with zero failures or skips. The broader live database suite passed 236/236 tests across 39 serialized files with zero skips.

The generated tenant-isolation route inventory and capability map were refreshed with the added regression: 28 route/flow families, 80 declared route patterns, 22 implementation source files, and 61 referenced test files.

## Exact-main validation after merge

The squash merge is d1dcf408bfd61a3b50892562a45243817631e439. Exact-main workflow [#46821267504](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46821267504) completed all 7/7 jobs successfully:

| Validation | Exact-main result |
|---|---|
| Node.js 22.23.4 Hub tests | 1,172/1,172 passed; zero failures/skips |
| Node.js 24.22.1 Hub tests | 1,172/1,172 passed; zero failures/skips |
| EnginEx tests | 94/94 passed per supported Node runtime |
| Full and production npm audit | Zero vulnerabilities across both supported runtimes |
| PostgreSQL/Memgraph live integration | 236/236 passed; zero failures/skips |
| Fresh migrations | 22/22 applied |
| Idempotent migration re-entry | 22/22 recognized as already applied |
| Browser/editor/accessibility | PASS |
| CodeQL | PASS |
| Lockfile/SBOM identity and signed supply-chain attestation | PASS |
| Exact-source evidence consolidation | PASS |

The canonical release-readiness archive [#15574839090](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46821267504/artifacts/15574839090) is bound to d1dcf408bfd61a3b50892562a45243817631e439:
- release-readiness.json SHA-256: e41379d4a3daaa2fccec2a2f8560c4d3b1e0b1edce9d0c66fe24eafcc03ab932
- release-readiness.md SHA-256: 95af1c16b15e0d01d450d4bda5c4e6a24ec22b3c94b032abb920934411150bd1
- readyForProduction=false; NOT_PRODUCTION_CERTIFIED
- 8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN

## Disposition and remaining limits

Issue #378 is closed by PR #379. Parent issue #124 remains open; continue only when another concrete current-main authorization invariant is established and captured in a deterministic regression. The new test and inventory improve evidence for this path but do not establish exhaustive coverage of all tenant-facing routes.

Independent tenant/site review #14 and platform security assessment #25 remain OPEN / NOT PERFORMED. Qualified human dependency/license review #23 remains OPEN / PARTIAL. Provider/product scope #13, resilience/load/fault/backup/restore #24, operations/release approval #26, governance/funding #32, and scanner follow-ups #234/#235/#277 remain distinct obligations.

No dependency, lockfile, API contract, schema, migration, or package-version change was part of PR #379. virgoscorpio-hub@0.6.2 remains private and unreleased. No SemVer increment, tag, GitHub Release, publication, deployment, production-data use, or production promotion is authorized.
