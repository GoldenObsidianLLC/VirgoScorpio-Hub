# F1.103 — WebSocket Reconciliation Session-Expiry Authorization

**Status:** Candidate implementation in draft PR #412; first post-fix hosted PostgreSQL regression fails; NOT READY FOR MERGE
**Date:** 4 December 2026 (America/Chicago)  
**Parent:** [#124 — maintainer-led tenant-isolation hardening](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/124)  
**Finding:** [#411 — revalidate WebSocket reconciliation after session expiry](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/411)  
**Mainline base:** `f27163c918e84e7f01c61a8195ca5c5e88bab7b0`  
**Candidate code commit after rebase:** f6763804380a616666112f1e8f855af8e4463af8 (gateway change); later test/docs/CI commits are on draft PR #412.

## Executive summary

A WebSocket document subscription could receive a protected collaboration operation after the authenticated session had expired while the gateway was awaiting a PostgreSQL collaboration-sync read.

The initial event authorization had succeeded while the session was active. Reconciliation then waited for `store.getCollaborationSync`. Before F1.103, the continuation checked only that the WebSocket and document-subscription entry were still current; it did not reauthorize the live hub subscription or the narrower document/session grant before disclosing the read result.

A deterministic pre-fix hosted PostgreSQL test reproduced delivery of protected replay data after the actual auth_sessions.expires_at row had expired. A candidate implementation was added to reauthorize the hub subscription after the read and perform the document-specific active-session, edit-capability and owner check last, immediately before replay or snapshot delivery. The first post-fix hosted regression did not pass: the socket still received a document.sync.operation frame after expiry. The candidate is not validated; further diagnosis is in progress.

## Source path and finding

The affected path is `packages/realtime/src/websocket-gateway.js`:

- `startDocumentPump` receives a sequence-gap event and calls `reconcileDocument`.
- `reconcileDocument` awaits `store.getCollaborationSync` to load missed operations or snapshot state.
- Before F1.103, after that await the gateway checked only that the socket and current document entry still existed, then called `deliverDocumentSync`.
- It did not revalidate either the hub subscription or the document-specific authorization after the protected read.

The hub's `reauthorize` path checks cached session expiry and calls the live subscription authorization function. The API's `authorizeCollaborationDocument` verifies the page/site/draft, active session and either `content:edit` or owner-constrained `content:edit:own`. Logout/session revocation triggers explicit invalidation, but natural expiry of the database session does not itself run that callback. An in-flight reconciliation could therefore outlive the session before the next periodic heartbeat.

## Deterministic pre-fix hosted reproduction

- Original pre-fix branch: `security/f1-103-websocket-session-expiry-reconciliation-2026-12-03`
- Original pre-fix source SHA: `1ad6bbb0d1ccd688a14633be6f66843e15455c0c`
- Push-context workflow: [#47236817030](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47236817030)
- Exact-head PR-context workflow: [#47237227447](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47237227447)

The hosted regression creates a real site, role, user, authenticated session and draft; joins the site-bound WebSocket while authorized; persists a collaboration operation; causes a sequence-gap reconciliation; pauses the actual sync read; expires the live `auth_sessions.expires_at` row in PostgreSQL; confirms that `identity.isSessionActive` returns false; then releases the pending sync read.

The pre-fix assertion observed the confidential operation being replayed to the still-open WebSocket after session expiry and before the next heartbeat.

The exact-head PR-context workflow #47237227447 passed all seven jobs. The dedicated characterization passed **1/1 with zero skips** and the full hosted PostgreSQL/Memgraph integration producer passed **272/272 across 47 serialized files, zero skips**. Node 22/24 unit/security matrices, both dependency audit scopes (zero vulnerabilities), browser/accessibility smoke, CodeQL and candidate evidence consolidation also passed.

The push-context workflow's producer jobs, including the live integration producer, succeeded; its final aggregation job failed because GitHub Actions API metadata was unavailable and producer jobs were reported missing. The successful PR-context workflow is the authoritative exact-source hosted reproduction. No claim is made that the failing aggregation run passed.

## Candidate implementation

The candidate adds `reauthorizeDocumentSync(contentId, entry)` inside the WebSocket gateway.

After `getCollaborationSync` returns, and after verifying that the socket and document entry are still current, reconciliation now:

1. Calls `hub.reauthorize(entry.subscription)` so the cached subscription and live session/site authorization are rechecked.
2. Rechecks that the socket and document entry remain current after the asynchronous hub authorization.
3. Calls the narrower `authorizeDocument` callback last. This repeats the page, site, draft, active-session and edit/owner checks immediately before data delivery.
4. Only if both authorization steps succeed does it call `deliverDocumentSync` to send replay operations or reload/snapshot data.

On denial, it removes and closes the document subscription and sends only the existing generic `document.error` frame with `ERR_VIRGOSCORPIO_HUB_REALTIME_FORBIDDEN`. The base WebSocket remains open; no replay operation or protected snapshot is delivered.

The implementation preserves the existing single-flight `reconcilePromise`, sequence-gap recovery, heartbeat recovery, local-operation deduplication and WebSocket message/error shape. It introduces no new authorization service or transaction lifecycle and holds no PostgreSQL locks across fan-out.

## Regression coverage

The same integration test contains an active-session positive control and the post-fix denial expectation. It now also instruments identity.isSessionActive calls made through the API identity service after the paused read, so the next hosted run can show whether live session reauthorization was reached and what it returned.

- one generic forbidden document error;
- no replay operation or snapshot after the denial;
- no confidential marker in queued WebSocket messages; and
- no teardown of the base socket merely to hide an authorization failure.

Existing unit coverage continues to exercise document-join grant revalidation, hub reauthorization, active-session behavior, sequence-gap reconciliation and single-flight sync.

## First post-fix hosted attempt — failed; candidate not accepted

- Exact-head source SHA: 26b220a67d5e301286784407d0a9e2a811f36afe.
- Push workflow [#47245093974](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47245093974) and PR-context workflow [#47245100193](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47245100193) both concluded failure.
- The isolated F1.103 PostgreSQL step ran with the dedicated test database and zero skips. The regression failed at the denial assertion: expected document.error, observed document.sync.operation after expiry.
- The same runs also failed Node 22/24 on stale generated tenant-inventory evidence because the commerce-test assertion edit had not yet been followed by inventory regeneration. The inventory has since been regenerated and its --check passes; fresh exact-head CI is still required.
- Additional instrumentation now records every post-pause isSessionActive observation through the identity service injected into the API. The next dedicated PostgreSQL run must establish whether reauthorization is reached, for which session, and whether it sees active=false before any further runtime change is accepted.

This is a failed post-fix attempt, not evidence that the candidate fix works. Do not mark the issue resolved or promote PR #412 out of draft until the hosted zero-skip test denies the disclosure and the full exact-head CI is green.

## Local validation

- Focused WebSocket/tenant-isolation tests: **27 passed, 0 failed, 0 skipped**.
- Full serial top-level Node unit suite: **1,181 passed, 0 failed, 3 platform-conditional skips** (1,184 total).
- Artifact verifier: **241 required paths** and **331 JavaScript files syntax-checked**.
- Runtime and integration test syntax checks passed.
- Tenant-isolation inventory generator and freshness check passed: **28 families, 80 route patterns, 25 source files, 73 referenced test files**.
- `git diff --check` passed.

The local PostgreSQL characterization is conditionally skipped because this workstation has no disposable `DATABASE_URL`. That skip is not counted as a pass. Hosted post-fix PostgreSQL execution with zero skips remains the acceptance gate.

## Exact-head validation and merge gate

**Pending.** Push and PR-context workflows must run on the final rebased candidate head. The hosted post-fix regression must execute against PostgreSQL with zero skips and prove that the in-flight reconciliation is denied after expiry without protected data delivery. Require Node 22/24, hosted PostgreSQL/Memgraph, browser collaboration smoke, CodeQL and successful candidate evidence consolidation before merge.

After merge, rerun exact-main workflow, signed lockfile/SBOM attestation and canonical evidence consolidation on the resulting main SHA. Do not infer exact-main certification from candidate PR workflows.

## Scope and assurance limits

F1.103 is limited to WebSocket collaboration reconciliation/replay/snapshot delivery after a protected sync read. It does not claim to establish all WebSocket membership, reconnect/replay, cross-instance delivery, REST sync or durable event-delivery semantics. REST GET sync, REST POST append and WebSocket operation append remain the distinct F1.100/F1.101/F1.102 increments.

This is maintainer-led remediation, not independent security assurance. Independent tenant review #14 and platform assessment #25 remain OPEN / NOT PERFORMED; dependency/license review #23 remains PARTIAL; parent #124 remains open. The generated inventory is a maintainer navigation aid, not independent coverage proof.

No schema/migration, dependency/lockfile, route, public API, message-shape, protocol, package-version or SemVer change is included. Package 0.6.2 remains private/unreleased. Production remains **NO-GO / NOT_PRODUCTION_CERTIFIED**. No release, tag, publication, deployment or production promotion is authorized.
