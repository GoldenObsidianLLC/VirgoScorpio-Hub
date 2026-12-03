# F1.100 Design — Transaction-Bound Collaboration Sync Authorization

## Status and traceability

- Parent security tracker: [#124](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/124)
- Finding: [#403](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/403)
- Finding class: authorization/read TOCTOU race
- Affected route: `GET /api/v1/pages/:pageId/collaboration/sync`
- Adjacent but excluded route: `POST /api/v1/pages/:pageId/collaboration/operations`

## Context

The collaboration sync handler originally selected the page and validated `content:edit` / `content:edit:own` through the identity service, then separately queried the durable collaboration snapshot and operations. The capability decision and protected data read did not share a database transaction. A second PostgreSQL transaction could revoke the role capability between those actions.

The pre-fix hosted test proved the race against the actual route and PostgreSQL role rows: after the request passed its `content:edit` check, a second connection removed that capability and the original handler still returned HTTP 200 with the protected operation payload.

## Goals

- Make transaction-time capability revalidation the definitive authorization decision for collaboration sync data.
- Keep capability locks and protected draft/operation reads in one short PostgreSQL transaction.
- Preserve site-wide and creator-only edit semantics.
- Reuse the existing site-first lock order and shared capability-scope helper rather than adding a parallel transaction/auth abstraction.
- Preserve existing route/store callers and non-production injected-store compatibility.
- Fail closed in production when the transaction-bound read capability is unavailable.

## Non-goals

- Changing collaboration POST operation append, rebase, or mutation semantics.
- Changing WebSocket/realtime subscription authorization or replay/reconnect protocols.
- Changing schema, migrations, persistence model, route surface, response payload, protocol version, dependencies, or package version.
- Holding a database transaction open during network, provider, browser, object-store, or realtime publication work.
- Claiming comprehensive tenant isolation or independent security certification.

## Authorization and transaction invariants

1. Use the existing site-first lock order implemented by `loadActiveSiteAuthorization`: selected site, active user, membership, and role capability rows.
2. Revalidate `content:edit` or `content:edit:own` within the transaction that reads the protected draft and synchronization state.
3. If the scope is own-only, require `transactionCurrent.created_by === actor.user.id` before the sync store query.
4. Preserve the page-type and draft-only requirements inside the transaction.
5. Pass the same transaction queryable to both `store.getById` and `store.getCollaborationSync`; do not let the native store silently use its pool for the protected sync read.
6. Commit before serializing/writing the HTTP response.
7. Preserve the native store's default pool-backed behavior for existing callers by making the queryable optional.
8. Production must not fall back to an unbound authorization/read sequence. Non-production injected adapters without queryable capability may retain compatibility fallback.

## Implementation design

The community workflow module factors its existing read-scope helper into a shared capability-scope primitive. The read helper delegates with `content:read` and `content:read:own`; a new edit helper delegates with `content:edit` and `content:edit:own`. Both therefore share the same lock/query semantics.

The sync route retains its existing preflight for established behavior, then wraps the final protected read in `withTransaction(localPool, ...)` when the native store advertises transaction-queryable support. Inside the transaction it obtains the edit scope, reads/revalidates the page, enforces owner scope, and calls `getCollaborationSync` with the same queryable. The PostgreSQL store adds `queryable = pool` to that method's options and uses `queryable.query` for its read.

## Error and compatibility contract

- The capability denial remains HTTP 403 in the established Hub error namespace.
- Missing/non-page content retains the 404 behavior.
- Non-draft pages retain the 409 collaboration-not-draft behavior.
- Invalid sequence values retain the 400 contract.
- Missing production transactional capability fails closed with HTTP 503.
- Existing callers that omit `queryable` continue using the pool.
- No public endpoint or response contract is added.

## Verification design

- Deterministic PostgreSQL barrier: pause after preflight, concurrently revoke `content:edit`, resume and require the request to wait for the revocation transaction then return 403 before invoking the sync store read.
- Positive site-wide `content:edit`: expected collaboration operation remains available.
- Positive `content:edit:own`: actor's own draft remains available.
- Negative `content:edit:own`: another creator's draft is denied without operation payload.
- Assert both protected store reads receive the same transaction queryable.
- Run focused collaboration/community tests, full serial unit tests, tenant inventory freshness, hosted PostgreSQL/Memgraph integration, supported Node 22/24 workflows, browser/accessibility, CodeQL, and final evidence consolidation.

## Remaining risk / explicit boundary

The POST collaboration-operation mutation path is not changed and is not covered by this design. Its authorization/write atomicity must be assessed separately. The work is maintainer-led and does not replace independent review #14, platform assessment #25, or production readiness gates.
