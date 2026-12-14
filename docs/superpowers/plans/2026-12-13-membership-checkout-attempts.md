# Membership Checkout Attempt Durability Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make each membership purchase a durable, site/user/plan-scoped attempt before Stripe dispatch so caller retries and signed webhooks converge on one membership and one Stripe Checkout Session.

**Architecture:** Add a dedicated PostgreSQL `membership_checkout_attempts` table with immutable plan snapshots, SHA-256 client-key digests, request fingerprints, stable attempt-derived Stripe idempotency keys, and explicit dispatch/reconciliation states. Keep route orchestration in the existing commerce route family, centralize pure key/snapshot helpers in the billing package, and bind signed Stripe webhooks directly to the attempt UUID.

**Tech Stack:** Node.js 26 only (`>=26.0.0 <27.0.0`; CI pinned to 26.15.0), PostgreSQL migrations, built-in `node:test`, existing Stripe Checkout helper, and a single-runtime GitHub Actions workflow.

**Spec:** `docs/superpowers/specs/2026-12-12-membership-checkout-attempts-design.md`

## Global Constraints

- Require `Idempotency-Key` header matching `^[A-Za-z0-9_-]{8,120}$`; never generate a client key or accept a body-only substitute.
- Scope attempts to `(site_id,user_id,plan_id,client_key_digest)`; persist only SHA-256 digests of caller keys.
- Same key + same immutable snapshot converges on the same attempt; same key + changed snapshot returns HTTP 409.
- Reject a distinct purchase while the same site/user/plan has an active membership or unresolved attempt.
- Unresolved states are `prepared`, `dispatching`, `outcome_unknown`, and `session_created`; terminal states are `completed`, `expired`, and `failed`.
- Use `vsh_mem_<attempt-uuid>` as the stable Stripe idempotency key and include `checkout_attempt_id` in Checkout Session and Subscription metadata.
- Retries use the same POST route and same caller key; do not add a polling/status endpoint.
- Preserve existing one-time payment, recurring subscription, and refund/access semantics.
- Do not invent an idempotency-record retention TTL or cleanup job; attempt keys remain replayable until a separately approved policy exists.
- Add the membership Checkout timeout only after durable attempt/retry/webhook recovery tests pass; then use the existing bounded Stripe helper with a 10-second timeout.
- No new dependency, production credentials, live Stripe calls, production configuration changes, package-version bump, release, or deployment.
- Keep production readiness `NOT_PRODUCTION_CERTIFIED / NO-GO`; package `0.6.2` remains private/unreleased.

## Review Focus

1. A concurrent same-key request arrives while another request owns a dispatch lease; it must not issue a second dispatch and must return the same attempt identity.
2. A process dies after Stripe accepts the request but before the local session binding commits; retry must use the identical Stripe key and bind the same session.
3. A signed webhook arrives before the HTTP response; it must create/update exactly one membership and the later HTTP response must not regress `completed`.
4. A signed event has a valid attempt UUID but a foreign site/user/plan, unexpected mode, or conflicting provider ID; it must not mutate any membership.
5. A legacy event has no attempt UUID and multiple pending candidates; it must fail closed rather than select the newest row or create an arbitrary membership.

---

### Task 1: Pure membership checkout identity helpers

**Files:**
- Create: `packages/billing/src/membership-checkout-attempts.js`
- Create: `test/membership-checkout-attempts.test.js`

**Interfaces:**
- Produces `validateMembershipCheckoutIdempotencyKey(value)`, returning a normalized valid key or a typed validation failure without logging/exposing the raw key.
- Produces `digestMembershipCheckoutKey(key)`, returning a lowercase SHA-256 hex digest.
- Produces `buildMembershipCheckoutSnapshot(plan)`, returning only immutable server-owned plan fields: plan ID, name, description, integer minor-unit price, uppercase currency, interval unit/count, and Stripe mode.
- Produces `fingerprintMembershipCheckoutSnapshot(snapshot)`, returning a deterministic SHA-256 fingerprint over the canonical snapshot fields.

- [ ] **Step 1: Write failing helper tests** for valid/invalid header boundaries (7, 8, 120, 121 characters; ASCII only), deterministic digest, absence of raw key in output, snapshot fields sourced from the database plan, and fingerprint stability/change sensitivity.
- [ ] **Step 2: Run the focused tests and verify they fail**:
  `node --test test/membership-checkout-attempts.test.js`
  Expected: FAIL because the helper module does not exist.
