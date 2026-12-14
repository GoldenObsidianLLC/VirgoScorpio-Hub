'use strict';

const { randomUUID } = require('node:crypto');
const { normalizeCart, validateProduct, calculateLineTotal } = require('../../../packages/commerce/src/validation');
const { createStripeCheckoutSession, createStripeRefund, normalizeStripeRefundStatus } = require('../../../packages/billing/src/stripe');
const { releaseOrderStockReservations } = require('../../../packages/commerce/src/stock-reservations');
const { isBoundedJsonObject } = require('./request-validation');
const { withTransaction } = require('../../../packages/db/src/transaction');
const {
  validateMembershipCheckoutIdempotencyKey,
  digestMembershipCheckoutKey,
  buildMembershipCheckoutSnapshot,
  fingerprintMembershipCheckoutSnapshot,
} = require('../../../packages/billing/src/membership-checkout-attempts');
const { resolveStripeAccountContext } = require('../../../packages/billing/src/membership-checkout-reconciliation');
const {
  handleMembershipCheckoutReconciliationDiagnostic,
  handleMembershipCheckoutReconciliationAction,
} = require('../../../packages/billing/src/membership-checkout-reconciliation-service');

const MEMBERSHIP_CHECKOUT_DISPATCH_LEASE_SECONDS = 30;
// Stripe API v1 can prune idempotency keys after they are at least 24 hours
// old. Stop automatic ambiguous retries one hour earlier so a retry can never
// silently become a second Checkout Session after provider-side key pruning.
const STRIPE_IDEMPOTENCY_SAFE_REPLAY_WINDOW_HOURS = 23;

function stripeIdempotencyReplayIsSafe(attempt) {
  // The timestamp comparison is evaluated by PostgreSQL's clock, avoiding
  // cross-node application clock skew in this multi-instance API.
  return attempt.stripe_idempotency_replay_safe === true;
}

function membershipCheckoutAttemptSnapshot(attempt) {
  if (typeof attempt.plan_snapshot === 'string') {
    try { return JSON.parse(attempt.plan_snapshot); } catch {}
  }
  return attempt.plan_snapshot;
}

function membershipCheckoutAttemptState(attempt) {
  return {
    attemptId: attempt.id,
    status: attempt.status,
    ...(attempt.checkout_url ? { checkoutUrl: attempt.checkout_url } : {}),
  };
}

