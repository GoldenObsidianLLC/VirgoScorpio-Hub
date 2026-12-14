'use strict';

const { retrieveStripeSubscription } = require('./stripe');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CHECKOUT_SESSION_RE = /^cs_[A-Za-z0-9_]+$/;
const SUBSCRIPTION_RE = /^sub_[A-Za-z0-9_]+$/;

function reconciliationFailure(fail, code, message, details) {
  throw fail(503, code, message, details);
}

function membershipScope(metadata, fail) {
  if (metadata?.purchase_type !== 'membership') return null;
  if (
    !UUID_RE.test(metadata.site_id || '') ||
    !UUID_RE.test(metadata.user_id || '') ||
    !UUID_RE.test(metadata.membership_plan_id || '')
  ) {
    reconciliationFailure(
      fail,
      'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_METADATA',
      'Signed membership webhook metadata is incomplete or invalid.',
    );
  }

  return {
    siteId: metadata.site_id,
    userId: metadata.user_id,
    planId: metadata.membership_plan_id,
    attemptId: metadata.checkout_attempt_id || null,
  };
}

function providerObjectId(value, pattern) {
  const id = typeof value === 'string'
    ? value
    : value && typeof value.id === 'string'
      ? value.id
      : null;
  return id && pattern.test(id) ? id : null;
}

function customerIdFrom(value) {
  return providerObjectId(value, /^cus_[A-Za-z0-9_]+$/);
}

function subscriptionIdFrom(value) {
  return providerObjectId(value, SUBSCRIPTION_RE);
}

function checkoutSessionIdFrom(value) {
  return providerObjectId(value, CHECKOUT_SESSION_RE);
}

function snapshotFromAttempt(attempt, fail) {
  let snapshot = attempt.plan_snapshot;
  if (typeof snapshot === 'string') {
    try { snapshot = JSON.parse(snapshot); } catch {}
  }
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
    reconciliationFailure(
      fail,
      'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_SNAPSHOT',
      'The durable membership checkout snapshot is invalid.',
      { attemptId: attempt.id },
    );
  }
  return snapshot;
}

async function lockMembershipScope(client, scope) {
  await client.query(
    'SELECT pg_advisory_xact_lock(hashtext($1))',
    [`membership-checkout:${scope.siteId}:${scope.userId}:${scope.planId}`],
  );
}

async function loadAttempt(client, scope, fail) {
  if (!scope.attemptId || !UUID_RE.test(scope.attemptId)) {
    reconciliationFailure(
      fail,
      'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_ATTEMPT_ID',
      'The signed membership webhook does not contain a valid checkout attempt ID.',
    );
  }

  const result = await client.query(
    `SELECT id,site_id,user_id,plan_id,status,plan_snapshot,
            stripe_checkout_session_id,stripe_customer_id,stripe_subscription_id,
            checkout_url,dispatch_lease_token,dispatch_lease_until
       FROM membership_checkout_attempts
      WHERE id=$1 AND site_id=$2 AND user_id=$3 AND plan_id=$4
      FOR UPDATE`,
    [scope.attemptId, scope.siteId, scope.userId, scope.planId],
  );
  const attempt = result.rows[0];
  if (!attempt) {
    reconciliationFailure(
      fail,
      'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_ATTEMPT_NOT_FOUND',
      'The signed membership webhook does not match a durable checkout attempt.',
      { attemptId: scope.attemptId },
    );
  }
  return attempt;
}

function assertCheckoutMode(attempt, objectMode, fail) {
  const snapshot = snapshotFromAttempt(attempt, fail);
  if (!['payment', 'subscription'].includes(snapshot.mode) || objectMode !== snapshot.mode) {
    reconciliationFailure(
      fail,
      'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_MODE',
      'The Checkout Session mode does not match the durable membership purchase.',
      { attemptId: attempt.id },
    );
  }
  return snapshot;
}

