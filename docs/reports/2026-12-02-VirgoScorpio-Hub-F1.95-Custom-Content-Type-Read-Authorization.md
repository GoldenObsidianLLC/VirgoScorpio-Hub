# F1.95 — Custom Content-Type Read Authorization Race

**Assessment date:** 2 December 2026 (America/Chicago)
**Repository:** GoldenObsidianLLC/VirgoScorpio-Hub
**Package:** `virgoscorpio-hub@0.6.2` (private / unreleased)
**Tracking:** [Issue #388](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/388) under parent [#124](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/124)
**Candidate branch:** `security/f1-95-content-type-read-auth-2026-12-02`

> **Candidate status:** The pre-fix PostgreSQL race is reproduced and the bounded transaction-bound remediation is implemented. Local unit/API/artifact checks pass. Post-fix hosted PostgreSQL/Memgraph CI is still required; this is not yet merge- or release-certified.

## 1. Finding and reproduction

The custom content-type route family was extracted into `apps/api/src/content-type-routes.js`. Unlike the F1.93/F1.94 page routes, its authenticated GET handlers still resolved content-read scope before issuing the protected definition or record SELECTs:

- `GET /api/v1/content-types` — site-scoped registry definitions.
- `GET /api/v1/content-types/:slug/records` — custom record inventory.
- `GET /api/v1/content-types/:slug/records/:id` — custom record detail, including owner-scoped lookup.

The early check was therefore vulnerable to role-capability revocation committing before the later SELECTs.

Pre-fix candidate `2692d11c3712667481a984a63ad250be8b75018e` was tested in [workflow #46865840134](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46865840134). All five PostgreSQL barrier scenarios reproduced the stale-read behavior: the HTTP 200 protected response arrived while the independent role-revocation transaction was still open, instead of waiting for it and returning 403.

| Route / authorization scope | Pre-fix result |
|---|---|
| Registry — `content:read` | Reproduced |
| Record list — `content:read` | Reproduced |
| Record detail — `content:read` | Reproduced |
| Record list — `content:read:own` | Reproduced |
| Record detail — `content:read:own` | Reproduced |

This is hosted database reproduction, not a hypothetical source-only finding.

## 2. Remediation

The implementation reuses F1.93/F1.94's existing `getContentReadScopeInTransaction` helper and the established site-first site → account/membership/role lock ordering. The existing early preflight denial remains for inexpensive rejection, but is no longer the final authorization decision on the native PostgreSQL path.

- The API composition layer provides the shared transaction-time content-read callback to the extracted content-type handler.
- Registry GET revalidates the effective content-read scope and performs its site-scoped definition SELECT through the same transaction queryable.
- Record-list GET revalidates scope, loads the selected Git/admin definition, enforces the definition's `read` capability, and performs the record inventory SELECT on the same queryable.
- Record-detail GET performs the same transaction-bound scope/definition checks and calls the full-read or owner-scoped store method using that queryable.
- `getContentTypeDefinition` accepts an optional queryable while preserving its pool default.
- PostgreSQL `getByIdForOwner` now accepts an optional queryable while retaining its pool-backed default.
- The native PostgreSQL adapter's explicit `supportsTransactionQueryables` capability controls the transactional path. Injected stores without that capability retain their established preflight/fallback contract.
- Owner-only filtering remains at the SQL/store boundary and is checked again against the transaction-time scope.

No duplicate authorization SQL or new lock order was introduced. The generated tenant-isolation inventory and capability map now reference the F1.95 hosted race test and the updated owner-read queryable signature.

## 3. Regression coverage

New hosted PostgreSQL integration file: `test/integration/tenant-content-type-read-authorization.integration.test.js`.

It uses the shared `assertCapabilityRevocationBlocksRead` barrier helper and a separate transaction that revokes the capability while the request is paused after its request-time preflight. After the request resumes, the protected read must wait on the same role row, observe the committed revocation, return 403, and omit the protected response field.

The positive controls also prove that full-read access remains available, own-only record list excludes other authors, and own-only detail uses the owner-filtered store method.

Additional unit coverage checks transaction-queryable propagation for registry, list and own-only detail; the PostgreSQL owner store's optional queryable; and unchanged pool defaults.

## 4. Local validation

On the Windows development workstation (Node.js 26.12.1):

- `node --test test/content-type-routes.test.js test/content-owner-store.test.js`: **44/44 passed**, zero failures/skips.
- `node --test test/api.test.js`: **31/31 passed**, zero failures/skips.
- `node scripts/verify.js`: passed 241 required paths and syntax-checked 325 JavaScript files.
- Tenant-isolation inventory generation: 28 families, 80 declared route patterns, 22 source files, 62 test-file references.
- Inventory freshness check passed after the catalog anchor correction.
- `node --check` passed for the changed route, server and store modules.
- `git diff --check` passed.

Local PostgreSQL credentials/services are not configured. The new live integration file is therefore conditionally skipped on the workstation; only hosted PostgreSQL/Memgraph CI can establish the required post-fix zero-skip race result.

## 5. Compatibility and scope

No schema/migration, dependency, lockfile, package-version, public API or response-contract change is intended. Existing 403/404 behavior, per-content-type read capability checks, tenant site predicates, owner-only filtering and injected-store fallback remain in place.

The work is maintainer-led evidence. It does not satisfy independent tenant/site review #14 or platform assessment #25, and it does not claim exhaustive coverage of all tenant-scoped reads. Parent issue #124 remains open.

## 6. Acceptance and release boundary

Before merge, require exact-head candidate CI to pass both Node 22/24 matrices, the full hosted PostgreSQL/Memgraph integration suite with zero skips (including all five F1.95 scenarios), browser smoke, CodeQL, dependency/security checks and evidence consolidation. Any failing or timed-out database result must be investigated; a local skip is not a substitute.

Package `0.6.2` remains private/unreleased. No SemVer increment, migration version, tag, GitHub Release, publication, deployment or production promotion is proposed. The formal release decision remains **NO-GO / NOT_PRODUCTION_CERTIFIED** with 14 missing-evidence gates and two partial gates at the last exact-main readiness archive.