async function handleMembershipCheckout(ctx, siteId, body) {
  const {
    req, res, actor, sendJson, fail, requestId, localPool, env,
    assertSiteCapabilityInTransaction,
  } = ctx;
  let clientKey;
  try {
    clientKey = validateMembershipCheckoutIdempotencyKey(req.headers?.['idempotency-key']);
  } catch (error) {
    throw fail(error.statusCode || 400, error.code || 'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_IDEMPOTENCY_KEY', error.message);
  }

  if (typeof body.planId !== 'string' || !/^[0-9a-f-]{36}$/i.test(body.planId)) {
    throw fail(422, 'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_PLAN_INVALID', 'A valid membership plan ID is required.');
  }

  const userId = actor.user.id;
  const planId = body.planId;
  const clientKeyDigest = digestMembershipCheckoutKey(clientKey);
  const dispatchLeaseToken = randomUUID();

  const decision = await withTransaction(localPool, async client => {
    await assertSiteCapabilityInTransaction(client, ctx, siteId, actor.user.id, 'memberships:manage');
    // Serialize active-membership and unresolved-attempt checks for this exact
    // tenant/user/plan tuple. Webhook reconciliation uses the same lock order.
    await client.query(
      'SELECT pg_advisory_xact_lock(hashtext($1))',
      [`membership-checkout:${siteId}:${userId}:${planId}`],
    );

    const existingResult = await client.query(
      `SELECT *,
              dispatch_started_at IS NOT NULL
                AND dispatch_started_at > clock_timestamp() - ($5 * interval '1 hour')
                AS stripe_idempotency_replay_safe
         FROM membership_checkout_attempts
        WHERE site_id=$1 AND user_id=$2 AND plan_id=$3 AND client_key_digest=$4
        FOR UPDATE`,
      [siteId, userId, planId, clientKeyDigest, STRIPE_IDEMPOTENCY_SAFE_REPLAY_WINDOW_HOURS],
    );
    let attempt = existingResult.rows[0] || null;
    let isReplay = Boolean(attempt);

    if (attempt) {
      const snapshot = membershipCheckoutAttemptSnapshot(attempt);
      let fingerprint;
      try {
        fingerprint = fingerprintMembershipCheckoutSnapshot(snapshot);
      } catch {
        throw fail(409, 'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_ATTEMPT_CORRUPT', 'The existing membership checkout attempt cannot be safely reconciled.', membershipCheckoutAttemptState(attempt));
      }
      if (fingerprint !== attempt.request_fingerprint) {
        throw fail(409, 'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_IDEMPOTENCY_CONFLICT', 'This Idempotency-Key is bound to a different membership purchase snapshot.', membershipCheckoutAttemptState(attempt));
      }

      if (attempt.status === 'completed') return { attempt, action: 'completed', isReplay };
      if (attempt.status === 'session_created' && attempt.checkout_url && attempt.stripe_checkout_session_id) return { attempt, action: 'replay', isReplay };
      if (attempt.status === 'session_created') {
        await client.query(
          `UPDATE membership_checkout_attempts
              SET status='outcome_unknown',last_error_code='missing_saved_session_binding',updated_at=now()
            WHERE site_id=$1 AND id=$2 AND status='session_created'
              AND (checkout_url IS NULL OR stripe_checkout_session_id IS NULL)`,
          [siteId, attempt.id],
        );
        attempt.status = 'outcome_unknown';
      }
      if (attempt.status === 'expired' || attempt.status === 'failed') {
        return { attempt, action: 'terminal', isReplay };
      }
      if (attempt.status === 'dispatching') {
        const leaseUntil = attempt.dispatch_lease_until instanceof Date
          ? attempt.dispatch_lease_until.getTime()
          : new Date(attempt.dispatch_lease_until).getTime();
        if (Number.isFinite(leaseUntil) && leaseUntil > Date.now()) {
          return { attempt, action: 'leased', isReplay };
        }
      } else if (!['prepared', 'outcome_unknown'].includes(attempt.status)) {
        throw fail(409, 'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_ATTEMPT_STATE', 'The membership checkout attempt is in an unsupported state.', membershipCheckoutAttemptState(attempt));
      }

      // Stripe API v1 only guarantees idempotency-key retention for at least
      // 24 hours. Once the conservative 23-hour replay window has elapsed, a
      // repeated POST could create a second Checkout Session if Stripe pruned
      // the key. Keep the durable attempt unresolved and fail closed instead.
      if (
        ['dispatching', 'outcome_unknown'].includes(attempt.status)
        && !stripeIdempotencyReplayIsSafe(attempt)
      ) {
        const blocked = await client.query(
          `UPDATE membership_checkout_attempts
              SET status='outcome_unknown',
                  dispatch_lease_token=NULL,
                  dispatch_lease_until=NULL,
                  last_error_code='stripe_idempotency_window_elapsed',
                  updated_at=now()
            WHERE site_id=$1 AND id=$2
              AND status IN ('dispatching','outcome_unknown')
            RETURNING *`,
          [siteId, attempt.id],
        );
        return {
          attempt: blocked.rows[0] || attempt,
          action: 'reconciliation_required',
          isReplay,
        };
      }
    } else {
      const planResult = await client.query(
        `SELECT id,name,description,price_minor,currency,interval_unit,interval_count
           FROM membership_plans
          WHERE site_id=$1 AND id=$2 AND active=true
          FOR SHARE`,
        [siteId, planId],
      );
      const plan = planResult.rows[0];
      if (!plan) {
        throw fail(404, 'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_PLAN_NOT_FOUND', 'Membership plan not found.');
      }

      const snapshot = buildMembershipCheckoutSnapshot(plan);
      const requestFingerprint = fingerprintMembershipCheckoutSnapshot(snapshot);

      const activeMembership = await client.query(
        `SELECT id
           FROM paid_memberships
          WHERE site_id=$1 AND user_id=$2 AND plan_id=$3 AND status='active'
          LIMIT 1
          FOR UPDATE`,
        [siteId, userId, planId],
      );
      if (activeMembership.rows[0]) {
        throw fail(409, 'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_ACTIVE', 'An active membership already exists for this plan.', { membershipId: activeMembership.rows[0].id });
      }

      const unresolved = await client.query(
        `SELECT id,status
           FROM membership_checkout_attempts
          WHERE site_id=$1 AND user_id=$2 AND plan_id=$3
            AND status IN ('prepared','dispatching','outcome_unknown','session_created')
          LIMIT 1
          FOR UPDATE`,
        [siteId, userId, planId],
      );
      if (unresolved.rows[0]) {
        throw fail(409, 'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_ATTEMPT_EXISTS', 'An unresolved membership checkout attempt already exists. Retry that purchase with its original Idempotency-Key.', { attemptId: unresolved.rows[0].id, status: unresolved.rows[0].status });
      }

      const attemptId = randomUUID();
      const inserted = await client.query(
        `INSERT INTO membership_checkout_attempts
          (id,site_id,user_id,plan_id,client_key_digest,request_fingerprint,
           stripe_idempotency_key,status,plan_snapshot)
         VALUES($1,$2,$3,$4,$5,$6,$7,'prepared',$8::jsonb)
         RETURNING *`,
        [
          attemptId,
          siteId,
          userId,
          planId,
          clientKeyDigest,
          requestFingerprint,
          `vsh_mem_${attemptId}`,
          JSON.stringify(snapshot),
        ],
      );
      attempt = inserted.rows[0];
      if (!attempt) {
        throw fail(500, 'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_ATTEMPT_CREATE', 'Membership checkout attempt could not be persisted.');
      }
      isReplay = false;
    }

    // The row is durable before dispatch. A lease permits safe recovery after a
    // process crash; every reclaim uses the same attempt-derived Stripe key.
    // A missing first-dispatch timestamp identifies an attempt that has never
    // been sent to Stripe; only that case may establish its trusted account.
    const firstDispatch = attempt.status === 'prepared' && !attempt.dispatch_started_at;
    const claimed = await client.query(
      `UPDATE membership_checkout_attempts
          SET status='dispatching',
              dispatch_lease_token=$3,
              dispatch_lease_until=now() + ($4::int * interval '1 second'),
              dispatch_started_at=COALESCE(dispatch_started_at,now()),
              last_error_code=NULL,
              updated_at=now()
        WHERE site_id=$1 AND id=$2
          AND (status IN ('prepared','outcome_unknown')
               OR (status='dispatching' AND dispatch_lease_until <= now()))
        RETURNING *`,
      [siteId, attempt.id, dispatchLeaseToken, MEMBERSHIP_CHECKOUT_DISPATCH_LEASE_SECONDS],
    );
    if (claimed.rows[0]) {
      return { attempt: claimed.rows[0], action: 'dispatch', isReplay, dispatchLeaseToken, firstDispatch };
    }

    const latestResult = await client.query(
      'SELECT * FROM membership_checkout_attempts WHERE site_id=$1 AND id=$2 FOR UPDATE',
      [siteId, attempt.id],
    );
    const latest = latestResult.rows[0] || attempt;
    if (latest.status === 'completed') return { attempt: latest, action: 'completed', isReplay };
    if (latest.status === 'session_created') return { attempt: latest, action: 'replay', isReplay };
    if (latest.status === 'expired' || latest.status === 'failed') return { attempt: latest, action: 'terminal', isReplay };
    return { attempt: latest, action: 'leased', isReplay };
  });

  if (decision.action === 'completed') {
    return sendJson(res, 200, {
      ...membershipCheckoutAttemptState(decision.attempt),
      checkoutUrl: null,
      paymentComplete: true,
      idempotentReplay: true,
      requestId,
    });
  }
  if (decision.action === 'replay') {
    return sendJson(res, 200, {
      ...membershipCheckoutAttemptState(decision.attempt),
      idempotentReplay: true,
      requestId,
    });
  }
  if (decision.action === 'terminal') {
    throw fail(
      409,
      decision.attempt.status === 'expired'
        ? 'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_CHECKOUT_EXPIRED'
        : 'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_CHECKOUT_FAILED',
      'This membership checkout attempt is terminal. Start a new intended purchase with a new Idempotency-Key.',
      membershipCheckoutAttemptState(decision.attempt),
    );
  }
  if (decision.action === 'reconciliation_required') {
    throw fail(
      409,
      'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_REQUIRED',
      'The Stripe idempotency replay window may have elapsed. Automatic retry is disabled until the provider outcome is manually reconciled.',
      {
        ...membershipCheckoutAttemptState(decision.attempt),
        manualReconciliationRequired: true,
        retryWithSameKey: false,
      },
    );
  }
  if (decision.action === 'leased') {
    if (typeof res.setHeader === 'function') res.setHeader('retry-after', '2');
    return sendJson(res, 202, {
      ...membershipCheckoutAttemptState(decision.attempt),
      retryWithSameKey: true,
      retryAfterSeconds: 2,
      requestId,
    });
  }

  const attempt = decision.attempt;
  const releaseDispatchLease = async (nextStatus, errorCode) => withTransaction(localPool, async client => {
    await client.query(
      `UPDATE membership_checkout_attempts
          SET status=$4,
              dispatch_lease_token=NULL,
              dispatch_lease_until=NULL,
              dispatch_started_at=CASE WHEN $4='prepared' THEN NULL ELSE dispatch_started_at END,
              last_error_code=$5,
              updated_at=now()
        WHERE site_id=$1 AND id=$2 AND status='dispatching' AND dispatch_lease_token=$3`,
      [siteId, attempt.id, decision.dispatchLeaseToken, nextStatus, String(errorCode || 'stripe_account_context_unavailable').slice(0, 120)],
    );
  });

  // Historical ambiguous attempts without persisted provider identity must
  // remain unresolved. Never bind them to whichever account happens to be
  // configured today.
  if (!decision.firstDispatch && (!attempt.stripe_account_id || typeof attempt.stripe_livemode !== 'boolean')) {
    await releaseDispatchLease('outcome_unknown', 'stripe_account_context_missing');
    throw fail(
      409,
      'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_REQUIRED',
      'This attempt predates trusted Stripe account binding and requires explicit operator review.',
      { ...membershipCheckoutAttemptState(attempt), manualReconciliationRequired: true, retryWithSameKey: false },
    );
  }

  let accountContext;
  try {
    accountContext = await resolveStripeAccountContext({
      secretKey: env.STRIPE_SECRET_KEY,
      expectedAccountId: env.STRIPE_ACCOUNT_ID || null,
      fetchImpl: ctx.stripeFetch || fetch,
    });
  } catch (error) {
    await releaseDispatchLease(decision.firstDispatch ? 'prepared' : 'outcome_unknown', error.code);
    if (decision.firstDispatch) {
      throw fail(
        error.statusCode || 503,
        error.code || 'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_PROVIDER',
        'Stripe account identity could not be verified. No Checkout Session was dispatched.',
        membershipCheckoutAttemptState({ ...attempt, status: 'prepared' }),
      );
    }
    throw fail(
      409,
      'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_REQUIRED',
      'The original Stripe account identity cannot be verified; automatic replay remains blocked.',
      { ...membershipCheckoutAttemptState(attempt), manualReconciliationRequired: true, retryWithSameKey: false },
    );
  }

  if (!decision.firstDispatch && (
    attempt.stripe_account_id !== accountContext.accountId ||
    attempt.stripe_livemode !== accountContext.livemode
  )) {
    await releaseDispatchLease('outcome_unknown', 'stripe_account_context_conflict');
    throw fail(
      409,
      'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_REQUIRED',
      'The configured Stripe account or mode differs from the account bound to this attempt.',
      { ...membershipCheckoutAttemptState(attempt), manualReconciliationRequired: true, retryWithSameKey: false },
    );
  }

  if (decision.firstDispatch) {
    const bound = await withTransaction(localPool, async client => {
      await assertSiteCapabilityInTransaction(client, ctx, siteId, actor.user.id, 'memberships:manage');
      await client.query(
        'SELECT pg_advisory_xact_lock(hashtext($1))',
        [`membership-checkout:${siteId}:${userId}:${planId}`],
      );
      const result = await client.query(
        `UPDATE membership_checkout_attempts
            SET stripe_account_id=COALESCE(stripe_account_id,$3),
                stripe_livemode=COALESCE(stripe_livemode,$4),
                updated_at=now()
          WHERE site_id=$1 AND id=$2 AND status='dispatching'
            AND dispatch_lease_token=$5
            AND (stripe_account_id IS NULL OR stripe_account_id=$3)
            AND (stripe_livemode IS NULL OR stripe_livemode=$4)
          RETURNING *`,
        [siteId, attempt.id, accountContext.accountId, accountContext.livemode, decision.dispatchLeaseToken],
      );
      return result.rows[0] || null;
    });
    if (!bound) {
      await releaseDispatchLease('prepared', 'stripe_account_context_conflict');
      throw fail(
        409,
        'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_REQUIRED',
        'The attempt could not be bound to the authenticated Stripe account safely.',
        { ...membershipCheckoutAttemptState({ ...attempt, status: 'prepared' }), manualReconciliationRequired: true },
      );
    }
    Object.assign(attempt, bound);
  }

  const snapshot = membershipCheckoutAttemptSnapshot(attempt);
  const metadata = {
    site_id: siteId,
    membership_plan_id: attempt.plan_id,
    user_id: userId,
    purchase_type: 'membership',
    checkout_attempt_id: attempt.id,
  };

  let checkout;
  try {
    checkout = await createStripeCheckoutSession({
      secretKey: env.STRIPE_SECRET_KEY,
      mode: snapshot.mode,
      lineItems: [{
        currency: snapshot.currency,
        unitAmount: snapshot.priceMinor,
        quantity: 1,
        name: snapshot.name,
        ...(snapshot.description ? { description: snapshot.description } : {}),
        ...(snapshot.mode === 'subscription'
          ? { interval: snapshot.intervalUnit, intervalCount: snapshot.intervalCount }
          : {}),
      }],
      successUrl: env.STRIPE_CHECKOUT_SUCCESS_URL,
      cancelUrl: env.STRIPE_CHECKOUT_CANCEL_URL,
      customerEmail: actor.user.email,
      metadata,
      subscriptionMetadata: snapshot.mode === 'subscription' ? metadata : null,
      idempotencyKey: attempt.stripe_idempotency_key,
      timeoutMs: 10_000,
      fetchImpl: ctx.stripeFetch || fetch,
    });
  } catch (error) {
    const ambiguous = error.code === 'ERR_VIRGOSCORPIO_HUB_BILLING_OUTCOME_UNKNOWN';
    const preflight = error.statusCode < 500
      || ['ERR_VIRGOSCORPIO_HUB_BILLING_DISABLED', 'ERR_VIRGOSCORPIO_HUB_BILLING_CONFIG'].includes(error.code);
    const nextStatus = ambiguous ? 'outcome_unknown' : preflight ? 'prepared' : 'failed';
    if (ambiguous && typeof res.setHeader === 'function') res.setHeader('retry-after', '2');
    await withTransaction(localPool, async client => {
      const stateUpdate = await client.query(
        `UPDATE membership_checkout_attempts
            SET status=$4,
                dispatch_lease_token=NULL,
                dispatch_lease_until=NULL,
                dispatch_started_at=CASE WHEN $4='prepared' THEN NULL ELSE dispatch_started_at END,
                last_error_code=$5,
                updated_at=now()
          WHERE site_id=$1 AND id=$2 AND status='dispatching' AND dispatch_lease_token=$3
          RETURNING id,status`,
        [siteId, attempt.id, decision.dispatchLeaseToken, nextStatus, String(error.code || 'ERR_VIRGOSCORPIO_HUB_BILLING_PROVIDER').slice(0, 120)],
      );
      if (nextStatus === 'failed' && stateUpdate.rows[0]) {
        await client.query(
          `UPDATE paid_memberships
              SET status='expired',updated_at=now()
            WHERE site_id=$1 AND user_id=$2 AND plan_id=$3
              AND checkout_attempt_id=$4 AND status='pending'`,
          [siteId, actor.user.id, snapshot.planId, attempt.id],
        );
      }
    });
    if (ambiguous) {
      return sendJson(res, 202, {
        ...membershipCheckoutAttemptState({ id: attempt.id, status: nextStatus }),
        retryWithSameKey: true,
        retryAfterSeconds: 2,
        requestId,
      });
    }
    throw fail(
      error.statusCode || 502,
      error.code || 'ERR_VIRGOSCORPIO_HUB_BILLING_PROVIDER',
      error.message || 'Membership checkout could not be created.',
      {
        ...membershipCheckoutAttemptState({ id: attempt.id, status: nextStatus }),
        ...(nextStatus === 'prepared' ? { retryWithSameKey: true } : {}),
      },
    );
  }

  const persisted = await withTransaction(localPool, async client => {
    const currentResult = await client.query(
      'SELECT * FROM membership_checkout_attempts WHERE site_id=$1 AND id=$2 FOR UPDATE',
      [siteId, attempt.id],
    );
    const current = currentResult.rows[0];
    if (!current) {
      throw fail(502, 'ERR_VIRGOSCORPIO_HUB_BILLING_OUTCOME_UNKNOWN', 'Stripe returned a Checkout Session but its durable attempt could not be found.');
    }
    if (['completed', 'expired', 'failed'].includes(current.status)) {
      return { attempt: current, membership: null };
    }
    if (current.status !== 'dispatching' || current.dispatch_lease_token !== decision.dispatchLeaseToken) {
      return { attempt: current, membership: null };
    }

    const savedResult = await client.query(
      `UPDATE membership_checkout_attempts
          SET status='session_created',
              stripe_checkout_session_id=$3,
              stripe_customer_id=$4,
              stripe_subscription_id=$5,
              checkout_url=$6,
              provider_expires_at=$7,
              dispatch_lease_token=NULL,
              dispatch_lease_until=NULL,
              last_error_code=NULL,
              updated_at=now()
        WHERE site_id=$1 AND id=$2
          AND status='dispatching' AND dispatch_lease_token=$8
        RETURNING *`,
      [
        siteId,
        attempt.id,
        checkout.id,
        checkout.customerId,
        checkout.subscriptionId,
        checkout.url,
        checkout.expiresAt || null,
        decision.dispatchLeaseToken,
      ],
    );
    const savedAttempt = savedResult.rows[0];
    if (!savedAttempt) {
      const latestResult = await client.query(
        'SELECT * FROM membership_checkout_attempts WHERE site_id=$1 AND id=$2 FOR UPDATE',
        [siteId, attempt.id],
      );
      return { attempt: latestResult.rows[0] || current, membership: null };
    }

    const membershipResult = await client.query(
      `INSERT INTO paid_memberships
        (site_id,user_id,plan_id,status,provider,provider_customer_id,provider_subscription_id,checkout_attempt_id)
       VALUES($1,$2,$3,'pending','stripe',$4,$5,$6)
       ON CONFLICT (checkout_attempt_id) WHERE checkout_attempt_id IS NOT NULL
       DO UPDATE SET
         provider_customer_id=COALESCE(paid_memberships.provider_customer_id,EXCLUDED.provider_customer_id),
         provider_subscription_id=COALESCE(paid_memberships.provider_subscription_id,EXCLUDED.provider_subscription_id),
         updated_at=now()
       RETURNING id,status,plan_id,provider_subscription_id,checkout_attempt_id`,
      [siteId, userId, planId, checkout.customerId, checkout.subscriptionId, attempt.id],
    );

    return { attempt: savedAttempt, membership: membershipResult.rows[0] || null };
  });

  if (persisted.attempt.status === 'completed') {
    return sendJson(res, 200, {
      ...membershipCheckoutAttemptState(persisted.attempt),
      checkoutUrl: null,
      paymentComplete: true,
      idempotentReplay: true,
      requestId,
    });
  }
  if (persisted.attempt.status === 'expired' || persisted.attempt.status === 'failed') {
    throw fail(409, 'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_CHECKOUT_TERMINAL', 'The membership checkout attempt reached a terminal state while Stripe was responding.');
  }
  if (persisted.attempt.status !== 'session_created') {
    if (typeof res.setHeader === 'function') res.setHeader('retry-after', '2');
    return sendJson(res, 202, {
      ...membershipCheckoutAttemptState(persisted.attempt),
      retryWithSameKey: true,
      retryAfterSeconds: 2,
      requestId,
    });
  }

  return sendJson(res, decision.isReplay ? 200 : 201, {
    ...membershipCheckoutAttemptState(persisted.attempt),
    membership: persisted.membership,
    ...(decision.isReplay ? { idempotentReplay: true } : {}),
    requestId,
  });
}