function assertAttemptProviderBindings(attempt, sessionId, customerId, subscriptionId, fail) {
  if (attempt.stripe_checkout_session_id && attempt.stripe_checkout_session_id !== sessionId) {
    reconciliationFailure(
      fail,
      'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_SESSION_CONFLICT',
      'The Checkout Session ID is already bound to a different provider session.',
      { attemptId: attempt.id },
    );
  }
  if (attempt.stripe_customer_id && customerId && attempt.stripe_customer_id !== customerId) {
    reconciliationFailure(
      fail,
      'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_CUSTOMER_CONFLICT',
      'The customer ID is already bound to a different membership checkout attempt.',
      { attemptId: attempt.id },
    );
  }
  if (
    attempt.stripe_subscription_id &&
    subscriptionId &&
    attempt.stripe_subscription_id !== subscriptionId
  ) {
    reconciliationFailure(
      fail,
      'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_SUBSCRIPTION_CONFLICT',
      'The subscription ID is already bound to a different provider subscription.',
      { attemptId: attempt.id },
    );
  }
}

async function findLegacyMembership(client, scope, subscriptionId, fail) {
  const result = await client.query(
    subscriptionId
      ? `SELECT id,provider_subscription_id,provider_customer_id,status
           FROM paid_memberships
          WHERE site_id=$1 AND user_id=$2 AND plan_id=$3 AND provider='stripe'
            AND checkout_attempt_id IS NULL
            AND (provider_subscription_id=$4 OR (provider_subscription_id IS NULL AND status='pending'))
          ORDER BY CASE WHEN provider_subscription_id=$4 THEN 0 ELSE 1 END,created_at DESC
          LIMIT 3 FOR UPDATE`
      : `SELECT id,provider_subscription_id,provider_customer_id,status
           FROM paid_memberships
          WHERE site_id=$1 AND user_id=$2 AND plan_id=$3 AND provider='stripe'
            AND checkout_attempt_id IS NULL AND provider_subscription_id IS NULL AND status='pending'
          LIMIT 3 FOR UPDATE`,
    subscriptionId
      ? [scope.siteId, scope.userId, scope.planId, subscriptionId]
      : [scope.siteId, scope.userId, scope.planId],
  );

  const exact = subscriptionId
    ? result.rows.filter(row => row.provider_subscription_id === subscriptionId)
    : [];
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) {
    reconciliationFailure(
      fail,
      'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_AMBIGUOUS',
      'More than one legacy membership matches the provider subscription.',
    );
  }

  const pending = result.rows.filter(row =>
    row.provider_subscription_id === null && row.status === 'pending'
  );
  if (pending.length === 1) return pending[0];
  reconciliationFailure(
    fail,
    pending.length > 1 || result.rows.length > 1
      ? 'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_AMBIGUOUS'
      : 'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_NOT_FOUND',
    pending.length > 1 || result.rows.length > 1
      ? 'Multiple legacy membership attempts match this webhook; automatic reconciliation is unsafe.'
      : 'No uniquely bound legacy membership exists for this webhook.',
  );
}

async function upsertAttemptMembership(client, scope, customerId, subscriptionId, attemptId, status, fail) {
  const result = await client.query(
    `INSERT INTO paid_memberships
      (site_id,user_id,plan_id,status,provider,provider_customer_id,provider_subscription_id,checkout_attempt_id)
     VALUES($1,$2,$3,$7,'stripe',$4,$5,$6)
     ON CONFLICT (checkout_attempt_id) WHERE checkout_attempt_id IS NOT NULL
     DO UPDATE SET
       status=CASE WHEN paid_memberships.status='pending' AND EXCLUDED.status='active'
                   THEN 'active' ELSE paid_memberships.status END,
       provider='stripe',
       provider_customer_id=COALESCE(EXCLUDED.provider_customer_id,paid_memberships.provider_customer_id),
       provider_subscription_id=COALESCE(EXCLUDED.provider_subscription_id,paid_memberships.provider_subscription_id),
       updated_at=now()
     WHERE (paid_memberships.provider_customer_id IS NULL OR EXCLUDED.provider_customer_id IS NULL OR paid_memberships.provider_customer_id=EXCLUDED.provider_customer_id)
       AND (paid_memberships.provider_subscription_id IS NULL OR EXCLUDED.provider_subscription_id IS NULL OR paid_memberships.provider_subscription_id=EXCLUDED.provider_subscription_id)
     RETURNING id,status,checkout_attempt_id`,
    [scope.siteId, scope.userId, scope.planId, customerId, subscriptionId, attemptId, status],
  );
  if (!result.rows[0]) {
    reconciliationFailure(
      fail,
      'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_MEMBERSHIP_BINDING',
      'The durable checkout attempt could not be linked to a membership row.',
      { attemptId },
    );
  }
  return result.rows[0];
}

