## Current development and security status — 6 December 2026 America/Chicago / 6 December 2026 UTC (main `434d4ec836664b8bfc4b149a3126f6fa2caa0e4b`; post-merge CI 7/7; production NO-GO)

- **Mainline baseline:** Post-merge [workflow #47672066768](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47672066768) passed 7/7 jobs on exact main SHA `434d4ec836664b8bfc4b149a3126f6fa2caa0e4b`. F1.106 / PR #433 remains the latest runtime-bearing merge. Node 22/24, hosted PostgreSQL/Memgraph/Redis integration, browser/accessibility, CodeQL, mainline signed provenance/SBOM attestation and evidence consolidation passed.
- **Aikido replacement initiative:** mainline contains no Aikido package, lockfile entry, runtime import, application dependency or API client. Issue [#443](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/443) owns the phased internal replacement program. Vendor API collector [PR #442](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/442) has been closed unmerged as superseded.
- **Phase 1 merged — PR #444:** the dependency-free secret scanner is on main at merge commit `8669c4bae270820dfec7f53e349f0858a392a708`. It performs read-only current-tree and bounded Git-history text scanning, emits redacted JSON/SARIF and has 15/15 focused synthetic tests. Its coverage remains deliberately partial for unsupported/binary/non-regular inputs.
- **Repository coverage:** the current-tree scan enumerated 744 paths, scanned 681 text files (~9.46 MB), skipped 62 binary files and one non-regular/submodule entry, detected no supported rule matches and correctly reports `PARTIAL`. The history scan traversed 1,043 reachable non-merge commits (50,796,610 patch bytes); 67 binary patches were excluded, so it also reports `PARTIAL` with no supported rule matches. These limited results do not prove absence of secrets and do not resolve the historical vendor findings.
- **Legacy and independent gates:** #234/#235/#277 remain OPEN; #23 remains OPEN / PARTIAL; independent #14/#25 remain OPEN / NOT PERFORMED. Legacy proposal PR counts are historical dispositions, not scanner-finding closure.
- **Release decision:** 8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN; `readyForProduction=false`; NOT_PRODUCTION_CERTIFIED / NO-GO. Package 0.6.2 remains private/unreleased; no SemVer bump, tag, publication, deployment or production promotion is authorized.
- **Internal JavaScript SAST Phase 2 merged — PR #446:** [source map and parser decision](security/INTERNAL-SAST-SOURCE-MAP.md) documents source/sink boundaries, safe wrappers and the five enabled rules. PR #446 merged at `434d4ec836664b8bfc4b149a3126f6fa2caa0e4b`; the final head `beaa7561467906484df4865c5acfc2b0b453b722` passed push #47671537031 and PR #47671540211, and post-merge mainline workflow #47672066768 passed 7/7. The exact devDependency Acorn 8.19.0 powers `npm run security:sast`. Every rule has immutable threat metadata (owner, threat, sources, sinks, safe wrappers, severity rationale, confidence, CWE references, limitations and first supported version), exported in JSON and SARIF. Rule 003 retains the exact source-backed math-render response/`rendered`-guard exception and no blanket `innerHTML` suppression. Rule 004 inspects destination-affecting hostname/host/protocol/port/socketPath properties, including overrides in the second options argument of Node http.request(url, options[, callback]) and http.get(url, options[, callback]); callback functions and request-only headers/path values remain negative controls. Rule 005 includes expanded directory/copy/link/symlink path sinks while its canonical-root exception remains narrow and does not claim symlink containment. The rules are bounded syntactic checks, not general interprocedural taint tracking or TypeScript/TSX analysis. Combined focused tests pass 42/42 locally on Node 22.23.5 (27 SAST + 15 secret-scanner tests; zero skips); the implementation scan at code commit `a406c268f27afb95ffea6b8cff695cde93fd3d7a` parsed 141 JS files / 1,635,924 bytes (~1.64 MB; 407,534 AST-node visits) with no parse/coverage errors and zero findings for the five enabled rules. SARIF 2.1.0 metadata parity passed. The scanner is merged but remains non-blocking and does not prove absence or replace CodeQL. [Issue #445](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/445) remains OPEN because broader TypeScript/TSX and precision acceptance criteria remain outstanding.
- **Phase 3 dependency-edge follow-on:** the initial offline package-lock/CycloneDX/npm-audit reconciler was merged in PR #447. A separate branch now compares normalized lockfile and CycloneDX dependency edges, including nearest-ancestor package resolution, workspace aliases, nested versions and optional-only omissions. Reconciler tests pass 15/15; combined Phase 1/2/3 tests pass 57/57, zero skips. Regression coverage confirms required child edges are not suppressed when an optional parent is present. This remains non-blocking and does not satisfy the separate clean `npm ci`/installed-tree comparison or qualified human review #23. See the [dependency evidence reconciliation specification](security/INTERNAL-DEPENDENCY-EVIDENCE-RECONCILIATION.md).
- **Architecture and workflow details:** see the [Internal Security Assurance Toolchain](security/INTERNAL-SECURITY-TOOLCHAIN.md) and [initiative #443](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/443).
- **Internal JavaScript SAST source map, parser decision, enabled rules, coverage limits and validation plan:** see [INTERNAL-SAST-SOURCE-MAP.md](security/INTERNAL-SAST-SOURCE-MAP.md).

---
## Historical development and security status — 5 December 2026 UTC (previous exact-main snapshot after PR #440; superseded by current status above)

- **Runtime baseline:** F1.106 / [PR #433](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/433) is the latest runtime-bearing merge (71c53ec7c196fc94622671564e3c56bde97f1032); issue #432 is CLOSED. Both remote and container plugin-runner adapters enforce a streamed 1 MiB response cap.
- **Latest docs-only merges:** [PR #437](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/437), [PR #438](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/438), [PR #439](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/439) and [PR #440](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/440) are merged. #440 reconciles mainline README, docs index, roadmaps, release-readiness/evidence and full release-gate report; no runtime, dependency, schema, migration, lockfile or package-version change.
- **Exact-main validation:** [workflow #47553399284](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47553399284) passed 7/7 jobs on 1726e835cdc324a66ecb90ef0c90858183f90b78. Node 22.23.4 and 24.22.1 each passed 1,199/1,199 Hub and 94/94 EnginEx tests. Hosted PostgreSQL/Memgraph/Redis passed 273/273 with zero failures/skips; fresh and idempotent migrations each passed 22/22. Browser/accessibility smoke, CodeQL, signed lockfile/SLSA provenance, SBOM attestation and evidence consolidation passed.
- **Aikido follow-up:** the 40-proposal audit records 27 merged / 13 closed without merge / 0 open, but does not establish scanner-finding closure. Follow the [Aikido evidence export runbook](security/AIKIDO-EVIDENCE-EXPORT-AND-RECONCILIATION-RUNBOOK.md). #234 needs 12 SAST + 1 secret-history per-finding records; #235 needs authorized asset identity and completed-scan history; #277 remains OPEN until vendor/source/proposal mapping is evidence-backed.
- **Release decision:** 8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN; readyForProduction=false; NOT_PRODUCTION_CERTIFIED / NO-GO. #14/#25 remain OPEN / NOT PERFORMED; #23 remains OPEN / PARTIAL. Parent #124 remains OPEN. Package 0.6.2 remains private/unreleased; no SemVer bump, tag, publication, deployment or production promotion.

See the [F1.106 post-merge report](reports/2026-12-05-VirgoScorpio-Hub-F1.106-Remote-Plugin-Runner-Output-Bound-Post-Merge.md), [full release-gate report](reports/2026-12-05-VirgoScorpio-Hub-0.6.2-Release-Gate-and-PR-Reconciliation-Report.md), [Aikido proposal audit](reports/2026-12-05-VirgoScorpio-Hub-Aikido-Autofix-Proposal-Audit.md), [Aikido evidence export runbook](security/AIKIDO-EVIDENCE-EXPORT-AND-RECONCILIATION-RUNBOOK.md), and [readiness snapshot](RELEASE_READINESS.md).

---
## Historical F1.104 merged development status — 5 December 2026 UTC / 4 December 2026 America/Chicago (main fc571f59d96c4e5435015bf23e2419a6e358c614; PR #427 merged; exact-main CI 7/7 passed) (superseded by current status above)


- **Latest merged security increment — F1.104:** [PR #427](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/427) merged at fc571f59d96c4e5435015bf23e2419a6e358c614; [issue #426](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/426) is CLOSED under parent #124. The invoke route now revalidates plugins:manage and locks the site-scoped plugin row in a short PostgreSQL transaction, then commits before sandbox runner I/O. The hosted two-site revocation barrier proves 403 / zero runner calls / zero invocation rows; the active reviewed-plugin control proves one runner call and one outcome record. The commit is the admission boundary; already-admitted calls are not retroactively cancelled.
- **Exact-main verification:** [workflow #47476797604](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47476797604) passed **7/7 jobs** on exact main. Node 22/24 each passed 1,189/1,189 Hub and 94/94 EnginEx tests; hosted PostgreSQL/Memgraph passed 273/273 with zero skips; 22/22 fresh migrations and 22/22 idempotent re-entry; browser/accessibility, CodeQL, signed lockfile/provenance, SBOM attestation and canonical evidence consolidation all passed. Readiness [#15914426242](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47476797604/artifacts/15914426242); signed supply-chain evidence [#15914189603](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47476797604/artifacts/15914189603); live integration evidence [#15914665387](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47476797604/artifacts/15914665387).
- **Dependency and SBOM snapshot:** 200 CycloneDX components / 201 dependency records on both runtimes; lockfile SHA-256 2161e973aa69dd39bff238fbc6815b29511fbf636ca5ada5242b5860229adc72; Node 22 SBOM SHA-256 237bfe3f9b18274799bfd2f8bae99e99eb719c59659e5702c18f1d6a11ab54e3; Node 24 SBOM SHA-256 99be39b3c52a56076198d1ec6733e5aed19d6ba678b3b08d93e6642984482253. Full and production npm audit scopes each report zero vulnerabilities; qualified dependency/license review remains open.
- **Merged chronology:** PRs #416 (media upload), #418 (plugin registration), #421 (plugin lifecycle), #422–#425 (inventory, root SPDX/SBOM, assurance and dependency evidence), and #427 (plugin invocation admission) are merged. The initial baseline sweep and the post-merge sweep both ended with zero open PRs.
- **Tenant-inventory status:** 28 route/flow families, 80 declared route patterns, 26 source files and 75 test files. The generated inventory now documents F1.104’s transaction-time invoke admission boundary. It remains a maintainer navigation aid, **not** an independent review or exhaustive coverage claim.
- **Release decision:** canonical readiness remains **8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN**; readyForProduction=false. Tenant review #14 and platform assessment #25 remain OPEN / NOT PERFORMED; dependency/license review #23 remains OPEN / PARTIAL; parent #124 remains open. Production remains **NO-GO / NOT_PRODUCTION_CERTIFIED**; package 0.6.2 remains private/unreleased. No SemVer increment, tag, publication, deployment or promotion is authorized.

See the [5 December F1.104 post-merge verification report](reports/2026-12-05-VirgoScorpio-Hub-F1.104-Plugin-Invocation-Admission-Post-Merge.md), the [updated 0.6.2 release-gate and PR-sweep report](reports/2026-12-04-VirgoScorpio-Hub-0.6.2-Release-Gate-and-PR-Sweep-Report.md), and the [F1.104 implementation report](reports/2026-12-04-VirgoScorpio-Hub-F1.104-Plugin-Invocation-Admission-Candidate.md). The independent-review boundaries and historical F1.103/F1.98 reports below remain unchanged.

## Historical mainline and development status — 2 December 2026 (superseded by the 5 December post-merge snapshot)

- **Latest verified runtime-bearing mainline:** `44b6521073559211bd4398b7eeb49fc0225d4734`. F1.96 / PR #393 merged and closed issue #390.
- **Exact-main CI:** [workflow #1823 / run 46975529089](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46975529089) passed 7/7 jobs: Node 22/24 each 1,180/1,180 Hub and 94/94 EnginEx; hosted PostgreSQL/Memgraph 253/253 with zero skips across 42 serialized files; 22/22 fresh/idempotent migrations; audits zero vulnerabilities; browser smoke; CodeQL; signed lockfile/SBOM attestation; evidence consolidation.
- **Formal release readiness:** artifact [#15655703632](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46975529089/artifacts/15655703632) reports 8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN; `readyForProduction=false`; NOT_PRODUCTION_CERTIFIED / NO-GO.
- **PR sweep:** PRs #387, #389, #391, #392 and #393 are merged; final open-PR search returned zero open PRs.
- **F1.96 / issue #390:** the pre-fix hosted PostgreSQL barrier reproduced stale 200 metadata responses for task list/detail after concurrent `ai:use` revocation. PR #393 now revalidates `ai:use` and executes each protected SELECT in the same site-first transaction/queryable. Post-fix hosted tests prove both reads wait and return 403 without task metadata. Native-store defaults and injected-store fallback remain compatible; issue #390 is closed. See the [F1.96 implementation report](reports/2026-12-02-VirgoScorpio-Hub-F1.96-AI-Task-Read-Authorization.md).
- **F1.93/F1.94/F1.95:** their existing transaction-bound read protections remain merged and included in exact-main test coverage.
- **Parent and independent assurance:** issue #124 remains open; independent tenant review #14 and platform assessment #25 remain OPEN / NOT PERFORMED; dependency/license review #23 remains OPEN / PARTIAL.
- Package 0.6.2 remains private/unreleased. No SemVer increment, tag, publication, deployment or production promotion is authorized.

## Historical mainline and development status — 2 December 2026 (before PR #387 merge; main 49bcc21a26baadd8554447c264b9b2fcf606a70c)

- **Current exact main:** `79feaa7b944a6aa441e46c15b3b13ffa6c81d661`; exact-main workflow [#1799](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46860538859) passed 7/7 jobs.
- **Live verification:** Node 22/24 each passed 1,173/1,173 Hub and 94/94 EnginEx tests; hosted PostgreSQL/Memgraph passed 244/244 with zero skips; 22/22 fresh/idempotent migrations; browser smoke; CodeQL; signed attestations; evidence consolidation.
- **Formal readiness:** artifact [#15592079533](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46860538859/artifacts/15592079533) records 8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN; NOT_PRODUCTION_CERTIFIED / NO-GO.
- **F1.93/F1.94:** PR #384 / issue #383 and PR #386 / issue #385 are merged. Page inventory, detail and revision reads revalidate capability inside the same PostgreSQL transaction as the protected content query. The combined barrier suite passed 8/8 assertions with zero skips. See the [post-merge report](reports/2026-12-02-VirgoScorpio-Hub-F1.93-F1.94-Page-Read-Authorization-Post-Merge-Report.md).
- **Parent and independent assurance:** #124 remains open; independent tenant review #14 and platform review #25 remain OPEN / NOT PERFORMED; dependency/license review #23 remains OPEN / PARTIAL.
- Package 0.6.2 remains private/unreleased. No SemVer increment, tag, publication, deployment or production promotion is authorized.

## Historical mainline and issue #124 continuation — 1 December 2026 America/Chicago (PR #367 merged)

- **At the 1 December 2026 checkpoint, GitHub main was:** 889860dcf89a881de5c5fe4a62a31dc2428b0950 after PR #367.
- **Exact-main CI:** [workflow #46702680278](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46702680278) completed successfully; all 7/7 jobs passed, including Node 22/24, hosted PostgreSQL/Memgraph, browser/accessibility smoke, CodeQL, signed lockfile/SBOM attestation and evidence consolidation.
- **Canonical readiness:** exact-main artifact [#15515329131](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46702680278/artifacts/15515329131) reports 8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN; readyForProduction=false; NOT_PRODUCTION_CERTIFIED / NO-GO. Hosted database validation passed 235/235 tests with zero skips; 22/22 fresh migrations and 22/22 idempotent re-entry checks passed.
- **Merged issue #124 work:** PR #367 serializes private library list/detail/history/download and optimization-source metadata reads against concurrent library:manage revocation; byte-store reads happen after commit. Four hosted PostgreSQL races passed on exact main.
- **Next bounded candidate:** security/f1-public-asset-read-auth-2026-12-01 applies transaction-time media:manage revalidation to authenticated GET /api/v1/media inventory reads for local and S3 providers. A hosted PostgreSQL revocation-race regression is added; exact-head CI is pending.
- **Local validation:** full serial top-level Node suite on Node.js 26.12.1 passed 1,167/1,170 tests; 0 failed; 3 platform/environment-conditional skips. `node scripts/verify.js` passed 241 required paths and syntax-checked 322 JavaScript files. The focused local/S3 queryable tests passed 2/2; tenant-inventory freshness and `git diff --check` passed. Local PostgreSQL/Memgraph are not configured, so the new role-revocation race awaits hosted CI.
- **Assurance:** #14 and #25 remain OPEN / NOT PERFORMED; #23 remains OPEN / PARTIAL. #13, #24, #26, #32 and #234/#235/#277 remain separate obligations. Issue #124 remains OPEN; neither the merged tranche nor this candidate is an independent assessment or exhaustive review.
- Package 0.6.2 remains private/unreleased. No SemVer increment, tag, publication, deployment or production promotion is authorized.

## Historical status snapshot — PR #361 (30 November 2026; superseded by PR #363)

- **GitHub main at the PR #361 historical snapshot:** `2b02a06416a4ac538639ab11aeeac99e27259337`, merged through test/documentation/inventory PR #361. Runtime integration PR #355 remains at `c06d99ae1fc1bc4584be98b650f0119c400f62ca`; PR #361 introduces no runtime change.
- **Latest exact-main CI:** [workflow #46478449471](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46478449471) passed 7/7 jobs, including Node 22/24, hosted PostgreSQL/Memgraph, browser smoke, CodeQL, signed lockfile/SBOM attestation and evidence consolidation.
- **Exact-source results:** Node 22/24 each passed 1,162/1,162 Hub and 94/94 EnginEx tests; hosted PostgreSQL/Memgraph passed 219/219 across 39 files with zero skips; 22/22 fresh/idempotent migrations; browser smoke 9/9; npm audit zero vulnerabilities.
- **Canonical readiness:** artifact [#15405988873](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46478449471/artifacts/15405988873) is bound to `2b02a06416a4ac538639ab11aeeac99e27259337`; 8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN; `readyForProduction=false`; NOT_PRODUCTION_CERTIFIED / NO-GO. Readiness JSON SHA-256: `28162a94211f292af2f5c50c5c0114f77aede08e95a599ce9d37c035198041fd`.
- **Current release-gate report:** [30 November 0.6.2 release-gate and PR reconciliation report](reports/2026-11-30-VirgoScorpio-Hub-0.6.2-Release-Gate-and-PR-Reconciliation-Report.md).
- **Assessor hand-off:** [30 November source-bound hand-off report](reports/2026-11-30-VirgoScorpio-Hub-Tenant-Isolation-Assessor-Handoff-Refresh.md) and the [assessment brief](assessors/TENANT-ISOLATION-ASSESSMENT-BRIEF.md) distinguish mainline evidence from independent review, which remains NOT PERFORMED.
- **Independent assurance:** tenant/site review #14 and platform assessment #25 remain OPEN / NOT PERFORMED; dependency/license review #23 remains OPEN / PARTIAL. Issue #32 remains the funding/authority gate; no assessor contact, paid engagement or productive unpaid work is authorized.
- Package 0.6.2 remains private/unreleased. No SemVer increment, tag, publication, deployment or production promotion is authorized.


## Start here

| If you need toâ€¦ | Read |
|---|---|
| Review the breaking project identity change and migration requirements | [Change record](../change.md) |
| Make your first contribution from a fresh clone | [Contributor Quickstart](CONTRIBUTOR-QUICKSTART.md) |
| Understand the platform layout, API composition, renderer boundary, authentication, and commerce route seams | [Architecture](ARCHITECTURE.md) |
| Migrate templates from EnginEx 6.x to 7.0.0 after legacy JavaScript execution removal | [EnginEx 7.0.0 Migration Guide](ENGINEX-7-MIGRATION.md) |
| Review current exact-SHA CI evidence and production disposition | [Release Evidence](RELEASE-EVIDENCE.md) |
| Review the 1 December tenant read-path authorization continuation under issue #124 | [Tenant read-path authorization review](reports/2026-12-01-VirgoScorpio-Hub-Tenant-Read-Authorization-Review.md) |
| Review the bounded private-library read authorization and storage-read boundary | [Library read authorization review](reports/2026-12-01-VirgoScorpio-Hub-Library-Read-Authorization-Review.md) |
| Review the current 0.6.2 release decision, exact-main CI, PR disposition and production blockers | [4 December 2026 release-gate and PR sweep report](reports/2026-12-04-VirgoScorpio-Hub-0.6.2-Release-Gate-and-PR-Sweep-Report.md) |
| Review the merged F1.104 plugin invocation admission fix and exact-main verification | [5 December F1.104 post-merge verification report](reports/2026-12-05-VirgoScorpio-Hub-F1.104-Plugin-Invocation-Admission-Post-Merge.md) |
| Review F1.104 implementation details and the original candidate/fixture chronology | [F1.104 implementation report](reports/2026-12-04-VirgoScorpio-Hub-F1.104-Plugin-Invocation-Admission-Candidate.md) |
| Review the previous exact-main release-gate checkpoint | [2 December 2026 release-gate and PR sweep report](reports/2026-12-02-VirgoScorpio-Hub-0.6.2-Release-Gate-and-PR-Sweep-Report.md) |
| Review the historical 30 November 2026 release-gate checkpoint | [30 November release-gate and PR reconciliation report](reports/2026-11-30-VirgoScorpio-Hub-0.6.2-Release-Gate-and-PR-Reconciliation-Report.md) |
| Review the historical 0.6.2 gate and mainline CI snapshot as of 9 November | [0.6.2 Release Gate Report â€” 9 November 2026](reports/2026-11-09-VirgoScorpio-Hub-0.6.2-Release-Gate-Report.md) |
| Review the current F1.20 merge and tenant-isolation pre-review continuation | [Tenant-Isolation and Release Continuation â€” 10 November 2026](reports/2026-11-10-TENANT-ISOLATION-PRE-REVIEW.md) |
| Prepare the independent tenant/site assessment hand-off (preparation only; no assessment or engagement is authorized) | [Current assessment brief](assessors/TENANT-ISOLATION-ASSESSMENT-BRIEF.md), [engagement preparation](assessors/INDEPENDENT-REVIEWER-ENGAGEMENT.md), and [30 November hand-off refresh](reports/2026-11-30-VirgoScorpio-Hub-Tenant-Isolation-Assessor-Handoff-Refresh.md) |
| Review the previous mainline production release gate | [0.6.1 Release Gate Report â€” 4 November 2026](reports/2026-11-04-VirgoScorpio-Hub-0.6.1-Release-Gate-Report.md) |
| Review repository-wide reuse patterns, refactoring changes, and optimization priorities | [Codebase Optimization Review â€” 4 November 2026](CODEBASE-OPTIMIZATION-REVIEW-2026-11-04.md) |
| Understand the project mission and human-AI symbiosis vision | [VirgoScorpio Hub Manifesto](../VIRGOSCORPIO-HUB-MANIFESTO.md) |
| Apply the manifesto to product and engineering decisions | [Engineering Principles](VIRGOSCORPIO-HUB-PRINCIPLES.md) |
| Understand the proposed real-time, collaboration and AI architecture | [Real-Time and AI Architecture](REALTIME-AI-ARCHITECTURE.md) |
| Review the implemented developer-preview presence foundation and its limits | [Real-Time Foundation 1](REALTIME-FOUNDATION-F1.md) |
| Operate and troubleshoot the real-time preview without overstating its guarantees | [Real-Time Operations Runbook](REALTIME-OPERATIONS.md) |
| Configure trace correlation, the secured local OTLP collector profile, trust boundaries and safe attributes | [Observability and Trace Correlation](OBSERVABILITY.md) |
| Define and validate the production OTLP backend/security/governance/ownership evidence before deployment | [Production Observability Deployment Contract](OBSERVABILITY-DEPLOYMENT.md) |
| Review the CRDT/OT evaluation and collaborative editing recommendation | [Collaborative Editing Spike](COLLABORATIVE-EDITING-SPIKE.md) |
| Review existing AI provider adapters and integration boundaries | [AI Integration](AI-INTEGRATION.md) |
| Review recorded architecture trade-offs | [Architecture Decisions](ARCHITECTURE-DECISIONS.md) |
| Compare current feature coverage with planned capabilities | [Feature Coverage Matrix](FEATURE-PARITY.md) |
| Set up a local checkout | [Development](DEVELOPMENT.md) |
| Run tests or interpret validation | [Testing](TESTING.md) |
| Report a security issue or understand risk boundaries | [Security](SECURITY.md) and root [SECURITY.md](../SECURITY.md) |
| Understand project decisions, contribution stewardship, and funding transparency | [Governance](../GOVERNANCE.md) |
| Review the proposed zero-reserve operating and capital controls (**draft; not adopted**) | [Zero-Reserve Operating and Capital Resolution Draft](governance/ZERO-RESERVE-OPERATING-AND-CAPITAL-RESOLUTION-DRAFT.md) |
| Community behavior, reporting, and enforcement. | [Code of Conduct](../CODE_OF_CONDUCT.md) |
| How project contributions and collaborators are credited. | [Contributor Recognition](../CONTRIBUTOR_RECOGNITION.md) |
| Explore research topics or collaborate on technical investigations | [Research & Collaboration](../RESEARCH_COLLABORATION.md) |
| Review the reconciled 0.6.2 preview defaults, provider boundaries and explicit exclusions | [0.6.2 Release Scope](RELEASE-SCOPE.md) |
| Compare current, partial and future platform capabilities | [Feature Coverage Matrix](FEATURE-PARITY.md) |
| Decide whether a release can ship | [Release readiness](RELEASE_READINESS.md) |
| Plan work without making unsupported promises | [Roadmap](ROADMAP.md) |
| Update docs consistently | [Documentation standards](DOCUMENTATION_STANDARDS.md) |
| Manage local linked worktrees, ignored dependency/build caches and the weekly cleanup task | [Local Git Worktree Maintenance](WORKTREE-MAINTENANCE.md) |

## Documentation principles

- State the tested Node version, dependencies, command, and expected outcome when documenting a procedure.
- Mark requirements separately from optional integrations.
- Distinguish code availability from verified behavior, and tested behavior from production certification.
- Prefer copy/paste commands that work from the repository root.
- Never include live secrets, unredacted logs, customer data, or production identifiers.
- Keep feature tables, badges, architecture diagrams, screenshots, and examples synchronized with the current code.
- Keep proposed architecture and planned features visibly separate from implemented and validated capabilities.
- Apply the Human-AI agency principles to AI-enabled features, real-time collaboration, data use, attribution and approval design.

## Evidence and freshness

CI and local checks are snapshots. A release owner should rerun relevant checks against the exact release commit and record the evidence in the release process. For the last known certification state and remaining evidence, see [Release readiness](RELEASE_READINESS.md).
