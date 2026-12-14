'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  resolveStripeAccountContext,
  buildCheckoutDiscoveryWindow,
  discoverMembershipCheckoutSession,
} = require('../packages/billing/src/membership-checkout-reconciliation');

const SECRET_KEY = 'sk_test_membership_reconciliation_fixture';
const ATTEMPT_ID = '11111111-1111-4111-8111-111111111111';
const SITE_ID = '22222222-2222-4222-8222-222222222222';
const USER_ID = '33333333-3333-4333-8333-333333333333';
const PLAN_ID = '44444444-4444-4444-8444-444444444444';
const ACCOUNT_ID = 'acct_test_membership';

function response(data, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async text() { return JSON.stringify(data); },
  };
}

function attempt(overrides = {}) {
  return {
    id: ATTEMPT_ID,
    site_id: SITE_ID,
    user_id: USER_ID,
    plan_id: PLAN_ID,
    status: 'outcome_unknown',
    dispatch_started_at: new Date(1_800_000_000 * 1000),
    stripe_account_id: ACCOUNT_ID,
    stripe_livemode: false,
    stripe_idempotency_key: `vsh_mem_${ATTEMPT_ID}`,
    stripe_checkout_session_id: null,
    stripe_customer_id: null,
    stripe_subscription_id: null,
    plan_snapshot: {
      planId: PLAN_ID,
      name: 'Premium Membership',
      description: 'Access',
      priceMinor: 1299,
      currency: 'USD',
      intervalUnit: 'month',
      intervalCount: 3,
      mode: 'subscription',
    },
    ...overrides,
  };
}

function metadata(overrides = {}) {
  return {
    purchase_type: 'membership',
    checkout_attempt_id: ATTEMPT_ID,
    site_id: SITE_ID,
    user_id: USER_ID,
    membership_plan_id: PLAN_ID,
    ...overrides,
  };
}

function session(id = 'cs_test_membership_match', overrides = {}) {
  return {
    id,
    mode: 'subscription',
    livemode: false,
    status: 'open',
    payment_status: 'unpaid',
    customer: 'cus_test_membership',
    subscription: null,
    amount_total: 1299,
    currency: 'usd',
    metadata: metadata(),
    line_items: {
      has_more: false,
      data: [{
        quantity: 1,
        amount_subtotal: 1299,
        amount_total: 1299,
        currency: 'usd',
        price: {
          unit_amount: 1299,
          currency: 'usd',
          recurring: { interval: 'month', interval_count: 3 },
        },
      }],
    },
    ...overrides,
  };
}

function createFetch({ listed = [], sessions = {}, pages = null, eventsByType = {} } = {}) {
  const calls = [];
  const fetchImpl = async (input, options = {}) => {
    const url = new URL(String(input));
    calls.push({ url, options });
    if (url.pathname === '/v1/account') {
      return response({ id: ACCOUNT_ID, livemode: false });
    }
    if (url.pathname === '/v1/checkout/sessions') {
      if (pages) return response(pages.shift());
      return response({ data: listed, has_more: false });
    }
    if (url.pathname === '/v1/events') {
      return response({ data: eventsByType[url.searchParams.get('type')] || [], has_more: false });
    }
    const match = url.pathname.match(/^\/v1\/checkout\/sessions\/(cs_[A-Za-z0-9_]+)$/);
    if (match) return response(sessions[match[1]] || { error: { type: 'invalid_request_error' } }, sessions[match[1]] ? 200 : 404);
    throw new Error(`Unexpected Stripe request: ${url.pathname}`);
  };
  return { fetchImpl, calls };
}

test('resolves trusted Stripe account identity and derives mode from the server key', async () => {
  const calls = [];
  const context = await resolveStripeAccountContext({
    secretKey: SECRET_KEY,
    expectedAccountId: ACCOUNT_ID,
    fetchImpl: async (url, options) => {
      calls.push({ url: String(url), options });
      return response({ id: ACCOUNT_ID, livemode: false });
    },
  });

  assert.deepEqual(context, { accountId: ACCOUNT_ID, livemode: false, mode: 'test' });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.stripe.com/v1/account');
  assert.equal(calls[0].options.headers.authorization, `Bearer ${SECRET_KEY}`);
});

test('rejects invalid key configuration and account or mode mismatch without exposing the key', async () => {
  let calls = 0;
  await assert.rejects(
    resolveStripeAccountContext({
      secretKey: 'not-a-stripe-key',
      fetchImpl: async () => { calls += 1; return response({}); },
    }),
    error => error.code === 'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_CONFIG',
  );
  assert.equal(calls, 0);

  await assert.rejects(
    resolveStripeAccountContext({
      secretKey: SECRET_KEY,
      expectedAccountId: 'acct_wrong',
      fetchImpl: async () => response({ id: ACCOUNT_ID, livemode: false }),
    }),
    error => error.code === 'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_ACCOUNT',
  );

  await assert.rejects(
    resolveStripeAccountContext({
      secretKey: 'sk_live_membership_reconciliation_fixture',
      fetchImpl: async () => response({ id: ACCOUNT_ID, livemode: false }),
    }),
    error => error.code === 'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_MODE',
  );
});