- [ ] **Step 3: Implement the four pure helpers** using `node:crypto`; do not add dependencies or accept client-supplied amount/currency/interval values.
- [ ] **Step 4: Run the focused tests and verify they pass**:
  `node --test test/membership-checkout-attempts.test.js`
  Expected: all helper tests PASS.
- [ ] **Step 5: Commit**:
  `git add packages/billing/src/membership-checkout-attempts.js test/membership-checkout-attempts.test.js && git commit -m "feat(billing): add membership checkout identity helpers"`

### Task 2: Durable PostgreSQL attempt schema

**Files:**
- Create: `database/migrations/0023_membership_checkout_attempts.sql`
- Modify: `test/integration/tenant-commerce-isolation.integration.test.js` (or add the dedicated integration test in Task 5)

**Interfaces:**
- Table: `membership_checkout_attempts` with UUID primary key; site/user/plan scope; required client key digest and immutable request fingerprint/JSON snapshot; stable Stripe idempotency key; constrained status; provider session/customer/subscription IDs; checkout URL/expiry; dispatch lease timestamps; created/updated timestamps.
- Unique scoped client key for every durable attempt. The legacy webhook path updates pre-migration `paid_memberships` rows only and does not create synthetic attempts.
- Unique non-null provider Checkout Session ID and non-null provider subscription ID.
- Partial unique unresolved-attempt index on `(site_id,user_id,plan_id)`.
- Add nullable unique `paid_memberships.checkout_attempt_id` with a tenant-scoped foreign key to the attempt.
- Preserve the existing provider-subscription uniqueness and status semantics. Do not add a TTL or deletion policy.

- [ ] **Step 1: Write failing migration/integration assertions** for the new table, scoped key uniqueness, one unresolved attempt per site/user/plan, provider-ID uniqueness, one-to-one membership binding, and cross-site binding rejection.
- [ ] **Step 2: Run the targeted PostgreSQL integration test** and verify the assertions fail against the current schema.
- [ ] **Step 3: Implement migration 0023** following the repository's ordered/idempotent migration conventions. Use explicit constraints and indexes; avoid relying on nullable composite uniqueness to serialize unresolved rows.
- [ ] **Step 4: Run the targeted integration test and fresh/idempotent migration validation**:
  `node --test test/integration/tenant-commerce-isolation.integration.test.js`
  `npm run test:migrations:fresh`
  Expected: the schema assertions pass; the migration runner applies every migration once and skips every migration on the second pass.
- [ ] **Step 5: Commit**:
  `git add database/migrations/0023_membership_checkout_attempts.sql test/integration/tenant-commerce-isolation.integration.test.js && git commit -m "feat(db): persist membership checkout attempts"`

### Task 3: Membership checkout route and same-key recovery

**Files:**
- Modify: `apps/api/src/commerce-routes.js`
- Create: `test/membership-checkout-route.test.js`
- Regression: `test/commerce-routes.test.js`

**Interfaces:**
- `POST /api/v1/sites/{siteId}/memberships/checkout` accepts `planId` in the JSON body and a required `Idempotency-Key` header.
- New attempt response: HTTP 201 with `attemptId`, `status`, and the Checkout URL when known.
- Existing same-key session replay: HTTP 200 with the same `attemptId`, state, and saved URL.
- Active membership, a different unresolved attempt, or same-key fingerprint mismatch: HTTP 409.
- A dispatch owned by another live lease or an ambiguous provider outcome: HTTP 202 with the same `attemptId` and state; client retries this POST with the same key. No new read/poll route.
- A completed replay returns the completed state and no Checkout URL. A terminal expired/failed replay remains terminal; a later intentional purchase uses a new key.
- Acquire the same site/user/plan advisory transaction lock before checking active membership or unresolved attempts. Persist the immutable attempt and stable Stripe key before network dispatch. Never hold a database transaction open across Stripe I/O.
- Use a conditional dispatch lease/state transition. An expired dispatch lease may be reclaimed only with the same attempt and Stripe key.
- A provider response may persist session identifiers/URL only if the attempt has not already reached a webhook-written terminal state.

