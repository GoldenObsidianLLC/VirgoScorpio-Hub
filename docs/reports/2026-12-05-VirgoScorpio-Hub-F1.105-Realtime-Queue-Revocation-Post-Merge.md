# F1.105 — real-time event delivery after authorization revocation

**Status:** merged by [PR #430](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/430) on 5 December 2026 UTC; issue [#429](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/429) is CLOSED.
**Main merge commit:** `0d106fa16f06d6d618060d21d451a0eb0a284c61`; candidate head `d153d441b24f26c1fbc477bde06e94977627c5f7`.
**Validation:** exact-head PR workflow #47488391925 and push workflow #47488367315 passed; post-merge exact-main workflow #47488947846 passed **7/7 jobs** on the merged main SHA.
**Release decision:** no SemVer change; package 0.6.2 remains private/unreleased; production remains NOT_PRODUCTION_CERTIFIED / NO-GO.

## Post-merge verification

PR #430 was merged at `2026-12-05T06:26:34Z`; merge commit `0d106fa16f06d6d618060d21d451a0eb0a284c61` is the mainline runtime source. GitHub automatically closed issue #429 at `2026-12-05T06:26:38Z` through the PR's `Closes #429` reference.
GitHub recorded no formal review submission or independent reviewer approval on PR #430. The implementation and automated CI evidence are maintainer-led; independent tenant/site review #14 and platform security assessment #25 remain open and are not represented as completed.


Both exact-head candidate workflows passed all required checks: push [#47488367315](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47488367315) and PR-context [#47488391925](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47488391925). Each completed dual-runtime Node 22/24 tests, hosted PostgreSQL/Memgraph integration, browser/accessibility smoke, CodeQL and candidate evidence consolidation. Feature-branch lockfile/SBOM attestation was skipped under the expected mainline-only attestation policy.

Exact-main workflow [#47488947846](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47488947846) completed successfully with **7/7 jobs** on main SHA 0d106fa16f06d6d618060d21d451a0eb0a284c61. Node 22.23.4 and 24.22.1 each passed 1,193/1,193 Hub tests and 94/94 EnginEx tests. Hosted PostgreSQL/Memgraph passed 273/273 live integration tests with zero failures/skips; 22/22 fresh and 22/22 idempotent migrations passed. Browser/accessibility, CodeQL, signed lockfile/SLSA provenance, signed CycloneDX SBOM and exact-source evidence consolidation passed.

See readiness artifact [#15920165272](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47488947846/artifacts/15920165272), signed supply-chain artifact [#15919562263](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47488947846/artifacts/15919562263), and live DB evidence [#15919637379](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47488947846/artifacts/15919637379). Verified lockfile SHA-256: 2161e973aa69dd39bff238fbc6815b29511fbf636ca5ada5242b5860229adc72. Verified CycloneDX SBOM SHA-256: a7b0a50f9b126a57c2fe3ed58379874ff15ff3b0520d57b6e70e2001cf710d1f. Source-bound readiness is 8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN; readyForProduction=false; NOT_PRODUCTION_CERTIFIED / NO-GO. The PARTIAL gates remain qualified dependency/license review #23 and service-less diagnostics (1 pass / 66 conditional skips per runtime). The hosted live-integration suite is a distinct 273/273 zero-skip PASS.

---
## Summary

F1.105 closes a delivery-boundary gap in the real-time subscription lifecycle. Authorization invalidation already removed affected subscriptions from the hub, but pending queue entries remained readable. An event that had been resolved from an async iterator could also reach the WebSocket or SSE transport after a concurrent revocation. Queue removal alone was therefore not a sufficient delivery guarantee.

The merged implementation makes authorization-driven close discard pending backlog and exposes a synchronous subscription-liveness check. WebSocket and SSE gateways check that state immediately before writing, including after awaited synchronization or transport backpressure. The existing bounded slow-consumer behavior remains a separate policy.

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

## Merged implementation

### Queue and subscription lifecycle

- `createAsyncQueue.close(error, { discardPending = true })` discards buffered entries by default and does so even when a prior close has already marked the queue closed. This permits a later authorization close to escalate an earlier non-security close and clear remaining backlog.

- Hub subscriptions expose synchronous `isActive()`, true only while the subscription remains active and registered.

- Session/principal/site invalidation, reauthorization denial and natural session expiry explicitly discard pending queue entries.

- Slow-consumer overflow remains explicit: it closes with `discardPending: false` to preserve the existing bounded accepted-frame / 429 diagnostic contract. This does not authorize transport delivery after close.

### Transport delivery boundary

A small shared helper, `packages/realtime/src/subscription-state.js`, performs a fail-closed synchronous active-state check. The WebSocket gateway uses it for initial subscription validation, document join/reconciliation/replay, document operation and reload delivery, acknowledgements, document pump events, the presence/event pump and heartbeat handling. The SSE gateway validates its subscription and checks liveness both before writing and after awaiting response drain. An inactive or unsupported injected adapter is not allowed to deliver.

### Documentation and contract

The architecture and real-time foundation documentation now specify the required injected-hub contract: each subscription exposes synchronous `isActive()`, and authorization close becomes inactive immediately and discards pending data. The roadmap, docs index, README, release-readiness notes, changelog and this report now record F1.105 as merged into main.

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

Both exact-head candidate CI workflows and the exact-main signed-attestation/readiness workflow #47488947846 passed. Local tests are maintainer evidence, not independent security review. The local Windows environment has no configured `DATABASE_URL`; no local PostgreSQL/Memgraph result is claimed or needed for these deterministic queue/transport regressions. The EnginEx git submodule was initialized at its repository-pinned revision `d99e021f55664f006b5e65b4a58202f9c7bc4f4b`; the submodule gitlink is not changed by PR #430.

## Scope and release boundary

No schema, migration, dependency, lockfile, public HTTP contract, external provider contract, package version or SemVer change was made. This is a maintainer-led in-process event queue and transport delivery hardening change. It does not establish that distributed Redis invalidation is at-most-once reliable, certify multi-instance production topology, replace REST authorization, or close independent tenant/site review #14, platform security assessment #25 or dependency/license review #23. Parent issue #124 remains open.

Package `virgoscorpio-hub@0.6.2` remains private and unreleased. No tag, publication, deployment, production-data use or production promotion is authorized. Exact-main readiness remains 8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN, readyForProduction=false, NOT_PRODUCTION_CERTIFIED / NO-GO.
