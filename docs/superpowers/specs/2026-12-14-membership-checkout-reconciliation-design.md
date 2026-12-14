# Membership Checkout Reconciliation — Design Record

**Status:** Design prepared on `feat/membership-checkout-reconciliation-2026-12-14`. No production provider calls or credential use. This document defines the implementation contract for issue #495; it is not evidence of implementation or production readiness.

## 1. Context and existing seams

The durable membership checkout flow is implemented by:

- `membership_checkout_attempts` (migration `0023_membership_checkout_attempts.sql`) as the durable purchase-attempt record.
- `apps/api/src/commerce-routes.js` for authenticated checkout orchestration and the existing `memberships:manage` administration capability.
- `packages/billing/src/membership-webhooks.js` for the authoritative attempt/site/user/plan correlation, provider-ID conflict checks, advisory-lock discipline, and membership upsert.
- `apps/api/src/server.js` for signed Stripe webhook verification and transaction ownership.
- `audit_events` for site-scoped operator audit records. The standard schema carries actor, action, target, result, request ID, and JSON details.

The operator flow must reuse the existing webhook reconciliation implementation rather than reproduce membership state transitions. Provider discovery belongs behind a small billing-module interface; route code should orchestrate authorization, transaction boundaries, and response shaping only.

## 2. Required operator interface

Use site-scoped routes under the existing authenticated API:

- `GET /api/v1/sites/{siteId}/memberships/checkout-attempts/{attemptId}/reconciliation` — read-only diagnostic.
- `POST /api/v1/sites/{siteId}/memberships/checkout-attempts/{attemptId}/reconciliation` — explicit operator decision.

Both routes require a signed-in user, the resolved route site, and `memberships:manage`. Revalidate the capability inside the database transaction that reads or mutates the attempt. The attempt lookup must always include both `site_id` and `id`; an attempt UUID alone is never an authorization selector.

The diagnostic returns only:
- attempt UUID and state;
- site/user/plan IDs needed by the authorized operator;
- created, updated, first-dispatch, lease and provider-expiry timestamps;
- stable Stripe idempotency key;
- immutable plan/price snapshot summary (mode, amount in minor units, currency, interval);
- currently bound Checkout Session, customer, subscription and linked membership IDs/statuses;
- recorded Stripe account/mode context and last sanitized reconciliation error.

Never return the client idempotency key, checkout URL, email, payment method, card/bank details, API credentials, webhook secrets, or raw provider payloads.

The POST body supports two mutually exclusive actions:

1. `attach_matching_session`: no provider ID is accepted from the caller. The server discovers and verifies the session, then applies it through the existing membership webhook reconciliation path.
2. `confirm_no_session`: requires a bounded operator reason and an evidence reference (for example, a Stripe Dashboard investigation/ticket reference). It is permitted only after a complete, non-truncated provider search finds no exact session, no contradictory event evidence exists, the attempt remains unresolved, and no membership is active or provider-bound. It transitions the attempt to `failed` with a specific operator-resolution code; it never creates a replacement Checkout Session.

Require a caller-supplied operator `Idempotency-Key` for POST. Repeating the same action/key must return the persisted result without applying a second transition or writing a second logical reconciliation record. A different action/key against an already resolved attempt returns a conflict unless it is a safe exact-match replay.

## 3. Provider account and mode identity

The current checkout implementation uses one server-configured `STRIPE_SECRET_KEY` and does not accept a connected-account selector. The operator route must not add a user-controlled Stripe account or mode parameter.

The provider adapter must:
1. Validate the configured secret-key shape and derive expected test/live mode from the trusted server-side key prefix.
2. Call Stripe's `GET /v1/account` using the same key to obtain the authenticated account ID and provider `livemode`.
3. Fail closed unless the provider's `livemode` agrees with the key-derived mode and any configured `STRIPE_ACCOUNT_ID` agrees with the returned account ID.
4. Persist the account ID and mode on the attempt before its first provider dispatch (new migration columns). Reconciliation must compare the current provider account/mode with the attempt's recorded values.
5. Treat historical attempts whose account/mode context was not recorded as unresolved and require explicit deployment-side account verification before allowing provider discovery. Do not silently infer historical account identity from an operator-supplied value.

