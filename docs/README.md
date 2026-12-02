# VirgoScorpio Hub Documentation

<p align="center">
  <img src="../assets/brand/virgoscorpio-hub-logo-on-white.png" alt="VirgoScorpio Hub logo" width="176" />
</p>

## Latest verified mainline, release-readiness and dependency/SBOM evidence — 2 December 2026

- **Exact current main:** ad09c21379943e5d5af5e8d341fc8269c0a60bf0. The application/runtime and dependency graph review was performed at 84eea318a372356f38621c83c98cbcf1ffc9de37; PR #381 and its predecessor docs PRs are documentation-only successors and do not change application source, submodule gitlink, package manifest, lockfile or dependency graph.
- **Latest exact-main workflow:** [#46832602310](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46832602310) passed 7/7 jobs. Node 22.23.4/24.22.1 each passed 1,172/1,172 Hub and 94/94 EnginEx tests; hosted PostgreSQL/Memgraph passed 236/236 with zero skips; 22 migrations applied fresh and 22 idempotent re-entry checks passed; browser/accessibility, CodeQL, signed mainline attestation and evidence consolidation passed.
- **Canonical readiness:** [artifact #15581295468](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46832602310/artifacts/15581295468) digest sha256:ca6ebf8ef69c378b6aadbf298696ec1b0e2ca0dfeff4d7d8ad45b0c0a7423a02. Detailed readiness JSON SHA-256 79312aa7b18e09cf0653534b73ba1a814d91cdb230c39ad32adaf95edf6e5a50; Markdown SHA-256 abfab5965a1ef15c117e7bc484db5240c70aa7a3ee0b6a1ae9407dbe847e8b43. Final CI evidence JSON/Markdown SHA-256 c1fd3613299a4d4604c352317f0dab2f2535fa8e08e0d45ee146c210317787d8 / 9b4c0aeddbe330a264eb5b44dc2e6e1160c869e9fa886e940280bf9da61c1593. Result remains 8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN, readyForProduction=false, NOT_PRODUCTION_CERTIFIED / NO-GO.
- **Current mainline supply chain:** [attestation artifact #15581240658](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46832602310/artifacts/15581240658) digest sha256:ea752b0704926612a7c256de2fd5f8638f6527685a0563a04cea19044d9227c5. It verifies source ad09c21379943e5d5af5e8d341fc8269c0a60bf0, lockfile SHA-256 2080a3b11b5cfac93beb49ddabe76b62b9f644857a431544da671b20c87222b4, and Node 22 SBOM SHA-256 d095a18e0b72b1a7135a706fb36f876ceb6bec8ac123950dee4d79f3b5cabd3d.
- **Dual-runtime SBOM:** Node 22 and Node 24 CycloneDX 1.5 outputs each have 200 components / 201 dependency records and identical sorted component/dependency graphs. Node 24 SBOM SHA-256 f0164678e278aefc6fe76160c4ba9d74b8c939d294f8ee2b780fc37ff110f315; UUID serial numbers make file hashes differ.
- **Issue #23 maintainer pre-review:** [report](reports/2026-12-02-VirgoScorpio-Hub-Dependency-SBOM-Maintainer-PreReview.md). Clean npm ci, npm ls, full/production audits, SBOM parity, attestation metadata and GitHub alert inventories were reviewed. Local Windows Node 26.12.1/npm 11.20.0 install is supplementary; supported Node 22/24 CI is authoritative.
- **License/distribution review remains unresolved:** 15 GPL/LGPL-bearing SBOM components include required runtime EnginEx 7.0.0 (GPL-2.0-or-later) and 14 optional Sharp/libvips platform packages. Bundled library notices and nested SBOM component treatment require qualified review.
- **Historical Aikido evidence:** the 20 November 2026 PDF reports 4 open-source dependency findings (3 Medium / 1 Low), but only aggregate counts and no individual package/advisory/CVE details. It separately lists SAST and secret-history findings. Current GitHub Dependabot/CodeQL open inventories are zero; they do not reconcile the historical Aikido findings. Issue #23 remains OPEN / PARTIAL.
- **Dependency maintenance:** 15 exact-pinned direct packages have newer registry releases (one major candidate); npm dedupe --dry-run proposed four transitive version moves. No upgrade or dedupe was applied. node-domexception@1.0.0 is a deprecation notice in the optional Google Cloud Storage dependency chain.
- **Other formal gates:** #14/#25 remain OPEN / NOT PERFORMED; #23 remains OPEN / PARTIAL; #13, #24, #26, #32, #234/#235/#277 and parent authorization issue #124 remain separate obligations.
- **Release boundary:** virgoscorpio-hub@0.6.2 remains private/unreleased. No SemVer increment, tag, publication, deployment or production promotion is authorized.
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
