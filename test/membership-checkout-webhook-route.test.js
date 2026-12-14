'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
const { createApiServer } = require('../apps/api/src/server');

const SITE_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PLAN_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const ATTEMPT_ID = '11111111-1111-4111-8111-111111111113';
const SESSION_ID = 'cs_test_membership_attempt';
const SUBSCRIPTION_ID = 'sub_testmembershipattempt';
const WEBHOOK_SECRET = 'whsec_membership_checkout_route_fixture';

function membershipMetadata(overrides = {}) {
  return {
    purchase_type: 'membership',
    site_id: SITE_ID,
    user_id: USER_ID,
    membership_plan_id: PLAN_ID,
    checkout_attempt_id: ATTEMPT_ID,
    ...overrides,
  };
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

function createMembershipAttemptWebhookHarness(t, {
  attempt = createAttempt(),
  memberships = [],
  currentSubscription = {
    id: SUBSCRIPTION_ID,
    status: 'active',
    customer: 'cus_membership_webhook',
    cancel_at_period_end: false,
    current_period_start: 1_800_000_000,
    current_period_end: 1_802_592_000,
    metadata: membershipMetadata(),
  },
} = {}) {
  const state = {
    attempt: attempt ? structuredClone(attempt) : null,
    memberships: structuredClone(memberships),
    currentSubscription,
    eventStatuses: new Map(),
    failureRecords: [],
    queries: [],
    commits: 0,
    rollbacks: 0,
    providerCalls: [],
    errors: [],
  };
  let transactionSnapshot = null;

  const client = {
    async query(sql, params = []) {
      state.queries.push({ sql, params });
      if (sql === 'BEGIN') {
        transactionSnapshot = {
          attempt: state.attempt ? structuredClone(state.attempt) : null,
          memberships: structuredClone(state.memberships),
          eventStatuses: new Map(state.eventStatuses),
          failureRecords: structuredClone(state.failureRecords),
        };
        return { rows: [] };
      }
      if (sql === 'COMMIT') {
        state.commits += 1;
        transactionSnapshot = null;
        return { rows: [] };
      }
      if (sql === 'ROLLBACK') {
        state.rollbacks += 1;
        if (transactionSnapshot) {
          state.attempt = transactionSnapshot.attempt;
          state.memberships = transactionSnapshot.memberships;
          state.eventStatuses = transactionSnapshot.eventStatuses;
          state.failureRecords = transactionSnapshot.failureRecords;
        }
        transactionSnapshot = null;
        return { rows: [] };
      }

      if (sql.includes('INSERT INTO billing_webhook_events') && sql.includes("'failed'")) {
        state.eventStatuses.set(params[0], 'failed');
        state.failureRecords.push({ eventId: params[0], errorCode: params[3] });
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes('INSERT INTO billing_webhook_events')) {
        if (state.eventStatuses.has(params[0])) return { rows: [] };
        state.eventStatuses.set(params[0], 'received');
        return { rows: [{ provider_event_id: params[0] }], rowCount: 1 };
      }
      if (sql.includes('SELECT status FROM billing_webhook_events')) {
        return { rows: state.eventStatuses.has(params[0]) ? [{ status: state.eventStatuses.get(params[0]) }] : [] };
      }
      if (sql.includes("UPDATE billing_webhook_events SET status='received'")) {
        state.eventStatuses.set(params[0], 'received');
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes("UPDATE billing_webhook_events SET status='processed'")) {
        state.eventStatuses.set(params[0], 'processed');
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes('pg_advisory_xact_lock')) return { rows: [] };
      if (sql.includes('UPDATE commerce_orders')) return { rows: [] };
      if (sql.includes('FROM commerce_orders')) return { rows: [] };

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
        if (['completed', 'expired', 'failed'].includes(row.status)) return { rows: [] };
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

      if (sql.includes('FROM paid_memberships') && sql.includes('checkout_attempt_id=$4') && sql.includes('FOR UPDATE')) {
        const [siteId, userId, planId, attemptId] = params;
        return {
          rows: state.memberships
            .filter(row => row.checkout_attempt_id === attemptId && row.site_id === siteId && row.user_id === userId && row.plan_id === planId)
            .map(row => ({ id: row.id, status: row.status })),
        };
      }

      if (sql.includes('INSERT INTO paid_memberships')) {
        const [siteId, userId, planId, customerId, subscriptionId, attemptId, initialStatus] = params;
        let row = state.memberships.find(item => item.checkout_attempt_id === attemptId);
        if (!row) {
          row = {
            id: 'membership-' + (state.memberships.length + 1),
            site_id: siteId,
            user_id: userId,
            plan_id: planId,
            status: initialStatus,
            provider: 'stripe',
            provider_customer_id: customerId,
            provider_subscription_id: subscriptionId,
            checkout_attempt_id: attemptId,
          };
          state.memberships.push(row);
        } else {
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
        row.cancel_at_period_end = cancelAtPeriodEnd;
        row.current_period_start = periodStart;
        row.current_period_end = periodEnd;
        return { rows: [{ id: row.id }] };
      }

      throw new Error('Unexpected membership webhook query: ' + sql);
    },
    release() {},
  };

  const pool = {
    async query(sql) {
      if (sql.includes('FROM firewall_rules WHERE enabled=true')) return { rows: [] };
      throw new Error('Unexpected non-transaction query: ' + sql);
    },
    async connect() { return client; },
    async end() {},
  };

  const stripeFetch = async (url, options) => {
    state.providerCalls.push({ url: String(url), options });
    return {
      ok: true,
      status: 200,
      async text() { return JSON.stringify(state.currentSubscription); },
    };
  };

  const server = createApiServer({
    env: {
      NODE_ENV: 'test',
      AI_PROVIDER: 'mock',
      STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET,
      STRIPE_SECRET_KEY: 'sk_test_membership_webhook_fixture',
      RATE_LIMIT_MAX_REQUESTS: '100',
    },
    pool,
    stripeFetch,
    logger: { error(...args) { state.errors.push(args.map(value => String(value)).join(' ')); } },
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      t.after(async () => {
        await new Promise(done => server.close(done));
        await server.virgoScorpioHub.close();
      });
      resolve({ state, base: 'http://127.0.0.1:' + server.address().port });
    });
  });
}