async function reconcileMembershipCheckoutSuccess(client, { eventType, object, fail }) {
  const scope = membershipScope(object?.metadata || {}, fail);
  if (!scope) return false;

  const sessionId = checkoutSessionIdFrom(object.id);
  if (!sessionId) {
    reconciliationFailure(
      fail,
      'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_SESSION_ID',
      'The membership Checkout webhook has no valid Checkout Session ID.',
    );
  }
  const customerId = customerIdFrom(object.customer);
  const subscriptionId = subscriptionIdFrom(object.subscription);

  if (scope.attemptId) {
    await lockMembershipScope(client, scope);
    const attempt = await loadAttempt(client, scope, fail);
    const snapshot = assertCheckoutMode(attempt, object.mode, fail);
    if (snapshot.mode === 'subscription' && !subscriptionId) {
      reconciliationFailure(
        fail,
        'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_SUBSCRIPTION_ID',
        'A completed subscription Checkout Session has no subscription ID.',
        { attemptId: attempt.id },
      );
    }
    if (snapshot.mode === 'payment' && subscriptionId) {
      reconciliationFailure(
        fail,
        'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_MODE',
        'A one-time membership Checkout Session unexpectedly contains a subscription ID.',
        { attemptId: attempt.id },
      );
    }
    if (attempt.status === 'expired' || attempt.status === 'failed') {
      reconciliationFailure(
        fail,
        'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_TERMINAL',
        'A delayed successful Checkout event conflicts with a terminal checkout attempt.',
        { attemptId: attempt.id, status: attempt.status },
      );
    }
    assertAttemptProviderBindings(attempt, sessionId, customerId, subscriptionId, fail);

    const expiresAt = Number.isSafeInteger(object.expires_at) && object.expires_at > 0
      ? object.expires_at
      : null;
    const updated = await client.query(
      `UPDATE membership_checkout_attempts
          SET status='completed',
              stripe_checkout_session_id=COALESCE(stripe_checkout_session_id,$5),
              stripe_customer_id=COALESCE(stripe_customer_id,$6),
              stripe_subscription_id=COALESCE(stripe_subscription_id,$7),
              checkout_url=COALESCE(checkout_url,$8),
              provider_expires_at=COALESCE(provider_expires_at,to_timestamp(NULLIF($9,0))),
              dispatch_lease_token=NULL,
              dispatch_lease_until=NULL,
              last_error_code=NULL,
              updated_at=now()
        WHERE id=$1 AND site_id=$2 AND user_id=$3 AND plan_id=$4
          AND status NOT IN ('expired','failed')
          AND (stripe_checkout_session_id IS NULL OR stripe_checkout_session_id=$5)
          AND (stripe_subscription_id IS NULL OR $7 IS NULL OR stripe_subscription_id=$7)
        RETURNING id,status`,
      [attempt.id, scope.siteId, scope.userId, scope.planId, sessionId, customerId, subscriptionId, typeof object.url === 'string' ? object.url : null, expiresAt],
    );
    if (!updated.rows[0]) {
      reconciliationFailure(
        fail,
        'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_BINDING',
        'The Checkout Session could not be bound to its durable membership attempt.',
        { attemptId: attempt.id },
      );
    }

    await upsertAttemptMembership(client, scope, customerId, subscriptionId, attempt.id, 'active', fail);
    return true;
  }

  // Compatibility for sessions created before attempt metadata was deployed:
  // update only one uniquely matching pending/exact membership; never select
  // the newest row or create an unbound membership from ambiguous metadata.
  if (!['payment', 'subscription'].includes(object.mode)) {
    reconciliationFailure(
      fail,
      'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_MODE',
      'A legacy membership Checkout event has an invalid Checkout Session mode.',
    );
  }
  const target = await findLegacyMembership(client, scope, subscriptionId, fail);
  if (target.provider_customer_id && customerId && target.provider_customer_id !== customerId) {
    reconciliationFailure(
      fail,
      'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_CUSTOMER_CONFLICT',
      'The legacy membership customer does not match the Checkout Session customer.',
    );
  }
  const updated = await client.query(
    `UPDATE paid_memberships
        SET status=CASE WHEN status='pending' THEN 'active' ELSE status END,
            provider='stripe',
            provider_customer_id=COALESCE($5,provider_customer_id),
            provider_subscription_id=COALESCE($6,provider_subscription_id),
            updated_at=now()
      WHERE id=$1 AND site_id=$2 AND user_id=$3 AND plan_id=$4
      RETURNING id`,
    [target.id, scope.siteId, scope.userId, scope.planId, customerId, subscriptionId],
  );
  if (!updated.rows[0]) {
    reconciliationFailure(
      fail,
      'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_LEGACY_BINDING',
      'The legacy membership row no longer matches the signed webhook metadata.',
    );
  }
  return true;
}

