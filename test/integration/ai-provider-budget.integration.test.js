'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { createPostgresPool } = require('../../packages/db/src/postgres-store');
const { withTransaction } = require('../../packages/db/src/transaction');
const { createAITaskQueueStore } = require('../../packages/db/src/ai-task-queue');
const {
  reconcileAIProviderBudgetReservation,
  reserveAIProviderBudget
} = require('../../packages/db/src/ai-provider-budget-store');

const enabled = Boolean(
  process.env.DATABASE_URL &&
  process.env.VIRGOSCORPIO_HUB_RUN_POSTGRES_INTEGRATION === 'true'
);

test('provider budget reservations are atomic, idempotent, currency-partitioned and quarantine unknown outcomes', {
  skip: !enabled
}, async t => {
  const pool = createPostgresPool({
    DATABASE_URL: process.env.DATABASE_URL,
    DATABASE_POOL_MAX: '8'
  });
  let siteId;
  let originalWorkerPaused = null;
  t.after(async () => {
    if (originalWorkerPaused !== null) {
      await pool.query(
        'SELECT * FROM public.set_ai_task_worker_paused($1,$2)',
        [originalWorkerPaused, 'restore AI provider budget integration test state']
      ).catch(() => {});
    }
    if (siteId) await pool.query('DELETE FROM sites WHERE id=$1', [siteId]).catch(() => {});
    await pool.end();
  });

  const site = await pool.query(
    'INSERT INTO sites(slug,name) VALUES($1,$2) RETURNING id',
    ['ai-budget-' + randomUUID().slice(0, 12), 'AI Provider Budget Integration']
  );
  siteId = site.rows[0].id;
  const taskRows = await pool.query(
    `INSERT INTO ai_tasks(site_id,request_id,task_type)
     SELECT $1,'ai-budget-' || value,'content_assist'
       FROM unnest($2::text[]) AS requests(value)
     RETURNING id,request_id`,
    [siteId, [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()]]
  );
  const tasks = taskRows.rows;
  const bySuffix = index => tasks[index].id;
  const reserve = (taskId, amount, currency = 'USD', attempt = 1) => reserveAIProviderBudget(pool, {
    siteId, taskId, attempt, profileId: 'budget-primary',
    provider: 'openai-compatible', model: 'budget-model', protocol: 'chat-completions',
    operation: 'content_assist', currency, reservedCostMicros: String(amount),
    providerAccountRef: 'provider-account-test', pricingVersion: 1,
    pricingVerifiedAt: '2026-12-24', pricingSourceUrl: 'https://provider.example/pricing',
    inputRateMicros: '150000', outputRateMicros: '600000', cachedInputRateMicros: '250000',
    maxCostPerTaskMicros: '800', maxCostPerSiteDayMicros: '1000'
  });

  await assert.rejects(() => reserve(bySuffix(0), BigInt('1'.repeat(39))), /bounded integer/);
  const concurrent = await Promise.allSettled([
    reserve(bySuffix(0), 600),
    reserve(bySuffix(1), 600)
  ]);
  assert.equal(concurrent.filter(result => result.status === 'fulfilled').length, 1);
  assert.equal(concurrent.filter(result => result.status === 'rejected' &&
    result.reason.code === 'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_BUDGET_EXCEEDED').length, 1);

  const winnerIndex = concurrent[0].status === 'fulfilled' ? 0 : 1;
  const winnerTaskId = bySuffix(winnerIndex);
  const duplicate = await reserve(winnerTaskId, 600);
  assert.equal(duplicate.inserted, false);
  assert.equal(duplicate.dispatchAllowed, false);
  assert.equal(duplicate.status, 'reserved');
  await assert.rejects(() => reserve(winnerTaskId, 100, 'USD', 2), {
    code: 'ERR_VIRGOSCORPIO_HUB_AI_BUDGET_POST_DISPATCH_RETRY_FORBIDDEN'
  });

  const reconciled = await reconcileAIProviderBudgetReservation(pool, {
    taskId: winnerTaskId, attempt: 1, operation: 'content_assist', providerOutcome: 'succeeded',
    estimatedCost: { estimatedCostMicros: 350, currency: 'USD', pricingProfileId: 'budget-primary' }
  });
  assert.equal(reconciled.status, 'reconciled');
  assert.equal(reconciled.overrun, false);
  const duplicateReconcile = await reconcileAIProviderBudgetReservation(pool, {
    taskId: winnerTaskId, attempt: 1, operation: 'content_assist', providerOutcome: 'succeeded',
    estimatedCost: { estimatedCostMicros: 350, currency: 'USD', pricingProfileId: 'budget-primary' }
  });
  assert.equal(duplicateReconcile.duplicate, true);
  assert.equal(duplicateReconcile.conflict, false);

  const next = await reserve(bySuffix(2), 600);
  assert.equal(next.inserted, true);
  const quarantined = await reconcileAIProviderBudgetReservation(pool, {
    taskId: bySuffix(2), attempt: 1, operation: 'content_assist', providerOutcome: 'unknown', estimatedCost: null
  });
  assert.equal(quarantined.status, 'quarantined');

  const lateUsage = await reconcileAIProviderBudgetReservation(pool, {
    taskId: bySuffix(2), attempt: 1, operation: 'content_assist', providerOutcome: 'succeeded',
    estimatedCost: { estimatedCostMicros: 900, currency: 'USD', pricingProfileId: 'budget-primary' }
  });
  assert.equal(lateUsage.status, 'reconciled');
  assert.equal(lateUsage.overrun, true);
  assert.equal(lateUsage.perTaskOverrun, true);
  assert.equal(lateUsage.dailyOverrun, true);
  await assert.rejects(() => reserve(bySuffix(3), 1, 'USD'), {
    code: 'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_BUDGET_EXCEEDED'
  });

  const otherCurrency = await reserve(bySuffix(3), 800, 'EUR');
  assert.equal(otherCurrency.inserted, true);
  const wrongOperation = await reconcileAIProviderBudgetReservation(pool, {
    taskId: bySuffix(3), attempt: 1, operation: 'seo', providerOutcome: 'succeeded',
    estimatedCost: { estimatedCostMicros: 100, currency: 'EUR', pricingProfileId: 'budget-primary' }
  });
  assert.equal(wrongOperation.status, 'quarantined');

  const timezoneReservations = await Promise.all([
    ['Etc/GMT+12', bySuffix(4)],
    ['Pacific/Kiritimati', bySuffix(5)]
  ].map(([timezone, taskId]) => withTransaction(pool, async client => {
    await client.query("SELECT set_config('TimeZone',$1,true)", [timezone]);
    return reserveAIProviderBudget(client, {
      siteId, taskId, attempt: 1, profileId: 'budget-primary',
      provider: 'openai-compatible', model: 'budget-model', protocol: 'chat-completions',
      operation: 'content_assist', currency: 'GBP', reservedCostMicros: '100',
      providerAccountRef: 'provider-account-test', pricingVersion: 1,
      pricingVerifiedAt: '2026-12-24', pricingSourceUrl: 'https://provider.example/pricing',
      inputRateMicros: '150000', outputRateMicros: '600000', cachedInputRateMicros: '250000',
      maxCostPerTaskMicros: '800', maxCostPerSiteDayMicros: '1000'
    });
  })));
  assert.equal(timezoneReservations[0].usageDate, timezoneReservations[1].usageDate);

  await reserve(bySuffix(6), 200, 'CAD');
  await pool.query("UPDATE ai_tasks SET status='running',started_at=now(),updated_at=now() WHERE id=$1", [bySuffix(6)]);
  await pool.query(
    "INSERT INTO ai_task_queue (task_id,payload_nonce,payload_ciphertext,payload_tag,attempts,locked_by,claim_token,lease_expires_at,execution_started_at) " +
    "VALUES ($1,decode(repeat('00',12),'hex'),decode('01','hex'),decode(repeat('00',16),'hex'),1,'budget-recovery-worker',$2,now()-interval '1 minute',now()-interval '2 minutes')",
    [bySuffix(6), randomUUID()]
  );
  const queueStore = createAITaskQueueStore({
    pool, encryptionKey: Buffer.alloc(32, 7).toString('base64url'), budgetReservationsEnabled: true
  });
  const workerControl = await pool.query(
    'SELECT paused FROM public.ai_task_worker_control WHERE control_id=1'
  );
  assert.equal(workerControl.rows.length, 1);
  originalWorkerPaused = workerControl.rows[0].paused;
  await pool.query(
    'SELECT * FROM public.set_ai_task_worker_paused($1,$2)',
    [false, 'enable AI provider budget integration lease recovery test']
  );
  assert.equal(await queueStore.reapAmbiguousLeases({ limit: 10 }), 1);
  const recovered = await pool.query(
    'SELECT status FROM ai_provider_budget_reservations WHERE task_id=$1 AND attempt=1',
    [bySuffix(6)]
  );
  assert.equal(recovered.rows[0].status, 'quarantined');

  await reserve(bySuffix(7), 600, 'JPY');
  await assert.rejects(() => reserve(bySuffix(8), 500, 'JPY'), {
    code: 'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_BUDGET_EXCEEDED'
  });
  const jpy = await pool.query(
    'SELECT reserved_cost_micros::text FROM ai_provider_budget_daily WHERE site_id=$1 AND currency=$2',
    [siteId, 'JPY']
  );
  assert.equal(jpy.rows[0].reserved_cost_micros, '600');
  const failedReservation = await pool.query(
    'SELECT count(*)::int AS count FROM ai_provider_budget_reservations WHERE task_id=$1',
    [bySuffix(8)]
  );
  assert.equal(failedReservation.rows[0].count, 0);

  const daily = await pool.query(
    'SELECT currency,reserved_cost_micros::text,actual_cost_micros::text,overrun_cost_micros::text ' +
    'FROM ai_provider_budget_daily WHERE site_id=$1 ORDER BY currency',
    [siteId]
  );
  assert.equal(daily.rows.length, 5);
  const usd = daily.rows.find(row => row.currency === 'USD');
  const eur = daily.rows.find(row => row.currency === 'EUR');
  assert.equal(usd.reserved_cost_micros, '0');
  assert.equal(usd.actual_cost_micros, '1250');
  assert.equal(usd.overrun_cost_micros, '300');
  const overrunRow = await pool.query(
    'SELECT per_task_overrun FROM ai_provider_budget_reservations WHERE task_id=$1 AND attempt=1',
    [bySuffix(2)]
  );
  assert.equal(overrunRow.rows[0].per_task_overrun, true);
  assert.equal(eur.reserved_cost_micros, '800');
  assert.equal(eur.actual_cost_micros, '0');
  const gbp = daily.rows.find(row => row.currency === 'GBP');
  assert.equal(gbp.reserved_cost_micros, '200');
  assert.equal(gbp.actual_cost_micros, '0');
  const cad = daily.rows.find(row => row.currency === 'CAD');
  assert.equal(cad.reserved_cost_micros, '200');
  assert.equal(cad.actual_cost_micros, '0');
});
