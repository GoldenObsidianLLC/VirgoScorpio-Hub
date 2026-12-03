# F1.98 — Transaction-Bound AI Generation Authorization Design

**Status:** Implementation design for issue [#399](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/399)
**Baseline:** `main` at `a1b5c49c44d85256ad78bbf23f48cad28fe55ae0`
**Scope:** Governed AI generation admission and native AI task persistence.

## Intent

Close the revocation race in which a request passes the fast `ai:use` route check, then continues to reserve daily AI quota, create a task, and invoke a provider after the capability is revoked.

## Goals

- Keep the request-time capability check as a fast denial.
- Revalidate `ai:use` with the existing site-first transaction helper before AI admission side effects.
- Evaluate site policy and reserve daily request/input quota in that same short PostgreSQL transaction.
- Insert a native PostgreSQL AI task through the transaction queryable so denial or admission failure rolls back both task and quota writes.
- Commit and release all database locks before AI provider/network I/O.
- Preserve developer-preview fallback, injected-store compatibility, provider allowlists, external-content rules, classification policy, quota limits, audit semantics, and task state transitions.

## Non-goals

No schema or migration change, dependency or lockfile change, public API change, provider behavior change, broader authorization refactor, or package version/SemVer change.

## Approaches considered

1. **Repeat the existing non-transactional capability check immediately before admission.** Rejected: revocation can still commit between the check and the quota/task writes.
2. **Use the existing site-first transaction helper for authorization, policy/quota admission, and native task creation.** Chosen: it uses the established lock order and makes authorization plus database admission writes atomic; the provider call remains outside the transaction.
3. **Move all AI execution into a long-lived transaction.** Rejected: it would hold authorization and quota locks across provider/network I/O and would degrade concurrency and failure recovery.

## Design

For a site-scoped request with a transaction-capable PostgreSQL pool, `runGovernedAI` opens a short transaction, calls `assertSiteCapabilityInTransaction(..., 'ai:use')`, reads/initializes the site AI policy and reserves quota using the transaction client, and creates a native AI task with that same client. The transaction commits before task start/provider execution. A denied request therefore leaves no AI task or usage reservation and does not reach provider/audit code.

The native AI task store will let `create` accept the same optional `queryable` pattern already used by its `list` and `get` methods. An injected task store that does not advertise transaction-queryable support will retain its compatible create path after the admission transaction commits. Non-production query-only test/preview adapters retain their existing fallback. A production site-scoped configuration without a transaction-capable pool fails closed.

## Verification

- Deterministic hosted PostgreSQL two-site revocation barrier: request returns 403 after revocation commits; provider calls, task count, daily request usage, and AI-run audit count remain unchanged.
- Positive control: active `ai:use` still permits generation and the expected task, quota, and audit records.
- Native task-store unit test proves `create` uses a supplied transaction queryable.
- Existing AI governance/task-store/provider/unit tests and tenant-isolation inventory checks pass.
- Exact-source hosted CI on supported Node versions and hosted PostgreSQL/Memgraph is required before merge.

No production-readiness or independent security-assessment claim is made by this maintainer-led change.