async function attachMembershipCheckoutSession(client, { object, fail }) {
  const scope = membershipScope(object?.metadata || {}, fail);
  if (!scope) return false;
  if (!scope.attemptId) {
    reconciliationFailure(
      fail,
      'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_ATTEMPT_ID',
      'An operator-attached Checkout Session must identify its durable attempt.',
    );
  }

  const sessionId = checkoutSessionIdFrom(object.id);
  if (!sessionId || !['open', 'complete'].includes(object.status)) {
    reconciliationFailure(
      fail,
      'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_SESSION_STATE',
      'Only an open or completed Checkout Session can be attached to an unresolved attempt.',
      { attemptId: scope.attemptId },
    );
  }
  const customerId = customerIdFrom(object.customer);
  const subscriptionId = subscriptionIdFrom(object.subscription);

  await lockMembershipScope(client, scope);
  const attempt = await loadAttempt(client, scope, fail);
  const snapshot = assertCheckoutMode(attempt, object.mode, fail);
  if (snapshot.mode === 'payment' && subscriptionId) {
    reconciliationFailure(
      fail,
      'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_MODE',
      'A one-time membership Checkout Session unexpectedly contains a subscription ID.',
      { attemptId: attempt.id },
    );
  }
  if (snapshot.mode === 'subscription' && object.status === 'complete' && !subscriptionId) {
    reconciliationFailure(
      fail,
      'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_SUBSCRIPTION_ID',
      'A completed subscription Checkout Session has no subscription ID.',
      { attemptId: attempt.id },
    );
  }
  if (attempt.status === 'completed') {
    if (attempt.stripe_checkout_session_id === sessionId) return true;
    reconciliationFailure(
      fail,
      'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_TERMINAL',
      'A completed membership attempt cannot be rebound to another Checkout Session.',
      { attemptId: attempt.id },
    );
  }
  if (attempt.status === 'expired' || attempt.status === 'failed') {
    reconciliationFailure(
      fail,
      'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_TERMINAL',
      'A terminal membership attempt cannot be reopened by operator reconciliation.',
      { attemptId: attempt.id, status: attempt.status },
    );
  }
  if (
    attempt.status === 'dispatching' &&
    attempt.dispatch_lease_until &&
    new Date(attempt.dispatch_lease_until).getTime() > Date.now()
  ) {
    reconciliationFailure(
      fail,
      'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_BUSY',
      'The membership Checkout dispatch lease is still active.',
      { attemptId: attempt.id },
    );
  }

  assertAttemptProviderBindings(attempt, sessionId, customerId, subscriptionId, fail);
  if (attempt.stripe_customer_id && attempt.stripe_customer_id !== customerId) {
    reconciliationFailure(
      fail,
      'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_CUSTOMER_CONFLICT',
      'The retrieved Checkout Session customer does not match the existing attempt binding.',
      { attemptId: attempt.id },
    );
  }
  if (attempt.stripe_subscription_id && attempt.stripe_subscription_id !== subscriptionId) {
    reconciliationFailure(
      fail,
      'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_SUBSCRIPTION_CONFLICT',
      'The retrieved Checkout Session subscription does not match the existing attempt binding.',
      { attemptId: attempt.id },
    );
  }

  const expiresAt = Number.isSafeInteger(object.expires_at) && object.expires_at > 0
    ? object.expires_at
    : null;
  const updated = await client.query(
    `UPDATE membership_checkout_attempts
        SET status='session_created',
            stripe_checkout_session_id=COALESCE(stripe_checkout_session_id,$5),
            stripe_customer_id=COALESCE(stripe_customer_id,$6),
            stripe_subscription_id=COALESCE(stripe_subscription_id,$7),
            checkout_url=COALESCE($8,checkout_url),
            provider_expires_at=COALESCE(provider_expires_at,to_timestamp(NULLIF($9,0))),
            dispatch_lease_token=NULL,
            dispatch_lease_until=NULL,
            last_error_code=NULL,
            updated_at=now()
      WHERE id=$1 AND site_id=$2 AND user_id=$3 AND plan_id=$4
        AND status IN ('prepared','dispatching','outcome_unknown','session_created')
        AND (stripe_checkout_session_id IS NULL OR stripe_checkout_session_id=$5)
        AND (stripe_customer_id IS NULL OR $6 IS NULL OR stripe_customer_id=$6)
        AND (stripe_subscription_id IS NULL OR $7 IS NULL OR stripe_subscription_id=$7)
      RETURNING id,status`,
    [
      attempt.id,
      scope.siteId,
      scope.userId,
      scope.planId,
      sessionId,
      customerId,
      subscriptionId,
      typeof object.url === 'string' ? object.url : null,
      expiresAt,
    ],
  );
  if (!updated.rows[0]) {
    reconciliationFailure(
      fail,
      'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_BINDING',
      'The Checkout Session could not be attached to its durable membership attempt.',
      { attemptId: attempt.id },
    );
  }

  // Attaching a provider session is not proof of payment. Preserve pending
  // access until the normal successful webhook reconciliation path runs.
  await upsertAttemptMembership(
    client,
    scope,
    customerId,
    subscriptionId,
    attempt.id,
    'pending',
    fail,
  );
  return true;
}

