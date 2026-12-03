# F1.99 — Saved-page AI context read-revocation development report

**Date:** 3 December 2026
**Issue:** [#401](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/401)
**Parent tracker:** #124
**Branch:** `security/f1-99-ai-context-read-revocation-2026-12-03`
**Base SHA:** `a1b5c49c44d85256ad78bbf23f48cad28fe55ae0`
**Status:** Implementation candidate prepared; exact-head post-fix hosted acceptance pending.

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
- `node scripts/generate-tenant-isolation-route-inventory.js --check`: current before the final catalog/test-reference extension; the catalog was then updated and regeneration completed again (28 families, 80 declared route patterns, 22 source files, 67 referenced test files).
- Modified API and integration test passed `node --check`; `git diff --check` passed.
- The workstation has no configured `DATABASE_URL`; its local run of the dedicated integration file is conditionally skipped. The hosted database run on the new exact implementation SHA is therefore a mandatory acceptance gate, not inferred from the pre-fix result.

## Documentation and inventory

- [F1.99 design](../superpowers/specs/2026-12-03-f1-99-saved-page-ai-context-read-revocation-design.md)
- [F1.99 implementation plan](../superpowers/plans/2026-12-03-f1-99-saved-page-ai-context-read-revocation.md)
- [Tenant-isolation route capability map](../security/TENANT-ISOLATION-ROUTE-CAPABILITY-MAP-2026-11-14.md)
- [Tenant-isolation inventory catalog](../security/tenant-isolation-route-inventory.catalog.json)

The refreshed inventory contains 28 families, 80 route patterns, 22 source files and 67 referenced test files. It is a maintainer-generated navigation aid, not proof of exhaustive route discovery or independent coverage.

## Merge and release boundary

Issue #401 remains open; the fix candidate is not yet accepted until exact-head hosted post-fix CI passes and a human review is recorded. Parent #124 remains open. Independent tenant review #14 and platform security assessment #25 remain NOT PERFORMED; this targeted maintainer work does not replace them.

PR #400 / F1.98 / #399 remains a separate open review item. No SemVer increment, package version change, release, tag, publication, deployment or production promotion is authorized. Package 0.6.2 remains private/unreleased, and the exact-main production posture remains NOT_PRODUCTION_CERTIFIED / NO-GO.
