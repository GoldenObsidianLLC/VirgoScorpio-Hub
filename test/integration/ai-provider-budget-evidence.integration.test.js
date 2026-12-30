'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { createPostgresPool } = require('../../packages/db/src/postgres-store');
const { reserveAIProviderBudget } = require('../../packages/db/src/ai-provider-budget-store');

const enabled = Boolean(process.env.DATABASE_URL &&
  process.env.VIRGOSCORPIO_HUB_RUN_POSTGRES_INTEGRATION === 'true');
const CALL_EVIDENCE = 'SELECT * FROM public.reconcile_ai_provider_budget_usage_evidence(' +
  Array.from({ length: 21 }, (_, index) => '$' + (index + 1)).join(',') + ')';
const EXECUTOR_GROUP = 'ai_usage_reconciliation_executor';
const REVIEWER_GROUP = 'ai_usage_reconciliation_reviewer';
const TEST_REVIEWER = 'ai_provider_usage_evidence_test_reviewer';

function evidenceArgs({ siteId, taskId, attempt = 1, model = 'budget-model',
  providerEventId = 'provider-event-1', invoiceLineId = null, digest = 'a'.repeat(64),
  inputTokens = 0, outputTokens = 2000, cachedInputTokens = 0, usageDate,
  providerAccountRef = 'provider-account-test' }) {
  return [
    taskId, attempt, siteId, 'budget-primary', 'openai-compatible', model, 'chat-completions',
    'content_assist', 'USD', providerAccountRef, providerEventId, invoiceLineId, 'provider_usage_export',
    usageDate, usageDate, 'evidence://provider-usage-export-2026-12', new Date().toISOString(), digest,
    inputTokens, outputTokens, cachedInputTokens
  ];
}

function manifestForEvidenceArgs(args) {
  return {
    taskId: args[0],
    attempt: args[1],
    siteId: args[2],
    profileId: args[3],
    provider: args[4],
    model: args[5],
    protocol: args[6],
    operation: args[7],
    currency: args[8],
    providerAccountRef: args[9],
    providerEventId: args[10],
    invoiceLineId: args[11],
    evidenceType: args[12],
    billingPeriodStart: args[13],
    billingPeriodEnd: args[14],
    evidenceSourceRef: args[15],
    evidenceRetrievedAt: args[16],
    evidenceFile: 'test-fixture/provider-usage.csv',
    inputTokens: args[18],
    outputTokens: args[19],
    cachedInputTokens: args[20]
  };
}

async function reconcileWithIndependentTestApproval(client, args, actorId) {
  const manifest = manifestForEvidenceArgs(args);
  const proposal = await client.query(
    'INSERT INTO public.ai_provider_budget_usage_evidence_proposals ' +
    '(task_id,attempt,content_sha256,manifest,submitter_id) VALUES($1,$2,$3,$4::jsonb,$5) RETURNING proposal_id',
    [args[0], args[1], args[17], JSON.stringify(manifest), actorId]
  );
  const proposalId = proposal.rows[0].proposal_id;
  const approval = await client.query(
    'INSERT INTO public.ai_provider_budget_usage_evidence_approvals ' +
    '(proposal_id,content_sha256,manifest,reviewer_id,approved_at,expires_at) ' +
    "SELECT $1,$2,$3::jsonb,$4,approval_clock.approved_at,approval_clock.approved_at + interval '30 minutes' " +
    'FROM (SELECT clock_timestamp() AS approved_at) AS approval_clock RETURNING approval_id',
    [proposalId, args[17], JSON.stringify(manifest), TEST_REVIEWER]
  );
  await client.query(
    'INSERT INTO public.ai_provider_budget_usage_evidence_application_claims ' +
    '(proposal_id,approval_id,submitter_id,reviewer_id) VALUES($1,$2,$3,$4)',
    [proposalId, approval.rows[0].approval_id, actorId, TEST_REVIEWER]
  );
  await client.query(
    "SELECT set_config('virgoscorpio_hub.ai_usage_evidence_reviewer',$1,true)",
    [TEST_REVIEWER]
  );
  // If the decision raises, the caller rolls back to its savepoint, which also
  // reverts the transaction-local reviewer identity.
  const result = await client.query(CALL_EVIDENCE, args);
  await client.query("SELECT set_config('virgoscorpio_hub.ai_usage_evidence_reviewer','',true)");
  return result;
}

async function reserve(client, siteId, taskId) {
  return reserveAIProviderBudget(client, {
    siteId, taskId, attempt: 1, profileId: 'budget-primary', provider: 'openai-compatible',
    model: 'budget-model', protocol: 'chat-completions', operation: 'content_assist', currency: 'USD',
    reservedCostMicros: '100', providerAccountRef: 'provider-account-test', pricingVersion: 1,
    pricingVerifiedAt: '2026-12-24', pricingSourceUrl: 'https://provider.example/pricing',
    inputRateMicros: '150000', outputRateMicros: '600000', cachedInputRateMicros: '250000',
    maxCostPerTaskMicros: '800', maxCostPerSiteDayMicros: '1000'
  });
}