async function reconcileMembershipCheckoutFailure(client, { eventType, object, fail }) {
  const scope = membershipScope(object?.metadata || {}, fail);
  if (!scope) return false;

  const sessionId = checkoutSessionIdFrom(object.id);
  if (!sessionId) {
    reconciliationFailure(
      fail,
      'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_SESSION_ID',
      'The membership Checkout failure event has no valid Checkout Session ID.',
    );
  }
  const customerId = customerIdFrom(object.customer);
  const subscriptionId = subscriptionIdFrom(object.subscription);
  const nextStatus = eventType === 'checkout.session.expired' ? 'expired' : 'failed';

  if (scope.attemptId) {
    await lockMembershipScope(client, scope);
    const attempt = await loadAttempt(client, scope, fail);
    assertCheckoutMode(attempt, object.mode, fail);
    assertAttemptProviderBindings(attempt, sessionId, customerId, subscriptionId, fail);

    if (attempt.status === 'completed' || attempt.status === 'expired' || attempt.status === 'failed') {
      return true;
    }

    const linkedMembership = await client.query(
      `SELECT id,status,provider_subscription_id,provider_customer_id
         FROM paid_memberships
        WHERE site_id=$1 AND user_id=$2 AND plan_id=$3 AND checkout_attempt_id=$4
        FOR UPDATE`,
      [scope.siteId, scope.userId, scope.planId, attempt.id],
    );
    if (linkedMembership.rows[0]?.status === 'active') {
      const linked = linkedMembership.rows[0];
      if ((linked.provider_subscription_id && subscriptionId && linked.provider_subscription_id !== subscriptionId)
        || (linked.provider_customer_id && customerId && linked.provider_customer_id !== customerId)) {
        reconciliationFailure(
          fail,
          'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_BINDING',
          'The active membership provider identifiers conflict with the Checkout failure event.',
          { attemptId: attempt.id },
        );
      }
      // A subscription lifecycle event already established active access for
      // this exact attempt. A delayed Checkout failure event cannot reverse it.
      await client.query(
        `UPDATE membership_checkout_attempts
            SET status='completed',
                stripe_checkout_session_id=COALESCE(stripe_checkout_session_id,$5),
                stripe_customer_id=COALESCE(stripe_customer_id,$6),
                stripe_subscription_id=COALESCE(stripe_subscription_id,$7),
                dispatch_lease_token=NULL,dispatch_lease_until=NULL,
                last_error_code=NULL,updated_at=now()
          WHERE id=$1 AND site_id=$2 AND user_id=$3 AND plan_id=$4
            AND status NOT IN ('expired','failed')
            AND (stripe_checkout_session_id IS NULL OR stripe_checkout_session_id=$5)
            AND (stripe_subscription_id IS NULL OR $7 IS NULL OR stripe_subscription_id=$7)`,
        [attempt.id, scope.siteId, scope.userId, scope.planId, sessionId, customerId, subscriptionId],
      );
      return true;
    }

    const updated = await client.query(
      `UPDATE membership_checkout_attempts
          SET status=$8,
              stripe_checkout_session_id=COALESCE(stripe_checkout_session_id,$5),
              stripe_customer_id=COALESCE(stripe_customer_id,$6),
              stripe_subscription_id=COALESCE(stripe_subscription_id,$7),
              dispatch_lease_token=NULL,
              dispatch_lease_until=NULL,
              last_error_code=$9,
              updated_at=now()
        WHERE id=$1 AND site_id=$2 AND user_id=$3 AND plan_id=$4
          AND status NOT IN ('completed','expired','failed')
          AND (stripe_checkout_session_id IS NULL OR stripe_checkout_session_id=$5)
          AND (stripe_subscription_id IS NULL OR $7 IS NULL OR stripe_subscription_id=$7)
        RETURNING id,status`,
      [attempt.id, scope.siteId, scope.userId, scope.planId, sessionId, customerId, subscriptionId, nextStatus, eventType],
    );
    if (!updated.rows[0]) {
      reconciliationFailure(
        fail,
        'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_BINDING',
        'The Checkout failure event could not be bound to its durable membership attempt.',
        { attemptId: attempt.id },
      );
    }

    await client.query(
      `UPDATE paid_memberships
          SET status='expired',updated_at=now()
        WHERE site_id=$1 AND user_id=$2 AND plan_id=$3
          AND checkout_attempt_id=$4 AND status='pending'`,
      [scope.siteId, scope.userId, scope.planId, attempt.id],
    );
    return true;
  }

  const target = await findLegacyMembership(client, scope, subscriptionId, fail);
  if (target.status !== 'pending') return true;
  if (target.provider_customer_id && customerId && target.provider_customer_id !== customerId) {
    reconciliationFailure(
      fail,
      'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_CUSTOMER_CONFLICT',
      'The legacy membership customer does not match the Checkout failure event.',
    );
  }
  const updated = await client.query(
    `UPDATE paid_memberships
        SET status=CASE WHEN status='pending' THEN 'expired' ELSE status END,
            updated_at=now()
      WHERE id=$1 AND site_id=$2 AND user_id=$3 AND plan_id=$4 AND status='pending'
      RETURNING id`,
    [target.id, scope.siteId, scope.userId, scope.planId],
  );
  if (!updated.rows[0]) {
    reconciliationFailure(
      fail,
      'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_LEGACY_BINDING',
      'The legacy membership row no longer matches the signed Checkout failure event.',
    );
  }
  return true;
}

