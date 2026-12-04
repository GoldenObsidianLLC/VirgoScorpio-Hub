# F1.103 — WebSocket Reconciliation Session-Expiry Authorization

**Status:** F1.103 merged; exact-head acceptance and exact-main CI, signed attestations and evidence consolidation passed
**Date:** 4 December 2026 (America/Chicago)
**Parent:** [#124 — maintainer-led tenant-isolation hardening](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/124)  
**Finding:** [#411 — revalidate WebSocket reconciliation after session expiry](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/411)  
**Mainline base before merge:** `f27163c918e84e7f01c61a8195ca5c5e88bab7b0`
**Candidate gateway guard commit:** f6763804380a616666112f1e8f855af8e4463af8. Runtime/test head: 1a3e651d855ec65c1c13a0fbf4d0f587bca52d62. Final PR head: ba6a55e8bc18fce5645178c4e57dfb446ef4b070. Runtime PR merge commit: dfda97f5f910d21fcd481654f398613638d5cb7a.

## Executive summary

A WebSocket document subscription could receive a protected collaboration operation after the authenticated session had expired while the gateway was awaiting a PostgreSQL collaboration-sync read.

The initial event authorization had succeeded while the session was active. Reconciliation then waited for `store.getCollaborationSync`. Before F1.103, the continuation checked only that the WebSocket and document-subscription entry were still current; it did not reauthorize the live hub subscription or the narrower document/session grant before disclosing the read result.

Source review identified a WebSocket reconciliation authorization gap. The initial hosted fixture used login.sessionId, which login() does not return, and is withdrawn. A corrected clean-mainline PostgreSQL characterization is now valid and confirms protected replay after natural expiry of the exact persisted auth_sessions row (workflow #47255316197: targeted 1/1, full live integration 272/272 across 47 files, zero skips). The overall push run failed only because inventory was stale in the Node unit matrix; the isolated integration producer passed.

## Source path and finding

The affected path is `packages/realtime/src/websocket-gateway.js`:

- `startDocumentPump` receives a sequence-gap event and calls `reconcileDocument`.
- `reconcileDocument` awaits `store.getCollaborationSync` to load missed operations or snapshot state.
- Before F1.103, after that await the gateway checked only that the socket and current document entry still existed, then called `deliverDocumentSync`.
- It did not revalidate either the hub subscription or the document-specific authorization after the protected read.

The hub's `reauthorize` path checks cached session expiry and calls the live subscription authorization function. The API's `authorizeCollaborationDocument` verifies the page/site/draft, active session and either `content:edit` or owner-constrained `content:edit:own`. Logout/session revocation triggers explicit invalidation, but natural expiry of the database session does not itself run that callback. An in-flight reconciliation could therefore outlive the session before the next periodic heartbeat.

## Prior hosted attempt — invalid session-expiry fixture

- The earlier source/test head was 1ad6bbb0d1ccd688a14633be6f66843e15455c0c.
- The earlier push and PR workflows were #47236817030 and #47237227447. Their target test passed 1/1 and the live integration producer passed 272/272, but those results are not valid evidence of post-expiry disclosure.
- Root cause in the fixture: createIdentityService.login() returns the opaque token, CSRF value, expiry and user, but does not return the database session ID. The test passed login.sessionId (undefined) to UPDATE auth_sessions, so it did not update the authenticated session row. The subsequent isSessionActive({sessionId: undefined}) returned false because the ID was missing, not because PostgreSQL marked the session expired.
- The WebSocket server independently authenticated login.token and used the actual database session. Its replay of an operation while that session remained active was expected behavior, not a reproduced authorization race.

The earlier hosted run is withdrawn as a pre-fix reproduction. The corrected fixture authenticates the issued bearer token again with identity.authenticate(login.token), captures that server-resolved sessionId, requires UPDATE ... RETURNING to affect exactly one row, and verifies the same row becomes inactive before releasing the sync read. This corrected run on clean mainline is now the accepted pre-fix proof. The post-fix candidate must still pass the same corrected expiry barrier before the implementation can be accepted.


## Corrected pre-fix hosted characterization — valid reproduction

- Clean mainline characterization branch: `security/f1-103-pre-fix-session-expiry-characterization-2026-12-03` at test head `6c24131b57ac0007fe5ac4e7d512ed6073038beb`.
- Push workflow [#47255316197](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47255316197) executed the dedicated PostgreSQL test **1/1, zero skips**; the full live integration producer passed **272/272 across 47 serialized files, zero skips**.
- The corrected test obtains the real server-side `sessionId` through `identity.authenticate(login.token)`, expires that exact `auth_sessions` row with `UPDATE ... RETURNING`, verifies one row changed and confirms the same session is inactive before releasing the pending sync query. The test observed protected replay on the pre-fix code path.
- The push workflow as a whole failed because Node 22/24 unit checks found stale generated tenant-inventory artifacts. This does not invalidate the independently passing PostgreSQL integration producer, but the complete workflow is not green.
- A separate corrected-fixture attempt that proxied the frozen identity-service object failed the WebSocket upgrade due JavaScript Proxy invariants. That run (#47253903326) is withdrawn; it is not evidence. The accepted fixture uses the real identity service and a test-owned hub authorization callback.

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

## Candidate post-fix hosted acceptance and harness correction

- The earlier candidate head 10bc655511df55de4e63bfd68459d794a7cb2f27 failed the test-observation assertion with checks=[] because the test inspected the callback log immediately after resolving the deferred sync read. It aborted before denial/no-payload assertions; this was a test synchronization defect, not evidence of a delivered replay or an ineffective runtime guard.
- The test now awaits expiredSessionCheckObserved, resolved by the actual inactive-session authorization callback, before asserting the post-read session check and generic denial/no-sensitive-data outcome.
- Final exact-head candidate source: 1a3e651d855ec65c1c13a0fbf4d0f587bca52d62.
- Push workflow [#47266356147](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47266356147) and PR-context workflow [#47266360425](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47266360425) both completed successfully across all applicable jobs.
- Node.js 22.23.4 and 24.22.1: **1,184/1,184 tests each, zero failures and zero skips**; both npm audit scopes reported **zero vulnerabilities**.
- Hosted PostgreSQL/Memgraph integration: **272/272 tests across 47 serialized files, zero skips**. The F1.103 regression passed **1/1, zero skips** on both exact-head push and PR runs: the active-session positive control delivered as authorized; after the real persisted session expired during a paused reconciliation read, the post-read hub/document checks observed the expired session, returned the generic forbidden document error, and delivered no protected replay/snapshot payload.
- Browser editor/accessibility smoke: **9/9**; PostgreSQL-backed collaboration browser qualification: **4/4**; CodeQL and candidate CI evidence consolidation: **passed**.
- Non-mainline dependency/SBOM attestation was skipped by repository policy. Exact-main signed Sigstore lockfile/provenance and CycloneDX SBOM attestations subsequently passed on workflow #47269599592.

## Local validation

- Focused WebSocket, tenant-isolation and Redis tests: **41 passed, 0 failed, 0 skipped**.
- Full serial top-level Node unit suite: **1,181 passed, 0 failed, 3 platform-conditional skips** (1,184 total).
- Artifact verifier: **241 required paths** and **331 JavaScript files syntax-checked**.
- Runtime and integration test syntax checks passed, including the updated asynchronous post-read authorization assertion.
- Tenant-isolation inventory generator and freshness check passed: **28 families, 80 route patterns, 25 source files, 73 referenced test files**.
- `git diff --check` passed.

The local PostgreSQL characterization is conditionally skipped because this workstation has no disposable `DATABASE_URL`. That local skip is not counted as a pass. Hosted post-fix PostgreSQL execution passed 1/1 with zero skips on exact PR head and exact mainline.

## Exact-head validation, merge and exact-main post-merge evidence

**PASS — final PR head ba6a55e8bc18fce5645178c4e57dfb446ef4b070.** Exact-head push #47267468950 and PR-context #47267475131 passed all applicable jobs. Node 22/24 each passed 1,184/1,184 with zero skips; npm audits reported zero vulnerabilities; hosted PostgreSQL/Memgraph passed 272/272 across 47 files with zero skips; F1.103 post-fix expiry regression passed 1/1 with zero skips; browser 9/9; collaboration browser 4/4; CodeQL and candidate evidence consolidation passed. Non-mainline attestation was skipped by policy.

**MERGED — runtime PR commit dfda97f5f910d21fcd481654f398613638d5cb7a.** PR #412 was squash-merged from final head ba6a55e8bc18fce5645178c4e57dfb446ef4b070; the signed GitHub merge commit has prior main f27163c918e84e7f01c61a8195ca5c5e88bab7b0 as its parent. No formal approval was recorded; the repository ruleset required zero approving reviews and the required checks passed.

**DOCUMENTATION MERGED — PR #413 commit f1be983408456d4df82738ba09a9656ff31a8b0b.** The follow-up reconciled the README, roadmaps, report/design/plan and generated tenant-isolation inventory. Exact-main workflow [#47272616534](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47272616534) passed 7/7 jobs on f1be983408456d4df82738ba09a9656ff31a8b0b, including PostgreSQL/Memgraph 272/272 across 47 files, F1.103 regression 1/1, Node 22/24, browser/accessibility, CodeQL, signed supply-chain attestations, and canonical evidence consolidation ([readiness #15812036524](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47272616534/artifacts/15812036524); [supply-chain #15812380657](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47272616534/artifacts/15812380657)).

**PASS — exact-main workflow [#47269599592](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47269599592).** The merge-SHA workflow passed **7/7 jobs**: Node 22/24 each passed 1,184/1,184 with zero failures/skips; hosted PostgreSQL/Memgraph passed 272/272 across 47 serialized files with zero skips; the dedicated F1.103 regression passed 1/1 with zero skips; browser/accessibility smoke passed 9/9; CodeQL passed; both npm audit scopes reported zero vulnerabilities; Sigstore signed lockfile/provenance and CycloneDX SBOM attestations were uploaded and verified ([attestation #76194593](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/attestations/76194593)); canonical CI evidence consolidation passed and published readiness artifact [#15810382434](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47269599592/artifacts/15810382434).

## Scope and assurance limits

F1.103 is limited to WebSocket collaboration reconciliation/replay/snapshot delivery after a protected sync read. It does not claim to establish all WebSocket membership, reconnect/replay, cross-instance delivery, REST sync or durable event-delivery semantics. REST GET sync, REST POST append and WebSocket operation append remain the distinct F1.100/F1.101/F1.102 increments.

This is maintainer-led remediation, not independent security assurance. Independent tenant review #14 and platform assessment #25 remain OPEN / NOT PERFORMED; dependency/license review #23 remains PARTIAL; parent #124 remains open. The generated inventory is a maintainer navigation aid, not independent coverage proof.

No schema/migration, dependency/lockfile, route, public API, message-shape, protocol, package-version or SemVer change is included. Package 0.6.2 remains private/unreleased. Production remains **NO-GO / NOT_PRODUCTION_CERTIFIED**. No release, tag, publication, deployment or production promotion is authorized.