test('builds a bounded provider search window from the first dispatch timestamp', () => {
  const window = buildCheckoutDiscoveryWindow(
    attempt(),
    1_800_000_100,
  );

  assert.deepEqual(window, {
    createdGte: 1_799_999_940,
    createdLte: 1_800_000_100,
  });
});

test('returns search_incomplete when historical account context is missing', async () => {
  const { fetchImpl } = createFetch();
  const result = await discoverMembershipCheckoutSession({
    attempt: attempt({ stripe_account_id: null, stripe_livemode: null }),
    accountContext: { accountId: ACCOUNT_ID, livemode: false, mode: 'test' },
    secretKey: SECRET_KEY,
    fetchImpl,
    nowSeconds: 1_800_000_100,
  });

  assert.equal(result.classification, 'search_incomplete');
  assert.equal(result.errorCode, 'account_context_missing');
});

test('discovers and retrieves one exact tenant-bound Checkout Session', async () => {
  const candidate = { id: 'cs_test_membership_match', metadata: metadata() };
  const { fetchImpl, calls } = createFetch({
    listed: [candidate],
    sessions: { [candidate.id]: session(candidate.id) },
  });

  const result = await discoverMembershipCheckoutSession({
    attempt: attempt(),
    accountContext: { accountId: ACCOUNT_ID, livemode: false, mode: 'test' },
    secretKey: SECRET_KEY,
    fetchImpl,
    nowSeconds: 1_800_000_100,
  });

  assert.equal(result.classification, 'exact_match');
  assert.equal(result.session.id, candidate.id);
  assert.equal(calls.length, 2);
  const listUrl = calls[0].url;
  assert.equal(listUrl.searchParams.get('created[gte]'), '1799999940');
  assert.equal(listUrl.searchParams.get('created[lte]'), '1800000100');
  assert.equal(listUrl.searchParams.get('limit'), '100');
  assert.equal(calls[1].url.pathname, `/v1/checkout/sessions/${candidate.id}`);
});

test('returns no_match_complete only after the provider list is exhausted', async () => {
  const { fetchImpl } = createFetch({ listed: [] });
  const result = await discoverMembershipCheckoutSession({
    attempt: attempt(),
    accountContext: { accountId: ACCOUNT_ID, livemode: false, mode: 'test' },
    secretKey: SECRET_KEY,
    fetchImpl,
    nowSeconds: 1_800_000_100,
  });

  assert.equal(result.classification, 'no_match_complete');
});

test('does not claim no match when pagination reaches its hard page ceiling', async () => {
  const { fetchImpl } = createFetch({
    pages: [
      { data: [{ id: 'cs_test_page_1', metadata: {} }], has_more: true },
    ],
  });
  const result = await discoverMembershipCheckoutSession({
    attempt: attempt(),
    accountContext: { accountId: ACCOUNT_ID, livemode: false, mode: 'test' },
    secretKey: SECRET_KEY,
    fetchImpl,
    nowSeconds: 1_800_000_100,
    maxPages: 1,
  });

  assert.equal(result.classification, 'search_incomplete');
  assert.equal(result.errorCode, 'pagination_limit');
});

test('classifies matching attempt metadata with another tenant as a conflict', async () => {
  const candidate = { id: 'cs_test_wrong_tenant', metadata: metadata({ site_id: '99999999-9999-4999-8999-999999999999' }) };
  const { fetchImpl } = createFetch({ listed: [candidate] });
  const result = await discoverMembershipCheckoutSession({
    attempt: attempt(),
    accountContext: { accountId: ACCOUNT_ID, livemode: false, mode: 'test' },
    secretKey: SECRET_KEY,
    fetchImpl,
    nowSeconds: 1_800_000_100,
  });

  assert.equal(result.classification, 'conflict');
  assert.equal(result.errorCode, 'metadata_conflict');
});

test('rejects a matching session whose immutable price snapshot differs', async () => {
  const candidate = { id: 'cs_test_wrong_price', metadata: metadata() };
  const { fetchImpl } = createFetch({
    listed: [candidate],
    sessions: { [candidate.id]: session(candidate.id, {
      line_items: {
        has_more: false,
        data: [{
          quantity: 1,
          amount_subtotal: 1200,
          amount_total: 1200,
          currency: 'usd',
          price: { unit_amount: 1200, currency: 'usd', recurring: { interval: 'month', interval_count: 3 } },
        }],
      },
    }) },
  });
  const result = await discoverMembershipCheckoutSession({
    attempt: attempt(),
    accountContext: { accountId: ACCOUNT_ID, livemode: false, mode: 'test' },
    secretKey: SECRET_KEY,
    fetchImpl,
    nowSeconds: 1_800_000_100,
  });

  assert.equal(result.classification, 'conflict');
  assert.equal(result.errorCode, 'purchase_snapshot_conflict');
});

