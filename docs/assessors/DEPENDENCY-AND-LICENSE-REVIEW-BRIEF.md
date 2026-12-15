# Dependency, SBOM and license review brief

**Tracking:** issue #23 · Gate `dependency-sbom-codeql`  
**Status:** human review OPEN; automation evidence is not a legal or maintainer sign-off.  
**Preparation date:** 15 December 2026.

## Purpose

Provide a bounded handoff for a qualified maintainer and, where needed, legal/licensing reviewer to inspect the exact release candidate's dependency tree, lockfile, SBOM, provenance, attestations, advisories, lifecycle scripts, native/optional packages and distribution obligations.

This is not a legal opinion, license clearance, or authorization to distribute package 0.6.2.

## Candidate and existing machine evidence

- Latest finalized exact-main evidence checkpoint at this refresh: `c892c187f2440a077ea0f080c3970f8a2d7b8123` (PR #501; documentation-only). PR #502 is a documentation-only follow-up; it changes no package/lockfile/dependency/runtime evidence.
- Runtime-bearing main implementation: `28d2d198cd1ef4c345e97e0a585d58fb90542bbd`.
- Runtime-source exact-main workflow: [#49351781242](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/49351781242), 7/7 jobs passed. Documentation-only mainline revalidation: [#49627346463](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/49627346463), 7/7 jobs passed; signed attestation artifact #16921427550 verifies the exact c892 mainline lockfile/SBOM subjects.
- Full and production npm audits: zero reported vulnerabilities.
- CycloneDX inventory: 200 components / 201 dependency records.
- Signed SLSA provenance and CycloneDX SBOM attestations verified in the exact-main workflow.
- PR #498 introduced no dependency or lockfile change.
- Prior exact-candidate reconciliation found 14 optional Sharp/libvips platform components with LGPL-3.0-or-later or compound Apache/LGPL/MIT license expressions. This is a review trigger, not a conclusion that the distribution is compliant or non-compliant.

The source-bound technical pre-review dated 15 December is in `docs/assessors/DEPENDENCY-AND-LICENSE-TECHNICAL-PRE-REVIEW-2026-12-15.md`. It records the exact lockfile/SBOM hashes, 210 lockfile paths / 208 identities, 200/200 SBOM package identities, 428/428 dependency edges, 186/186 installed-path matches with 23 optional omissions, zero audit findings, and the signed attestation subject binding for runtime SHA `28d2d198cd1ef4c345e97e0a585d58fb90542bbd`. PR #501 changes documentation only; the dependency graph remains the PR #498 runtime baseline. Re-fetch evidence for any later runtime-bearing candidate and verify its subject SHA/digests before reusing it.

## Reviewer competence and independence

The reviewer should be a named maintainer experienced in npm/package-lock semantics, software supply-chain evidence and SBOM formats. License conclusions involving LGPL/GPL compatibility, notices, distribution or bundled native components should be reviewed by a qualified legal/licensing professional. Record identity, role, qualifications, conflicts and review date. Do not imply that an automated scanner or the implementer independently approved their own work.

## Review procedure

1. Confirm the clean checkout and exact full candidate SHA. Record Node.js/npm versions and platform used for `npm ci`.
2. Reconcile `package.json`, committed `package-lock.json`, a clean install tree and CycloneDX components/dependency edges. Explain every version, path, optional omission, override, addition or removal.
3. Inspect direct and transitive dependencies, package provenance, pinned versions, registry/source origin, integrity fields, deprecated/unmaintained packages and known advisories.
4. Inspect lifecycle scripts and install hooks. Specifically verify the root `postinstall` behavior that copies local KaTeX stylesheet/font assets and confirm it does not download remote code or mutate unrelated files.
5. Review optional/native platform dependencies, especially Sharp/libvips packages and their exact upstream license texts, compound expressions, platform inclusion behavior, runtime loading and distribution/bundling model.
6. Inspect all license texts, copyright notices, NOTICE files, attribution requirements, source-offer/source-disclosure obligations, modification obligations, patent terms and compatibility with the intended private/public distribution model.
7. Verify that the generated SBOM accurately represents the candidate install tree and that the signed provenance/attestation subject digests bind to the same lockfile/SBOM bytes and exact source revision.
8. Reconcile npm audit, dependency scanning and CodeQL results for the exact candidate. Distinguish zero findings from skipped, partial, unavailable or non-blocking checks.
9. Create remediation issues for actionable findings; retest the exact candidate after changes. Record residual uncertainty and any formal risk acceptance by an authorized owner.

## Required output

Retain a report with:
- exact full commit SHA, package version and review date;
- reviewer identity, qualifications, conflicts and review authority;
- tool/runtime versions and exact commands or procedures;
- lockfile/install/SBOM reconciliation counts and all explained deltas;
- dependency inventory and advisory disposition;
- per-package license/notice/distribution conclusions, including Sharp/libvips;
- lifecycle-script and bundled-asset findings;
- provenance and attestation subject/digest verification;
- findings with severity, remediation issue/owner and retest status;
- unresolved legal questions, limitations and explicit final disposition;
- stable paths/digests for the reports reviewed.

## Acceptance criteria mapped to issue #23

- [ ] Human reviewer has inspected direct/transitive dependencies, optional/native packages, install scripts, licenses and advisories.
- [ ] Committed lockfile matches a clean `npm ci`; all deltas are explained.
- [ ] CycloneDX SBOM is complete and matches the candidate dependency tree.
- [ ] Provenance/attestation and artifact digest verification are retained.
- [ ] npm audit/dependency scanning and CodeQL are complete for the exact candidate.
- [ ] Critical/high findings are fixed or formally risk-accepted by an authorized owner.
- [ ] Reviewer/date, exact commit, reports and caveats are recorded in `artifacts/evidence/dependency-sbom-codeql.json`.

## Safety and authorization

The present record says no assessor/vendor budget or spending authority is approved. This brief authorizes no paid legal review, procurement, package publication or other spend. No-cost internal inspection and non-binding quote requests only are permitted under the existing governance proposal. Any external review requires separately approved funding and scope. Keep 0.6.2 private/unreleased until the authorized release decision is made.