- [x] **Step 1: Write route tests** in `test/membership-checkout-route.test.js` for missing/malformed header, header-only key acceptance, same-key replay, immutable snapshot replay after plan changes, active-membership rejection, unresolved-attempt rejection, live dispatch lease response, expired lease recovery, provider response persistence, and completed-state non-regression.
- [x] **Step 2: Run** `node --test test/membership-checkout-route.test.js` **and verify the new cases fail** against the original route.
- [x] **Step 3: Implement route orchestration** using the helpers from Task 1 and schema from Task 2. Preserve authenticated actor/site resolution and server-owned plan pricing; defer the Checkout timeout.
- [x] **Step 4: Run** `node --test test/membership-checkout-attempts.test.js test/membership-checkout-attempts-migration.test.js test/membership-checkout-route.test.js test/commerce-routes.test.js`.
  Expected: helper, migration-contract, route, and commerce regression tests PASS.
- [x] **Step 5: Commit** `031109a` (`feat(billing): make membership checkout attempts durable`).
### Task 4: Exact webhook correlation and race-safe membership reconciliation

**Files:**
- Modify: `apps/api/src/server.js`
- Create: `packages/billing/src/membership-webhooks.js`
- Modify: `test/billing-webhook-tenant.test.js`
- Create: `test/membership-checkout-webhooks.test.js`
- Create: `test/membership-checkout-webhook-route.test.js`

**Interfaces:**
- Checkout Session and Subscription metadata include `checkout_attempt_id` in addition to the existing site/user/plan/purchase metadata.
- Verified checkout success, async success, expiry, and async failure events resolve the exact attempt using the metadata UUID plus site/user/plan/mode validation.
- Verified subscription lifecycle/invoice events resolve the exact attempt before updating the linked membership; continue retrieving canonical current Stripe subscription state under the existing membership lock.
- Membership rows are inserted/updated with the attempt's unique `checkout_attempt_id`; duplicate and out-of-order events are idempotent.
- The later HTTP response handler cannot downgrade a completed/expired/failed attempt.
- Events without an attempt UUID use only a narrow legacy path for a uniquely bound pre-migration membership row (`checkout_attempt_id IS NULL`). Ambiguous or contradictory events fail closed and remain retryable/observable; never guess the newest pending membership.
- Failed webhook receipts persist `status='failed'` and `last_error_code`; a later Stripe redelivery re-enters reconciliation instead of being acknowledged as a duplicate.

- [x] **Step 1: Write signed-webhook and reconciliation tests** for exact attempt correlation, duplicate delivery, webhook-before-HTTP-response, subscription-before-Checkout, expiry/async failure, provider metadata contradiction, failed-receipt redelivery, and ambiguous legacy pending rows.
- [x] **Step 2: Run** the focused webhook suites and verify the new attempt-bound cases fail against the original implementation.
- [x] **Step 3: Implement exact attempt lookup and state transitions** in the webhook transaction. Preserve event receipt deduplication, current Stripe subscription retrieval, lock order, terminal-state non-regression, and failed-receipt reprocessing.
- [x] **Step 4: Run** `node --test test/membership-checkout-webhooks.test.js test/membership-checkout-webhook-route.test.js test/billing-webhook-tenant.test.js test/stripe-webhook-security.test.js`.
  Expected: **79/79 focused tests PASS**, including route, module, tenant, webhook signature, and duplicate-delivery regressions.
- [x] **Step 5: Commit** `7721dec` (`fix(billing): reconcile membership webhooks by attempt`).
- Create: `test/integration/membership-checkout-attempts.integration.test.js`
- Modify: `docs/API-CONTRACTS.md`
- Modify: `openapi.yaml`
- Modify: `docs/DATA-MODEL.md`
- Modify: `CHANGELOG.md`
- Modify: generated tenant-isolation inventory only through its repository generator, if the new table changes the generated inventory.

**Interfaces:**
- Integration coverage proves same-key concurrent POSTs converge to one attempt and one Stripe key; distinct keys serialize and are rejected while an active membership or unresolved attempt exists; different sites/users remain isolated.
- OpenAPI documents the required `Idempotency-Key` header and 201/200/202/409 behavior. No polling/status endpoint is added.
- Documentation records the breaking required-header contract, same-key POST retry behavior, one-time/recurring semantics, and indefinite replay pending a separately approved retention policy.

