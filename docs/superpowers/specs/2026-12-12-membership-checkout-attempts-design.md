# Membership Checkout Attempt Durability — Design and Implementation Record

> **Status:** Owner-approved contract implemented on branch `feat/membership-checkout-attempts-2026-12-13`; PR [#494](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/494) is ready for maintainer review. Exact local Node.js 26.15.0 verification and the full unit/security suite pass. Exact-head hosted CI run [#49195457995](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/49195457995) passed, including live PostgreSQL/Memgraph, browser, CodeQL, and dependency checks. The `stripe-live-lifecycle` gate remains MISSING_EVIDENCE; [issue #18](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/18) is CLOSED as not planned. Reopen/create an approved test-mode scope and dedicated account before execution; no live Stripe calls or production credentials were used.
>
> **Baseline:** Mainline after PR #493 merge (`5e9a7b9a217ef211c3ec173afa7bc068c6448d5f`). The implementation now persists a durable attempt before Stripe dispatch, uses caller-key and attempt-derived provider idempotency, and binds Checkout/webhook reconciliation to the attempt and tenant.

## 1. Problem statement

The membership checkout route has no durable local record that identifies an intended purchase before contacting Stripe. A process interruption after Stripe accepts the request but before the application stores the response can leave a provider Checkout Session with no local attempt row. A retry currently creates a new random Stripe idempotency key and can create another session. Webhook processing must infer the pending membership from a tuple of site, user and plan; concurrent or ambiguous pending rows can make that correlation unsafe.

A timeout alone does not solve this. It makes the ambiguous-outcome window more visible and therefore must be introduced only after the attempt identity and reconciliation path are durable.

## 2. Approved contract (implemented)

### Request identity

- Require an `Idempotency-Key` request header for each intended purchase. Accept 8–120 ASCII characters matching `^[A-Za-z0-9_-]{8,120}$`; do not accept an empty or malformed key.
- The same key means the same purchase intent and must return/reconcile the same durable attempt.
- A different key means a new purchase intent; it must not silently reuse a previous attempt.
- Scope uniqueness to `(site_id, user_id, plan_id, key_digest)`. Store a SHA-256 digest of the client key rather than the raw header.
- Persist a request fingerprint over the immutable purchase inputs. Reusing a key with a different fingerprint returns a conflict (recommended HTTP 409); it must never mutate the original attempt's amount, currency, interval or plan snapshot.
- Do not silently generate a key server-side for new clients. If backwards compatibility is required, decide and document a bounded deprecation window rather than silently changing semantics.

### Response

Return the stable `attemptId` and explicit attempt state on every response. A known Checkout URL may be returned when the session is created. When provider outcome is still unknown, return a retryable response with the same attempt identity while the provider idempotency replay window remains safe; never fabricate a URL or report a terminal failure solely because the HTTP request timed out.

Use the existing POST route for retries; do not add a read/poll endpoint. Return HTTP 201 for a newly created attempt, 200 for a replay with a known session or completed payment, 202 when dispatch is currently leased or the provider outcome remains unknown inside the safe replay window, and 409 for a conflicting fingerprint, a distinct purchase blocked by an active/unresolved record, or an ambiguous provider outcome beyond the safe replay window requiring manual reconciliation. A 202 response includes the stable `attemptId` and state, `retryWithSameKey: true`, `retryAfterSeconds: 2`, and the `Retry-After: 2` header; the caller retries the same POST with the same key. Recommended states are:

- `prepared`: immutable attempt and Stripe idempotency key persisted; no provider dispatch recorded.
- `dispatching`: a worker/request has claimed dispatch.
- `outcome_unknown`: request or response-body transport ended ambiguously after dispatch; retry/reconciliation must reuse the same Stripe key and only redispatch inside the conservative 23-hour provider replay window. After that, automatic dispatch is blocked and manual provider reconciliation is required.
- `session_created`: provider session ID and URL persisted.
- `completed`: verified payment/subscription webhook reconciled to the attempt.
- `expired` / `failed`: provider-confirmed terminal outcomes only.

## 3. Persistence model (implemented)

The implementation uses the dedicated PostgreSQL `membership_checkout_attempts` table introduced by migration `0023_membership_checkout_attempts.sql`; transient attempt lifecycle state is not overloaded into `paid_memberships`.

The implemented migration persists the following tenant-scoped identity, immutable purchase snapshot, provider correlation, lifecycle, and dispatch-lease fields:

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
4. A partial unique index enforces one unresolved attempt per `(site_id,user_id,plan_id)` under the owner-approved active-attempt policy.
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
8. On timeout, connection loss, truncated body or other ambiguous post-dispatch failure, persist/retain `outcome_unknown`; do not create a new attempt or new Stripe key. A retry with the same client key reuses the same attempt and Stripe key only within a conservative 23-hour replay window from first dispatch. Stripe API v1 can prune idempotency keys after they are at least 24 hours old; after the safe window, return a reconciliation-required 409 and do not redispatch automatically.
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

## 6. Owner decisions and implementation boundaries

The owner approved the following defaults in issue #486:

1. **Second purchase while active:** Reject a distinct new attempt while the same site/user/plan has an active membership or unresolved checkout attempt. Same-key retries always resolve the existing attempt first and are not treated as distinct purchases.
2. **Client key contract:** Require the `Idempotency-Key` header with 8–120 ASCII characters matching `^[A-Za-z0-9_-]{8,120}$`. Do not silently generate a key and do not accept a body-only alias that weakens the header requirement. The tracked repository has no existing client call site for this checkout route; document the required header as a public API contract.
3. **Retry/response UX:** Retry the existing POST with the same key. Do not add a polling/status endpoint. Use 201 for a new attempt, 200 for a known session/completed replay, 202 for active dispatch/unknown outcome, and 409 for conflicting or blocked requests.
4. **One-time plans:** Preserve the current `mode='payment'` flow and existing webhook rule that membership access is activated only after a verified paid/no-payment-required Checkout event. Preserve existing refund/reversal behavior; do not introduce new access-revocation semantics in this change.
5. **Attempt-record retention:** Keep attempt-key records durable; do not invent a TTL, pruning job, or deletion policy. Record retention requires a separate owner decision. This is distinct from provider retry safety: because Stripe API v1 can prune idempotency keys after they are at least 24 hours old, automatic retries of ambiguous dispatches stop after a conservative 23-hour window. PostgreSQL `clock_timestamp()` evaluates the replay boundary to avoid multi-node application clock skew. The attempt remains unresolved for manual provider reconciliation and is not deleted.

These approved decisions are implemented in the durable attempt schema, route, webhook reconciliation, and regression tests. The 10-second membership Checkout deadline was added only after durable attempt creation, same-key recovery, webhook race, and PostgreSQL concurrency/crash-recovery tests passed. The Stripe test-mode lifecycle gate remains MISSING_EVIDENCE; issue #18 is CLOSED as not planned and requires explicit reauthorization before execution.

## 7. Validation record

- Same-key concurrent requests produce one attempt and one Stripe idempotency key.
- Same key with changed plan snapshot returns conflict and does not call Stripe again.
- Different keys follow the approved active-membership policy.
- Crash after attempt insert but before dispatch resumes safely.
- Crash/timeout after Stripe accepts the request but before response persistence recovers the same Checkout Session with the same Stripe key.
- A stalled response body is bounded by the same deadline; cancellation/release is verified.
- Webhook-before-response, duplicate webhook, out-of-order webhook, expired event and async failure cases reconcile to the exact attempt.
- Foreign site/user/plan metadata, missing attempt ID, duplicate provider IDs and ambiguous legacy pending rows fail closed.
- Fresh/idempotent migration tests and PostgreSQL concurrency/crash-recovery integration passed locally and in exact-head hosted CI run #49195457995 (274/274 live tests; 23 applied and 23 idempotent skips). Exact Node.js 26.15.0 repository verification passed (246 required paths; 358 JavaScript files syntax-checked); the full unit/security suite passed 1,349/1,352 with zero failures and three platform-specific skips. Exact-head hosted CI passed; formal production/release gates remain separate.
- No live Stripe credentials or payment calls; use deterministic mocks and an explicitly approved Stripe test-mode environment only after credentials and scope are supplied.

## 8. Scope boundary

This feature adds a membership-specific durable attempt schema and changes the membership checkout/webhook API behavior as defined above. Commerce-order checkout/recovery and refunds retain their existing bounded 10-second deadlines from PR #488; subscription retrieval retains its existing 5-second timeout. Membership Checkout now uses the existing validated 10-second deadline; request and response-body timeout recovery preserves the same durable attempt and attempt-derived Stripe idempotency key. PostgreSQL concurrency/crash-recovery integration passed locally and in exact-head hosted CI run #49195457995; formal production/release gates remain separate.

Production remains `NOT_PRODUCTION_CERTIFIED / NO-GO`; package 0.6.2 remains private/unreleased.
