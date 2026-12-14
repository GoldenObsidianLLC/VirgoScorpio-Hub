'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { handleCommerceRoute } = require('../apps/api/src/commerce-routes');
const {
  buildMembershipCheckoutSnapshot,
  digestMembershipCheckoutKey,
  fingerprintMembershipCheckoutSnapshot,
} = require('../packages/billing/src/membership-checkout-attempts');

const SITE_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PLAN_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const KEY = 'membership-key-001';
const REQUEST_ID = 'req-membership-checkout-test';

const PLAN = {
  id: PLAN_ID,
  site_id: SITE_ID,
  name: 'Premium Membership',
  description: 'Access to premium content',
  price_minor: 1299,
  currency: 'USD',
  interval_unit: 'month',
  interval_count: 3,
  active: true,
};

function fail(statusCode, code, message, details) {
  const error = new Error(message);
  error.statusCode = statusCode;
  error.code = code;
  error.details = details;
  return error;
}

function createContext({ pool, key = KEY, body = { planId: PLAN_ID }, actor = { id: USER_ID, email: 'buyer@example.test' } } = {}) {
  const res = { statusCode: 0, payload: null, headers: {}, setHeader(name, value) { this.headers[name] = value; } };
  const events = [];
  const headers = {};
  if (typeof key === 'string') headers['idempotency-key'] = key;

  return {
    req: { method: 'POST', headers, socket: { remoteAddress: '127.0.0.1' } },
    res,
    url: new URL(`http://localhost/api/v1/sites/${SITE_ID}/memberships/checkout`),
    actor: { user: actor },
    requestId: REQUEST_ID,
    localPool: pool,
    env: {
      STRIPE_SECRET_KEY: 'sk_test_membership_checkout_fixture',
      STRIPE_CHECKOUT_SUCCESS_URL: 'https://example.test/membership/success',
      STRIPE_CHECKOUT_CANCEL_URL: 'https://example.test/membership/cancel',
    },
    identity: null,
    maxBody: 1_000_000,
    async siteIdFor(input) {
      events.push({ type: 'site', siteId: input.routeSiteId });
      return input.routeSiteId;
    },
    async requireCapability() {},
    async readJson() {
      events.push({ type: 'readJson' });
      return body;
    },
    sendJson(response, statusCode, payload) {
      response.statusCode = statusCode;
      response.payload = payload;
      events.push({ type: 'sendJson', statusCode });
      return true;
    },
    fail,
    events,
  };
}