- [x] **Step 1: Write PostgreSQL concurrency and tenant-scope integration coverage** in `test/integration/membership-checkout-attempts.integration.test.js`: simultaneous same-key requests, distinct-key serialization, stable Stripe key/metadata, and key scope across site/plan.
- [ ] **Step 2: Execute the PostgreSQL integration test against a dedicated disposable test database.** Local execution is currently blocked: neither `DATABASE_URL` nor `TEST_DATABASE_URL` is configured and `VIRGOSCORPIO_HUB_RUN_POSTGRES_INTEGRATION` is not enabled. The test was invoked and correctly skipped; do not substitute production credentials.
- [x] **Step 3: Update API contract, OpenAPI, data-model, and changelog documentation.** A repository search found no in-repository caller of `/memberships/checkout` that needs key migration.
- [ ] **Step 4: Run**:
  `node --test test/integration/membership-checkout-attempts.integration.test.js` (requires dedicated PostgreSQL test DB)
  `npm run test:migrations:fresh` (requires dedicated PostgreSQL test DB)
  `node scripts/verify.js`
  Expected: database-backed concurrency and fresh/idempotent migration checks must pass before Task 6; repository verification is run independently. Local integration execution skipped because no dedicated database URL or integration flag is configured; repository verification passed (243 required paths, 356 JavaScript files).
- [ ] **Step 5: Commit**:
  `git add test/integration/membership-checkout-attempts.integration.test.js docs/API-CONTRACTS.md openapi.yaml docs/DATA-MODEL.md CHANGELOG.md docs/superpowers/plans/2026-12-13-membership-checkout-attempts.md && git commit -m "test(billing): add membership checkout concurrency coverage"`
### Task 5: PostgreSQL concurrency, API documentation, and evidence

**Files:**
- Create: `test/integration/membership-checkout-attempts.integration.test.js`
- Modify: `docs/API-CONTRACTS.md`
- Modify: `openapi.yaml`
- Modify: `docs/DATA-MODEL.md`
- Modify: `CHANGELOG.md`
- Modify: generated tenant-isolation inventory only through its repository generator, if the new table changes the generated inventory.

**Interfaces:**
- Integration coverage proves same-key concurrent POSTs converge to one attempt and one Stripe key; distinct keys serialize and are rejected while an active membership or unresolved attempt exists; different sites/users remain isolated.
- OpenAPI documents the required `Idempotency-Key` header and 201/200/202/409 behavior. No polling/status endpoint is added.
- Documentation records the breaking required-header contract, same-key POST retry behavior, one-time/recurring semantics, and indefinite replay pending a separately approved retention policy.

- [x] **Step 1: Write PostgreSQL concurrency and tenant-scope integration coverage** in test/integration/membership-checkout-attempts.integration.test.js: simultaneous same-key requests, distinct-key serialization, stable Stripe key/metadata, and key scope across site/plan.
- [x] **Step 2: Execute the PostgreSQL integration test against a dedicated disposable test database.** PASS on 13 December 2026: the dedicated loopback-only PostgreSQL 18 test database ran the membership checkout concurrency/tenant-scope integration test (1/1 passed). The fixture grants the test user site-owner membership on both test sites; no production database was used.
- [x] **Step 3: Update API contract, OpenAPI, data-model, and changelog documentation.** A repository search found no in-repository caller of /memberships/checkout that needs key migration.
- [x] **Step 4: Run**:
  `node --test test/integration/membership-checkout-attempts.integration.test.js`
  `npm run test:migrations:fresh`
  `node scripts/verify.js`
  Expected and observed: PostgreSQL concurrency integration PASS (1/1); fresh/idempotent migrations PASS (23/23 applied, 23/23 skipped on the second pass; disposable database dropped); repository verification PASS (243 required paths, 356 JavaScript files syntax-checked). These database checks ran against the dedicated disposable local PostgreSQL 18 database on Node.js 26.12.1.
- [x] **Step 5: Commit** dcbc1d3 (test(billing): add membership checkout concurrency coverage).
  `git add test/integration/membership-checkout-attempts.integration.test.js docs/API-CONTRACTS.md openapi.yaml docs/DATA-MODEL.md CHANGELOG.md && git commit -m "test(billing): verify durable membership checkout recovery"`

### Task 6: Add the bounded membership Checkout deadline after durable recovery is proven

**Files:**
- Modify: `apps/api/src/commerce-routes.js`
- Modify: test/membership-checkout-route.test.js
- Regression: test/commerce-routes.test.js
- Regression: test/billing-webhook-tenant.test.js
- Regression: test/stripe-checkout.test.js

