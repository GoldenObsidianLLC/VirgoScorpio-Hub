'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { createPostgresPool } = require('../../packages/db/src/postgres-store');
const { createIdentityService, hashPassword } = require('../../packages/auth/src/service');
const { createApiServer } = require('../../apps/api/src/server');

const enabled = Boolean(
  process.env.DATABASE_URL &&
  process.env.VIRGOSCORPIO_HUB_RUN_POSTGRES_INTEGRATION === 'true'
);

test(
  'membership checkout attempts converge by site/user/plan/key under PostgreSQL concurrency',
  { skip: !enabled },
  async t => {
    const pool = createPostgresPool({
      DATABASE_URL: process.env.DATABASE_URL,
      DATABASE_POOL_MAX: '10',
    });
    const siteIds = [];
    const planIds = [];
    const userIds = [];
    let server = null;
    const originalFetch = global.fetch;
    const providerCalls = [];

    const env = {
      ...process.env,
      NODE_ENV: 'test',
      DATABASE_URL: process.env.DATABASE_URL,
      REQUIRE_VERIFIED_EMAIL: 'false',
      STRIPE_SECRET_KEY: 'sk_test_membership_attempt_integration_fixture',
      STRIPE_ACCOUNT_ID: 'acct_membership_attempt_integration',
      STRIPE_CHECKOUT_SUCCESS_URL: 'https://shop.example.test/membership/success',
      STRIPE_CHECKOUT_CANCEL_URL: 'https://shop.example.test/membership/cancel',
    };
    delete env.VIRGOSCORPIO_HUB_API_TOKEN;

    global.fetch = async (input, options = {}) => {
      if (String(input) === 'https://api.stripe.com/v1/account') {
        return {
          ok: true,
          status: 200,
          async text() { return JSON.stringify({ id: env.STRIPE_ACCOUNT_ID, livemode: false }); },
        };
      }
      if (String(input) === 'https://api.stripe.com/v1/checkout/sessions') {
        const form = new URLSearchParams(options.body || '');
        const headers = new Headers(options.headers || {});
        const index = providerCalls.length + 1;
        providerCalls.push({
          idempotencyKey: headers.get('idempotency-key'),
          mode: form.get('mode'),
          metadata: form.get('metadata[checkout_attempt_id]'),
        });
        return {
          ok: true,
          status: 200,
          async text() {
            await new Promise(resolve => setTimeout(resolve, 75));
            return JSON.stringify({
              id: `cs_test_membership_concurrency_${index}`,
              url: `https://checkout.example.test/membership-${index}`,
              mode: form.get('mode'),
              livemode: false,
              status: 'open',
              payment_status: 'unpaid',
              customer: `cus_testmembership${index}`,
              subscription: form.get('mode') === 'subscription' ? `sub_testmembership${index}` : null,
              expires_at: Math.floor(Date.now() / 1000) + 60 * 60,
            });
          },
        };
      }
      return originalFetch(input, options);
    };

    const identity = createIdentityService({ pool, env });
    t.after(async () => {
      global.fetch = originalFetch;
      if (server) {
        if (server.listening) await new Promise(resolve => server.close(resolve));
        await server.virgoScorpioHub.close().catch(() => {});
      }
      if (siteIds.length) {
        await pool.query('DELETE FROM paid_memberships WHERE site_id=ANY($1::uuid[])', [siteIds]).catch(() => {});
        await pool.query('DELETE FROM membership_checkout_attempts WHERE site_id=ANY($1::uuid[])', [siteIds]).catch(() => {});
        await pool.query('DELETE FROM membership_plans WHERE site_id=ANY($1::uuid[])', [siteIds]).catch(() => {});
        await pool.query('DELETE FROM sites WHERE id=ANY($1::uuid[])', [siteIds]).catch(() => {});
      }
      if (userIds.length) {
        await pool.query('DELETE FROM auth_sessions WHERE user_id=ANY($1::uuid[])', [userIds]).catch(() => {});
        await pool.query('DELETE FROM users WHERE id=ANY($1::uuid[])', [userIds]).catch(() => {});
      }
      await pool.end();
    });

    const siteAResult = await pool.query(
      'INSERT INTO sites(slug,name) VALUES($1,$2) RETURNING id',
      [`membership-attempt-a-${randomUUID().slice(0, 8)}`, 'Membership Attempt Site A'],
    );
    const siteA = siteAResult.rows[0].id;
    siteIds.push(siteA);

    const siteBResult = await pool.query(
      'INSERT INTO sites(slug,name) VALUES($1,$2) RETURNING id',
      [`membership-attempt-b-${randomUUID().slice(0, 8)}`, 'Membership Attempt Site B'],
    );
    const siteB = siteBResult.rows[0].id;
    siteIds.push(siteB);

    const userResult = await pool.query(
      `INSERT INTO users(email,display_name,password_hash,status)
       VALUES($1,$2,$3,'active') RETURNING id,email`,
      [
        `membership-attempt-${randomUUID()}@example.test`,
        'Membership Checkout Customer',
        await hashPassword('Membership-Attempt-Integration-2026'),
      ],
    );
    const user = userResult.rows[0];
    userIds.push(user.id);

    const siteOwnerRole = await pool.query("SELECT id FROM roles WHERE slug='site-owner'");
    assert.equal(siteOwnerRole.rowCount, 1, 'the site-owner role must be seeded');
    await pool.query(
      'INSERT INTO site_memberships(site_id,user_id,role_id) VALUES($1,$2,$3),($4,$2,$3)',
      [siteA, user.id, siteOwnerRole.rows[0].id, siteB],
    );

    async function createPlan(siteId, suffix) {
      const result = await pool.query(
        `INSERT INTO membership_plans(
           site_id,slug,name,description,price_minor,currency,interval_unit,interval_count,access_rules,active
         ) VALUES($1,$2,$3,'Integration plan',1299,'USD','month',1,'{}'::jsonb,true)
         RETURNING id`,
        [siteId, `membership-${suffix}-${randomUUID().slice(0, 8)}`, `Membership ${suffix}`],
      );
      planIds.push(result.rows[0].id);
      return result.rows[0].id;
    }

    const planSameKey = await createPlan(siteA, 'same-key');
    const planDistinctKeys = await createPlan(siteA, 'distinct-keys');
    const planSiteA = await createPlan(siteA, 'site-scope-a');
    const planSiteB = await createPlan(siteB, 'site-scope-b');

    const session = await identity.login({
      email: user.email,
      password: 'Membership-Attempt-Integration-2026',
      ip: '127.0.0.1',
      userAgent: 'membership-checkout-attempt-integration-test',
    });
    assert.equal(session.mfaRequired, false);

    server = createApiServer({
      env,
      pool,
      identityService: identity,
      logger: { error() {} },
    });
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });

    const base = `http://127.0.0.1:${server.address().port}`;
    async function checkout(siteId, planId, idempotencyKey, token = session.token) {
      const response = await fetch(`${base}/api/v1/sites/${siteId}/memberships/checkout`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
          'idempotency-key': idempotencyKey,
        },
        body: JSON.stringify({ planId }),
      });
      return { status: response.status, body: await response.json() };
    }

    const sameKey = `same-key-${randomUUID().replace(/-/g, '')}`;
    const sameKeyResponses = await Promise.all([
      checkout(siteA, planSameKey, sameKey),
      checkout(siteA, planSameKey, sameKey),
    ]);
    assert.ok(sameKeyResponses.every(result => [200, 201, 202].includes(result.status)));
    assert.equal(new Set(sameKeyResponses.map(result => result.body.attemptId)).size, 1);
    assert.equal(providerCalls.length, 1, 'same-key concurrent calls must dispatch only one Stripe request');

    const sameKeyAttempt = await pool.query(
      `SELECT id,status,client_key_digest,stripe_idempotency_key
         FROM membership_checkout_attempts
        WHERE site_id=$1 AND user_id=$2 AND plan_id=$3`,
      [siteA, user.id, planSameKey],
    );
    assert.equal(sameKeyAttempt.rowCount, 1);
    assert.equal(sameKeyAttempt.rows[0].status, 'session_created');
    assert.match(sameKeyAttempt.rows[0].client_key_digest, /^[a-f0-9]{64}$/);
    assert.notEqual(sameKeyAttempt.rows[0].client_key_digest, sameKey);
    assert.equal(sameKeyAttempt.rows[0].stripe_idempotency_key, `vsh_mem_${sameKeyAttempt.rows[0].id}`);
    assert.equal(providerCalls[0].idempotencyKey, sameKeyAttempt.rows[0].stripe_idempotency_key);
    assert.equal(providerCalls[0].metadata, sameKeyAttempt.rows[0].id);

    const distinctKeyResponses = await Promise.all([
      checkout(siteA, planDistinctKeys, `distinct-a-${randomUUID().replace(/-/g, '')}`),
      checkout(siteA, planDistinctKeys, `distinct-b-${randomUUID().replace(/-/g, '')}`),
    ]);
    assert.equal(distinctKeyResponses.filter(result => result.status === 409).length, 1);
    assert.equal(distinctKeyResponses.filter(result => [200, 201, 202].includes(result.status)).length, 1);
    const distinctAttempts = await pool.query(
      `SELECT id,status FROM membership_checkout_attempts
        WHERE site_id=$1 AND user_id=$2 AND plan_id=$3`,
      [siteA, user.id, planDistinctKeys],
    );
    assert.equal(distinctAttempts.rowCount, 1, 'distinct keys must serialize to one unresolved purchase attempt');
    assert.equal(providerCalls.length, 2, 'the rejected distinct key must not dispatch to Stripe');

    const sharedAcrossSitesKey = `cross-site-${randomUUID().replace(/-/g, '')}`;
    const crossSiteResponses = await Promise.all([
      checkout(siteA, planSiteA, sharedAcrossSitesKey),
      checkout(siteB, planSiteB, sharedAcrossSitesKey),
    ]);
    assert.ok(crossSiteResponses.every(result => [200, 201, 202].includes(result.status)));
    assert.equal(new Set(crossSiteResponses.map(result => result.body.attemptId)).size, 2);
    const crossSiteAttempts = await pool.query(
      `SELECT site_id,id,client_key_digest FROM membership_checkout_attempts
        WHERE user_id=$1 AND plan_id=ANY($2::uuid[])`,
      [user.id, [planSiteA, planSiteB]],
    );
    assert.equal(crossSiteAttempts.rowCount, 2, 'the same client key is independently scoped by site and plan');
    assert.equal(new Set(crossSiteAttempts.rows.map(row => row.site_id)).size, 2);
    assert.equal(new Set(crossSiteAttempts.rows.map(row => row.client_key_digest)).size, 1);
    assert.equal(providerCalls.length, 4);

    // A Site-B-only member may use Site B's plan but must not create an attempt
    // or dispatch a provider request for Site A, even with a valid Site-A plan ID.
    const siteBOnlyUserResult = await pool.query(
      `INSERT INTO users(email,display_name,password_hash,status)
       VALUES($1,$2,$3,'active') RETURNING id,email`,
      [
        `membership-site-b-only-${randomUUID()}@example.test`,
        'Site B Only Membership Customer',
        await hashPassword('Membership-Site-B-Only-2026'),
      ],
    );
    const siteBOnlyUser = siteBOnlyUserResult.rows[0];
    userIds.push(siteBOnlyUser.id);
    await pool.query(
      'INSERT INTO site_memberships(site_id,user_id,role_id) VALUES($1,$2,$3)',
      [siteB, siteBOnlyUser.id, siteOwnerRole.rows[0].id],
    );
    const siteBOnlySession = await identity.login({
      email: siteBOnlyUser.email,
      password: 'Membership-Site-B-Only-2026',
      ip: '127.0.0.1',
      userAgent: 'membership-checkout-site-b-only-isolation-test',
    });
    assert.equal(siteBOnlySession.mfaRequired, false);

    const siteBOnlyPositiveControl = await checkout(
      siteB,
      planSiteB,
      `site-b-only-${randomUUID().replace(/-/g, '')}`,
      siteBOnlySession.token,
    );
    assert.ok([200, 201, 202].includes(siteBOnlyPositiveControl.status));
    const siteBOnlyAttempt = await pool.query(
      `SELECT id,site_id,user_id,plan_id,status
         FROM membership_checkout_attempts
        WHERE user_id=$1`,
      [siteBOnlyUser.id],
    );
    assert.equal(siteBOnlyAttempt.rowCount, 1);
    assert.equal(siteBOnlyAttempt.rows[0].site_id, siteB);
    assert.equal(siteBOnlyAttempt.rows[0].plan_id, planSiteB);
    assert.equal(providerCalls.length, 5, 'the Site B positive control must dispatch exactly once');
    assert.equal(providerCalls[4].metadata, siteBOnlyAttempt.rows[0].id);

    const deniedCrossSiteCheckout = await checkout(
      siteA,
      planSiteA,
      `site-a-denied-${randomUUID().replace(/-/g, '')}`,
      siteBOnlySession.token,
    );
    assert.equal(deniedCrossSiteCheckout.status, 403);
    assert.equal(deniedCrossSiteCheckout.body.code, 'ERR_VIRGOSCORPIO_HUB_TENANT_FORBIDDEN');
    assert.equal(Object.hasOwn(deniedCrossSiteCheckout.body, 'attemptId'), false);
    assert.equal(Object.hasOwn(deniedCrossSiteCheckout.body, 'checkoutUrl'), false);
    assert.doesNotMatch(JSON.stringify(deniedCrossSiteCheckout.body), /Site A Membership|checkoutUrl/i);

    const siteAOnlyAttempt = await pool.query(
      `SELECT id FROM membership_checkout_attempts
        WHERE site_id=$1 AND user_id=$2 AND plan_id=$3`,
      [siteA, siteBOnlyUser.id, planSiteA],
    );
    assert.equal(siteAOnlyAttempt.rowCount, 0, 'denied cross-site checkout must not persist an attempt');
    const siteBOnlyAttemptsAfterDenial = await pool.query(
      `SELECT site_id,plan_id FROM membership_checkout_attempts WHERE user_id=$1`,
      [siteBOnlyUser.id],
    );
    assert.equal(siteBOnlyAttemptsAfterDenial.rowCount, 1);
    assert.equal(siteBOnlyAttemptsAfterDenial.rows[0].site_id, siteB);
    assert.equal(siteBOnlyAttemptsAfterDenial.rows[0].plan_id, planSiteB);
    assert.equal(providerCalls.length, 5, 'denied cross-site checkout must not call Stripe');
  },
);
