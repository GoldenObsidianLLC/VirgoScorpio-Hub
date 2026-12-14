'use strict';

const STRIPE_API_BASE = 'https://api.stripe.com/v1';
const STRIPE_SECRET_KEY_RE = /^sk_(test|live)_[A-Za-z0-9_]+$/;
const ACCOUNT_ID_RE = /^acct_[A-Za-z0-9_]+$/;
const CHECKOUT_SESSION_ID_RE = /^cs_[A-Za-z0-9_]+$/;
const CUSTOMER_ID_RE = /^cus_[A-Za-z0-9_]+$/;
const SUBSCRIPTION_ID_RE = /^sub_[A-Za-z0-9_]+$/;
const DISCOVERY_MARGIN_SECONDS = 60;
const MAX_AUTOMATIC_RETRY_SECONDS = 23 * 60 * 60;
const DEFAULT_MAX_PAGES = 10;
const DEFAULT_MAX_RECORDS = 500;

function reconciliationError(code, message, statusCode = 503) {
  const error = new Error(message);
  error.code = code;
  error.statusCode = statusCode;
  return error;
}

function providerUnavailable() {
  return reconciliationError(
    'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_PROVIDER',
    'Stripe reconciliation evidence is temporarily unavailable.',
  );
}

function stripeSignal(timeoutMs = 10_000) {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 30_000) {
    throw reconciliationError(
      'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_CONFIG',
      'Stripe reconciliation timeout configuration is invalid.',
    );
  }
  return AbortSignal.timeout(timeoutMs);
}

async function stripeJson(fetchImpl, secretKey, path, { timeoutMs = 10_000 } = {}) {
  if (typeof fetchImpl !== 'function') throw providerUnavailable();
  let response;
  try {
    response = await fetchImpl(`${STRIPE_API_BASE}${path}`, {
      method: 'GET',
      redirect: 'error',
      headers: {
        authorization: `Bearer ${secretKey}`,
        accept: 'application/json',
      },
      signal: stripeSignal(timeoutMs),
    });
  } catch {
    throw providerUnavailable();
  }

  let raw;
  try {
    raw = await response.text();
  } catch {
    throw providerUnavailable();
  }

  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    throw providerUnavailable();
  }

  if (!response.ok || !data || typeof data !== 'object' || Array.isArray(data)) {
    throw providerUnavailable();
  }
  return data;
}

async function resolveStripeAccountContext({
  secretKey,
  expectedAccountId = null,
  fetchImpl = fetch,
  timeoutMs = 10_000,
} = {}) {
  const keyMatch = typeof secretKey === 'string' ? secretKey.match(STRIPE_SECRET_KEY_RE) : null;
  if (!keyMatch || (expectedAccountId !== null && !ACCOUNT_ID_RE.test(expectedAccountId))) {
    throw reconciliationError(
      'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_CONFIG',
      'Stripe reconciliation account configuration is invalid.',
    );
  }

  const keyMode = keyMatch[1];
  const account = await stripeJson(fetchImpl, secretKey, '/account', { timeoutMs });
  if (!ACCOUNT_ID_RE.test(account.id || '') || typeof account.livemode !== 'boolean') {
    throw reconciliationError(
      'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_ACCOUNT',
      'Stripe returned an invalid account identity.',
    );
  }
  if (expectedAccountId && account.id !== expectedAccountId) {
    throw reconciliationError(
      'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_ACCOUNT',
      'The configured Stripe account does not match the authenticated provider account.',
    );
  }
  if (account.livemode !== (keyMode === 'live')) {
    throw reconciliationError(
      'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_MODE',
      'The Stripe key mode does not match the authenticated provider account mode.',
    );
  }

  return {
    accountId: account.id,
    livemode: account.livemode,
    mode: account.livemode ? 'live' : 'test',
  };
}

function dispatchTimestampSeconds(attempt) {
  const value = attempt?.dispatch_started_at;
  const milliseconds = value instanceof Date ? value.getTime() : Date.parse(value || '');
  if (!Number.isFinite(milliseconds) || milliseconds <= 0) return null;
  return Math.floor(milliseconds / 1000);
}

