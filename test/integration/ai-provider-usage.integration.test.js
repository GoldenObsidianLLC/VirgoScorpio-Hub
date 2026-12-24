'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { createPostgresPool } = require('../../packages/db/src/postgres-store');
const { recordAIProviderExecution } = require('../../packages/db/src/ai-usage-store');

const enabled = Boolean(
  process.env.DATABASE_URL &&
  process.env.VIRGOSCORPIO_HUB_RUN_POSTGRES_INTEGRATION === 'true'
);

test('provider-reported usage persists per execution and aggregates by site/day without prompt content', {
  skip: !enabled
}, async t => {
  const pool = createPostgresPool({
    DATABASE_URL: process.env.DATABASE_URL,
    DATABASE_POOL_MAX: '4'
  });
  let siteId;
  t.after(async () => {
    if (siteId) await pool.query('DELETE FROM sites WHERE id=$1', [siteId]).catch(() => {});
    await pool.end();
  });

  const site = await pool.query(
    'INSERT INTO sites(slug,name) VALUES($1,$2) RETURNING id',
    ['ai-usage-' + randomUUID().slice(0, 12), 'AI Usage Reporting Integration']
  );
  siteId = site.rows[0].id;
  const dateResult = await pool.query('SELECT current_date::text AS usage_date');
  const usageDate = dateResult.rows[0].usage_date;
  await pool.query(
    'INSERT INTO ai_usage_daily(site_id,usage_date,requests,input_chars) VALUES($1,$2,1,120)',
    [siteId, usageDate]
  );

  const successTask = await pool.query(
    `INSERT INTO ai_tasks(site_id,request_id,task_type)
     VALUES($1,$2,'content_assist') RETURNING id`,
    [siteId, 'ai-usage-success-' + randomUUID()]
  );
  const failedTask = await pool.query(
    `INSERT INTO ai_tasks(site_id,request_id,task_type)
     VALUES($1,$2,'content_assist') RETURNING id`,
    [siteId, 'ai-usage-failed-' + randomUUID()]
  );
  const common = {
    siteId,
    provider: 'openai-compatible',
    model: 'integration-pinned-model',
    profileId: 'integration-primary',
    protocol: 'openai-responses',
    action: 'content_assist',
    latencyMs: 450,
    inputChars: 120,
    outputChars: 340,
    usageDate
  };
  const successRequestId = randomUUID();
  const success = await recordAIProviderExecution(pool, {
    ...common,
    taskId: successTask.rows[0].id,
    requestId: successRequestId,
    status: 'succeeded',
    providerOutcome: 'succeeded',
    usage: {
      inputTokens: 70,
      outputTokens: 25,
      totalTokens: null,
      cachedInputTokens: 10,
      rawResponse: 'must-not-be-stored'
    }
  });
  assert.equal(success.inserted, true);
  assert.equal(success.usageReported, true);
  const duplicate = await recordAIProviderExecution(pool, {
    ...common,
    taskId: successTask.rows[0].id,
    requestId: successRequestId,
    status: 'succeeded',
    providerOutcome: 'succeeded',
    usage: { inputTokens: 70, outputTokens: 25, totalTokens: null }
  });
  assert.equal(duplicate.inserted, false, 'Duplicate task-attempt telemetry must not be aggregated twice.');

  const failedRequestId = randomUUID();
  const failed = await recordAIProviderExecution(pool, {
    ...common,
    taskId: failedTask.rows[0].id,
    requestId: failedRequestId,
    status: 'failed',
    providerOutcome: 'unknown',
    errorCode: 'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER',
    usage: null
  });
  assert.equal(failed.inserted, true);
  assert.equal(failed.usageReported, false);

  const audit = await pool.query(
    `SELECT request_id,task_id,attempt,provider,model,profile_id,protocol,status,provider_outcome,usage_reported,
            reported_input_tokens,reported_output_tokens,reported_total_tokens,
            reported_cached_input_tokens,reported_reasoning_tokens,reported_tool_use_tokens
       FROM ai_run_audit
      WHERE site_id=$1 AND request_id=ANY($2::uuid[])
      ORDER BY request_id`,
    [siteId, [successRequestId, failedRequestId]]
  );
  assert.equal(audit.rows.length, 2);
  const reported = audit.rows.find(row => row.request_id === successRequestId);
  const missing = audit.rows.find(row => row.request_id === failedRequestId);
  assert.equal(reported.task_id, successTask.rows[0].id);
  assert.equal(Number(reported.attempt), 1);
  assert.equal(reported.provider, 'openai-compatible');
  assert.equal(reported.model, 'integration-pinned-model');
  assert.equal(reported.profile_id, 'integration-primary');
  assert.equal(reported.protocol, 'openai-responses');
  assert.equal(reported.provider_outcome, 'succeeded');
  assert.equal(reported.usage_reported, true);
  assert.equal(Number(reported.reported_input_tokens), 70);
  assert.equal(Number(reported.reported_output_tokens), 25);
  assert.equal(reported.reported_total_tokens, null, 'Missing total-token usage must not be inferred.');
  assert.equal(Number(reported.reported_cached_input_tokens), 10);
  assert.equal(missing.task_id, failedTask.rows[0].id);
  assert.equal(missing.provider_outcome, 'unknown');
  assert.equal(missing.usage_reported, false);
  assert.equal(missing.reported_input_tokens, null);

  const daily = await pool.query(
    `SELECT requests,input_chars,reported_input_tokens,reported_output_tokens,
            reported_total_tokens,reported_cached_input_tokens,usage_reported_calls
       FROM ai_usage_daily WHERE site_id=$1 AND usage_date=$2`,
    [siteId, usageDate]
  );
  assert.equal(daily.rows.length, 1);
  assert.equal(Number(daily.rows[0].requests), 1);
  assert.equal(Number(daily.rows[0].input_chars), 120);
  assert.equal(Number(daily.rows[0].reported_input_tokens), 70);
  assert.equal(Number(daily.rows[0].reported_output_tokens), 25);
  assert.equal(Number(daily.rows[0].reported_total_tokens), 0);
  assert.equal(Number(daily.rows[0].reported_cached_input_tokens), 10);
  assert.equal(Number(daily.rows[0].usage_reported_calls), 1);
});
