'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const {
  attachMembershipCheckoutSession,
  reconcileMembershipCheckoutSuccess,
  reconcileMembershipCheckoutFailure,
  reconcileMembershipSubscription,
} = require('../packages/billing/src/membership-webhooks');

const SITE_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PLAN_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const ATTEMPT_ID = '11111111-1111-4111-8111-111111111113';
const SESSION_ID = 'cs_test_membership_attempt';
const SUBSCRIPTION_ID = 'sub_testmembershipattempt';

function metadata(overrides = {}) {
  return {
    purchase_type: 'membership',
    site_id: SITE_ID,
    user_id: USER_ID,
    membership_plan_id: PLAN_ID,
    checkout_attempt_id: ATTEMPT_ID,
    ...overrides,
  };
}

function fail(statusCode, code, message, details) {
  const error = new Error(message);
  error.statusCode = statusCode;
  error.code = code;
  error.details = details;
  return error;
}

function createAttempt(status = 'dispatching', overrides = {}) {
  return {
    id: ATTEMPT_ID,
    site_id: SITE_ID,
    user_id: USER_ID,
    plan_id: PLAN_ID,
    status,
    plan_snapshot: {
      planId: PLAN_ID,
      name: 'Premium Membership',
      description: 'Access to premium content',
      priceMinor: 1299,
      currency: 'USD',
      intervalUnit: 'month',
      intervalCount: 1,
      mode: 'subscription',
    },
    stripe_checkout_session_id: null,
    stripe_customer_id: null,
    stripe_subscription_id: null,
    checkout_url: null,
    dispatch_lease_token: 'dispatch-lease',
    dispatch_lease_until: new Date(Date.now() + 30_000),
    ...overrides,
  };
}