function buildCheckoutDiscoveryWindow(attempt, nowSeconds = Math.floor(Date.now() / 1000)) {
  const dispatchSeconds = dispatchTimestampSeconds(attempt);
  if (
    dispatchSeconds === null ||
    !Number.isSafeInteger(nowSeconds) ||
    nowSeconds < dispatchSeconds
  ) {
    throw reconciliationError(
      'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_WINDOW',
      'The membership checkout attempt has no valid provider dispatch time.',
    );
  }

  return {
    createdGte: Math.max(0, dispatchSeconds - DISCOVERY_MARGIN_SECONDS),
    createdLte: Math.min(
      nowSeconds,
      dispatchSeconds + MAX_AUTOMATIC_RETRY_SECONDS + DISCOVERY_MARGIN_SECONDS,
    ),
  };
}

function parseSnapshot(attempt) {
  let snapshot = attempt?.plan_snapshot;
  if (typeof snapshot === 'string') {
    try { snapshot = JSON.parse(snapshot); } catch { return null; }
  }
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return null;
  if (
    !['payment', 'subscription'].includes(snapshot.mode) ||
    !Number.isSafeInteger(snapshot.priceMinor) ||
    snapshot.priceMinor < 0 ||
    !/^[A-Z]{3}$/.test(snapshot.currency || '') ||
    !['one_time', 'month', 'year'].includes(snapshot.intervalUnit) ||
    !Number.isInteger(snapshot.intervalCount) ||
    snapshot.intervalCount < 1 ||
    snapshot.intervalCount > 12
  ) return null;
  if ((snapshot.intervalUnit === 'one_time') !== (snapshot.mode === 'payment')) return null;
  return snapshot;
}

function providerId(value, pattern) {
  const id = typeof value === 'string' ? value : value && typeof value.id === 'string' ? value.id : null;
  return id && pattern.test(id) ? id : null;
}

function exactMetadata(metadata, attempt) {
  return metadata?.purchase_type === 'membership'
    && metadata.checkout_attempt_id === attempt.id
    && metadata.site_id === attempt.site_id
    && metadata.user_id === attempt.user_id
    && metadata.membership_plan_id === attempt.plan_id;
}

function verifySessionSnapshot(session, attempt, snapshot, accountContext) {
  if (!session || typeof session !== 'object' || Array.isArray(session)) return 'session_invalid';
  if (!CHECKOUT_SESSION_ID_RE.test(session.id || '')) return 'session_id_invalid';
  if (session.livemode !== accountContext.livemode) return 'mode_conflict';
  if (session.mode !== snapshot.mode) return 'mode_conflict';
  if (!exactMetadata(session.metadata, attempt)) return 'metadata_conflict';
  if (!['open', 'complete'].includes(session.status)) return 'session_state_conflict';

  const items = session.line_items;
  if (!items || items.has_more !== false || !Array.isArray(items.data) || items.data.length !== 1) {
    return 'purchase_snapshot_conflict';
  }
  const item = items.data[0];
  const price = item?.price;
  if (
    item?.quantity !== 1 ||
    item?.amount_subtotal !== snapshot.priceMinor ||
    item?.amount_total !== snapshot.priceMinor ||
    String(item?.currency || '').toUpperCase() !== snapshot.currency ||
    !price ||
    price.unit_amount !== snapshot.priceMinor ||
    String(price.currency || '').toUpperCase() !== snapshot.currency
  ) return 'purchase_snapshot_conflict';

  if (snapshot.mode === 'subscription') {
    if (
      price.recurring?.interval !== snapshot.intervalUnit ||
      price.recurring?.interval_count !== snapshot.intervalCount
    ) return 'purchase_snapshot_conflict';
  } else if (price.recurring) {
    return 'purchase_snapshot_conflict';
  }

  const customerId = providerId(session.customer, CUSTOMER_ID_RE);
  const subscriptionId = providerId(session.subscription, SUBSCRIPTION_ID_RE);
  if (session.customer && !customerId) return 'provider_binding_conflict';
  if (session.subscription && !subscriptionId) return 'provider_binding_conflict';
  if (snapshot.mode === 'payment' && subscriptionId) return 'mode_conflict';
  if (attempt.stripe_checkout_session_id && attempt.stripe_checkout_session_id !== session.id) {
    return 'provider_binding_conflict';
  }
  if (attempt.stripe_customer_id && attempt.stripe_customer_id !== customerId) {
    return 'provider_binding_conflict';
  }
  if (attempt.stripe_subscription_id && attempt.stripe_subscription_id !== subscriptionId) {
    return 'provider_binding_conflict';
  }
  if (snapshot.mode === 'subscription' && session.status === 'complete' && !subscriptionId) {
    return 'subscription_unavailable';
  }
  return null;
}

