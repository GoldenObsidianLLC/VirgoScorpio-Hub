# Issue #124 — Site-scoped media inventory read authorization review

**Date:** 1 December 2026
**Disposition:** one bounded authorization-read gap corrected in an unmerged candidate; current public-byte readers reviewed without a separate stale-preflight finding.
**Candidate branch:** security/f1-public-asset-read-auth-2026-12-01
**Candidate base:** 889860dcf89a881de5c5fe4a62a31dc2428b0950

## Mainline and assurance boundary

PR #367 is merged at 889860dcf89a881de5c5fe4a62a31dc2428b0950. Its exact-main workflow [#46702680278](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46702680278) passed 7/7 jobs, including 235/235 live PostgreSQL/Memgraph tests with zero skips, 22/22 fresh migrations, 22/22 idempotent re-entry checks, Node 22/24, browser/accessibility, CodeQL, signed lockfile/SBOM attestation and evidence consolidation. The canonical readiness artifact [#15515329131](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46702680278/artifacts/15515329131) remains 8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN; readyForProduction=false; NOT_PRODUCTION_CERTIFIED / NO-GO.

Issue #124 remains OPEN. This maintainer review is not an independent security assessment and does not claim exhaustive route coverage. Independent reviews #14/#25 remain OPEN / NOT PERFORMED; qualified dependency/license review #23 remains OPEN / PARTIAL; #13, #24, #26, #32 and #234/#235/#277 remain separate obligations. Package 0.6.2 remains private/unreleased; no version, SemVer, publication, deployment or production-promotion change is authorized.

## Public byte-delivery review

The inspected public readers are:

- GET /library/public/:assetId via libraryStore.readPublic.
- GET /library/public/:assetId/variants/:variantKey via libraryStore.readPublicVariant.
- GET /media/:assetId via mediaStore.readPublic (local and S3 adapters).

The library asset query includes the current is_public=true, active-status and non-deleted predicates. The variant query joins its parent asset and includes current publication/status/deletion predicates plus v.source_version=a.version. The local and S3 media readers each select the media row with publicly_accessible=true. In each case, the visibility predicate is part of the same SQL statement that selects the storage key; code then reads the object/file and validates the stored metadata. I found no separate request-time capability preflight followed by an independent public metadata query in these readers. Accordingly, no change was made to these public delivery paths in this tranche. They remain separate from authenticated site-scoped management APIs.

## Concrete gap: authenticated media inventory

GET /api/v1/media previously resolved the site and called requireCapability(actor, siteId, media:manage), then called mediaStore.list through the store pool. A concurrent role-capability revocation could therefore commit after the preflight but before the inventory query. Unlike public delivery, the protected read was not itself serialized with the current membership/role state.

The candidate closes that gap using the existing transaction primitives and lock order:

1. Preserve the existing site-context resolution and route-level media:manage preflight.
2. Open a short PostgreSQL transaction and call assertSiteCapabilityInTransaction with the existing transaction authorization context.
3. Execute the site-scoped mediaStore.list query using that same transaction client.
4. Commit and return the existing { assets, requestId } response; no object-storage I/O occurs in this listing path.

Both packages/media/src/local-store.js and packages/media/src/s3-store.js accept an optional queryable parameter for list, defaulting to the original pool for existing callers. The API route supplies the transaction client. This preserves the adapter contract and adds no new authorization abstraction.

## Regression coverage

- test/media-read-queryable.test.js checks both providers use the supplied transaction queryable without falling back to the independent pool, while also verifying omitted queryable retains pool-backed behavior.
- test/integration/tenant-library-media-isolation.integration.test.js adds a hosted PostgreSQL race with an active-member positive control. It pauses after the route preflight, commits a competing removal of media:manage, verifies the protected query waits on the role row, and requires a 403 with no assets response field.
- The generated tenant-isolation inventory was refreshed.

## Validation and limitations

- Focused provider queryable unit tests: 2/2 passed.
- Tenant-isolation inventory: 28 families, 80 declared route patterns, 22 source files and 61 referenced test files; generated freshness test passed.
- node --check passed for apps/api/src/server.js, both media store adapters, the new focused unit test and modified integration test.
- git diff --check passed.
- Full local serial top-level Node suite on Node.js 26.12.1: 1,167 passed / 1,170 total; 0 failed; 3 platform/environment-conditional skips. The newly added local/S3 queryable tests are included in this count; hosted PostgreSQL race coverage remains separate.
- The workstation does not have a configured PostgreSQL/Memgraph integration database. The new revocation race therefore requires exact-head hosted PR CI before merge.

## Scope

The candidate changes no database schema or migration, dependencies, lockfile, API response shape, package version or SemVer. It does not alter public asset/media byte routes. Merge remains conditional on exact-head CI, including the new PostgreSQL race. Mainline readiness and independent assurance classifications above remain unchanged.
