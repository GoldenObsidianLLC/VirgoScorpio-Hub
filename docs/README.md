# VirgoScorpio Hub Documentation

## Current development and security status — 3 December 2026 (America/Chicago; main f27163c918e84e7f01c61a8195ca5c5e88bab7b0; F1.98–F1.103 remediations in review)

- **Mainline:** f27163c918e84e7f01c61a8195ca5c5e88bab7b0 includes F1.98 / PR #400, F1.99 / #402, F1.100 / #404, F1.101 / #406, F1.102 runtime PR #409 and docs reconciliation PR #410. Exact-main #47236461433 had all producer jobs and signed/verified lockfile/SBOM attestation pass, but candidate evidence aggregation failed because GitHub Actions API job metadata was unavailable. A successful consolidated exact-main readiness run remains required.
- **F1.102 / [issue #408](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/408) / [PR #409](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/409):** merged; post-merge docs reconciliation [PR #410](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/410) is also merged. Exact-head #47227143605/#47227155295 passed Node 22/24 1,184/1,184, hosted PostgreSQL/Memgraph 271/271 zero skips, collaboration browser 4/4, browser 9/9, CodeQL and evidence consolidation. Exact-main #47228313694 on the F1.102 runtime merge SHA passed signed lockfile/SBOM attestation and evidence consolidation.
- **F1.102 local verification:** focused realtime/session suite 62 passed / 0 failed / 1 expected local PostgreSQL skip; full serial suite 1,181 passed / 0 failed / 3 platform-conditional skips (1,184 total); verifier 241 required paths / 330 JavaScript files. Historical F1.102 validations.
- **F1.103 / [issue #411](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/411) / [PR #412](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/412):** corrected pre-fix hosted PostgreSQL reproduction confirmed (mainline test head 6c24131b57ac0007fe5ac4e7d512ed6073038beb; #47255316197: 1/1 targeted, 272/272 integration, zero skips). Candidate runtime guard reauthorizes hub and narrower document/session/edit/owner scope after the awaited reconciliation read. Final candidate head 1a3e651d855ec65c1c13a0fbf4d0f587bca52d62 passed exact-head push [#47266356147](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47266356147) and PR [#47266360425](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47266360425): Node 22/24 each 1,184/1,184, hosted PostgreSQL/Memgraph 272/272 across 47 files with zero skips, F1.103 regression 1/1 (expired session denied with no replay/snapshot payload), browser smoke 9/9, collaboration browser 4/4, CodeQL and evidence consolidation passed. npm audit reported zero vulnerabilities. PR #412 is ready for human review and remains unmerged; non-mainline attestation is skipped by policy.
- **F1.103 local verification:** focused realtime WebSocket, tenant-isolation and Redis suite **41/41 passed**; prior full serial suite **1,181 passed / 0 failed / 3 platform-conditional skips** (1,184 total); verifier 241 required paths / 331 JavaScript files. The PostgreSQL regression skips locally without DATABASE_URL and is not counted as a pass.
- **Generated security inventory:** 28 families / 80 route patterns / 25 source files / 73 referenced tests. Generator and --check pass. Catalog/map/JSON are maintainer navigation aids, not independent coverage proof.
- **CI provenance:** valid F1.103 pre-fix replay was reproduced on clean mainline at head 6c24131b57ac0007fe5ac4e7d512ed6073038beb (#47255316197, targeted 1/1 and 272/272 integration, zero skips). An intermediate post-fix run failed only because the test inspected the async authorization log too early; the test now awaits the actual inactive-session callback. Exact-head push/PR #47266356147/#47266360425 both pass, including post-fix PostgreSQL denial and successful evidence consolidation. Exact-main #47236461433 after docs PR #410 still requires a successful evidence consolidation rerun; signed attestation had passed there.
- **Assurance and release boundary:** parent #124 remains open; independent tenant review #14 and platform assessment #25 remain NOT PERFORMED; dependency/license review #23 remains PARTIAL. Production remains **NO-GO / NOT_PRODUCTION_CERTIFIED**; package 0.6.2 remains private/unreleased. No SemVer increment, tag, publication, deployment or promotion is authorized.
- **F1.103 next step:** PR #412 is ready for human review; it has no recorded approval and remains unmerged. After merge, require exact-main CI, signed lockfile/SBOM attestation and canonical evidence consolidation before any release consideration.

See the [F1.103 report](reports/2026-12-04-VirgoScorpio-Hub-F1.103-WebSocket-Reconcile-Session-Expiry.md), [design](superpowers/specs/2026-12-04-f1-103-websocket-reconcile-session-expiry-design.md) and [plan](superpowers/plans/2026-12-04-f1-103-websocket-reconcile-session-expiry.md). The F1.102 report remains the record for the merged WebSocket write fix.

## Historical mainline and development status — 2 December 2026 (superseded by the snapshot above)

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
| Review the current 0.6.2 release decision, exact-main CI, PR disposition and production blockers | [2 December 2026 release-gate and PR sweep report](reports/2026-12-02-VirgoScorpio-Hub-0.6.2-Release-Gate-and-PR-Sweep-Report.md) |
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