test('operator provider usage evidence is exact, append-only, auditable and transactional', { skip: !enabled }, async () => {
  const pool = createPostgresPool({ DATABASE_URL: process.env.DATABASE_URL, DATABASE_POOL_MAX: '2' });
  const client = await pool.connect();
  let executorGroupCreated = false;
  let reviewerGroupCreated = false;
  let testReviewerCreated = false;
  try {
    const existingRoles = await client.query(
      'SELECT rolname FROM pg_roles WHERE rolname = ANY($1::text[])',
      [[EXECUTOR_GROUP, REVIEWER_GROUP, TEST_REVIEWER]]
    );
    assert.equal(existingRoles.rows.length, 0,
      'The disposable integration database must not contain pre-existing test reviewer roles.');
    await client.query('CREATE ROLE ' + EXECUTOR_GROUP + ' NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS');
    executorGroupCreated = true;
    await client.query('CREATE ROLE ' + REVIEWER_GROUP + ' NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS');
    reviewerGroupCreated = true;
    await client.query('CREATE ROLE ' + TEST_REVIEWER + ' LOGIN PASSWORD ' + "'" + randomUUID() + "'" + ' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS');
    testReviewerCreated = true;
    await client.query('GRANT ' + REVIEWER_GROUP + ' TO ' + TEST_REVIEWER);

    await client.query('BEGIN');
    const actor = (await client.query('SELECT session_user::text AS actor')).rows[0].actor;
    const suffix = randomUUID().slice(0, 12);
    const site = await client.query('INSERT INTO sites(slug,name) VALUES($1,$2) RETURNING id', ['ai-evidence-' + suffix, 'AI Provider Evidence Integration']);
    const siteId = site.rows[0].id;
    const taskRows = await client.query(
      "INSERT INTO ai_tasks(site_id,request_id,task_type) SELECT $1,'ai-evidence-' || value,'content_assist' FROM unnest($2::text[]) AS requests(value) RETURNING id",
      [siteId, Array.from({ length: 7 }, () => randomUUID())]
    );
    const taskIds = taskRows.rows.map(row => row.id);
    for (const taskId of taskIds) await reserve(client, siteId, taskId);
    const usageDate = (await client.query('SELECT usage_date::text AS usage_date FROM ai_provider_budget_reservations WHERE task_id=$1 AND attempt=1', [taskIds[0]])).rows[0].usage_date;
    const firstArgs = evidenceArgs({ siteId, taskId: taskIds[0], usageDate, invoiceLineId: 'invoice-line-1' });
    const reconciled = await reconcileWithIndependentTestApproval(client, firstArgs, actor);
    assert.equal(reconciled.rows[0].outcome, 'reconciled');
    assert.equal(reconciled.rows[0].reservation_status, 'reconciled');
    assert.equal(reconciled.rows[0].estimated_cost_micros, '1200');
    assert.equal(reconciled.rows[0].per_task_overrun, true);
    assert.equal(reconciled.rows[0].daily_overrun, true);
    const audit = await client.query(
      'SELECT actor_id,verifier_id,pricing_profile_id,pricing_version,pricing_currency,actual_estimate_micros::text,' +
      'reservation_prior_status,reservation_result_status FROM public.ai_provider_budget_usage_evidence_events WHERE task_id=$1',
      [taskIds[0]]
    );
    assert.equal(audit.rows.length, 1);
    assert.equal(audit.rows[0].actor_id, actor);
    assert.equal(audit.rows[0].verifier_id, TEST_REVIEWER);
    assert.equal(audit.rows[0].pricing_profile_id, 'budget-primary');
    assert.equal(audit.rows[0].pricing_version, 1);
    assert.equal(audit.rows[0].pricing_currency, 'USD');
    assert.equal(audit.rows[0].actual_estimate_micros, '1200');
    assert.equal(audit.rows[0].reservation_prior_status, 'reserved');
    assert.equal(audit.rows[0].reservation_result_status, 'reconciled');

    const duplicate = await reconcileWithIndependentTestApproval(client, firstArgs, actor);
    assert.equal(duplicate.rows[0].outcome, 'reconciled');
    assert.equal(duplicate.rows[0].duplicate, true);
    const sameDigestConflict = await reconcileWithIndependentTestApproval(
      client, evidenceArgs({ siteId, taskId: taskIds[0], usageDate, inputTokens: 1 }), actor
    );
    assert.equal(sameDigestConflict.rows[0].outcome, 'conflict');
    assert.equal(sameDigestConflict.rows[0].reservation_status, 'reconciled');

    await client.query('SAVEPOINT evidence_update_guard');
    await assert.rejects(client.query("UPDATE public.ai_provider_budget_usage_evidence_events SET decision_reason='tampered' WHERE task_id=$1", [taskIds[0]]), /append-only/);
    await client.query('ROLLBACK TO SAVEPOINT evidence_update_guard');
    await client.query('SAVEPOINT evidence_delete_guard');
    await assert.rejects(client.query('DELETE FROM public.ai_provider_budget_usage_evidence_events WHERE task_id=$1', [taskIds[0]]), /append-only/);
    await client.query('ROLLBACK TO SAVEPOINT evidence_delete_guard');

    const mismatch = await reconcileWithIndependentTestApproval(
      client, evidenceArgs({ siteId, taskId: taskIds[1], usageDate, model: 'different-model', providerEventId: 'provider-event-mismatch', digest: 'b'.repeat(64) }), actor
    );
    assert.equal(mismatch.rows[0].outcome, 'inconclusive');
    assert.equal(mismatch.rows[0].reservation_status, 'quarantined');

    const sharedEventConflict = await reconcileWithIndependentTestApproval(
      client, evidenceArgs({ siteId, taskId: taskIds[2], usageDate, digest: 'c'.repeat(64) }), actor
    );
    assert.equal(sharedEventConflict.rows[0].outcome, 'conflict');
    assert.equal(sharedEventConflict.rows[0].reservation_status, 'quarantined');

    const sharedInvoiceLineConflict = await reconcileWithIndependentTestApproval(
      client, evidenceArgs({ siteId, taskId: taskIds[6], usageDate, providerEventId: null, invoiceLineId: 'invoice-line-1', digest: 'd'.repeat(64) }), actor
    );
    assert.equal(sharedInvoiceLineConflict.rows[0].outcome, 'conflict');
    assert.equal(sharedInvoiceLineConflict.rows[0].reservation_status, 'quarantined');

    const uncorrelated = await reconcileWithIndependentTestApproval(
      client, evidenceArgs({ siteId, taskId: taskIds[3], usageDate, providerEventId: null, invoiceLineId: null, digest: 'e'.repeat(64) }), actor
    );
    assert.equal(uncorrelated.rows[0].outcome, 'inconclusive');
    assert.equal(uncorrelated.rows[0].reservation_status, 'quarantined');

    const priorDate = new Date(usageDate + 'T00:00:00.000Z');
    priorDate.setUTCDate(priorDate.getUTCDate() - 1);
    const outsidePeriod = priorDate.toISOString().slice(0, 10);
    const wrongPeriod = await reconcileWithIndependentTestApproval(
      client, evidenceArgs({ siteId, taskId: taskIds[4], usageDate: outsidePeriod, providerEventId: 'provider-event-wrong-period', digest: 'f'.repeat(64) }), actor
    );
    assert.equal(wrongPeriod.rows[0].outcome, 'inconclusive');

    await client.query(
      "CREATE FUNCTION public.fail_ai_provider_usage_evidence_insert_test() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'forced evidence audit failure'; END; $$"
    );
    await client.query(
      'CREATE TRIGGER fail_ai_provider_usage_evidence_insert_test BEFORE INSERT ON public.ai_provider_budget_usage_evidence_events FOR EACH ROW EXECUTE FUNCTION public.fail_ai_provider_usage_evidence_insert_test()'
    );
    await client.query('SAVEPOINT evidence_atomicity_guard');
    await assert.rejects(
      reconcileWithIndependentTestApproval(
        client, evidenceArgs({ siteId, taskId: taskIds[5], usageDate, providerEventId: 'provider-event-rollback', digest: 'f'.repeat(64) }), actor
      ),
      /forced evidence audit failure/
    );
    await client.query('ROLLBACK TO SAVEPOINT evidence_atomicity_guard');
    await client.query('DROP TRIGGER fail_ai_provider_usage_evidence_insert_test ON public.ai_provider_budget_usage_evidence_events');
    await client.query('DROP FUNCTION public.fail_ai_provider_usage_evidence_insert_test()');
    const afterRollback = await client.query(
      'SELECT r.status,d.reserved_cost_micros::text FROM ai_provider_budget_reservations r JOIN ai_provider_budget_daily d USING(site_id,usage_date,currency) WHERE r.task_id=$1', [taskIds[5]]
    );
    assert.equal(afterRollback.rows[0].status, 'reserved');
    assert.equal(afterRollback.rows[0].reserved_cost_micros, '600');
  } finally {
    await client.query('ROLLBACK').catch(() => {});
    client.release();
    if (testReviewerCreated) {
      await pool.query('REVOKE ' + REVIEWER_GROUP + ' FROM ' + TEST_REVIEWER).catch(() => {});
      await pool.query('DROP ROLE IF EXISTS ' + TEST_REVIEWER).catch(() => {});
    }
    if (reviewerGroupCreated) await pool.query('DROP ROLE IF EXISTS ' + REVIEWER_GROUP).catch(() => {});
    if (executorGroupCreated) await pool.query('DROP ROLE IF EXISTS ' + EXECUTOR_GROUP).catch(() => {});
    await pool.end();
  }
});