async function retrieveCandidate({ candidate, attempt, snapshot, accountContext, secretKey, fetchImpl }) {
  if (!candidate || !CHECKOUT_SESSION_ID_RE.test(candidate.id || '')) {
    return { conflict: 'session_id_invalid' };
  }
  if (!exactMetadata(candidate.metadata, attempt)) {
    return { conflict: 'metadata_conflict' };
  }

  const session = await stripeJson(
    fetchImpl,
    secretKey,
    `/checkout/sessions/${encodeURIComponent(candidate.id)}?expand%5B%5D=line_items.data.price`,
  );
  if (session.id !== candidate.id) return { conflict: 'session_id_invalid' };
  const conflict = verifySessionSnapshot(session, attempt, snapshot, accountContext);
  if (conflict) return { conflict };
  const eventTypes = Array.isArray(candidate.eventTypes) ? candidate.eventTypes : [];
  if (
    (eventTypes.includes('checkout.session.completed') && session.status !== 'complete') ||
    (eventTypes.includes('checkout.session.async_payment_succeeded') && (session.status !== 'complete' || session.payment_status !== 'paid')) ||
    (eventTypes.includes('checkout.session.async_payment_failed') && (session.status !== 'complete' || session.payment_status === 'paid')) ||
    eventTypes.includes('checkout.session.expired')
  ) return { conflict: 'event_session_state_conflict' };

  let subscription = null;
  const subscriptionId = providerId(session.subscription, SUBSCRIPTION_ID_RE);
  if (subscriptionId) {
    subscription = await stripeJson(
      fetchImpl,
      secretKey,
      `/subscriptions/${encodeURIComponent(subscriptionId)}`,
    );
    if (
      subscription.id !== subscriptionId ||
      !exactMetadata(subscription.metadata, attempt) ||
      providerId(subscription.customer, CUSTOMER_ID_RE) !== providerId(session.customer, CUSTOMER_ID_RE)
    ) return { conflict: 'subscription_binding_conflict' };
    if (typeof subscription.status !== 'string' || !subscription.status) {
      return { conflict: 'subscription_state_invalid' };
    }
  }

  return { session, subscription };
}

function incomplete(errorCode) {
  return { classification: 'search_incomplete', errorCode };
}

