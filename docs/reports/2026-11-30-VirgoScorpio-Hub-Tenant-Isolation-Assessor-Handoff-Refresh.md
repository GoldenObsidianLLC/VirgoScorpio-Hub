# Tenant-isolation assessor hand-off refresh — 30 November 2026

**Status:** maintainer documentation refresh only. PR #361 has merged into current `main`; no independent assessment has been performed, no reviewer has been retained, and no assessment evidence has been created.

## Purpose and outcome

Reconcile the source-of-truth documentation and independent-assessor hand-off packet to the exact current mainline after PR #361 merged. Preserve historical evidence lineage and distinguish exact-main CI from independent security review and release acceptance.

This documentation work does not perform or represent an independent security review. It does not contact a vendor or reviewer, authorize outreach, authorize paid or productive unpaid work, create a contract or create spending authority.

## Current mainline supplement — PR #363 merged (30 November 2026 America/Chicago)

**Latest runtime-bearing source baseline:** a44d80237b9c309b255bf332cfff372d6c649a1b; PR #362 is documentation-only.
**Exact-main workflow:** [#46554250534](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46554250534) — all 7/7 jobs passed, including Node 22/24, hosted PostgreSQL/Memgraph, browser smoke, CodeQL, signed lockfile/SBOM attestation and evidence consolidation.
**Canonical readiness:** [artifact #15441704980](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46554250534/artifacts/15441704980); 8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN; readyForProduction=false; NOT_PRODUCTION_CERTIFIED / NO-GO.
**Tenant inventory:** 28 families / 80 route patterns / 22 sources / 61 tests; source digest ba92ecd389962484525777e396bee74781bffa0c5ae474d1bddb1d6dfba4443d; test digest 7671e43215aadf5218af3176c5fda2c9e7471e043737756e20a51cbe7b18bacd.

PR #363 merged the site-creation owner-revocation race fix. The exact-source hosted PostgreSQL/Memgraph suite passed 220/220 with zero skips, including the two-connection revocation regression; Node 22/24 each passed 1,164/1,164 Hub tests; 22/22 fresh and idempotent migrations passed. This maintainer/automation result does not represent an independent tenant or platform assessment.

Issues #14 and #25 remain OPEN / NOT PERFORMED; #23 remains OPEN / PARTIAL; issue #32 remains the funding and engagement authority gate. No assessor outreach, vendor quotation, spending, paid or productive unpaid work is authorized by this documentation refresh. Package 0.6.2 remains private/unreleased; production remains NO-GO.

> The following hand-off details retain the earlier PR #361 snapshot for historical lineage; use this supplement for the latest mainline pointer.

## Source and evidence lineage

| Evidence | Revision / result | Boundary |
|---|---|---|
| Current GitHub `main` | `2b02a06416a4ac538639ab11aeeac99e27259337`, merged through PR #361 | Current source pointer; PR #361 is test/documentation/inventory only |
| Latest exact-main CI | [Workflow #46478449471](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46478449471), 7/7 jobs successful | Node 22/24, PostgreSQL/Memgraph, browser smoke, CodeQL, signed lockfile/SBOM attestation and evidence consolidation |
| Hosted database result on current main | PostgreSQL/Memgraph 219/219 across 39 serialized files, zero skips; 22/22 fresh and 22/22 idempotent migrations | Includes expanded PR #361 community preserve/read-state regression |
| Node/browser results | Node 22/24 each 1,162/1,162 Hub and 94/94 EnginEx tests; browser smoke 9/9 | Exact-main workflow #46478449471 |
| Canonical readiness | Artifact [#15405988873](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46478449471/artifacts/15405988873) | 8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN; `readyForProduction=false`; NOT_PRODUCTION_CERTIFIED / NO-GO |
| Runtime integration merge | PR #355, `c06d99ae1fc1bc4584be98b650f0119c400f62ca` | F1.82–F1.91 runtime integration; historical runtime baseline |
| Community preserve/rejoin regression | PR #361 merged at `2b02a06416a4ac538639ab11aeeac99e27259337`; code-bearing head `6279d5a203ec4852ab776cc21828716bb5e84c66` | Test/documentation/inventory only; no runtime change or independent assurance |

Both full and production npm audit scopes reported zero vulnerabilities. CycloneDX 1.5 contains 200 components / 201 dependency records. Signed lockfile/SBOM attestation passed on main. PR #359 application baseline SHA `1d576793e4d00037cfef9b014a97ee06771a5a42` and workflow #46315551998 remain historical source-specific evidence. Do not attribute historical artifact totals to another SHA.

## Maintainer inventory

Current generated inventory: `artifacts/security/tenant-isolation-route-inventory.json`; generator: `scripts/generate-tenant-isolation-route-inventory.js`.

- 28 route/flow families
- 80 route patterns
- 22 implementation source files
- 61 referenced test files
- Source-tree SHA-256: `ba92ecd389962484525777e396bee74781bffa0c5ae474d1bddb1d6dfba4443d`
- Test-tree SHA-256: `bc11c56a023aeb4f948c904175872c839f4740b7674504a29c349d47cd3611a4`

This is curated maintainer navigation metadata. It is not an independent route enumeration, proof of exhaustive coverage, security finding disposition or reviewer evidence. A future reviewer must independently enumerate the in-scope surface and regenerate/verify the inventory against the exact clean checkout they actually review.

## Gate and authorization boundary

- Issue [#14](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/14), independent tenant/site isolation review: OPEN / NOT PERFORMED.
- Issue [#25](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/25), independent platform security assessment: OPEN / NOT PERFORMED.
- Issue [#23](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/23), qualified dependency/license review: OPEN / PARTIAL.
- Issue [#32](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/32), funding and governance: OPEN. No approved reserve or transaction-specific authority exists for assessor/vendor spending or productive unpaid work. The proposed governance resolution is a draft; no-cost market-discovery/non-binding-quote authorization is not recorded as approved.

This documentation work does not initiate outreach, quote requests, an assessment or reviewer engagement. No one should begin assessment work or receive access on the assumption that this hand-off is authorization. Any later engagement requires appropriate approvals, funding, scope, conflict checks, statement of work and rules of engagement.

Do not create or populate `artifacts/evidence/tenant-isolation-review.json`, mark either independent gate passed, or close #14/#25 based on maintainer documentation, source tracing, inventory generation or CI. At a future authorized start, the reviewer and project owner must explicitly select the commit, branch, environment and exclusions; the reviewer must record the exact clean SHA actually assessed.

## Documentation updated

- `README.md` and `docs/README.md`: current main and exact-main evidence pointers.
- `CHANGELOG.md`: post-merge current status; prior 29 November snapshot retained as historical.
- `docs/ROADMAP.md`: current engineering/release status and next work under #124.
- `docs/RELEASE_READINESS.md` and `docs/RELEASE-EVIDENCE.md`: exact-source post-merge results, signed attestation and current readiness decision.
- Assessor brief and engagement preparation: current source pin, CI, inventory digests and no-outreach/no-spend boundaries.
- This report and the release-gate reconciliation report: refreshed source/evidence lineage and authorization controls.

No runtime source, tests, schemas, migrations, dependencies, lockfile, generated inventory or public API contracts are changed by this documentation follow-up. PR #361 supplies the separately merged test-only change.

## Release and SemVer

Package `0.6.2` remains private and unreleased. No package-version/SemVer change, tag, publication, deployment, production promotion or production-readiness claim is introduced. Current readiness remains 8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN, with `readyForProduction=false`; production remains NO-GO / NOT_PRODUCTION_CERTIFIED.