**Interfaces:**
- Membership Checkout calls the existing `createStripeCheckoutSession` with `timeoutMs: 10_000`.
- Timeout, connection interruption, or response-body interruption after dispatch preserves `outcome_unknown`; the same attempt and Stripe idempotency key are used on the next POST retry.
- A provider-confirmed terminal rejection may mark the attempt failed; an ambiguous outcome must never be marked failed or replaced by a new attempt.

- [x] **Step 1: Write failing timeout/recovery tests** for a never-resolving fetch, stalled response body, preserved attempt state, same-key retry, and stable Stripe key.
- [x] **Step 2: Run the focused timeout tests and verify they fail** before route timeout wiring.
- [x] **Step 3: Pass the existing validated 10-second timeout option** into membership Checkout and classify ambiguous provider outcomes without releasing or replacing the attempt.
- [x] **Step 4: Run** the membership route timeout tests, Stripe provider tests, commerce route tests, and billing webhook tenant regression tests.
  Commands: node --test test/membership-checkout-route.test.js test/commerce-routes.test.js test/stripe-checkout.test.js; node --test test/stripe-checkout.test.js test/commerce-routes.test.js test/billing-webhook-tenant.test.js. Expected and observed: timeout, ambiguous-outcome recovery, stable idempotency, and existing Stripe/commerce/webhook regressions PASS.
- [x] **Step 5: Commit** the reviewed membership checkout timeout implementation, recovery tests, PostgreSQL fixture correction, updated validation evidence, generated tenant-isolation inventory, and this plan.
  `git add apps/api/src/commerce-routes.js test/commerce-routes.test.js test/stripe-checkout.test.js && git commit -m "fix(billing): bound durable membership checkout requests"`

---

## Final verification and review

- [x] Exact Node.js 26.15.0 Windows x64 archive SHA-256 verified against the official distribution manifest and expected digest.
- [x] `node scripts/verify.js`: passed — 246 required paths and 358 JavaScript files syntax-checked.
- [x] Full serial suite on Node.js 26.15.0: 1,352 tests; 1,349 passed, 0 failed, 3 platform-specific skips.
- [x] PostgreSQL membership concurrency/crash-recovery integration: 1/1 passed; fresh migrations: 23/23 applied and 23/23 skipped on repeat; disposable database dropped.
- [x] Focused browser E2E: 5/5 passed. Four multi-node collaboration tests remain blocked pending local Redis configuration.
- [x] `git diff --check origin/main...HEAD`: passed.
- [x] Feature branch pushed and draft PR #494 opened against main; PR body references #486 without closing the separate Stripe lifecycle gate.
- [x] Exact-head hosted CI run #49195457995 passed on commit `1e45d73fc484ae2cc4fd1b3f0d84e53e2c54d53a`: Node.js 26.15.0 unit/security/dependency checks, CodeQL, browser/accessibility, PostgreSQL/Memgraph integration, and evidence consolidation succeeded. PR-event SAST diagnostics and supply-chain attestation were skipped by policy.
- [x] Stripe API v1 idempotency-retention boundary reviewed against the official provider contract: automatic retries of ambiguous dispatches stop after a conservative 23-hour window, evaluated with PostgreSQL `clock_timestamp()` to avoid multi-node clock skew; stale `outcome_unknown` and expired `dispatching` attempts return a reconciliation-required 409 without another provider request. Regression tests cover a 22-hour retry, a 24-hour unknown outcome, and an expired lease beyond the safe window.
- [x] Hosted live PostgreSQL/Memgraph integration passed 274/274 with zero failures/skips; 23/23 migrations applied and 23/23 skipped on repeat; Redis outage/recovery, Memgraph outage/replay, graph rebuild, and PostgreSQL-backed multi-node collaboration passed.
- [ ] Formal Stripe test-mode lifecycle evidence remains MISSING_EVIDENCE; issue #18 is CLOSED as not planned. Reopen/create an approved test-mode scope and dedicated account before execution. No live Stripe credentials or calls were used.
- [ ] Audited operator reconciliation for ambiguous attempts beyond the Stripe replay window is a separate follow-up under issue #495; no direct SQL repair or automatic replacement Checkout Session is supported.
- [ ] Independent tenant/security review, reviewed dependency/license evidence, provider acceptance, load/backup/restore, observability, and operations approval remain release gates (14 evidence gates are still missing).
- PR #494 is ready for maintainer review. Do not merge until the required review and branch-protection checks pass; production remains NOT_PRODUCTION_CERTIFIED / NO-GO.