async function discoverRecentCheckoutEvents({
  attempt,
  window,
  secretKey,
  fetchImpl,
  nowSeconds,
  maxPages,
  maxRecords,
}) {
  if (typeof attempt.stripe_idempotency_key !== 'string' || !attempt.stripe_idempotency_key) {
    return { errorCode: 'stable_idempotency_key_missing' };
  }
  const retentionStart = Math.max(window.createdGte, nowSeconds - (30 * 24 * 60 * 60));
  const retentionEnd = Math.min(window.createdLte, nowSeconds);
  if (retentionStart > retentionEnd) return { candidates: new Map() };

  const eventTypes = [
    'checkout.session.completed',
    'checkout.session.async_payment_succeeded',
    'checkout.session.async_payment_failed',
    'checkout.session.expired',
  ];
  const candidates = new Map();
  const eventPageLimit = Math.min(maxPages, 5);
  let scannedRecords = 0;

  for (const eventType of eventTypes) {
    let startingAfter = null;
    let hasMore = false;
    for (let pageNumber = 0; pageNumber < eventPageLimit; pageNumber += 1) {
      const params = new URLSearchParams({
        type: eventType,
        limit: '100',
        'created[gte]': String(retentionStart),
        'created[lte]': String(retentionEnd),
      });
      if (startingAfter) params.set('starting_after', startingAfter);

      let page;
      try {
        page = await stripeJson(fetchImpl, secretKey, `/events?${params.toString()}`);
      } catch {
        return { errorCode: 'event_provider_unavailable' };
      }
      if (!Array.isArray(page.data) || typeof page.has_more !== 'boolean') {
        return { errorCode: 'event_response_invalid' };
      }
      scannedRecords += page.data.length;
      if (scannedRecords > maxRecords) return { errorCode: 'event_record_limit' };

      for (const event of page.data) {
        if (!event || event.type !== eventType || !event.data?.object) {
          return { errorCode: 'event_payload_invalid' };
        }
        const object = event.data.object;
        if (object.metadata?.checkout_attempt_id !== attempt.id) continue;
        if (!exactMetadata(object.metadata, attempt)) {
          return { conflict: 'event_metadata_conflict' };
        }
        if (
          event.request?.idempotency_key &&
          event.request.idempotency_key !== attempt.stripe_idempotency_key
        ) {
          return { conflict: 'event_idempotency_key_conflict' };
        }
        if (
          typeof event.id !== 'string' ||
          !/^evt_[A-Za-z0-9_]+$/.test(event.id) ||
          typeof object.id !== 'string' ||
          !CHECKOUT_SESSION_ID_RE.test(object.id)
        ) {
          return { conflict: 'event_session_id_invalid' };
        }
        const existing = candidates.get(object.id) || { id: object.id, metadata: object.metadata, eventTypes: [] };
        existing.eventTypes.push(eventType);
        candidates.set(object.id, existing);
      }

      hasMore = page.has_more;
      if (!hasMore) break;
      const nextCursor = page.data.at(-1)?.id;
      if (!nextCursor || nextCursor === startingAfter) return { errorCode: 'event_cursor_invalid' };
      startingAfter = nextCursor;
      if (pageNumber === eventPageLimit - 1) return { errorCode: 'event_pagination_limit' };
    }
    if (hasMore) return { errorCode: 'event_pagination_limit' };
  }

  return { candidates };
}