function createPool({ plan = PLAN, attempts = [], memberships = [] } = {}) {
  const state = {
    plan,
    attempts: attempts.map(row => ({ ...row })),
    memberships: memberships.map(row => ({ ...row })),
    queries: [],
    stripeCalls: [],
  };

  const pool = {
    async connect() {
      return {
        async query(sql, values = []) {
          state.queries.push({ sql, values });
          const normalized = sql.trim();

          if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(normalized)) return { rows: [] };
          if (sql.includes('pg_advisory_xact_lock')) return { rows: [] };

          if (sql.includes('FROM membership_checkout_attempts') && sql.includes('client_key_digest')) {
            const [siteId, userId, planId, digest, windowHours] = values;
            const replayWindowMs = Number(windowHours) * 60 * 60 * 1000;
            return {
              rows: state.attempts.filter(row =>
                row.site_id === siteId
                && row.user_id === userId
                && row.plan_id === planId
                && row.client_key_digest === digest
              ).map(row => {
                const startedAt = row.dispatch_started_at instanceof Date
                  ? row.dispatch_started_at.getTime()
                  : Date.parse(row.dispatch_started_at || '');
                const now = Date.now();
                return {
                  ...row,
                  stripe_idempotency_replay_safe: Number.isFinite(startedAt)
                    && now >= startedAt
                    && now - startedAt < replayWindowMs,
                };
              }),
            };
          }

          if (sql.includes('FROM membership_plans')) {
            return {
              rows: state.plan && state.plan.site_id === values[0] && state.plan.id === values[1] && state.plan.active
                ? [{ ...state.plan }]
                : [],
            };
          }

          if (sql.includes('FROM paid_memberships') && sql.includes("status='active'")) {
            const [siteId, userId, planId] = values;
            return {
              rows: state.memberships.filter(row =>
                row.site_id === siteId
                && row.user_id === userId
                && row.plan_id === planId
                && row.status === 'active'
              ).map(row => ({ id: row.id })),
            };
          }

          if (sql.includes('FROM membership_checkout_attempts') && sql.includes('status IN')) {
            const [siteId, userId, planId] = values;
            const unresolved = new Set(['prepared', 'dispatching', 'outcome_unknown', 'session_created']);
            return {
              rows: state.attempts.filter(row =>
                row.site_id === siteId
                && row.user_id === userId
                && row.plan_id === planId
                && unresolved.has(row.status)
              ).map(row => ({ id: row.id, status: row.status })),
            };
          }

          if (sql.includes('INSERT INTO membership_checkout_attempts')) {
            const [id, siteId, userId, planId, digest, fingerprint, stripeIdempotencyKey, snapshotJson] = values;
            const row = {
              id,
              site_id: siteId,
              user_id: userId,
              plan_id: planId,
              client_key_digest: digest,
              request_fingerprint: fingerprint,
              stripe_idempotency_key: stripeIdempotencyKey,
              status: 'prepared',
              plan_snapshot: JSON.parse(snapshotJson),
              stripe_checkout_session_id: null,
              stripe_customer_id: null,
              stripe_subscription_id: null,
              checkout_url: null,
              dispatch_lease_token: null,
              dispatch_lease_until: null,
              dispatch_started_at: null,
            };
            state.attempts.push(row);
            return { rows: [{ ...row }] };
          }

          if (sql.includes('UPDATE membership_checkout_attempts') && sql.includes("SET status='dispatching'")) {
            const [siteId, attemptId, leaseToken, leaseSeconds] = values;
            const row = state.attempts.find(item => item.site_id === siteId && item.id === attemptId);
            if (!row) return { rows: [] };
            const reclaimable = ['prepared', 'outcome_unknown'].includes(row.status)
              || (row.status === 'dispatching' && row.dispatch_lease_until <= Date.now());
            if (!reclaimable) return { rows: [] };
            row.status = 'dispatching';
            row.dispatch_lease_token = leaseToken;
            row.dispatch_lease_until = Date.now() + leaseSeconds * 1000;
            row.dispatch_started_at = row.dispatch_started_at || new Date();
            return { rows: [{ ...row }] };
          }

          if (sql.includes('FROM membership_checkout_attempts') && sql.includes('id=$2') && sql.includes('FOR UPDATE')) {
            const [siteId, attemptId] = values;
            const row = state.attempts.find(item => item.site_id === siteId && item.id === attemptId);
            return { rows: row ? [{ ...row }] : [] };
          }

          if (sql.includes('UPDATE membership_checkout_attempts') && sql.includes("SET status='session_created'")) {
            const [siteId, attemptId, sessionId, customerId, subscriptionId, checkoutUrl, providerExpiresAt, leaseToken] = values;
            const row = state.attempts.find(item => item.site_id === siteId && item.id === attemptId);
            if (!row || row.status !== 'dispatching' || row.dispatch_lease_token !== leaseToken) return { rows: [] };
            Object.assign(row, {
              status: 'session_created',
              stripe_checkout_session_id: sessionId,
              stripe_customer_id: customerId,
              stripe_subscription_id: subscriptionId,
              checkout_url: checkoutUrl,
              provider_expires_at: providerExpiresAt,
              dispatch_lease_token: null,
              dispatch_lease_until: null,
            });
            return { rows: [{ ...row }] };
          }

          if (sql.includes('INSERT INTO paid_memberships')) {
            const [siteId, userId, planId, customerId, subscriptionId, attemptId] = values;
            let row = state.memberships.find(item => item.checkout_attempt_id === attemptId);
            if (!row) {
              row = {
                id: randomUUID(),
                site_id: siteId,
                user_id: userId,
                plan_id: planId,
                status: 'pending',
                provider: 'stripe',
                provider_customer_id: customerId,
                provider_subscription_id: subscriptionId,
                checkout_attempt_id: attemptId,
              };
              state.memberships.push(row);
            }
            return { rows: [{ ...row }] };
          }

          if (sql.includes('UPDATE paid_memberships') && sql.includes("SET status='expired'")) {
            const [siteId, userId, planId, attemptId] = values;
            const row = state.memberships.find(item =>
              item.site_id === siteId && item.user_id === userId
              && item.plan_id === planId && item.checkout_attempt_id === attemptId
            );
            if (row && row.status === 'pending') row.status = 'expired';
            return { rows: row ? [{ id: row.id }] : [] };
          }

          if (sql.includes('UPDATE membership_checkout_attempts') && sql.includes('SET status=$4')) {
            const [siteId, attemptId, leaseToken, nextStatus, errorCode] = values;
            const row = state.attempts.find(item => item.site_id === siteId && item.id === attemptId);
            const updated = Boolean(row && row.status === 'dispatching' && row.dispatch_lease_token === leaseToken);
            if (updated) {
              Object.assign(row, {
                status: nextStatus,
                dispatch_lease_token: null,
                dispatch_lease_until: null,
                dispatch_started_at: nextStatus === 'prepared' ? null : row.dispatch_started_at,
                last_error_code: errorCode,
              });
            }
            return { rows: updated ? [{ ...row }] : [] };
          }

          if (sql.includes("SET status='outcome_unknown'") && sql.includes("stripe_idempotency_window_elapsed")) {
            const [siteId, attemptId] = values;
            const row = state.attempts.find(item => item.site_id === siteId && item.id === attemptId);
            if (!row || !['dispatching', 'outcome_unknown'].includes(row.status)) return { rows: [] };
            Object.assign(row, {
              status: 'outcome_unknown',
              dispatch_lease_token: null,
              dispatch_lease_until: null,
              last_error_code: 'stripe_idempotency_window_elapsed',
            });
            return { rows: [{ ...row }] };
          }

          if (sql.includes('UPDATE membership_checkout_attempts')) {
            return { rows: [] };
          }

          throw new Error('Unexpected membership checkout query: ' + sql);
        },
        release() {},
      };
    },
  };

  return { pool, state };
}

