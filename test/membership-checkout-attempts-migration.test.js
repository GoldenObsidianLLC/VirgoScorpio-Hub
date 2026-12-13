'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const migrationPath = path.join(
  __dirname,
  '..',
  'database',
  'migrations',
  '0023_membership_checkout_attempts.sql',
);
const migration = fs.existsSync(migrationPath)
  ? fs.readFileSync(migrationPath, 'utf8')
  : '';

test('migration creates the durable membership checkout attempt table', () => {
  assert.match(migration, /CREATE TABLE IF NOT EXISTS membership_checkout_attempts/i);
  for (const column of [
    'site_id',
    'user_id',
    'plan_id',
    'client_key_digest',
    'request_fingerprint',
    'stripe_idempotency_key',
    'plan_snapshot',
    'dispatch_lease_token',
    'dispatch_lease_until',
    'stripe_checkout_session_id',
    'stripe_subscription_id',
    'checkout_url',
  ]) {
    assert.ok(migration.includes(column), `migration is missing column ${column}`);
  }
});

test('migration constrains attempt states and serializes one unresolved attempt per plan', () => {
  assert.ok(migration.includes('CHECK (status IN ('));
  for (const state of ['prepared', 'dispatching', 'outcome_unknown', 'session_created', 'completed', 'expired', 'failed']) {
    assert.ok(migration.includes(`'${state}'`), `migration is missing state ${state}`);
  }
  assert.ok(migration.includes('membership_checkout_attempts_one_unresolved_idx'));
  assert.ok(migration.includes("WHERE status IN ('prepared', 'dispatching', 'outcome_unknown', 'session_created')"));
});

test('migration uniquely binds client keys and non-null provider identifiers', () => {
  assert.ok(migration.includes('membership_checkout_attempts_client_key_idx'));
  assert.ok(migration.includes('ON membership_checkout_attempts(site_id, user_id, plan_id, client_key_digest)'));
  assert.ok(migration.includes('membership_checkout_attempts_session_idx'));
  assert.ok(migration.includes('WHERE stripe_checkout_session_id IS NOT NULL'));
  assert.ok(migration.includes('membership_checkout_attempts_subscription_idx'));
  assert.ok(migration.includes('WHERE stripe_subscription_id IS NOT NULL'));
});

test('paid memberships gain a nullable one-to-one tenant-scoped attempt reference', () => {
  assert.ok(migration.includes('ALTER TABLE paid_memberships'));
  assert.ok(migration.includes('ADD COLUMN IF NOT EXISTS checkout_attempt_id uuid'));
  assert.ok(migration.includes('paid_memberships_checkout_attempt_idx'));
  assert.ok(migration.includes('FOREIGN KEY (site_id, checkout_attempt_id)'));
  assert.ok(migration.includes('REFERENCES membership_checkout_attempts(site_id, id)'));
});
