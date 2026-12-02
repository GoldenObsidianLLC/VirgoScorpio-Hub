# VirgoScorpio Hub Documentation

<p align="center">
  <img src="../assets/brand/virgoscorpio-hub-logo-on-white.png" alt="VirgoScorpio Hub logo" width="176" />
</p>

## Latest verified application/runtime baseline and issue #124 continuation — 2 December 2026 (mainline run #46821267504; PR #379)

- **Exact source:** main is d1dcf408bfd61a3b50892562a45243817631e439; PR [#379](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/379) closes [P1 issue #378](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/378) by serializing GET /api/v1/plugins capability revalidation and the tenant-scoped registry SELECT in the same PostgreSQL transaction. Parent issue [#124](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/124) remains OPEN for additional reproducible authorization gaps.
- **Evidence source:** exact-main workflow [#46821267504](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46821267504) passed all 7/7 jobs. The runtime source tree and vendored EnginEx submodule were clean and revision-identified.
- **Canonical readiness:** [artifact #15574839090](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46821267504/artifacts/15574839090) is bound to d1dcf408bfd61a3b50892562a45243817631e439; readiness JSON SHA-256 e41379d4a3daaa2fccec2a2f8560c4d3b1e0b1edce9d0c66fe24eafcc03ab932, Markdown SHA-256 95af1c16b15e0d01d450d4bda5c4e6a24ec22b3c94b032abb920934411150bd1. It reports 8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN; readyForProduction=false; NOT_PRODUCTION_CERTIFIED / NO-GO.
- **Runtime checks:** Node.js 22.23.4 and 24.22.1 each passed 1,172/1,172 Hub tests and 94/94 EnginEx tests. All full/production npm audit scopes reported zero vulnerabilities. Browser/accessibility and CodeQL passed.
- **Live database validation:** hosted PostgreSQL/Memgraph passed 236/236 tests with zero failures/skips; all 22 migrations applied fresh and all 22 idempotent re-entry checks passed. The suite exercised Redis outage/recovery and Memgraph outage/outbox recovery.
- **Supply-chain security:** exact lockfile/SBOM identity, SLSA provenance and signed SBOM attestation passed on mainline. See [run artifacts](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46821267504).
- **Tenant authorization hardening:** the pre-fix hosted barrier regression reproduced the plugin-list TOCTOU; PR #379 now revalidates plugins:read under the transaction-bound role lock before the SELECT. Generated inventory: 28 families / 80 route patterns / 22 source files / 61 referenced test files. See the [focused security review](reports/2026-12-02-VirgoScorpio-Hub-Plugin-Registry-Read-Authorization-Review.md).
- **Earlier remediations:** PR #368 serializes media inventory reads against media:manage revocation; PR #371 fixes ws at 8.23.1; PR #373 fixes fast-xml-parser at 5.12.1 and fast-xml-builder at 1.3.2; PR #375 closes issue #374 with npm 11 audit-summary compatibility; PR #369 integrates brand assets; PR #376 reconciles the prior release evidence baseline.
- **Security and release gates:** Dependabot alert #1 reports fixed and issue #372 is CLOSED. #14 and #25 remain OPEN / NOT PERFORMED; #23 remains OPEN / PARTIAL. #13, #24, #26, #32 and #234/#235/#277 remain separate obligations. Issue #124 remains OPEN; maintainer-led bounded fixes are not exhaustive coverage or independent assurance.
- **Release boundary:** virgoscorpio-hub@0.6.2 remains private/unreleased. No SemVer increment, tag, GitHub Release, publication, deployment, or production promotion is authorized.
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
| Review the current 0.6.2 release decision, source-bound CI, open PRs and production blockers | [30 November 2026 release-gate and PR reconciliation report](reports/2026-11-30-VirgoScorpio-Hub-0.6.2-Release-Gate-and-PR-Reconciliation-Report.md) |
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
