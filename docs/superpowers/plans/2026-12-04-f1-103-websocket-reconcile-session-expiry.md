# F1.103 Implementation Plan — WebSocket Reconciliation Session Expiry

## Objective

Prevent WebSocket collaboration replay or snapshot disclosure after the authenticated session or document grant expires while an awaited PostgreSQL sync read is in flight. Reuse existing hub and document authorization services and preserve the realtime gateway's current protocol and recovery behavior.

## Work plan and status

| Step | Work | Status |
|---|---|---|
| 1 | Trace WebSocket join, document pump, reconciliation, replay/snapshot delivery, hub reauthorization, session validation and explicit invalidation paths. | Complete — source review on pre-merge main `f27163c918e84e7f01c61a8195ca5c5e88bab7b0`; F1.103 is now in merged main `dfda97f5f910d21fcd481654f398613638d5cb7a`. |
| 2 | Add a deterministic pre-fix PostgreSQL characterization for natural session expiry during a pending reconciliation read. | Complete — clean mainline characterization head 6c24131b57ac0007fe5ac4e7d512ed6073038beb; workflow #47255316197 passed targeted PostgreSQL 1/1 and live integration 272/272 across 47 files, zero skips. The overall push run failed only on stale inventory in Node unit jobs. |
| 3 | Record the bounded finding under parent #124. | Complete — issue #411 closed after runtime PR #412 merged at dfda97f5f910d21fcd481654f398613638d5cb7a; documentation/inventory PR #413 then merged at f1be983408456d4df82738ba09a9656ff31a8b0b. Parent #124 remains open for the next bounded review tranche. |
| 4 | Add a gateway-local reauthorization helper and call it after the awaited sync read, before replay or snapshot delivery. | Implemented in gateway commit f6763804380a616666112f1e8f855af8e4463af8; validated by exact-head hosted PostgreSQL expiry regression. |
| 5 | Assert post-fix generic denial/no-sensitive-data and instrument the final post-read session check. | Complete — corrected test awaits the explicit inactive-session callback signal; exact-head push #47266356147 and PR #47266360425 both passed F1.103 PostgreSQL regression 1/1, zero skips. |
| 6 | Preserve authorized behavior, single-flight reconciliation, sequence-gap and heartbeat recovery, reload/snapshot protocol and existing error frames. | Complete — active-session positive control plus expired-session denial passed hosted PostgreSQL on exact head; broad integration 272/272 and PostgreSQL collaboration browser 4/4. |
| 7 | Run syntax checks, focused tests, full serial suite and artifact verifier. | Complete locally — focused WebSocket/tenant/Redis suite 41/41; prior full serial suite 1,181 passed / 0 failed / 3 platform skips; verifier 241 paths / 331 JS files. PostgreSQL integration skips locally without DATABASE_URL. |
| 8 | Regenerate source-anchored inventory and synchronize README, roadmaps, report, design and plan. | Complete locally — 28 families / 80 routes / 25 sources / 73 tests; generator and --check pass. Seven Markdown files: 139 relative links, zero missing; git diff --check passes. |
| 9 | Commit and push the rebased candidate branch; require exact-head push/PR CI including hosted post-fix PostgreSQL barrier. | Complete — final head 1a3e651d855ec65c1c13a0fbf4d0f587bca52d62; push #47266356147 and PR-context #47266360425 both passed all applicable required jobs. |
| 10 | Create/update PR #412 and parent #124 with exact-head evidence and review/release boundaries. | Complete — PR #412 updated with corrected pre-fix proof, test-harness correction and exact-head acceptance; issue #411 and parent #124 updated. |
| 11 | Merge only after required checks and repository protections pass. | Complete — PR #412 squash-merged at dfda97f5f910d21fcd481654f398613638d5cb7a from final PR head ba6a55e8bc18fce5645178c4e57dfb446ef4b070. The repository ruleset required zero approving reviews; exact-head and exact-main checks passed. |
| 12 | Rerun exact-main CI, signed supply-chain attestation and canonical evidence consolidation after merge. | Complete — runtime exact-main workflow #47269599592 passed 7/7 jobs on dfda97f5f910d21fcd481654f398613638d5cb7a, including signed Sigstore lockfile/provenance and CycloneDX SBOM attestation plus canonical evidence consolidation (artifact #15810382434). Documentation merge PR #413 exact-main workflow #47272616534 also passed 7/7 jobs with signed lockfile/SBOM attestations and canonical evidence (readiness artifact #15812036524). |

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

The PostgreSQL regression requires `DATABASE_URL` and `VIRGOSCORPIO_HUB_RUN_POSTGRES_INTEGRATION=true`. This workstation has no disposable `DATABASE_URL`; the local skip is not proof. The final PR-head and exact-main hosted PostgreSQL workflows both executed the regression with zero skips.

## Acceptance criteria

- [x] Corrected pre-fix PostgreSQL barrier proves replay after updating the exact persisted session row with UPDATE ... RETURNING and confirming isSessionActive=false; accepted proof is clean-mainline head 6c24131b57ac0007fe5ac4e7d512ed6073038beb / workflow #47255316197 (targeted 1/1, hosted live integration 272/272, zero skips). The earlier #47237227447 fixture is invalid and withdrawn.
- [x] Post-fix hosted regression returns generic forbidden and sends no replay operation or snapshot after expiry, with 1/1 zero skips on exact-head push and PR workflows #47266356147/#47266360425.
- [x] Active-session replay positive control succeeds before the expired-session race; verified by the dedicated PostgreSQL regression on both exact-head workflows.
- [x] Single-flight heartbeat/sequence-gap reconciliation and local-operation deduplication remain unchanged.
- [x] Final PR-head push/PR-context #47267468950/#47267475131 and exact-main #47269599592 pass. Node 22/24 (1,184/1,184 each), hosted PostgreSQL/Memgraph (272/272, zero skips), F1.103 regression (1/1), browser/accessibility (9/9), collaboration browser (4/4), CodeQL, zero-vulnerability npm audits, signed exact-main lockfile/SBOM attestations and canonical evidence consolidation all pass.
- [x] Generated inventory is fresh and all current Markdown relative links resolve; the catalog/map generator and --check pass.
- [x] PR #412 merged after all applicable exact-head checks passed.
- [x] Exact-main signed lockfile/SBOM attestation and consolidated evidence succeeded on workflow #47269599592.

## Assurance and release controls

F1.103 is maintainer-led remediation, not independent assurance. Independent tenant review #14 and platform assessment #25 remain NOT PERFORMED; dependency/license review #23 remains PARTIAL; parent #124 remains open. Package 0.6.2 remains private/unreleased. No SemVer bump, tag, publication, deployment or production promotion is authorized. Production remains NO-GO / NOT_PRODUCTION_CERTIFIED.