function createClient({ attempt = createAttempt(), memberships = [], legacyRows = [], currentSubscription = null } = {}) {
  const state = {
    attempt: attempt ? { ...attempt } : null,
    memberships: memberships.map(row => ({ ...row })),
    legacyRows: legacyRows.map(row => ({ ...row })),
    currentSubscription,
    queries: [],
    providerCalls: [],
  };

  const client = {
    async query(sql, params = []) {
      state.queries.push({ sql, params });
      if (sql.includes('pg_advisory_xact_lock')) return { rows: [] };

      if (sql.includes('FROM membership_checkout_attempts')) {
        const [attemptId, siteId, userId, planId] = params;
        const row = state.attempt;
        return {
          rows: row && row.id === attemptId && row.site_id === siteId
            && row.user_id === userId && row.plan_id === planId
            ? [{ ...row }]
            : [],
        };
      }

      if (sql.includes('UPDATE membership_checkout_attempts') && sql.includes("SET status='session_created'")) {
        const [attemptId, siteId, userId, planId, sessionId, customerId, subscriptionId, checkoutUrl, expiresAt] = params;
        const row = state.attempt;
        const matches = row && row.id === attemptId && row.site_id === siteId
          && row.user_id === userId && row.plan_id === planId
          && ['prepared', 'dispatching', 'outcome_unknown', 'session_created'].includes(row.status)
          && (!row.stripe_checkout_session_id || row.stripe_checkout_session_id === sessionId)
          && (!row.stripe_customer_id || !customerId || row.stripe_customer_id === customerId)
          && (!row.stripe_subscription_id || !subscriptionId || row.stripe_subscription_id === subscriptionId);
        if (!matches) return { rows: [] };
        Object.assign(row, {
          status: 'session_created',
          stripe_checkout_session_id: sessionId,
          stripe_customer_id: customerId || row.stripe_customer_id,
          stripe_subscription_id: subscriptionId || row.stripe_subscription_id,
          checkout_url: checkoutUrl || row.checkout_url,
          provider_expires_at: expiresAt,
          dispatch_lease_token: null,
          dispatch_lease_until: null,
        });
        return { rows: [{ id: row.id, status: row.status }] };
      }

      if (sql.includes('UPDATE membership_checkout_attempts') && sql.includes("SET status='completed'")) {
        const [attemptId, siteId, userId, planId, sessionId, customerId, subscriptionId, checkoutUrl, expiresAt] = params;
        const row = state.attempt;
        const matches = row && row.id === attemptId && row.site_id === siteId
          && row.user_id === userId && row.plan_id === planId
          && !['expired', 'failed'].includes(row.status)
          && (!row.stripe_checkout_session_id || row.stripe_checkout_session_id === sessionId)
          && (!row.stripe_subscription_id || !subscriptionId || row.stripe_subscription_id === subscriptionId);
        if (!matches) return { rows: [] };
        Object.assign(row, {
          status: 'completed',
          stripe_checkout_session_id: sessionId,
          stripe_customer_id: customerId || row.stripe_customer_id,
          stripe_subscription_id: subscriptionId || row.stripe_subscription_id,
          checkout_url: checkoutUrl || row.checkout_url,
          provider_expires_at: expiresAt,
          dispatch_lease_token: null,
          dispatch_lease_until: null,
        });
        return { rows: [{ id: row.id, status: row.status }] };
      }

      if (sql.includes('UPDATE membership_checkout_attempts') && sql.includes('SET status=$8')) {
        const [attemptId, siteId, userId, planId, sessionId, customerId, subscriptionId, nextStatus, errorCode] = params;
        const row = state.attempt;
        if (!row || row.id !== attemptId || row.site_id !== siteId || row.user_id !== userId || row.plan_id !== planId) return { rows: [] };
        if (row.status === 'completed' || row.status === 'expired' || row.status === 'failed') return { rows: [] };
        if (row.stripe_checkout_session_id && row.stripe_checkout_session_id !== sessionId) return { rows: [] };
        Object.assign(row, {
          status: nextStatus,
          stripe_checkout_session_id: sessionId,
          stripe_customer_id: customerId || row.stripe_customer_id,
          stripe_subscription_id: subscriptionId || row.stripe_subscription_id,
          dispatch_lease_token: null,
          dispatch_lease_until: null,
          last_error_code: errorCode,
        });
        return { rows: [{ id: row.id, status: row.status }] };
      }

      if (sql.includes('UPDATE membership_checkout_attempts') && sql.includes('stripe_subscription_id=COALESCE')) {
        const [attemptId, siteId, userId, planId, subscriptionId, customerId] = params;
        const row = state.attempt;
        if (!row || row.id !== attemptId || row.site_id !== siteId || row.user_id !== userId || row.plan_id !== planId) return { rows: [] };
        if (row.stripe_subscription_id && row.stripe_subscription_id !== subscriptionId) return { rows: [] };
        row.stripe_subscription_id = subscriptionId;
        row.stripe_customer_id = customerId || row.stripe_customer_id;
        return { rows: [{ id: row.id }] };
      }

      if (sql.includes('INSERT INTO paid_memberships')) {
        const [siteId, userId, planId, customerId, subscriptionId, attemptId, initialStatus] = params;
        let row = state.memberships.find(item => item.checkout_attempt_id === attemptId);
        if (!row) {
          row = {
            id: randomUUID(),
            site_id: siteId,
            user_id: userId,
            plan_id: planId,
            status: initialStatus || 'active',
            provider: 'stripe',
            provider_customer_id: customerId,
            provider_subscription_id: subscriptionId,
            checkout_attempt_id: attemptId,
          };
          state.memberships.push(row);
        } else {
          if ((row.provider_customer_id && customerId && row.provider_customer_id !== customerId)
            || (row.provider_subscription_id && subscriptionId && row.provider_subscription_id !== subscriptionId)) return { rows: [] };
          if (row.status === 'pending' && initialStatus === 'active') row.status = 'active';
          row.provider_customer_id = customerId || row.provider_customer_id;
          row.provider_subscription_id = subscriptionId || row.provider_subscription_id;
        }
        return { rows: [{ ...row }] };
      }

      if (sql.includes('UPDATE paid_memberships') && sql.includes("SET status='expired'")) {
        const [siteId, userId, planId, attemptId] = params;
        const row = state.memberships.find(item => item.checkout_attempt_id === attemptId && item.site_id === siteId && item.user_id === userId && item.plan_id === planId);
        if (!row) return { rows: [] };
        if (row.status === 'pending') row.status = 'expired';
        return { rows: [{ id: row.id }] };
      }

      if (sql.includes('UPDATE paid_memberships') && sql.includes('checkout_attempt_id=$11')) {
        const [membershipId, siteId, userId, planId, subscriptionId, status, cancelAtPeriodEnd, periodStart, periodEnd, customerId, attemptId] = params;
        const row = state.memberships.find(item => item.id === membershipId && item.checkout_attempt_id === attemptId && item.site_id === siteId && item.user_id === userId && item.plan_id === planId);
        if (!row) return { rows: [] };
        row.provider_subscription_id = subscriptionId || row.provider_subscription_id;
        row.provider_customer_id = customerId || row.provider_customer_id;
        row.status = status;
        return { rows: [{ id: row.id }] };
      }

      if (sql.includes('UPDATE paid_memberships') && sql.includes('WHERE id=$1')) {
        const [membershipId, siteId, userId, planId, customerId, subscriptionId, status] = params;
        const row = state.legacyRows.find(item =>
          item.id === membershipId && item.site_id === siteId
          && item.user_id === userId && item.plan_id === planId
        );
        if (!row) return { rows: [] };
        row.status = sql.includes("THEN 'active'") ? 'active' : 'expired';
        row.provider_customer_id = customerId || row.provider_customer_id;
        row.provider_subscription_id = subscriptionId || row.provider_subscription_id;
        return { rows: [{ id: row.id }] };
      }

      if (sql.includes('FROM paid_memberships') && sql.includes('checkout_attempt_id=$4') && sql.includes('FOR UPDATE')) {
        const [siteId, userId, planId, attemptId] = params;
        return { rows: state.memberships.filter(row => row.checkout_attempt_id === attemptId && row.site_id === siteId && row.user_id === userId && row.plan_id === planId).map(row => ({ id: row.id, status: row.status, provider_subscription_id: row.provider_subscription_id, provider_customer_id: row.provider_customer_id })) };
      }

      if (sql.includes('FROM paid_memberships') && sql.includes('FOR UPDATE')) {
        return { rows: state.legacyRows.map(row => ({ ...row })) };
      }

      throw new Error('Unexpected membership webhook query: ' + sql);
    },
  };

  return { client, state };
}

