'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { createPostgresPool } = require('../../packages/db/src/postgres-store');
const { createIdentityService, hashPassword } = require('../../packages/auth/src/service');
const { handleMembershipCheckoutReconciliationAction } = require('../../packages/billing/src/membership-checkout-reconciliation-service');

const enabled = Boolean(
  process.env.DATABASE_URL &&
  process.env.VIRGOSCORPIO_HUB_RUN_POSTGRES_INTEGRATION === 'true'
);

test(
  'PostgreSQL integration: membership checkout state, operator result, and audit roll back and retry atomically',
  { skip: !enabled },
  async t => {
    const pool = createPostgresPool({
      DATABASE_URL: process.env.DATABASE_URL,
      DATABASE_POOL_MAX: '8',
    });
    const env = {
      ...process.env,
      NODE_ENV: 'test',
      DATABASE_URL: process.env.DATABASE_URL,
      STRIPE_SECRET_KEY: 'sk_test_membership_reconciliation_atomicity_fixture',
      STRIPE_ACCOUNT_ID: 'acct_membership_reconcile_atomicity',
    };
    const identity = createIdentityService({ pool, env });
    const siteId = randomUUID();
    const userId = randomUUID();
    const planId = randomUUID();
    const attemptId = randomUUID();
    const suffix = randomUUID().replace(/-/g, '').slice(0, 16);
    const siteSlug = 'membership-reconcile-' + suffix;
    const userEmail = 'membership-reconcile-' + suffix + '@example.test';
    const attemptKey = 'operator-reconcile-atomicity-' + suffix;
    const stripeAccountId = env.STRIPE_ACCOUNT_ID;
    const planSnapshot = {
      name: 'Atomicity Membership',
      mode: 'subscription',
      priceMinor: 1299,
      currency: 'USD',
      intervalUnit: 'month',
      intervalCount: 3,
    };
    const triggerSuffix = randomUUID().replace(/-/g, '');
    const triggerFunction = 'test_fail_membership_reconciliation_audit_' + triggerSuffix;
    const triggerName = 'test_fail_membership_reconciliation_audit_tr_' + triggerSuffix;
    let triggerInstalled = false;

    const fail = (statusCode, code, message) => Object.assign(new Error(message), { statusCode, code });
    const stripeFetch = async input => {
      const url = new URL(String(input));
      const response = data => ({
        ok: true,
        status: 200,
        async text() { return JSON.stringify(data); },
      });
      if (url.pathname === '/v1/account') {
        return response({ id: stripeAccountId, livemode: false });
      }
      if (url.pathname === '/v1/checkout/sessions' || url.pathname === '/v1/events') {
        return response({ data: [], has_more: false });
      }
      throw new Error('Unexpected Stripe request in reconciliation atomicity integration test.');
    };

    async function removeAuditFailure() {
      if (!triggerInstalled) return;
      await pool.query('DROP TRIGGER IF EXISTS "' + triggerName + '" ON audit_events');
      await pool.query('DROP FUNCTION IF EXISTS "' + triggerFunction + '"()');
      triggerInstalled = false;
    }

    async function reconciliationSnapshot() {
      const result = await pool.query(
        'SELECT status,last_error_code FROM membership_checkout_attempts WHERE site_id=$1 AND id=$2',
        [siteId, attemptId],
      );
      return result.rows[0] || null;
    }

    async function reconciliationCount() {
      const result = await pool.query(
        'SELECT count(*)::int AS count FROM membership_checkout_reconciliations WHERE site_id=$1 AND attempt_id=$2',
        [siteId, attemptId],
      );
      return result.rows[0].count;
    }

    async function auditCount() {
      const result = await pool.query(
        "SELECT count(*)::int AS count FROM audit_events WHERE site_id=$1 AND action='membership.checkout_reconciled' AND target_id=$2",
        [siteId, attemptId],
      );
      return result.rows[0].count;
    }

    function context(requestId) {
      const res = { statusCode: 0, payload: null };
      const ctx = {
        req: { headers: { 'idempotency-key': attemptKey } },
        res,
        actor: { user: { id: userId } },
        localPool: pool,
        env,
        identity,
        stripeFetch,
        requestId,
        fail,
        sendJson(response, statusCode, payload) {
          response.statusCode = statusCode;
          response.payload = payload;
          return true;
        },
        async assertSiteCapabilityInTransaction() {},
      };
      return ctx;
    }

    t.after(async () => {
      await removeAuditFailure().catch(() => {});
      await pool.query('DELETE FROM sites WHERE id=$1', [siteId]).catch(() => {});
      await pool.query('DELETE FROM users WHERE id=$1', [userId]).catch(() => {});
      await pool.end();
    });

    await pool.query(
      'INSERT INTO sites(id,slug,name) VALUES($1,$2,$3)',
      [siteId, siteSlug, 'Membership Reconciliation Atomicity'],
    );
    await pool.query(
      "INSERT INTO users(id,email,display_name,password_hash,status) VALUES($1,$2,'Reconciliation Actor',$3,'active')",
      [userId, userEmail, await hashPassword('Membership-Reconciliation-Atomicity-2026')],
    );
    await pool.query(
      'INSERT INTO membership_plans(id,site_id,slug,name,price_minor,currency,interval_unit,interval_count) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
      [planId, siteId, 'atomicity-plan', 'Atomicity Membership', 1299, 'USD', 'month', 3],
    );
    await pool.query(
      `INSERT INTO membership_checkout_attempts
        (id,site_id,user_id,plan_id,client_key_digest,request_fingerprint,
         stripe_idempotency_key,status,plan_snapshot,dispatch_started_at,
         stripe_account_id,stripe_livemode)
       VALUES($1,$2,$3,$4,$5,$6,$7,'outcome_unknown',$8::jsonb,now()-interval '1 hour',$9,false)`,
      [
        attemptId,
        siteId,
        userId,
        planId,
        'a'.repeat(64),
        'b'.repeat(64),
        'vsh_mem_' + attemptId,
        JSON.stringify(planSnapshot),
        stripeAccountId,
      ],
    );

    await pool.query(
      'CREATE FUNCTION "' + triggerFunction + '"() RETURNS trigger LANGUAGE plpgsql AS $audit$ ' +
      'BEGIN ' +
      "IF NEW.site_id = '" + siteId + "'::uuid AND NEW.action = 'membership.checkout_reconciled' THEN " +
      "RAISE EXCEPTION 'simulated membership reconciliation audit failure' USING ERRCODE = '23505'; " +
      'END IF; RETURN NEW; END; $audit$',
    );
    await pool.query(
      'CREATE TRIGGER "' + triggerName + '" BEFORE INSERT ON audit_events ' +
      'FOR EACH ROW EXECUTE FUNCTION "' + triggerFunction + '"()',
    );
    triggerInstalled = true;

    const body = {
      action: 'confirm_no_session',
      reason: 'Provider search found no matching Checkout Session',
      evidenceReference: 'STRIPE-CASE-' + suffix,
    };
    await assert.rejects(
      handleMembershipCheckoutReconciliationAction(context('membership-reconcile-audit-failure'), siteId, attemptId, body),
      error => error.statusCode === 503
        && error.code === 'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_AUDIT_FAILED',
    );

    assert.equal((await reconciliationSnapshot()).status, 'outcome_unknown');
    assert.equal(await reconciliationCount(), 0);
    assert.equal(await auditCount(), 0);

    await removeAuditFailure();
    const retryContexts = [
      context('membership-reconcile-audit-retry-a'),
      context('membership-reconcile-audit-retry-b'),
    ];
    await Promise.all(retryContexts.map(retryContext => (
      handleMembershipCheckoutReconciliationAction(retryContext, siteId, attemptId, body)
    )));

    assert.deepEqual(retryContexts.map(retryContext => retryContext.res.statusCode), [200, 200]);
    assert.deepEqual(
      retryContexts.map(retryContext => retryContext.res.payload.resultStatus),
      ['applied', 'applied'],
    );
    assert.deepEqual(
      retryContexts.map(retryContext => retryContext.res.payload.idempotentReplay).sort(),
      [false, true],
    );
    assert.equal((await reconciliationSnapshot()).status, 'failed');
    assert.equal(await reconciliationCount(), 1);
    assert.equal(await auditCount(), 1);
  },
);