function blockStripeCheckout(t) {
  const originalFetch = global.fetch;
  global.fetch = async () => { throw new Error('Unexpected Stripe call in a negative membership checkout test'); };
  t.after(() => { global.fetch = originalFetch; });
}

function mockStripeCheckout(t, state, session = {}) {
  const originalFetch = global.fetch;
  global.fetch = async (url, options) => {
    state.stripeCalls.push({ url: String(url), options });
    assert.equal(state.attempts.length, 1, 'attempt must be durable before Stripe dispatch');
    assert.equal(state.attempts[0].status, 'dispatching');
    const { beforeResponse, ...responseSession } = session;
    if (typeof beforeResponse === 'function') beforeResponse();
    return {
      ok: true,
      status: 200,
      async text() {
        return JSON.stringify({
          id: 'cs_test_membership_attempt',
          url: 'https://checkout.stripe.com/c/pay/cs_test_membership_attempt',
          mode: 'subscription',
          status: 'open',
          customer: 'cus_test_membership',
          subscription: 'sub_test_membership',
          ...responseSession,
        });
      },
    };
  };
  t.after(() => { global.fetch = originalFetch; });
}

function makeAttempt({
  key = KEY,
  status = 'session_created',
  leaseUntil = null,
  dispatchStartedAt = ['dispatching', 'outcome_unknown'].includes(status) ? new Date() : null,
  snapshot = buildMembershipCheckoutSnapshot(PLAN),
  requestFingerprint = fingerprintMembershipCheckoutSnapshot(snapshot),
} = {}) {
  const id = '11111111-1111-4111-8111-111111111113';
  return {
    id,
    site_id: SITE_ID,
    user_id: USER_ID,
    plan_id: PLAN_ID,
    client_key_digest: digestMembershipCheckoutKey(key),
    request_fingerprint: requestFingerprint,
    stripe_idempotency_key: `vsh_mem_${id}`,
    status,
    plan_snapshot: snapshot,
    stripe_checkout_session_id: status === 'session_created' ? 'cs_test_existing_membership' : null,
    stripe_customer_id: status === 'session_created' ? 'cus_test_existing_membership' : null,
    stripe_subscription_id: status === 'session_created' ? 'sub_test_existing_membership' : null,
    checkout_url: status === 'session_created' ? 'https://checkout.stripe.com/c/pay/existing' : null,
    dispatch_lease_token: status === 'dispatching' ? 'existing-dispatch-lease' : null,
    dispatch_lease_until: status === 'dispatching' ? leaseUntil : null,
    dispatch_started_at: dispatchStartedAt,
  };
}

