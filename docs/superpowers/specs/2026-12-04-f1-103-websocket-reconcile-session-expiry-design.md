# F1.103 Design — WebSocket Reconciliation Session-Expiry Authorization

## Status and traceability

- Parent tracker: [#124](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/124)
- Finding: [#411](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/411)
- Mainline baseline: `f27163c918e84e7f01c61a8195ca5c5e88bab7b0`
- Current candidate: [draft PR #412](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/412), issue #411. The first post-fix exact-head PostgreSQL regression failed on source SHA 26b220a67d5e301286784407d0a9e2a811f36afe (workflow #47245100193): replay was delivered instead of the generic denial. Candidate implementation is not validated.
- Finding class: authorization lifecycle / time-of-check-to-time-of-use
- Affected flow: WebSocket document sequence-gap and heartbeat reconciliation, including replay operations and snapshot/reload delivery
- Adjacent completed increments: F1.100 REST GET sync; F1.101 REST POST append; F1.102 WebSocket operation append

## Context and reproduced failure

The initial `document.join` path performs the canonical sync read, verifies the entry is still current, reauthorizes the hub subscription, then performs the narrower document authorization check last before sending join metadata and the initial replay/snapshot.

The later `reconcileDocument` path had a different authorization boundary. It awaited `store.getCollaborationSync`, checked only that the socket and document-subscription map entry remained current, then passed the result to `deliverDocumentSync`. It did not repeat hub or document authorization after this protected read.

The hub reauthorization path checks cached expiry and the live subscription authorization callback. The API document callback checks page type/site/draft, the active database session, and the effective edit capability including owner-only semantics. Explicit logout/session revocation invalidates subscriptions, but a natural `auth_sessions.expires_at` transition does not trigger the same explicit invalidation. An in-flight replay read could therefore complete after the session expired and before the next heartbeat.

### Hosted pre-fix evidence

Pre-fix source SHA: `1ad6bbb0d1ccd688a14633be6f66843e15455c0c`  
Exact-head PR-context workflow: [#47237227447](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47237227447)

The test creates a real PostgreSQL site, role, user, session and draft; joins the document over an authenticated WebSocket; commits a collaboration operation; starts a sequence-gap reconciliation and pauses the sync read; expires the actual session row in PostgreSQL; then releases the read. The pre-fix test observed the protected operation being delivered after session expiry.

The target case passed 1/1 with zero skips; the complete hosted live integration producer passed 272/272 across 47 serialized files with zero skips. The exact-head PR-context workflow passed all seven jobs, including Node 22/24, dependency audits, browser/accessibility, CodeQL and evidence aggregation. The separate push-context aggregator failed due incomplete GitHub Actions API metadata, while its producer checks, including hosted integration, passed.

## Candidate implementation status

The gateway-local reauthorizeDocumentSync helper is implemented, but the first hosted post-fix regression still received a document.sync.operation frame after natural session expiry. A test-only identity proxy now records whether the post-read isSessionActive call occurs and its boolean result. The implementation is not accepted until a fresh hosted PostgreSQL run proves the final authorization decision observes the expired session and suppresses all replay/snapshot content.

## Goals

- Revalidate the live hub subscription after each awaited collaboration sync read that will be used for replay/snapshot delivery.
- Perform the narrower document-specific session, site, page and owner/edit authorization as the final check immediately before disclosure.
- If authorization has expired or been revoked, disclose no replay operation, snapshot/reload payload or protected recovery content.
- Close the affected document subscription and preserve the base WebSocket connection with the existing generic forbidden error frame.
- Preserve sequence-gap recovery, heartbeat reconciliation, single-flight sync and existing message/error shapes.
- Keep the implementation within the existing realtime gateway and authorization callbacks; do not introduce a new security framework or transaction API.

## Non-goals

- Redesigning the event hub, Redis bridge, presence leases or authorization invalidation protocol.
- Broadening into general reconnect/replay durability, outbox semantics, or cross-instance delivery correctness.
- Changing REST collaboration GET sync or REST collaboration POST append semantics.
- Changing WebSocket message envelopes, response/error code namespace, endpoints or protocol version.
- Holding PostgreSQL locks across event fan-out, Redis, WebSocket send or other network operations.
- Claiming independent tenant review or production certification.

## Authorization and delivery invariants

1. The WebSocket connection principal, site and session ID remain the immutable identity context for the subscribed entry.
2. The document entry must still be the same active entry in the connection's document-subscription map before and after asynchronous authorization checks.
3. The protected sync read may return operations or a full document snapshot, but its result is not deliverable solely because the initial event authorization passed.
4. After the sync read completes, first call `hub.reauthorize(entry.subscription)`. This verifies that the hub still owns the live subscription and that its general site/session subscription authorization remains valid.
5. Recheck that the socket is not cleaned up and the document map still points to the same entry after the hub authorization await.
6. Perform the narrow document authorization last through the existing `authorizeDocument` callback. In the API server this rechecks site/page/draft scope, live database session state and the effective `content:edit` or owner-constrained `content:edit:own` grant.
7. Only after both checks pass may `deliverDocumentSync` send recovered operations or a reload/snapshot payload.
8. If either check fails, remove and close the affected document subscription and send only the existing generic realtime-forbidden document error. Do not send the buffered sync result.
9. Keep the base WebSocket open for a document-scoped authorization denial; other subscriptions and unrelated site traffic retain existing behavior.
10. Reconciliation remains single-flight per document entry; sequence-gap and heartbeat triggers continue to share the same pending promise.
11. The same post-read authorization helper protects both replay-operation delivery and reload/snapshot delivery because both flow through `deliverDocumentSync`.
12. Authorization checks stay short and occur outside protected data-delivery/fan-out operations. The change does not create or retain a database lock across socket I/O.

## Implementation approach

Add a small gateway-local `reauthorizeDocumentSync(contentId, entry)` helper. It checks current entry state, awaits hub reauthorization, checks current entry state again, then calls the existing document authorization callback last. It closes the document subscription and sends the existing generic error on denial.

Call the helper inside `reconcileDocument` immediately after the awaited `getCollaborationSync` and the existing stale-entry check. Return a stale/denied reconciliation result without invoking `deliverDocumentSync` when authorization fails.

No change to store query signatures or database schema is required. The existing F1.102 append transaction remains separate from this read-disclosure boundary.

## Verification strategy

- Pre-fix deterministic PostgreSQL barrier (complete and hosted): prove the old leak with a real expired session and pending sync read.
- Post-fix deterministic PostgreSQL barrier: first prove a committed operation is delivered successfully while the session is active; then require a generic denial and no replay/snapshot data after expiry during the second pending sync read.
- Positive active-session controls: authorized sequence-gap replay, heartbeat recovery, snapshot/reload, single-flight reconciliation and existing join flows continue to work.
- Run focused realtime WebSocket and tenant-isolation tests.
- Run the full serial unit/security suite, artifact verifier, source-anchored inventory freshness and Markdown link validation.
- Require exact-head push and PR-context hosted CI, with PostgreSQL/Memgraph and the dedicated post-fix race test executing with zero skips; also require Node 22/24, browser collaboration/accessibility smoke, CodeQL and candidate evidence consolidation.
- After merge, require a fresh exact-main run, signed lockfile/SBOM attestation and canonical evidence consolidation.

## Compatibility and release boundary

No schema/migration, dependency/lockfile, route, public API, WebSocket message-shape, protocol, package-version or SemVer change is expected. The existing generic forbidden frame and document-scoped close behavior are preserved. Package 0.6.2 remains private/unreleased. Parent #124, independent tenant review #14, platform assessment #25 and dependency/license review #23 remain separate assurance obligations. Production remains NO-GO / NOT_PRODUCTION_CERTIFIED.
