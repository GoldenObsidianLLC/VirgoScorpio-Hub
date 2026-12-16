'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHmac, randomUUID } = require('node:crypto');
const { createPostgresPool } = require('../../packages/db/src/postgres-store');
const { createApiServer } = require('../../apps/api/src/server');

const enabled = Boolean(
  process.env.DATABASE_URL &&
  process.env.VIRGOSCORPIO_HUB_RUN_POSTGRES_INTEGRATION === 'true'
);
const WEBHOOK_SECRET = 'whsec_virgoscorpio_hub_postgres_tenant_fixture';

function membershipMetadata(siteId, userId, planId) {
  return {
    purchase_type: 'membership',
    site_id: siteId,
    user_id: userId,
    membership_plan_id: planId,
  };
}

function signedEvent(event) {
  const rawBody = Buffer.from(JSON.stringify(event));
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = createHmac('sha256', WEBHOOK_SECRET)
    .update(String(timestamp) + '.')
    .update(rawBody)
    .digest('hex');
  return {
    rawBody,
    signature: 't=' + timestamp + ',v1=' + signature,
  };
}

test(
  'signed Stripe membership subscription webhooks resolve only the matching PostgreSQL tenant membership',
  { skip: !enabled },
  async t => {
    const pool = createPostgresPool({
      DATABASE_URL: process.env.DATABASE_URL,
      DATABASE_POOL_MAX: '8',
    });
    const siteIds = [];
    const userIds = [];
    const planIds = [];
    const eventIds = [];
    const providerCalls = [];
    let server = null;

    const env = {
      ...process.env,
      NODE_ENV: 'test',
      DATABASE_URL: process.env.DATABASE_URL,
      AI_PROVIDER: 'mock',
      AI_ALLOWED_PROVIDERS: 'mock',
      STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET,
      STRIPE_SECRET_KEY: 'sk_test_membership_webhook_tenant_fixture',
      STRIPE_WEBHOOK_RATE_LIMIT_MAX_REQUESTS: '100',
    };
    delete env.VIRGOSCORPIO_HUB_API_TOKEN;

    const siteAResult = await pool.query(
      'INSERT INTO sites(slug,name) VALUES($1,$2) RETURNING id',
      [`membership-webhook-a-${randomUUID().slice(0, 8)}`, 'Membership Webhook Site A'],
    );
    const siteA = siteAResult.rows[0].id;
    siteIds.push(siteA);

    const siteBResult = await pool.query(
      'INSERT INTO sites(slug,name) VALUES($1,$2) RETURNING id',
      [`membership-webhook-b-${randomUUID().slice(0, 8)}`, 'Membership Webhook Site B'],
    );
    const siteB = siteBResult.rows[0].id;
    siteIds.push(siteB);

    const userResult = await pool.query(
      `INSERT INTO users(email,display_name,status)
       VALUES($1,$2,'active') RETURNING id`,
      [`membership-webhook-${randomUUID()}@example.test`, 'Membership Webhook Customer'],
    );
    const userId = userResult.rows[0].id;
    userIds.push(userId);

    async function createPlan(siteId, suffix) {
      const result = await pool.query(
        `INSERT INTO membership_plans(
           site_id,slug,name,description,price_minor,currency,
           interval_unit,interval_count,access_rules,active
         ) VALUES($1,$2,$3,'Integration plan',1299,'USD','month',1,'{}'::jsonb,true)
         RETURNING id`,
        [siteId, `membership-webhook-${suffix}-${randomUUID().slice(0, 8)}`, `Membership Webhook ${suffix}`],
      );
      planIds.push(result.rows[0].id);
      return result.rows[0].id;
    }

    const planA = await createPlan(siteA, 'site-a');
    const planB = await createPlan(siteB, 'site-b');
    const crossSiteSubscriptionId = 'sub_crosssitebinding01';
    const siteBSubscriptionId = 'sub_sitebpositive01';
    const customerA = 'cus_membershipwebhooka';
    const customerB = 'cus_membershipwebhookb';

    const siteAMembership = await pool.query(
      `INSERT INTO paid_memberships(
         site_id,user_id,plan_id,status,provider,provider_customer_id,
         provider_subscription_id,checkout_attempt_id
       ) VALUES($1,$2,$3,'active','stripe',$4,$5,NULL)
       RETURNING id`,
      [siteA, userId, planA, customerA, crossSiteSubscriptionId],
    );
    const siteBMembership = await pool.query(
      `INSERT INTO paid_memberships(
         site_id,user_id,plan_id,status,provider,provider_customer_id,
         provider_subscription_id,checkout_attempt_id
       ) VALUES($1,$2,$3,'pending','stripe',$4,$5,NULL)
       RETURNING id`,
      [siteB, userId, planB, customerB, siteBSubscriptionId],
    );

    const siteAMembershipId = siteAMembership.rows[0].id;
    const siteBMembershipId = siteBMembership.rows[0].id;
    const siteBMetadata = membershipMetadata(siteB, userId, planB);
    const providerSnapshot = {
      id: siteBSubscriptionId,
      status: 'past_due',
      customer: customerB,
      cancel_at_period_end: true,
      current_period_start: 1_800_000_000,
      current_period_end: 1_802_592_000,
      metadata: siteBMetadata,
    };

    const stripeFetch = async (input, options = {}) => {
      const url = String(input);
      providerCalls.push({ url, method: options.method, redirect: options.redirect });
      if (url !== `https://api.stripe.com/v1/subscriptions/${siteBSubscriptionId}`) {
        return new Response(JSON.stringify({ error: { message: 'Unexpected provider lookup' } }), {
          status: 404,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify(providerSnapshot), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    };

    t.after(async () => {
      if (server) {
        if (server.listening) await new Promise(resolve => server.close(resolve));
        await server.virgoScorpioHub.close().catch(() => {});
      }
      if (eventIds.length) {
        await pool.query(
          "DELETE FROM billing_webhook_events WHERE provider='stripe' AND provider_event_id=ANY($1::text[])",
          [eventIds],
        ).catch(() => {});
      }
      if (siteIds.length) {
        await pool.query('DELETE FROM paid_memberships WHERE site_id=ANY($1::uuid[])', [siteIds]).catch(() => {});
        await pool.query('DELETE FROM membership_plans WHERE site_id=ANY($1::uuid[])', [siteIds]).catch(() => {});
      }
      if (userIds.length) {
        await pool.query('DELETE FROM users WHERE id=ANY($1::uuid[])', [userIds]).catch(() => {});
      }
      if (siteIds.length) {
        await pool.query('DELETE FROM sites WHERE id=ANY($1::uuid[])', [siteIds]).catch(() => {});
      }
      await pool.end();
    });

    server = createApiServer({
      env,
      pool,
      stripeFetch,
      logger: { error() {} },
    });
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const base = `http://127.0.0.1:${server.address().port}`;

    async function sendSubscriptionEvent(event) {
      const signed = signedEvent(event);
      return fetch(base + '/api/v1/billing/stripe/webhook', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'stripe-signature': signed.signature,
        },
        body: signed.rawBody,
      });
    }

    const crossSiteEventId = `evt_cross_site_membership_${randomUUID().replace(/-/g, '')}`;
    eventIds.push(crossSiteEventId);
    const beforeDenied = await pool.query(
      `SELECT id,site_id,user_id,plan_id,status,provider,provider_customer_id,
              provider_subscription_id,cancel_at_period_end,current_period_start,current_period_end
         FROM paid_memberships
        WHERE site_id=ANY($1::uuid[])
        ORDER BY site_id,id`,
      [siteIds],
    );

    const crossSiteResponse = await sendSubscriptionEvent({
      id: crossSiteEventId,
      created: Math.floor(Date.now() / 1000),
      type: 'customer.subscription.updated',
      data: {
        object: {
          id: crossSiteSubscriptionId,
          status: 'active',
          customer: customerA,
          metadata: siteBMetadata,
        },
      },
    });
    assert.equal(crossSiteResponse.status, 503);
    const crossSitePayload = await crossSiteResponse.json();
    assert.equal(
      crossSitePayload.code,
      'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_NOT_FOUND',
      'Site B metadata must not resolve the matching provider subscription stored only under Site A',
    );
    assert.equal(providerCalls.length, 0, 'the foreign-site membership must be rejected before Stripe is queried');

    const failedReceipt = await pool.query(
      `SELECT status,last_error_code,processed_at
         FROM billing_webhook_events
        WHERE provider='stripe' AND provider_event_id=$1`,
      [crossSiteEventId],
    );
    assert.equal(failedReceipt.rowCount, 1);
    assert.equal(failedReceipt.rows[0].status, 'failed');
    assert.equal(
      failedReceipt.rows[0].last_error_code,
      'ERR_VIRGOSCORPIO_HUB_MEMBERSHIP_RECONCILIATION_NOT_FOUND',
    );
    assert.equal(failedReceipt.rows[0].processed_at, null);

    const afterDenied = await pool.query(
      `SELECT id,site_id,user_id,plan_id,status,provider,provider_customer_id,
              provider_subscription_id,cancel_at_period_end,current_period_start,current_period_end
         FROM paid_memberships
        WHERE site_id=ANY($1::uuid[])
        ORDER BY site_id,id`,
      [siteIds],
    );
    assert.deepEqual(afterDenied.rows, beforeDenied.rows, 'the denied webhook must not mutate either tenant membership');

    const siteBEventId = `evt_site_b_membership_positive_${randomUUID().replace(/-/g, '')}`;
    eventIds.push(siteBEventId);
    const siteBResponse = await sendSubscriptionEvent({
      id: siteBEventId,
      created: Math.floor(Date.now() / 1000),
      type: 'customer.subscription.updated',
      data: {
        object: {
          id: siteBSubscriptionId,
          status: 'active',
          customer: customerB,
          metadata: siteBMetadata,
        },
      },
    });
    assert.equal(siteBResponse.status, 200);
    assert.deepEqual(providerCalls, [{
      url: `https://api.stripe.com/v1/subscriptions/${siteBSubscriptionId}`,
      method: 'GET',
      redirect: 'error',
    }], 'the valid same-site control must perform one bounded canonical provider read');

    const siteBAfter = await pool.query(
      `SELECT id,status,provider_customer_id,provider_subscription_id,
              cancel_at_period_end,current_period_start,current_period_end
         FROM paid_memberships WHERE id=$1 AND site_id=$2 AND user_id=$3 AND plan_id=$4`,
      [siteBMembershipId, siteB, userId, planB],
    );
    assert.equal(siteBAfter.rowCount, 1);
    assert.equal(siteBAfter.rows[0].status, 'past_due');
    assert.equal(siteBAfter.rows[0].provider_customer_id, customerB);
    assert.equal(siteBAfter.rows[0].provider_subscription_id, siteBSubscriptionId);
    assert.equal(siteBAfter.rows[0].cancel_at_period_end, true);
    assert.equal(siteBAfter.rows[0].current_period_start.toISOString(), new Date(1_800_000_000 * 1000).toISOString());
    assert.equal(siteBAfter.rows[0].current_period_end.toISOString(), new Date(1_802_592_000 * 1000).toISOString());

    const siteAAfterPositive = await pool.query(
      `SELECT id,status,provider_customer_id,provider_subscription_id
         FROM paid_memberships WHERE id=$1 AND site_id=$2 AND user_id=$3 AND plan_id=$4`,
      [siteAMembershipId, siteA, userId, planA],
    );
    assert.equal(siteAAfterPositive.rowCount, 1);
    assert.equal(siteAAfterPositive.rows[0].status, 'active');
    assert.equal(siteAAfterPositive.rows[0].provider_customer_id, customerA);
    assert.equal(siteAAfterPositive.rows[0].provider_subscription_id, crossSiteSubscriptionId);

    const processedReceipt = await pool.query(
      `SELECT status,last_error_code,processed_at
         FROM billing_webhook_events
        WHERE provider='stripe' AND provider_event_id=$1`,
      [siteBEventId],
    );
    assert.equal(processedReceipt.rowCount, 1);
    assert.equal(processedReceipt.rows[0].status, 'processed');
    assert.equal(processedReceipt.rows[0].last_error_code, null);
    assert.ok(processedReceipt.rows[0].processed_at instanceof Date);
  },
);
