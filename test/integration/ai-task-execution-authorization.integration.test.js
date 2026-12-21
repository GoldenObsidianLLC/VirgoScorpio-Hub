'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { createPostgresPool } = require('../../packages/db/src/postgres-store');
const { hashPassword } = require('../../packages/auth/src/service');
const { createAITaskExecutionAuthorizer } = require('../../apps/worker/src/ai-task-execution-authorization');
const { waitForDatabaseWriteLock } = require('../helpers/postgres-locks');

const enabled = Boolean(
  process.env.DATABASE_URL &&
  process.env.VIRGOSCORPIO_HUB_RUN_POSTGRES_INTEGRATION === 'true'
);

test('AI worker execution authorization revalidates live membership and site policy', {
  skip: !enabled
}, async t => {
  const pool = createPostgresPool({
    DATABASE_URL: process.env.DATABASE_URL,
    DATABASE_POOL_MAX: '6'
  });
  const siteIds = [];
  const userIds = [];
  const roleIds = [];
  let revocationClient = null;
  let revocationOpen = false;
  let authorizationPromise = null;

  t.after(async () => {
    if (revocationOpen && revocationClient) {
      await revocationClient.query('ROLLBACK').catch(() => {});
    }
    if (authorizationPromise) await authorizationPromise.catch(() => null);
    if (revocationClient) revocationClient.release();
    if (siteIds.length) {
      await pool.query('DELETE FROM sites WHERE id=ANY($1::uuid[])', [siteIds]).catch(() => {});
    }
    if (userIds.length) {
      await pool.query('DELETE FROM auth_sessions WHERE user_id=ANY($1::uuid[])', [userIds]).catch(() => {});
      await pool.query('DELETE FROM users WHERE id=ANY($1::uuid[])', [userIds]).catch(() => {});
    }
    if (roleIds.length) {
      await pool.query('DELETE FROM roles WHERE id=ANY($1::uuid[])', [roleIds]).catch(() => {});
    }
    await pool.end();
  });

  const siteResult = await pool.query(
    'INSERT INTO sites(slug,name) VALUES($1,$2) RETURNING id',
    ['ai-exec-auth-' + randomUUID().slice(0, 12), 'AI Execution Authorization Integration']
  );
  const siteId = siteResult.rows[0].id;
  siteIds.push(siteId);

  const roleResult = await pool.query(
    'INSERT INTO roles(slug,label,capabilities) VALUES($1,$2,$3::jsonb) RETURNING id',
    ['ai-exec-auth-' + randomUUID().slice(0, 12), 'AI Execution Authorization Role', JSON.stringify(['ai:use'])]
  );
  const roleId = roleResult.rows[0].id;
  roleIds.push(roleId);

  const userResult = await pool.query(
    "INSERT INTO users(email,display_name,password_hash,status) VALUES($1,$2,$3,'active') RETURNING id",
    [
      'ai-exec-auth-' + randomUUID() + '@example.test',
      'AI Execution Authorization Actor',
      await hashPassword('AI-Execution-Authorization-Test-Password-2026')
    ]
  );
  const actorId = userResult.rows[0].id;
  userIds.push(actorId);

  await pool.query(
    'INSERT INTO site_memberships(site_id,user_id,role_id) VALUES($1,$2,$3)',
    [siteId, actorId, roleId]
  );
  await pool.query(
    "INSERT INTO site_ai_policies(site_id,enabled,allow_external_content,allowed_providers,max_data_classification,require_human_review) VALUES($1,true,false,'[\"mock\"]'::jsonb,'public',true)",
    [siteId]
  );

  const authorizer = createAITaskExecutionAuthorizer({
    pool,
    globalAllowedProviders: ['mock'],
    allowExternalContent: false
  });
  const task = { id: randomUUID(), siteId, actorId };
  const payload = { dataClassification: 'public' };
  const markClaimExecuting = async () => true;
  const authorized = await authorizer.authorize({ task, payload, provider: 'mock', markClaimExecuting });
  assert.deepEqual(authorized, {
    siteId, actorId, provider: 'mock', classification: 'public', requireHumanReview: true, executionStarted: true
  });

  await t.test('policy changes after admission are observed by the next execution check', async () => {
    await pool.query('UPDATE site_ai_policies SET enabled=false WHERE site_id=$1', [siteId]);
    await assert.rejects(
      authorizer.authorize({ task, payload, provider: 'mock', markClaimExecuting }),
      error => error.statusCode === 403 && error.code === 'ERR_VIRGOSCORPIO_HUB_AI_DISABLED'
    );
    await pool.query('UPDATE site_ai_policies SET enabled=true WHERE site_id=$1', [siteId]);
  });

  const assertRevocationWins = async (label, revoke, expectedCode) => {
    await t.test(label, async () => {
      revocationClient = await pool.connect();
      let outcome = null;
      try {
        await revocationClient.query('BEGIN');
        revocationOpen = true;
        await revocationClient.query('SELECT id FROM sites WHERE id=$1 FOR UPDATE', [siteId]);
        await revoke(revocationClient);

        authorizationPromise = authorizer.authorize({ task, payload, provider: 'mock' }).then(
          value => ({ kind: 'resolved', value }),
          error => ({ kind: 'rejected', error })
        );
        const lockObserved = await waitForDatabaseWriteLock(
          revocationClient,
          'FOR KEY SHARE',
          5000,
          { relationName: 'sites' }
        );

        await revocationClient.query(lockObserved ? 'COMMIT' : 'ROLLBACK');
        revocationOpen = false;
        outcome = await authorizationPromise;
        assert.equal(lockObserved, true, 'execution authorization must wait for the in-flight site revocation');
        assert.equal(outcome.kind, 'rejected', 'revoked authority must not authorize provider execution');
        assert.equal(outcome.error.statusCode, 403);
        assert.equal(outcome.error.code, expectedCode);
      } finally {
        if (revocationOpen) {
          await revocationClient.query('ROLLBACK').catch(() => {});
          revocationOpen = false;
        }
        if (authorizationPromise && !outcome) await authorizationPromise.catch(() => null);
        authorizationPromise = null;
        revocationClient.release();
        revocationClient = null;
      }
    });
  };

  await assertRevocationWins(
    'role capability revocation between admission and execution blocks authorization',
    client => client.query("UPDATE roles SET capabilities='[]'::jsonb WHERE id=$1", [roleId]),
    'ERR_VIRGOSCORPIO_HUB_FORBIDDEN'
  );

  await pool.query(
    'UPDATE roles SET capabilities=$2::jsonb WHERE id=$1',
    [roleId, JSON.stringify(['ai:use'])]
  );

  await assertRevocationWins(
    'site membership revocation between admission and execution blocks authorization',
    client => client.query('DELETE FROM site_memberships WHERE site_id=$1 AND user_id=$2', [siteId, actorId]),
    'ERR_VIRGOSCORPIO_HUB_FORBIDDEN'
  );
});
