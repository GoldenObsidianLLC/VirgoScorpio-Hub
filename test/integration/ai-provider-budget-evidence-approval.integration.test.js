'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID, createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { createPostgresPool } = require('../../packages/db/src/postgres-store');
const { reserveAIProviderBudget } = require('../../packages/db/src/ai-provider-budget-store');
const { createAIProviderBudgetEvidenceStore } = require('../../packages/db/src/ai-provider-budget-evidence-store');

const enabled = Boolean(process.env.DATABASE_URL &&
  process.env.VIRGOSCORPIO_HUB_RUN_POSTGRES_INTEGRATION === 'true');
const EXECUTOR_ROLE = 'ai_usage_reconciliation_executor';
const REVIEWER_ROLE = 'ai_usage_reconciliation_reviewer';
const CORE_FUNCTION = 'public.reconcile_ai_provider_budget_usage_evidence';
const CORE_SIGNATURE = 'uuid, integer, uuid, text, text, text, text, text, text, text, text, text, text, date, date, text, timestamptz, text, bigint, bigint, bigint';
const CORE_SQL = 'SELECT * FROM ' + CORE_FUNCTION + '(' +
  Array.from({ length: 21 }, (_, index) => '$' + (index + 1)).join(',') + ')';

function quoteIdentifier(value) {
  return '"' + String(value).replace(/"/g, '""') + '"';
}

function quoteLiteral(value) {
  return "'" + String(value).replace(/'/g, "''") + "'";
}

async function runReadOnlyPreflight(pool, sql) {
  const client = await pool.connect();
  try {
    return await client.query(sql);
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

function connectionUrl(username, password) {
  const url = new URL(process.env.DATABASE_URL);
  url.username = username;
  url.password = password;
  return url.toString();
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

function evidenceManifest({ taskId, siteId, usageDate, suffix }) {
  return {
    taskId, attempt: 1, siteId, profileId: 'budget-primary', provider: 'openai-compatible',
    model: 'budget-model', protocol: 'chat-completions', operation: 'content_assist', currency: 'USD',
    providerAccountRef: 'provider-account-test', providerEventId: 'provider-event-' + suffix,
    invoiceLineId: null, evidenceType: 'provider_usage_export',
    billingPeriodStart: usageDate, billingPeriodEnd: usageDate,
    evidenceSourceRef: 'evidence://two-person-review-' + suffix,
    evidenceRetrievedAt: new Date().toISOString(),
    evidenceFile: 'account-1/provider-usage.csv',
    inputTokens: 100, outputTokens: 50, cachedInputTokens: 20
  };
}

test('late usage evidence requires two distinct database principals and consumes approval once transactionally',
  { skip: !enabled }, async () => {
    const adminPool = createPostgresPool({
      DATABASE_URL: process.env.DATABASE_URL,
      DATABASE_POOL_MAX: '2'
    });
    let operatorPool;
    let reviewerPool;
    const admin = await adminPool.connect();
    const createdGroupRoles = [];
    const createdLoginRoles = [];
    try {
      const roleRows = await admin.query(
        'SELECT rolname FROM pg_roles WHERE rolname = ANY($1::text[])',
        [[EXECUTOR_ROLE, REVIEWER_ROLE]]
      );
      const existing = new Set(roleRows.rows.map(row => row.rolname));
      assert.equal(existing.size, 0,
        'The disposable integration database must not contain pre-existing reconciliation roles.');

      await admin.query(
        'CREATE ROLE ' + quoteIdentifier(EXECUTOR_ROLE) +
        ' NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS'
      );
      createdGroupRoles.push(EXECUTOR_ROLE);
      await admin.query(
        'CREATE ROLE ' + quoteIdentifier(REVIEWER_ROLE) +
        ' NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS'
      );
      createdGroupRoles.push(REVIEWER_ROLE);

      const suffix = randomUUID().replace(/-/g, '').slice(0, 16);
      const operatorLogin = 'vs_ai_op_' + suffix;
      const reviewerLogin = 'vs_ai_review_' + suffix;
      const operatorPassword = randomUUID() + randomUUID();
      const reviewerPassword = randomUUID() + randomUUID();
      for (const role of [operatorLogin, reviewerLogin]) {
        createdLoginRoles.push(role);
      }

      await admin.query(
        'CREATE ROLE ' + quoteIdentifier(operatorLogin) + ' LOGIN PASSWORD ' +
        quoteLiteral(operatorPassword) + ' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS'
      );
      await admin.query(
        'CREATE ROLE ' + quoteIdentifier(reviewerLogin) + ' LOGIN PASSWORD ' +
        quoteLiteral(reviewerPassword) + ' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS'
      );

      await admin.query('GRANT USAGE ON SCHEMA public TO ' +
        quoteIdentifier(EXECUTOR_ROLE) + ', ' + quoteIdentifier(REVIEWER_ROLE));
      await admin.query(
        'GRANT EXECUTE ON FUNCTION public.submit_ai_provider_budget_usage_evidence(jsonb, text), ' +
        'public.apply_ai_provider_budget_usage_evidence_approval(uuid, uuid, integer) TO ' +
        quoteIdentifier(EXECUTOR_ROLE)
      );
      await admin.query(
        'GRANT EXECUTE ON FUNCTION public.approve_ai_provider_budget_usage_evidence(uuid, jsonb, text) TO ' +
        quoteIdentifier(REVIEWER_ROLE)
      );
      await admin.query('GRANT ' + quoteIdentifier(EXECUTOR_ROLE) + ' TO ' + quoteIdentifier(operatorLogin));
      await admin.query('GRANT ' + quoteIdentifier(REVIEWER_ROLE) + ' TO ' + quoteIdentifier(reviewerLogin));

      const preflightSql = await fs.readFile(path.join(__dirname, '../../scripts/check-ai-provider-usage-reconciliation-roles.sql'), 'utf8');
      await runReadOnlyPreflight(adminPool, preflightSql);

      await admin.query('GRANT ' + quoteIdentifier(REVIEWER_ROLE) + ' TO ' + quoteIdentifier(operatorLogin));
      try {
        await assert.rejects(
          runReadOnlyPreflight(adminPool, preflightSql),
          /No LOGIN principal may be a member of both executor and reviewer groups/
        );
      } finally {
        await admin.query('REVOKE ' + quoteIdentifier(REVIEWER_ROLE) + ' FROM ' + quoteIdentifier(operatorLogin));
      }

      await admin.query('GRANT INSERT ON TABLE public.ai_provider_budget_usage_evidence_proposals TO ' + quoteIdentifier(EXECUTOR_ROLE));
      try {
        await assert.rejects(
          runReadOnlyPreflight(adminPool, preflightSql),
          /must not have INSERT on table public.ai_provider_budget_usage_evidence_proposals/
        );
      } finally {
        await admin.query('REVOKE INSERT ON TABLE public.ai_provider_budget_usage_evidence_proposals FROM ' + quoteIdentifier(EXECUTOR_ROLE));
      }
      await runReadOnlyPreflight(adminPool, preflightSql);

      operatorPool = createPostgresPool({
        DATABASE_URL: connectionUrl(operatorLogin, operatorPassword),
        DATABASE_POOL_MAX: '1'
      });
      reviewerPool = createPostgresPool({
        DATABASE_URL: connectionUrl(reviewerLogin, reviewerPassword),
        DATABASE_POOL_MAX: '1'
      });
      const operatorStore = createAIProviderBudgetEvidenceStore({ pool: operatorPool });
      const reviewerStore = createAIProviderBudgetEvidenceStore({ pool: reviewerPool });

      assert.equal(await operatorStore.isAvailable('submit'), true);
      assert.equal(await operatorStore.isAvailable('apply'), true);
      assert.equal(await operatorStore.isAvailable('approve'), false);
      assert.equal(await reviewerStore.isAvailable('approve'), true);
      assert.equal(await reviewerStore.isAvailable('submit'), false);
      assert.equal(await reviewerStore.isAvailable('apply'), false);

      await admin.query('BEGIN');
      const testSuffix = randomUUID().slice(0, 12);
      const siteResult = await admin.query(
        'INSERT INTO sites(slug,name) VALUES($1,$2) RETURNING id',
        ['ai-two-person-' + testSuffix, 'AI Provider Two-Person Approval Integration']
      );
      const siteId = siteResult.rows[0].id;
      const taskIds = [];
      for (const label of ['approved', 'pending']) {
        const task = await admin.query(
          'INSERT INTO ai_tasks(site_id,request_id,task_type) VALUES($1,$2,$3) RETURNING id',
          [siteId, 'ai-two-person-' + label + '-' + randomUUID(), 'content_assist']
        );
        taskIds.push(task.rows[0].id);
        await reserve(admin, siteId, task.rows[0].id);
      }
      const dateResult = await admin.query(
        'SELECT usage_date::text AS usage_date FROM ai_provider_budget_reservations WHERE task_id=$1 AND attempt=1',
        [taskIds[0]]
      );
      const usageDate = dateResult.rows[0].usage_date;
      await admin.query('COMMIT');

      const approvedManifest = evidenceManifest({
        taskId: taskIds[0], siteId, usageDate, suffix: testSuffix
      });
      const contentSha256 = createHash('sha256')
        .update('provider export evidence ' + testSuffix)
        .digest('hex');

      const proposal = await operatorStore.submit({
        manifest: approvedManifest,
        contentSha256
      });
      assert.ok(proposal.proposalId);
      assert.equal(proposal.submitterId, operatorLogin);

      // The submitter has no reviewer EXECUTE privilege; naming itself as a reviewer is impossible.
      await assert.rejects(operatorStore.approve({
        proposalId: proposal.proposalId,
        manifest: approvedManifest,
        contentSha256
      }), /permission denied/);

      // The reviewer cannot silently approve a different manifest or digest.
      await assert.rejects(reviewerStore.approve({
        proposalId: proposal.proposalId,
        manifest: { ...approvedManifest, outputTokens: 51 },
        contentSha256
      }), /does not exactly match/);
      await assert.rejects(reviewerStore.approve({
        proposalId: proposal.proposalId,
        manifest: approvedManifest,
        contentSha256: 'f'.repeat(64)
      }), /does not exactly match/);

      const approval = await reviewerStore.approve({
        proposalId: proposal.proposalId,
        manifest: approvedManifest,
        contentSha256
      });
      assert.ok(approval.approvalId);
      assert.equal(approval.reviewerId, reviewerLogin);
      assert.ok(new Date(approval.expiresAt).getTime() > Date.now());
      assert.ok(new Date(approval.expiresAt).getTime() <= Date.now() + 30 * 60 * 1000 + 5000);

      const repeatedApproval = await reviewerStore.approve({
        proposalId: proposal.proposalId,
        manifest: approvedManifest,
        contentSha256
      });
      assert.equal(repeatedApproval.approvalId, approval.approvalId);

      // Even if an executor's EXECUTE grant on the inner function is accidentally
      // broadened, a direct call has no immutable application claim and must fail.
      const coreArgs = [
        approvedManifest.taskId, approvedManifest.attempt, approvedManifest.siteId,
        approvedManifest.profileId, approvedManifest.provider, approvedManifest.model,
        approvedManifest.protocol, approvedManifest.operation, approvedManifest.currency,
        approvedManifest.providerAccountRef, approvedManifest.providerEventId,
        approvedManifest.invoiceLineId, approvedManifest.evidenceType,
        approvedManifest.billingPeriodStart, approvedManifest.billingPeriodEnd,
        approvedManifest.evidenceSourceRef, approvedManifest.evidenceRetrievedAt,
        contentSha256, approvedManifest.inputTokens, approvedManifest.outputTokens,
        approvedManifest.cachedInputTokens
      ];
      await admin.query('GRANT EXECUTE ON FUNCTION ' + CORE_FUNCTION + '(' +
        CORE_SIGNATURE + ') TO ' + quoteIdentifier(EXECUTOR_ROLE));
      const directClient = await operatorPool.connect();
      try {
        await assert.rejects(
          runReadOnlyPreflight(adminPool, preflightSql),
          /Function EXECUTE grants do not match/
        );
        await directClient.query('BEGIN');
        await directClient.query(
          "SELECT set_config('virgoscorpio_hub.ai_usage_evidence_reviewer',$1,true)",
          [reviewerLogin]
        );
        await assert.rejects(directClient.query(CORE_SQL, coreArgs),
          /matching, unexpired, independently authenticated reviewer approval/);
        await directClient.query('ROLLBACK');
      } finally {
        await directClient.query('ROLLBACK').catch(() => {});
        directClient.release();
        await admin.query('REVOKE EXECUTE ON FUNCTION ' + CORE_FUNCTION + '(' +
          CORE_SIGNATURE + ') FROM ' + quoteIdentifier(EXECUTOR_ROLE));
      }

      // A reviewer login cannot consume the proposal; apply is executor-only.
      await assert.rejects(reviewerStore.apply({
        proposalId: proposal.proposalId,
        confirmTaskId: taskIds[0],
        confirmAttempt: 1
      }), /permission denied/);

      // A second proposal remains pending and cannot be applied without an independent approval.
      const pendingManifest = evidenceManifest({
        taskId: taskIds[1], siteId, usageDate, suffix: testSuffix + '-pending'
      });
      const pendingProposal = await operatorStore.submit({
        manifest: pendingManifest,
        contentSha256: createHash('sha256').update('pending evidence ' + testSuffix).digest('hex')
      });
      await assert.rejects(operatorStore.apply({
        proposalId: pendingProposal.proposalId,
        confirmTaskId: taskIds[1],
        confirmAttempt: 1
      }), /matching, unexpired, independently authenticated reviewer approval/);

      // Concurrent duplicate apply calls serialize on the immutable proposal; the core decision executes once.
      const [first, second] = await Promise.all([
        operatorStore.apply({
          proposalId: proposal.proposalId, confirmTaskId: taskIds[0], confirmAttempt: 1
        }),
        operatorStore.apply({
          proposalId: proposal.proposalId, confirmTaskId: taskIds[0], confirmAttempt: 1
        })
      ]);
      assert.equal(first.outcome, 'reconciled');
      assert.equal(first.reviewerId, reviewerLogin);
      assert.equal(first.submitterId, operatorLogin);
      assert.equal(second.eventId, first.eventId);
      assert.equal(second.reviewerId, reviewerLogin);

      const audit = await admin.query(
        'SELECT actor_id, verifier_id, outcome FROM public.ai_provider_budget_usage_evidence_events WHERE task_id=$1 AND attempt=1',
        [taskIds[0]]
      );
      assert.equal(audit.rows.length, 1);
      assert.equal(audit.rows[0].actor_id, operatorLogin);
      assert.equal(audit.rows[0].verifier_id, reviewerLogin);
      assert.equal(audit.rows[0].outcome, 'reconciled');

      const claims = await admin.query(
        'SELECT proposal_id, approval_id, submitter_id, reviewer_id FROM public.ai_provider_budget_usage_evidence_application_claims WHERE proposal_id=$1',
        [proposal.proposalId]
      );
      assert.equal(claims.rows.length, 1);
      assert.equal(claims.rows[0].approval_id, approval.approvalId);
      assert.equal(claims.rows[0].submitter_id, operatorLogin);
      assert.equal(claims.rows[0].reviewer_id, reviewerLogin);

      const receipts = await admin.query(
        'SELECT proposal_id, approval_id, event_id, submitter_id, reviewer_id FROM public.ai_provider_budget_usage_evidence_consumptions WHERE proposal_id=$1',
        [proposal.proposalId]
      );
      assert.equal(receipts.rows.length, 1);
      assert.equal(receipts.rows[0].approval_id, approval.approvalId);
      assert.equal(receipts.rows[0].event_id, first.eventId);
      assert.equal(receipts.rows[0].submitter_id, operatorLogin);
      assert.equal(receipts.rows[0].reviewer_id, reviewerLogin);

      await assert.rejects(admin.query(
        "UPDATE public.ai_provider_budget_usage_evidence_approvals SET reviewer_id='forged' WHERE proposal_id=$1",
        [proposal.proposalId]
      ), /append-only/);
      const innerFunctionPrivilege = await operatorPool.query(
        "SELECT has_function_privilege(session_user, " +
        "'public.reconcile_ai_provider_budget_usage_evidence(uuid, integer, uuid, text, text, text, text, text, text, text, text, text, text, date, date, text, timestamptz, text, bigint, bigint, bigint)'::regprocedure, 'EXECUTE') AS allowed"
      );
      assert.equal(innerFunctionPrivilege.rows[0].allowed, false);
    } finally {
      await admin.query('ROLLBACK').catch(() => {});
      await reviewerPool?.end().catch(() => {});
      await operatorPool?.end().catch(() => {});
      if (createdLoginRoles.length === 2) {
        await admin.query('REVOKE ' + quoteIdentifier(EXECUTOR_ROLE) + ' FROM ' +
          quoteIdentifier(createdLoginRoles[0])).catch(() => {});
        await admin.query('REVOKE ' + quoteIdentifier(REVIEWER_ROLE) + ' FROM ' +
          quoteIdentifier(createdLoginRoles[1])).catch(() => {});
      }
      for (const role of createdLoginRoles) {
        await admin.query('DROP ROLE IF EXISTS ' + quoteIdentifier(role)).catch(() => {});
      }
      await admin.query(
        'REVOKE EXECUTE ON FUNCTION public.submit_ai_provider_budget_usage_evidence(jsonb, text), ' +
        'public.apply_ai_provider_budget_usage_evidence_approval(uuid, uuid, integer) FROM ' +
        quoteIdentifier(EXECUTOR_ROLE)
      ).catch(() => {});
      await admin.query(
        'REVOKE EXECUTE ON FUNCTION public.approve_ai_provider_budget_usage_evidence(uuid, jsonb, text) FROM ' +
        quoteIdentifier(REVIEWER_ROLE)
      ).catch(() => {});
      await admin.query(
        'REVOKE USAGE ON SCHEMA public FROM ' +
        quoteIdentifier(EXECUTOR_ROLE) + ', ' + quoteIdentifier(REVIEWER_ROLE)
      ).catch(() => {});
      for (const role of createdGroupRoles) {
        await admin.query('DROP ROLE IF EXISTS ' + quoteIdentifier(role)).catch(() => {});
      }
      admin.release();
      await adminPool.end();
    }
  });
