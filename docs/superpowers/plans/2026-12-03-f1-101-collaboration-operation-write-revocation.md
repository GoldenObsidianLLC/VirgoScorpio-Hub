# F1.101 Implementation Plan — Collaboration Operation Write Revocation

## Objective

Fix the reproduced `POST /api/v1/pages/:pageId/collaboration/operations` capability-revocation race. Stack the change on F1.100 / PR #404 so the transaction-time edit helper is reused. Do not broaden into WebSocket/realtime authorization.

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
| 8 | Run focused tests, full serial suite and inventory checks. | Complete locally — focused collaboration/API/store 35 passed / 0 failed / 1 expected local PostgreSQL skip; full serial suite 1,180 passed / 0 failed / 3 conditional skips; Stripe 14/14; inventory 2/2; verifier 241 paths / 328 JS. |
| 9 | Synchronize inventory catalog/JSON/Markdown map, README, roadmaps, report, design and plan. | Complete — 28 families / 80 route patterns / 22 source files / 67 referenced tests; 131 relative Markdown links across 10 updated docs resolve. |
| 10 | Commit and push the post-fix implementation. | Pending |
| 11 | Require exact-head hosted PostgreSQL/Memgraph, Node 22/24, browser editor smoke, CodeQL and evidence consolidation. | Pending — pre-fix hosted run only is complete; post-fix test must execute with zero skips |
| 12 | Open draft PR #405 only after post-fix push CI passes; target the F1.100 feature branch and keep #405/#124 open until merge. | Pending — PR not yet opened; PR #404 must merge before retargeting/rebasing this branch onto main |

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
- PR #405 remains stacked on the F1.100 branch until PR #404 merges; rebase/retarget to main and rerun exact-head CI afterwards.
- No merge, release, deployment, publication, tag or SemVer bump without required human/repository approvals.
- Maintainer CI is not independent review; #14/#25 remain separate and production remains NO-GO.