test('membership checkout requires a caller-supplied bounded Idempotency-Key header', async t => {
  const { pool, state } = createPool();
  blockStripeCheckout(t);
  const ctx = createContext({ pool, key: null, body: { planId: PLAN_ID, idempotencyKey: KEY } });

  await assert.rejects(
    handleCommerceRoute(ctx),
    error => error.code === 'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_IDEMPOTENCY_KEY'
      && error.statusCode === 400,
  );
  assert.equal(state.queries.length, 0);
});

test('membership checkout creates a durable attempt before Stripe and links the pending membership', async t => {
  const { pool, state } = createPool();
  mockStripeCheckout(t, state);
  const ctx = createContext({ pool });

  assert.equal(await handleCommerceRoute(ctx), true);
  assert.equal(ctx.res.statusCode, 201);
  assert.equal(ctx.res.payload.status, 'session_created');
  assert.equal(ctx.res.payload.attemptId, state.attempts[0].id);
  assert.equal(ctx.res.payload.checkoutUrl, 'https://checkout.stripe.com/c/pay/cs_test_membership_attempt');
  assert.equal(state.attempts.length, 1);
  assert.equal(state.attempts[0].status, 'session_created');
  assert.equal(state.attempts[0].stripe_idempotency_key, `vsh_mem_${state.attempts[0].id}`);
  assert.equal(state.memberships.length, 1);
  assert.equal(state.memberships[0].status, 'pending');
  assert.equal(state.memberships[0].checkout_attempt_id, state.attempts[0].id);

  const stripeCall = state.stripeCalls[0];
  assert.equal(stripeCall.url, 'https://api.stripe.com/v1/checkout/sessions');
  assert.equal(stripeCall.options.redirect, 'error');
  assert.equal(stripeCall.options.headers['idempotency-key'], `vsh_mem_${state.attempts[0].id}`);
  const form = new URLSearchParams(stripeCall.options.body);
  assert.equal(form.get('metadata[checkout_attempt_id]'), state.attempts[0].id);
  assert.equal(form.get('metadata[site_id]'), SITE_ID);
  assert.equal(form.get('subscription_data[metadata][checkout_attempt_id]'), state.attempts[0].id);
});

test('a webhook that completes the attempt before Stripe returns is never regressed by the HTTP response', async t => {
  const { pool, state } = createPool();
  mockStripeCheckout(t, state, {
    beforeResponse() {
      const attempt = state.attempts[0];
      Object.assign(attempt, {
        status: 'completed',
        stripe_checkout_session_id: 'cs_test_membership_attempt',
        stripe_customer_id: 'cus_test_membership',
        stripe_subscription_id: 'sub_test_membership',
        dispatch_lease_token: null,
        dispatch_lease_until: null,
      });
      state.memberships.push({
        id: 'membership-from-webhook',
        site_id: SITE_ID,
        user_id: USER_ID,
        plan_id: PLAN_ID,
        status: 'active',
        provider: 'stripe',
        checkout_attempt_id: attempt.id,
      });
    },
  });
  const ctx = createContext({ pool });

  await handleCommerceRoute(ctx);

  assert.equal(ctx.res.statusCode, 200);
  assert.equal(ctx.res.payload.status, 'completed');
  assert.equal(ctx.res.payload.paymentComplete, true);
  assert.equal(state.attempts[0].status, 'completed');
  assert.equal(state.memberships.length, 1);
  assert.equal(state.memberships[0].status, 'active');
});

