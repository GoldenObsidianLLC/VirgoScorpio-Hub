# F1.102 Design — Transaction-Bound WebSocket Collaboration Writes

## Status and traceability

- Parent tracker: [#124](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/124)
- Canonical finding: [#408](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/408)
- Mainline baseline: c35b014be3ddcc2faa28e5c9f9c7594452e80415 (F1.98–F1.102 merged; PR #409 source head a289fe1014543ed35f257b226476bc975173a91d)
- Finding class: authorization/write TOCTOU
- Affected message: authenticated WebSocket `document.operation`
- Adjacent routes already protected: REST GET collaboration sync (F1.100 / PR #404); REST POST operation append (F1.101 / PR #406)

## Context and reproduced failure

The WebSocket gateway performed an early document authorization check and awaited `hub.reauthorize(entry.subscription)`, then submitted the append. Hub authorization invalidation can close active subscriptions when a role capability changes, but it cannot retract an already-running asynchronous call whose successful authorization result has already been returned.

The hosted pre-fix PostgreSQL characterization paused immediately after successful document-subscription reauthorization, committed a real role capability revocation, invalidated the principal/site subscriptions, then released the handler. The old handler continued and committed the collaboration operation and publication after `content:edit` had been revoked.

Pre-fix evidence: commit `866dd5f503679fd6144f91bd95c2c18dbc9933d6`, [workflow #47185978473](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47185978473), targeted race 1/1 and full hosted integration 271/271 across 46 files, zero skips.

## Goals

- Make current edit capability and active-session validation definitive inside the durable WebSocket append transaction.
- Reuse F1.100/F1.101 site-first authorization and shared transaction lifecycle patterns.
- Preserve site-wide `content:edit` and creator-only `content:edit:own` semantics.
- Bind page row lock, session revocation lock and the existing operation append to one transaction/queryable.
- Commit before publisher fanout or the WebSocket operation acknowledgement.
- Preserve current WebSocket message shapes, error code namespace, sequence/reload behavior, idempotency and reconnect protocol.
- Keep existing store-owned transaction defaults for callers that do not pass a queryable.
- Fail closed in production if transaction-bound native content access is unavailable.

## Non-goals

- Reworking the event hub, authorization invalidation protocol or cross-instance bridge.
- Claiming safety for WebSocket snapshot/reconcile reads; they require separate characterization.
- Broadening into presence, SSE, membership management, reconnect/replay or cross-instance delivery unless another concrete defect is separately reproduced.
- Changing database schema/migrations, endpoints, message envelope/shape, response contracts, dependencies, package version or SemVer.
- Holding PostgreSQL locks during Redis, event-hub, WebSocket or other network fanout.
- Claiming independent tenant isolation review or production certification.

## Authorization and transaction invariants

1. The current authenticated user/session identity is bound to the WebSocket connection.
2. Fast preflight and hub subscription reauthorization remain defense-in-depth, but neither is authoritative for an append that has not yet committed.
3. For native PostgreSQL writes, reuse `getContentEditScopeInTransaction` and its site-first lock ordering. The effective role set must still grant `content:edit` or `content:edit:own`.
4. Revalidate the active `auth_sessions` row inside the transaction using a caller-owned queryable. A shared row lock is held through the append commit so logout/revocation serializes against the protected mutation.
5. Lock and reread the page within that same transaction. Require a live page record in draft state, matching the selected site.
6. If scope is own-only, require that the locked page's creator matches the authenticated actor.
7. Pass the exact same queryable to `store.getById`, active-session validation and `store.applyCollaborationOperation`; do not open a nested pool transaction.
8. The store continues to own a transaction only when the optional queryable is omitted. Caller-owned clients are never committed, rolled back or released by the store.
9. The transaction commits before the API callback returns to the WebSocket gateway. The gateway may then publish/fan out and send its acknowledgement.
10. If transaction-time authorization denies, the gateway closes the document subscription, sends the generic existing forbidden frame, and produces no append/publisher/document side effects.
11. Production must fail closed when native transaction-bound content access is unavailable. Non-production injected adapters may preserve their explicitly non-production compatibility fallback.

## Implementation design

### API-owned append callback

The API injects an optional `applyDocumentOperation` callback into `createWebSocketGateway`. It performs the definitive server-side policy rather than letting the transport layer own tenant authorization rules.

For a native store with transaction-queryable support, the callback:

1. Begins a short transaction with shared `withTransaction(localPool, ...)`.
2. Calls `getContentEditScopeInTransaction` with the transaction queryable.
3. Calls `identity.isSessionActive({ userId, sessionId }, queryable)`; the PostgreSQL session query locks the active session row with `FOR SHARE OF s`.
4. Locks the page via `store.getById({ siteId, id: contentId, queryable, forUpdate: true })`.
5. Validates site, page type, draft state and creator when scope is own-only.
6. Invokes `store.applyCollaborationOperation({ siteId, contentId, actorId, operation, queryable })`.
7. Returns only after `withTransaction` commits.

### Session service

`isSessionActive(input, queryable = pool)` continues to work with its pool default. When a transaction queryable is supplied, it reads through that client and holds a shared lock on the active session row. This makes the session check part of the same protected append boundary rather than a second preflight-only read.

### WebSocket gateway

The gateway validates the optional callback contract. It retains the existing initial document authorization and hub reauthorization checks. When the callback is provided, it delegates the durable append to the API-owned transactional policy callback. Authorization denial closes the relevant document subscription and returns the established `ERR_VIRGOSCORPIO_HUB_REALTIME_FORBIDDEN` frame. The gateway retains its direct store fallback for external/standalone non-production callers that do not inject the callback.

The gateway's existing after-return publisher sequence is important: the callback does not return until commit has completed, so publication and acknowledgement remain outside the transaction.

## Error and compatibility contract

- Capability/session revocation maps to the existing generic realtime-forbidden frame.
- Missing/non-page and non-draft conditions retain the API callback's existing not-found/conflict semantics through the gateway error path.
- Existing operation validation, future sequence, replay-window, duplicate and opId-reuse behavior remains in the PostgreSQL store.
- Callers omitting a queryable retain store-owned transactions.
- Non-production injected-store fallback remains supported; this is not a production authorization boundary.
- Production fails closed if the API cannot provide a native transaction-bound authorization/write path.
- No WebSocket message envelope or payload changes.

## Verification design

- Pre-fix hosted race: already reproduced; a stale write committed after `content:edit` revocation.
- Post-fix hosted race: same paused reauthorization and real PostgreSQL revocation; WebSocket receives forbidden and the append/publisher/durable-state counters stay unchanged.
- Positive site-wide edit, positive owner-only edit, foreign-owner denial, duplicate idempotency and publisher-after-commit controls.
- Assert active-session query, page lock and append share the exact same caller-owned queryable.
- Unit contract validates caller-owned session queryable use and preserves pool-default behavior.
- Run focused realtime/session tests, full serial suite, artifact verification, generated inventory freshness and Markdown-link checks.
- Require exact-head hosted PostgreSQL/Memgraph, Node 22/24, audits, browser editor smoke, CodeQL and candidate evidence consolidation. Local PostgreSQL skips are not counted as passes.

## Remaining risk and assurance limits

This candidate does not prove that all WebSocket document join/snapshot/reconcile reads, subscription authorization, membership revocation, reconnect/replay or cross-instance event delivery are race-free. Those remain separate source review and characterization items.

Maintainer source review, implementation, local tests and hosted CI are not independent assurance. Independent tenant review #14 and platform assessment #25 remain OPEN / NOT PERFORMED; dependency/license review #23 remains OPEN / PARTIAL. Production remains NO-GO / NOT_PRODUCTION_CERTIFIED.
