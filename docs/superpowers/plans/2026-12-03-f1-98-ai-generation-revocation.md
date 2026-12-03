# F1.98 — AI Generation Revocation Implementation Plan

**Issue:** #399
**Design:** [F1.98 transaction-bound authorization design](../specs/2026-12-03-f1-98-ai-generation-revocation-design.md)
**Fixed base:** `origin/main` = `a1b5c49c44d85256ad78bbf23f48cad28fe55ae0`

## File map

| File | Responsibility |
|---|---|
| `apps/api/src/server.js` | Transaction-bound AI capability revalidation, policy lookup, quota reservation, and admission orchestration. |
| `packages/db/src/ai-task-store.js` | Allow native task creation to use an injected transaction queryable. |
| `test/integration/tenant-ai-task-read-authorization.integration.test.js` | Deterministic PostgreSQL revocation barrier and active-capability positive control. |
| `test/ai-task-store.test.js` | Prove `create` uses a supplied queryable. |
| `artifacts/security/tenant-isolation-route-inventory.json` | Generated source/test inventory output. |
| `docs/security/TENANT-ISOLATION-ROUTE-CAPABILITY-MAP-2026-11-14.md` | Generated route/capability map. |
| `docs/security/tenant-isolation-route-inventory.catalog.json` | Generated inventory catalog. |
| Release docs/report | Reconcile only after candidate checks are complete; distinguish unmerged candidate evidence from exact-main evidence. |

## Tasks

1. **Prove the contract in tests (RED).**
   - Change the F1.98 pre-fix characterization to require a post-revocation 403 and zero provider/task/quota/AI-run-audit deltas.
   - Add a positive control for active `ai:use`.
   - Extend the native task-store transaction-queryable unit test to call `create` with the supplied queryable.
   - Run the targeted unit test and hosted PostgreSQL barrier; record unavailable local hosted-test prerequisites rather than treating a skipped test as a pass.

2. **Implement transactional admission (GREEN).**
   - Give site AI policy lookup and quota reservation a queryable parameter defaulting to the existing pool.
   - For a real transaction-capable pool, open `withTransaction`, revalidate `ai:use` with `assertSiteCapabilityInTransaction`, reserve policy/quota, and create the task in the same transaction when the store advertises support.
   - Create compatibility-adapter tasks after commit; preserve non-production query-only fallbacks and fail closed for production pools that cannot provide transactions.
   - Keep task start and provider I/O after commit; leave terminal transitions and audit behavior unchanged.

3. **Regenerate and verify.**
   - Run targeted AI unit tests, the hosted PostgreSQL integration, `npm run check`, tenant inventory generation and `--check`, and `git diff --check`.
   - Run additional tests on Node 24 through hosted CI; do not equate a locally skipped PostgreSQL test with coverage.

4. **Review and publish the candidate.**
   - Inspect `git diff origin/main...HEAD` against issue #399 and repository standards.
   - Keep package version `0.6.2`; no SemVer bump or dependency/schema churn.
   - Push the focused feature branch and open a PR linked to #399 only after local checks are clean.
   - Merge only when required CI/review gates pass; then refresh exact-main release evidence and cross-linked Markdown in a separate post-merge reconciliation.

## Acceptance gates

- Revocation barrier returns 403 only after the revocation transaction commits.
- The denied request causes no provider call, task row, daily usage reservation, or AI-run audit.
- Active-capability generation remains successful.
- Native task creation is transaction-queryable; custom adapter compatibility remains explicit.
- No database locks are held during provider/network calls.
- Generated inventory is current and all changed Markdown remains consistent with code, branch, and evidence.
