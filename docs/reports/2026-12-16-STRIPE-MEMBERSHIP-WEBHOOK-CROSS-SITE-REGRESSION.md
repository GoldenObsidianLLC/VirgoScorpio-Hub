# Stripe membership webhook cross-site binding regression — 16 December 2026

## Scope

This maintainer regression extends issue #14 tenant/site-isolation evidence for the Stripe subscription webhook route:

- Route: `POST /api/v1/billing/stripe/webhook`
- Source baseline: `66ca073e2ad4f47a03a6456945d9f113a25552b2`
- Changed production code: none
- Schema, migrations, dependencies, API contract and package version: unchanged

The existing signed-webhook harness returned every configured membership row for any `paid_memberships` lookup. That mock did not model the tenant predicates in the actual repository query and therefore could not meaningfully distinguish a cross-site membership lookup. The harness now models the production lookup's `site_id`, `user_id`, `plan_id`, Stripe-provider and legacy-attempt predicates.

## Regression

A signed `customer.subscription.updated` event carries Site B metadata while the only configured local membership belongs to Site A. The test verifies:

1. The database lookup receives Site B, the expected user and plan, and the subscription identifier.
2. No Site-A membership is returned for the Site-B scope.
3. Webhook reconciliation fails closed with HTTP 503 and records the event as failed for reconciliation.
4. No Stripe subscription retrieval occurs.
5. No membership update occurs.

This proves the targeted route's tenant predicate is exercised by the test double and that the negative cross-site case has no provider-read or persistence side effects within the harness.

## Validation

- `node --test test/billing-webhook-tenant.test.js`: 10 passed, 0 failed, 0 skipped.
- Full local unit/security suite: 1,395 tests; 1,392 passed, 0 failed, 3 skipped; 109.3 seconds.
- `node scripts/verify.js`: passed; 246 required paths and 364 JavaScript files syntax-checked.
- Tenant route inventory generator and `--check`: passed; 28 families, 81 route patterns, 37 source files and 82 test files.
- `git diff --check`: passed.
- Exact-main workflow after PR #512: [#49871245610](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/49871245610), 7/7 jobs passed.
- Exact-main PostgreSQL/Memgraph job in that workflow: 275/275 live integration tests passed, zero failures/skips; 24/24 fresh migrations and 24/24 idempotent second-pass skips.

## Assurance boundary

This is maintainer-authored, targeted provider-double evidence. It is not a live Stripe lifecycle test, a two-site PostgreSQL webhook execution, exhaustive route/data-flow verification, an independent tenant-isolation assessment, or formal gate acceptance. The canonical readiness artifact on exact main still records:

- 8 PASS
- 2 PARTIAL
- 0 BLOCKED
- 14 MISSING_EVIDENCE
- 0 NOT_RUN
- `readyForProduction=false`
- `NOT_PRODUCTION_CERTIFIED`

Issue #14 remains OPEN / MISSING_EVIDENCE. No production readiness status is changed by this regression.