This prevents test/live mixing and makes account-key rotation an explicit operational concern. If a deployment cannot establish the historical account context, the workflow remains fail-closed and escalates rather than guessing.

## 4. Provider discovery and exact verification

Stripe Checkout Sessions list does not provide a metadata filter. Discovery therefore uses a bounded `created[gte]` / `created[lte]` window and cursor pagination, then verifies `checkout_attempt_id` and the complete tenant metadata locally. Do not claim a no-match result until every page in the bounded interval has been read. Apply a hard page/record ceiling; reaching it yields `search_incomplete`, not `no_match`.

Use the attempt's first dispatch timestamp and the documented automatic-retry interval to construct the search window, with a small fixed clock/dispatch margin. Validate the timestamp range before making requests. For each candidate:
- retrieve the Checkout Session from the same authenticated Stripe account;
- require exact `checkout_attempt_id`, `site_id`, `user_id`, `membership_plan_id`, and `purchase_type=membership` metadata;
- require exact `mode` and `livemode`;
- retrieve/expand line items and verify the immutable amount, currency, quantity, recurring interval and interval count against the persisted plan snapshot;
- verify any locally bound session/customer/subscription IDs match exactly;
- verify subscription metadata and canonical current subscription state through the existing subscription reconciliation helper where applicable;
- reject missing, malformed, duplicate, or conflicting provider identities.

Stripe's Events API is supplementary evidence only: event retrieval/listing exposes full event payloads for a limited 30-day window. Do not depend on event history as the only proof for older attempts. A matching session is authoritative only after the session itself has been retrieved and all bindings verified. A provider request idempotency key, if present in a retained event's request metadata, is corroborating evidence; it is not a substitute for exact session and purchase-snapshot validation.

Discovery results are one of:
- `exact_match` — exactly one retrieved session passes every invariant;
- `no_match_complete` — all pages were exhausted and no candidate matched;
- `ambiguous` — more than one exact candidate;
- `conflict` — metadata, account, mode, amount, currency, plan, customer, subscription or local binding contradicts;
- `search_incomplete` — provider failure, pagination ceiling, malformed page, unavailable historical context or any incomplete evidence.

Only `exact_match` may enter the attach path. Only `no_match_complete` plus explicit operator confirmation and evidence reference may enter the terminal no-session path. All other results keep the attempt unresolved.

## 5. Shared reconciliation and transaction model

Do not hold a PostgreSQL transaction open during Stripe network calls.

**Read/discovery phase**
1. Authenticate, resolve site and check `memberships:manage`.
2. In a short transaction, revalidate authorization, take the same `membership-checkout:{site}:{user}:{plan}` advisory lock used by checkout/webhooks, and read the attempt and current membership bindings with row locks.
3. Commit the read snapshot.
4. Perform bounded provider discovery/retrieval outside the transaction.

**Apply phase**
1. Start a new transaction and revalidate `memberships:manage`.
2. Acquire the same advisory lock, reload the attempt `FOR UPDATE`, and compare its state/provider bindings/version/timestamps with the discovery snapshot. Abort with a retryable conflict if anything changed.
3. For `exact_match`, distinguish provider lifecycle state. An open session, or a completed session that is not success-eligible, must go through a shared `attachMembershipCheckoutSession` binding service that records the exact session/customer/subscription IDs and leaves the membership pending. It must not mark the attempt completed or grant access. For a one-time payment, only `paid` or `no_payment_required` sessions may use `reconcileMembershipCheckoutSuccess`. For a subscription, retrieve the canonical subscription from the same verified account and use the success reconciler only when its current status is `active` or `trialing`; incomplete or otherwise non-active subscriptions remain pending. The success reconciler remains the only path that activates membership. A Checkout redirect, open session, unpaid session, or incomplete subscription never activates access.
4. For `no_match_complete`, require the attempt still be `outcome_unknown` (or the specifically supported unresolved state), no provider IDs, no active linked membership, an evidence reference and reason. Transition only that attempt to `failed`; do not create a membership row or new Checkout Session.
5. Insert the audit event in the same transaction as the state change. Audit failure rolls back the state change. For rejected/ambiguous attempts, record a sanitized failure audit where possible without mutating the attempt.
6. Commit, then return a sanitized result.

