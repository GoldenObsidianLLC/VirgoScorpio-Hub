# Membership Checkout Reconciliation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver a tenant-scoped, audited operator workflow that safely diagnoses and resolves ambiguous membership Checkout attempts without creating duplicate sessions or bypassing webhook invariants.

**Architecture:** Add a small billing-module Stripe discovery adapter with trusted account/mode verification and bounded pagination. Persist trusted provider identity with each new attempt, expose a sanitized diagnostic and explicit operator actions through the existing commerce route, and reuse the existing webhook reconciliation path inside a short transaction with the established advisory lock and atomic audit write.

**Tech Stack:** Node.js 26.15.0, CommonJS, PostgreSQL migrations, native `node:test`, existing Stripe REST helpers and transaction/auth services.

**Spec:** `docs/superpowers/specs/2026-12-14-membership-checkout-reconciliation-design.md`

## Global Constraints

- Hub runtime remains Node.js `>=26.0.0 <27.0.0`; local Node.js 22 must not be used for validation.
- No production Stripe credentials or live provider calls; no test-mode lifecycle without separately authorized issue #18 scope.
- Provider network calls must occur outside PostgreSQL transactions.
- No public polling endpoint, automatic replacement Checkout Session, automatic attempt TTL, or direct membership activation.
- Never accept provider account IDs, Checkout Session IDs, or Stripe mode as trusted caller input.
- Every attempt lookup must be tenant scoped by both `site_id` and `id`.
- Exact-match attachment must reuse the shared membership webhook reconciliation path.
- Audit state changes atomically; never record secrets, raw payment details, checkout URLs, or full provider payloads.
- Keep package version `0.6.2` private/unreleased and production certification NO-GO.

## Review Focus

- Stripe account key rotation or account mismatch: fail closed without searching or mutating.
- A malformed or non-advancing pagination cursor: classify as incomplete, never as no-match.
- A session with matching metadata but a different purchase snapshot: classify as conflict and retain the unresolved attempt.
- A webhook or checkout dispatch racing with operator discovery: reload under the established advisory lock and reject stale snapshots.
- An audit insert failure or replay after an uncertain response: roll back state or return the previously persisted idempotent result without duplicate mutation.

---

### Task 1: Bounded Stripe discovery adapter

**Files:**
- Create: `packages/billing/src/membership-checkout-reconciliation.js`
- Create: `test/membership-checkout-reconciliation.test.js`

**Interfaces:**
- Export `resolveStripeAccountContext({ secretKey, expectedAccountId, fetchImpl })`.
- Export `buildCheckoutDiscoveryWindow(attempt, nowSeconds)`.
- Export `discoverMembershipCheckoutSession({ attempt, accountContext, secretKey, fetchImpl, nowSeconds, maxPages, maxRecords })`.
- Return only the documented classifications: `exact_match`, `no_match_complete`, `ambiguous`, `conflict`, `search_incomplete`.

- [ ] Add tests for valid/invalid key prefixes, account/mode mismatch, bounded window, cursor pagination, no metadata match, exact tenant metadata, amount/currency/interval mismatch, duplicate matches, malformed/non-advancing cursors, provider errors and hard pagination ceilings.
- [ ] Run the focused test on Node.js 26.15.0 and verify expected RED before implementation.
- [ ] Implement account lookup and paginated Checkout Session listing using injected fetch; retrieve candidate sessions and line items before accepting a match.
- [ ] Verify exact attempt/site/user/plan/purchase metadata, mode/livemode, amount/currency/quantity/recurring interval and locally bound provider IDs.
- [ ] Run focused tests and commit the adapter.

### Task 2: Persist trusted account/mode identity

**Files:**
- Create: `database/migrations/0024_membership_checkout_provider_context.sql`
- Modify: `packages/billing/src/membership-checkout-attempts.js`
- Modify: `apps/api/src/commerce-routes.js`
- Modify: `test/membership-checkout-attempts-migration.test.js`
- Modify: `test/membership-checkout-route.test.js`

