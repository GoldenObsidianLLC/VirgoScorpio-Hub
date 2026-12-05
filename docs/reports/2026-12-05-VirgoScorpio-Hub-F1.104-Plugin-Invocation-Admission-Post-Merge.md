# F1.104 — Plugin Invocation Admission Authorization (Post-Merge Verification)

**Report date:** 5 December 2026 UTC / 4 December 2026 America/Chicago
**Repository:** GoldenObsidianLLC/VirgoScorpio-Hub
**Tracking issue:** [#426](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/426) — CLOSED
**Pull request:** [#427](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/427) — MERGED
**Merge commit / exact main SHA:** `fc571f59d96c4e5435015bf23e2419a6e358c614`
**Exact-main workflow:** [#47476797604](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47476797604) — 7/7 jobs PASS

## Executive disposition

F1.104 closes the plugin invocation authorization gap. The route now revalidates the actor's site-scoped plugins:manage capability and locks the site-scoped plugin row in a short PostgreSQL transaction. That transaction commits before any external sandbox runner I/O.

The commit is the invocation-admission boundary. A revocation or disable that occurs after an invocation has already been admitted does not retroactively cancel it. No PostgreSQL lock is held across runner/network I/O, and this change does not claim remote cancellation or fencing guarantees.

Issue #426 is closed by PR #427. The post-merge pull request sweep found zero open PRs.

## Implementation and regression

The route retains request-time capability checking as a fast-denial preflight. For invoke actions, it then:

1. Starts the existing short transaction.
2. Calls the shared transaction-time site-capability assertion for plugins:manage.
3. Loads the plugin by both site ID and plugin ID using the transaction queryable and FOR UPDATE.
4. Commits and releases the transaction before the sandbox runner is called.
5. Preserves the existing reviewed/signed/active-plugin checks, runner call, outcome persistence and response handling.

The PostgreSQL two-site integration test injects a deterministic runner and pauses after request-time authorization. A concurrent transaction revokes plugins:manage and holds the role row. Once the request resumes, transaction-time authorization waits for the revocation and denies the request.

Hosted assertions passed:
- Revoked capability: generic HTTP 403.
- Runner calls: zero.
- plugin_invocations rows: zero.
- Plugin lifecycle state and correlated metadata: unchanged.
- Positive control with an approved, signed, security-reviewed active plugin: exactly one runner invocation and one persisted outcome.

The initial candidate workflow exposed a fixture issue: the positive control lacked approved signed OCI/SBOM/reviewer metadata and correctly failed closed with HTTP 409. The fixture was corrected to include the complete approved OCI digest, matching artifact digest, SBOM reference/digest, signature-verification state and independent reviewer metadata. The corrected candidate then passed exact-head CI.

## CI and exact-main evidence

Post-fix candidate workflows:
- Push [#47476261013](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47476261013) — required jobs passed.
- PR context [#47476268308](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47476268308) — required jobs passed.

Post-merge exact-main workflow [#47476797604](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47476797604) passed all 7/7 jobs on merge SHA fc571f59d96c4e5435015bf23e2419a6e358c614:

| Producer | Result |
|---|---:|
| Node.js 22.23.4 unit/security/dependency | PASS — 1,189/1,189 Hub; 94/94 EnginEx |
| Node.js 24.22.1 unit/security/dependency | PASS — 1,189/1,189 Hub; 94/94 EnginEx |
| PostgreSQL/Memgraph live integration | PASS — 273/273; zero failures/skips |
| Fresh migrations | PASS — 22/22 |
| Idempotent migration re-entry | PASS — 22/22 |
| Browser/editor/accessibility smoke | PASS |
| CodeQL | PASS |
| Lockfile/provenance/SBOM attestation | PASS |
| Canonical exact-source evidence consolidation | PASS |

The hosted database workflow also completed the F1.103 session-expiry regression, Redis-outage authorization fallback, multi-node collaboration browser qualification, real Memgraph outage/outbox recovery and canonical graph rebuild.

## Supply-chain evidence

The exact-main workflow verified and uploaded signed lockfile/SLSA provenance and CycloneDX SBOM attestations.

- Readiness artifact [#15914426242](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47476797604/artifacts/15914426242)
- Signed supply-chain artifact [#15914189603](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47476797604/artifacts/15914189603)
- Live PostgreSQL/Memgraph evidence [#15914665387](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47476797604/artifacts/15914665387)

| Evidence | SHA-256 |
|---|---|
| package-lock.json | 2161e973aa69dd39bff238fbc6815b29511fbf636ca5ada5242b5860229adc72 |
| Node 22 CycloneDX SBOM | 237bfe3f9b18274799bfd2f8bae99e99eb719c59659e5702c18f1d6a11ab54e3 |
| Node 24 CycloneDX SBOM | 99be39b3c52a56076198d1ec6733e5aed19d6ba678b3b08d93e6642984482253 |

Both SBOMs contain matching 200-component / 201-dependency-record graphs. Full and production npm audit scopes each reported zero vulnerabilities.

## Local verification and limitations

In the isolated Windows worktree:
- API route syntax check passed.
- Integration test syntax check passed.
- Tenant-inventory generator and freshness check passed (28 families).
- Repository verifier passed: 241 required paths / 332 JavaScript files.
- Top-level suite passed: 1,186 passed, 0 failed, 3 platform-conditional skips (1,189 total).
- git diff --check passed.

The local Windows checkout did not have a PostgreSQL DATABASE_URL, so the new revocation barrier is not claimed as locally executed. Its authoritative proof is the hosted PostgreSQL integration producer above. The local npm run check wrapper was not run because the host execution policy rejected it; no permissions were bypassed.

## Release boundary and remaining assurance

Exact-source canonical readiness remains **8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN**; readyForProduction=false; NOT_PRODUCTION_CERTIFIED / NO-GO.

The two PARTIAL classifications remain qualified dependency/lockfile/license review (#23) and service-less integration diagnostics (1 pass / 66 conditional skips per supported Node runtime). These are distinct from the 273/273 zero-skip hosted database producer.

Independent tenant/site review #14 and independent platform security assessment #25 remain OPEN / NOT PERFORMED. Qualified dependency/license review #23 remains OPEN / PARTIAL, including the four individual Aikido finding-level records and GPL/LGPL distribution/notice review. Other missing external gates include live provider and identity acceptance, ClamAV, Stripe lifecycle, full accessibility/product-parity review, adversarial plugin-container isolation, load/backup/restore and operational/release-owner approval.

Package virgoscorpio-hub@0.6.2 remains private and unreleased. No SemVer increment, tag, publication, deployment, production-data test or production promotion is authorized. F1.104 is maintainer implementation and automation evidence; it does not replace the independent assurance gates.
