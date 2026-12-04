# F1.103 Implementation Plan — WebSocket Reconciliation Session Expiry

## Objective

Prevent WebSocket collaboration replay or snapshot disclosure after the authenticated session or document grant expires while an awaited PostgreSQL sync read is in flight. Reuse existing hub and document authorization services and preserve the realtime gateway's current protocol and recovery behavior.

## Work plan and status

| Step | Work | Status |
|---|---|---|
| 1 | Trace WebSocket join, document pump, reconciliation, replay/snapshot delivery, hub reauthorization, session validation and explicit invalidation paths. | Complete — source review on main `f27163c918e84e7f01c61a8195ca5c5e88bab7b0`. |
| 2 | Add a deterministic pre-fix PostgreSQL characterization for natural session expiry during a pending reconciliation read. | Complete — clean mainline characterization head 6c24131b57ac0007fe5ac4e7d512ed6073038beb; workflow #47255316197 passed targeted PostgreSQL 1/1 and live integration 272/272 across 47 files, zero skips. The overall push run failed only on stale inventory in Node unit jobs. |
| 3 | Record the bounded finding under parent #124. | Complete — issue #411; draft PR #412 created. Latest issue comment and PR body still require final exact-head status synchronization. |
| 4 | Add a gateway-local reauthorization helper and call it after the awaited sync read, before replay or snapshot delivery. | Implemented in gateway commit f6763804380a616666112f1e8f855af8e4463af8; post-fix hosted acceptance pending. |
| 5 | Assert post-fix generic denial/no-sensitive-data and instrument the final post-read session check. | Test harness timing corrected locally: the assertion now awaits an explicit deferred resolved by the actual inactive-session authorization callback. Previous run #47255431916 read the check array too early (checks=[]) before callback completion; it did not reach the denial assertions. Fresh hosted rerun pending. |
| 6 | Preserve authorized behavior, single-flight reconciliation, sequence-gap and heartbeat recovery, reload/snapshot protocol and existing error frames. | Active-session positive control is in the hosted integration fixture; focused WebSocket/tenant/Redis suite passes 41/41 locally. Corrected post-fix PostgreSQL control pending hosted rerun. |
| 7 | Run syntax checks, focused tests, full serial suite and artifact verifier. | Complete locally — focused WebSocket/tenant/Redis suite 41/41; prior full serial suite 1,181 passed / 0 failed / 3 platform skips; verifier 241 paths / 331 JS files. PostgreSQL integration skips locally without DATABASE_URL. |
| 8 | Regenerate source-anchored inventory and synchronize README, roadmaps, report, design and plan. | Complete locally — 28 families / 80 routes / 25 sources / 73 tests; generator and --check pass. Seven Markdown files: 139 relative links, zero missing; git diff --check passes. |
| 9 | Commit and push the rebased candidate branch; require exact-head push/PR CI including hosted post-fix PostgreSQL barrier. | Pending — commit the corrected async test synchronization and refreshed inventory/docs, then push and rerun exact-head workflows. |
| 10 | Create/update PR #412 and parent #124 with exact-head evidence and review/release boundaries. | In progress — draft PR #412 exists; synchronize its body and parent #124 after exact-head post-fix validation. |
| 11 | Merge only after required checks and repository protections pass. | Pending — PR #412 must remain draft until the dedicated post-fix PostgreSQL test passes with zero skips, all required checks are green, and the exact head is confirmed. |
| 12 | Rerun exact-main CI, signed supply-chain attestation and canonical evidence consolidation after merge. | Pending — exact-main F1.102 docs merge run #47236461433 had all producers and attestation succeed but evidence aggregation failed because GitHub Actions API job metadata was unavailable. A successful exact-main consolidation is required after this change merges. |

## Files in scope

- `packages/realtime/src/websocket-gateway.js`
- `test/integration/tenant-websocket-reconcile-session-expiry.integration.test.js`
- `docs/security/tenant-isolation-route-inventory.catalog.json`
- `docs/security/TENANT-ISOLATION-ROUTE-CAPABILITY-MAP-2026-11-14.md`
- `artifacts/security/tenant-isolation-route-inventory.json`
- `docs/README.md`, `docs/ROADMAP.md`, `docs/IMPLEMENTATION-ROADMAP.md`
- F1.103 report, design and this plan

No schema/migration, dependency, lockfile, public route/API, WebSocket message-shape or protocol changes are intended.

## Validation commands

```powershell
node --check packages/realtime/src/websocket-gateway.js
node --check test/integration/tenant-websocket-reconcile-session-expiry.integration.test.js
node --test test/realtime-websocket.test.js test/realtime-tenant-isolation.test.js
node --test --test-concurrency=1 test/*.test.js
node scripts/verify.js
node scripts/generate-tenant-isolation-route-inventory.js --check
git diff --check
```

The PostgreSQL regression requires `DATABASE_URL` and `VIRGOSCORPIO_HUB_RUN_POSTGRES_INTEGRATION=true`. This workstation has no disposable `DATABASE_URL`; the local skip is not proof. Exact-head hosted post-fix integration must execute the regression with zero skips.

## Acceptance criteria

- [x] Corrected pre-fix PostgreSQL barrier proves replay after updating the exact persisted session row with UPDATE ... RETURNING and confirming isSessionActive=false; accepted proof is clean-mainline head 6c24131b57ac0007fe5ac4e7d512ed6073038beb / workflow #47255316197 (targeted 1/1, hosted live integration 272/272, zero skips). The earlier #47237227447 fixture is invalid and withdrawn.
- [ ] Post-fix hosted regression returns generic forbidden and sends no replay operation or snapshot after expiry.
- [ ] Active-session replay and snapshot behavior remains successful.
- [ ] Single-flight heartbeat/sequence-gap reconciliation and local-operation deduplication remain unchanged.
- [ ] Exact-head push and PR-context Node 22/24, hosted PostgreSQL/Memgraph, browser collaboration/accessibility, CodeQL and evidence consolidation pass.
- [ ] Generated inventory is fresh and all current Markdown relative links resolve.
- [ ] Merge only with all required repository checks and rules satisfied.
- [ ] Exact-main signed lockfile/SBOM attestation and consolidated evidence succeed after merge.

## Assurance and release controls

F1.103 is maintainer-led remediation, not independent assurance. Independent tenant review #14 and platform assessment #25 remain NOT PERFORMED; dependency/license review #23 remains PARTIAL; parent #124 remains open. Package 0.6.2 remains private/unreleased. No SemVer bump, tag, publication, deployment or production promotion is authorized. Production remains NO-GO / NOT_PRODUCTION_CERTIFIED.
