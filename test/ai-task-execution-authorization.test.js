'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createAITaskExecutionAuthorizer } = require('../apps/worker/src/ai-task-execution-authorization');

const SITE_ID = '11111111-1111-4111-8111-111111111111';
const ACTOR_ID = '22222222-2222-4222-8222-222222222222';
const TASK = { id: '33333333-3333-4333-8333-333333333333', siteId: SITE_ID, actorId: ACTOR_ID };
const markExecution = async queryable => {
  assert.equal(typeof queryable?.query, 'function');
  return true;
};

function createPool({ memberships = [{ capabilities: ['ai:use'] }], policies = [{
  site_id: SITE_ID, enabled: true, allow_external_content: false,
  allowed_providers: ['mock'], max_data_classification: 'confidential',
  daily_request_limit: 100, daily_input_chars_limit: 100_000, require_human_review: true
}] } = {}) {
  const statements = [];
  const client = {
    async query(sql) {
      statements.push(sql);
      if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] };
      if (sql.includes('FROM sites')) return { rows: [{ id: SITE_ID }] };
      if (sql.includes('FROM users u JOIN site_memberships')) return { rows: memberships };
      if (sql.includes('FROM site_ai_policies')) return { rows: policies };
      throw new Error('Unexpected SQL in authorization test: ' + sql);
    },
    release() {}
  };
  return { statements, async connect() { return client; } };
}

test('execution authorization rechecks active membership, ai:use, and current site policy', async () => {
  const pool = createPool();
  const authorizer = createAITaskExecutionAuthorizer({ pool, globalAllowedProviders: new Set(['mock']) });
  const decision = await authorizer.authorize({
    task: TASK, markClaimExecuting: markExecution, payload: { dataClassification: 'internal' }, provider: 'mock'
  });
  assert.deepEqual(decision, {
    siteId: SITE_ID, actorId: ACTOR_ID, provider: 'mock',
    classification: 'internal', requireHumanReview: true, executionStarted: true
  });
  assert.ok(pool.statements.some(sql => sql.includes('FOR SHARE OF u, m, r')));
  assert.ok(pool.statements.some(sql => sql.includes('site_ai_policies') && sql.endsWith('FOR SHARE')));
  assert.equal(pool.statements.at(-1), 'COMMIT');
});

test('revoked membership or ai:use capability blocks before reading AI policy', async () => {
  const pool = createPool({ memberships: [{ capabilities: ['content:read'] }] });
  const authorizer = createAITaskExecutionAuthorizer({ pool, globalAllowedProviders: new Set(['mock']) });
  await assert.rejects(
    authorizer.authorize({ task: TASK, markClaimExecuting: markExecution, payload: {}, provider: 'mock' }),
    error => error.code === 'ERR_VIRGOSCORPIO_HUB_FORBIDDEN' && error.statusCode === 403
  );
  assert.equal(pool.statements.some(sql => sql.includes('FROM site_ai_policies')), false);
  assert.ok(pool.statements.includes('ROLLBACK'));
});

test('missing site AI policy fails closed without creating a default policy', async () => {
  const pool = createPool({ policies: [] });
  const authorizer = createAITaskExecutionAuthorizer({ pool, globalAllowedProviders: new Set(['mock']) });
  await assert.rejects(
    authorizer.authorize({ task: TASK, markClaimExecuting: markExecution, payload: {}, provider: 'mock' }),
    error => error.code === 'ERR_VIRGOSCORPIO_HUB_AI_DISABLED'
  );
  assert.equal(pool.statements.some(sql => sql.startsWith('INSERT INTO site_ai_policies')), false);
});

test('external provider execution requires both global and site approval and confidential clearance', async () => {
  const pool = createPool({ policies: [{
    site_id: SITE_ID, enabled: true, allow_external_content: true,
    allowed_providers: ['openai-responses'], max_data_classification: 'internal'
  }] });
  const authorizer = createAITaskExecutionAuthorizer({
    pool, globalAllowedProviders: new Set(['openai-responses']), allowExternalContent: true
  });
  await assert.rejects(
    authorizer.authorize({
    task: TASK, markClaimExecuting: markExecution, payload: { dataClassification: 'public' }, provider: 'openai-responses'
    }),
    error => error.code === 'ERR_VIRGOSCORPIO_HUB_AI_CLASSIFICATION_BLOCKED'
  );
});

test('malformed or missing policy classification ceiling fails closed', async () => {
  const pool = createPool({ policies: [{
    site_id: SITE_ID, enabled: true, allow_external_content: false,
    allowed_providers: ['mock'], max_data_classification: 'unknown'
  }] });
  const authorizer = createAITaskExecutionAuthorizer({ pool, globalAllowedProviders: new Set(['mock']) });
  await assert.rejects(
    authorizer.authorize({ task: TASK, markClaimExecuting: markExecution, payload: {}, provider: 'mock' }),
    error => error.code === 'ERR_VIRGOSCORPIO_HUB_AI_CLASSIFICATION_BLOCKED'
  );
});
