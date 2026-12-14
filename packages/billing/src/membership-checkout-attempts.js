'use strict';

const { createHash } = require('node:crypto');

const MEMBERSHIP_CHECKOUT_IDEMPOTENCY_KEY_RE = /^[A-Za-z0-9_-]{8,120}$/;
const SNAPSHOT_FIELDS = Object.freeze([
  'planId',
  'name',
  'description',
  'priceMinor',
  'currency',
  'intervalUnit',
  'intervalCount',
  'mode',
]);

function membershipCheckoutError(message, code, statusCode) {
  const error = new Error(message);
  error.code = code;
  error.statusCode = statusCode;
  return error;
}

/**
 * Validate the caller-supplied Idempotency-Key without normalizing its bytes.
 * The original key is never persisted; callers should store only its digest.
 */
function validateMembershipCheckoutIdempotencyKey(value) {
  if (typeof value !== 'string' || !MEMBERSHIP_CHECKOUT_IDEMPOTENCY_KEY_RE.test(value)) {
    throw membershipCheckoutError(
      'A valid Idempotency-Key header is required for membership checkout.',
      'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_IDEMPOTENCY_KEY',
      400,
    );
  }
  return value;
}

/**
 * Return the SHA-256 digest used as the durable, scoped client-key identity.
 */
function digestMembershipCheckoutKey(key) {
  const validatedKey = validateMembershipCheckoutIdempotencyKey(key);
  return createHash('sha256').update(validatedKey, 'utf8').digest('hex');
}

/**
 * Build the immutable Checkout request snapshot from a database membership
 * plan. No caller-supplied pricing, currency, or interval values are accepted.
 */
function buildMembershipCheckoutSnapshot(plan) {
  if (!plan || typeof plan !== 'object') {
    throw membershipCheckoutError(
      'Membership plan snapshot is invalid.',
      'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_PLAN_SNAPSHOT',
      500,
    );
  }

  const priceMinor = Number(plan.price_minor);
  const intervalCount = Number(plan.interval_count);
  const currency = typeof plan.currency === 'string' ? plan.currency.toUpperCase() : '';
  const intervalUnit = plan.interval_unit;
  const name = typeof plan.name === 'string' ? plan.name.trim() : '';
  const description = typeof plan.description === 'string' ? plan.description : '';

  if (
    typeof plan.id !== 'string' ||
    !plan.id ||
    !name ||
    name.length > 180 ||
    description.length > 8000 ||
    !Number.isSafeInteger(priceMinor) ||
    priceMinor < 0 ||
    !/^[A-Z]{3}$/.test(currency) ||
    !['one_time', 'month', 'year'].includes(intervalUnit) ||
    !Number.isInteger(intervalCount) ||
    intervalCount < 1 ||
    intervalCount > 12
  ) {
    throw membershipCheckoutError(
      'Membership plan snapshot is invalid.',
      'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_PLAN_SNAPSHOT',
      500,
    );
  }

  return {
    planId: plan.id,
    name,
    description,
    priceMinor,
    currency,
    intervalUnit,
    intervalCount,
    mode: intervalUnit === 'one_time' ? 'payment' : 'subscription',
  };
}

/**
 * Fingerprint only the immutable purchase fields in a fixed order. This makes
 * equivalent snapshots independent of object property insertion order.
 */
function fingerprintMembershipCheckoutSnapshot(snapshot) {
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
    throw membershipCheckoutError(
      'Membership checkout snapshot is invalid.',
      'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_PLAN_SNAPSHOT',
      500,
    );
  }

  const canonical = {};
  for (const field of SNAPSHOT_FIELDS) {
    if (!Object.hasOwn(snapshot, field)) {
      throw membershipCheckoutError(
        'Membership checkout snapshot is incomplete.',
        'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_PLAN_SNAPSHOT',
        500,
      );
    }
    canonical[field] = snapshot[field];
  }

  return createHash('sha256').update(JSON.stringify(canonical), 'utf8').digest('hex');
}

module.exports = {
  validateMembershipCheckoutIdempotencyKey,
  digestMembershipCheckoutKey,
  buildMembershipCheckoutSnapshot,
  fingerprintMembershipCheckoutSnapshot,
};
