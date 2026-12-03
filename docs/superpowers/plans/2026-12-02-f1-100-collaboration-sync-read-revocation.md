# F1.100 Implementation Plan — Collaboration Sync Read Revocation

## Objective

Fix the reproduced `GET /api/v1/pages/:pageId/collaboration/sync` capability-revocation race without expanding into the adjacent POST mutation route or realtime protocol.

## Work plan and status

| Step | Work | Status |
|---|---|---|
| 1 | Trace route, identity capability check, PostgreSQL store query, existing site-first helpers and collaboration test seams. | Complete |
| 2 | Add a deterministic pre-fix PostgreSQL barrier characterization and prove the stale 200 response. | Complete — hosted workflow #47036188181; 1/1 characterization, zero skips. |
| 3 | Create issue #403 under parent #124 with exact source finding, evidence, acceptance criteria and explicit scope. | Complete |
| 4 | Factor the existing content capability scope logic into a reusable helper and add the transaction-bound edit-scope wrapper. | Complete locally |
| 5 | Allow `getCollaborationSync` to use an optional transaction queryable while preserving pool-backed defaults. | Complete locally |
| 6 | Revalidate edit scope, draft state and creator ownership in the same transaction/queryable as the sync store read; fail closed in production if transactional capability is absent. | Complete locally |
| 7 | Replace the pre-fix test with post-fix revocation, site-wide edit, own-content, foreign-owner and queryable-binding controls. | Complete — hosted PostgreSQL regression passed 5/5, zero skips, in workflow #47041687654. |
| 8 | Regenerate tenant route inventory and keep design, report, readme and both roadmaps consistent. | Complete — 28 families / 80 route patterns / 22 source files / 66 test files; current source and test digests recorded in the report. |
| 9 | Run the full serial unit suite, artifact verifier, generated-inventory check and focused regression suite. | Complete — 1,177 unit tests passed, zero failures, 3 conditional skips; focused collaboration/community suite 46 passed, zero failures, 1 local PostgreSQL skip; verifier 241 paths / 327 JavaScript files. |
| 10 | Push exact implementation head and require hosted PostgreSQL/Memgraph, Node 22/24, browser/accessibility, CodeQL and evidence-consolidation success. | Complete — push workflow #47041687654 passed on 3c6d360e83933bd90f425d8a79ea189e8a3e36e3; 258/258 live integration tests, zero skips. |
| 11 | Create and ready the PR only after exact-head hosted checks are green; keep issue #403 and parent #124 open until merge. | PR #404 is ready for review. Implementation-bearing runtime code passed exact-head push and PR CI; this follow-on is documentation-only. Human review/approval and branch protections remain the merge gate. |

## Files expected to change

- `apps/api/src/server.js`
- `packages/community/src/workflows.js`
- `packages/db/src/postgres-store.js`
- `test/integration/tenant-collaboration-sync-read-authorization.integration.test.js`
- `docs/security/tenant-isolation-route-inventory.catalog.json`
- Generated inventory JSON and Markdown capability map
- `docs/README.md`, `docs/ROADMAP.md`, `docs/IMPLEMENTATION-ROADMAP.md`
- This design, plan and the F1.100 implementation report

No new dependency, migration, schema file or package version change is expected.

## Validation commands

From the repository root:

```powershell
node --check apps/api/src/server.js
node --check packages/community/src/workflows.js
node --check packages/db/src/postgres-store.js
node --check test/integration/tenant-collaboration-sync-read-authorization.integration.test.js
node scripts/verify.js
node --test --test-concurrency=1 test/*.test.js
node scripts/generate-tenant-isolation-route-inventory.js --check
node --test test/community-workflows.test.js test/collaboration-api.test.js test/collaboration.test.js test/studio-collaboration.test.js test/integration/tenant-collaboration-sync-read-authorization.integration.test.js
git diff --check
```

The local PostgreSQL integration fixture is conditional on `DATABASE_URL` and `VIRGOSCORPIO_HUB_RUN_POSTGRES_INTEGRATION=true`. Its local skip must not be represented as a successful live database test; exact-head hosted CI must execute it with zero skips.

## Acceptance and release controls

- The hosted post-fix race returns 403 and never invokes the sync store read after capability revocation.
- Site-wide and creator-only positive controls pass; foreign-owner access is denied.
- Both the page read and synchronization read receive the same transaction queryable.
- Existing caller defaults and non-production adapter fallback remain compatible.
- No schema, migration, dependency, lockfile, public API, response, protocol, or SemVer change.
- No merge, release, deployment, package publication or SemVer bump without the applicable human and repository approvals.
- Maintainer CI is not independent review; #14 and #25 remain separate and production remains NO-GO until all gates are satisfied.
