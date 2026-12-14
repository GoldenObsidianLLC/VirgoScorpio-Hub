'use strict';

const { createHash } = require('node:crypto');
const { withTransaction } = require('../../db/src/transaction');
const {
  resolveStripeAccountContext,
  discoverMembershipCheckoutSession,
} = require('./membership-checkout-reconciliation');
const {
  attachMembershipCheckoutSession,
  reconcileMembershipCheckoutSuccess,
} = require('./membership-webhooks');

function membershipCheckoutAttemptSnapshot(attempt) {
  if (typeof attempt.plan_snapshot === 'string') {
    try { return JSON.parse(attempt.plan_snapshot); } catch {}
  }
  return attempt.plan_snapshot;
}

function membershipCheckoutReconciliationProviderId(value) {
  return typeof value === 'string'
    ? value
    : value && typeof value.id === 'string'
      ? value.id
      : null;
}

function membershipCheckoutReconciliationTimestamp(value) {
  const milliseconds = value instanceof Date ? value.getTime() : Date.parse(value || '');
  return Number.isFinite(milliseconds) ? milliseconds : null;
}

function membershipCheckoutReconciliationCanonicalJson(value) {
  if (Array.isArray(value)) {
    return `[${value.map(membershipCheckoutReconciliationCanonicalJson).join(',')}]`;
  }
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map(key => (
      `${JSON.stringify(key)}:${membershipCheckoutReconciliationCanonicalJson(value[key])}`
    )).join(',')}}`;
  }
  return JSON.stringify(value);
}

function membershipCheckoutReconciliationSnapshotMatches(current, original) {
  const fields = [
    'id',
    'site_id',
    'user_id',
    'plan_id',
    'status',
    'stripe_idempotency_key',
    'request_fingerprint',
    'stripe_account_id',
    'stripe_livemode',
    'stripe_checkout_session_id',
    'stripe_customer_id',
    'stripe_subscription_id',
    'dispatch_lease_token',
  ];
  if (fields.some(field => current[field] !== original[field])) return false;
  if (
    membershipCheckoutReconciliationCanonicalJson(membershipCheckoutAttemptSnapshot(current)) !==
    membershipCheckoutReconciliationCanonicalJson(membershipCheckoutAttemptSnapshot(original))
  ) return false;
  for (const field of ['updated_at', 'dispatch_started_at', 'dispatch_lease_until']) {
    if (
      membershipCheckoutReconciliationTimestamp(current[field]) !==
      membershipCheckoutReconciliationTimestamp(original[field])
    ) return false;
  }
  return true;
}

function membershipCheckoutReconciliationHttpStatus(record) {
  if (record.result_status === 'applied') return 200;
  return record.classification === 'search_incomplete' ? 503 : 409;
}

function membershipCheckoutReconciliationResponse(record, requestId, idempotentReplay = false) {
  return {
    attemptId: record.attempt_id,
    action: record.action,
    classification: record.classification,
    resultStatus: record.result_status,
    previousStatus: record.previous_status,
    status: record.new_status,
    ...(record.stripe_checkout_session_id ? { checkoutSessionId: record.stripe_checkout_session_id } : {}),
    ...(record.error_code ? { errorCode: record.error_code } : {}),
    idempotentReplay,
    requestId,
  };
}

async function writeMembershipCheckoutReconciliationRecord(client, ctx, input) {
  const {
    siteId,
    attemptId,
    keyDigest,
    action,
    classification,
    resultStatus,
    reason,
    evidenceReference,
    previousStatus,
    newStatus,
    attempt,
    session,
    errorCode,
    candidateSessionIds = [],
  } = input;
  const sessionId = membershipCheckoutReconciliationProviderId(session?.id)
    || attempt.stripe_checkout_session_id
    || null;
  const customerId = membershipCheckoutReconciliationProviderId(session?.customer)
    || attempt.stripe_customer_id
    || null;
  const subscriptionId = membershipCheckoutReconciliationProviderId(session?.subscription)
    || attempt.stripe_subscription_id
    || null;
  const result = await client.query(
    `INSERT INTO membership_checkout_reconciliations
      (site_id,attempt_id,operator_key_digest,action,classification,result_status,
       reason,evidence_reference,previous_status,new_status,stripe_account_id,
       stripe_livemode,stripe_checkout_session_id,stripe_customer_id,
       stripe_subscription_id,error_code,created_by,request_id)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
     RETURNING *`,
    [
      siteId,
      attemptId,
      keyDigest,
      action,
      classification,
      resultStatus,
      reason,
      evidenceReference,
      previousStatus,
      newStatus,
      attempt.stripe_account_id || null,
      typeof attempt.stripe_livemode === 'boolean' ? attempt.stripe_livemode : null,
      sessionId,
      customerId,
      subscriptionId,
      errorCode || null,
      ctx.actor.user.id,
      ctx.requestId || null,
    ],
  );
  const record = result.rows[0];
  if (!record) throw ctx.fail(500, 'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_RECORD', 'The reconciliation result could not be persisted.');

  try {
    await ctx.identity.audit({
      siteId,
      actorId: ctx.actor.user.id,
      action: resultStatus === 'applied'
        ? 'membership.checkout_reconciled'
        : 'membership.checkout_reconciliation_rejected',
      targetType: 'membership_checkout_attempt',
      targetId: attemptId,
      requestId: ctx.requestId,
      result: resultStatus === 'applied' ? 'success' : 'failure',
      details: {
        action,
        classification,
        reason: reason || null,
        evidenceReference: evidenceReference || null,
        previousStatus,
        newStatus,
        stripeAccountId: attempt.stripe_account_id || null,
        livemode: typeof attempt.stripe_livemode === 'boolean' ? attempt.stripe_livemode : null,
        sessionId,
        customerId,
        subscriptionId,
        candidateSessionIds: Array.isArray(candidateSessionIds) ? candidateSessionIds.filter(id => typeof id === 'string').slice(0, 10) : [],
        errorCode: errorCode || null,
      },
    }, { queryable: client });
  } catch {
    throw ctx.fail(503, 'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_AUDIT_FAILED', 'The reconciliation audit could not be committed; no attempt state was changed.');
  }

  return record;
}

async function handleMembershipCheckoutReconciliationDiagnostic(ctx, siteId, attemptId) {
  const { localPool, actor, assertSiteCapabilityInTransaction, sendJson, fail, requestId } = ctx;
  const data = await withTransaction(localPool, async client => {
    await assertSiteCapabilityInTransaction(client, ctx, siteId, actor.user.id, 'memberships:manage');
    const attemptResult = await client.query(
      `SELECT id,site_id,user_id,plan_id,status,created_at,updated_at,
              dispatch_started_at,provider_expires_at,stripe_idempotency_key,
              stripe_account_id,stripe_livemode,stripe_checkout_session_id,
              stripe_customer_id,stripe_subscription_id,last_error_code,plan_snapshot
         FROM membership_checkout_attempts
        WHERE site_id=$1 AND id=$2`,
      [siteId, attemptId],
    );
    const attempt = attemptResult.rows[0];
    if (!attempt) return null;
    const membershipResult = await client.query(
      `SELECT id,status,provider_customer_id,provider_subscription_id,created_at,updated_at
         FROM paid_memberships
        WHERE site_id=$1 AND checkout_attempt_id=$2
        LIMIT 1`,
      [siteId, attemptId],
    );
    return { attempt, membership: membershipResult.rows[0] || null };
  });
  if (!data) throw fail(404, 'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_ATTEMPT_NOT_FOUND', 'Membership checkout attempt not found.');

  const snapshot = membershipCheckoutAttemptSnapshot(data.attempt) || {};
  return sendJson(ctx.res, 200, {
    attempt: {
      id: data.attempt.id,
      siteId: data.attempt.site_id,
      userId: data.attempt.user_id,
      planId: data.attempt.plan_id,
      status: data.attempt.status,
      createdAt: data.attempt.created_at,
      updatedAt: data.attempt.updated_at,
      dispatchStartedAt: data.attempt.dispatch_started_at,
      providerExpiresAt: data.attempt.provider_expires_at,
      stripeIdempotencyKey: data.attempt.stripe_idempotency_key,
      stripeAccountId: data.attempt.stripe_account_id,
      stripeLivemode: data.attempt.stripe_livemode,
      stripeCheckoutSessionId: data.attempt.stripe_checkout_session_id,
      stripeCustomerId: data.attempt.stripe_customer_id,
      stripeSubscriptionId: data.attempt.stripe_subscription_id,
      lastErrorCode: data.attempt.last_error_code,
      planSnapshot: {
        name: typeof snapshot.name === 'string' ? snapshot.name.slice(0, 180) : null,
        mode: snapshot.mode || null,
        priceMinor: Number.isSafeInteger(snapshot.priceMinor) ? snapshot.priceMinor : null,
        currency: typeof snapshot.currency === 'string' ? snapshot.currency : null,
        intervalUnit: snapshot.intervalUnit || null,
        intervalCount: Number.isInteger(snapshot.intervalCount) ? snapshot.intervalCount : null,
      },
    },
    membership: data.membership ? {
      id: data.membership.id,
      status: data.membership.status,
      providerCustomerId: data.membership.provider_customer_id,
      providerSubscriptionId: data.membership.provider_subscription_id,
      createdAt: data.membership.created_at,
      updatedAt: data.membership.updated_at,
    } : null,
    requestId,
  });
}

async function handleMembershipCheckoutReconciliationAction(ctx, siteId, attemptId, body) {
  const {
    req, res, actor, localPool, env, identity, sendJson, fail,
    requestId, assertSiteCapabilityInTransaction,
  } = ctx;
  if (typeof identity?.audit !== 'function') {
    throw fail(503, 'ERR_VIRGOSCORPIO_HUB_AUDIT_UNAVAILABLE', 'Membership checkout reconciliation requires the identity audit service.');
  }

  let serializedBody = '';
  try { serializedBody = JSON.stringify(body); } catch {}
  if (!body || typeof body !== 'object' || Array.isArray(body) || !serializedBody || Buffer.byteLength(serializedBody, 'utf8') > 4_096) {
    throw fail(400, 'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_BODY', 'A bounded reconciliation action object is required.');
  }
  const allowedFields = new Set(['action', 'reason', 'evidenceReference']);
  if (Object.keys(body).some(key => !allowedFields.has(key))) {
    throw fail(400, 'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_BODY', 'Reconciliation accepts only action, reason, and evidenceReference.');
  }
  const action = body.action;
  if (!['attach_matching_session', 'confirm_no_session'].includes(action)) {
    throw fail(422, 'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_ACTION', 'A supported membership checkout reconciliation action is required.');
  }
  const idempotencyKey = req.headers?.['idempotency-key'];
  if (typeof idempotencyKey !== 'string' || !/^[A-Za-z0-9_-]{16,128}$/.test(idempotencyKey)) {
    throw fail(400, 'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_IDEMPOTENCY_KEY', 'A bounded Idempotency-Key header is required for operator reconciliation.');
  }
  const reason = typeof body.reason === 'string' ? body.reason.trim() : null;
  const evidenceReference = typeof body.evidenceReference === 'string' ? body.evidenceReference.trim() : null;
  if ((reason !== null && (reason.length < 5 || reason.length > 500 || !/^[A-Za-z0-9 .,:;()#_/-]+$/.test(reason)))
    || (evidenceReference !== null && !/^[A-Za-z0-9][A-Za-z0-9._:-]{2,159}$/.test(evidenceReference))) {
    throw fail(422, 'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_EVIDENCE', 'Reconciliation reason and evidence reference must be bounded, non-sensitive identifiers.');
  }
  if (action === 'confirm_no_session') {
    if (
      !reason || !evidenceReference
    ) {
      throw fail(422, 'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_EVIDENCE', 'Confirming no session requires a bounded reason and evidence reference.');
    }
  }
  const keyDigest = createHash('sha256').update(idempotencyKey, 'utf8').digest('hex');

  const initial = await withTransaction(localPool, async client => {
    await assertSiteCapabilityInTransaction(client, ctx, siteId, actor.user.id, 'memberships:manage');
    const replay = await client.query(
      'SELECT * FROM membership_checkout_reconciliations WHERE site_id=$1 AND attempt_id=$2 AND operator_key_digest=$3',
      [siteId, attemptId, keyDigest],
    );
    if (replay.rows[0]) return { replay: replay.rows[0] };

    const identityResult = await client.query(
      'SELECT user_id,plan_id FROM membership_checkout_attempts WHERE site_id=$1 AND id=$2',
      [siteId, attemptId],
    );
    const attemptIdentity = identityResult.rows[0];
    if (!attemptIdentity) return null;
    await client.query(
      'SELECT pg_advisory_xact_lock(hashtext($1))',
      [`membership-checkout:${siteId}:${attemptIdentity.user_id}:${attemptIdentity.plan_id}`],
    );
    const replayAfterLock = await client.query(
      'SELECT * FROM membership_checkout_reconciliations WHERE site_id=$1 AND attempt_id=$2 AND operator_key_digest=$3',
      [siteId, attemptId, keyDigest],
    );
    if (replayAfterLock.rows[0]) return { replay: replayAfterLock.rows[0] };
    const attemptResult = await client.query(
      'SELECT * FROM membership_checkout_attempts WHERE site_id=$1 AND id=$2 FOR UPDATE',
      [siteId, attemptId],
    );
    const attempt = attemptResult.rows[0];
    if (!attempt) return null;
    const memberships = await client.query(
      `SELECT id,status,checkout_attempt_id,provider_customer_id,provider_subscription_id
         FROM paid_memberships
        WHERE site_id=$1 AND user_id=$2 AND plan_id=$3
        FOR UPDATE`,
      [siteId, attempt.user_id, attempt.plan_id],
    );
    return { attempt, memberships: memberships.rows };
  });
  if (!initial) throw fail(404, 'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_ATTEMPT_NOT_FOUND', 'Membership checkout attempt not found.');
  if (initial.replay) {
    if (
      initial.replay.action !== action ||
      (initial.replay.reason || null) !== reason ||
      (initial.replay.evidence_reference || null) !== evidenceReference
    ) {
      throw fail(409, 'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_IDEMPOTENCY_CONFLICT', 'This Idempotency-Key is already bound to a different reconciliation action or evidence.');
    }
    const status = membershipCheckoutReconciliationHttpStatus(initial.replay);
    return sendJson(res, status, membershipCheckoutReconciliationResponse(initial.replay, requestId, true));
  }

  const attemptSnapshot = initial.attempt;
  const dispatchStartedAt = membershipCheckoutReconciliationTimestamp(attemptSnapshot.dispatch_started_at);
  const activeLeaseUntil = membershipCheckoutReconciliationTimestamp(attemptSnapshot.dispatch_lease_until);
  let discovery;
  let accountContext = null;
  if (
    !dispatchStartedAt ||
    !['outcome_unknown', 'dispatching'].includes(attemptSnapshot.status) ||
    (attemptSnapshot.status === 'dispatching' && activeLeaseUntil !== null && activeLeaseUntil > Date.now())
  ) {
    discovery = { classification: 'conflict', errorCode: 'attempt_not_reconcilable' };
  } else if (!attemptSnapshot.stripe_account_id || typeof attemptSnapshot.stripe_livemode !== 'boolean') {
    discovery = { classification: 'search_incomplete', errorCode: 'account_context_missing' };
  } else {
    try {
      accountContext = await resolveStripeAccountContext({
        secretKey: env.STRIPE_SECRET_KEY,
        expectedAccountId: env.STRIPE_ACCOUNT_ID || null,
        fetchImpl: ctx.stripeFetch || fetch,
      });
      discovery = await discoverMembershipCheckoutSession({
        attempt: attemptSnapshot,
        accountContext,
        secretKey: env.STRIPE_SECRET_KEY,
        fetchImpl: ctx.stripeFetch || fetch,
      });
    } catch (error) {
      const accountConflict = [
        'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_ACCOUNT',
        'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_MODE',
      ].includes(error.code);
      discovery = {
        classification: accountConflict ? 'conflict' : 'search_incomplete',
        errorCode: error.code || 'provider_unavailable',
      };
    }
  }

  const result = await withTransaction(localPool, async client => {
    await assertSiteCapabilityInTransaction(client, ctx, siteId, actor.user.id, 'memberships:manage');
    const replay = await client.query(
      'SELECT * FROM membership_checkout_reconciliations WHERE site_id=$1 AND attempt_id=$2 AND operator_key_digest=$3',
      [siteId, attemptId, keyDigest],
    );
    if (replay.rows[0]) {
      const record = replay.rows[0];
      const replayConflict = record.action !== action
        || (record.reason || null) !== reason
        || (record.evidence_reference || null) !== evidenceReference;
      return { record, replay: !replayConflict, replayConflict };
    }

    const identityResult = await client.query(
      'SELECT user_id,plan_id FROM membership_checkout_attempts WHERE site_id=$1 AND id=$2',
      [siteId, attemptId],
    );
    const attemptIdentity = identityResult.rows[0];
    if (!attemptIdentity) throw fail(404, 'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_ATTEMPT_NOT_FOUND', 'Membership checkout attempt not found.');
    await client.query(
      'SELECT pg_advisory_xact_lock(hashtext($1))',
      [`membership-checkout:${siteId}:${attemptIdentity.user_id}:${attemptIdentity.plan_id}`],
    );
    const replayAfterLock = await client.query(
      'SELECT * FROM membership_checkout_reconciliations WHERE site_id=$1 AND attempt_id=$2 AND operator_key_digest=$3',
      [siteId, attemptId, keyDigest],
    );
    if (replayAfterLock.rows[0]) {
      const record = replayAfterLock.rows[0];
      const replayConflict = record.action !== action
        || (record.reason || null) !== reason
        || (record.evidence_reference || null) !== evidenceReference;
      return { record, replay: !replayConflict, replayConflict };
    }
    const attemptResult = await client.query(
      'SELECT * FROM membership_checkout_attempts WHERE site_id=$1 AND id=$2 FOR UPDATE',
      [siteId, attemptId],
    );
    const attempt = attemptResult.rows[0];
    if (!attempt) throw fail(404, 'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_ATTEMPT_NOT_FOUND', 'Membership checkout attempt not found.');
    const membershipResult = await client.query(
      `SELECT id,status,checkout_attempt_id,provider_customer_id,provider_subscription_id
         FROM paid_memberships
        WHERE site_id=$1 AND user_id=$2 AND plan_id=$3
        FOR UPDATE`,
      [siteId, attempt.user_id, attempt.plan_id],
    );
    const memberships = membershipResult.rows;
    const previousStatus = attempt.status;
    let classification = discovery.classification;
    let errorCode = discovery.errorCode || null;
    let resultStatus = 'rejected';
    let newStatus = previousStatus;
    let appliedSession = null;

    if (!membershipCheckoutReconciliationSnapshotMatches(attempt, attemptSnapshot)) {
      classification = 'conflict';
      errorCode = 'attempt_changed_during_discovery';
    }

    const eligibleAttempt = ['outcome_unknown', 'dispatching'].includes(attempt.status)
      && !(attempt.status === 'dispatching'
        && membershipCheckoutReconciliationTimestamp(attempt.dispatch_lease_until) !== null
        && membershipCheckoutReconciliationTimestamp(attempt.dispatch_lease_until) > Date.now());

    if (
      classification === 'exact_match' &&
      action === 'attach_matching_session' &&
      eligibleAttempt &&
      memberships.every(row => row.status !== 'active')
    ) {
      const session = discovery.session;
      const successEligible = session.status === 'complete' && (
        (session.mode === 'payment' && ['paid', 'no_payment_required'].includes(session.payment_status)) ||
        (session.mode === 'subscription' && ['active', 'trialing'].includes(discovery.subscription?.status))
      );
      await client.query('SAVEPOINT membership_checkout_reconciliation_apply');
      try {
        if (successEligible) {
          await reconcileMembershipCheckoutSuccess(client, {
            eventType: 'checkout.session.completed',
            object: session,
            fail,
          });
        } else {
          await attachMembershipCheckoutSession(client, { object: session, fail });
        }
        await client.query('RELEASE SAVEPOINT membership_checkout_reconciliation_apply');
        resultStatus = 'applied';
        appliedSession = session;
        const saved = await client.query(
          'SELECT status FROM membership_checkout_attempts WHERE site_id=$1 AND id=$2',
          [siteId, attemptId],
        );
        newStatus = saved.rows[0]?.status || previousStatus;
      } catch (error) {
        await client.query('ROLLBACK TO SAVEPOINT membership_checkout_reconciliation_apply');
        await client.query('RELEASE SAVEPOINT membership_checkout_reconciliation_apply');
        classification = 'conflict';
        errorCode = typeof error.code === 'string' ? error.code.slice(0, 120) : 'reconciliation_apply_conflict';
      }
    } else if (
      classification === 'no_match_complete' &&
      action === 'confirm_no_session' &&
      eligibleAttempt &&
      !attempt.stripe_checkout_session_id &&
      !attempt.stripe_customer_id &&
      !attempt.stripe_subscription_id &&
      memberships.every(row => (
        row.status !== 'active' &&
        !row.provider_customer_id &&
        !row.provider_subscription_id
      ))
    ) {
      const failed = await client.query(
        `UPDATE membership_checkout_attempts
            SET status='failed',
                dispatch_lease_token=NULL,
                dispatch_lease_until=NULL,
                last_error_code='operator_confirmed_no_checkout_session',
                updated_at=now()
          WHERE site_id=$1 AND id=$2 AND status IN ('outcome_unknown','dispatching')
            AND (status <> 'dispatching' OR dispatch_lease_until IS NULL OR dispatch_lease_until <= now())
            AND stripe_checkout_session_id IS NULL
            AND stripe_customer_id IS NULL
            AND stripe_subscription_id IS NULL
          RETURNING status`,
        [siteId, attemptId],
      );
      if (failed.rows[0]) {
        await client.query(
          `UPDATE paid_memberships
              SET status='expired',updated_at=now()
            WHERE site_id=$1 AND checkout_attempt_id=$2 AND status='pending'`,
          [siteId, attemptId],
        );
        resultStatus = 'applied';
        newStatus = 'failed';
      } else {
        classification = 'conflict';
        errorCode = 'attempt_changed_before_terminal_transition';
      }
    } else if (classification === 'exact_match' && action === 'confirm_no_session') {
      errorCode = 'matching_session_exists';
    } else if (classification === 'no_match_complete' && action === 'attach_matching_session') {
      errorCode = 'operator_confirmation_required';
    } else if (classification === 'exact_match' && action === 'attach_matching_session') {
      classification = 'conflict';
      errorCode = errorCode || 'attempt_not_reconcilable';
    } else if (classification === 'no_match_complete' && action === 'confirm_no_session') {
      classification = 'conflict';
      errorCode = errorCode || 'no_session_confirmation_requirements_not_met';
    }

    const record = await writeMembershipCheckoutReconciliationRecord(client, ctx, {
      siteId,
      attemptId,
      keyDigest,
      action,
      classification,
      resultStatus,
      reason,
      evidenceReference,
      previousStatus,
      newStatus,
      attempt,
      session: appliedSession || (discovery.classification === 'exact_match' ? discovery.session : null),
      candidateSessionIds: discovery.matches?.map(match => match.sessionId) || [],
      errorCode,
    });
    return { record, replay: false };
  });

  if (result.replayConflict) {
    throw fail(409, 'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_IDEMPOTENCY_CONFLICT', 'This Idempotency-Key is already bound to a different reconciliation action or evidence.');
  }
  const status = membershipCheckoutReconciliationHttpStatus(result.record);
  return sendJson(res, status, membershipCheckoutReconciliationResponse(result.record, requestId, result.replay));
}


module.exports = {
  handleMembershipCheckoutReconciliationDiagnostic,
  handleMembershipCheckoutReconciliationAction,
};