function signedPayload(event) {
  const rawBody = JSON.stringify(event);
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = createHmac('sha256', WEBHOOK_SECRET)
    .update(timestamp + '.' + rawBody)
    .digest('hex');
  return { rawBody, signature: `t=${timestamp},v1=${signature}` };
}

async function sendWebhook(base, event) {
  const signed = signedPayload(event);
  return fetch(base + '/api/v1/billing/stripe/webhook', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'stripe-signature': signed.signature },
    body: signed.rawBody,
  });
}

function checkoutEvent(id, overrides = {}) {
  return {
    id,
    type: 'checkout.session.completed',
    created: 1,
    data: {
      object: {
        id: SESSION_ID,
        mode: 'subscription',
        status: 'complete',
        payment_status: 'paid',
        customer: 'cus_membership_webhook',
        subscription: SUBSCRIPTION_ID,
        url: 'https://checkout.stripe.com/c/pay/membership-attempt',
        expires_at: 1_800_000_000,
        metadata: membershipMetadata(),
        ...overrides,
      },
    },
  };
}

test('Checkout completion reconciles the exact attempt and duplicate delivery is idempotent', async t => {
  const { state, base } = await createMembershipAttemptWebhookHarness(t);
  const event = checkoutEvent('evt_membership_checkout_completed');

  const accepted = await sendWebhook(base, event);
  assert.equal(accepted.status, 200, JSON.stringify({ errors: state.errors, queries: state.queries }));
  assert.equal(state.attempt.status, 'completed');
  assert.equal(state.attempt.stripe_checkout_session_id, SESSION_ID);
  assert.equal(state.attempt.stripe_subscription_id, SUBSCRIPTION_ID);
  assert.equal(state.memberships.length, 1);
  assert.equal(state.memberships[0].status, 'active');
  assert.equal(state.memberships[0].checkout_attempt_id, ATTEMPT_ID);
  assert.equal(state.eventStatuses.get(event.id), 'processed');

  const duplicate = await sendWebhook(base, event);
  assert.equal(duplicate.status, 200);
  assert.equal((await duplicate.json()).duplicate, true);
  assert.equal(state.memberships.length, 1);
});

