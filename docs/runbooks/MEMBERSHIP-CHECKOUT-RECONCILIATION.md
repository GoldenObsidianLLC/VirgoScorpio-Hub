# Membership Checkout Reconciliation Runbook

## Purpose and safety boundary

Use this runbook only when the membership Checkout endpoint returns
`409 ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_REQUIRED` after the safe
Stripe idempotency replay window, or when the platform team directs an operator
to investigate a durable unresolved attempt.

The workflow is intentionally conservative:

- It never creates a replacement Checkout Session.
- It never trusts an operator-supplied Stripe account, mode, or Checkout Session ID.
- It never grants membership directly. Successful activation uses the existing
  webhook reconciliation invariant.
- Incomplete, ambiguous, conflicting, wrong-account, wrong-mode, and
  cross-tenant evidence leaves the attempt unresolved.
- State changes, the operator reconciliation record, and the audit event commit
  in one PostgreSQL transaction.
- Do not use direct SQL as an operational repair procedure.

## Access requirements

The operator must be authenticated and hold the site's `memberships:manage`
capability. The request path is tenant-scoped; use the exact site and attempt
identifiers from the incident record.

The server authenticates to Stripe using its configured `STRIPE_SECRET_KEY`.
If `STRIPE_ACCOUNT_ID` is configured, the authenticated Stripe account must
match it. The server also verifies test/live mode against the key and the
attempt's persisted provider context.

Historical attempts that have no persisted Stripe account/mode context cannot
be safely rebound to the currently configured account. Do not override this
restriction. Escalate to the billing/platform maintainer and keep the attempt
unresolved until the original provider account can be established through an
approved process.

## Step 1 — Read the diagnostic

Call:

`GET /api/v1/sites/{siteId}/memberships/checkout-attempts/{attemptId}/reconciliation`

Review:

- attempt status and dispatch timestamps;
- stable Stripe idempotency key;
- persisted Stripe account ID and test/live mode;
- immutable plan/price snapshot;
- currently bound Checkout Session, customer, subscription, and linked
  membership identifiers/status;
- provider expiry and sanitized last error code.

The response deliberately excludes the checkout URL, client idempotency-key
digest, secrets, payment details, and raw provider payloads.

Do not proceed if the site/attempt scope is uncertain, the operator lacks
membership-management authorization, or the attempt is already terminal.

## Step 2 — Ask the server to discover an exact match

Call:

`POST /api/v1/sites/{siteId}/memberships/checkout-attempts/{attemptId}/reconciliation`

Include an `Idempotency-Key` header containing 16–128 ASCII letters, digits,
underscores, or hyphens.

For an exact-match investigation, send only:

```json
{ "action": "attach_matching_session" }
```

The server searches the bounded Checkout Session creation window with complete
cursor pagination. If no session is found in that list, it also checks relevant
Checkout Session events while their payloads remain within Stripe's 30-day
retention window. It then retrieves candidate sessions and verifies:

- exact attempt, site, user, plan, and membership-purchase metadata;
- authenticated Stripe account and test/live mode;
- immutable amount, currency, quantity, and recurring interval;
- local Checkout Session, customer, and subscription bindings;
- canonical subscription metadata/customer/state when applicable.

Possible outcomes:

| Result | Operator response |
|---|---|
| `exact_match` | The server attaches the verified session through the shared reconciliation path. Open/unpaid/incomplete sessions remain pending. Paid one-time sessions and active/trialing subscriptions may complete through the existing success reconciler. |
| `ambiguous` | Stop. Do not choose a session manually. Escalate with the attempt ID and incident evidence. |
| `conflict` | Stop. Account, mode, metadata, price, tenant, or local binding disagrees. Keep the attempt unresolved and escalate. |
| `search_incomplete` | Stop. Provider outage, pagination ceiling, missing historical account context, or incomplete event evidence is not a no-match result. Retry later with a **new** operator Idempotency-Key after the cause is resolved. |

A successful attach does not imply payment. The normal signed webhook flow
continues to determine whether membership access becomes active.

## Step 3 — Confirm no session only with complete evidence

Use this action only when the server returns `no_match_complete` after fully
exhausting the bounded Checkout Session search and any applicable recent event
search.

First obtain independent evidence from the correct Stripe account and mode
(for example, a Stripe Dashboard investigation or support case) showing that
the original request did not create a Checkout Session. Record a concise reason
and a bounded evidence reference. Do not put customer payment data, secrets,
URLs, or personal information in either field.

Send:

```json
{
  "action": "confirm_no_session",
  "reason": "Provider investigation found no Checkout Session for this attempt",
  "evidenceReference": "STRIPE-CASE-2026-0001"
}
```

The server will re-lock and reload the attempt and recheck that:

- the attempt is still unresolved;
- no Checkout Session, customer, or subscription is locally bound;
- no active membership exists for the site/user/plan;
- the no-match search completed successfully.

Only then will it mark the attempt failed and expire its pending membership.
A subsequent purchase must use a **new customer purchase Idempotency-Key**.
Never change an attempt's provider identifiers or status by direct SQL.

## Idempotency and audit behavior

An operator Idempotency-Key is bound to one exact action, reason, and evidence
payload. Repeating that exact request returns the stored result without a
second transition or audit event. Reusing the key with different action or
evidence returns a conflict. A new operator decision requires a new key.

Every applied or rejected decision records the actor, site, attempt, action,
classification, previous/new state, provider account/mode, bounded reason and
evidence reference, provider identifiers when known, request ID, and sanitized
error code. The reconciliation row and audit event are atomic with any attempt
or membership state change. If audit persistence fails, the transaction rolls
back and the attempt remains unchanged.

## Escalation and recovery limitations

Escalate to the billing/platform maintainer when:

- historical account/mode context is absent or cannot be proven;
- Stripe account key rotation makes the recorded account unavailable;
- more than one exact session or conflicting event evidence exists;
- provider search remains incomplete after transient errors are resolved;
- a session/customer/subscription binding conflicts with local state;
- a session is attached but membership remains pending beyond the expected
  webhook processing window;
- audit persistence repeatedly fails.

Include the site ID, attempt ID, sanitized diagnostic, request IDs, operator
evidence reference, and Stripe account/mode identifier. Do not include API
keys, webhook secrets, raw payment details, or complete provider payloads.

Stripe test-mode lifecycle verification is separately gated by issue #18 and
requires an explicitly authorized dedicated test account. Do not run test-mode
or live Stripe lifecycle operations as part of this production incident
procedure. Production certification remains NO-GO until the independent
security, tenant-isolation, dependency/license, load/restore, and operations
gates are satisfied.