function productInput(body) {
  return { slug: body.slug, name: body.name, description: body.description || '', productType: body.productType || 'simple', status: body.status || 'draft', currency: body.currency || 'USD', priceMinor: body.priceMinor, compareAtPriceMinor: body.compareAtPriceMinor ?? null, sku: body.sku || null, inventoryQuantity: body.inventoryQuantity === undefined ? null : body.inventoryQuantity, stockStatus: body.stockStatus || (body.inventoryQuantity === 0 ? 'out_of_stock' : 'in_stock'), requiresShipping: body.requiresShipping === true, weightGrams: body.weightGrams ?? null, images: body.images || [], attributes: body.attributes || {}, metadata: body.metadata || {} };
}

const MAX_PENDING_CHECKOUTS_PER_CUSTOMER = 100;
const MAX_HELD_UNITS_PER_PRODUCT_PER_CUSTOMER = 1_000;

function positiveLimit(value, fallback, maximum) {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 1 && parsed <= maximum ? parsed : fallback;
}

function customerOrderHolderPredicate(customerParam, emailParam) {
  return `((${customerParam}::text IS NOT NULL AND o.customer_id::text=${customerParam}::text) OR (${customerParam}::text IS NULL AND lower(o.email)=${emailParam}::text))`;
}

function checkoutOrderResponse(row) {
  return { id: row.id, order_number: row.order_number, status: row.status, currency: row.currency, total_minor: row.total_minor, provider_session_id: row.provider_session_id || null, metadata: { checkoutUrl: row.metadata?.checkoutUrl || null, checkoutExpiresAt: row.metadata?.checkoutExpiresAt || null }, created_at: row.created_at };
}

