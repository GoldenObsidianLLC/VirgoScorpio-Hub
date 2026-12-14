'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  validateMembershipCheckoutIdempotencyKey,
  digestMembershipCheckoutKey,
  buildMembershipCheckoutSnapshot,
  fingerprintMembershipCheckoutSnapshot,
} = require('../packages/billing/src/membership-checkout-attempts');

test('accepts bounded ASCII Idempotency-Key values and rejects malformed values', () => {
  assert.equal(validateMembershipCheckoutIdempotencyKey('key-1234'), 'key-1234');
  assert.equal(validateMembershipCheckoutIdempotencyKey('a'.repeat(120)), 'a'.repeat(120));

  for (const value of [
    undefined,
    null,
    '',
    'a'.repeat(7),
    'a'.repeat(121),
    'contains spaces',
    'unicode-😀',
    'key.with.dot',
    'key/with/slash',
    12345678,
  ]) {
    assert.throws(
      () => validateMembershipCheckoutIdempotencyKey(value),
      error => error.code === 'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_IDEMPOTENCY_KEY'
        && error.statusCode === 400,
    );
  }
});

test('stores only a deterministic SHA-256 digest of the caller key', () => {
  const key = 'key-1234';
  const digest = digestMembershipCheckoutKey(key);

  assert.equal(digest, '7f17e18dd165aed6ee86494024ceaffbf1e7d435e0dab2c97712b9426f353983');
  assert.equal(digest.includes(key), false);
  assert.match(digest, /^[a-f0-9]{64}$/);
});

test('builds an immutable snapshot from server-owned membership plan fields', () => {
  const snapshot = buildMembershipCheckoutSnapshot({
    id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    name: 'Premium Membership',
    description: 'Access to premium content',
    price_minor: '1299',
    currency: 'usd',
    interval_unit: 'month',
    interval_count: 3,
    active: true,
    access_rules: { premium: true },
  });

  assert.deepEqual(snapshot, {
    planId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    name: 'Premium Membership',
    description: 'Access to premium content',
    priceMinor: 1299,
    currency: 'USD',
    intervalUnit: 'month',
    intervalCount: 3,
    mode: 'subscription',
  });
  assert.equal(Object.hasOwn(snapshot, 'access_rules'), false);
  assert.equal(Object.hasOwn(snapshot, 'price_minor'), false);
});

test('maps one-time plans to payment mode without changing their existing amount or interval', () => {
  const snapshot = buildMembershipCheckoutSnapshot({
    id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    name: 'Lifetime Membership',
    description: '',
    price_minor: 5000,
    currency: 'USD',
    interval_unit: 'one_time',
    interval_count: 1,
  });

  assert.equal(snapshot.mode, 'payment');
  assert.equal(snapshot.priceMinor, 5000);
  assert.equal(snapshot.intervalUnit, 'one_time');
  assert.equal(snapshot.intervalCount, 1);
});

test('fingerprints are stable across object key order and change with immutable purchase terms', () => {
  const snapshot = {
    planId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    name: 'Premium Membership',
    description: 'Access to premium content',
    priceMinor: 1299,
    currency: 'USD',
    intervalUnit: 'month',
    intervalCount: 3,
    mode: 'subscription',
  };
  const reordered = {
    mode: 'subscription',
    intervalCount: 3,
    intervalUnit: 'month',
    currency: 'USD',
    priceMinor: 1299,
    description: 'Access to premium content',
    name: 'Premium Membership',
    planId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  };

  const fingerprint = fingerprintMembershipCheckoutSnapshot(snapshot);
  assert.equal(fingerprint, fingerprintMembershipCheckoutSnapshot(reordered));
  assert.match(fingerprint, /^[a-f0-9]{64}$/);
  assert.notEqual(
    fingerprint,
    fingerprintMembershipCheckoutSnapshot({ ...snapshot, priceMinor: 1300 }),
  );
});