test('same-key membership checkout replay returns the saved session without another Stripe request', async t => {
  const { pool, state } = createPool();
  mockStripeCheckout(t, state);
  const first = createContext({ pool });
  await handleCommerceRoute(first);

  const second = createContext({ pool });
  await handleCommerceRoute(second);

  assert.equal(first.res.payload.attemptId, second.res.payload.attemptId);
  assert.equal(second.res.statusCode, 200);
  assert.equal(second.res.payload.status, 'session_created');
  assert.equal(second.res.payload.checkoutUrl, first.res.payload.checkoutUrl);
  assert.equal(state.attempts.length, 1);
  assert.equal(state.stripeCalls.length, 1);
  assert.equal(state.memberships.length, 1);
});

test('membership checkout rejects a distinct key while an active membership exists', async t => {
  blockStripeCheckout(t);
  const active = {
    id: 'membership-active-1',
    site_id: SITE_ID,
    user_id: USER_ID,
    plan_id: PLAN_ID,
    status: 'active',
  };
  const { pool, state } = createPool({ memberships: [active] });
  const ctx = createContext({ pool, key: 'membership-key-002' });

  await assert.rejects(
    handleCommerceRoute(ctx),
    error => error.code === 'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_ACTIVE'
      && error.statusCode === 409,
  );
  assert.equal(state.attempts.length, 0);
  assert.equal(state.stripeCalls.length, 0);
});

test('membership checkout rejects a distinct key while another unresolved attempt exists', async t => {
  blockStripeCheckout(t);
  const snapshot = buildMembershipCheckoutSnapshot(PLAN);
  const unresolved = {
    id: '11111111-1111-4111-8111-111111111112',
    site_id: SITE_ID,
    user_id: USER_ID,
    plan_id: PLAN_ID,
    client_key_digest: digestMembershipCheckoutKey('membership-key-previous'),
    request_fingerprint: fingerprintMembershipCheckoutSnapshot(snapshot),
    stripe_idempotency_key: 'vsh_mem_11111111-1111-4111-8111-111111111112',
    status: 'session_created',
    plan_snapshot: snapshot,
    checkout_url: 'https://checkout.stripe.com/c/pay/previous',
  };
  const { pool, state } = createPool({ attempts: [unresolved] });
  const ctx = createContext({ pool, key: 'membership-key-002' });

  await assert.rejects(
    handleCommerceRoute(ctx),
    error => error.code === 'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_ATTEMPT_EXISTS'
      && error.statusCode === 409,
  );
  assert.equal(state.attempts.length, 1);
  assert.equal(state.stripeCalls.length, 0);
});

test('membership checkout rejects malformed Idempotency-Key values before database access', async t => {
  blockStripeCheckout(t);
  const { pool, state } = createPool();
  const ctx = createContext({ pool, key: 'short' });

  await assert.rejects(
    handleCommerceRoute(ctx),
    error => error.code === 'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_IDEMPOTENCY_KEY'
      && error.statusCode === 400,
  );
  assert.equal(state.queries.length, 0);
});

test('same-key retry keeps the original immutable price snapshot after the plan changes', async t => {
  blockStripeCheckout(t);
  const attempt = makeAttempt();
  const changedPlan = { ...PLAN, price_minor: 9999, name: 'Renamed Premium Membership' };
  const { pool, state } = createPool({ plan: changedPlan, attempts: [attempt] });
  const ctx = createContext({ pool });

  await handleCommerceRoute(ctx);

  assert.equal(ctx.res.statusCode, 200);
  assert.equal(ctx.res.payload.attemptId, attempt.id);
  assert.equal(ctx.res.payload.checkoutUrl, attempt.checkout_url);
  assert.equal(state.stripeCalls.length, 0);
  assert.equal(state.queries.some(query => query.sql.includes('FROM membership_plans')), false);
});

test('same-key retry returns 202 while another request holds a live dispatch lease', async t => {
  blockStripeCheckout(t);
  const attempt = makeAttempt({ status: 'dispatching', leaseUntil: Date.now() + 60_000 });
  const { pool, state } = createPool({ attempts: [attempt] });
  const ctx = createContext({ pool });

  await handleCommerceRoute(ctx);

  assert.equal(ctx.res.statusCode, 202);
  assert.equal(ctx.res.payload.attemptId, attempt.id);
  assert.equal(ctx.res.payload.status, 'dispatching');
  assert.equal(ctx.res.payload.retryWithSameKey, true);
  assert.equal(ctx.res.payload.retryAfterSeconds, 2);
  assert.equal(ctx.res.headers['retry-after'], '2');
  assert.equal(state.stripeCalls.length, 0);
});