/**
 * Handle the site-scoped commerce and membership route family.
 *
 * Interface: HTTP request/response, parsed URL, authenticated actor, site and
 * capability guards, bounded body reader, response/error constructors, and
 * the PostgreSQL/Stripe dependencies used by these routes. Every database
 * query retains its site predicate; payment state and inventory transitions
 * remain owned by their existing transactional persistence modules.
 * Returns false only when the path/method is not owned by this route family.
 */

async function handleCommerceRoute(ctx) {
  const { req, res, url, actor, siteIdFor, requireCapability, assertSiteCapabilityInTransaction, readJson, sendJson, fail, requestId, localPool, env, identity, maxBody } = ctx;
  const pathName = url.pathname;
  const method = req.method;
  const products=pathName.match(/^\/api\/v1\/sites\/([0-9a-f-]{36})\/products$/i);
  const product=pathName.match(/^\/api\/v1\/sites\/([0-9a-f-]{36})\/products\/([0-9a-f-]{36})$/i);
  if((products&&['GET','POST'].includes(method))||(product&&['GET','PUT','DELETE'].includes(method))){
    if(!localPool)throw fail(503,'ERR_VIRGOSCORPIO_HUB_DATABASE_DISABLED','Commerce requires PostgreSQL.');const siteId=products?.[1]||product[1];const body=['POST','PUT','DELETE'].includes(method)?await readJson(req,Math.min(maxBody,300_000)):{};await siteIdFor({ req, url, body, actor, routeSiteId: siteId });await requireCapability(actor,siteId,method==='GET'?'commerce:read':'commerce:manage');
    if(products&&method==='GET'){const products=await withTransaction(localPool,async client=>{await assertSiteCapabilityInTransaction(client,ctx,siteId,actor.user.id,'commerce:read');const result=await client.query('SELECT id,slug,name,description,product_type,status,currency,price_minor,compare_at_price_minor,sku,inventory_quantity,stock_status,requires_shipping,weight_grams,images,attributes,metadata,version,created_at,updated_at FROM commerce_products WHERE site_id=$1 AND ($2::text IS NULL OR status=$2) ORDER BY created_at DESC LIMIT $3 OFFSET $4',[siteId,url.searchParams.get('status'),Math.min(100,Math.max(1,Number(url.searchParams.get('limit'))||50)),Math.max(0,Number(url.searchParams.get('offset'))||0)]);return result.rows;});return sendJson(res,200,{products,requestId});}
    if(products&&method==='POST'){const input=productInput(body),validation=validateProduct(input,{requireStatus:true});if(!validation.valid)throw fail(422,validation.code,'Product validation failed.',validation.errors);const q=await localPool.query(`INSERT INTO commerce_products(site_id,slug,name,description,product_type,status,currency,price_minor,compare_at_price_minor,sku,inventory_quantity,stock_status,requires_shipping,weight_grams,images,attributes,metadata,created_by)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::jsonb,$16::jsonb,$17::jsonb,$18)
      RETURNING id,site_id,slug,name,description,product_type,status,currency,price_minor,compare_at_price_minor,sku,inventory_quantity,stock_status,requires_shipping,weight_grams,images,attributes,metadata,version,created_at,updated_at`,[siteId,input.slug,input.name.trim(),input.description,input.productType,input.status,input.currency,input.priceMinor,input.compareAtPriceMinor,input.sku,input.inventoryQuantity,input.stockStatus,input.requiresShipping,input.weightGrams,JSON.stringify(input.images),JSON.stringify(input.attributes),JSON.stringify(input.metadata),actor.user.id||null]);return sendJson(res,201,{product:q.rows[0],requestId});}
    if(product&&method==='GET'){const saved=await withTransaction(localPool,async client=>{await assertSiteCapabilityInTransaction(client,ctx,siteId,actor.user.id,'commerce:read');const q=await client.query('SELECT * FROM commerce_products WHERE site_id=$1 AND id=$2',[siteId,product[2]]);return q.rows[0]||null;});if(!saved)throw fail(404,'ERR_VIRGOSCORPIO_HUB_PRODUCT_NOT_FOUND','Product not found.');return sendJson(res,200,{product:saved,requestId});}
    if(product&&method==='DELETE'){const q=await localPool.query("UPDATE commerce_products SET status='archived',version=version+1,updated_at=now() WHERE site_id=$1 AND id=$2 AND version=$3 RETURNING id,status,version",[siteId,product[2],Number(body.expectedVersion)]);if(!q.rows[0])throw fail(409,'ERR_VIRGOSCORPIO_HUB_VERSION_CONFLICT','Product missing or version is stale.');return sendJson(res,200,{product:q.rows[0],requestId});}
    if(product&&method==='PUT'){const input=productInput(body),validation=validateProduct(input,{requireStatus:true});if(!validation.valid)throw fail(422,validation.code,'Product validation failed.',validation.errors);const q=await localPool.query(`UPDATE commerce_products SET slug=$3,name=$4,description=$5,product_type=$6,status=$7,currency=$8,price_minor=$9,compare_at_price_minor=$10,sku=$11,inventory_quantity=$12,stock_status=$13,requires_shipping=$14,weight_grams=$15,images=$16::jsonb,attributes=$17::jsonb,metadata=$18::jsonb,version=version+1,updated_at=now() WHERE site_id=$1 AND id=$2 AND version=$19 RETURNING *`,[siteId,product[2],input.slug,input.name.trim(),input.description,input.productType,input.status,input.currency,input.priceMinor,input.compareAtPriceMinor,input.sku,input.inventoryQuantity,input.stockStatus,input.requiresShipping,input.weightGrams,JSON.stringify(input.images),JSON.stringify(input.attributes),JSON.stringify(input.metadata),Number(body.expectedVersion)]);if(!q.rows[0])throw fail(409,'ERR_VIRGOSCORPIO_HUB_VERSION_CONFLICT','Product missing or version is stale.');return sendJson(res,200,{product:q.rows[0],requestId});}
  }

  const orders=pathName.match(/^\/api\/v1\/sites\/([0-9a-f-]{36})\/commerce\/orders(?:\/([0-9a-f-]{36}))?$/i);
  if(orders&&['GET','POST'].includes(method)){
    if(!localPool)throw fail(503,'ERR_VIRGOSCORPIO_HUB_DATABASE_DISABLED','Orders require PostgreSQL.');const siteId=orders[1];const body=method==='POST'?await readJson(req,Math.min(maxBody,150_000)):{};await siteIdFor({ req, url, body, actor, routeSiteId: siteId });await requireCapability(actor,siteId,method==='GET'?'commerce:read':'commerce:manage');
    if (method === 'GET') {
      const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit')) || 50));
      // The request-time capability check is a preflight only. Revalidate
      // commerce:read in the same transaction as customer/order disclosure.
      const ordersResult = await withTransaction(localPool, async client => {
        await assertSiteCapabilityInTransaction(client, ctx, siteId, actor.user.id, 'commerce:read');
        const result = await client.query(
          'SELECT id,order_number,customer_id,email,status,currency,subtotal_minor,discount_minor,tax_minor,shipping_minor,total_minor,provider,provider_session_id,created_at,updated_at FROM commerce_orders WHERE site_id=$1 ORDER BY created_at DESC LIMIT $2',
          [siteId, limit],
        );
        return result.rows;
      });
      return sendJson(res, 200, { orders: ordersResult, requestId });
    }
    // Admin-created orders are possible, but payment checkout is handled through the customer-facing endpoint below.
    throw fail(409,'ERR_VIRGOSCORPIO_HUB_CHECKOUT_ENDPOINT','Use the public checkout endpoint; administrators cannot set order totals directly.');
  }
  const orderRefunds = pathName.match(/^\/api\/v1\/sites\/([0-9a-f-]{36})\/commerce\/orders\/([0-9a-f-]{36})\/refunds$/i);
  if (method === 'POST' && orderRefunds) {
    if (!localPool) throw fail(503, 'ERR_VIRGOSCORPIO_HUB_DATABASE_DISABLED', 'Refunds require PostgreSQL.');
    const siteId = orderRefunds[1];
    const orderId = orderRefunds[2];
    const body = await readJson(req, Math.min(maxBody, 16_000));
    await siteIdFor({ req, url, body, actor, routeSiteId: siteId });
    await requireCapability(actor, siteId, 'commerce:manage');

    if (typeof env.STRIPE_SECRET_KEY !== 'string' || !env.STRIPE_SECRET_KEY.startsWith('sk_')) {
      throw fail(503, 'ERR_VIRGOSCORPIO_HUB_BILLING_DISABLED', 'Stripe refunds are not configured.');
    }
    if (!isBoundedJsonObject(body, 16_000)) {
      throw fail(400, 'ERR_VIRGOSCORPIO_HUB_REFUND_REQUEST_INVALID', 'Refund request must be a JSON object.');
    }
    const amountMinor = body.amountMinor;
    const reason = body.reason === undefined ? 'requested_by_customer' : body.reason;
    const bodyIdempotencyKey = body.idempotencyKey;
    const headerIdempotencyKey = req.headers?.['idempotency-key'];
    if (bodyIdempotencyKey && headerIdempotencyKey && bodyIdempotencyKey !== headerIdempotencyKey) {
      throw fail(400, 'ERR_VIRGOSCORPIO_HUB_REFUND_IDEMPOTENCY', 'The body and Idempotency-Key header must match when both are supplied.');
    }
    const idempotencyKey = headerIdempotencyKey || bodyIdempotencyKey;
    if (!Number.isSafeInteger(amountMinor) || amountMinor < 1) {
      throw fail(422, 'ERR_VIRGOSCORPIO_HUB_REFUND_AMOUNT', 'Refund amount must be a positive safe integer in the order currency minor unit.');
    }
    if (!['duplicate', 'fraudulent', 'requested_by_customer'].includes(reason)) {
      throw fail(422, 'ERR_VIRGOSCORPIO_HUB_REFUND_REASON', 'Refund reason is invalid.');
    }
    if (typeof idempotencyKey !== 'string' || !/^[A-Za-z0-9_-]{8,120}$/.test(idempotencyKey)) {
      throw fail(400, 'ERR_VIRGOSCORPIO_HUB_REFUND_IDEMPOTENCY', 'A valid refund idempotency key is required.');
    }

    let refund;
    let paymentIntentId;
    let refundIsReplay = false;
    const client = await localPool.connect();
    try {
      await client.query('BEGIN');
      const orderResult = await client.query(
        'SELECT id,status,currency,total_minor,provider,provider_payment_id FROM commerce_orders WHERE site_id=$1 AND id=$2 FOR UPDATE',
        [siteId, orderId]
      );
      const order = orderResult.rows[0];
      if (!order) throw fail(404, 'ERR_VIRGOSCORPIO_HUB_ORDER_NOT_FOUND', 'Order not found.');
      if (order.provider !== 'stripe' || typeof order.provider_payment_id !== 'string' || !/^pi_[A-Za-z0-9]+$/.test(order.provider_payment_id)) {
        throw fail(409, 'ERR_VIRGOSCORPIO_HUB_REFUND_PAYMENT_UNAVAILABLE', 'This order has no confirmed Stripe payment available for refund.');
      }
      paymentIntentId = order.provider_payment_id;
      const currency = String(order.currency || '').toUpperCase();

      const existingResult = await client.query(
        'SELECT id,site_id,order_id,provider,provider_refund_id,amount_minor,currency,reason,status,created_at,updated_at FROM commerce_refunds WHERE site_id=$1 AND order_id=$2 AND idempotency_key=$3 FOR UPDATE',
        [siteId, orderId, idempotencyKey]
      );
      refund = existingResult.rows[0] || null;
      if (refund) {
        refundIsReplay = true;
        if (
          refund.provider !== 'stripe' ||
          BigInt(refund.amount_minor) !== BigInt(amountMinor) ||
          String(refund.currency).toUpperCase() !== currency ||
          String(refund.reason) !== reason
        ) {
          throw fail(409, 'ERR_VIRGOSCORPIO_HUB_REFUND_IDEMPOTENCY_CONFLICT', 'This refund idempotency key was already used with different refund parameters.');
        }
        if (['succeeded', 'failed', 'cancelled'].includes(refund.status)) {
          await client.query('COMMIT');
          return sendJson(res, 200, {
            refund: {
              id: refund.id,
              providerRefundId: refund.provider_refund_id || null,
              amountMinor: Number(refund.amount_minor),
              currency: String(refund.currency).toUpperCase(),
              reason: refund.reason,
              status: refund.status
            },
            idempotentReplay: true,
            requestId
          });
        }
      } else {
        if (!['paid', 'processing', 'fulfilled'].includes(order.status)) {
          throw fail(409, 'ERR_VIRGOSCORPIO_HUB_REFUND_ORDER_STATE', 'Only a paid, processing, or fulfilled order can be refunded.');
        }
        const reservedResult = await client.query(
          "SELECT COALESCE(SUM(amount_minor),0)::text AS reserved_minor FROM commerce_refunds WHERE site_id=$1 AND order_id=$2 AND status IN ('requested','pending','succeeded')",
          [siteId, orderId]
        );
        const alreadyReserved = BigInt(reservedResult.rows[0]?.reserved_minor || '0');
        const orderTotal = BigInt(order.total_minor);
        if (alreadyReserved + BigInt(amountMinor) > orderTotal) {
          throw fail(409, 'ERR_VIRGOSCORPIO_HUB_REFUND_EXCEEDS_BALANCE', 'Refund amount exceeds the remaining refundable order balance.');
        }
        const inserted = await client.query(
          "INSERT INTO commerce_refunds(site_id,order_id,provider,amount_minor,currency,reason,status,created_by,idempotency_key) VALUES($1,$2,'stripe',$3,$4,$5,'requested',$6,$7) RETURNING id,site_id,order_id,provider,provider_refund_id,amount_minor,currency,reason,status,created_at,updated_at",
          [siteId, orderId, amountMinor, currency, reason, actor?.user?.id || null, idempotencyKey]
        );
        refund = inserted.rows[0];
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }

    let providerRefund;
    try {
      providerRefund = await createStripeRefund({
        secretKey: env.STRIPE_SECRET_KEY,
        paymentIntentId,
        amountMinor: Number(refund.amount_minor),
        reason: refund.reason,
        idempotencyKey: `vsh_refund_${refund.id}`,
        timeoutMs: 10_000,
        metadata: { site_id: siteId, order_id: orderId, refund_id: refund.id }
      });
    } catch (error) {
      if (error.code !== 'ERR_VIRGOSCORPIO_HUB_BILLING_OUTCOME_UNKNOWN') {
        const update = await localPool.connect();
        try {
          await update.query('BEGIN');
          await update.query(
            "UPDATE commerce_refunds SET status='failed',updated_at=now() WHERE site_id=$1 AND order_id=$2 AND id=$3 AND provider='stripe' AND status IN ('requested','pending')",
            [siteId, orderId, refund.id]
          );
          await update.query('COMMIT');
        } catch {
          await update.query('ROLLBACK').catch(() => {});
          throw fail(502, 'ERR_VIRGOSCORPIO_HUB_BILLING_OUTCOME_UNKNOWN', 'Refund rejection could not be recorded; retry with the same idempotency key.');
        } finally {
          update.release();
        }
      }
      if (error.code === 'ERR_VIRGOSCORPIO_HUB_BILLING_OUTCOME_UNKNOWN') {
        throw fail(502, error.code, 'Refund provider outcome is unknown. Retry with the same idempotency key to recover the existing refund.');
      }
      throw fail(502, error.code || 'ERR_VIRGOSCORPIO_HUB_BILLING_PROVIDER', 'Stripe rejected the refund request.');
    }

    if (providerRefund.currency !== String(refund.currency).toUpperCase()) {
      throw fail(502, 'ERR_VIRGOSCORPIO_HUB_BILLING_OUTCOME_UNKNOWN', 'Stripe refund currency did not match the order. Reconcile before retrying with the same idempotency key.');
    }

    const internalStatus = normalizeStripeRefundStatus(providerRefund.status);
    const persist = await localPool.connect();
    let savedRefund;
    try {
      await persist.query('BEGIN');
      // Match the webhook and request-reservation lock order (order, then refund)
      // so an in-flight webhook cannot deadlock local provider-response persistence.
      const persistOrder = await persist.query(
        `SELECT id
           FROM commerce_orders
          WHERE site_id=$1 AND id=$2 AND provider='stripe' AND provider_payment_id=$3
          FOR UPDATE`,
        [siteId, orderId, paymentIntentId]
      );
      if (!persistOrder.rows[0]) {
        throw fail(502, 'ERR_VIRGOSCORPIO_HUB_BILLING_OUTCOME_UNKNOWN', 'Stripe accepted the refund but the local order binding changed. Reconcile before retrying.');
      }
      const saved = await persist.query(
        `UPDATE commerce_refunds
            SET provider_refund_id=COALESCE(provider_refund_id,$4),
                status=CASE WHEN status IN ('succeeded','failed','cancelled') THEN status ELSE $5 END,
                updated_at=now()
          WHERE site_id=$1 AND order_id=$2 AND id=$3 AND provider='stripe'
            AND (provider_refund_id IS NULL OR provider_refund_id=$4)
          RETURNING id,provider_refund_id,amount_minor,currency,reason,status`,
        [siteId, orderId, refund.id, providerRefund.id, internalStatus]
      );
      savedRefund = saved.rows[0] || null;
      if (!savedRefund) {
        throw fail(502, 'ERR_VIRGOSCORPIO_HUB_BILLING_OUTCOME_UNKNOWN', 'Stripe created a refund but its local provider binding did not match. Reconcile before retrying.');
      }
      if (savedRefund.status === 'succeeded') {
        await persist.query(
          `UPDATE commerce_orders
              SET status='refunded',updated_at=now()
            WHERE site_id=$1 AND id=$2 AND provider='stripe'
              AND status IN ('paid','processing','fulfilled')
              AND (SELECT COALESCE(SUM(r.amount_minor),0)
                     FROM commerce_refunds r
                    WHERE r.site_id=$1 AND r.order_id=$2 AND r.provider='stripe' AND r.status='succeeded') >= total_minor`,
          [siteId, orderId]
        );
      }
      await identity?.audit({
        siteId,
        actorId: actor?.user?.id || null,
        action: 'commerce.refund_requested',
        targetType: 'commerce-refund',
        targetId: savedRefund.id,
        requestId,
        details: { amountMinor: Number(savedRefund.amount_minor), currency: String(savedRefund.currency).toUpperCase(), status: savedRefund.status }
      }, { queryable: persist });
      await persist.query('COMMIT');
    } catch (error) {
      await persist.query('ROLLBACK').catch(() => {});
      if (error.code) throw error;
      throw fail(502, 'ERR_VIRGOSCORPIO_HUB_BILLING_OUTCOME_UNKNOWN', 'Stripe accepted the refund but local status persistence did not complete. Retry with the same idempotency key.');
    } finally {
      persist.release();
    }


    return sendJson(res, 200, {
      refund: {
        id: savedRefund.id,
        providerRefundId: savedRefund.provider_refund_id,
        amountMinor: Number(savedRefund.amount_minor),
        currency: String(savedRefund.currency).toUpperCase(),
        reason: savedRefund.reason,
        status: savedRefund.status
      },
      idempotentReplay: refundIsReplay,
      requestId
    });
  }

  const orderCheckout = pathName.match(/^\/api\/v1\/sites\/([0-9a-f-]{36})\/commerce\/checkout$/i);
  if (method === 'POST' && orderCheckout) {
    if (!localPool) throw fail(503, 'ERR_VIRGOSCORPIO_HUB_DATABASE_DISABLED', 'Checkout requires PostgreSQL.');
    const siteId = orderCheckout[1];
    const body = await readJson(req, Math.min(maxBody, 150_000));
    await siteIdFor({ req, url, body, actor, routeSiteId: siteId });

    const cart = normalizeCart(body.items);
    if (!cart.valid) throw fail(422, cart.code, 'Cart validation failed.', cart.errors);
    const email = typeof body.email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email) ? body.email : actor.user.email;
    if (typeof email !== 'string' || !email) throw fail(400, 'ERR_VIRGOSCORPIO_HUB_CHECKOUT_EMAIL', 'A valid customer email is required.');
    const idempotencyKey = typeof body.idempotencyKey === 'string' && /^[A-Za-z0-9_-]{8,120}$/.test(body.idempotencyKey) ? body.idempotencyKey : randomUUID();
    const existingResult = await localPool.query(
      'SELECT id,order_number,status,customer_id,email,currency,total_minor,metadata,provider_session_id,created_at FROM commerce_orders WHERE site_id=$1 AND idempotency_key=$2',
      [siteId, idempotencyKey]
    );
    const existing = existingResult.rows[0];

    // A retry must never silently return an empty checkout URL. If a previous
    // request committed its order but lost the response from Stripe/database,
    // replay the exact saved Stripe parameters using the same provider key.
    if (existing) {
      const ownsExistingOrder = existing.customer_id
        ? Boolean(actor?.user?.id) && String(existing.customer_id) === String(actor.user.id)
        : typeof existing.email === 'string' && existing.email.toLowerCase() === email.toLowerCase();
      if (!ownsExistingOrder) throw fail(404, 'ERR_VIRGOSCORPIO_HUB_CHECKOUT_ORDER_NOT_FOUND', 'Checkout order not found.');
      if (existing.status !== 'pending_payment') {
        if (existing.status === 'paid' || existing.status === 'processing' || existing.status === 'fulfilled') {
          return sendJson(res, 200, { order: checkoutOrderResponse(existing), checkoutUrl: null, paymentComplete: true, idempotentReplay: true, requestId });
        }
        throw fail(409, 'ERR_VIRGOSCORPIO_HUB_CHECKOUT_KEY_CLOSED', 'This idempotency key is attached to a closed checkout. Start a new checkout with a new idempotency key.');
      }
      if (typeof existing.metadata?.checkoutUrl === 'string' && existing.metadata.checkoutUrl) {
        return sendJson(res, 200, { order: checkoutOrderResponse(existing), checkoutUrl: existing.metadata.checkoutUrl, idempotentReplay: true, requestId });
      }
      const snapshot = existing.metadata?.checkoutLineItems;
      const checkoutExpiresAt = Number(existing.metadata?.checkoutExpiresAt);
      if (!Array.isArray(snapshot) || snapshot.length < 1 || !Number.isSafeInteger(checkoutExpiresAt) || checkoutExpiresAt < Math.floor(Date.now() / 1000) + 30 * 60) {
        throw fail(409, 'ERR_VIRGOSCORPIO_HUB_CHECKOUT_RECOVERY', 'The pending checkout has no recoverable session snapshot or is near expiration. Reconcile the order before retrying with a new idempotency key.');
      }
      const finiteStockLines = snapshot.filter(item => item.stockReserved === true).length;
      if (finiteStockLines) {
        const holds = await localPool.query(
          "SELECT count(*)::int AS count FROM commerce_stock_reservations WHERE site_id=$1 AND order_id=$2 AND status='reserved' AND expires_at>now()",
          [siteId, existing.id]
        );
        if (Number(holds.rows[0]?.count || 0) !== finiteStockLines) {
          throw fail(409, 'ERR_VIRGOSCORPIO_HUB_CHECKOUT_STOCK_HOLD', 'Inventory holds are no longer intact. The checkout cannot be safely recreated; reconcile the order first.');
        }
      }
      const recovered = await createStripeCheckoutSession({
        secretKey: env.STRIPE_SECRET_KEY,
        mode: 'payment',
        lineItems: snapshot.map(item => ({ currency: item.currency, unitAmount: item.unitAmount, quantity: item.quantity, name: item.name, ...(item.description ? { description: item.description } : {}) })),
        successUrl: env.STRIPE_CHECKOUT_SUCCESS_URL,
        cancelUrl: env.STRIPE_CHECKOUT_CANCEL_URL,
        customerEmail: existing.email,
        metadata: { site_id: siteId, order_id: existing.id },
        idempotencyKey: `vsh_${existing.id}`,
        expiresAt: checkoutExpiresAt,
        timeoutMs: 10_000
      });
      const recoveredOrder = await localPool.query(
        `UPDATE commerce_orders
            SET provider_session_id=$3,
                metadata=jsonb_set(jsonb_set(COALESCE(metadata,'{}'::jsonb),'{checkoutUrl}',to_jsonb($4::text),true),'{checkoutExpiresAt}',to_jsonb($5::bigint),true),
                updated_at=now()
          WHERE site_id=$1 AND id=$2 AND status='pending_payment'
          RETURNING id,order_number,status,currency,total_minor,provider_session_id,metadata,created_at`,
        [siteId, existing.id, recovered.id, recovered.url, checkoutExpiresAt]
      );
      if (recoveredOrder.rows[0]) return sendJson(res, 200, { order: checkoutOrderResponse(recoveredOrder.rows[0]), checkoutUrl: recovered.url, idempotentReplay: true, requestId });
      const latest = await localPool.query('SELECT id,order_number,status,currency,total_minor,provider_session_id,metadata,created_at FROM commerce_orders WHERE site_id=$1 AND id=$2', [siteId, existing.id]);
      if (latest.rows[0]?.status === 'paid') return sendJson(res, 200, { order: checkoutOrderResponse(latest.rows[0]), checkoutUrl: null, paymentComplete: true, idempotentReplay: true, requestId });
      throw fail(409, 'ERR_VIRGOSCORPIO_HUB_CHECKOUT_RECOVERY_RACE', 'Checkout state changed while recovering the provider session. Reload the order before continuing.');
    }

    const client = await localPool.connect();
    let order;
    const items = [];
    const checkoutExpiresAt = Math.floor(Date.now() / 1000) + 23 * 60 * 60;
    try {
      await client.query('BEGIN');
      const ids = cart.items.map(item => item.productId);
      const rows = await client.query(
        "SELECT * FROM commerce_products WHERE site_id=$1 AND id=ANY($2::uuid[]) AND status='published' ORDER BY id FOR UPDATE",
        [siteId, ids]
      );
      if (rows.rows.length !== ids.length) throw fail(422, 'ERR_VIRGOSCORPIO_HUB_CART_PRODUCT', 'One or more products are unavailable.');
      const byId = new Map(rows.rows.map(row => [row.id, row]));
      const currencies = new Set(rows.rows.map(row => row.currency));
      if (currencies.size !== 1) throw fail(422, 'ERR_VIRGOSCORPIO_HUB_CART_CURRENCY', 'All products in one checkout must use the same currency.');
      // Bound the finite inventory a single customer can hold through unpaid
      // checkouts. The advisory lock serializes concurrent checkouts by the same
      // customer so parallel requests cannot race past the quota.
      const customerRef = actor?.user?.id ? String(actor.user.id) : null;
      const holderEmail = email.toLowerCase();
      const maxPendingCheckouts = positiveLimit(env?.COMMERCE_MAX_PENDING_CHECKOUTS, 3, MAX_PENDING_CHECKOUTS_PER_CUSTOMER);
      const maxHeldUnitsPerProduct = positiveLimit(env?.COMMERCE_MAX_HELD_UNITS_PER_PRODUCT, 25, MAX_HELD_UNITS_PER_PRODUCT_PER_CUSTOMER);
      if (rows.rows.some(row => row.inventory_quantity !== null)) {
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`commerce-checkout:${siteId}:${customerRef || holderEmail}`]);
        const pending = await client.query(
          `SELECT count(DISTINCT o.id)::int AS count
             FROM commerce_orders o
             JOIN commerce_stock_reservations r ON r.order_id=o.id AND r.site_id=o.site_id
            WHERE o.site_id=$1 AND o.status='pending_payment' AND r.status='reserved' AND r.expires_at>now()
              AND ${customerOrderHolderPredicate('$2', '$3')}`,
          [siteId, customerRef, holderEmail]
        );
        if (Number(pending.rows[0]?.count || 0) >= maxPendingCheckouts) {
          throw fail(429, 'ERR_VIRGOSCORPIO_HUB_CHECKOUT_PENDING_LIMIT', 'Too many unpaid checkouts hold inventory. Complete or wait for expiry of an existing checkout.');
        }
      }
      let subtotal = 0;
      for (const line of cart.items) {
        const product = byId.get(line.productId);
        if (product.stock_status === 'out_of_stock') throw fail(409, 'ERR_VIRGOSCORPIO_HUB_STOCK', 'A product is out of stock.');
        if (product.inventory_quantity !== null) {
          const held = await client.query(
            `SELECT COALESCE(SUM(r.quantity),0)::int AS units
               FROM commerce_stock_reservations r
               JOIN commerce_orders o ON o.id=r.order_id AND o.site_id=r.site_id
              WHERE r.site_id=$1 AND r.product_id=$2 AND r.status='reserved' AND r.expires_at>now()
                AND o.status='pending_payment' AND ${customerOrderHolderPredicate('$3', '$4')}`,
            [siteId, product.id, customerRef, holderEmail]
          );
          if (Number(held.rows[0]?.units || 0) + line.quantity > maxHeldUnitsPerProduct) {
            throw fail(429, 'ERR_VIRGOSCORPIO_HUB_CHECKOUT_RESERVATION_LIMIT', 'The requested quantity exceeds the per-customer limit for unpaid inventory reservations.');
          }
        }
        const lineTotal = calculateLineTotal(Number(product.price_minor), line.quantity);
        subtotal += lineTotal;
        if (!Number.isSafeInteger(subtotal)) throw fail(422, 'ERR_VIRGOSCORPIO_HUB_CART_TOTAL', 'Cart total exceeds supported price range.');
        let stockReserved = false;
        if (product.inventory_quantity !== null) {
          const stock = await client.query(
            "UPDATE commerce_products SET inventory_quantity=inventory_quantity-$3,stock_status=CASE WHEN inventory_quantity-$3<=0 THEN 'out_of_stock' ELSE 'in_stock' END,version=version+1,updated_at=now() WHERE site_id=$1 AND id=$2 AND inventory_quantity >= $3 RETURNING id",
            [siteId, product.id, line.quantity]
          );
          if (!stock.rows[0]) throw fail(409, 'ERR_VIRGOSCORPIO_HUB_STOCK', 'Insufficient stock for a product.');
          stockReserved = true;
        }
        items.push({ productId: product.id, name: product.name, sku: product.sku, quantity: line.quantity, unitPrice: Number(product.price_minor), lineTotal, stockReserved });
      }
      const total = subtotal;
      const checkoutLineItems = items.map(item => ({
        currency: [...currencies][0], unitAmount: item.unitPrice, quantity: item.quantity, name: item.name,
        ...(item.sku ? { description: `SKU ${item.sku}` } : {}), stockReserved: item.stockReserved
      }));
      const metadataSnapshot = JSON.stringify({ checkoutExpiresAt, checkoutLineItems, customerEmail: email });
      const inserted = await client.query(
        `INSERT INTO commerce_orders(site_id,customer_id,email,status,currency,subtotal_minor,discount_minor,tax_minor,shipping_minor,total_minor,provider,idempotency_key,metadata)
         VALUES($1,$2,$3,'pending_payment',$4,$5,0,0,0,$5,'stripe',$6,$7::jsonb) RETURNING *`,
        [siteId, actor.user.id || null, email, [...currencies][0], total, idempotencyKey, metadataSnapshot]
      );
      order = inserted.rows[0];
      for (const item of items) {
        await client.query(
          'INSERT INTO commerce_order_items(order_id,product_id,name_snapshot,sku_snapshot,quantity,unit_price_minor,line_total_minor,metadata) VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb)',
          [order.id, item.productId, item.name, item.sku, item.quantity, item.unitPrice, item.lineTotal, JSON.stringify({ stockReserved: item.stockReserved })]
        );
        if (item.stockReserved) {
          await client.query(
            "INSERT INTO commerce_stock_reservations(site_id,order_id,product_id,quantity,status,expires_at) VALUES($1,$2,$3,$4,'reserved',to_timestamp($5)) ON CONFLICT(order_id,product_id) DO NOTHING",
            [siteId, order.id, item.productId, item.quantity, checkoutExpiresAt]
          );
        }
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      client.release();
      throw error;
    }
    client.release();

    const checkoutLineItems = items.map(item => ({
      currency: order.currency, unitAmount: item.unitPrice, quantity: item.quantity, name: item.name,
      ...(item.sku ? { description: `SKU ${item.sku}` } : {})
    }));
    let checkout;
    try {
      checkout = await createStripeCheckoutSession({
        secretKey: env.STRIPE_SECRET_KEY, mode: 'payment', lineItems: checkoutLineItems,
        successUrl: env.STRIPE_CHECKOUT_SUCCESS_URL, cancelUrl: env.STRIPE_CHECKOUT_CANCEL_URL,
        customerEmail: email, metadata: { site_id: siteId, order_id: order.id },
        idempotencyKey: `vsh_${order.id}`, expiresAt: checkoutExpiresAt, timeoutMs: 10_000
      });
    } catch (error) {
      // A transport failure or provider 5xx may occur after the session was
      // created. Keep both order and stock hold pending so an identical retry
      // can recover the session with Stripe's idempotency key.
      if (error.code === 'ERR_VIRGOSCORPIO_HUB_BILLING_OUTCOME_UNKNOWN') throw error;
      const tx = await localPool.connect();
      try {
        await tx.query('BEGIN');
        await tx.query("UPDATE commerce_orders SET status='failed',updated_at=now() WHERE site_id=$1 AND id=$2 AND status='pending_payment'", [siteId, order.id]);
        await releaseOrderStockReservations(tx, { siteId, orderId: order.id, status: 'released' });
        await tx.query('COMMIT');
      } catch (releaseError) {
        await tx.query('ROLLBACK').catch(() => {});
        error.stockReleaseFailed = true;
      } finally { tx.release(); }
      throw error;
    }
    const saved = await localPool.query(
      `UPDATE commerce_orders
          SET provider_session_id=$3,
              metadata=jsonb_set(jsonb_set(COALESCE(metadata,'{}'::jsonb),'{checkoutUrl}',to_jsonb($4::text),true),'{checkoutExpiresAt}',to_jsonb($5::bigint),true),
              updated_at=now()
        WHERE site_id=$1 AND id=$2
        RETURNING id,order_number,status,currency,total_minor,provider_session_id,metadata,created_at`,
      [siteId, order.id, checkout.id, checkout.url, checkoutExpiresAt]
    );
    if (!saved.rows[0]) throw fail(500, 'ERR_VIRGOSCORPIO_HUB_CHECKOUT_ORDER_SAVE', 'Checkout session was created but the order response could not be saved; retry with the same idempotency key to recover it.');
    return sendJson(res, 201, { order: checkoutOrderResponse(saved.rows[0]), checkoutUrl: checkout.url, requestId });
  }

  const planCollection=pathName.match(/^\/api\/v1\/sites\/([0-9a-f-]{36})\/memberships\/plans$/i);
  if(planCollection&&['GET','POST'].includes(method)){
    if(!localPool)throw fail(503,'ERR_VIRGOSCORPIO_HUB_DATABASE_DISABLED','Membership plans require PostgreSQL.');const siteId=planCollection[1];const body=method==='POST'?await readJson(req,Math.min(maxBody,64_000)):{};await siteIdFor({ req, url, body, actor, routeSiteId: siteId });await requireCapability(actor,siteId,method==='GET'?'content:read':'memberships:manage');
    if(method==='GET'){const plans=await withTransaction(localPool,async client=>{await assertSiteCapabilityInTransaction(client,ctx,siteId,actor.user.id,'content:read');const result=await client.query('SELECT id,site_id,slug,name,description,price_minor,currency,interval_unit,interval_count,access_rules,active,version,created_at,updated_at FROM membership_plans WHERE site_id=$1 ORDER BY created_at DESC',[siteId]);return result.rows;});return sendJson(res,200,{plans,requestId});}
    if(typeof body.slug!=='string'||!/^[a-z0-9][a-z0-9-]{0,100}$/.test(body.slug)||typeof body.name!=='string'||!body.name.trim()||body.name.length>180||!Number.isSafeInteger(body.priceMinor)||body.priceMinor<0||!['one_time','month','year'].includes(body.intervalUnit)||!Number.isInteger(body.intervalCount||1)||(body.intervalCount||1)<1||(body.intervalCount||1)>12||!/^[A-Z]{3}$/.test(body.currency||'USD')||!isBoundedJsonObject(body.accessRules||{},16_384))throw fail(422,'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_PLAN_INVALID','Plan must specify a valid slug, name, price, currency, interval, and accessRules object.');
    const q=await localPool.query('INSERT INTO membership_plans(site_id,slug,name,description,price_minor,currency,interval_unit,interval_count,access_rules,active) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10) RETURNING *',[siteId,body.slug,body.name.trim(),String(body.description||'').slice(0,8000),body.priceMinor,body.currency||'USD',body.intervalUnit,body.intervalCount||1,JSON.stringify(body.accessRules||{}),body.active!==false]);return sendJson(res,201,{plan:q.rows[0],requestId});
  }
  const membershipCheckoutReconciliation = pathName.match(/^\/api\/v1\/sites\/([0-9a-f-]{36})\/memberships\/checkout-attempts\/([0-9a-f-]{36})\/reconciliation$/i);
  if (membershipCheckoutReconciliation && ['GET', 'POST'].includes(method)) {
    if (!localPool) throw fail(503, 'ERR_VIRGOSCORPIO_HUB_DATABASE_DISABLED', 'Membership checkout reconciliation requires PostgreSQL.');
    if (!actor.user.id) throw fail(401, 'ERR_VIRGOSCORPIO_HUB_UNAUTHORIZED', 'A user account is required for membership checkout reconciliation.');
    const siteId = membershipCheckoutReconciliation[1];
    const attemptId = membershipCheckoutReconciliation[2];
    const body = method === 'POST' ? await readJson(req, Math.min(maxBody, 4_096)) : {};
    await siteIdFor({ req, url, body, actor, routeSiteId: siteId });
    await requireCapability(actor, siteId, 'memberships:manage');
    if (method === 'GET') {
      return handleMembershipCheckoutReconciliationDiagnostic(ctx, siteId, attemptId);
    }
    return handleMembershipCheckoutReconciliationAction(ctx, siteId, attemptId, body);
  }

  const membershipCheckout=pathName.match(/^\/api\/v1\/sites\/([0-9a-f-]{36})\/memberships\/checkout$/i);
  if (method === 'POST' && membershipCheckout) {
    if (!localPool) throw fail(503, 'ERR_VIRGOSCORPIO_HUB_DATABASE_DISABLED', 'Membership checkout requires PostgreSQL.');
    if (!actor.user.id) throw fail(401, 'ERR_VIRGOSCORPIO_HUB_UNAUTHORIZED', 'A user account is required for membership checkout.');
    const siteId = membershipCheckout[1];
    const body = await readJson(req, Math.min(maxBody, 32_000));
    await siteIdFor({ req, url, body, actor, routeSiteId: siteId });
    return handleMembershipCheckout(ctx, siteId, body);
  }
  const memberships=pathName.match(/^\/api\/v1\/sites\/([0-9a-f-]{36})\/memberships$/i);
  if (method === 'GET' && memberships) {
    if (!localPool) throw fail(503, 'ERR_VIRGOSCORPIO_HUB_DATABASE_DISABLED', 'Memberships require PostgreSQL.');
    const siteId = memberships[1];
    await siteIdFor({ req, url, body: {}, actor, routeSiteId: siteId });
    await requireCapability(actor, siteId, 'memberships:manage');
    // The request-time capability check is a preflight only. Revalidate it
    // inside the same transaction that selects member and billing details.
    const membershipRows = await withTransaction(localPool, async client => {
      await assertSiteCapabilityInTransaction(client, ctx, siteId, actor.user.id, 'memberships:manage');
      const result = await client.query(
        'SELECT m.id,m.user_id,u.email,u.display_name,m.plan_id,p.name AS plan_name,m.status,m.provider,m.current_period_start,m.current_period_end,m.cancel_at_period_end,m.created_at FROM paid_memberships m JOIN users u ON u.id=m.user_id JOIN membership_plans p ON p.id=m.plan_id WHERE m.site_id=$1 ORDER BY m.created_at DESC LIMIT 500',
        [siteId],
      );
      return result.rows;
    });
    return sendJson(res, 200, { memberships: membershipRows, requestId });
  }
  return false;
}

module.exports = { handleCommerceRoute, productInput };
