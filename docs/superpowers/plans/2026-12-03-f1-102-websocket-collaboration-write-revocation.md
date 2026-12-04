# F1.102 Implementation Plan — WebSocket Collaboration Write Revocation

## Objective

Fix the reproduced WebSocket `document.operation` authorization/write TOCTOU by making PostgreSQL transaction-time edit authorization definitive for every native WebSocket collaboration append. Reuse F1.100/F1.101 transaction and authorization patterns; preserve the protocol, after-commit publication, and adapter compatibility.

## Work plan and status

| Step | Work | Status |
|---|---|---|
| 1 | Trace WebSocket document authorization, hub reauthorization, append store, publisher, session lifecycle and site-first transaction helper. | Complete — source review on main `cf6398fc49534db155cc19a22fa1419c58f4b321`. |
| 2 | Add deterministic pre-fix PostgreSQL characterization for a revocation committed after the awaited hub reauthorization succeeds. | Complete — pre-fix commit `866dd5f503679fd6144f91bd95c2c18dbc9933d6`; workflow #47185978473; targeted 1/1 and full hosted integration 271/271, zero skips. |
| 3 | Record the bounded finding under parent #124. | Complete — canonical issue #408. Duplicate issue #407 was marked duplicate and closed. |
| 4 | Add an API-owned transaction-bound callback that reuses `getContentEditScopeInTransaction`, locks/rereads the page, preserves page/draft/creator checks, and passes the caller queryable to the existing append. | Implemented locally; exact-head hosted post-fix CI pending. |
| 5 | Extend `isSessionActive` to accept a caller-owned queryable and shared-lock the active session row for the duration of the append transaction. | Implemented locally; focused unit coverage passes; hosted revocation/session CI pending. |
| 6 | Inject the callback into the WebSocket gateway while preserving standalone/injected-store fallback and existing error/message shapes. | Implemented locally; existing WebSocket unit suite passes. |
| 7 | Replace the pre-fix characterization with positive site-wide, positive owner-only, foreign-owner, duplicate-idempotency, transaction-queryable, after-commit publication, and revocation/no-side-effect controls. | Implemented locally; the PostgreSQL fixture is conditionally skipped locally without DATABASE_URL; exact-head hosted test required. |
| 8 | Run syntax, focused suite, full serial suite, artifact verifier, inventory freshness and Markdown link checks. | Complete — syntax 5/5; focused 62 passed / 0 failed / 1 expected local DB skip; full serial 1,181 passed / 0 failed / 3 platform skips; verifier 241 required paths / 330 JS; inventory test 2/2; 139 relative links across seven docs, zero missing; `git diff --check` clean. |
| 9 | Regenerate inventory/catalog/JSON/map and synchronize README, both roadmaps, report, design and plan. | Complete — generated inventory 28 families / 80 routes / 25 sources / 72 tests; current documentation and generated map are synchronized. |
| 10 | Commit/push the candidate branch and require exact-head hosted push/PR workflows. | Complete — final head `0036de2283cc34aa3aa46358fb2c31c7de8098d3`; push #47225675035 and PR-context #47225683920 both passed all required jobs. Node 22/24 1,184/1,184 each, PG/Memgraph 271/271 zero skips, F1.102 1/1, browser 9/9, collaboration browser 4/4, CodeQL and evidence consolidation passed. Attestation skipped by non-mainline policy. |
| 11 | Merge only after all required exact-head checks and repository protections pass. | Complete — PR #409 merged by squash to main at c35b014be3ddcc2faa28e5c9f9c7594452e80415; issue #408 closed. |
| 12 | Rerun exact-main CI, signed dependency/SBOM attestation, evidence consolidation and reconcile current Markdown/inventory. | Complete — exact-main #47228313694 passed 7/7 jobs; Node 22/24 1,184/1,184; PG/Memgraph 271/271, zero skips; signed/verified attestations; docs updated to merged mainline. |

## Files changed

- `apps/api/src/server.js`
- `packages/realtime/src/websocket-gateway.js`
- `packages/auth/src/session-service.js`
- `test/session-service.test.js`
- `test/integration/tenant-websocket-collaboration-operation-authorization.integration.test.js`
- Tenant-isolation catalog and generated inventory JSON/Markdown
- `docs/README.md`, `docs/ROADMAP.md`, `docs/IMPLEMENTATION-ROADMAP.md`
- F1.102 report, design and this plan

No schema/migration, new dependency, lockfile, route, public API or protocol change is expected.

## Validation commands

```powershell
node --check apps/api/src/server.js
node --check packages/realtime/src/websocket-gateway.js
node --check packages/auth/src/session-service.js
node --check test/session-service.test.js
node --check test/integration/tenant-websocket-collaboration-operation-authorization.integration.test.js
node --test test/session-service.test.js test/integration/tenant-websocket-collaboration-operation-authorization.integration.test.js test/realtime-websocket.test.js test/realtime-tenant-isolation.test.js test/realtime.test.js test/redis-realtime.test.js
node --test --test-concurrency=1 test/*.test.js
node scripts/verify.js
node scripts/generate-tenant-isolation-route-inventory.js --check
git diff --check
```

The PostgreSQL regression requires `DATABASE_URL` and `VIRGOSCORPIO_HUB_RUN_POSTGRES_INTEGRATION=true`. The local workspace has no disposable `DATABASE_URL`; do not count its local skip as a pass. Hosted post-fix PostgreSQL CI must execute the test with zero skips.

## Acceptance and release controls

- Pre-fix hosted race reproduced; post-fix hosted race returns the generic WebSocket forbidden error without an append, publisher call or durable state change.
- Site-wide `content:edit` and owner-only `content:edit:own` controls pass; foreign-owner join is denied.
- Duplicate operation ID remains idempotent and does not fan out twice.
- Page lock, active session validation and append share one caller-owned queryable.
- Publisher observes committed state; no database lock is held across fanout.
- Session store default behavior remains pool-backed; other callers remain compatible.
- Exact-head push and PR workflows must pass hosted PostgreSQL/Memgraph, Node 22/24, audits, browser smoke, CodeQL and evidence consolidation before merge.
- No schema/migration, dependency, lockfile, route, public API, message shape, response, protocol or SemVer change.
- Package 0.6.2 remains private/unreleased. Independent review #14 and platform assessment #25 remain NOT PERFORMED; dependency/license review #23 remains PARTIAL; production remains NO-GO.