The advisory lock order must remain consistent with checkout and webhook reconciliation. Concurrent webhook delivery wins or is observed before operator mutation; the operator must never overwrite a completed, expired, failed, or newly provider-bound attempt. Repeated operator requests are idempotent and exact-match replay cannot downgrade membership state.

## 6. Audit contract

Use `audit_events` with:
- `action`: `membership.checkout_reconciled` or `membership.checkout_reconciliation_rejected`;
- `target_type`: `membership_checkout_attempt`;
- `target_id`: attempt UUID;
- `actor_id`: authenticated operator;
- `site_id`: resolved tenant;
- `request_id`: request correlation ID;
- `result`: success, denied, or failure;
- `details`: bounded metadata only — action, reason, evidence reference, previous/new attempt state, provider account ID, mode, result classification, matched provider IDs, and sanitized error code.

Never include the Stripe secret, webhook secret, raw idempotency key, checkout URL, customer email, payment details, or raw provider payload. The audit insert and attempt transition must be atomic.

## 7. Test and validation plan

Unit tests:
- account identity and key-mode mismatch;
- missing/invalid server account configuration;
- bounded time-window construction;
- list pagination and cursor termination;
- pagination ceiling => `search_incomplete`;
- exact metadata and tenant match;
- wrong account/mode;
- mismatched amount/currency/quantity/interval/plan snapshot;
- duplicate and conflicting sessions;
- event corroboration within 30 days and graceful absence outside retention;
- no-match only after complete search;
- provider timeout, malformed response and rate limit all fail closed.

Route tests:
- unauthenticated and capability-denied requests;
- cross-site attempt UUID non-disclosure;
- diagnostic response sanitization;
- POST requires operator idempotency key, reason and evidence reference;
- no caller-supplied account/session ID is trusted;
- exact match attaches through shared reconciliation only;
- no-match cannot mutate without complete search and explicit confirmation;
- repeated action is idempotent;
- webhook/operator race and concurrent operator actions;
- no automatic replacement Checkout creation.

PostgreSQL integration:
- audit trigger failure rolls back attempt transition and membership mutation;
- audit row and attempt state commit exactly once on retry;
- tenant A cannot read or mutate tenant B attempts;
- two concurrent operator actions serialize;
- a concurrent webhook completion is never downgraded;
- ambiguous/conflicting provider evidence leaves the attempt unresolved.

Run focused Node.js 26.15.0 tests, full unit/security verification, fresh/idempotent migrations, and PostgreSQL integration. No production credentials or live provider calls. Stripe test-mode lifecycle execution remains separately gated by issue #18 and explicit test-account authorization.

## 8. Explicit non-goals and release boundary

- No public polling/status endpoint.
- No automatic attempt TTL, pruning, or deletion.
- No direct SQL repair runbook.
- No automatic replacement Checkout Session.
- No direct membership activation outside the shared reconciliation path.
- No production Stripe credentials, live provider requests, deployment, release, or package publication.

Production remains `NOT_PRODUCTION_CERTIFIED / NO-GO`; package `0.6.2` remains private/unreleased. A future public release should follow the established breaking-change SemVer recommendation (`0.7.0`) and independent assurance gates.
