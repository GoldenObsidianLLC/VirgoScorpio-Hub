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
  '0024_membership_checkout_provider_context.sql',
);
const migration = fs.existsSync(migrationPath)
  ? fs.readFileSync(migrationPath, 'utf8')
  : '';

test('provider account and mode are nullable only for historical attempts', () => {
  assert.match(migration, /ALTER TABLE membership_checkout_attempts/i);
  assert.match(migration, /ADD COLUMN IF NOT EXISTS stripe_account_id text/i);
  assert.match(migration, /ADD COLUMN IF NOT EXISTS stripe_livemode boolean/i);
  assert.match(migration, /stripe_account_id[\s\S]*stripe_livemode[\s\S]*CHECK/i);
  assert.match(migration, /stripe_account_id IS NULL AND stripe_livemode IS NULL/i);
  assert.match(migration, /stripe_account_id ~ '\^acct_/i);
});

test('operator reconciliation idempotency is tenant and attempt scoped', () => {
  assert.match(migration, /CREATE TABLE IF NOT EXISTS membership_checkout_reconciliations/i);
  for (const column of [
    'site_id',
    'attempt_id',
    'operator_key_digest',
    'action',
    'classification',
    'result_status',
    'previous_status',
    'new_status',
    'created_by',
    'request_id',
  ]) {
    assert.ok(migration.includes(column), `migration is missing ${column}`);
  }
  assert.match(migration, /UNIQUE\s*\(site_id,\s*attempt_id,\s*operator_key_digest\)/i);
  assert.match(migration, /FOREIGN KEY\s*\(site_id,\s*attempt_id\)/i);
  assert.match(migration, /REFERENCES membership_checkout_attempts\s*\(site_id,\s*id\)/i);
});

test('reconciliation records constrain actions, outcomes, and digest shape', () => {
  assert.match(migration, /operator_key_digest[\s\S]*CHECK/i);
  assert.match(migration, /'attach_matching_session'/);
  assert.match(migration, /'confirm_no_session'/);
  assert.match(migration, /'exact_match'/);
  assert.match(migration, /'no_match_complete'/);
  assert.match(migration, /'ambiguous'/);
  assert.match(migration, /'conflict'/);
  assert.match(migration, /'search_incomplete'/);
  assert.match(migration, /'applied'/);
  assert.match(migration, /'rejected'/);
});

test('migration is rerunnable and indexes tenant attempt history', () => {
  assert.match(migration, /ADD COLUMN IF NOT EXISTS/i);
  assert.match(migration, /CREATE TABLE IF NOT EXISTS/i);
  assert.match(migration, /CREATE (?:UNIQUE )?INDEX IF NOT EXISTS/i);
  assert.match(migration, /membership_checkout_reconciliations_site_attempt_idx/i);
});
