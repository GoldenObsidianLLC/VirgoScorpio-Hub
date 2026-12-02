# F1.96 — AI Task Metadata Read Authorization Serialization

**Assessment date:** 2 December 2026 (America/Chicago)
**Repository:** GoldenObsidianLLC/VirgoScorpio-Hub
**Package:** `virgoscorpio-hub@0.6.2` (private / unreleased)
**Tracking:** [Issue #390](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/390), closed by [PR #393](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/393), under parent [#124](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/124)
**Implementation head:** `53d30301efae1b1a1ee01d044b206b21c61b91c3`
**Main merge commit:** `44b6521073559211bd4398b7eeb49fc0225d4734`

> **Status: MERGED.** Both pre-fix PostgreSQL revocation races were reproduced on hosted CI. The fix makes the definitive `ai:use` authorization check and protected task metadata SELECT share the same site-first transaction/queryable. Exact-head, required GHAS CodeQL, and post-merge exact-main CI all passed. This is maintainer-led hardening, not independent tenant/platform certification; production remains NO-GO.

## 1. Finding and pre-fix reproduction

The authenticated AI task-history API exposes read-only task lifecycle metadata:

- `GET /api/v1/ai/tasks` — actor/site-scoped task collection with bounded keyset pagination and cursor binding.
- `GET /api/v1/ai/tasks/:id` — actor/site-scoped task detail.

Before F1.96, each route used `ensureSiteCapabilityForAI` to check `ai:use`, then invoked `taskStore.list` or `taskStore.get` through a separate pool-backed SELECT. The task store retained site and actor SQL predicates, and its response contained metadata only; it did not expose prompt or generated response payloads. However, the definitive authorization check and protected SELECT were not serialized with a concurrent role-capability revocation.

Pre-fix candidate `42e8a8f10db615024e050c0ae6a0a03fed9af068` was exercised in hosted PostgreSQL workflow [#1820 / run 46970095472](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46970095472). Both barrier scenarios reproduced the race:

| Endpoint | Pre-fix outcome after concurrent `ai:use` revocation committed |
|---|---|
| `GET /api/v1/ai/tasks` | HTTP 200 with protected task metadata |
| `GET /api/v1/ai/tasks/:id` | HTTP 200 with protected task metadata |

The regression runner reported 3/3 assertions passed, zero failures and zero skips. This is a hosted PostgreSQL reproduction of a stale authorization decision, not a claim of cross-tenant data access; the existing actor/site predicates were present.

## 2. Remediation and reusable pattern

The fix reuses the existing `assertSiteCapabilityInTransaction` helper from `packages/community/src/workflows.js` and the established site-first lock order. It does not duplicate authorization SQL or add another authorization abstraction.

- `apps/api/src/server.js` injects `readWithSiteCapabilityInTransaction` into the AI task route handler.
- The callback opens `withTransaction(localPool, ...)`, revalidates `ai:use` using the transaction client, then invokes the supplied metadata read on that same client.
- The native PostgreSQL task store exposes the explicit `supportsTransactionQueryables: true` capability marker. `list` and `get` accept an optional `queryable`, defaulting to the existing pool.
- Route code enters the transaction-bound path only when the store advertises that explicit capability. Injected stores without the marker preserve the existing pool-backed fallback and receive no unexpected queryable argument.
- If the native store is present but its transaction authorization callback is absent, the route fails closed rather than silently reverting to the vulnerable preflight-only path.
- The existing request-entry preflight remains as a fast early denial; it is no longer the final authorization decision.

The existing site → user/membership/role lock order is retained. Authorization and the task SELECT share one transaction, so a concurrent role revocation either commits first and is observed by the transaction-time check or waits for the protected read to finish.

## 3. Compatibility and security boundaries

- Site and actor SQL predicates remain unchanged.
- Metadata-only task response fields, actor/site cursor binding, filter validation, bounded page size, ordering, and keyset pagination remain unchanged.
- Existing 403/404 behavior and task lifecycle semantics remain unchanged.
- Native PostgreSQL queryables default to the pool, preserving existing non-route callers.
- Injected/non-native task-store adapters retain their legacy fallback contract.
- Worker authorization, queue claims, payload encryption, task creation/finish lifecycle, database schema/migrations, dependency graph, package-lock, public API response contract and SemVer are unchanged.
- Positive controls exercise explicit `ai:use` and inherited `site:manage` on both collection and detail reads. A role with `content:read` but without `ai:use` remains denied.

## 4. Regression and validation evidence

### Local workstation

- `node --test test/ai-task-routes.test.js test/ai-task-store.test.js`: **25/25 passed**, zero failures/skips.
- `node --test test/api.test.js`: **31/31 passed**.
- Full serial unit suite (`node --test --test-concurrency=1 test/*.test.js`): **1,177 passed, zero failed, three conditional skips**.
- `node scripts/verify.js`: **241 required paths** verified and **326 JavaScript files** syntax-checked.
- Tenant-isolation inventory tests: **2/2 passed** after regeneration.
- `git diff --check`: passed.
- Local PostgreSQL credentials/service were not configured. The live authorization race was validated by hosted CI rather than claimed as a local live database pass.

### Exact-head candidate CI

The PR-head source SHA `53d30301efae1b1a1ee01d044b206b21c61b91c3` passed:

- Push workflow [#1821 / run 46974000612](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46974000612): Node 22/24, hosted PostgreSQL/Memgraph, browser smoke, CodeQL and revision-bound evidence consolidation all succeeded.
- Pull-request workflow [#1822 / run 46974330854](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46974330854): all seven applicable jobs succeeded, including Node 22/24, hosted PostgreSQL/Memgraph, browser smoke, CodeQL and revision-bound evidence consolidation.
- The separate required GitHub Advanced Security `CodeQL` status check on the exact PR head completed successfully.
- The candidate branch's signed lockfile/SBOM attestation job was skipped under the repository's branch policy; the exact-main signed attestation is the authoritative provenance evidence.

Hosted post-fix PostgreSQL integration proves both task-history and detail reads wait for the revocation lock, observe the committed capability loss, return HTTP 403, and omit the protected `tasks` or `task` response field. The integration suite reports 3/3 passed, zero failures/skips.

### Post-merge exact-main verification

PR [#393](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/393) merged normally on 2 December 2026 at `44b6521073559211bd4398b7eeb49fc0225d4734`, closing issue #390. Exact-main workflow [#1823 / run 46975529089](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46975529089) passed **7/7 jobs** on that merge SHA:

| Validation | Exact-main result | Assessment |
|---|---|---|
| Node.js 22.23.4 | 1,180/1,180 Hub tests and 94/94 EnginEx tests; zero failures/skips | PASS |
| Node.js 24.22.1 | 1,180/1,180 Hub tests and 94/94 EnginEx tests; zero failures/skips | PASS |
| npm full and production audits | Both audit scopes reported zero vulnerabilities on both runtimes | PASS |
| Hosted PostgreSQL/Memgraph | 253/253 live integration tests across 42 serialized files; zero failures/skips | PASS |
| F1.96 hosted revocation regression | Task list and detail each wait for `ai:use` revocation and return 403 | PASS |
| Fresh/idempotent migrations | 22/22 applied; 22/22 skipped on re-entry; disposable database dropped | PASS |
| Redis/Memgraph resilience | Redis authorization fallback, Memgraph outage/outbox recovery and canonical graph rebuild passed | PASS |
| Browser editor/accessibility smoke | Workflow job succeeded | PASS for smoke only; not full WCAG acceptance |
| CodeQL | Workflow job succeeded | PASS for automated static analysis |
| Lockfile/SBOM attestation | Signed exact-main provenance and SBOM attestation succeeded and verified against the committed lockfile/SBOM | PASS |
| Evidence consolidation | Exact-source producer manifests/checksums and attestation state validated | PASS |

Source-bound mainline artifacts:

- Readiness CI archive [#15655703632](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46975529089/artifacts/15655703632), digest `sha256:b07f24a5172ccdd85bf6cac5a8c15b3237fc24df74b0e93b6bfd3df8632fcfd4`.
- Canonical readiness JSON SHA-256: `8ae3cfae3186b341748c79e828df9e9333ac849925bc62c9b32bfe80df3bc0eb`; Markdown SHA-256: `5948066ceb4d50e8a990660a7b873322f746313ef529a711a6dd1f11e7e9b7e9`.
- Hosted PostgreSQL/Memgraph evidence [#15656837872](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46975529089/artifacts/15656837872), digest `sha256:0c9a49f0ef76e64103fc0a31cfbec8542633d4a8c19ccdaa8871f60d8f8750ed`.
- Live integration Node 22 producer [#15656503083](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46975529089/artifacts/15656503083), digest `sha256:438fb036767507fc0f6d41462cbef28ea437b7620155f4dc1fc4905e28efbef5`.
- Signed supply-chain artifact [#15657142788](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46975529089/artifacts/15657142788), digest `sha256:4c064cd6e7a440b9aab99ed095cf7371bfefe24283cb07e6eb211555a63bf454`.
- Committed `package-lock.json` SHA-256: `2080a3b11b5cfac93beb49ddabe76b62b9f644857a431544da671b20c87222b4`.
- Exact-main CycloneDX SBOM SHA-256: `bab799cdb4ae9054fe6b028d4dfc59c0b550c4be1d5c645aa3d75c7316295c26`.

No schema/migration, dependency, lockfile, package-version, public API or SemVer change was introduced. No checks, evidence gates, branch protections or required status checks were bypassed.

## 5. Merge, tracking and acceptance

- [x] Pre-fix hosted PostgreSQL race reproduced for both authenticated task metadata read endpoints.
- [x] Shared transaction-time `ai:use` revalidation added to native PostgreSQL list/detail reads.
- [x] Native task store declares queryable support; pool defaults remain compatible.
- [x] Injected task stores without the explicit marker retain the legacy fallback.
- [x] Existing site/actor predicates, cursor binding, pagination and metadata-only responses preserved.
- [x] Positive `ai:use`, inherited `site:manage`, and missing-capability denial controls passed.
- [x] Post-fix hosted PostgreSQL barriers prove both reads wait and return 403 without task metadata.
- [x] Exact-head Node 22/24, PostgreSQL/Memgraph, browser smoke and CodeQL passed.
- [x] Separate required GHAS CodeQL check passed on exact PR head.
- [x] Candidate evidence consolidation passed on consistent producer manifests.
- [x] PR #393 merged; issue #390 closed.
- [x] Exact-main workflow #1823 passed 7/7 jobs, including signed mainline supply-chain verification and evidence consolidation.
- [ ] Independent tenant/site assessment #14.
- [ ] Independent platform security assessment #25.
- [ ] Qualified dependency/license review #23.

Issue #124 remains open as the continuation tracker. F1.96 is maintainer-led regression hardening, not a substitute for independent assurance #14 or #25 and not exhaustive certification of all tenant-scoped reads.

Package `0.6.2` remains private/unreleased. No SemVer increment, release tag, GitHub Release, publication, deployment or production promotion is proposed. The formal release disposition remains **NO-GO / NOT_PRODUCTION_CERTIFIED**, with 8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN.