async function discoverMembershipCheckoutSession({
  attempt,
  accountContext,
  secretKey,
  fetchImpl = fetch,
  nowSeconds = Math.floor(Date.now() / 1000),
  maxPages = DEFAULT_MAX_PAGES,
  maxRecords = DEFAULT_MAX_RECORDS,
} = {}) {
  const snapshot = parseSnapshot(attempt);
  if (!snapshot || !attempt?.id || !attempt.site_id || !attempt.user_id || !attempt.plan_id) {
    return incomplete('attempt_snapshot_invalid');
  }
  if (!ACCOUNT_ID_RE.test(attempt.stripe_account_id || '') || typeof attempt.stripe_livemode !== 'boolean') {
    return incomplete('account_context_missing');
  }
  if (
    !accountContext ||
    accountContext.accountId !== attempt.stripe_account_id ||
    accountContext.livemode !== attempt.stripe_livemode ||
    accountContext.mode !== (attempt.stripe_livemode ? 'live' : 'test')
  ) {
    return { classification: 'conflict', errorCode: 'account_context_conflict' };
  }
  if (!STRIPE_SECRET_KEY_RE.test(secretKey || '')) return incomplete('provider_configuration_invalid');
  if (
    !Number.isInteger(maxPages) || maxPages < 1 || maxPages > 20 ||
    !Number.isInteger(maxRecords) || maxRecords < 1 || maxRecords > 2_000
  ) return incomplete('pagination_limit_invalid');

  let window;
  try {
    window = buildCheckoutDiscoveryWindow(attempt, nowSeconds);
  } catch {
    return incomplete('dispatch_time_invalid');
  }

  const candidates = new Map();
  let startingAfter = null;
  let scannedRecords = 0;
  let hasMore = false;

  for (let pageNumber = 0; pageNumber < maxPages; pageNumber += 1) {
    const params = new URLSearchParams({
      limit: '100',
      'created[gte]': String(window.createdGte),
      'created[lte]': String(window.createdLte),
    });
    if (startingAfter) params.set('starting_after', startingAfter);

    let page;
    try {
      page = await stripeJson(fetchImpl, secretKey, `/checkout/sessions?${params.toString()}`);
    } catch {
      return incomplete('provider_unavailable');
    }
    if (!Array.isArray(page.data) || typeof page.has_more !== 'boolean') {
      return incomplete('provider_response_invalid');
    }
    scannedRecords += page.data.length;
    if (scannedRecords > maxRecords) return incomplete('record_limit');

    for (const candidate of page.data) {
      if (candidate?.metadata?.checkout_attempt_id !== attempt.id) continue;
      if (!exactMetadata(candidate.metadata, attempt)) {
        return { classification: 'conflict', errorCode: 'metadata_conflict' };
      }
      if (typeof candidate.id !== 'string' || !CHECKOUT_SESSION_ID_RE.test(candidate.id)) {
        return { classification: 'conflict', errorCode: 'session_id_invalid' };
      }
      candidates.set(candidate.id, candidate);
    }

    hasMore = page.has_more;
    if (!hasMore) break;
    const nextCursor = page.data.at(-1)?.id;
    if (!nextCursor || nextCursor === startingAfter) return incomplete('pagination_cursor_invalid');
    startingAfter = nextCursor;
    if (pageNumber === maxPages - 1) return incomplete('pagination_limit');
  }

  if (hasMore) return incomplete('pagination_limit');
  if (candidates.size === 0) {
    const eventSearch = await discoverRecentCheckoutEvents({
      attempt,
      window,
      secretKey,
      fetchImpl,
      nowSeconds,
      maxPages,
      maxRecords,
    });
    if (eventSearch.conflict) {
      return { classification: 'conflict', errorCode: eventSearch.conflict };
    }
    if (eventSearch.errorCode) return incomplete(eventSearch.errorCode);
    for (const [sessionId, candidate] of eventSearch.candidates) {
      candidates.set(sessionId, candidate);
    }
  }
  if (candidates.size === 0) {
    return { classification: 'no_match_complete' };
  }

  const matches = [];
  for (const candidate of candidates.values()) {
    let retrieved;
    try {
      retrieved = await retrieveCandidate({
        candidate,
        attempt,
        snapshot,
        accountContext,
        secretKey,
        fetchImpl,
      });
    } catch {
      return incomplete('provider_unavailable');
    }
    if (retrieved.conflict) {
      if (retrieved.conflict === 'subscription_unavailable') return incomplete(retrieved.conflict);
      return { classification: 'conflict', errorCode: retrieved.conflict };
    }
    matches.push(retrieved);
    if (matches.length > 1) {
      return {
        classification: 'ambiguous',
        matches: matches.map(match => ({
          sessionId: match.session.id,
          customerId: providerId(match.session.customer, CUSTOMER_ID_RE),
          subscriptionId: providerId(match.session.subscription, SUBSCRIPTION_ID_RE),
        })),
      };
    }
  }

  return {
    classification: 'exact_match',
    session: matches[0].session,
    subscription: matches[0].subscription,
    matches: [{
      sessionId: matches[0].session.id,
      customerId: providerId(matches[0].session.customer, CUSTOMER_ID_RE),
      subscriptionId: providerId(matches[0].session.subscription, SUBSCRIPTION_ID_RE),
    }],
  };
}

module.exports = {
  resolveStripeAccountContext,
  buildCheckoutDiscoveryWindow,
  discoverMembershipCheckoutSession,
};
