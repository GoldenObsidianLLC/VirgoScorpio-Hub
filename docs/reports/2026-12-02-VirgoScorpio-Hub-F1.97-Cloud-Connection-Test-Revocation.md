# VirgoScorpio Hub 0.6.2 — F1.97 Cloud Provider-Test Revocation Hardening

**Assessment date:** 2 December 2026 (America/Chicago)
**Tracking issue:** [#395 — Revalidate `cloud:manage` before cloud provider health probes](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/395)
**Open implementation PR:** [#396](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/396) · runtime fix commit `f47529a7be9c05b0deab97bd417c85b7bca4f872` · last validated docs-only PR head `0da53e31f4797f60c137b19c6f9f55848f587632`
**Parent:** [#124 — Maintainer-led tenant-isolation hardening](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/124)
**Current mainline documentation commit:** `cf0caeac23b1a0b9d3351f3c4e2fa381c22d94b5` (documentation-only PR #394)
**Latest verified runtime-bearing mainline:** `44b6521073559211bd4398b7eeb49fc0225d4734`
**Candidate branch:** `security/f1-97-cloud-connection-test-revocation-2026-12-02`
**Release disposition:** **NO-GO — NOT_PRODUCTION_CERTIFIED**

> This report distinguishes the pre-fix hosted characterization from the post-fix candidate in open PR [#396](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/396). Candidate head is `f47529a7be9c05b0deab97bd417c85b7bca4f872`. The pre-fix workflow is evidence that the race reproduces; it is not evidence that the candidate fix has passed hosted CI. Exact-head post-fix checks, the hosted PostgreSQL barrier, separate required GHAS status and evidence consolidation remain release-critical validation before merge.

## 1. Finding

The site-scoped cloud connection provider-test action accepts request-time `cloud:manage` authorization, then reads provider configuration and credential-reference metadata from `cloud_connections` using the pool, resolves credentials and initiates an external object-store health probe. Unlike the collection GET, the action previously did not repeat authorization in the same transaction as that protected metadata read.

A concurrent membership/role transaction could therefore revoke `cloud:manage` after the preflight check while the health-test request still proceeded to provider I/O. The impact is a tenant-scoped authorization time-of-check/time-of-use gap affecting provider configuration and an external health-check action.

## 2. Reproduction evidence

Hosted push workflow [#1828 / run 46984958388](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46984958388) ran on the F1.97 candidate branch before the implementation change. Its PostgreSQL/Memgraph job passed the required zero-skip integration workflow step. The barrier characterization observed the provider `HEAD` request while the concurrent revocation transaction was still open, before revocation committed.

The workflow was a successful pre-fix characterization run, not a post-fix acceptance run. The separate documentation-only PR #394 then merged to main at `cf0caeac23b1a0b9d3351f3c4e2fa381c22d94b5`; exact-main workflow [#1829 / run 46985007363](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46985007363) passed 7/7 jobs on that documentation commit. It does not validate the F1.97 code candidate.

## 3. Implementation candidate

The candidate change is deliberately bounded to the provider-test branch in `apps/api/src/platform-routes.js`:

1. Keep request-time `requireCapability(actor, siteId, 'cloud:manage')` as the fast-denial preflight.
2. Open a short `withTransaction(localPool, ...)` transaction.
3. Inside it, call `assertSiteCapabilityInTransaction(client, ctx, siteId, actor.user.id, 'cloud:manage')`.
4. Use the same transaction queryable for the site-and-connection-scoped provider metadata SELECT.
5. Commit and release transaction locks before resolving credential references or calling `probeCloudStorageAdapter`.
6. Preserve the existing separate post-probe status/audit transaction, provider allowlisting, secret-reference handling, response shape, site/connection predicates and disabled-state semantics.

The transaction is not held across external I/O. This avoids converting a slow or unavailable object-store endpoint into a long-lived PostgreSQL lock, while providing a single transaction-time authorization/read point.

## 4. Regression coverage

### Unit-level transaction ordering

`test/cloud-connection-audit-atomicity.test.js` now asserts the exact sequence and same-client ownership:

- site `FOR KEY SHARE` authorization lock;
- current `cloud:manage` membership/role capability read;
- protected provider metadata SELECT;
- authorization transaction COMMIT;
- provider probe;
- separate persistence/audit transaction.

The existing creation, disable, concurrent-disable, health-state and fail-closed audit behaviors are retained. Focused result: **9/9 tests passed**, including the strengthened health-check ordering test.

### Hosted PostgreSQL revocation barrier

`test/integration/tenant-cloud-connection-isolation.integration.test.js` now exercises the real HTTP route with two sites and a controlled provider endpoint. It:

- opens a PostgreSQL revocation transaction and locks the Site B site/role rows;
- lets the authenticated request pass its real request-time `cloud:manage` preflight;
- releases the preflight barrier and verifies that provider I/O has not started while the revocation transaction remains open;
- observes the protected metadata read waiting on the site-first row lock;
- commits the capability revocation and requires HTTP 403 / `ERR_VIRGOSCORPIO_HUB_FORBIDDEN`, no `test` response field, no provider request, no cloud-health metadata change and no `cloud.connection_tested` audit event;
- restores the capability and verifies one allowed provider `HEAD`, a healthy response, persisted health state and exactly one success audit event.

This local workstation did not have the hosted PostgreSQL integration environment configured. The local integration test therefore reports its expected conditional skip. The hosted post-fix branch workflow must execute it with zero skips before merge.

## 5. Local verification and generated inventory

- `node scripts/verify.js`: PASS — 241 required paths and 326 JavaScript files syntax-checked.
- `node --test test/cloud-connection-audit-atomicity.test.js`: PASS — 9/9, zero skips.
- `node --check apps/api/src/platform-routes.js`: PASS.
- `node --check test/integration/tenant-cloud-connection-isolation.integration.test.js`: PASS.
- `node --test test/integration/tenant-cloud-connection-isolation.integration.test.js`: expected local skip because no local `DATABASE_URL` / hosted integration switch is configured.
- `git diff --check`: PASS.
- Tenant-isolation inventory regenerated: 28 route/flow families, 80 route patterns, 22 source files and 63 referenced test files. Candidate source-tree SHA-256: `f97686bf42abe456ba95ae5c612bcc17d816f17f2c2d2d1bfcd13d2dfdc06f31`; test-tree SHA-256: `a8768f48367757d5d25e3a782b312981a5b772eb465b27472084d6e5e95f87c6`.

The full local unit suite initially caught a stale generated inventory after the source-line shifts. The generator was rerun to refresh both JSON inventory and Markdown map. The rerun passed **1,177 / 1,180 tests, zero failures and three platform-conditional skips**; the inventory freshness test passed.

## 6. Hosted exact-head acceptance and merge gates

- Node 22.23.4 and Node 24.22.1 unit/security/dependency jobs: PASS on push workflow #1830 and PR workflow #1831, both bound to runtime candidate commit `f47529a7be9c05b0deab97bd417c85b7bca4f872`.
- Hosted PostgreSQL/Memgraph integration: PASS; 253 tests across 42 serialized files, zero failures and zero skips. The updated `tenant-cloud-connection-isolation.integration.test.js` ran; `cloud connection collection and provider test reads serialize against cloud:manage revocation` reported `ok 1`.
- Browser editor/accessibility smoke: PASS. CodeQL workflow analysis and separate GitHub Advanced Security CodeQL check #143853100998: PASS. Candidate evidence consolidation: PASS. The signed lockfile/SBOM attestation job was skipped on feature-branch workflows and is not counted as a pass; the merge-triggered mainline workflow must attest the merged source.
- Generated inventory freshness check passes.
- No unexpected changes to public API, database schema/migrations, dependencies, lockfile or package version.
- Open PR: [#396](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/396) for issue #395. Push workflow [#1830 / run 46989470715](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46989470715) and PR workflow [#1831 / run 46989556874](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46989556874) both completed successfully. The documentation-only reconciliation produced PR head `0da53e31f4797f60c137b19c6f9f55848f587632`; push workflow [#1832 / run 46991194182](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46991194182) and PR workflow [#1833 / run 46991204816](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46991204816) passed all 7/7 jobs each. Both Node matrices, hosted PostgreSQL/Memgraph (253 tests / 42 serialized files / zero skips), browser smoke, CodeQL, separate GHAS CodeQL and candidate evidence consolidation passed. The integration log confirms the cloud-connection revocation-barrier test reported `ok 1`. Feature-branch signed lockfile/SBOM attestation was skipped and remains required on merged main. GitHub records one COMMENTED (not APPROVED) review by `GoldenObsidianLLC` on the earlier runtime commit `f47529a7be9c05b0deab97bd417c85b7bca4f872`; no APPROVED review is recorded, so PR #396 remains open pending human approval/branch policy.
- PR must be reviewed and merged normally; no ruleset, branch protection, GHAS or evidence-validation bypass.

## 7. Scope and release boundary

This is maintainer-led, targeted tenant-isolation hardening. It is not the independent tenant/site assessment (#14), the independent platform assessment (#25), or a production security certification. The dependency/license review (#23) remains OPEN / PARTIAL. Package `virgoscorpio-hub@0.6.2` remains private and unreleased. No SemVer bump, tag, publication, deployment or production promotion is authorized. Overall release status remains **NO-GO** pending the canonical readiness and independent/provider/product/operations/governance gates.