function checkoutSession(overrides = {}) {
  return {
    id: SESSION_ID,
    mode: 'subscription',
    status: 'complete',
    payment_status: 'paid',
    customer: 'cus_test_membership_attempt',
    subscription: SUBSCRIPTION_ID,
    url: 'https://checkout.stripe.com/c/pay/membership-attempt',
    expires_at: 1_800_000_000,
    metadata: metadata(),
    ...overrides,
  };
}

function currentSubscription(overrides = {}) {
  return {
    id: SUBSCRIPTION_ID,
    status: 'active',
    customer: 'cus_test_membership_attempt',
    cancel_at_period_end: false,
    current_period_start: 1_800_000_000,
    current_period_end: 1_802_592_000,
    metadata: metadata(),
    ...overrides,
  };
}

function createStripeFetch(state) {
  return async (url, options) => {
    state.providerCalls.push({ url: String(url), options });
    return {
      ok: true,
      status: 200,
      async text() { return JSON.stringify(state.currentSubscription); },
    };
  };
}

test('operator attachment binds an open Checkout Session but keeps membership pending', async () => {
  const { client, state } = createClient({
    attempt: createAttempt('outcome_unknown', {
      dispatch_lease_token: null,
      dispatch_lease_until: null,
    }),
  });
  const object = {
    id: SESSION_ID,
    mode: 'subscription',
    status: 'open',
    customer: 'cus_test_membership',
    subscription: null,
    url: 'https://checkout.stripe.com/c/pay/test-session',
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    metadata: metadata(),
  };

  assert.equal(await attachMembershipCheckoutSession(client, { object, fail }), true);
  assert.equal(state.attempt.status, 'session_created');
  assert.equal(state.attempt.stripe_checkout_session_id, SESSION_ID);
  assert.equal(state.attempt.stripe_customer_id, 'cus_test_membership');
  assert.equal(state.attempt.checkout_url, object.url);
  assert.equal(state.memberships.length, 1);
  assert.equal(state.memberships[0].status, 'pending');
  assert.ok(state.queries.some(query => query.sql.includes("SET status='session_created'")));
});

