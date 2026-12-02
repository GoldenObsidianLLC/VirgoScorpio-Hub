# VirgoScorpio Hub 0.6.2 — Release Gate and PR Sweep Report

**Assessment date:** 2 December 2026 (America/Chicago)  
**Repository:** [GoldenObsidianLLC/VirgoScorpio-Hub](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub)  
**Registered project:** VirgoScorpio-Hub (dev) · `eb3a7472-e028-4d54-9d98-1c4221f02363`  
**Package:** `virgoscorpio-hub@0.6.2` · private / unreleased  
**Latest mainline commit:** `15c4badfcb8bdf7f8dc4486702fc50c043a59c00` (F1.97 / PR #396 merge)
**Exact-main validation:** [workflow #1838 / run 46994717588](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46994717588) — 7/7 jobs passed
**Release disposition:** **NO-GO — NOT_PRODUCTION_CERTIFIED**

> This report supersedes the earlier 2 December checkpoints at main `79feaa7b944a6aa441e46c15b3b13ffa6c81d661`, `49bcc21a26baadd8554447c264b9b2fcf606a70c`, `f11982dd2b76fe7836971a21d19b87d1d2399ca9`, `bead46a7b89c83a974ba6f7ae488ef052ddbc5e3`, `44b6521073559211bd4398b7eeb49fc0225d4734` and `cf0caeac23b1a0b9d3351f3c4e2fa381c22d94b5`. F1.97 / PR #396 merged at main `15c4badfcb8bdf7f8dc4486702fc50c043a59c00`, closing issue #395. Exact-main workflow #1838 passed 7/7 jobs, including both supported Node runtimes, 253/253 hosted PostgreSQL/Memgraph tests with zero skips, 22/22 fresh/idempotent migrations, browser smoke, CodeQL, signed lockfile/SBOM attestation and exact-source evidence consolidation. Production remains NO-GO because independent, provider, product, operations and governance evidence remains incomplete.

## 1. Executive summary

F1.97 / [PR #396](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/396) merged to main at `15c4badfcb8bdf7f8dc4486702fc50c043a59c00`, closing [issue #395](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/395). Exact-main [workflow #1838 / run 46994717588](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46994717588) passed 7/7 jobs on the merge SHA: Node 22/24, hosted PostgreSQL/Memgraph 253/253 across 42 files with zero skips, 22/22 fresh/idempotent migrations, Redis authorization fallback, Memgraph outage/outbox recovery, browser smoke, CodeQL, signed mainline lockfile/SBOM attestation and evidence consolidation. F1.97 is complete; parent issue #124 remains open for further bounded tenant-isolation work.

PR [#387](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/387) reconciled post-merge status for F1.93/F1.94 and merged at `49bcc21a26baadd8554447c264b9b2fcf606a70c`. PR [#389](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/389) delivered F1.95 custom content-type read authorization hardening and merged at runtime merge commit `f11982dd2b76fe7836971a21d19b87d1d2399ca9`. Documentation-only PRs [#391](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/391) and [#392](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/392) reconciled release evidence, roadmap and changelog status. F1.96 / [PR #393](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/393) then merged at mainline checkpoint `44b6521073559211bd4398b7eeb49fc0225d4734`, closing [issue #390](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/390). Parent issue [#124](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/124) remains open for further bounded maintainer-led tenant-isolation work.

The final F1.95 exact-head workflow [#46950497968, attempt 3](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46950497968) passed functional CI, security analysis and revision-bound evidence consolidation on head `afa994826e47cc556011371148f8dc97b77aa457`. The separate required GitHub Advanced Security `CodeQL` check #143705749961 also passed. The first attempt had been canceled and the failed-jobs-only rerun was rejected by the evidence aggregator because it mixed producer manifests from different run attempts. A complete workflow rerun regenerated all evidence under one attempt and passed; the aggregator safeguard was not bypassed.

Post-merge exact-main [workflow #1823 / run 46975529089](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46975529089) then passed **7/7 jobs** on main `44b6521073559211bd4398b7eeb49fc0225d4734`: each Node 22/24 matrix passed 1,180/1,180 Hub and 94/94 EnginEx tests; hosted PostgreSQL/Memgraph passed 253/253 with zero skips; 22/22 fresh and idempotent migrations, browser smoke, CodeQL, signed lockfile/SBOM attestation and exact-source evidence consolidation all passed.

The formal readiness result remains **8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN**. `readyForProduction=false`; classification is `NOT_PRODUCTION_CERTIFIED`. Successful CI and merged security fixes do not satisfy the missing independent, provider, product, operational or governance evidence.

## 2. Pull-request reconciliation

| PR | Change | Disposition | Result |
|---|---|---|---|
| [#366](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/366) | Previously reviewed mainline change | Merged 1 December 2026 | Merge commit `dc2c5be1362a6c79d6068e39bb471cd5657e5637` |
| [#387](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/387) | F1.93/F1.94 post-merge documentation reconciliation | Merged 2 December 2026 | Merge commit `49bcc21a26baadd8554447c264b9b2fcf606a70c` |
| [#389](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/389) | F1.95 transaction-time authorization for custom content-type reads | **Merged 2 December 2026** | Runtime merge commit `f11982dd2b76fe7836971a21d19b87d1d2399ca9` |
| [#391](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/391) | Post-F1.95 release-readiness and documentation reconciliation | **Merged 2 December 2026** | Mainline checkpoint `bead46a7b89c83a974ba6f7ae488ef052ddbc5e3` |
| [#392](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/392) | Post-PR #391 release evidence refresh | **Merged 2 December 2026** | Mainline checkpoint `e249501d914b76d22e6c7ab5dc3f2da6b4138ea9` |
| [#393](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/393) | F1.96 AI task metadata read authorization serialization | **Merged 2 December 2026** | Mainline checkpoint `44b6521073559211bd4398b7eeb49fc0225d4734`; issue #390 closed |
| [#394](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/394) | Post-F1.96 release-gate and tenant-inventory documentation reconciliation | **Merged 2 December 2026** | Documentation-only mainline commit `cf0caeac23b1a0b9d3351f3c4e2fa381c22d94b5`; runtime baseline unchanged |
| [#396](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/396) | F1.97 cloud provider-test transaction-time authorization | **Merged 2 December 2026** | Mainline merge `15c4badfcb8bdf7f8dc4486702fc50c043a59c00`; issue #395 closed; exact-main workflow #1838 passed 7/7 including signed mainline attestation |

PR #384 (F1.93) and PR #386 (F1.94) were already merged and remain part of main. PRs #391 and #392 are documentation-only and do not alter runtime behavior. PR #393 is the F1.96 runtime hardening change; issue #390 is closed. The final open-PR sweep after #393 found no remaining open PRs. Issue #124 remains the parent continuation tracker.

### PR #387 — merged

The GitHub connector merge endpoint returned 403, so the authenticated `gh` CLI on the registered workstation performed the normal merge against the expected head SHA. No administrator bypass was used. PR #387 was documentation-only and did not change runtime behavior, schema, migrations, dependencies, lockfile, public API contracts or package version.



### PR #391 — documentation-only release evidence reconciliation

PR #391 merged normally on 2 December 2026 at mainline checkpoint `bead46a7b89c83a974ba6f7ae488ef052ddbc5e3`. It reconciled README, changelog, roadmap, release-readiness, source-bound evidence and the F1.95 implementation report to reflect the completed F1.95 merge and its post-merge validation. The eight changed files are documentation-only: no runtime code, schema, migration, dependency, lockfile, public API, package version or SemVer change. The PR's Node 22/24, hosted PostgreSQL/Memgraph, browser smoke, CodeQL, required GHAS CodeQL and exact-source evidence-consolidation checks passed. The subsequent exact-main workflow #1816 also passed all 7/7 jobs on the merged checkpoint, including signed mainline provenance/SBOM attestation.

### PR #392 — documentation-only release evidence refresh

PR [#392](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/392) reconciled the README, release readiness, source-bound evidence and roadmap to mainline `e249501d914b76d22e6c7ab5dc3f2da6b4138ea9` after PR #391. It changed documentation only, with no runtime, schema, migration, dependency, lockfile, API or SemVer change. Exact-head checks and post-merge main workflow #1819 passed.

### PR #393 — F1.96 AI task metadata read authorization

Issue #390 recorded a preflight-to-SELECT revocation race in authenticated AI task-history list/detail reads. Hosted PostgreSQL workflow [#1820 / run 46970095472](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46970095472) reproduced both endpoints returning HTTP 200 metadata after a concurrent `ai:use` revocation committed.

PR [#393](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/393) applies the existing site-first transaction-time authorization pattern: the definitive `ai:use` check and native PostgreSQL task SELECT now share one transaction/queryable. It reuses `assertSiteCapabilityInTransaction`, preserves pool defaults and the injected-store fallback, and retains site/actor predicates, cursors, pagination and metadata-only responses. The preflight remains an early denial optimization; the transaction check is authoritative.

Hosted exact-head push/PR workflows [#1821](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46974000612) / [#1822](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46974330854) passed Node 22/24, hosted PostgreSQL/Memgraph, browser smoke, CodeQL and revision-bound evidence consolidation. The required separate GHAS CodeQL status passed on the exact PR head. Hosted post-fix regression proves both endpoints wait for the role lock, return 403 and omit `tasks`/`task` response data. PR #393 merged normally at `44b6521073559211bd4398b7eeb49fc0225d4734`, closing issue #390. No formal human review submission was recorded; this remains maintainer/automation evidence, not independent approval.

### F1.97 — merged PR #396; issue #395 closed

PR [#396](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/396) merged to `main` at `15c4badfcb8bdf7f8dc4486702fc50c043a59c00`, closing [issue #395](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/395). The fix revalidates `cloud:manage` and reads provider configuration/credential-reference metadata through one short site-first PostgreSQL transaction, then releases locks before credential resolution and provider I/O. The post-probe health/audit transaction remains separate.

Hosted pre-fix workflow [#1828 / run 46984958388](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46984958388) reproduced provider `HEAD` I/O while a concurrent revocation transaction was still open. Exact-head PR workflows #1836/#1837 passed 7/7 jobs each; the PostgreSQL/Memgraph run executed 253/253 tests with zero skips and confirmed the cloud-connection revocation-barrier subtest. Node 22/24, browser smoke, CodeQL, separate GHAS CodeQL and evidence consolidation passed.

Exact-main [workflow #1838 / run 46994717588](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46994717588) passed 7/7 jobs on the merge SHA, including 253/253 hosted database tests, 22/22 fresh and idempotent migrations, both Node matrices, browser smoke, CodeQL, signed lockfile/SBOM attestation and exact-source evidence consolidation. Mainline readiness artifact [#15667082875](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46994717588/artifacts/15667082875) records 8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN; `readyForProduction=false`; NOT_PRODUCTION_CERTIFIED / NO-GO.

Local focused cloud audit tests passed 9/9; the full local unit suite passed 1,177 / 1,180 with zero failures and three platform-conditional skips; `scripts/verify.js` passed 241 required paths / 326 JavaScript syntax checks. No schema, migration, dependency, lockfile, public API or SemVer change. The fix is maintainer-led hardening, not independent review or production certification. Package 0.6.2 remains private/unreleased.


### PR #389 — F1.95 custom content-type read authorization

Issue #388 recorded a concrete preflight-to-read authorization race in these authenticated GET routes:

- `GET /api/v1/content-types` — site-scoped registry definitions.
- `GET /api/v1/content-types/:slug/records` — tenant record inventory.
- `GET /api/v1/content-types/:slug/records/:id` — tenant record detail, including owner-only reads.

The pre-fix hosted PostgreSQL barrier workflow [#46865840134](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46865840134) reproduced five stale-read scenarios across full `content:read` and owner-scoped `content:read:own`: the request could return HTTP 200 with protected data while the concurrent revocation transaction was still open.

The implementation reused the existing `getContentReadScopeInTransaction` helper and site-first lock order. Authorization revalidation, definition lookup and protected record SELECTs use the same PostgreSQL transaction/queryable. The PostgreSQL store's owner-scoped `getByIdForOwner` accepts an optional queryable while retaining its pool-backed default. An explicit native-adapter capability marker gates the transaction-aware path; injected stores retain the established fallback. Registry/list/detail response contracts remain unchanged.

**Validation and merge:**

- Exact-head PR workflow [#46948738144](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46948738144) passed Node 22/24, hosted PostgreSQL/Memgraph, browser smoke, the CodeQL workflow job and evidence consolidation.
- Supplemental dispatch workflow [#46951011409](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46951011409) also passed its applicable functional/security jobs and evidence aggregation.
- The separate required GitHub Advanced Security `CodeQL` check #143705749961 completed successfully on the exact PR head. The CodeQL 2.27.6 analysis covered 103 rules and reported zero findings.
- A subsequent push run had one canceled attempt and one failed partial rerun because the aggregator correctly rejected mismatched producer `runAttempt` manifests. A full workflow rerun regenerated the producers consistently; attempt 3 of [run #46950497968](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46950497968) passed all required functional/security jobs and evidence consolidation.
- PR #389 merged normally at `f11982dd2b76fe7836971a21d19b87d1d2399ca9`. No GHAS check, ruleset, reviewer policy or evidence validation was bypassed.

No schema/migration, dependency, lockfile, public API contract, package-version or SemVer change was introduced.

## 3. Post-F1.95 exact-main verification at runtime merge commit

**Source:** `f11982dd2b76fe7836971a21d19b87d1d2399ca9`  
**Workflow:** [#1813 / run 46957513382](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46957513382)
**Conclusion:** **7/7 jobs successful**

| Validation | Exact-main result | Assessment |
|---|---|---|
| Node.js 22.23.4 | 1,177/1,177 Hub tests and 94/94 EnginEx tests; zero failures/skips | PASS |
| Node.js 24.22.1 | 1,177/1,177 Hub tests and 94/94 EnginEx tests; zero failures/skips | PASS |
| npm full and production audits | Both audit scopes reported zero vulnerabilities on both runtimes | PASS; not a human/legal review |
| Hosted PostgreSQL/Memgraph | 250/250 live integration tests; zero failures/skips | PASS |
| Migrations | 22/22 applied to a fresh database; 22/22 skipped on idempotent re-entry; disposable DB dropped | PASS |
| Graph resilience | Memgraph outage/outbox recovery and canonical graph rebuild passed | PASS |
| Browser editor/accessibility smoke | Workflow job succeeded | PASS for smoke only; not full WCAG acceptance |
| CodeQL | Workflow job succeeded | PASS for automated static analysis |
| Lockfile/SBOM attestation | Signed exact-main supply-chain job succeeded | PASS for machine-generated evidence; not human license approval |
| Evidence consolidation | Exact-source, checksum and producer validation passed | PASS |

### Source-bound post-merge artifacts

- Canonical readiness archive [#15645948737](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46957513382/artifacts/15645948737), SHA-256 `ed84bfc6f62f9f97cb83ae13901533715d72f6997b2edbc0b12411d61cb38dda`.
- Readiness JSON SHA-256: `3ccd2c37bc42eaebebc799130be9765c967f1f394818eae25819b9f284b7c1d8`.
- Readiness Markdown SHA-256: `0ab60f82a60062dafd86213698e7e88680d9b8b25ea95d3bbaedfba622f441c5`.
- Hosted live integration evidence [#15645164488](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46957513382/artifacts/15645164488), SHA-256 `9d2b903ed920e8333905e20a7e752fcb54d3dea3aae76701561253a07286c1fc`.
- PostgreSQL/Memgraph job evidence [#15645664053](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46957513382/artifacts/15645664053), SHA-256 `134422b223b6eaeafd8be5bbea7d0af4f29b71411d85535be75fc905ee61525b`.
- Signed supply-chain evidence [#15646058531](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46957513382/artifacts/15646058531), SHA-256 `641aa10260193bd0f9cc495834caee567860ab16c13df1c6df04da59d6cdbb4a`.
- CodeQL evidence [#15646612733](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46957513382/artifacts/15646612733).
- Node 22 CI evidence [#15646193226](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46957513382/artifacts/15646193226); Node 24 CI evidence [#15646928117](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46957513382/artifacts/15646928117).

The live PG/Memgraph producer is bound to workflow run `46957513382`, attempt 1 and source SHA `f11982dd2b76fe7836971a21d19b87d1d2399ca9`; producer manifest SHA-256: `47f770974e83b067ab2937811b2c956bbe19e24c2c0b1ee27e0a440d8e45b8c1`.



## 3A. Latest exact-main verification after documentation-only PR #391

**Source checkpoint:** `bead46a7b89c83a974ba6f7ae488ef052ddbc5e3`
**Workflow:** [#1816 / run 46961687588](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46961687588)
**Conclusion:** **7/7 jobs successful**

| Validation | Exact-main result | Assessment |
|---|---|---|
| Node.js 22.23.4 | 1,177/1,177 Hub tests and 94/94 EnginEx tests; zero failures/skips | PASS |
| Node.js 24.22.1 | 1,177/1,177 Hub tests and 94/94 EnginEx tests; zero failures/skips | PASS |
| npm full and production audits | Both audit scopes reported zero vulnerabilities on both runtimes | PASS |
| Hosted PostgreSQL/Memgraph | 250/250 live integration tests; zero failures/skips | PASS |
| Fresh/idempotent migrations | 22/22 applied; 22/22 skipped on second pass; disposable database dropped | PASS |
| Browser editor/accessibility smoke | Workflow job succeeded | PASS for smoke only; not full WCAG acceptance |
| CodeQL | Workflow job succeeded | PASS |
| Lockfile/SBOM attestation | Signed exact-main supply-chain job succeeded and was verified | PASS |
| Evidence consolidation | All source-bound producers/checksums and attestation status validated | PASS |

Source-bound artifacts: readiness CI [#15649046998](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46961687588/artifacts/15649046998), digest `sha256:e447d8fd9cfc5c0cb25025aeb6195e84d692363ea5b2ba56ee1652465a60c626`; hosted PG/Memgraph [#15650190664](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46961687588/artifacts/15650190664), digest `sha256:1ac3120a4baeff511225caf8dfc6a0418b2973afdf93a8726afbe6fc0a918c29`; signed supply-chain [#15648467280](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46961687588/artifacts/15648467280), digest `sha256:441f0185224cd4fe15a7dbf635c3f1fab0f0102adb00e17fc5a02739c2e3cddf`. Canonical readiness JSON/Markdown SHA-256 values are `56545d815966594b7d2bb5a1302d635d3011326b91cdb895e14ba5d62602cb3e` and `b6fddedaa75da93581e17bdfad439fdf12d2c0780db8e6f30c2472e97d3c1f6b`, respectively.

The formal release result remains **8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN**; `readyForProduction=false`; `NOT_PRODUCTION_CERTIFIED` / NO-GO. The service-less integration subset remains PARTIAL (1 pass / 60 conditional skips per supported Node runtime); the separate hosted producer is 250/250 with zero skips.

## 3B. Latest exact-main verification after F1.96 / PR #393

**Source checkpoint:** `44b6521073559211bd4398b7eeb49fc0225d4734`
**Workflow:** [#1823 / run 46975529089](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46975529089)
**Conclusion:** **7/7 jobs successful**

| Validation | Exact-main result | Assessment |
|---|---|---|
| Node.js 22.23.4 | 1,180/1,180 Hub tests and 94/94 EnginEx tests; zero failures/skips | PASS |
| Node.js 24.22.1 | 1,180/1,180 Hub tests and 94/94 EnginEx tests; zero failures/skips | PASS |
| npm full and production audits | Both audit scopes reported zero vulnerabilities on both runtimes | PASS; not a human/legal review |
| Hosted PostgreSQL/Memgraph | 253/253 live integration tests across 42 serialized files; zero failures/skips | PASS |
| F1.96 authorization barrier | Task list/detail each wait for `ai:use` revocation and return 403 without task metadata | PASS |
| Fresh/idempotent migrations | 22/22 applied; 22/22 skipped on second pass; disposable database dropped | PASS |
| Redis/Memgraph resilience | Redis authorization fallback, Memgraph outage/outbox recovery and canonical graph rebuild passed | PASS |
| Browser editor/accessibility smoke | Workflow job succeeded | PASS for smoke only; not full WCAG acceptance |
| CodeQL | Workflow job succeeded | PASS for automated static analysis |
| Lockfile/SBOM attestation | Signed exact-main supply-chain job succeeded and verified exact committed lockfile/SBOM bytes | PASS |
| Evidence consolidation | All exact-source producers, checksums and attestation status validated | PASS |

Source-bound artifacts: readiness CI [#15655703632](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46975529089/artifacts/15655703632), digest `sha256:b07f24a5172ccdd85bf6cac5a8c15b3237fc24df74b0e93b6bfd3df8632fcfd4`; hosted PG/Memgraph [#15656837872](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46975529089/artifacts/15656837872), digest `sha256:0c9a49f0ef76e64103fc0a31cfbec8542633d4a8c19ccdaa8871f60d8f8750ed`; live integration producer [#15656503083](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46975529089/artifacts/15656503083), digest `sha256:438fb036767507fc0f6d41462cbef28ea437b7620155f4dc1fc4905e28efbef5`; signed supply-chain [#15657142788](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46975529089/artifacts/15657142788), digest `sha256:4c064cd6e7a440b9aab99ed095cf7371bfefe24283cb07e6eb211555a63bf454`.

Canonical readiness JSON/Markdown SHA-256 values are `8ae3cfae3186b341748c79e828df9e9333ac849925bc62c9b32bfe80df3bc0eb` and `5948066ceb4d50e8a990660a7b873322f746313ef529a711a6dd1f11e7e9b7e9`. Formal readiness remains **8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN**; `readyForProduction=false`; `NOT_PRODUCTION_CERTIFIED` / NO-GO. The service-less diagnostic is PARTIAL (1 pass / 61 conditional skips per Node runtime); the separate hosted producer passed all 253 live tests with zero skips.

## 3C. Historical exact-main verification after documentation-only PR #394 (superseded by F1.97 / PR #396)

**Main source:** `cf0caeac23b1a0b9d3351f3c4e2fa381c22d94b5` (runtime-bearing source remains `44b6521073559211bd4398b7eeb49fc0225d4734`)
**Workflow:** [#1829 / run 46985007363](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46985007363)
**Conclusion:** **7/7 jobs successful**

PR #394 was a documentation-only reconciliation of the pre-F1.97 release gate and tenant inventory. Exact-main workflow #1829 passed all seven jobs on that historical documentation commit; it predates the F1.97 merge and is retained here as a historical checkpoint. The post-F1.97 exact-main result is recorded in section 3D.

Source-bound artifacts from run #1829:
- Readiness CI [#15660154737](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46985007363/artifacts/15660154737), SHA-256 `75897f8b95e2a5fe5433f19c70a3b440a7b63346fdb9a1bff8288890ca0b5efa`.
- PostgreSQL/Memgraph job evidence [#15659999959](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46985007363/artifacts/15659999959), SHA-256 `1cd22cb925e164888d217926f902a6efa6b223f822df780728c8ac9bc300ac30`.
- Hosted live integration evidence [#15659844877](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46985007363/artifacts/15659844877), SHA-256 `7a1c627bc51b7483623ead22a051ccc96a7890b75d11d16d4991df5e166fbb90`.
- CodeQL evidence [#15659424866](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46985007363/artifacts/15659424866), SHA-256 `951d3b15fe563a828a50902b6c0ded35683c03d40fde73f4c673dc1be93e24a0`.
- Signed supply-chain attestation [#15662300776](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46985007363/artifacts/15662300776), SHA-256 `b205c718dc0739df03f4dca0de49a189b873e4d90932f2f42d68e16b3f82c28a`.

Canonical readiness remains 8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN; `readyForProduction=false`; NOT_PRODUCTION_CERTIFIED / NO-GO. The F1.97 post-fix branch remains outside this exact-main result.

## 3D. Exact-main verification after F1.97 / PR #396 merge

**Main SHA:** `15c4badfcb8bdf7f8dc4486702fc50c043a59c00`
**Workflow:** [#1838 / run 46994717588](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46994717588)
**Conclusion:** **7/7 jobs successful**

F1.97 / PR #396 merged at this exact mainline SHA, closing issue #395. All seven mainline jobs passed: Node 22.23.4 and Node 24.22.1 unit/security/dependency suites; hosted PostgreSQL/Memgraph; browser editor/accessibility smoke; CodeQL; signed dependency lockfile/SBOM attestation; and revision-bound CI evidence consolidation. The database producer executed 253 tests across 42 serialized files with zero skips, applied 22/22 fresh migrations, verified 22/22 idempotent second-pass skips, and dropped its disposable database. Redis authorization fallback, Memgraph outage/outbox recovery and canonical graph rebuild also passed. The F1.97 revocation-barrier regression had already passed in the exact-head PR workflow before merge.

Final source-bound readiness [artifact #15667082875](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46994717588/artifacts/15667082875), SHA-256 `cb7e2cbd31c90ac8fa15d1147028e02619891b7835430c72318170a08ea355e5`, records 8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN; `readyForProduction=false`; NOT_PRODUCTION_CERTIFIED / NO-GO. Mainline signing and attestation passed; feature-branch attestation jobs skipped, as expected. The outstanding readiness gates remain independent, provider, product, operational and governance evidence, not F1.97 implementation validation.


## 4. Formal 0.6.2 release-gate disposition

| Readiness state | Count |
|---|---:|
| PASS | 8 |
| PARTIAL | 2 |
| BLOCKED | 0 |
| MISSING_EVIDENCE | 14 |
| NOT_RUN | 0 |

`readyForProduction=false`; classification is `NOT_PRODUCTION_CERTIFIED`. The two PARTIAL gates are:

1. **Human dependency/lockfile/license review (#23):** clean install, CI audits, SBOM generation, runtime parity and signed exact-main attestation are machine-validated. Named human review of dependency purpose, licenses/notices and distribution obligations remains outstanding.
2. **Service-less integration snapshot:** each supported runtime recorded 1 passing test and 61 conditional skips in its service-less subset. Those skips are not live integration passes. The separate hosted PostgreSQL/Memgraph producer is 253/253 with zero skips.

Fourteen formal evidence obligations remain missing:

1. Independent tenant/site authorization and isolation review (#14).
2. OIDC/SAML, email delivery, MFA recovery and identity-provider end-to-end validation.
3. Live ClamAV service, malicious-file corpus and legacy-asset quarantine.
4. Live S3/GCS/Azure/S3-compatible provider credentials, least privilege and lifecycle tests.
5. Stripe webhook replay, ambiguous-outcome recovery and inventory lifecycle acceptance.
6. Full browser editor journeys, manual WCAG and screen-reader acceptance.
7. Commerce parity for tax, shipping, discounts, refunds, fulfilment, downloads and subscriptions.
8. Community parity for group privacy, abuse, search, export/deletion and forums.
9. Signed plugin pipeline and adversarial container/runtime isolation.
10. Human dependency, SBOM, provenance, license and security review (#23).
11. Load/soak, fault injection, backup/restore and recovery drills (#24).
12. Independent platform security assessment and critical/high remediation/retest (#25).
13. Deployment runbooks, secrets, rollback, monitoring, named release owner and scope approval (#13/#26).
14. Production OTLP backend, security/governance, retention, ownership and delivery evidence.

This remains a developer-preview candidate. Green post-merge CI does not close any of these independent release obligations.

## 5. Outstanding governance and security work

| Issue | Current posture |
|---|---|
| #13 — 0.6.2 provider/release scope | OPEN; release-owner/provider matrix approval outstanding |
| #14 — independent tenant/site review | OPEN / NOT PERFORMED |
| #23 — dependency/SBOM/provenance/license review | OPEN / PARTIAL |
| #24 — load, fault injection, backup/restore | OPEN |
| #25 — independent security assessment | OPEN / NOT PERFORMED |
| #26 — operations and release-owner approval | OPEN |
| #32 — funding, compensation and capital controls | OPEN; draft is not authorization |
| #124 — maintainer-led tenant-isolation hardening | OPEN parent tracker |
| #395 — F1.97 cloud provider-test authorization revocation race | CLOSED 2 December 2026 by merged PR #396 |
| #234 — Aikido SAST/secret-history triage | OPEN; individual fingerprint-level disposition required |
| #235 — Aikido scan freshness and asset coverage | OPEN; epoch-like timestamp requires verification |
| #277 — Aikido autofix PR batch triage | OPEN; treat generated PRs individually as untrusted proposals |

Issues #388, #390 and #395 are closed by PRs #389, #393 and #396. F1.97 is merged and exact-main workflow #1838 is green; independent assessments #14/#25 and qualified human review #23 remain separate from maintainer implementation and automated CI.

## 6. Engineering continuity and next development step

F1.93/F1.94/F1.95 content reads, F1.96 AI task metadata reads and F1.97 cloud provider-test metadata reads are now merged with transaction-time authorization. F1.97 / PR #396 closes issue #395. The final runtime route keeps the request-time preflight, revalidates `cloud:manage` and reads provider metadata through the same short site-first PostgreSQL transaction, then releases locks before credential resolution and provider I/O. The separate post-probe health/audit persistence transaction remains intact.

The tenant-isolation route inventory is now part of mainline: 28 route/flow families, 80 route patterns, 22 source files and 63 test references. Source-tree SHA-256 `f97686bf42abe456ba95ae5c612bcc17d816f17f2c2d2d1bfcd13d2dfdc06f31`; test-tree SHA-256 `a8768f48367757d5d25e3a782b312981a5b772eb465b27472084d6e5e95f87c6`. The catalog/map remain maintainer-prepared navigation, not independent verification or proof of exhaustive route discovery. Store methods retain pool-backed defaults; explicit capability markers preserve adapter fallbacks without claiming equivalent transaction isolation in non-PostgreSQL adapters.

**Exact-main post-merge evidence:** workflow #1838 / run 46994717588 passed 7/7 jobs on main SHA `15c4badfcb8bdf7f8dc4486702fc50c043a59c00`, including 253/253 hosted database integrations with zero skips, both Node matrices, 22/22 fresh/idempotent migrations, Redis authorization fallback, Memgraph outage/outbox recovery, browser smoke, CodeQL, signed lockfile/SBOM attestation and exact-source evidence consolidation. Canonical readiness artifact #15667082875 remains 8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN; `readyForProduction=false`; NOT_PRODUCTION_CERTIFIED / NO-GO.

**Next recommended engineering step:** continue parent #124 with a bounded, source-anchored review of remaining tenant-scoped worker/service, cache, list/detail/count and asynchronous paths. Require a concrete invariant and deterministic pre-fix reproduction before creating another follow-up. Keep worker/outbox, object-storage byte delivery, public reads and cache boundaries distinct; never hold authorization locks across network/object-store operations.

Independent tenant review #14, platform assessment #25 and qualified dependency/license review #23 must progress under their proper owners. Resilience #24, provider scope #13, operations/release approval #26 and governance/funding #32 remain separate gates. Do not infer completion from green CI or implementation PR closure.


## 7. Versioning and release controls

- `package.json` remains `0.6.2` and `private: true`.
- No SemVer bump is justified: F1.95 is a compatible unreleased hardening increment; no public API break, schema, migration or dependency change was introduced.
- No release tag, GitHub Release, npm publication, production deployment or promotion was created or authorized.
- `docs/RELEASE-GATE.md` remains a historical 0.5.1 gate. The authoritative 0.6.2 status surfaces are `docs/RELEASE_READINESS.md`, `docs/RELEASE-EVIDENCE.md` and this dated report.
