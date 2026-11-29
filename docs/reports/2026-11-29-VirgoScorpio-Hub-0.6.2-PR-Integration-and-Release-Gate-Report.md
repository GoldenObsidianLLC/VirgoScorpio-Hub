# VirgoScorpio Hub 0.6.2 — PR Integration and Release-Gate Report

**Report date:** 29 November 2026 (America/Chicago)

**Repository:** `GoldenObsidianLLC/VirgoScorpio-Hub`

**Production baseline:** `main` at `109c9dfe146ec3261c394d5b4a6e27c7ce64a90a`

**Local integration branch:** `integration/pr-sweep-2026-11-29`

**Latest pushed candidate HEAD:** `426e16b86116fee55391b99090af6054b7029422` (runtime integration base `a8893ad21a5fcb24116377aa57154611b2d3d0bc`)

**Package:** `virgoscorpio-hub@0.6.2` (`private: true`; unreleased)

## Executive decision

**Production decision remains NO-GO. Do not tag, publish, deploy, promote, or certify 0.6.2.**

All twelve currently open PR heads (#329, #331, #333, #335, #339, #341, #343, #346, #349, #350, #352 and #354) have been integrated into a separate local candidate branch. The original feature PR head commits are all verified ancestors of that branch. The candidate branch has been pushed to `origin/integration/pr-sweep-2026-11-29`; latest pushed HEAD is `426e16b86116fee55391b99090af6054b7029422`. Combined push workflow [#46296332932](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46296332932) completed successfully on that exact HEAD: Node 22, Node 24, hosted PostgreSQL/Memgraph, browser smoke, CodeQL and candidate evidence consolidation all succeeded; branch-event lockfile/SBOM attestation was skipped by policy. Earlier run #46295984679 was superseded/cancelled by the later push. No umbrella PR exists yet: the GitHub pull-request creation endpoint rejected the connected integration request with HTTP 403 (Resource not accessible by integration). Authenticated GitHub CLI access is needed to open the protected consolidation PR. The integration is still not part of GitHub `main`; the umbrella PR's required PR-context checks (including GHAS CodeQL) and protected merge remain outstanding.

The original local checkout and its pre-existing user changes were not modified by worktree-based integration. The candidate was built in a dedicated Git worktree at `.worktrees/pr-reconcile-2026-11-29`.

## 1. Production baseline — exact main, not the integration candidate

Latest verified main is `109c9dfe146ec3261c394d5b4a6e27c7ce64a90a`, with exact-main workflow [#46086982574](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46086982574) completed successfully (7/7 jobs). Canonical readiness artifact [#15239283305](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46086982574/artifacts/15239283305) is bound to that main SHA; archive SHA-256:

`c645c8e48e73042dcf8e5905c8da76c7fc00a7c8f152f996552ed67a9ddfd13f`

| Mainline gate | Exact-main evidence |
|---|---:|
| Node.js 22.23.4 Hub tests | 1,148/1,148 |
| Node.js 24.22.1 Hub tests | 1,148/1,148 |
| Vendored EnginEx | 94/94 |
| Hosted PostgreSQL/Memgraph | 207/207; zero failures/skips |
| Fresh migrations | 22/22 applied |
| Idempotent migration re-entry | 22/22 skipped as already applied |
| Browser Chromium smoke | 9/9 |
| CodeQL | Passed |
| npm audit | Zero reported vulnerabilities |
| CycloneDX 1.5 SBOM | 200 components / 201 dependency records |
| Signed lockfile/SBOM attestation | Passed |
| Exact-main GitHub Actions | 7/7 jobs passed |

Canonical release-readiness classification remains:

- **8 PASS**
- **2 PARTIAL**
- **0 BLOCKED**
- **14 MISSING_EVIDENCE**
- **0 NOT_RUN**
- `readyForProduction=false`
- `NOT_PRODUCTION_CERTIFIED`
- **NO-GO**

The PARTIAL items are qualified human dependency/license review and service-less integration diagnostics (1 pass / 56 skips). Those service-less skips are not substitutes for the hosted PostgreSQL/Memgraph result.

## 2. Open PR inventory and review/check status

The following twelve PRs were open at the time of review. Each targets `main` at base SHA `109c9dfe146ec3261c394d5b4a6e27c7ce64a90a`; each was non-draft and reported mergeable by GitHub.

| PR | Scope | Linked issue | PR head SHA |
|---:|---|---:|---|
| #329 | F1.82 friendship listing | #328 | `f8c16cd792f33d6eda90953440600e4ad780967a` |
| #331 | F1.83 notification list/unread count | #330 | `dbb1e007a4d5d65fab1fb2a0437a383b8e4bbbdd` |
| #333 | F1.84 block listing | #332 | `0fa4f7482f5617e71ddaaac8759da74a0c85f0cf` |
| #335 | F1.85 community profile GET | #334 | `430abbe475e712603801c92345e5cdbb2ec687d9` |
| #339 | F1.86 document-version metadata read | #338 | `ffe3806a3c7487095f41dc2036b8f0f6cb9263df` |
| #341 | F1.87 commerce order listing | #340 | `b9adb9e4df74a2e93a18c9a8d07569f6ea26e04c` |
| #343 | F1.88 cloud connection listing | #342 | `a536814d5d63b59e8600323dc287c3cf3c21adff` |
| #346 | community feed listing (historical duplicate F1.86 label) | #345 | `2632966b03e5ac5a5fcba19300e409ea10fe9c17` |
| #349 | F1.90 community group listing | #348 | `fcdd84656722588e3f55eb1ac8ed9f4d171e6a87` |
| #350 | 0.6.2 release docs refresh through F1.91 | — | `e42dec8c89fa4390e3dfeef59ad90ade75b04094` |
| #352 | F1.89 firewall rule listing | #344 | `dc00700b1680132dae42a10d44f1ff4f423299c3` |
| #354 | F1.91 paid-membership listing | #353 | `b3e689bcfe784023fb6dddd22e0f44d8c97d2703` |

### Hosted PR checks and review record

All seven unique required status contexts were completed successfully on every listed PR head:

1. Unit, security and dependency checks — Node 22.23.4
2. Unit, security and dependency checks — Node 24.22.1
3. PostgreSQL and Memgraph integration
4. Browser editor and accessibility smoke tests
5. CodeQL security analysis
6. Consolidate candidate CI evidence
7. GitHub Advanced Security CodeQL

The PR-event lockfile/SBOM attestation job is skipped by the repository workflow policy for non-mainline candidates. Mainline signed attestation remains a post-merge requirement.

Review inspection found **no APPROVED review** on any of the twelve PRs. Recorded reviews are maintainer `COMMENTED` reviews; #343 has two, the others have one each. All twelve PRs had zero review threads and zero unresolved review threads. The active main ruleset (#27803491) requires seven strict status contexts, requires review-thread resolution, and sets the required approving-review count to zero for the single-maintainer governance model. This is a configured merge policy, not independent security assurance; issues #14 and #25 remain separate production gates.

## 3. Integration and conflict reconciliation

The candidate branch incorporates the original PR heads as merge ancestors. Git ancestry verification returned success for all twelve head SHAs against local HEAD `5514667891f26186e0e481527993d7b6f5695cf8`.

The main cross-PR conflicts and the final decisions were:

- **#343 versus #352 — live integration orchestration:** retained #343's serialized per-file runner, finite per-file timeout, per-file TAP logs, aggregate evidence parsing and cloud-authorization-first priority. Imported #352's distinct firewall route authorization and regression coverage, but did not retain its competing shared multi-file timeout/orchestration implementation.
- **Shared tenant inventory and route-capability tests:** resolved conflicts additively, preserving each distinct regression case from the friendship, notifications, blocks, profile, document-version, community-feed, groups, cloud and firewall PRs. Regenerated generated inventory output only after the combined implementation/test tree was stable.
- **Commerce and memberships:** preserved #341 order-list behavior and #354 paid-membership transactional authorization plus its unit and two-site integration coverage.
- **Documentation:** incorporated the canonical release/roadmap/changelog refresh from #350 after runtime integration.

The common security pattern remains the existing transaction helper and site-first locking discipline: request-time capability checks are preflight, not the final authorization boundary. Sensitive read/list queries revalidate the current site membership or capability using the transaction client in the same transaction as the protected SELECT. Existing response contracts and 403/404 behavior are preserved by the PR coverage.

### Generated tenant-isolation inventory

After the source merge, the generator produced:

- 28 route/flow families
- 80 declared route patterns
- 22 source files
- 61 referenced test files

Source inventory digest:

`ba92ecd389962484525777e396bee74781bffa0c5ae474d1bddb1d6dfba4443d`

The generator freshness check passes on the integration branch. This inventory is a maintainer navigation/drift-detection aid, not an independent route-discovery or security assessment.

## 4. Local validation of the combined integration branch

Validation was performed in the isolated worktree with Node.js 26.12.1 and the pinned EnginEx 7.0.0 submodule.

| Validation | Result |
|---|---|
| `node scripts/verify.js` | Passed: 241 required paths; 319 JavaScript files syntax-checked |
| `node --test --test-concurrency=1 test/*.test.js` | 1,162 total; 1,159 passed; 0 failed; 3 Windows-conditional skips; 0 TODO |
| `node scripts/generate-tenant-isolation-route-inventory.js --check` | Passed; inventory current |
| `git diff --check` | Passed; Git emitted only expected LF-to-CRLF working-copy warnings |

The three skipped unit cases are platform-conditional Windows filesystem semantics (open-file rename and `O_NOFOLLOW` availability); they are not test failures.

**Combined candidate push validation:** workflow [#46296332932](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46296332932), on latest pushed candidate HEAD `426e16b86116fee55391b99090af6054b7029422`, completed successfully. Node 22, Node 24, hosted PostgreSQL/Memgraph integration, browser smoke, CodeQL and candidate evidence consolidation all succeeded; the branch-event lockfile/SBOM attestation job was skipped by policy. This is direct hosted validation of the combined candidate push, not exact-main certification. Earlier push run #46295984679 was superseded/cancelled by the later docs push. No PR-context GHAS CodeQL has run because the umbrella PR has not yet been created. Mainline signed attestation and source-bound readiness remain post-merge requirements.

The combined candidate verifier explicitly does not validate database migrations, Memgraph Cypher, live provider calls or production security. Those remain separate checks/gates.

## 5. Duplicate issue tracking

GitHub currently records:

- #337 closed as duplicate of canonical issue #338 (document-version read).
- #351 closed as duplicate of canonical issue #348 (community group-list read).
- #338 and #348 remain open and linked to canonical implementation PRs #339 and #349.

The two distinct feature areas historically share an F1.86 sequence label (#338 document-version and #345 community feed). Historical titles and tracker mappings are preserved; future increments should use a unique sequence label.

## 6. Candidate merge plan

The integration is intentionally staged as one candidate branch rather than attempting twelve successive strict-base merges. All twelve original PR head commits are ancestors of the candidate branch. GitHub documents that a PR can be marked as merged when commits from its head branch become reachable from the base branch through another merge (an indirect merge). The intended route is therefore:

1. The regenerated inventory, reconciliation report and coordinated changelog/readiness/roadmap/docs-index updates are committed on `integration/pr-sweep-2026-11-29` in commit `a8893ad21a5fcb24116377aa57154611b2d3d0bc`.
2. The branch has been pushed to origin and tracks `origin/integration/pr-sweep-2026-11-29`. The connected GitHub integration returned HTTP 403 when asked to create the pull request. Once GitHub CLI permission is locally allowlisted and `gh auth status` is confirmed, create one normal consolidation PR targeting `main`; list the original PRs and the #343/#352 runner decision in its body.
3. Require all seven strict GitHub contexts to pass on the *combined candidate head*, especially serialized hosted PostgreSQL/Memgraph integration. Do not rely solely on the separate per-PR green workflows.
4. Merge the consolidation PR using an allowed normal merge method only after required contexts pass and the resulting branch is mergeable. Do not force-push, bypass rulesets or push directly to protected `main`.
5. Verify GitHub marks original PRs #329, #331, #333, #335, #339, #341, #343, #346, #349, #350, #352 and #354 as merged indirectly. Confirm the original linked issues are closed where appropriate; do not close #338/#348 merely because duplicate issues are closed.
6. After the merge, obtain the new exact-main workflow and canonical readiness/SBOM attestation artifacts, then update current-main report/index references with the resulting exact SHA and run IDs.

GitHub's indirect-merge behavior is documented at https://docs.github.com/en/pull-requests/collaborating-with-pull-requests/incorporating-changes-from-a-pull-request/about-pull-request-merges.

## 7. Production release gates and SemVer

The current exact-main readiness snapshot remains 8 PASS / 2 PARTIAL / 14 MISSING_EVIDENCE / NO-GO. Open production blockers remain #13, #14, #23, #24, #25, #26, #32 and the related tenant/scanner work #124, #234, #235 and #277, together with the external identity, malware scanning, storage-provider, Stripe, full accessibility, commerce/community parity, plugin isolation and OTLP governance evidence described in `docs/RELEASE_READINESS.md`.

The twelve PRs introduce no schema/migration, dependency/lockfile, public API response-shape or SemVer change according to their reviewed diffs. Keep `package.json`, lockfile, shared product version and release manifest at 0.6.2. Package 0.6.2 remains private/unreleased. No tag, GitHub Release, package publication, production-data test, deployment or promotion is authorized by this work.

## 8. Recommended next development step

Pause additional F1.x feature work until the combined candidate branch has passed its umbrella PR checks and has been merged through the protected main workflow. Then prioritize independent review #14 and #25, qualified dependency/license review #23, and operational recovery/load evidence #24. Continue scanner fingerprint mapping #234/#235/#277 in parallel only when each finding has current source-bound evidence and a documented disposition. Preserve PostgreSQL as the authoritative store and retain the established database-backed authorization/recovery fallbacks; do not convert this maintainer test evidence into a production-readiness claim.