test('checkout success binds the exact attempt and creates one active membership', async () => {
  const { client, state } = createClient();
  await reconcileMembershipCheckoutSuccess(client, {
    eventType: 'checkout.session.completed',
    object: checkoutSession(),
    fail,
  });

  assert.equal(state.attempt.status, 'completed');
  assert.equal(state.attempt.stripe_checkout_session_id, SESSION_ID);
  assert.equal(state.attempt.stripe_subscription_id, SUBSCRIPTION_ID);
  assert.equal(state.attempt.dispatch_lease_token, null);
  assert.equal(state.memberships.length, 1);
  assert.equal(state.memberships[0].status, 'active');
  assert.equal(state.memberships[0].checkout_attempt_id, ATTEMPT_ID);
});

test('checkout expiry transitions only the matching unresolved attempt and pending membership', async () => {
  const attempt = createAttempt('session_created', {
    stripe_checkout_session_id: SESSION_ID,
    stripe_subscription_id: SUBSCRIPTION_ID,
    checkout_url: 'https://checkout.stripe.com/c/pay/membership-attempt',
    dispatch_lease_token: null,
    dispatch_lease_until: null,
  });
  const membership = {
    id: 'membership-pending-1',
    site_id: SITE_ID,
    user_id: USER_ID,
    plan_id: PLAN_ID,
    status: 'pending',
    provider: 'stripe',
    provider_subscription_id: SUBSCRIPTION_ID,
    checkout_attempt_id: ATTEMPT_ID,
  };
  const { client, state } = createClient({ attempt, memberships: [membership] });

  await reconcileMembershipCheckoutFailure(client, {
    eventType: 'checkout.session.expired',
    object: checkoutSession({ status: 'expired', payment_status: 'unpaid' }),
    fail,
  });

  assert.equal(state.attempt.status, 'expired');
  assert.equal(state.memberships[0].status, 'expired');
});

test('a delayed checkout failure cannot downgrade a completed membership', async () => {
  const attempt = createAttempt('completed', {
    stripe_checkout_session_id: SESSION_ID,
    stripe_subscription_id: SUBSCRIPTION_ID,
    dispatch_lease_token: null,
    dispatch_lease_until: null,
  });
  const membership = {
    id: 'membership-active-1',
    site_id: SITE_ID,
    user_id: USER_ID,
    plan_id: PLAN_ID,
    status: 'active',
    provider: 'stripe',
    provider_subscription_id: SUBSCRIPTION_ID,
    checkout_attempt_id: ATTEMPT_ID,
  };
  const { client, state } = createClient({ attempt, memberships: [membership] });

  await reconcileMembershipCheckoutFailure(client, {
    eventType: 'checkout.session.async_payment_failed',
    object: checkoutSession({ status: 'expired', payment_status: 'unpaid' }),
    fail,
  });

  assert.equal(state.attempt.status, 'completed');
  assert.equal(state.memberships[0].status, 'active');
});

test('subscription webhook before Checkout completion creates and updates the exact linked membership', async () => {
  const { client, state } = createClient({ currentSubscription: currentSubscription() });

  await reconcileMembershipSubscription(client, {
    metadata: metadata(),
    subscriptionId: SUBSCRIPTION_ID,
    secretKey: 'sk_test_membership_webhook_fixture',
    fetchImpl: createStripeFetch(state),
    fail,
  });

  assert.equal(state.providerCalls.length, 1);
  assert.equal(state.attempt.status, 'dispatching', 'subscription lifecycle events do not complete the Checkout attempt');
  assert.equal(state.attempt.stripe_subscription_id, SUBSCRIPTION_ID);
  assert.equal(state.memberships.length, 1);
  assert.equal(state.memberships[0].checkout_attempt_id, ATTEMPT_ID);
  assert.equal(state.memberships[0].status, 'active');
});

