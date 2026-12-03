# F1.100 — Collaboration Sync Read Authorization Revocation

**Status:** PR #404 ready for review; implementation-bearing code commit passed exact-head push and PR CI; human review/approval pending
**Date:** 2 December 2026 (America/Chicago)  
**Parent:** [#124 — tenant-isolation security review](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/124)  
**Finding:** [#403 — bind collaboration sync reads to transactional edit authorization](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/403)

## Executive summary

A source-anchored review found a time-of-check/time-of-use gap in authenticated `GET /api/v1/pages/:pageId/collaboration/sync`. The route checked `content:edit` or `content:edit:own` before reading collaborative operation history in a separate store query. A concurrent capability revocation could commit after the preflight check while the request still returned the protected synchronization payload.

A deterministic hosted PostgreSQL characterization reproduced the disclosure on the pre-fix branch. The candidate implementation revalidates the capability and performs the draft lookup plus synchronization query using one short, site-first transaction queryable. It keeps `content:edit:own` constrained to the draft creator and commits before returning the response.

This increment is deliberately limited to the **GET synchronization read**. The adjacent POST collaboration-operation mutation path is not included and remains a separate review item.

## Reproduction evidence (pre-fix)

- Feature branch: `security/f1-100-collab-sync-read-revocation-2026-12-03`
- Pre-fix characterization commit: `7951a7f93cce3a5b67530613ae46d6ef7ba57a99`
- Exact push workflow: [#47036188181](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47036188181)
- The PostgreSQL barrier test passed **1/1 with zero skips** while intentionally asserting the pre-fix vulnerability.
- The complete hosted integration producer passed **254/254 tests across 43 serialized files, zero failures and zero skips**.

The fixture created a real PostgreSQL page draft and collaboration operation. It paused the authenticated HTTP request immediately after the successful `content:edit` preflight, removed the role capability in a second PostgreSQL transaction, resumed the request while the revocation transaction held the role lock, and observed HTTP 200 containing the protected operation before the revocation committed. This demonstrates that the original synchronization query did not wait for or revalidate the role capability.

The local workstation has no disposable `DATABASE_URL`; local execution of this PostgreSQL integration fixture is therefore conditional and is not counted as a pass. The hosted PostgreSQL run supplies the pre-fix characterization evidence.

## Candidate implementation

### Authorization and data-access boundary

1. Reuse the existing site-first authorization lock helper. A shared `getContentCapabilityScopeInTransaction` implementation now supplies the existing read-scope helper and the new edit-scope helper, avoiding a second lock-order implementation.
2. Revalidate `content:edit` or `content:edit:own` inside the transaction immediately before protected reads.
3. Read the selected draft with the same transaction queryable, verify it remains a page draft, and enforce creator ownership whenever the resolved capability is own-only.
4. Pass that same queryable into `getCollaborationSync`, covering the synchronization snapshot and operation-history query before the transaction commits.
5. Keep the database transaction short and database-only. No provider, network, browser, object-storage, or realtime publication work is added to the lock scope.
6. Preserve native store compatibility by adding an optional `queryable = pool` parameter to `getCollaborationSync`. Existing callers retain their prior behavior.
7. Preserve injected non-production store fallback behavior. Production fails closed with a service-unavailable response when transaction-bound authorization/read support is not available.

### Compatibility and scope

- Existing authentication, route, query parameters, response structure, draft-only rule, page-type check, error namespace, and sequence validation remain in place.
- Site-wide `content:edit` continues to sync.
- `content:edit:own` continues to sync only the actor's own draft; another creator's draft is denied before operation history is read.
- The initial preflight remains for established response behavior; the transaction-bound authorization is the definitive gate for the protected data read.
- No schema, migration, dependency, lockfile, endpoint, protocol, package API, or package version change is intended.
- Package `0.6.2` remains private and unreleased. No SemVer bump, tag, publication, deployment, or production promotion is authorized.

## Validation status

### Completed locally

- `node --check` passed for `apps/api/src/server.js`, `packages/community/src/workflows.js`, `packages/db/src/postgres-store.js`, and the new integration test.
- Focused collaboration/community suite: **46 passed, 0 failed, 1 conditional PostgreSQL skip**.
- `node scripts/verify.js`: **241 required paths passed; 327 JavaScript files syntax-checked**.
- `node scripts/generate-tenant-isolation-route-inventory.js --check` passed: 28 families, 80 route patterns, 22 source files and 66 referenced test files. Source SHA-256: `22526e123b36fe48c15d1355c006358e4666b2864d0cbb42b426b381c7a3e843`; test SHA-256: `fd219d299515648d10c4818b2ea0fa690b12c00b56e83b4ed66a7384abf3274b`.
- `git diff --check` passed.
- Full serial unit suite after inventory regeneration: **1,177 passed, 0 failed, 3 platform-conditional skips (1,180 total)**. The earlier inventory-staleness failure is resolved.

### Post-fix hosted exact-head evidence

Exact pushed head `3c6d360e83933bd90f425d8a79ea189e8a3e36e3` passed [workflow #47041687654](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47041687654): Node 22.23.4 and 24.22.1 unit/security/dependency jobs, PostgreSQL/Memgraph integration, browser/accessibility smoke, CodeQL, and candidate evidence consolidation all succeeded. Hosted integration passed **258/258 across 43 serialized files with zero skips**; the F1.100 collaboration-sync regression passed **5/5, zero skips**. Browser editor smoke passed 9/9; this is not full WCAG/screen-reader accessibility acceptance. npm audit reported zero vulnerabilities in both Node jobs. Fresh-database migration and idempotency verification passed. The branch attestation job was skipped by non-mainline policy; signed exact-main attestation remains a post-merge gate.

The hosted F1.100 regression confirms the revoked request returns 403 without exposing a collaboration operation payload and prevents the protected collaboration-history query after revocation. Authorized site-wide and creator-only controls confirm the draft and operation-history reads use the same transaction queryable; foreign-owner access is denied.

### PR and current validation state

Implementation is ready for review in [PR #404](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/404), linked to issue #403. The implementation-bearing code commit was `fb3ecac53109df0b12a1e332e38553cf55d08e3c`; the final follow-on repository update is documentation-only.

Exact-head push [workflow #47044774995](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47044774995) and PR-context [workflow #47044780882](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47044780882) both completed successfully for the implementation-bearing code head. All applicable Node 22.23.4 / 24.22.1 unit/security/dependency, PostgreSQL/Memgraph, CodeQL, browser editor smoke and candidate evidence-consolidation jobs passed. Each Node runtime passed **1,180/1,180 tests with zero failures and zero skips**; npm audit reported zero vulnerabilities in both. Hosted integration passed **258/258 across 43 serialized files, zero skips**; F1.100 regression passed **5/5 with zero skips**. Browser editor smoke passed **9/9**; this is not full WCAG or screen-reader acceptance.

The branch attestation job was skipped by non-mainline policy; signed exact-main attestation remains a post-merge gate.

- Human review/approval and repository branch protections remain the merge gate; no merge has occurred.
- Keep POST collaboration-operation mutation, broader realtime authorization and independent tenant/platform assessment as separate review obligations.

## Explicit coverage limits and assurance boundary

The F1.100 regression protects the **GET collaboration sync** read path only. It does not assert that POST operation append/rebase/mutation is transaction-bound to `content:edit` revalidation. That write boundary must be reviewed independently before any broader collaboration authorization claim. Existing realtime/WebSocket membership rechecks, cross-instance delivery, reconnect/replay, and broader tenant isolation remain separate review concerns.

The inventory and tests are maintainer engineering evidence. They are not independent security approval, a complete tenant-isolation assessment, or production certification. Independent tenant review #14 and platform security assessment #25 remain **OPEN / NOT PERFORMED**; dependency/license review #23 remains **OPEN / PARTIAL**. Parent #124 stays open.

Production remains **NO-GO / NOT_PRODUCTION_CERTIFIED**. This work does not waive any release, operational, provider, governance, or independent-review gate.