test('expired dispatch lease recovers the same attempt with the same Stripe idempotency key', async t => {
  const attempt = makeAttempt({ status: 'dispatching', leaseUntil: Date.now() - 1_000 });
  const { pool, state } = createPool({ attempts: [attempt] });
  mockStripeCheckout(t, state);
  const ctx = createContext({ pool });

  await handleCommerceRoute(ctx);

  assert.equal(ctx.res.statusCode, 200);
  assert.equal(ctx.res.payload.attemptId, attempt.id);
  assert.equal(ctx.res.payload.status, 'session_created');
  assert.equal(state.attempts.length, 1);
  assert.equal(state.stripeCalls.length, 1);
  assert.equal(state.stripeCalls[0].options.headers['idempotency-key'], attempt.stripe_idempotency_key);
});

test('same-key replay fails closed when the stored request fingerprint contradicts its snapshot', async t => {
  blockStripeCheckout(t);
  const attempt = makeAttempt({ requestFingerprint: 'f'.repeat(64) });
  const { pool, state } = createPool({ attempts: [attempt] });
  const ctx = createContext({ pool });

  await assert.rejects(
    handleCommerceRoute(ctx),
    error => error.code === 'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_IDEMPOTENCY_CONFLICT'
      && error.statusCode === 409,
  );
  assert.equal(state.stripeCalls.length, 0);
});

test('one-time membership plans retain payment mode and omit subscription metadata', async t => {
  const oneTimePlan = { ...PLAN, interval_unit: 'one_time', interval_count: 1 };
  const { pool, state } = createPool({ plan: oneTimePlan });
  mockStripeCheckout(t, state, { mode: 'payment', subscription: null });
  const ctx = createContext({ pool });

  await handleCommerceRoute(ctx);

  const form = new URLSearchParams(state.stripeCalls[0].options.body);
  assert.equal(form.get('mode'), 'payment');
  assert.equal(form.get('metadata[checkout_attempt_id]'), state.attempts[0].id);
  assert.equal(form.has('subscription_data[metadata][checkout_attempt_id]'), false);
  assert.equal(state.memberships[0].provider_subscription_id, null);
});

test('ambiguous Stripe response retains the same attempt and Stripe key for same-key recovery', async t => {
  const { pool, state } = createPool();
  const originalFetch = global.fetch;
  global.fetch = async () => { throw new TypeError('socket reset after dispatch'); };
  const firstContext = createContext({ pool });
  try {
    await handleCommerceRoute(firstContext);
  } finally {
    global.fetch = originalFetch;
  }

  const attempt = state.attempts[0];
  assert.ok(attempt);
  assert.equal(firstContext.res.statusCode, 202);
  assert.equal(firstContext.res.payload.attemptId, attempt.id);
  assert.equal(firstContext.res.payload.status, 'outcome_unknown');
  assert.equal(firstContext.res.payload.retryWithSameKey, true);
  assert.equal(firstContext.res.payload.retryAfterSeconds, 2);
  assert.equal(firstContext.res.headers['retry-after'], '2');
  assert.equal(attempt.status, 'outcome_unknown');
  const stableStripeKey = attempt.stripe_idempotency_key;

  mockStripeCheckout(t, state);
  const retryContext = createContext({ pool });
  await handleCommerceRoute(retryContext);

  assert.equal(retryContext.res.statusCode, 200);
  assert.equal(retryContext.res.payload.attemptId, attempt.id);
  assert.equal(retryContext.res.payload.status, 'session_created');
  assert.equal(state.attempts.length, 1);
  assert.equal(state.stripeCalls[0].options.headers['idempotency-key'], stableStripeKey);
});


