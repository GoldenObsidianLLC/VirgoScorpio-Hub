# F1.103 Implementation Plan — WebSocket Reconciliation Session Expiry

## Objective

Prevent WebSocket collaboration replay or snapshot disclosure after the authenticated session or document grant expires while an awaited PostgreSQL sync read is in flight. Reuse existing hub and document authorization services and preserve the realtime gateway's current protocol and recovery behavior.

## Work plan and status

| Step | Work | Status |
|---|---|---|
| 1 | Trace WebSocket join, document pump, reconciliation, replay/snapshot delivery, hub reauthorization, session validation and explicit invalidation paths. | Complete — source review on main `f27163c918e84e7f01c61a8195ca5c5e88bab7b0`. |
| 2 | Add a deterministic pre-fix PostgreSQL characterization for natural session expiry during a pending reconciliation read. | Complete — original pre-fix source SHA `1ad6bbb0d1ccd688a14633be6f66843e15455c0c`; exact-head PR workflow #47237227447. Targeted case 1/1, zero skips; full hosted integration 272/272 across 47 files, zero skips. |
| 3 | Record the bounded finding under parent #124. | Complete — issue #411. The GitHub issue body still needs the latest evidence/update comment synchronized. |
| 4 | Add a gateway-local reauthorization helper and call it after the awaited sync read, before replay or snapshot delivery. | Implemented — rebased code commit `f6763804`. Rechecks hub subscription, current document entry, then the narrower document/session/edit/owner grant last. |
| 5 | Replace the pre-fix leak expectation with a post-fix generic-denial/no-sensitive-data assertion. | Implemented — same PostgreSQL integration test; hosted post-fix zero-skip execution pending. |
| 6 | Preserve current authorized behavior, single-flight reconciliation, sequence-gap and heartbeat recovery, reload/snapshot protocol, and existing error frames. | Added real active-session positive control: sequence-1 operation delivered over the joined WebSocket before the second operation is held for post-expiry replay denial. Focused local WebSocket suite passed 27/27; hosted post-fix positive/negative controls remain required. |
| 7 | Run syntax checks, focused tests, full serial suite and artifact verifier. | Complete locally — 27 focused WebSocket/tenant-isolation tests passed; full serial suite 1,181 passed / 0 failed / 3 platform skips (1,184 total); verifier 241 required paths / 331 JavaScript syntax checks. |
| 8 | Regenerate the source-anchored tenant inventory and synchronize README, roadmaps, report, design and plan. | In progress — inventory generator reports 28 families / 80 route patterns / 25 source files / 73 referenced tests; catalog/map and README/roadmaps/report/design have been updated. Markdown links and final inventory freshness still need a final joint check. |
| 9 | Commit and push the rebased candidate branch; require exact-head push/PR CI including hosted post-fix PostgreSQL barrier. | Pending — rebased branch base is main `f27163c918e84e7f01c61a8195ca5c5e88bab7b0`; final source SHA changes after documentation commit. Use force-with-lease to replace the earlier pre-rebase candidate branch. |
| 10 | Create/update PR #412 and parent #124 with exact-head evidence and explicit review/release boundaries. | Pending — no F1.103 PR created yet; issue #411 is open. |
| 11 | Merge only after required checks and repository protections pass. | Pending — do not merge until the dedicated post-fix hosted PostgreSQL test passes with zero skips, all required status checks are green, and the exact PR head is confirmed. |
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

- [x] Pre-fix hosted PostgreSQL race reproduced after actual `auth_sessions.expires_at` expiry while reconciliation is paused.
- [ ] Post-fix hosted regression returns generic forbidden and sends no replay operation or snapshot after expiry.
- [ ] Active-session replay and snapshot behavior remains successful.
- [ ] Single-flight heartbeat/sequence-gap reconciliation and local-operation deduplication remain unchanged.
- [ ] Exact-head push and PR-context Node 22/24, hosted PostgreSQL/Memgraph, browser collaboration/accessibility, CodeQL and evidence consolidation pass.
- [ ] Generated inventory is fresh and all current Markdown relative links resolve.
- [ ] Merge only with all required repository checks and rules satisfied.
- [ ] Exact-main signed lockfile/SBOM attestation and consolidated evidence succeed after merge.

## Assurance and release controls

F1.103 is maintainer-led remediation, not independent assurance. Independent tenant review #14 and platform assessment #25 remain NOT PERFORMED; dependency/license review #23 remains PARTIAL; parent #124 remains open. Package 0.6.2 remains private/unreleased. No SemVer bump, tag, publication, deployment or production promotion is authorized. Production remains NO-GO / NOT_PRODUCTION_CERTIFIED.
