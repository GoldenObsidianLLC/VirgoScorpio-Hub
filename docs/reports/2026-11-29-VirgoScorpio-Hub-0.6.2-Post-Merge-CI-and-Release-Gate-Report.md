# VirgoScorpio Hub 0.6.2 — Post-Merge CI and Release-Gate Report

**Report date:** 29 November 2026 (America/Chicago)
**Repository:** `GoldenObsidianLLC/VirgoScorpio-Hub`
**Main SHA:** `c06d99ae1fc1bc4584be98b650f0119c400f62ca`
**Consolidation PR:** [#355 — F1.82–F1.91 tenant-read authorization hardening](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/355)
**Exact-main workflow:** [#46302532491](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46302532491)
**Package:** `virgoscorpio-hub@0.6.2` (`private: true`; unreleased)

## Executive outcome

**The twelve PRs are merged into `main`, and exact-main CI passed all 7/7 jobs, including signed supply-chain attestations. Production remains NO-GO / NOT_PRODUCTION_CERTIFIED.**

PR #355 merged normally on 29 November 2026 at `c06d99ae1fc1bc4584be98b650f0119c400f62ca`. GitHub records all twelve included PRs as indirectly merged. Their canonical linked issues are closed. No direct push to protected main or ruleset bypass was used.

The merge incorporated F1.82 friendship listing (#329), F1.83 notifications/unread count (#331), F1.84 block listing (#333), F1.85 community profile GET (#335), F1.86 document-version metadata (#339), F1.87 commerce orders (#341), F1.88 cloud connections (#343), community feed listing (#346), F1.89 firewall rules (#352), F1.90 community groups (#349), F1.91 paid memberships (#354), and the canonical 0.6.2 documentation refresh (#350).

| PR | Scope | Linked issue after merge |
|---:|---|---|
| #329 | Friendship listing | #328 closed |
| #331 | Notifications and unread count | #330 closed |
| #333 | Block listing | #332 closed |
| #335 | Community profile GET | #334 closed |
| #339 | Document-version metadata GET | #338 closed |
| #341 | Commerce order listing | #340 closed |
| #343 | Cloud connection listing | #342 closed |
| #346 | Community feed listing | #345 closed |
| #352 | Firewall rules listing | #344 closed |
| #349 | Community group listing | #348 closed |
| #354 | Paid membership listing | #353 closed |
| #350 | Canonical release documentation | — |

Duplicate trackers #337 and #351 remain duplicate-closed against canonical #338 and #348. The two historical F1.86 labels (document version and community feed) are preserved; future sequence labels should be unique.

## Exact-main validation

Workflow #46302532491 ran on the merge commit itself (`push` to `main`) and completed successfully with **7/7 jobs**:

| Gate | Exact-main result |
|---|---|
| Node.js 22.23.4 unit/security/dependency | PASS — 1,162/1,162 Hub tests; 94/94 EnginEx tests |
| Node.js 24.22.1 unit/security/dependency | PASS — 1,162/1,162 Hub tests; 94/94 EnginEx tests |
| Hosted PostgreSQL/Memgraph integration | PASS — 218/218; 0 failures, skips or TODO |
| Browser editor/accessibility smoke | PASS — 9/9 |
| CodeQL security analysis | PASS |
| Signed lockfile/SBOM attestations | PASS |
| CI evidence consolidation | PASS |

The hosted database producer applied all **22/22 migrations** to a fresh disposable PostgreSQL database, confirmed **22/22 idempotent second-pass skips**, and dropped the disposable database. The same job passed PostgreSQL/Memgraph/product integration, multi-node collaboration and Redis-outage authorization fallback, Redis restoration, Memgraph outage/outbox recovery, and canonical graph rebuild.

Both Node runtimes used npm 11.19.1 and produced matching normalized CycloneDX inventories: **200 components / 201 dependency records**. `npm audit` reported zero vulnerabilities. The service-less integration subset remains PARTIAL (1 pass / 57 skips per runtime); these skips are not counted as hosted live integration, which separately passed 218/218.

### Source-bound artifacts

| Artifact | GitHub Actions artifact ID |
|---|---:|
| Canonical release-readiness bundle | [15326507905](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46302532491/artifacts/15326507905) |
| Signed supply-chain attestations | [15326552744](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46302532491/artifacts/15326552744) |
| PostgreSQL/Memgraph evidence | [15326289084](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46302532491/artifacts/15326289084) |

The attestation verification summary identifies `refs/heads/main` and source revision `c06d99ae1fc1bc4584be98b650f0119c400f62ca`. Verified subjects are `package-lock.json` (SHA-256 `8f3786bcfcd03d0b63761c7107e4d757ae5b45171ba2f6c086ff38c027c8b086`) and the CycloneDX SBOM (SHA-256 `6db3c4a42cd60b101e0d13a5ab73bfffcb4e1b82c49c8e6209eafb746757a2a8`). The SBOM attestation predicate matches the generated file.

## Integration decisions preserved

The conflict between #343 and #352 was reconciled before merge. The retained live-integration runner serializes one file at a time, applies bounded per-file timeouts, preserves per-file TAP evidence and aggregate parsing, and runs the cloud-authorization regression first. The distinct firewall authorization fix and regression coverage from #352 were included; its competing shared runner implementation was not.

Shared tenant route tests and generated inventory were reconciled additively. The final route inventory covers **28 route/flow families, 80 declared route patterns, 22 source files and 61 referenced test files**. This is a maintainer navigation and drift-detection aid, not independent route discovery or security certification.

The common authorization invariant remains: request-time capability checks are preflight, not the final security boundary. Sensitive list/read handlers revalidate live site membership or capability inside the transaction, use the transaction client for the protected query, and retain site-first lock ordering and existing 403/404 response behavior.

## Current production release gate — NO-GO

The exact-source canonical readiness artifact for main SHA `c06d99ae1fc1bc4584be98b650f0119c400f62ca` reports **8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN**, with `readyForProduction=false` and `releaseClassification=NOT_PRODUCTION_CERTIFIED`.

The PARTIAL items are the human dependency/license review and the service-less integration diagnostics. Signed provenance/SBOM attestation verifies artifact subjects and build provenance; it does not provide qualified human license or security acceptance.

The fourteen remaining gates are: independent tenant/site authorization review (#14); OIDC/SAML/email/MFA recovery E2E; live ClamAV corpus and legacy-asset quarantine; real S3/GCS/Azure-compatible provider credentials and lifecycle; Stripe replay/idempotency and inventory lifecycle; full browser journeys and manual WCAG/screen-reader acceptance; commerce parity; community parity; signed plugin pipeline and adversarial isolation; human dependency/SBOM/license review (#23); load/soak/fault injection/backup/restore (#24); independent security assessment (#25); deployment runbooks/secrets/rollback/monitoring/release-owner approval (#13/#26); and production OTLP security, retention, ownership and delivery evidence.

Related open tracker work was rechecked after merge: #13, #14, #23, #24, #25, #26, #32, #124, #234, #235 and #277 remain open. Automated CI, maintainer-authored tests and route inventories do not close the independent review gates.

## Compatibility and release boundary

The reviewed PR set introduces no database schema/migration, dependency/lockfile, public API response-shape or SemVer change. Package `0.6.2` remains private and unreleased. Do not create a release tag, GitHub Release, publish the package, deploy, promote, or run production-data tests on the basis of this merge.

## Recommended next engineering sequence

1. Obtain independent tenant/site review #14 and independent security assessment #25, with assessor-owned methodology, findings and acceptance.
2. Complete qualified human dependency/license review #23 using the now-verified lockfile, SBOM and signed provenance artifacts.
3. Run reproducible load/soak, fault-injection, backup/restore and operational recovery exercises for #24.
4. Complete scope/provider approval #13, operational runbooks and named release-owner approval #26, and governance controls #32.
5. Continue source-bound scanner fingerprint triage under #234/#235/#277 with explicit evidence and dispositions; do not infer closure from aggregate scanner summaries.
6. Keep additional F1.x feature work subordinate to the independent assurance and operational gates.

The merge completes the F1.82–F1.91 integration queue. It does **not** change the 0.6.2 production NO-GO decision.