test('ambiguous membership checkout remains retryable within the conservative Stripe idempotency window', async t => {
  const attempt = makeAttempt({
    status: 'outcome_unknown',
    dispatchStartedAt: new Date(Date.now() - 22 * 60 * 60 * 1000),
  });
  const { pool, state } = createPool({ attempts: [attempt] });
  mockStripeCheckout(t, state);
  const ctx = createContext({ pool });

  await handleCommerceRoute(ctx);

  assert.equal(ctx.res.statusCode, 200);
  assert.equal(ctx.res.payload.status, 'session_created');
  assert.equal(state.stripeCalls.length, 1);
  assert.equal(state.stripeCalls[0].options.headers['idempotency-key'], attempt.stripe_idempotency_key);
});

test('ambiguous membership checkout fails closed after the Stripe idempotency replay window', async t => {
  const attempt = makeAttempt({
    status: 'outcome_unknown',
    dispatchStartedAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
  });
  const { pool, state } = createPool({ attempts: [attempt] });
  mockStripeCheckout(t, state);
  const ctx = createContext({ pool });

  await assert.rejects(
    handleCommerceRoute(ctx),
    error => error.code === 'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_REQUIRED'
      && error.statusCode === 409
      && error.details.manualReconciliationRequired === true
      && error.details.retryWithSameKey === false,
  );

  assert.equal(state.stripeCalls.length, 0);
  assert.equal(state.attempts[0].status, 'outcome_unknown');
  assert.equal(state.attempts[0].last_error_code, 'stripe_idempotency_window_elapsed');
});

test('expired dispatch lease outside the Stripe idempotency replay window is not reclaimed', async t => {
  const attempt = makeAttempt({
    status: 'dispatching',
    leaseUntil: Date.now() - 1_000,
    dispatchStartedAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
  });
  const { pool, state } = createPool({ attempts: [attempt] });
  mockStripeCheckout(t, state);
  const ctx = createContext({ pool });

  await assert.rejects(
    handleCommerceRoute(ctx),
    error => error.code === 'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_REQUIRED'
      && error.statusCode === 409,
  );

  assert.equal(state.stripeCalls.length, 0);
  assert.equal(state.attempts[0].status, 'outcome_unknown');
  assert.equal(state.attempts[0].dispatch_lease_token, null);
  assert.equal(state.attempts[0].dispatch_lease_until, null);
});

function useShortStripeTimeout(t) {
  const originalTimeout = AbortSignal.timeout;
  const requestedTimeouts = [];
  // AbortSignal.timeout uses an unreferenced timer. Keep the event loop alive
  // while fake fetch implementations wait for its abort event.
  const keepAlive = setTimeout(() => {}, 50);
  AbortSignal.timeout = timeoutMs => {
    requestedTimeouts.push(timeoutMs);
    return originalTimeout.call(AbortSignal, 5);
  };
  t.after(() => {
    AbortSignal.timeout = originalTimeout;
    clearTimeout(keepAlive);
  });
  return requestedTimeouts;
}

test('membership Checkout request timeout preserves the attempt and recovers with the same Stripe key', async t => {
  const { pool, state } = createPool();
  const originalFetch = global.fetch;
  const requestedTimeouts = useShortStripeTimeout(t);
  global.fetch = async (url, options) => {
    state.stripeCalls.push({ url: String(url), options });
    if (!options?.signal) throw new Error('Expected a bounded Stripe request signal.');
    return new Promise((resolve, reject) => {
      const abort = () => reject(options.signal.reason || new Error('request aborted'));
      if (options.signal.aborted) abort();
      else options.signal.addEventListener('abort', abort, { once: true });
    });
  };

  const firstContext = createContext({ pool });
  try {
    await handleCommerceRoute(firstContext);
  } finally {
    global.fetch = originalFetch;
  }

  const attempt = state.attempts[0];
  assert.ok(attempt);
  assert.deepEqual(requestedTimeouts, [10_000]);
  assert.equal(firstContext.res.statusCode, 202);
  assert.equal(firstContext.res.payload.status, 'outcome_unknown');
  assert.equal(attempt.status, 'outcome_unknown');
  const stableStripeKey = attempt.stripe_idempotency_key;

  mockStripeCheckout(t, state);
  const retryContext = createContext({ pool });
  await handleCommerceRoute(retryContext);

  assert.equal(retryContext.res.statusCode, 200);
  assert.equal(retryContext.res.payload.attemptId, attempt.id);
  assert.equal(retryContext.res.payload.status, 'session_created');
  assert.equal(state.attempts.length, 1);
  assert.equal(state.stripeCalls.length, 2);
  assert.deepEqual(
    state.stripeCalls.map(call => call.options.headers['idempotency-key']),
    [stableStripeKey, stableStripeKey],
  );
});