test('subscription metadata must match the exact durable attempt in the current provider object', async () => {
  const { client, state } = createClient({
    currentSubscription: currentSubscription({
      metadata: metadata({ user_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' }),
    }),
  });

  await assert.rejects(
    reconcileMembershipSubscription(client, {
      metadata: metadata(),
      subscriptionId: SUBSCRIPTION_ID,
      secretKey: 'sk_test_membership_webhook_fixture',
      fetchImpl: createStripeFetch(state),
      fail,
    }),
    error => error.code === 'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_CONFLICT'
      && error.statusCode === 503,
  );
  assert.equal(state.memberships.length, 1, 'transaction rollback is responsible for removing the tentative pending row');
});

test('a delayed Checkout failure after an active subscription event completes rather than fails the attempt', async () => {
  const activeMembership = {
    id: 'membership-active-from-subscription',
    site_id: SITE_ID,
    user_id: USER_ID,
    plan_id: PLAN_ID,
    status: 'active',
    provider: 'stripe',
    provider_subscription_id: SUBSCRIPTION_ID,
    checkout_attempt_id: ATTEMPT_ID,
  };
  const { client, state } = createClient({ memberships: [activeMembership] });

  await reconcileMembershipCheckoutFailure(client, {
    eventType: 'checkout.session.async_payment_failed',
    object: checkoutSession({ status: 'expired', payment_status: 'unpaid' }),
    fail,
  });

  assert.equal(state.attempt.status, 'completed');
  assert.equal(state.attempt.stripe_checkout_session_id, SESSION_ID);
  assert.equal(state.memberships[0].status, 'active');
});

test('one-time attempt completion accepts only payment mode and creates access after paid confirmation', async () => {
  const snapshot = { ...createAttempt().plan_snapshot, mode: 'payment', intervalUnit: 'one_time' };
  const attempt = createAttempt('dispatching', { plan_snapshot: snapshot });
  const { client, state } = createClient({ attempt });

  await reconcileMembershipCheckoutSuccess(client, {
    eventType: 'checkout.session.completed',
    object: checkoutSession({ mode: 'payment', subscription: null }),
    fail,
  });

  assert.equal(state.attempt.status, 'completed');
  assert.equal(state.attempt.stripe_subscription_id, null);
  assert.equal(state.memberships[0].status, 'active');
});

test('async payment failure marks only its exact attempt failed', async () => {
  const { client, state } = createClient();
  await reconcileMembershipCheckoutFailure(client, {
    eventType: 'checkout.session.async_payment_failed',
    object: checkoutSession({ status: 'expired', payment_status: 'unpaid' }),
    fail,
  });

  assert.equal(state.attempt.status, 'failed');
  assert.equal(state.attempt.last_error_code, 'checkout.session.async_payment_failed');
});

test('checkout session ID and customer bindings cannot be reassigned to another provider object', async () => {
  const attempt = createAttempt('session_created', {
    stripe_checkout_session_id: 'cs_test_original_session',
    stripe_customer_id: 'cus_originalcustomer',
    checkout_url: 'https://checkout.stripe.com/c/pay/original',
  });
  const { client } = createClient({ attempt });

  await assert.rejects(
    reconcileMembershipCheckoutSuccess(client, {
      eventType: 'checkout.session.completed',
      object: checkoutSession({ customer: 'cus_differentcustomer' }),
      fail,
    }),
    error => error.code === 'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_SESSION_CONFLICT'
      && error.statusCode === 503,
  );

  const customerConflict = createClient({
    attempt: createAttempt('session_created', {
      stripe_checkout_session_id: SESSION_ID,
      stripe_customer_id: 'cus_originalcustomer',
      checkout_url: 'https://checkout.stripe.com/c/pay/original',
    }),
  });
  await assert.rejects(
    reconcileMembershipCheckoutSuccess(customerConflict.client, {
      eventType: 'checkout.session.completed',
      object: checkoutSession({ customer: 'cus_differentcustomer' }),
      fail,
    }),
    error => error.code === 'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_CUSTOMER_CONFLICT'
      && error.statusCode === 503,
  );
});

test('subscription provider retrieval failures remain retryable', async () => {
  const { client } = createClient();
  await assert.rejects(
    reconcileMembershipSubscription(client, {
      metadata: metadata(),
      subscriptionId: SUBSCRIPTION_ID,
      secretKey: 'sk_test_membership_webhook_fixture',
      fetchImpl: async () => { throw new Error('socket reset'); },
      fail,
    }),
    error => error.code === 'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_SUBSCRIPTION_RETRIEVAL'
      && error.statusCode === 503,
  );
});

test('an existing attempt-linked membership cannot be rebound to a different provider subscription', async () => {
  const attempt = createAttempt('dispatching');
  const membership = {
    id: 'membership-conflicting-provider',
    site_id: SITE_ID,
    user_id: USER_ID,
    plan_id: PLAN_ID,
    status: 'pending',
    provider: 'stripe',
    provider_customer_id: 'cus_testmembershipattempt',
    provider_subscription_id: 'sub_anothermembership',
    checkout_attempt_id: ATTEMPT_ID,
  };
  const { client, state } = createClient({ attempt, memberships: [membership] });

  await assert.rejects(
    reconcileMembershipCheckoutSuccess(client, {
      eventType: 'checkout.session.completed',
      object: checkoutSession(),
      fail,
    }),
    error => error.code === 'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_MEMBERSHIP_BINDING'
      && error.statusCode === 503,
  );
  assert.equal(state.memberships[0].provider_subscription_id, 'sub_anothermembership');
});

test('a delayed failure cannot complete an attempt when its active membership has a conflicting provider ID', async () => {
  const membership = {
    id: 'membership-conflicting-active',
    site_id: SITE_ID,
    user_id: USER_ID,
    plan_id: PLAN_ID,
    status: 'active',
    provider: 'stripe',
    provider_customer_id: 'cus_testmembershipattempt',
    provider_subscription_id: 'sub_anothermembership',
    checkout_attempt_id: ATTEMPT_ID,
  };
  const { client, state } = createClient({ memberships: [membership] });

  await assert.rejects(
    reconcileMembershipCheckoutFailure(client, {
      eventType: 'checkout.session.async_payment_failed',
      object: checkoutSession({ status: 'expired', payment_status: 'unpaid' }),
      fail,
    }),
    error => error.code === 'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_BINDING'
      && error.statusCode === 503,
  );
  assert.equal(state.attempt.status, 'dispatching');
  assert.equal(state.memberships[0].status, 'active');
});

test('legacy checkout events update exactly one pending membership but never choose among ambiguous rows', async () => {
  const legacy = {
    purchase_type: 'membership',
    site_id: SITE_ID,
    user_id: USER_ID,
    membership_plan_id: PLAN_ID,
  };
  const uniqueRow = {
    id: 'legacy-membership-1',
    site_id: SITE_ID,
    user_id: USER_ID,
    plan_id: PLAN_ID,
    status: 'pending',
    provider_subscription_id: null,
  };
  const unique = createClient({ attempt: null, legacyRows: [uniqueRow] });
  await reconcileMembershipCheckoutSuccess(unique.client, {
    eventType: 'checkout.session.completed',
    object: checkoutSession({ metadata: legacy, subscription: null, mode: 'payment' }),
    fail,
  });
  assert.equal(unique.state.legacyRows[0].status, 'active');

  const ambiguous = createClient({
    attempt: null,
    legacyRows: [
      { ...uniqueRow, id: 'legacy-membership-1' },
      { ...uniqueRow, id: 'legacy-membership-2' },
    ],
  });
  await assert.rejects(
    reconcileMembershipCheckoutSuccess(ambiguous.client, {
      eventType: 'checkout.session.completed',
      object: checkoutSession({ metadata: legacy, subscription: null, mode: 'payment' }),
      fail,
    }),
    error => error.code === 'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_AMBIGUOUS'
      && error.statusCode === 503,
  );
  assert.equal(ambiguous.state.legacyRows.every(row => row.status === 'pending'), true);
});
