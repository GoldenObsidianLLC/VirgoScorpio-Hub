# VirgoScorpio Hub 0.6.2 — F1.97 Cloud Provider-Test Revocation Hardening (Merged)

**Assessment date:** 2 December 2026 (America/Chicago)
**Tracking issue:** [#395 — Revalidate `cloud:manage` before cloud provider health probes](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/395) — CLOSED
**Merged implementation PR:** [#396](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/396) · merge commit `15c4badfcb8bdf7f8dc4486702fc50c043a59c00`
**Parent:** [#124 — Maintainer-led tenant-isolation hardening](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/124) — OPEN
**Current exact mainline:** `15c4badfcb8bdf7f8dc4486702fc50c043a59c00`
**Mainline validation:** [workflow #1838 / run 46994717588](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46994717588) — 7/7 jobs passed
**Merged implementation branch:** `security/f1-97-cloud-connection-test-revocation-2026-12-02`
**Release disposition:** **NO-GO — NOT_PRODUCTION_CERTIFIED**

> The F1.97 implementation is merged. Exact-main workflow #1838 passed all 7/7 jobs, including the PostgreSQL/Memgraph producer, both supported Node matrices, browser smoke, CodeQL, signed mainline lockfile/SBOM attestation and exact-source evidence consolidation. The mainline readiness artifact remains 8 PASS / 2 PARTIAL / 14 MISSING_EVIDENCE; `readyForProduction=false`. This is maintainer-led regression evidence, not independent assessment or production certification.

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

## 6. Hosted exact-head and post-merge acceptance

**PR-head validation:** Exact-head push workflow [#1836 / run 46993950774](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46993950774) and PR workflow [#1837 / run 46993957452](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46993957452) passed all 7/7 jobs each on the final candidate. Node.js 22.23.4 and 24.22.1 unit/security/dependency jobs passed; hosted PostgreSQL/Memgraph ran 253 tests across 42 serialized files with zero failures/skips; the updated `tenant-cloud-connection-isolation.integration.test.js` and its `cloud connection collection and provider test reads serialize against cloud:manage revocation` subtest passed. Browser smoke, CodeQL, separate GHAS CodeQL and revision-bound evidence consolidation also passed.

**Merged-main validation:** F1.97 / PR #396 merged at `15c4badfcb8bdf7f8dc4486702fc50c043a59c00`, closing issue #395. Exact-main workflow [#1838 / run 46994717588](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46994717588) passed all 7/7 jobs on the merge SHA. It repeated the live PostgreSQL/Memgraph producer (253/253, zero skips), applied 22/22 fresh migrations and verified 22/22 idempotent second-pass skips, passed both supported Node matrices, browser smoke, CodeQL and evidence consolidation, and generated the signed mainline lockfile/SBOM attestation.

Mainline release-readiness artifact [#15667082875](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46994717588/artifacts/15667082875), SHA-256 `cb7e2cbd31c90ac8fa15d1147028e02619891b7835430c72318170a08ea355e5`, records 8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN; `readyForProduction=false`; NOT_PRODUCTION_CERTIFIED / NO-GO. The two PARTIAL gates remain qualified dependency/license review (#23) and the service-less integration subset. Fourteen independent/provider/product/operations/governance evidence gates remain missing. No package or SemVer change was made; no tag, publication, deployment or production promotion is authorized.


## 7. Scope and release boundary

This is maintainer-led, targeted tenant-isolation hardening. It is not the independent tenant/site assessment (#14), the independent platform assessment (#25), or a production security certification. The dependency/license review (#23) remains OPEN / PARTIAL. Package `virgoscorpio-hub@0.6.2` remains private and unreleased. No SemVer bump, tag, publication, deployment or production promotion is authorized. Overall release status remains **NO-GO** pending the canonical readiness and independent/provider/product/operations/governance gates.