test('membership Checkout response-body timeout preserves the attempt and recovers with the same Stripe key', async t => {
  const { pool, state } = createPool();
  const originalFetch = global.fetch;
  const requestedTimeouts = useShortStripeTimeout(t);
  global.fetch = async (url, options) => {
    state.stripeCalls.push({ url: String(url), options });
    if (!options?.signal) throw new Error('Expected a bounded Stripe response signal.');
    return {
      ok: true,
      status: 200,
      async text() {
        return new Promise((resolve, reject) => {
          const abort = () => reject(options.signal.reason || new Error('response body aborted'));
          if (options.signal.aborted) abort();
          else options.signal.addEventListener('abort', abort, { once: true });
        });
      },
    };
  };

  const firstContext = createContext({ pool });
  try {
    await handleCommerceRoute(firstContext);
  } finally {
    global.fetch = originalFetch;
  }

  const attempt = state.attempts[0];
  assert.ok(attempt);
  assert.deepEqual(requestedTimeouts, [10_000]);
  assert.equal(firstContext.res.statusCode, 202);
  assert.equal(firstContext.res.payload.status, 'outcome_unknown');
  assert.equal(attempt.status, 'outcome_unknown');
  const stableStripeKey = attempt.stripe_idempotency_key;

  mockStripeCheckout(t, state);
  const retryContext = createContext({ pool });
  await handleCommerceRoute(retryContext);

  assert.equal(retryContext.res.statusCode, 200);
  assert.equal(retryContext.res.payload.attemptId, attempt.id);
  assert.equal(retryContext.res.payload.status, 'session_created');
  assert.equal(state.attempts.length, 1);
  assert.equal(state.stripeCalls.length, 2);
  assert.deepEqual(
    state.stripeCalls.map(call => call.options.headers['idempotency-key']),
    [stableStripeKey, stableStripeKey],
  );
});

test('provider-confirmed checkout rejection closes the attempt and expires its pending membership row', async t => {
  const { pool, state } = createPool();
  const originalFetch = global.fetch;
  global.fetch = async () => {
    // Model a subscription webhook creating a linked pending row before the
    // Checkout request returns a provider-confirmed rejection.
    state.memberships.push({
      id: 'membership-from-webhook',
      site_id: SITE_ID,
      user_id: USER_ID,
      plan_id: PLAN_ID,
      status: 'pending',
      provider: 'stripe',
      checkout_attempt_id: state.attempts[0].id,
    });
    return {
      ok: false,
      status: 400,
      async text() { return JSON.stringify({ error: { message: 'invalid provider request' } }); },
    };
  };
  try {
    await assert.rejects(
      handleCommerceRoute(createContext({ pool })),
      error => error.code === 'ERR_VIRGOSCORPIO_HUB_BILLING_PROVIDER'
        && error.statusCode === 502
        && error.details.status === 'failed',
    );
  } finally {
    global.fetch = originalFetch;
  }

  assert.equal(state.attempts[0].status, 'failed');
  assert.equal(state.memberships.length, 1);
  assert.equal(state.memberships[0].status, 'expired');
});

test('completed same-key membership attempts replay payment completion without dispatch', async t => {
  blockStripeCheckout(t);
  const attempt = makeAttempt({ status: 'completed' });
  const activeMembership = {
    id: 'membership-completed-1',
    site_id: SITE_ID,
    user_id: USER_ID,
    plan_id: PLAN_ID,
    status: 'active',
    checkout_attempt_id: attempt.id,
  };
  const { pool, state } = createPool({ attempts: [attempt], memberships: [activeMembership] });
  const ctx = createContext({ pool });

  await handleCommerceRoute(ctx);

  assert.equal(ctx.res.statusCode, 200);
  assert.equal(ctx.res.payload.status, 'completed');
  assert.equal(ctx.res.payload.paymentComplete, true);
  assert.equal(ctx.res.payload.checkoutUrl, null);
  assert.equal(state.stripeCalls.length, 0);
});
