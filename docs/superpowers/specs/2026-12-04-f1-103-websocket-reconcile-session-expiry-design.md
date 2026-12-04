# F1.103 Design — WebSocket Reconciliation Session-Expiry Authorization

## Status and traceability

- Parent tracker: [#124](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/124)
- Finding: [#411](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/411)
- Pre-merge mainline baseline: `f27163c918e84e7f01c61a8195ca5c5e88bab7b0`
- Runtime PR #412 merge commit: `dfda97f5f910d21fcd481654f398613638d5cb7a` (final PR head `ba6a55e8bc18fce5645178c4e57dfb446ef4b070`).
- Documentation/inventory PR #413 merge commit: `f1be983408456d4df82738ba09a9656ff31a8b0b`; exact-main workflow #47272616534 passed 7/7 jobs, including hosted PostgreSQL/Memgraph and signed lockfile/SBOM attestations.
- Merged implementation: PR #412, final PR head `ba6a55e8bc18fce5645178c4e57dfb446ef4b070`, merge commit `dfda97f5f910d21fcd481654f398613638d5cb7a`. Gateway authorization guard commit f6763804380a616666112f1e8f855af8e4463af8; runtime/test head 1a3e651d855ec65c1c13a0fbf4d0f587bca52d62.
- Finding class: authorization lifecycle / time-of-check-to-time-of-use
- Affected flow: WebSocket document sequence-gap and heartbeat reconciliation, including replay operations and snapshot/reload delivery
- Adjacent completed increments: F1.100 REST GET sync; F1.101 REST POST append; F1.102 WebSocket operation append

## Context and reproduced failure

The initial `document.join` path performs the canonical sync read, verifies the entry is still current, reauthorizes the hub subscription, then performs the narrower document authorization check last before sending join metadata and the initial replay/snapshot.

The later `reconcileDocument` path had a different authorization boundary. It awaited `store.getCollaborationSync`, checked only that the socket and document-subscription map entry remained current, then passed the result to `deliverDocumentSync`. It did not repeat hub or document authorization after this protected read.

The hub reauthorization path checks cached expiry and the live subscription authorization callback. The API document callback checks page type/site/draft, the active database session, and the effective edit capability including owner-only semantics. Explicit logout/session revocation invalidates subscriptions, but a natural `auth_sessions.expires_at` transition does not trigger the same explicit invalidation. An in-flight replay read could therefore complete after the session expired and before the next heartbeat.

### Withdrawn characterization attempts

The original test at head 1ad6bbb0d1ccd688a14633be6f66843e15455c0c (workflow #47237227447) passed an absent login.sessionId to the expiry UPDATE. That did not expire the WebSocket authenticated session; the subsequent isSessionActive=false result was for a missing ID. It is withdrawn as pre-fix security evidence.

A later corrected fixture proxied the frozen identity-service object and failed the WebSocket upgrade due JavaScript Proxy invariants (workflow #47253903326). That HTTP 500 is also withdrawn as security evidence.

### Corrected pre-fix characterization — reproduced

The accepted fixture runs on clean mainline branch head 6c24131b57ac0007fe5ac4e7d512ed6073038beb in workflow #47255316197. It uses the real identity service, resolves the actual persisted session ID through identity.authenticate(login.token), asserts UPDATE auth_sessions ... RETURNING changes exactly one row, and verifies that same session is inactive before releasing the paused sync query.

The targeted PostgreSQL pre-fix test passed 1/1 with zero skips and the live integration producer passed 272/272 across 47 serialized files, zero skips. It observed protected replay after natural session expiry on the unmodified mainline gateway. The overall push workflow failed separately because the generated tenant inventory was stale in Node 22/24 unit jobs; this does not invalidate the passing isolated PostgreSQL characterization.

### Post-fix candidate acceptance — exact-head hosted CI passed

The previous post-fix candidate head 10bc655511df55de4e63bfd68459d794a7cb2f27 failed a test observation assertion with checks=[] because the test inspected its log before the asynchronous authorization callback ran. It aborted before the denial/no-payload assertions; that was a test synchronization failure, not evidence of a leaked replay or ineffective guard.

The regression now awaits expiredSessionCheckObserved, resolved by the actual inactive-session authorization callback, before asserting the final session check and denial.

Final runtime/test head 1a3e651d855ec65c1c13a0fbf4d0f587bca52d62 and final PR head ba6a55e8bc18fce5645178c4e57dfb446ef4b070 passed exact-head push #47267468950 and PR-context #47267475131. Both passed Node 22/24 (1,184/1,184 each, zero skips), hosted PostgreSQL/Memgraph 272/272 across 47 files (zero skips), the F1.103 expiry regression 1/1 (zero skips), browser/accessibility 9/9, PostgreSQL-backed collaboration browser 4/4, CodeQL, candidate evidence consolidation and npm audits (zero vulnerabilities). Non-mainline attestation was skipped by repository policy. PR #412 was squash-merged at dfda97f5f910d21fcd481654f398613638d5cb7a. Exact-main workflow [#47269599592](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47269599592) passed 7/7 jobs, including signed Sigstore lockfile/provenance and CycloneDX SBOM attestations plus canonical evidence consolidation (artifact [#15810382434](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47269599592/artifacts/15810382434)).

The F1.103 PostgreSQL regression establishes an active-session positive control and then expires the actual persisted session row while a reconciliation read is pending. The merged implementation denies expired-session replay, returns the generic forbidden document error, and discloses no protected operation/snapshot payload; the hosted regression passed with zero skips on both the final PR head and merge SHA.

PR #412 is merged. Exact-main workflow #47269599592 passed 7/7 jobs, including hosted PostgreSQL/Memgraph, the F1.103 regression, signed lockfile/SBOM attestations and canonical evidence consolidation.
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
