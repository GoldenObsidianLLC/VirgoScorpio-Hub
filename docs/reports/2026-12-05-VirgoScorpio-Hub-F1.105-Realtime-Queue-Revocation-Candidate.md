# F1.105 — real-time event delivery after authorization revocation

**Status:** implementation candidate on `security/f1-105-realtime-queue-revocation-2026-12-05`; issue [#429](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/429) is OPEN; not merged.
**Base:** GitHub main `41370b022dda5ccda713ce87c0ad2ee0659be934` (documentation-only PR #428 after code-bearing F1.104 SHA `fc571f59d96c4e5435015bf23e2419a6e358c614`).
**Release decision:** no SemVer change; package 0.6.2 remains private/unreleased; production remains NOT_PRODUCTION_CERTIFIED / NO-GO.

## Summary

F1.105 closes a delivery-boundary gap in the real-time subscription lifecycle. Authorization invalidation already removed affected subscriptions from the hub, but pending queue entries remained readable. An event that had been resolved from an async iterator could also reach the WebSocket or SSE transport after a concurrent revocation. Queue removal alone was therefore not a sufficient delivery guarantee.

The candidate makes authorization-driven close discard pending backlog and exposes a synchronous subscription-liveness check. WebSocket and SSE gateways check that state immediately before writing, including after awaited synchronization or transport backpressure. The existing bounded slow-consumer behavior remains a separate policy.

## Reproduction against pre-fix main

The source reproduction was run locally against exact main `41370b022dda5ccda713ce87c0ad2ee0659be934`:

1. Create a real-time hub with an allow-all subscription authorizer.
2. Subscribe to a site-scoped `document:<contentId>` topic with a session ID.
3. Publish a `document.operation` while the iterator has not consumed the queued event.
4. Call `invalidateAuthorization({ sessionId })`; the hub reports `{ revoked: 1 }` and its subscriber count falls to zero.
5. Read the iterator.

**Observed:** `iterator.next()` still returned `done: false` with the previously queued operation and protected document content, despite the subscription having been removed. This was reproduced without PostgreSQL or an external provider.

A second pre-fix WebSocket regression closed a document subscription after the successful hub reauthorization returned but before the gateway began the subscription pump. The gateway incorrectly sent `document.joined` instead of refusing the revoked subscription. Both test-first regressions failed on the unmodified base as expected.

## Root cause

- `packages/realtime/src/event-hub.js`: queue `close()` marked the queue closed but retained its buffered `items`; `next()` returned a queued item before checking the closed flag.
- `invalidateAuthorization()` and failed/expired `reauthorize()` closed subscriptions but did not discard pending data.
- WebSocket document and base-event pumps, and the SSE pump, did not synchronously verify that a subscription remained active immediately before transport delivery.
- An event already resolved from an async iterator is no longer in the queue. Clearing the queue alone cannot retract it, so the gateway needs a separate active-state check.

## Candidate implementation

### Queue and subscription lifecycle

- `createAsyncQueue.close(error, { discardPending = true })` discards buffered entries by default and does so even when a prior close has already marked the queue closed. This permits a later authorization close to escalate an earlier non-security close and clear remaining backlog.
- Hub subscriptions expose synchronous `isActive()`, true only while the subscription remains active and registered.
- Session/principal/site invalidation, reauthorization denial and natural session expiry explicitly discard pending queue entries.
- Slow-consumer overflow remains explicit: it closes with `discardPending: false` to preserve the existing bounded accepted-frame / 429 diagnostic contract. This does not authorize transport delivery after close.

### Transport delivery boundary

A small shared helper, `packages/realtime/src/subscription-state.js`, performs a fail-closed synchronous active-state check. The WebSocket gateway uses it for initial subscription validation, document join/reconciliation/replay, document operation and reload delivery, acknowledgements, document pump events, the presence/event pump and heartbeat handling. The SSE gateway validates its subscription and checks liveness both before writing and after awaiting response drain. An inactive or unsupported injected adapter is not allowed to deliver.

### Documentation and contract

The architecture and real-time foundation documentation now specify the required injected-hub contract: each subscription exposes synchronous `isActive()`, and authorization close becomes inactive immediately and discards pending data. The roadmap, docs index, README, release-readiness notes, changelog candidate entry and this report distinguish the unmerged F1.105 candidate from the merged F1.104 runtime baseline.

## Regression coverage

- Hub invalidation discards buffered protected events.
- Failed reauthorization and natural session expiry discard buffered events.
- A document subscription revoked after hub reauthorization but before the WebSocket pump starts is rejected; no queued document operation is sent.
- An SSE event already dequeued by its iterator is not written after authorization invalidation.
- Existing active-subscription delivery, normal document join/replay, heartbeat reconciliation and slow-consumer behavior remain covered by the full focused real-time test files.

## Local validation

On Windows / Node.js `26.12.1`, the focused hub, WebSocket and SSE files passed **42/42 tests, 0 failures, 0 skips**:

```text
node --test test/realtime.test.js test/realtime-websocket.test.js
tests 42
pass 42
fail 0
skipped 0
```

The full serial top-level unit/security suite then passed **1,190/1,193 tests**, with **0 failures and 3 platform/environment-conditional skips**:

```text
node --test --test-concurrency=1 test/*.test.js
tests 1193
pass 1190
fail 0
skipped 3
```

The repository verifier passed **241 required paths / 333 JavaScript files syntax-checked**. Generated tenant-isolation inventory freshness passed at **28 families / 80 route patterns / 26 source files / 75 test files** (source SHA-256 `bb735de1c85e06ee6d36a6cc4519226290c9beeac28da098abe1f13a41e9d494`). All relative Markdown links in 10 changed Markdown files resolve, and `git diff --check` passes. The two core regressions were observed failing before the implementation change.

The exact-head dual-runtime GitHub CI, hosted integration/browser/CodeQL/evidence checks, and exact-main signed-attestation run remain required before this candidate can be considered merged. Local tests are maintainer evidence, not independent security review. The local Windows environment has no configured `DATABASE_URL`; no local PostgreSQL/Memgraph result is claimed or needed for these deterministic queue/transport regressions. The EnginEx git submodule was initialized at its repository-pinned revision `d99e021f55664f006b5e65b4a58202f9c7bc4f4b`; the submodule gitlink is not changed by this candidate.

## Scope and release boundary

No schema, migration, dependency, lockfile, public HTTP contract, external provider contract, package version or SemVer change is intended. This is a maintainer-led in-process event queue and transport delivery hardening change. It does not establish that distributed Redis invalidation is at-most-once reliable, certify multi-instance production topology, replace REST authorization, or close independent tenant/site review #14, platform security assessment #25 or dependency/license review #23. Parent issue #124 remains open.

Package `virgoscorpio-hub@0.6.2` remains private and unreleased. No tag, publication, deployment, production-data use or production promotion is authorized. Formal readiness remains 8 PASS / 2 PARTIAL / 14 MISSING_EVIDENCE, `readyForProduction=false`, NOT_PRODUCTION_CERTIFIED / NO-GO.