test('Checkout expiry marks only the matching unresolved attempt and pending membership expired', async t => {
  const attempt = createAttempt('session_created', {
    stripe_checkout_session_id: SESSION_ID,
    stripe_subscription_id: SUBSCRIPTION_ID,
    checkout_url: 'https://checkout.stripe.com/c/pay/membership-attempt',
    dispatch_lease_token: null,
    dispatch_lease_until: null,
  });
  const membership = {
    id: 'membership-pending',
    site_id: SITE_ID,
    user_id: USER_ID,
    plan_id: PLAN_ID,
    status: 'pending',
    provider: 'stripe',
    provider_subscription_id: SUBSCRIPTION_ID,
    checkout_attempt_id: ATTEMPT_ID,
  };
  const { state, base } = await createMembershipAttemptWebhookHarness(t, {
    attempt,
    memberships: [membership],
  });
  const event = {
    id: 'evt_membership_checkout_expired',
    type: 'checkout.session.expired',
    created: 2,
    data: {
      object: {
        ...checkoutEvent('unused').data.object,
        status: 'expired',
        payment_status: 'unpaid',
      },
    },
  };

  const accepted = await sendWebhook(base, event);
  assert.equal(accepted.status, 200);
  assert.equal(state.attempt.status, 'expired');
  assert.equal(state.memberships[0].status, 'expired');
});

test('a mismatched attempt binding is recorded as failed and a corrected redelivery can reconcile', async t => {
  const { state, base } = await createMembershipAttemptWebhookHarness(t);
  const event = checkoutEvent('evt_membership_checkout_reconcile_retry', {
    metadata: membershipMetadata({ user_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' }),
  });

  const rejected = await sendWebhook(base, event);
  assert.equal(rejected.status, 503);
  assert.equal(state.attempt.status, 'dispatching');
  assert.equal(state.memberships.length, 0);
  assert.equal(state.eventStatuses.get(event.id), 'failed');
  assert.equal(state.failureRecords.length, 1);

  const corrected = checkoutEvent(event.id);
  const accepted = await sendWebhook(base, corrected);
  assert.equal(accepted.status, 200);
  assert.equal(state.attempt.status, 'completed');
  assert.equal(state.memberships.length, 1);
  assert.equal(state.eventStatuses.get(event.id), 'processed');
});

test('subscription metadata contradiction rolls back the tentative membership and records reconciliation failure', async t => {
  const { state, base } = await createMembershipAttemptWebhookHarness(t, {
    currentSubscription: {
      id: SUBSCRIPTION_ID,
      status: 'active',
      customer: 'cus_membership_webhook',
      metadata: membershipMetadata({ user_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' }),
    },
  });
  const event = {
    id: 'evt_membership_subscription_metadata_conflict',
    type: 'customer.subscription.created',
    created: 4,
    data: {
      object: {
        id: SUBSCRIPTION_ID,
        customer: 'cus_membership_webhook',
        metadata: membershipMetadata(),
      },
    },
  };

  const response = await sendWebhook(base, event);

  assert.equal(response.status, 503);
  assert.equal(state.attempt.status, 'dispatching');
  assert.equal(state.attempt.stripe_subscription_id, null);
  assert.equal(state.memberships.length, 0);
  assert.equal(state.eventStatuses.get(event.id), 'failed');
  assert.equal(state.failureRecords.length, 1);
});

test('subscription lifecycle webhook can create the linked membership before Checkout response persistence', async t => {
  const { state, base } = await createMembershipAttemptWebhookHarness(t);
  const response = await sendWebhook(base, {
    id: 'evt_membership_subscription_before_checkout',
    type: 'customer.subscription.created',
    created: 3,
    data: {
      object: {
        id: SUBSCRIPTION_ID,
        customer: 'cus_membership_webhook',
        metadata: membershipMetadata(),
      },
    },
  });

  assert.equal(response.status, 200);
  assert.equal(state.attempt.status, 'dispatching', 'the checkout event/HTTP response still owns session completion');
  assert.equal(state.attempt.stripe_subscription_id, SUBSCRIPTION_ID);
  assert.equal(state.memberships.length, 1);
  assert.equal(state.memberships[0].checkout_attempt_id, ATTEMPT_ID);
  assert.equal(state.memberships[0].status, 'active');
  assert.equal(state.providerCalls.length, 1);
});
