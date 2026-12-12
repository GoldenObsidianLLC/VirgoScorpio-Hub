# Membership Checkout Attempt Durability — Design Proposal

> **Status:** Engineering proposal only. This document does not approve a public API contract, a second-active-membership policy, a database migration, live Stripe testing, or release scope. Track implementation under [issue #486](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/486).
>
> **Baseline:** Mainline after PR #492 merge. The current route still dispatches a Stripe Checkout Session with a fresh random idempotency key and inserts `paid_memberships` only after the provider responds. The existing unique key `(site_id,user_id,plan_id,provider_subscription_id)` does not serialize rows whose subscription ID is NULL.

## 1. Problem statement

The membership checkout route has no durable local record that identifies an intended purchase before contacting Stripe. A process interruption after Stripe accepts the request but before the application stores the response can leave a provider Checkout Session with no local attempt row. A retry currently creates a new random Stripe idempotency key and can create another session. Webhook processing must infer the pending membership from a tuple of site, user and plan; concurrent or ambiguous pending rows can make that correlation unsafe.

A timeout alone does not solve this. It makes the ambiguous-outcome window more visible and therefore must be introduced only after the attempt identity and reconciliation path are durable.

## 2. Recommended contract (requires product/API owner approval)

### Request identity

- Require an `Idempotency-Key` request header for each intended purchase. Accept 8–120 ASCII characters matching `^[A-Za-z0-9_-]{8,120}$`; do not accept an empty or malformed key.
- The same key means the same purchase intent and must return/reconcile the same durable attempt.
- A different key means a new purchase intent; it must not silently reuse a previous attempt.
- Scope uniqueness to `(site_id, user_id, plan_id, key_digest)`. Store a SHA-256 digest of the client key rather than the raw header.
- Persist a request fingerprint over the immutable purchase inputs. Reusing a key with a different fingerprint returns a conflict (recommended HTTP 409); it must never mutate the original attempt's amount, currency, interval or plan snapshot.
- Do not silently generate a key server-side for new clients. If backwards compatibility is required, decide and document a bounded deprecation window rather than silently changing semantics.

### Response

Return the stable `attemptId` and explicit attempt state on every response. A known Checkout URL may be returned when the session is created. When provider outcome is still unknown, return a retryable/pollable response with the same attempt identity; never fabricate a URL or report a terminal failure solely because the HTTP request timed out.

The exact status-code and polling contract should be finalized with the API owner before implementation. Recommended states are:

- `prepared`: immutable attempt and Stripe idempotency key persisted; no provider dispatch recorded.
- `dispatching`: a worker/request has claimed dispatch.
- `outcome_unknown`: request or response-body transport ended ambiguously after dispatch; retry/reconciliation must reuse the same Stripe key.
- `session_created`: provider session ID and URL persisted.
- `completed`: verified payment/subscription webhook reconciled to the attempt.
- `expired` / `failed`: provider-confirmed terminal outcomes only.

## 3. Persistence model proposal

Prefer a dedicated `membership_checkout_attempts` table over overloading `paid_memberships` with transient checkout lifecycle state.

Proposed columns (names illustrative; reconcile with repository migration conventions before coding):

- `id uuid primary key`
- `site_id`, `user_id`, `plan_id` with the same tenant-scoped foreign-key and deletion semantics as the existing commerce model
- `client_key_digest` and `request_fingerprint`
- `stripe_idempotency_key` (stable, generated from the attempt UUID, e.g. `vsh_mem_<attempt-uuid>`)
- `status` constrained to the explicit state machine above
- Immutable plan/price snapshot: plan name/description, amount minor units, currency, interval unit/count, Stripe mode, and any other provider request fields that affect the purchase
- `stripe_checkout_session_id`, `stripe_customer_id`, `stripe_subscription_id`, `checkout_url`, provider expiry, and timestamps
- Optional dispatch lease/claim metadata if needed to coordinate workers without holding a database transaction open across the network request
- `created_at`, `updated_at`, and a version/lock field only if the repository's concurrency pattern requires one

Constraints and indexes:

1. Unique `(site_id, user_id, plan_id, client_key_digest)` for same-key convergence.
2. Unique non-null Stripe Checkout Session ID.
3. Unique non-null Stripe subscription ID where the provider semantics permit it.
4. A separate partial unique index for one unresolved attempt per `(site_id,user_id,plan_id)` only if the product owner approves the recommended active-attempt policy below.
5. Add a nullable unique `checkout_attempt_id` reference to `paid_memberships` (or an equivalent one-to-one relation) so a membership row is linked to exactly one durable checkout attempt. Preserve existing provider-subscription uniqueness and tenant-scoped authorization.

Do not rely on a nullable composite unique key to serialize pending attempts: PostgreSQL permits multiple NULL values in an ordinary unique constraint.

## 4. Transaction and dispatch sequence

1. Authenticate the user and resolve/authorize the route site exactly as today. Load the active plan under the resolved site.
2. Build the immutable server-side price snapshot from the database plan; clients must not supply amount, currency, interval or Stripe metadata that can override it.
3. Validate the client idempotency key and compute its digest and request fingerprint.
4. In a short PostgreSQL transaction, insert or load the attempt under the scoped unique key. On conflict, lock and read the existing attempt; reject a mismatched request fingerprint. Persist the attempt UUID and stable Stripe idempotency key before any provider call.
5. Claim dispatch using a conditional state transition/lease. Do not hold a database transaction open while calling Stripe.
6. Call Stripe using the immutable snapshot, stable `vsh_mem_<attempt-uuid>` idempotency key, existing fixed Stripe origin, redirect rejection, and a bounded request/response deadline. Include `checkout_attempt_id` in both Checkout Session and subscription metadata.
7. On a complete provider response, persist session/customer/subscription identifiers and URL with a conditional transition that does not overwrite a terminal state already written by a webhook.
8. On timeout, connection loss, truncated body or other ambiguous post-dispatch failure, persist/retain `outcome_unknown`; do not create a new attempt or new Stripe key. A retry with the same client key reuses the same attempt and Stripe key.
9. A verified webhook may arrive before the HTTP response. It must resolve directly by `checkout_attempt_id`, lock the attempt, bind the exact Stripe session, and idempotently create/update the linked `paid_memberships` row. The later HTTP response handler must detect the already-reconciled state and must not regress it.
10. Webhook events without a valid attempt ID must not guess by selecting the newest pending membership for a site/user/plan tuple. Retain a narrowly defined compatibility path only if required for already-created sessions, and make ambiguity fail closed with observable reconciliation work.

## 5. Webhook reconciliation

- Resolve the attempt from signed Stripe event metadata, then verify site, user, plan and expected Stripe mode against the persisted snapshot.
- Verify the Checkout Session ID and subscription/customer identifiers do not conflict with values already bound to another attempt.
- Make event handling idempotent under duplicate and out-of-order delivery.
- A successful payment/subscription event creates or updates the membership linked to that attempt exactly once.
- Expired or async-payment-failed events transition only the matching attempt; they cannot fail another attempt or downgrade an already completed membership.
- Preserve the current rule that a delayed Checkout event cannot revive a membership whose authoritative subscription lifecycle event has already moved it to a terminal state.
- Record unmatched or contradictory events as reconciliation failures for operator review; never attach them to an arbitrary pending row.

## 6. Product decisions required before implementation

The following are not inferable from the current code or issue history and must be explicitly accepted or amended:

1. **Second purchase while active:** Recommended conservative default is to reject a distinct new attempt while the same site/user/plan has an active membership or unresolved checkout attempt. If upgrades, renewals, parallel subscriptions or multiple concurrent purchases are intended, define the exact policy and serialization key.
2. **Client key contract:** Confirm required `Idempotency-Key` header and whether the existing body field is supported temporarily.
3. **Retry/response UX:** Confirm whether the client polls a read endpoint, retries POST with the same key, or both; define the status codes and expiry behavior.
4. **One-time plans:** Confirm whether one-time membership checkout creates an access membership only after a paid/no-payment-required event, and how refunds/reversals affect access.
5. **Key retention:** Define how long completed/expired attempt keys remain replayable and how old attempts are pruned without permitting accidental duplicate purchases.

## 7. Required validation before adding a checkout timeout

- Same-key concurrent requests produce one attempt and one Stripe idempotency key.
- Same key with changed plan snapshot returns conflict and does not call Stripe again.
- Different keys follow the approved active-membership policy.
- Crash after attempt insert but before dispatch resumes safely.
- Crash/timeout after Stripe accepts the request but before response persistence recovers the same Checkout Session with the same Stripe key.
- A stalled response body is bounded by the same deadline; cancellation/release is verified.
- Webhook-before-response, duplicate webhook, out-of-order webhook, expired event and async failure cases reconcile to the exact attempt.
- Foreign site/user/plan metadata, missing attempt ID, duplicate provider IDs and ambiguous legacy pending rows fail closed.
- Fresh and idempotent migration tests, PostgreSQL concurrency integration tests, Node 22/24 CI and tenant-isolation tests pass.
- No live Stripe credentials or payment calls; use deterministic mocks and an explicitly approved Stripe test-mode environment only after credentials and scope are supplied.

## 8. Scope boundary

This proposal does not change the public API, schema, runtime, dependencies, package version, release scope or Stripe configuration. Commerce-order checkout/recovery and refunds already have bounded 10-second deadlines from PR #488; subscription retrieval retains its existing 5-second timeout. Membership checkout remains without a new timeout until this durable attempt design and the required owner decisions are approved and implemented.

Production remains `NOT_PRODUCTION_CERTIFIED / NO-GO`; package 0.6.2 remains private/unreleased.