function subscriptionStatus(status) {
  if (status === 'canceled') return 'cancelled';
  if (['active', 'trialing'].includes(status)) return 'active';
  if (status === 'past_due') return 'past_due';
  if (status === 'paused') return 'paused';
  if (['unpaid', 'incomplete_expired'].includes(status)) return 'expired';
  if (status === 'incomplete') return 'pending';
  return null;
}

function subscriptionPeriods(current) {
  const items = Array.isArray(current.items?.data) ? current.items.data : [];
  const starts = items.map(item => item?.current_period_start).filter(value => Number.isSafeInteger(value) && value > 0);
  const ends = items.map(item => item?.current_period_end).filter(value => Number.isSafeInteger(value) && value > 0);
  const start = Number.isSafeInteger(current.current_period_start) && current.current_period_start > 0
    ? current.current_period_start
    : starts.length ? Math.max(...starts) : 0;
  const end = Number.isSafeInteger(current.current_period_end) && current.current_period_end > 0
    ? current.current_period_end
    : ends.length ? Math.min(...ends) : 0;
  return { start, end };
}

async function reconcileMembershipSubscription(client, {
  metadata,
  subscriptionId,
  secretKey,
  fetchImpl,
  fail,
}) {
  const scope = membershipScope(metadata || {}, fail);
  if (!scope) return false;
  if (!SUBSCRIPTION_RE.test(subscriptionId || '')) {
    reconciliationFailure(
      fail,
      'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_SUBSCRIPTION_ID',
      'The membership subscription webhook has no valid subscription ID.',
    );
  }

  let target;
  let attempt = null;
  if (scope.attemptId) {
    await lockMembershipScope(client, scope);
    attempt = await loadAttempt(client, scope, fail);
    const snapshot = snapshotFromAttempt(attempt, fail);
    if (snapshot.mode !== 'subscription') {
      reconciliationFailure(
        fail,
        'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_MODE',
        'A subscription event does not match the durable membership purchase mode.',
        { attemptId: attempt.id },
      );
    }
    if (attempt.status === 'expired' || attempt.status === 'failed') {
      reconciliationFailure(
        fail,
        'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_TERMINAL',
        'A subscription event conflicts with a terminal membership checkout attempt.',
        { attemptId: attempt.id, status: attempt.status },
      );
    }
    if (attempt.stripe_subscription_id && attempt.stripe_subscription_id !== subscriptionId) {
      reconciliationFailure(
        fail,
        'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_SUBSCRIPTION_CONFLICT',
        'The subscription ID is already bound to a different membership checkout attempt.',
        { attemptId: attempt.id },
      );
    }

    const currentCustomerId = customerIdFrom(metadata.customer);
    if (attempt.stripe_customer_id && currentCustomerId && attempt.stripe_customer_id !== currentCustomerId) {
      reconciliationFailure(
        fail,
        'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_CUSTOMER_CONFLICT',
        'The subscription customer does not match the durable membership checkout attempt.',
        { attemptId: attempt.id },
      );
    }
    const pending = await upsertAttemptMembership(
      client,
      scope,
      currentCustomerId,
      subscriptionId,
      attempt.id,
      'pending',
      fail,
    );
    target = pending;

    const bound = await client.query(
      `UPDATE membership_checkout_attempts
          SET stripe_subscription_id=COALESCE(stripe_subscription_id,$5),
              stripe_customer_id=COALESCE(stripe_customer_id,$6),
              updated_at=now()
        WHERE id=$1 AND site_id=$2 AND user_id=$3 AND plan_id=$4
          AND (stripe_subscription_id IS NULL OR stripe_subscription_id=$5)
        RETURNING id`,
      [attempt.id, scope.siteId, scope.userId, scope.planId, subscriptionId, currentCustomerId],
    );
    if (!bound.rows[0]) {
      reconciliationFailure(
        fail,
        'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_SUBSCRIPTION_CONFLICT',
        'The provider subscription could not be bound to its durable membership attempt.',
        { attemptId: attempt.id },
      );
    }
  } else {
    target = await findLegacyMembership(client, scope, subscriptionId, fail);
  }

  // Subscription events are snapshots; fetch the canonical provider state
  // while the exact attempt/membership rows are locked.
  let current;
  try {
    current = await retrieveStripeSubscription({
      secretKey,
      subscriptionId,
      fetchImpl,
    });
  } catch {
    throw fail(
      503,
      'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_SUBSCRIPTION_RETRIEVAL',
      'The current Stripe subscription state could not be verified; retry webhook reconciliation.',
      { subscriptionId },
    );
  }
  const currentMetadata = current.metadata || {};
  const currentCustomerId = customerIdFrom(current.customer);
  const bindingMatches = current.id === subscriptionId &&
    currentMetadata.purchase_type === 'membership' &&
    currentMetadata.site_id === scope.siteId &&
    currentMetadata.user_id === scope.userId &&
    currentMetadata.membership_plan_id === scope.planId &&
    (scope.attemptId
      ? currentMetadata.checkout_attempt_id === scope.attemptId
      : !currentMetadata.checkout_attempt_id);
  const status = subscriptionStatus(current.status);
  if (
    (target.provider_customer_id && currentCustomerId && target.provider_customer_id !== currentCustomerId) ||
    (customerIdFrom(metadata.customer) && currentCustomerId && customerIdFrom(metadata.customer) !== currentCustomerId) ||
    !bindingMatches || !status
  ) {
    reconciliationFailure(
      fail,
      'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_CONFLICT',
      'The current Stripe subscription metadata or status contradicts the signed membership webhook.',
      scope.attemptId ? { attemptId: scope.attemptId } : undefined,
    );
  }

  const { start, end } = subscriptionPeriods(current);
  const cancelAtPeriodEnd = typeof current.cancel_at_period_end === 'boolean'
    ? current.cancel_at_period_end
    : null;
  const customerId = customerIdFrom(current.customer) || customerIdFrom(metadata.customer);

  const updated = await client.query(
    `UPDATE paid_memberships
        SET provider='stripe',
            provider_customer_id=COALESCE($10,provider_customer_id),
            provider_subscription_id=$5,
            status=$6,
            cancel_at_period_end=COALESCE($7,cancel_at_period_end),
            current_period_start=COALESCE(to_timestamp(NULLIF($8,0)),current_period_start),
            current_period_end=COALESCE(to_timestamp(NULLIF($9,0)),current_period_end),
            updated_at=now()
      WHERE id=$1 AND site_id=$2 AND user_id=$3 AND plan_id=$4
        AND provider='stripe'
        AND (provider_subscription_id IS NULL OR provider_subscription_id=$5)
        AND ($11::uuid IS NULL OR checkout_attempt_id=$11)
      RETURNING id`,
    [
      target.id,
      scope.siteId,
      scope.userId,
      scope.planId,
      subscriptionId,
      status,
      cancelAtPeriodEnd,
      start,
      end,
      customerId,
      scope.attemptId,
    ],
  );
  if (!updated.rows[0]) {
    reconciliationFailure(
      fail,
      'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_MEMBERSHIP_BINDING',
      'The current Stripe subscription could not be applied to its exact membership row.',
      scope.attemptId ? { attemptId: scope.attemptId } : undefined,
    );
  }

  return true;
}

module.exports = {
  attachMembershipCheckoutSession,
  reconcileMembershipCheckoutSuccess,
  reconcileMembershipCheckoutFailure,
  reconcileMembershipSubscription,
};
