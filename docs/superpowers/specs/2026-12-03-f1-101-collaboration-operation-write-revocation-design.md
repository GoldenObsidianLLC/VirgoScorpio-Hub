# F1.101 Design — Transaction-Bound Collaboration Operation Writes

## Status and traceability

- Parent tracker: [#124](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/124)
- Finding: [#405](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/405)
- Dependency: F1.100 / PR #404 is merged to main at `2f83a863799a408359ef9410be88dd4121fedac5`; F1.101 reuses its site-first transaction helper.
- Finding class: authorization/write TOCTOU race
- Affected route: `POST /api/v1/pages/:pageId/collaboration/operations`
- Related but separate route: `GET /api/v1/pages/:pageId/collaboration/sync` (F1.100)

## Context

The POST handler originally loaded the page and called `canEditContent` before invoking `applyCollaborationOperation`. The store append opened its own transaction and locked the page and collaboration sequence, but it did not revalidate `content:edit` / `content:edit:own` inside that transaction. A concurrent role revocation could commit after preflight while the append still committed.

The hosted pre-fix PostgreSQL barrier reproduced the stale write: HTTP 200 and a durable operation were observed while the role-revocation transaction was still open. The capability was absent after that transaction committed.

## Goals

- Make transaction-time edit-capability revalidation definitive for collaboration POST writes.
- Keep authorization locks, locked page row, collaboration sequence/idempotency checks, document/revision/workflow/outbox mutations and operation log in one short transaction.
- Preserve site-wide `content:edit` and creator-only `content:edit:own` semantics.
- Reuse the site-first helper and shared transaction lifecycle; do not introduce another auth/transaction framework.
- Preserve store pool-backed defaults while allowing route callers to pass a transaction queryable.
- Preserve operation validation, idempotency, sequence/reload, response and realtime behavior.
- Commit before realtime/document publication; never hold locks during fanout.
- Fail closed in production if transaction-bound collaboration access is unavailable.

## Non-goals

- Changing the GET sync read handled by F1.100 / PR #404.
- Changing WebSocket/realtime authorization, subscription membership, reconnect or replay protocol.
- Changing operation envelopes, persistence schema, migrations, public API, response shape, protocol, dependencies or package version.
- Holding a transaction open during provider, network, browser, object-store or realtime publication work.
- Claiming comprehensive tenant isolation or independent security certification.

## Authorization and transaction invariants

1. Reuse `getContentEditScopeInTransaction` and the established site-first lock order for site, active user, membership and role capability rows.
2. The definitive `content:edit` / `content:edit:own` decision occurs inside the same transaction as the append.
3. After authorization locks, lock/reread the page with `FOR UPDATE`; require an active page-typed draft.
4. If scope is own-only, require `transactionCurrent.created_by === actor.user.id` under the lock.
5. Pass the exact same queryable to `store.getById` and `store.applyCollaborationOperation`; native append must not open a second pool transaction.
6. The store uses shared `withTransaction` only when its optional queryable is omitted. A caller-supplied queryable remains caller-owned.
7. The transaction wrapper owns commit/rollback/release. The store must not issue nested transaction control or release a caller-owned client.
8. The route awaits commit before calling the document publisher. Fanout degradation handling remains outside the write transaction.
9. Production must not fall back to preflight-only authorization/write. Non-production injected stores without the native marker may retain their compatibility fallback.
10. A revoked request produces no durable operation, document/version update, revision, workflow/outbox, idempotency or realtime side effect.

## Implementation design

The server reuses the F1.100 capability helper. The collaboration route retains the existing preflight and `canEditContent` behavior, then wraps definitive authorization and page validation in `withTransaction(localPool, ...)`. It locks the page using `store.getById({ siteId, id, queryable, forUpdate: true })`, checks page type/draft state/creator ownership and calls `store.applyCollaborationOperation({... queryable })`.

The PostgreSQL store's append method receives `queryable = null`. It validates the operation envelope and actor as before, then runs existing append SQL through a callback. When a queryable is supplied, it uses that queryable directly. Otherwise it calls shared `withTransaction(pool, apply)`, preserving existing callers while removing duplicated transaction lifecycle handling. Early reload and duplicate return values remain callback results and are committed by the transaction wrapper.

The `getById` `forUpdate` option is explicit and boolean, rejected without a transaction queryable, and mapped to a fixed SQL fragment rather than request-controlled SQL.

## Error and compatibility contract

- Capability denial remains HTTP 403 in the established Hub forbidden namespace.
- Missing/non-page content retains 404 behavior.
- Non-draft pages retain the collaboration-not-draft 409 behavior.
- Invalid envelopes, future sequence, expired replay window, duplicate and idempotency conflicts retain existing contracts.
- Missing production transactional capability fails closed with HTTP 503.
- Callers omitting `queryable` retain store-owned transactions.
- Non-production injected-store compatibility remains; it is not a production security fallback.
- No public endpoint or response contract is added.

## Verification design

- Pre-fix hosted PostgreSQL barrier: pause after preflight, hold a role-revocation transaction, prove the stale operation commits before revocation.
- Post-fix hosted barrier: POST waits for revocation and returns 403; protected durable state and publisher counters remain unchanged.
- Positive site-wide edit, positive own-content edit, foreign-owner denial, duplicate idempotency and post-commit publication controls.
- Assert the locked page read and operation append receive the same queryable.
- Unit contracts prove caller-owned queryables do not trigger nested transaction control and default calls still use store-owned `withTransaction`.
- Run collaboration API/store/studio/WebSocket tests; full serial unit suite; artifact verifier; inventory freshness; hosted PostgreSQL/Memgraph; Node 22/24; browser editor smoke; CodeQL; exact-head evidence consolidation.
- Local PostgreSQL skip is not a pass; hosted PostgreSQL must execute with zero skips.

## Remaining risk / explicit boundary

This design does not address WebSocket membership revocation or the broader collaboration protocol. F1.100 GET sync and F1.101 POST writes are separate authorization boundaries. Maintainer work does not replace independent tenant review #14, platform assessment #25, dependency/license review #23 or production-readiness gates.
