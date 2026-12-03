# F1.102 — WebSocket Collaboration Write Authorization Revocation

**Status:** PR #409 exact-head push and PR-context CI passed; ready for squash merge after final GitHub status/ruleset verification
**Date:** 3 December 2026 (America/Chicago)
**Parent:** [#124 — tenant-isolation security review](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/124)
**Finding:** [#408 — bind WebSocket collaboration writes to current edit authorization](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/408)
**Base:** `main` at `cf6398fc49534db155cc19a22fa1419c58f4b321`

## Executive summary

F1.102 addresses a distinct authorization/write TOCTOU in the WebSocket `document.operation` path. The gateway authenticated the connection and document subscription, checked the document grant, and awaited `hub.reauthorize`. It then called the PostgreSQL collaboration append without making the current `content:edit` / `content:edit:own` decision part of the append transaction.

A role capability could be revoked after the awaited hub reauthorization returned true but before the append completed. Authorization invalidation closed active subscriptions, but it could not retract the successful result already held by the in-flight WebSocket handler.

The candidate fix routes native WebSocket appends through a server-owned callback that revalidates edit scope and active session, locks/rereads the page, and calls the existing append store with the same transaction queryable. Realtime publication remains after commit.

F1.102 is separate from F1.100 (REST GET collaboration sync) and F1.101 (REST POST collaboration operation append).

## Reproduction evidence (pre-fix)

- Branch: `security/f1-102-websocket-write-authorization-2026-12-03`
- Pre-fix test commit: `866dd5f503679fd6144f91bd95c2c18dbc9933d6`
- Hosted push workflow: [#47185978473](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47185978473)
- Deterministic PostgreSQL race: **1/1 passed, zero skips**
- Full hosted PostgreSQL/Memgraph integration: **271/271 across 46 serialized files, zero skips**
- Node 22.23.4 and Node 24.22.1: **1,183/1,183 tests each, zero failures/skips**
- npm audit: zero vulnerabilities; browser editor/accessibility smoke 9/9; CodeQL and candidate evidence consolidation passed.
- The non-mainline dependency/SBOM attestation step was skipped by repository policy.

The characterization pauses after the hub has successfully reauthorized a real document subscription. It commits a PostgreSQL role-capability revocation, sends the production-equivalent principal/site authorization invalidation, and releases the in-flight WebSocket operation. Before the fix, the operation was durably appended and the post-commit publisher observed the new sequence after `content:edit` had been revoked.

## Candidate implementation

### Transaction-bound edit and session authorization

- Reuses the established `getContentEditScopeInTransaction` helper and site-first lock order; no new authorization framework is introduced.
- Retains the fast WebSocket connection/document checks and hub subscription reauthorization as preflight. The transaction-time result is definitive for native PostgreSQL appends.
- Locks and rereads the page through `store.getById({ siteId, id, queryable, forUpdate: true })`.
- Preserves page type, draft-state and creator-ownership rules for `content:edit:own`.
- Revalidates the authenticated session within the same transaction. `isSessionActive` now accepts an optional caller-owned queryable and holds a shared lock on the active `auth_sessions` row, serializing the append against logout/session revocation.
- Passes the same queryable to page read, session validation, and `store.applyCollaborationOperation`. The existing store-owned `withTransaction` default remains for other callers that omit a queryable.
- Production fails closed if transaction-bound content access is not available. Non-production injected-store fallback remains compatible.
- Commit completes before the WebSocket gateway publishes or sends the operation acknowledgement. Database locks are not held across fanout.

### Gateway compatibility

- `createWebSocketGateway` accepts an optional `applyDocumentOperation` callback.
- The API injects the transaction-bound callback for its native route path.
- Standalone/test gateway callers that do not supply the callback retain the existing direct-store behavior.
- Authorization denial closes the document subscription and returns the existing generic realtime-forbidden error frame. The WebSocket message shape is unchanged.

## Local verification

- Five changed JavaScript files passed `node --check`.
- Focused realtime/session suite: **62 passed, 0 failed, 1 expected local PostgreSQL skip** (63 total).
- Full serial top-level suite after regenerating the inventory: **1,181 passed, 0 failed, 3 platform-conditional skips** (1,184 total).
- Inventory generator and freshness test passed: **28 families, 80 route patterns, 25 source files, 72 referenced test files**.
- `git diff --check` passed during inventory refresh.

The dedicated PostgreSQL post-fix regression is not counted as a local pass: this workstation has no disposable `DATABASE_URL`, so that test is conditionally skipped locally. The pre-fix hosted test is proof of the race; a new exact-head hosted post-fix workflow must execute the regression with zero skips before merge.

## Post-fix regression controls in the candidate test

1. Site-wide `content:edit` can join a draft and append an operation.
2. `content:edit:own` can join and append to the actor's own draft.
3. An owner-only actor cannot join another user's draft.
4. A duplicate operation ID returns the existing idempotent acknowledgement without publishing another event or mutating the durable document again.
5. Page lock, active-session validation and append receive the same caller-owned transaction queryable.
6. The publisher observes committed database state.
7. When revocation commits during a paused hub reauthorization, the candidate returns the generic forbidden error, never calls the native append for the revoked operation, does not publish, and leaves page version/lock version, collaboration sequence, revisions, operation log and idempotency keys unchanged.

The pre/post characterization now lives in the same integration test so the regression asserts the desired denial behavior rather than the former vulnerable result.

## Inventory and documentation

The source-anchored tenant inventory was regenerated after the runtime changes. Current generated counts are 28 families / 80 route patterns / 25 source files / 72 referenced test files. The catalog includes F1.102 source anchors, tests, characterization status and explicit scope limits. The generated map remains a maintainer review aid, not proof of exhaustive tenant isolation.

README, ROADMAP and IMPLEMENTATION-ROADMAP current sections, this report, the F1.102 design and implementation plan are synchronized. Final documentation checks: seven current Markdown files, 139 relative links resolved, zero missing targets; `git diff --check` and inventory freshness passed.

## Exact-head hosted validation and PR gate

Final source head `0036de2283cc34aa3aa46358fb2c31c7de8098d3` passed [push workflow #47225675035](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47225675035) and [PR workflow #47225683920](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47225683920). Both runs completed all required jobs successfully; the non-mainline dependency/SBOM attestation job was skipped by repository policy and remains a post-merge exact-main requirement.

- Node.js 22.23.4: **1,184/1,184 unit/security tests, zero failures/skips**.
- Node.js 24.22.1: **1,184/1,184 unit/security tests, zero failures/skips**.
- Both npm audit scopes: **zero vulnerabilities**.
- Hosted PostgreSQL/Memgraph integration: **271/271 tests across 46 serialized files, zero skips**.
- F1.102 WebSocket transaction-time revocation regression: **1/1, zero skips**.
- Browser editor/accessibility smoke: **9/9**; PostgreSQL-backed collaboration browser qualification: **4/4**.
- CodeQL analysis and candidate CI evidence consolidation: **passed**.

The initial post-fix runs #47205679533/#47205692391 failed because the generated tenant inventory was stale and the regression expected a denial frame after realtime subscription invalidation had already closed the socket. The catalog/map were regenerated. The revised post-fix regression keeps the in-flight socket open so the definitive transaction-time authorization boundary is exercised directly; final exact-head hosted CI above confirms this corrected test passes.

PR #409 is open against `main`, marked ready for review and has no unresolved review threads. The repository ruleset requires zero approving reviews and the required CI checks are green. Merge only the validated head `0036de2283cc34aa3aa46358fb2c31c7de8098d3`; after merge, rerun exact-main CI, signed dependency/SBOM attestation and canonical release-readiness evidence.

## Explicit scope and assurance limits

F1.102 addresses WebSocket collaboration-operation append authorization. It does not establish full WebSocket snapshot/reconcile read safety, presence subscription semantics, all membership revocation modes, reconnect/replay behavior or cross-instance delivery correctness. Those require separate source-anchored characterization.

Maintainer implementation, local tests and hosted CI are not independent assurance. Independent tenant review #14 and platform assessment #25 remain OPEN / NOT PERFORMED; dependency/license review #23 remains OPEN / PARTIAL. Parent #124 remains open. Production remains **NO-GO / NOT_PRODUCTION_CERTIFIED**.

No schema/migration, dependency, lockfile, route, public API, WebSocket message-shape, response/protocol, package-version or SemVer change. Package 0.6.2 remains private/unreleased. No release, tag, publication, deployment or production promotion is authorized.