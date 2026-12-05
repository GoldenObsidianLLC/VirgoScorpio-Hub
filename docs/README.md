## Current development and security status — 4 December 2026 (America/Chicago; main 96758e251a4406a0c87dd259da7349e2b2e1859a; PR #425 merged; exact-main CI 7/7 passed)

- **Merged implementation and docs:** F1.98–F1.103 remain integrated. PR #416 (media uploads) merged at `122d13f77d9808ce54c572578fb4c08b7d4cb23a`; PR #418 (plugin registration) at `1db9d06c0342e0c5305755500fcefd918a881ace`; PR #421 (plugin lifecycle authorization) at `2913b7a019502c6c771f181032be14049caca427`; docs-only PR #422 at `6b506842f288c0a384d95857723e59504d796738`; root SPDX/SBOM consistency PR #423 at `408071374a758e2f501e7a4451245423edde4d80`; documentation/assurance PR #424 at `62af7bef0036368c9808bbe9b6842c7943a5db9c`; and docs/evidence-only PR #425 at current main `96758e251a4406a0c87dd259da7349e2b2e1859a`. Exact-main [workflow #47460108243](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47460108243) passed 7/7 on current main: Node 22/24 1,189/1,189 Hub and 94/94 EnginEx each; hosted PostgreSQL/Memgraph 273/273 with zero skips; 22/22 fresh and 22/22 idempotent migrations; browser/accessibility, CodeQL, signed lockfile/provenance/SBOM and evidence consolidation.
- **Latest merged security hardening:** PR #416 / issue #415 merged media-upload `media:manage` revalidation; PR #418 / issue #417 merged plugin-registration revalidation; PR #421 / issue #420 merged plugin lifecycle revocation hardening; PR #423 aligned root package SPDX metadata and CycloneDX root identity; PR #424 reconciled documentation and reviewer hand-offs; and docs-only PR #425 refreshed dependency/SBOM review evidence. Exact-main [workflow #47460108243](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47460108243) passed 7/7 on current main `96758e251a4406a0c87dd259da7349e2b2e1859a`. F1.104 / issue [#426](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/426) is the bounded next candidate for plugin invocation admission authorization. Its implementation/regression candidate is submitted as [PR #427](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/427); exact-head hosted CI is in progress, and it is not merged or CI-accepted.
- **F1.103 / [issue #411](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/411) / [PR #412](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/412):** merged at dfda97f5f910d21fcd481654f398613638d5cb7a from final PR head ba6a55e8bc18fce5645178c4e57dfb446ef4b070. Post-read WebSocket authorization prevents replay/snapshot disclosure if the authenticated session expires while collaboration reconciliation is waiting on PostgreSQL.
- **Exact-head acceptance:** final push #47267468950 and PR-context #47267475131 passed Node 22/24, PostgreSQL/Memgraph 272/272 (zero skips), the F1.103 regression 1/1 (zero skips), browser/accessibility 9/9, collaboration browser 4/4, CodeQL, npm audits (zero vulnerabilities) and candidate evidence consolidation.
- **F1.103 runtime exact-main acceptance:** [workflow #47269599592](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47269599592) passed **7/7 jobs** on dfda97f5f910d21fcd481654f398613638d5cb7a. Node 22/24 each passed 1,184/1,184 with zero skips; hosted PostgreSQL/Memgraph passed 272/272 across 47 files with zero skips; F1.103 regression passed 1/1 with zero skips; browser/accessibility 9/9; CodeQL; npm audit zero vulnerabilities; signed Sigstore lockfile/provenance and CycloneDX SBOM attestations verified; canonical evidence consolidation passed ([readiness artifact #15810382434](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47269599592/artifacts/15810382434)).
- **Documentation merge verification:** Exact-main workflow [#47272616534](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47272616534) passed 7/7 jobs on f1be983408456d4df82738ba09a9656ff31a8b0b: Node 22/24, PostgreSQL/Memgraph 272/272 across 47 files with zero skips, F1.103 regression 1/1, browser/accessibility, CodeQL, zero npm audit vulnerabilities, signed Sigstore lockfile/provenance and CycloneDX SBOM attestations, and canonical evidence consolidation ([readiness #15812036524](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47272616534/artifacts/15812036524); [supply-chain #15812380657](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47272616534/artifacts/15812380657)).
- **Generated security inventory:** 28 families / 80 route patterns / 26 source files / 75 referenced test files. Generator and freshness checks pass; catalog/map remain maintainer navigation aids, not independent coverage proof.
- **Next assurance gates under parent #124:** tenant/site-isolation review #14 and platform security assessment #25 remain NOT PERFORMED; dependency/license review #23 remains OPEN / PARTIAL. The latest source-bound SBOMs contain 200 components / 201 dependency records with identical Node 22/24 component/dependency graphs; full and production npm audits found zero vulnerabilities. Four individual Aikido finding records, qualified GPL/LGPL compatibility and independent SBOM/notice review remain outstanding. F1.104 / issue #426 is the next bounded maintainer candidate for transaction-time plugin invocation admission authorization; its hosted exact-head acceptance is pending and cannot be counted as current-main evidence. Current main is `96758e251a4406a0c87dd259da7349e2b2e1859a`; independent assessors must fetch and record their own exact revision. Canonical readiness remains 8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE; `readyForProduction=false`.
- **Assurance and release boundary:** parent #124 remains open; independent tenant review #14 and platform assessment #25 remain NOT PERFORMED; dependency/license review #23 remains PARTIAL. Production remains **NO-GO / NOT_PRODUCTION_CERTIFIED**; package 0.6.2 remains private/unreleased. No SemVer increment, tag, publication, deployment or promotion is authorized.

See the [4 December 0.6.2 release-gate and PR-sweep report](reports/2026-12-04-VirgoScorpio-Hub-0.6.2-Release-Gate-and-PR-Sweep-Report.md) for the full current disposition and [F1.104 implementation-candidate report](reports/2026-12-04-VirgoScorpio-Hub-F1.104-Plugin-Invocation-Admission-Candidate.md) for the next authorization hardening change. The [F1.103 report](reports/2026-12-04-VirgoScorpio-Hub-F1.103-WebSocket-Reconcile-Session-Expiry.md), [design](superpowers/specs/2026-12-04-f1-103-websocket-reconcile-session-expiry-design.md) and [plan](superpowers/plans/2026-12-04-f1-103-websocket-reconcile-session-expiry.md) record the prior merged WebSocket expiry fix. The [plugin registration authorization report](reports/2026-12-04-VirgoScorpio-Hub-Plugin-Registration-Authorization-Revocation.md) records merged PR #418; the [plugin lifecycle authorization report](reports/2026-12-04-VirgoScorpio-Hub-Plugin-Lifecycle-Authorization-Revocation.md) records merged PR #421 / issue #420. The [root package SPDX/SBOM consistency report](reports/2026-12-04-VirgoScorpio-Hub-Root-License-Metadata-and-SBOM-Consistency.md) records merged PR #423 and the remaining OPEN / PARTIAL issue #23 scope. The [dependency/SBOM maintainer pre-review](reports/2026-12-02-VirgoScorpio-Hub-Dependency-SBOM-Maintainer-PreReview.md) includes exact-main PR #425 revalidation, signed attestation hashes and the current readiness boundary.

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
| Review the current 0.6.2 release decision, exact-main CI, PR disposition and production blockers | [4 December 2026 release-gate and PR sweep report](reports/2026-12-04-VirgoScorpio-Hub-0.6.2-Release-Gate-and-PR-Sweep-Report.md) |\n| Review the next plugin invocation authorization candidate and its local validation/hosted-CI acceptance criteria | [F1.104 plugin invocation admission candidate](reports/2026-12-04-VirgoScorpio-Hub-F1.104-Plugin-Invocation-Admission-Candidate.md) |\n| Review the previous exact-main release-gate checkpoint | [2 December 2026 release-gate and PR sweep report](reports/2026-12-02-VirgoScorpio-Hub-0.6.2-Release-Gate-and-PR-Sweep-Report.md) |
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
