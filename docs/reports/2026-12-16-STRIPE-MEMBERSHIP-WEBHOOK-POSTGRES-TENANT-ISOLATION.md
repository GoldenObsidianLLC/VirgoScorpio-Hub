# Stripe membership webhook two-site PostgreSQL tenant-isolation regression

**Date:** 16 December 2026  
**PR:** [#517](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/517)  
**Source baseline:** `8a29344881b86e1b6750b54eda4f6151b65b753f`  
**Validated PR head:** `2bda78ffcc83a42c7fd4d0262e77717d3082ad11`

## Security gap

The earlier signed-webhook regression used a provider-double harness that modeled production tenant predicates. It was useful targeted coverage, but it did not execute the production webhook route against PostgreSQL. The gap was whether a signed Site B metadata tuple could resolve a subscription row persisted only under Site A when the same user and provider subscription identifier were present.

## Regression

The new integration test, `test/integration/stripe-membership-webhook-tenant-isolation.integration.test.js`, executes the production `POST /api/v1/billing/stripe/webhook` route with:
- A real disposable PostgreSQL database and Site A / Site B membership fixtures.
- A valid HMAC-signed Stripe subscription event.
- The production tenant-scoped membership lookup and durable `billing_webhook_events` receipt lifecycle.
- An injected Stripe transport, so no external provider request is made.

The Site A membership is the only row bound to the cross-site subscription identifier. A signed event carrying Site B metadata must:
1. Return HTTP 503 with the membership-not-found reconciliation code.
2. Persist a durable `failed` webhook receipt with no processed timestamp.
3. Perform zero Stripe provider reads.
4. Leave both Site A and Site B membership snapshots unchanged.

A valid same-site Site B event is the positive control. It performs exactly one canonical Stripe-state GET through the injected transport, updates only the matching Site B membership, and leaves Site A unchanged.

The test registers cleanup before fixture creation so partially created fixtures are removed on setup failures as well as normal completion. Cleanup is scoped to the test-owned event IDs, site IDs and user IDs.

## Validation

- Exact PR head: `2bda78ffcc83a42c7fd4d0262e77717d3082ad11`.
- Exact-head PR workflow [#49902518545](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/49902518545): all applicable jobs passed; the mainline-only dependency/SBOM attestation job was skipped as designed.
- Live PostgreSQL/Memgraph integration: **276/276 passed**, zero failures/skips across 50 serialized integration files.
- New webhook regression: **1/1 passed**, zero skips.
- Hub unit/security tests: **1,397/1,397 passed**; EnginEx: **94/94 passed**.
- Fresh migrations: **24/24 applied**; idempotent second pass: **24/24 skipped**.
- CodeQL, browser/accessibility smoke, internal SAST diagnostics and candidate evidence consolidation passed.
- Local `node scripts/verify.js`: passed, 246 required paths and 367 JavaScript files syntax-checked.
- Local live PostgreSQL was not run because `DATABASE_URL` and the live integration flag were not configured on the Windows workstation; hosted exact-head CI supplied the live database execution.

## Assurance and release boundary

This is targeted maintainer-authored two-site PostgreSQL/API regression evidence. The Stripe transport remains stubbed; no live Stripe account, real provider delivery, production webhook lifecycle, exhaustive authorization/data-flow assessment, independent tenant-isolation review or formal gate acceptance is claimed.

Issue #14 remains **OPEN / MISSING_EVIDENCE** until its independent review and full acceptance criteria are met. This test-only change does not change product behavior, API/schema/migrations, dependencies or package version. No SemVer bump, tag, release, registry publication, deployment or production promotion is appropriate.