test('recovers a Checkout Session from recent event evidence and verifies its stable idempotency key', async () => {
  const record = attempt();
  record.plan_snapshot = {
    ...record.plan_snapshot,
    mode: 'payment',
    intervalUnit: 'one_time',
    intervalCount: 1,
  };
  const recovered = session('cs_test_event_recovered', {
    mode: 'payment',
    status: 'complete',
    payment_status: 'paid',
    line_items: {
      has_more: false,
      data: [{
        quantity: 1,
        amount_subtotal: 1299,
        amount_total: 1299,
        currency: 'usd',
        price: { unit_amount: 1299, currency: 'usd', recurring: null },
      }],
    },
  });
  const event = {
    id: 'evt_test_checkout_completed',
    type: 'checkout.session.completed',
    request: { idempotency_key: record.stripe_idempotency_key },
    data: { object: { id: recovered.id, metadata: metadata() } },
  };
  const { fetchImpl } = createFetch({
    sessions: { [recovered.id]: recovered },
    eventsByType: { 'checkout.session.completed': [event] },
  });

  const result = await discoverMembershipCheckoutSession({
    attempt: record,
    accountContext: { accountId: ACCOUNT_ID, livemode: false, mode: 'test' },
    secretKey: SECRET_KEY,
    fetchImpl,
    nowSeconds: 1_800_000_100,
  });

  assert.equal(result.classification, 'exact_match');
  assert.equal(result.session.id, recovered.id);
  assert.equal(result.session.payment_status, 'paid');
});

test('rejects recent event evidence with a different Stripe request idempotency key', async () => {
  const record = attempt();
  const event = {
    id: 'evt_test_wrong_idempotency',
    type: 'checkout.session.completed',
    request: { idempotency_key: 'another-provider-request-key' },
    data: { object: { id: 'cs_test_event_wrong_key', metadata: metadata() } },
  };
  const { fetchImpl } = createFetch({
    eventsByType: { 'checkout.session.completed': [event] },
  });

  const result = await discoverMembershipCheckoutSession({
    attempt: record,
    accountContext: { accountId: ACCOUNT_ID, livemode: false, mode: 'test' },
    secretKey: SECRET_KEY,
    fetchImpl,
    nowSeconds: 1_800_000_100,
  });

  assert.equal(result.classification, 'conflict');
  assert.equal(result.errorCode, 'event_idempotency_key_conflict');
});

test('does not claim no match when recent Checkout event pagination is incomplete', async () => {
  const record = attempt();
  const event = {
    id: 'evt_test_page_1',
    type: 'checkout.session.completed',
    request: { idempotency_key: record.stripe_idempotency_key },
    data: { object: { id: 'cs_test_event_page_1', metadata: metadata() } },
  };
  const fetchImpl = async input => {
    const url = new URL(String(input));
    if (url.pathname === '/v1/checkout/sessions') return response({ data: [], has_more: false });
    if (url.pathname === '/v1/events') {
      return response({
        data: url.searchParams.get('type') === 'checkout.session.completed' ? [event] : [],
        has_more: url.searchParams.get('type') === 'checkout.session.completed',
      });
    }
    throw new Error('Unexpected Stripe request in event pagination test.');
  };

  const result = await discoverMembershipCheckoutSession({
    attempt: record,
    accountContext: { accountId: ACCOUNT_ID, livemode: false, mode: 'test' },
    secretKey: SECRET_KEY,
    fetchImpl,
    nowSeconds: 1_800_000_100,
    maxPages: 1,
  });

  assert.equal(result.classification, 'search_incomplete');
  assert.equal(result.errorCode, 'event_pagination_limit');
});

test('classifies multiple exact provider sessions as ambiguous', async () => {
  const first = { id: 'cs_test_duplicate_1', metadata: metadata() };
  const second = { id: 'cs_test_duplicate_2', metadata: metadata() };
  const { fetchImpl } = createFetch({
    listed: [first, second],
    sessions: {
      [first.id]: session(first.id),
      [second.id]: session(second.id),
    },
  });
  const result = await discoverMembershipCheckoutSession({
    attempt: attempt(),
    accountContext: { accountId: ACCOUNT_ID, livemode: false, mode: 'test' },
    secretKey: SECRET_KEY,
    fetchImpl,
    nowSeconds: 1_800_000_100,
  });

  assert.equal(result.classification, 'ambiguous');
  assert.equal(result.matches.length, 2);
});
