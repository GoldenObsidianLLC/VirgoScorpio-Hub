# VirgoScorpio Hub 0.6.2 — F1.93/F1.94 Page-Read Authorization Post-Merge Report

**Assessment date:** 2 December 2026 (America/Chicago)
**Current main:** `79feaa7b944a6aa441e46c15b3b13ffa6c81d661`
**Exact-main workflow:** [#1799](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46860538859)
**Readiness archive:** [#15592079533](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46860538859/artifacts/15592079533)
**Package:** `virgoscorpio-hub@0.6.2`, private / unreleased

> **Decision: NO-GO / NOT_PRODUCTION_CERTIFIED.** Both page-read fixes are merged and exact-main CI passed. Production certification remains blocked by 14 missing-evidence gates and two partial gates.

## 1. Merged increments

| Increment | Routes | GitHub tracking | Merge commit |
|---|---|---|---|
| F1.93 | `GET /api/v1/pages`; `GET /api/v1/pages/drafts` | [#383](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/383) · [PR #384](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/384) | `0a6e8d006b6886e477a6ad9fb2a3a53cbf1b2efc` |
| F1.94 | `GET /api/v1/pages/:id`; `GET /api/v1/pages/:id/revisions` | [#385](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/385) · [PR #386](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/386) | `79feaa7b944a6aa441e46c15b3b13ffa6c81d661` |

Both changes reuse the established site-first authorization lock order and shared `getContentReadScopeInTransaction` helper. The definitive capability recheck and protected PostgreSQL query now use the same transaction/queryable. The existing author-only `content:read:own` policy remains enforced.

## 2. Exact-main CI evidence

Workflow [#1799](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46860538859) completed **7/7 jobs successfully** on `79feaa7b944a6aa441e46c15b3b13ffa6c81d661`.

| Check | Result |
|---|---|
| Node.js 22.23.4 | Hub 1,173/1,173; EnginEx 94/94; zero failures/skips |
| Node.js 24.22.1 | Hub 1,173/1,173; EnginEx 94/94; zero failures/skips |
| Hosted PostgreSQL/Memgraph | 244/244 tests across 40 serialized files; zero failures/skips |
| Page-read authorization barrier group | 8/8 reported assertions; all seven nested scenarios passed |
| Fresh / idempotent migrations | 22/22 and 22/22 |
| Browser smoke, CodeQL | Passed |
| Mainline provenance and SBOM attestations | Signed and verified |
| Evidence consolidation | Passed |

The page-read integration group covers inventory, drafts, own-only inventory, detail, own-only detail, revisions, and own-only revisions. The four F1.94 cases were reproduced before the fix in [workflow #46857056944](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46857056944); all four then passed in the post-fix hosted PostgreSQL run. Candidate workflows #1797/#1798 passed applicable functional checks; their branch-only attestations were skipped by design. Mainline #1799 supplied signed attestations and the canonical readiness archive.

Local supplemental checks: `node scripts/verify.js` passed 241 required paths and syntax-checked 324 JavaScript files; API/content-type tests passed 69/69; page-store/library/media queryable tests passed 6/6; tenant route inventory generated 28 families / 80 patterns / 22 source files / 61 referenced test files; `git diff --check` passed. Local PostgreSQL was not configured, so the hosted database tests are authoritative.

## 3. Implementation and compatibility

F1.93 adds transaction-bound scope verification to page inventory reads and passes the transaction queryable into `listContent`. F1.94 applies the same invariant to page detail and revisions; `getById` and `listRevisions` accept optional queryables while retaining their pool defaults.

The native PostgreSQL store exposes the internal `supportsTransactionQueryables` capability marker. Routes use this explicit adapter capability to preserve the existing injected-store fallback contract, rather than inferring transaction support merely from a pool-shaped test adapter. Existing developer behavior, page-type validation, ownership checks, 403/404 behavior and response shapes remain compatible.

The generated tenant-isolation inventory and capability map were refreshed from the source catalog. No duplicate role-resolution SQL or new lock order was introduced. No schema/migration, dependency, lockfile, public API, or package-version change was required.

## 4. Formal release readiness

The canonical artifact [#15592079533](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46860538859/artifacts/15592079533), bound to the exact main SHA above, reports:

| State | Count |
|---|---:|
| PASS | 8 |
| PARTIAL | 2 |
| BLOCKED | 0 |
| MISSING_EVIDENCE | 14 |
| NOT_RUN | 0 |

`readyForProduction=false`; classification remains `NOT_PRODUCTION_CERTIFIED`.

The two PARTIAL gates are human dependency/lockfile/license review (#23) and the service-less integration snapshot (1 pass / 59 intentional skips). The separate hosted integration producer passed 244/244 with zero skips.

The 14 missing-evidence gates remain independent tenant/site review (#14), identity-provider E2E, live ClamAV corpus, live cloud-provider qualification, Stripe lifecycle, formal browser/WCAG acceptance, commerce parity, community parity, plugin-container isolation, human dependency/SBOM/security review (#23), load/backup/restore (#24), independent platform security assessment (#25), operations/release-owner approval (#26), and production observability.

## 5. Assurance and tracking boundaries

- PR #384 / issue #383 (F1.93): merged / completed.
- PR #386 / issue #385 (F1.94): merged / completed.
- Parent issue #124 remains open; these bounded changes do not claim exhaustive tenant-read coverage.
- GitHub records no formal review submission for PR #386. The implementation and CI results are maintainer/automation evidence, not independent approval.
- Independent tenant review #14 and platform security assessment #25 remain OPEN / NOT PERFORMED.
- Dependency/license review #23 remains OPEN / PARTIAL. Resilience #24, provider scope #13, operations #26, governance/funding #32, and scanner follow-ups #234/#235/#277 remain separate obligations.

A merged PR, green workflow, generated route inventory or maintainer source review must not be represented as satisfying an independent assessment gate.

## 6. Recommended next work

Continue parent issue #124 with a source-anchored review of the remaining tenant-scoped read boundaries. Create another bounded issue only after a specific authorization/data-query gap can be reproduced with a focused regression. Reuse the current site-first locks, transaction-time helper, queryable propagation and adapter capability/fallback pattern where they fit. Do not add another generalized authorization abstraction without a concrete need.

In parallel, keep #14/#25 assessor-owned, complete the human dependency/license review under #23, and progress #24, #26, #13 and #32 through their proper owners and approval paths.

## 7. Version and release controls

- Package version remains `0.6.2`; no SemVer increment is justified.
- No schema/migration change was made; no migration version increment is required.
- No tag, GitHub Release, package publication, deployment, production-data test or production promotion was created or authorized.
- Exact-main CI success does not change the formal NO-GO decision.

**Final decision: NO-GO / NOT_PRODUCTION_CERTIFIED.** F1.93 and F1.94 are merged, source-bound and exact-main validated. Production certification remains blocked by 14 missing-evidence gates and two partial gates.
