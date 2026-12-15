# VirgoScorpio Hub 0.6.2 — Release Gate Report

**Assessment date:** 15 December 2026
**Repository:** `GoldenObsidianLLC/VirgoScorpio-Hub`
**Latest finalized exact-main evidence source:** `c892c187f2440a077ea0f080c3970f8a2d7b8123` (PR #501; documentation-only)
**Latest runtime-bearing implementation source:** `28d2d198cd1ef4c345e97e0a585d58fb90542bbd` (PR #498)
**Current package:** `virgoscorpio-hub@0.6.2` (private, unreleased)
**Release decision:** `NOT_PRODUCTION_CERTIFIED / NO-GO`

## 1. Executive decision

VirgoScorpio Hub has a substantially validated engineering baseline, including Node.js 26 unit/security checks, PostgreSQL/Memgraph live integration, fresh/idempotent migrations, browser smoke, CodeQL, internal SAST diagnostics, npm audit and signed supply-chain evidence. Those results establish CI evidence for the exact source, not production certification.

The canonical finalized readiness artifact reports **8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN** and `readyForProduction=false`. The two PARTIAL gates are human dependency/lockfile review and service-less integration diagnostics. Fourteen independent/product/operational evidence gates remain missing. Keep 0.6.2 private and unreleased; do not tag, publish, deploy or promote.

## 2. Exact-source evidence

### Mainline CI

- Exact-main workflow [#49627346463](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/49627346463) completed **7/7 jobs successfully** on source `c892c187f2440a077ea0f080c3970f8a2d7b8123`.
- Canonical finalized readiness [artifact #16922565402](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/49627346463/artifacts/16922565402), archive digest `sha256:973ce204174c8e1228420dd0b11fed22829a0b410730788d58d0d3fbde363363`, records 8/2/0/14/0 and `NOT_PRODUCTION_CERTIFIED`.
- Signed supply-chain attestations [artifact #16921427550](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/49627346463/artifacts/16921427550) verify the exact lockfile and CycloneDX SBOM subjects.
- Live PostgreSQL/Memgraph producer [artifact #16920933146](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/49627346463/artifacts/16920933146), archive digest `sha256:caf0bb9a4a7fe8a0f990692474acf9818ed4523a4480e5053a6ae04d5326a873`, is source-bound to c892.

### Test and runtime results

| Area | Exact-source result |
|---|---:|
| Runtime | Node.js 26.15.0; npm 11.19.1 |
| Hub unit/security tests | **1,386/1,386 PASS**, zero failures/skips |
| EnginEx tests | **94/94 PASS**, zero failures/skips |
| Artifact/syntax check | **246 required paths**, **363 JavaScript files** syntax-checked |
| Live PostgreSQL/Memgraph integration | **275/275 PASS**, zero failures/skips |
| Fresh migrations | **24/24 applied** |
| Idempotent migration pass | **24/24 skipped as already applied** |
| Browser/Playwright smoke | Configured Chromium suite passed; manual screen-reader/WCAG acceptance remains open |
| CodeQL | PASS |
| Internal SAST diagnostics | CLEAN/complete; details below |
| Full npm audit | **0 vulnerabilities** |
| Production npm audit | **0 vulnerabilities** |
| CycloneDX SBOM | **200 components / 201 dependency records** |
| Signed SLSA provenance / SBOM attestation | PASS; exact subjects verified |

The separate service-less integration test log reports **1 pass / 68 skips**. Those skips are not live validation and remain a PARTIAL gate. The 275/275 result above comes from the dedicated live PostgreSQL/Memgraph producer artifact.

### Internal SAST diagnostics

Artifact [#16921406222](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/49627346463/artifacts/16921406222) records scanner `virgoscorpio-internal-js-sast` 0.6.5 / rules `2026-12-12.1` on Node 26.15.0:

- 795 files enumerated; 151 JavaScript files parsed; 1,799,935 bytes scanned; 453,190 AST nodes visited.
- Zero findings, parse errors, unsupported files, node/source limits or expression-limit hits.
- One warm-up plus three measured scans; stable CLEAN status, findings, coverage and source revision.
- Measured elapsed min/median/max: 317.95 / 318.18 / 341.70 ms; peak RSS 232,728 KiB.

This is one hosted run of a bounded five-rule syntactic analyzer. It does not establish precision/recall, general taint analysis, tenant authorization, host-to-host variance, p95 or an approved performance budget. Keep it report-only/non-blocking and retain CodeQL.

### Dependency and SBOM reconciliation

Source-bound technical pre-review: [DEPENDENCY-AND-LICENSE-TECHNICAL-PRE-REVIEW-2026-12-15.md](../assessors/DEPENDENCY-AND-LICENSE-TECHNICAL-PRE-REVIEW-2026-12-15.md).

- Lockfile SHA-256: `306070ef92e70b11d0e2bf43d2ce1b3f6ed60f41fd40fad1f50fe41961e281ca`.
- Current c892 SBOM SHA-256: `0ddc53025cf60e03783f9dd57e49c11fb829605c6915dd258e3aa7d7ce0e542a`.
- 210 lockfile paths / 208 package identities; 23 direct / 187 transitive; 8 development / 108 optional; 208 integrity records.
- SBOM production identities 200/200; dependency edges 428/428 matched.
- Installed tree: 186/186 installed paths matched; 23 explicit optional omissions; zero missing-required paths, extras or metadata mismatches.
- Zero third-party package entries flagged with install scripts; the root package's repository-owned KaTeX postinstall hook copies already-installed local assets and uses a safe fallback.
- Full and production npm audit each report zero findings.

Human/legal review remains incomplete. Hub and EnginEx declare GPL-2.0-or-later; 10 optional Sharp/libvips platform packages are LGPL-3.0-or-later and four optional Sharp packages have compound Apache/LGPL/MIT expressions. A qualified reviewer must assess exact upstream terms, notices, nested libvips scope, distribution model, compatibility and deliverable obligations. Automation does not close issue #23.

## 3. Canonical release-gate classification

| Classification | Count |
|---|---:|
| PASS | 8 |
| PARTIAL | 2 |
| BLOCKED | 0 |
| MISSING_EVIDENCE | 14 |
| NOT_RUN | 0 |
| **Total** | **24** |

### The two PARTIAL gates

1. **Human dependency/lockfile review:** package-lock exists and clean isolated `npm ci` succeeds, but qualified human review of direct/transitive dependencies, license terms, optional/native packages and distribution obligations is outstanding.
2. **Service-less integration diagnostics:** 1 test passes and 68 conditional tests skip. The dedicated live PostgreSQL/Memgraph producer passes 275/275; skipped tests are not counted as live validation.

### Fourteen MISSING_EVIDENCE gates

| Gate | Required evidence |
|---|---|
| `tenant-isolation-review` | Independent adversarial tenant/site isolation and authorization assessment, exact-SHA route/data/worker/realtime inventory, signed findings and retest |
| `identity-provider-e2e` | OIDC/SAML/email/MFA recovery end-to-end evidence, including failure/replay/recovery cases |
| `clamav-corpus` | ClamAV integration and malicious-file corpus evidence |
| `cloud-live-providers` | Approved live cloud-provider credentials, least-privilege scopes and provider lifecycle validation |
| `stripe-live-lifecycle` | Approved Stripe lifecycle/webhook/recovery evidence using a dedicated test account and explicit scope |
| `browser-accessibility` | Full browser acceptance and qualified WCAG/screen-reader review; smoke test alone is insufficient |
| `commerce-parity-acceptance` | Commerce feature-parity acceptance |
| `community-parity-acceptance` | Community feature-parity acceptance |
| `plugin-container-isolation` | Plugin/container isolation and adversarial boundary evidence |
| `dependency-sbom-codeql` | Qualified dependency/license/SBOM/CodeQL review artifact; automated checks alone are insufficient |
| `load-backup-restore` | Production-equivalent load/soak, fault injection, backup/restore and measured RPO/RTO evidence |
| `independent-security-review` | Independent platform security assessment, signed findings and retest |
| `operations-release-approval` | Named operational and release owners, approved runbooks, rehearsal and signed release decision |
| `observability-production` | Deployment-approved production OTLP backend and observability evidence |

## 4. Pull requests and documentation

| PR | Status | Result |
|---|---|---|
| [#500](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/500) | MERGED | Added production-assurance handoff index and assessor/reviewer briefs; documentation-only |
| [#501](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/501) | MERGED | Corrected live integration evidence to 275/275 and synchronized seven Markdown files; documentation-only; merge SHA c892 |
| [#502](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/502) | Documentation-only follow-up | Adds source-bound dependency/license pre-review, refreshes release/assurance/SAST documents, fixes handoff link; exact-head CI is the merge gate |

PR #502 changes no application code, dependency, lockfile, runtime, schema, migration, package version or release state. At report preparation it is the only open PR; all other open PRs were accounted for.

### Documentation and issue synchronization performed

- Release readiness, release evidence, scope, roadmap, project status, implementation roadmap and changelog now distinguish the latest finalized evidence checkpoint (c892) from the runtime-bearing implementation source (28d2).
- Assessor briefs for dependency/license review, tenant isolation, independent platform security, load/restore and operations/release approval were refreshed.
- Internal security toolchain, SAST source map and hosted diagnostics documentation were refreshed to the Node 26.15.0 exact-main diagnostic artifact.
- `THIRD-PARTY-NOTICES.md` points to the current technical pre-review and identifies the optional Sharp/libvips license-review scope.
- The load/restore handoff link was corrected to the actual `LOAD-FAULT-INJECTION-AND-RESTORE-BRIEF.md` path.
- GitHub issue updates were posted to #14, #23, #24, #25, #26, #32, #234, #235, #277, #443 and #445. These updates explicitly preserve unresolved/independent gates.

### Historical Aikido PR proposal inventory

A fresh GitHub REST sweep of PRs #237–#276 confirms **27 merged / 13 closed without merge / 0 open**. This is PR-state accounting, not scanner-finding resolution. The retained Aikido export remains aggregate-only; individual fingerprint-to-source dispositions under #234/#277 remain incomplete.

## 5. Governance and execution boundaries

- Issue #32's prior entity-status check is dated 2 November 2026. A current account-specific Comptroller status and SOS filing history were not retrieved. The issue now records the official Texas process and the missing governing documents required before a valid resolution or reinstatement action.
- No company resolution was adopted; no tax filing, tax payment, tax-clearance request or SOS filing was made.
- No assessor was appointed or engaged; no external spending or vendor work was initiated.
- No live Stripe lifecycle, cloud-provider credential operation, destructive fault injection, production-equivalent load/restore drill, deployment, release tag, publication or production promotion was performed.
- Local Windows repository access was denied by Local Commander permissions. The local working tree was not modified and its Git status remains unverified. Remote GitHub changes were made through the repository integration.

## 6. Recommended next execution sequence

1. **Finish PR #502:** wait for exact-head required CI; merge only if all required checks pass and the PR remains documentation-only.
2. **Governance prerequisite (#32):** an authorized company officer/member must provide or confirm the certificate of formation, operating/company agreement, actual member/manager structure, approval threshold, tax classification, authorized signers and current official entity status. Only then can the proposed zero-reserve governance resolution be validly considered. Do not file or pay based on the stale 2 November status.
3. **Qualified dependency/license review (#23):** assign an accountable qualified reviewer to inspect exact upstream license texts/notices, GPL-2.0-or-later implications, 14 optional Sharp/libvips components, nested bundled libraries, distribution model and delivered SBOM/notice completeness. Record exact SHA, reviewer identity, findings and authorized risk acceptance; then create the formal evidence JSON. Do not fabricate it.
4. **Independent tenant and platform assessments (#14/#25):** after funding/authority and rules of engagement are approved, commission independent review and retest. Maintainer CI and these handoff briefs are not substitutes.
5. **Operational qualification (#24/#26):** approve provider topology, workload/SLO budgets, resource limits, stop conditions, restore target, RPO/RTO and named owners before any live load, fault, backup or release rehearsal.
6. **Remaining product/provider gates:** complete identity, ClamAV, cloud, Stripe, browser/WCAG, commerce/community parity, plugin isolation and production OTLP evidence with their respective authorized owners.
7. **Scanner and historical finding reconciliation (#234/#235/#277/#443/#445):** obtain the detailed Aikido export through an authorized workspace administrator; verify domain ownership/scope before any active scan; continue source-backed SAST precision/false-negative review and approved outbound-policy design. Do not infer resolution from a zero-finding scan or PR merge counts.

## 7. Versioning and release boundary

Keep `0.6.2` private and unreleased. Recommend `0.7.0` for the next public release because the Node.js 26-only runtime requirement and required membership Checkout `Idempotency-Key` contract are breaking compatibility changes. Do not create a tag or publish until all required gates are accepted, the release owner signs the approval, and the exact release candidate has fresh source-bound evidence.

**Final decision: NO-GO.** Engineering CI is green, but 14 evidence gates are missing and two are partial. No production certification, release or deployment is authorized.