'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { createPostgresPool, createPostgresStore } = require('../../packages/db/src/postgres-store');
const { createIdentityService, hashPassword } = require('../../packages/auth/src/service');
const { createApiServer } = require('../../apps/api/src/server');

const enabled = Boolean(
  process.env.DATABASE_URL &&
  process.env.VIRGOSCORPIO_HUB_RUN_POSTGRES_INTEGRATION === 'true'
);

test('PRE-FIX characterization: collaboration operation write succeeds after content:edit revocation is pending', {
  skip: !enabled
}, async t => {
  const pool = createPostgresPool({
    DATABASE_URL: process.env.DATABASE_URL,
    DATABASE_POOL_MAX: '8'
  });
  const store = createPostgresStore({ pool });
  const siteIds = [];
  const userIds = [];
  const roleIds = [];
  let server = null;
  let revocationClient = null;
  let revocationOpen = false;
  let preflightResume = null;
  let requestPromise = null;
  let requestOutcome = null;
  let intercepted = false;

  let preflightReachedResolve;
  const preflightReached = new Promise(resolve => { preflightReachedResolve = resolve; });
  const preflightBarrier = new Promise(resolve => { preflightResume = resolve; });

  const env = {
    ...process.env,
    NODE_ENV: 'test',
    DATABASE_URL: process.env.DATABASE_URL,
    RATE_LIMIT_MAX_REQUESTS: '1000',
    REQUIRE_VERIFIED_EMAIL: 'false',
    AI_PROVIDER: 'mock'
  };
  delete env.VIRGOSCORPIO_HUB_API_TOKEN;

  const siteResult = await pool.query(
    'INSERT INTO sites(slug,name) VALUES($1,$2) RETURNING id',
    ['tenant-collab-write-' + randomUUID().slice(0, 10), 'Tenant Collaboration Operation Write Site']
  );
  const siteId = siteResult.rows[0].id;
  siteIds.push(siteId);

  const roleResult = await pool.query(
    'INSERT INTO roles(slug,label,capabilities) VALUES($1,$2,$3::jsonb) RETURNING id',
    [
      'tenant-collab-write-' + randomUUID().slice(0, 10),
      'Tenant Collaboration Operation Editor',
      JSON.stringify(['content:edit'])
    ]
  );
  const roleId = roleResult.rows[0].id;
  roleIds.push(roleId);
  const originalCapabilities = ['content:edit'];

  const password = 'Tenant-Collaboration-Operation-Password-2026';
  const userResult = await pool.query(
    "INSERT INTO users(email,display_name,password_hash,status) VALUES($1,$2,$3,'active') RETURNING id,email",
    [
      'tenant-collab-write-' + randomUUID() + '@example.test',
      'Tenant Collaboration Operation Editor',
      await hashPassword(password)
    ]
  );
  const editor = userResult.rows[0];
  userIds.push(editor.id);
  await pool.query(
    'INSERT INTO site_memberships(site_id,user_id,role_id) VALUES($1,$2,$3)',
    [siteId, editor.id, roleId]
  );

  const draft = await store.saveDraft({
    siteId,
    title: 'Collaboration operation write revocation fixture',
    slug: 'collab-write-' + randomUUID().slice(0, 12),
    locale: 'en',
    contentType: 'page',
    document: {
      schemaVersion: 1,
      documentId: 'f1-101-collaboration-operation-write',
      type: 'page',
      title: 'Collaboration operation write revocation fixture',
      children: []
    },
    authorId: editor.id,
    note: 'F1.101 pre-fix authorization revocation characterization'
  });

  const identity = createIdentityService({ pool, env });
  const apiIdentity = {
    ...identity,
    authorizeSite: async (...args) => {
      const allowed = await identity.authorizeSite(...args);
      if (
        !intercepted &&
        args[0] === editor.id &&
        args[1] === siteId &&
        args[2] === 'content:edit'
      ) {
        intercepted = true;
        preflightReachedResolve();
        await preflightBarrier;
      }
      return allowed;
    }
  };

  const session = await identity.login({
    email: editor.email,
    password,
    ip: '127.0.0.1',
    userAgent: 'f1-101-collaboration-operation-write-editor'
  });
  assert.equal(session.mfaRequired, false);

  server = createApiServer({
    env,
    pool,
    contentStore: store,
    identityService: apiIdentity,
    logger: { error() {} }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });

  const base = 'http://127.0.0.1:' + server.address().port;
  const operation = {
    schemaVersion: 1,
    opId: randomUUID(),
    clientId: 'f1-101-pre-fix-characterization',
    baseSequence: 0,
    type: 'document.set_title',
    payload: { title: 'F1.101-STALE-CAPABILITY-WRITE-' + randomUUID() }
  };
  const path = '/api/v1/pages/' + draft.id + '/collaboration/operations';
  const headers = {
    authorization: 'Bearer ' + session.token,
    'x-virgoscorpio-hub-site-id': siteId,
    'content-type': 'application/json'
  };

  try {
    requestPromise = fetch(base + path, {
      method: 'POST',
      headers,
      body: JSON.stringify({ operation })
    }).then(async response => ({
      status: response.status,
      payload: await response.json()
    }));

    const preflightObserved = await Promise.race([
      preflightReached.then(() => true),
      new Promise(resolve => setTimeout(() => resolve(false), 5000))
    ]);
    assert.equal(preflightObserved, true, 'the request must pass its initial content:edit check');

    revocationClient = await pool.connect();
    await revocationClient.query('BEGIN');
    revocationOpen = true;
    await revocationClient.query('SELECT id FROM roles WHERE id=$1 FOR UPDATE', [roleId]);
    await revocationClient.query(
      'UPDATE roles SET capabilities=capabilities-$2 WHERE id=$1',
      [roleId, 'content:edit']
    );

    // Continue the request while the independent capability revocation remains
    // uncommitted. The vulnerable route does not re-read the role in the write
    // transaction, so it appends and acknowledges the operation before commit.
    preflightResume();
    requestOutcome = await Promise.race([
      requestPromise,
      new Promise(resolve => setTimeout(() => resolve(null), 5000))
    ]);
    assert.ok(requestOutcome, 'the pre-fix write unexpectedly waited for role revocation');
    assert.equal(revocationOpen, true, 'the revocation transaction must still be open');
    assert.equal(requestOutcome.status, 200);
    assert.equal(requestOutcome.payload.sequence, 1);
    assert.equal(requestOutcome.payload.duplicate, false);

    await revocationClient.query('COMMIT');
    revocationOpen = false;

    const persisted = await pool.query(
      'SELECT sequence,actor_id FROM content_collaboration_operations WHERE content_id=$1 AND op_id=$2',
      [draft.id, operation.opId]
    );
    assert.equal(persisted.rowCount, 1, 'the operation must be persisted despite the concurrent capability revocation');
    assert.equal(persisted.rows[0].actor_id, editor.id);
    const revoked = await pool.query('SELECT capabilities FROM roles WHERE id=$1', [roleId]);
    assert.deepEqual(revoked.rows[0].capabilities, []);
  } finally {
    preflightResume?.();
    if (revocationOpen) await revocationClient.query('ROLLBACK').catch(() => {});
    if (requestPromise && !requestOutcome) requestOutcome = await requestPromise.catch(() => null);
    if (server) {
      if (server.listening) await new Promise(resolve => server.close(resolve));
      await server.virgoScorpioHub.close().catch(() => {});
    }
    if (revocationClient) revocationClient.release();
    if (roleIds.length) {
      await pool.query(
        'UPDATE roles SET capabilities=$2::jsonb WHERE id=$1',
        [roleId, JSON.stringify(originalCapabilities)]
      ).catch(() => {});
    }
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
  }
});