**Interfaces:**
- Add nullable `stripe_account_id` and `stripe_livemode` columns; existing attempts remain NULL and fail closed.
- New attempts receive the verified account ID and mode before provider dispatch.
- Do not change the existing Stripe idempotency key or immutable plan snapshot semantics.

- [ ] Add migration assertions for new columns, constraints and idempotent application.
- [ ] Add route tests proving provider account verification precedes attempt dispatch and mismatch prevents the Stripe Checkout call.
- [ ] Run focused tests and verify RED.
- [ ] Implement migration and trusted context persistence; use server configuration only.
- [ ] Run migration and route tests; commit.

### Task 3: Sanitized tenant-scoped diagnostic

**Files:**
- Modify: `apps/api/src/commerce-routes.js`
- Modify: `test/membership-checkout-route.test.js`
- Modify: `openapi.yaml`
- Modify: `docs/COMMERCE-AND-MEMBERSHIPS.md`

**Interfaces:**
- Add `GET /api/v1/sites/{siteId}/memberships/checkout-attempts/{attemptId}/reconciliation`.
- Require authenticated actor and `memberships:manage`, with transaction-bound capability revalidation.
- Select by `site_id` and `id`; return a strict allowlist of sanitized attempt, snapshot, dispatch, provider binding and account-context fields.

- [ ] Add tests for authorization, cross-site non-disclosure, unknown attempt, and absence of checkout URL/client key/secrets/payment details.
- [ ] Verify RED, then implement the read-only route and docs.
- [ ] Run focused tests and commit.

### Task 4: Idempotent audited reconciliation actions

**Files:**
- Modify: `database/migrations/0024_membership_checkout_provider_context.sql`
- Modify: `packages/billing/src/membership-checkout-reconciliation.js`
- Modify: `packages/billing/src/membership-webhooks.js`
- Modify: `apps/api/src/commerce-routes.js`
- Modify: `test/membership-checkout-route.test.js`
- Modify: `test/membership-checkout-webhooks.test.js`
- Modify: `test/integration/membership-checkout-reconciliation.test.js` (create if needed)

**Interfaces:**
- Add `POST /api/v1/sites/{siteId}/memberships/checkout-attempts/{attemptId}/reconciliation`.
- Require a bounded `Idempotency-Key`; accept only `attach_matching_session` or `confirm_no_session`.
- `confirm_no_session` requires a bounded reason and evidence reference, and only accepts `no_match_complete`.
- Persist operator idempotency and sanitized reconciliation result on the attempt or a dedicated reconciliation record with a unique tenant/attempt/key constraint.
- Use `audit_events` for operator actor/action/target/result/details in the same transaction as any state change.

- [ ] Add failing tests for exact match, no-match gates, ambiguous/conflicting evidence, repeated action, concurrent webhook/operator completion, authorization denial and audit rollback.
- [ ] Verify RED before implementation.
- [ ] Implement a short read/discovery/apply flow; never hold a DB transaction during provider requests.
- [ ] Revalidate capability, acquire the existing tenant/user/plan advisory lock, reload attempt FOR UPDATE and compare discovery snapshot before apply.
- [ ] Exact match must call the shared webhook reconciler; no-match may only transition an unresolved unbound attempt to failed.
- [ ] Run focused unit and PostgreSQL integration tests; commit.

### Task 5: Operator runbook and full verification

**Files:**
- Create: `docs/runbooks/MEMBERSHIP-CHECKOUT-RECONCILIATION.md`
- Modify: `docs/COMMERCE-AND-MEMBERSHIPS.md`
- Modify: `docs/PROJECT_STATUS.md` only if implementation status changes.

- [ ] Document diagnosis, allowed actions, evidence requirements, fail-closed outcomes, escalation and recovery limitations; prohibit direct SQL repair.
- [ ] Run focused Node.js 26.15.0 tests, full unit/security checks, fresh/idempotent migration checks, and PostgreSQL/Memgraph integration as supported by CI.
- [ ] Inspect final diff, update issue/PR description with actual scope and evidence, and request review.
- [ ] Keep the PR draft until implementation and checks are complete; do not merge or release without the separate governance and production gates.
