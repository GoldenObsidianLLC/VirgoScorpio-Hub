# F1.99 — Saved-page AI context read-revocation development report

**Date:** 3 December 2026
**Issue:** [#401](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/401)
**Parent tracker:** #124
**Branch:** `security/f1-99-ai-context-read-revocation-2026-12-03`
**Base SHA:** `a1b5c49c44d85256ad78bbf23f48cad28fe55ae0`
**Status:** Exact-head post-fix hosted validation passed on candidate SHA `7b5f21fcfc83a3a4dd9d5157f0b01df0917c8518`; PR #402 remains draft pending documentation-only final-head revalidation and human review.

## Finding and pre-fix reproduction

The saved-page AI page-draft flow accepted `contextContentIds`, checked `content:read` or `content:read:own` through the identity service, and fetched selected page rows in separate store calls. That left the authorization result and sensitive saved-page read outside one serialization boundary.

The deterministic two-connection hosted PostgreSQL characterization on the pre-fix branch established:
1. A member with `ai:use` and `content:read` passed the selected-page read authorization.
2. The test held the request immediately after the successful capability result.
3. A second connection locked the site and role, removed `content:read`, and committed.
4. The resumed request still returned HTTP 200 and passed the selected page's confidential text to the mock AI provider.
5. `ai:use` remained active, isolating the defect to the separate page-context read capability.

This is distinct from F1.98 / #399, which protects the `ai:use` generation-admission boundary.

Pre-fix hosted evidence: [push workflow #1858 / run 47029026595](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47029026595), candidate test SHA `1333182e77a6e2b3788e04518120d2867cdf138d`. The dedicated test passed 1/1 with zero skips, and the complete live PostgreSQL/Memgraph integration producer passed 254/254 tests across 43 serialized files with zero skips. Node 22/24, browser/accessibility, CodeQL and evidence consolidation passed; fresh/idempotent migrations passed 22/22 each. Real Redis outage/recovery, collaboration browser qualification, Memgraph outage/outbox replay and canonical graph rebuild also passed. The non-mainline lockfile/SBOM attestation job was skipped by branch-event policy.

## Fix candidate

`apps/api/src/server.js` now sends selected-page reads through `withTransaction(localPool, ...)` when the content store explicitly supports transaction queryables. Inside the same site-first transaction, it calls the existing `getContentReadScopeInTransaction` helper and chooses the native store read:
- Site-wide `content:read`: `store.getById({siteId,id,queryable})`.
- Owner-only `content:read:own`: `store.getByIdForOwner({siteId,id,actorId,queryable})`.

Explicit site, owner and page-type checks remain in place, along with the existing non-disclosing 404 behavior and confidential classification. The transaction closes before context assembly and provider/network activity. Non-production injected stores without transaction-queryable support retain their compatibility path; production fails closed with 503 rather than authorizing context from a stale preflight.

The acceptance regression now has three database-backed controls:
- Revoke `content:read` after the request-level preflight but before the definitive transaction read: expect 403, no selected-page store read and no provider call, while `ai:use` remains active.
- Keep site-wide `content:read` active: generation succeeds and the page query receives the transaction queryable.
- Grant only `content:read:own`: the actor's own page succeeds through owner-scoped queryable storage; another user's page returns the existing generic 404 and does not invoke the provider.

The native PostgreSQL store already accepted queryables in `getById` and `getByIdForOwner`; no schema, migration, dependency, lockfile or API contract change is needed.

## Local verification

- Focused AI/context/task/governance suite: 63 passed, zero failed/skipped.
- Full serial top-level unit suite on Node.js 26.12.1: 1,177 passed, 0 failed, 3 platform/environment-conditional skips (1,180 total).
- `node scripts/verify.js`: 241 required paths passed; 327 JavaScript files syntax-checked.
- `node scripts/generate-tenant-isolation-route-inventory.js --check`: passed after final catalog/test-reference extension (28 families, 80 declared route patterns, 22 source files, 67 referenced test files).
- Modified API and integration test passed `node --check`; `git diff --check` passed; 140 relative Markdown links checked with zero missing targets.
- The workstation has no configured `DATABASE_URL`; its local run of the dedicated integration file is conditionally skipped and is not counted as a pass. Hosted PostgreSQL exact-head runs provide the live acceptance.

## Documentation and inventory

- [F1.99 design](../superpowers/specs/2026-12-03-f1-99-saved-page-ai-context-read-revocation-design.md)
- [F1.99 implementation plan](../superpowers/plans/2026-12-03-f1-99-saved-page-ai-context-read-revocation.md)
- [Tenant-isolation route capability map](../security/TENANT-ISOLATION-ROUTE-CAPABILITY-MAP-2026-11-14.md)
- [Tenant-isolation inventory catalog](../security/tenant-isolation-route-inventory.catalog.json)

The refreshed inventory contains 28 families, 80 route patterns, 22 source files and 67 referenced test files. Source-tree SHA-256 is `8d7b82c861e6fe84fe8a4a05bdfb1bf7324062e4320d3b3bd272ae8265f74fd0`; referenced-test SHA-256 is `780fd28135f5bc1f3dac0abad1d7bf94cf4c7083c473c65741badc8552a61acc`. It is a maintainer-generated navigation aid, not proof of exhaustive route discovery or independent coverage.

## Merge and release boundary

Issue #401 remains open. Exact-head push [#1859 / run 47031448576](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47031448576) and PR [#1860 / run 47031852965](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47031852965) passed all applicable jobs on candidate SHA `7b5f21fcfc83a3a4dd9d5157f0b01df0917c8518`. The new hosted PostgreSQL integration test passed its revocation, active site-wide and owner-only/foreign-page controls (4/4 TAP assertions, zero skips); complete live producer passed 257/257 across 43 serialized files, zero skips. Node 22/24, browser/accessibility, CodeQL, migrations, real Redis/Memgraph recovery, graph rebuild and candidate evidence consolidation also passed. Branch-event lockfile/SBOM attestation was skipped by non-mainline policy. PR #402 remains draft while the documentation-only validation sync runs; human review is still required. Parent #124 remains open. Independent tenant review #14 and platform security assessment #25 remain NOT PERFORMED; this targeted maintainer work does not replace them.

PR #400 / F1.98 / #399 remains a separate open review item. No SemVer increment, package version change, release, tag, publication, deployment or production promotion is authorized. Package 0.6.2 remains private/unreleased, and the exact-main production posture remains NOT_PRODUCTION_CERTIFIED / NO-GO.
