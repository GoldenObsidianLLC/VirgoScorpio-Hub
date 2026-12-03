# F1.101 Implementation Plan — Collaboration Operation Write Revocation

## Objective

Fix the reproduced `POST /api/v1/pages/:pageId/collaboration/operations` capability-revocation race. Reuse the F1.100 transaction-time edit helper now merged into main; base the implementation on current main. Do not broaden into WebSocket/realtime authorization.

## Work plan and status

| Step | Work | Status |
|---|---|---|
| 1 | Trace POST route, preflight edit check, native PostgreSQL append transaction, publisher, helper and idempotency/sequence contracts. | Complete |
| 2 | Add deterministic pre-fix PostgreSQL barrier characterization. | Complete — hosted workflow #47136437670; 1/1, zero skips. |
| 3 | Create issue #405 under parent #124 and record F1.100 stacked dependency. | Complete |
| 4 | Reuse F1.100's transaction-time edit-scope helper; bind definitive authorization and locked page ownership/status. | Implemented locally; hosted post-fix check pending |
| 5 | Refactor native append to accept a caller-owned queryable; retain store-owned default via shared `withTransaction`. | Implemented locally; store contract tests pass |
| 6 | Keep publisher after commit; preserve idempotency, sequence/reload and response contracts. | Implemented locally; focused unit coverage passes |
| 7 | Replace pre-fix test with revocation, site-wide, own-content, foreign-owner, duplicate and publisher-after-commit controls. | Implemented locally; local PostgreSQL fixture conditionally skipped without DATABASE_URL |
| 8 | Run focused tests, full serial suite and artifact verifier. | Complete — focused collaboration/API/store 35 passed / 0 failed / 1 expected local PostgreSQL skip; saved-page AI context 6/6; full serial suite 1,180 passed / 0 failed / 3 platform skips; verifier 241 paths / 329 JS. |
| 9 | Synchronize inventory catalog/JSON/Markdown map, README, roadmaps, report, design and plan. | Complete — 28 families / 80 routes / 23 source files / 70 referenced tests; 136 relative Markdown links across seven current docs resolve. |
| 10 | Rebase the implementation onto current main after F1.100 merges and reconcile generated inventory/catalog/Markdown. | Complete — rebased onto main `2f83a863799a408359ef9410be88dd4121fedac5`; inventory regenerated at 28 families / 80 routes / 23 sources / 70 referenced tests. |
| 11 | Require exact-head hosted PostgreSQL/Memgraph, Node 22/24, browser editor smoke, CodeQL and evidence consolidation. | Push workflow #47180570103 passed on 81e6b5f08a04c2fa74ae0cf8aed9225fa66135d0: Node 22/24 each 1,183/1,183; hosted integration 270/270 across 45 files, zero skips; F1.101 6/6; F1.100 5/5; browser 9/9; CodeQL and evidence consolidation passed. PR-context workflow pending. |
| 12 | Update PR and merge only after all required exact-head checks pass; keep #405/#124 open until merge. | PR #406 targets main and is ready for review. Merge only after exact-head PR-context checks pass and repository protections are satisfied. |

## Files expected to change

- `apps/api/src/server.js`
- `packages/db/src/postgres-store.js`
- `test/helpers/tenant-read-authorization.js`
- `test/integration/tenant-collaboration-operation-write-authorization.integration.test.js`
- `test/collaboration.test.js`
- Tenant-isolation catalog and generated inventory JSON/Markdown
- `docs/README.md`, `docs/ROADMAP.md`, `docs/IMPLEMENTATION-ROADMAP.md`
- F1.101 report, design and this plan

No new dependency, migration, schema file or package version change is expected.

## Validation commands

```powershell
node --check apps/api/src/server.js
node --check packages/db/src/postgres-store.js
node --check test/helpers/tenant-read-authorization.js
node --check test/collaboration.test.js
node --check test/integration/tenant-collaboration-operation-write-authorization.integration.test.js
node --test test/collaboration-api.test.js test/collaboration.test.js test/studio-collaboration.test.js test/content-owner-store.test.js test/content-type-isolation-store.test.js test/integration/tenant-collaboration-operation-write-authorization.integration.test.js
node scripts/verify.js
node --test --test-concurrency=1 test/*.test.js
node scripts/generate-tenant-isolation-route-inventory.js --check
git diff --check
```

The local PostgreSQL integration fixture requires `DATABASE_URL` and `VIRGOSCORPIO_HUB_RUN_POSTGRES_INTEGRATION=true`. The workstation has no disposable DATABASE_URL; the local skip is not counted as success. Exact-head hosted PostgreSQL must execute the fixture with zero skips.

## Acceptance and release controls

- Hosted post-fix revocation returns 403 after waiting for the competing role transaction, with no durable or publication side effects.
- Active site-wide and owner-only positive controls pass; foreign-owner access is denied.
- Duplicate operation idempotency remains stable and does not fan out twice.
- Locked page read and append share one queryable; publisher observes committed state.
- Store-owned default transaction and caller-owned transaction queryable both pass unit contract tests.
- No schema/migration, dependency, lockfile, route, public API, response, protocol or SemVer change.
- PR #406 is rebased onto current main `2f83a863799a408359ef9410be88dd4121fedac5`; do not merge until required checks on its new exact head pass.
- No merge, release, deployment, publication, tag or SemVer bump without required human/repository approvals.
- Maintainer CI is not independent review; #14/#25 remain separate and production remains NO-GO.
