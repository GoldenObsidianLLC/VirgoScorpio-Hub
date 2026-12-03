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

test('pre-fix characterization: collaborative sync can disclose operations after content:edit revocation', {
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
  let authorizeSiteInterceptor = null;
  let revocationClient = null;
  let revocationOpen = false;
  let requestPromise = null;
  let requestOutcome = null;
  let resumePreflight = null;
  let preflightCompleted = null;
  const preflight = new Promise(resolve => { preflightCompleted = resolve; });
  const preflightBarrier = new Promise(resolve => { resumePreflight = resolve; });
  const marker = 'F1.100-CONFIDENTIAL-COLLABORATION-SYNC-' + randomUUID();

  const env = {
    ...process.env,
    NODE_ENV: 'test',
    DATABASE_URL: process.env.DATABASE_URL,
    RATE_LIMIT_MAX_REQUESTS: '1000',
    REQUIRE_VERIFIED_EMAIL: 'false',
    AI_PROVIDER: 'mock'
  };
  delete env.VIRGOSCORPIO_HUB_API_TOKEN;

  const identity = createIdentityService({ pool, env });
  const apiIdentity = {
    ...identity,
    authorizeSite: async (...args) => {
      const allowed = await identity.authorizeSite(...args);
      if (authorizeSiteInterceptor) await authorizeSiteInterceptor(args, allowed);
      return allowed;
    }
  };

  t.after(async () => {
    authorizeSiteInterceptor = null;
    resumePreflight();
    if (revocationOpen) await revocationClient.query('ROLLBACK').catch(() => {});
    if (requestPromise && !requestOutcome) {
      requestOutcome = await requestPromise.catch(() => null);
    }
    if (revocationClient) revocationClient.release();
    if (server) {
      if (server.listening) await new Promise(resolve => server.close(resolve));
      await server.virgoScorpioHub.close().catch(() => {});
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
  });

  const siteResult = await pool.query(
    'INSERT INTO sites(slug,name) VALUES($1,$2) RETURNING id',
    ['tenant-collab-sync-' + randomUUID().slice(0, 10), 'Tenant Collaboration Sync Read Site']
  );
  const siteId = siteResult.rows[0].id;
  siteIds.push(siteId);

  const roleResult = await pool.query(
    'INSERT INTO roles(slug,label,capabilities) VALUES($1,$2,$3::jsonb) RETURNING id',
    ['tenant-collab-sync-' + randomUUID().slice(0, 10), 'Tenant Collaboration Sync Editor', JSON.stringify(['content:edit'])]
  );
  const roleId = roleResult.rows[0].id;
  roleIds.push(roleId);

  const password = 'Tenant-Collaboration-Sync-Password-2026';
  const userResult = await pool.query(
    "INSERT INTO users(email,display_name,password_hash,status) VALUES($1,$2,$3,'active') RETURNING id,email",
    ['tenant-collab-sync-' + randomUUID() + '@example.test', 'Tenant Collaboration Sync Editor', await hashPassword(password)]
  );
  const actor = userResult.rows[0];
  userIds.push(actor.id);
  await pool.query(
    'INSERT INTO site_memberships(site_id,user_id,role_id) VALUES($1,$2,$3)',
    [siteId, actor.id, roleId]
  );

  const draft = await store.saveDraft({
    siteId,
    title: 'Collaboration sync authorization fixture',
    slug: 'collab-sync-' + randomUUID().slice(0, 12),
    locale: 'en',
    contentType: 'page',
    document: {
      schemaVersion: 1,
      documentId: 'f1-100-collaboration-sync',
      type: 'page',
      title: 'Collaboration sync authorization fixture',
      children: []
    },
    authorId: actor.id,
    note: 'F1.100 pre-fix collaboration sync authorization characterization'
  });
  await store.applyCollaborationOperation({
    siteId,
    contentId: draft.id,
    actorId: actor.id,
    operation: {
      schemaVersion: 1,
      opId: randomUUID(),
      clientId: 'f1-100-characterization',
      baseSequence: 0,
      type: 'document.set_title',
      payload: { title: marker }
    }
  });

  const session = await identity.login({
    email: actor.email,
    password,
    ip: '127.0.0.1',
    userAgent: 'f1-100-collaboration-sync-read'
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
  const headers = {
    authorization: 'Bearer ' + session.token,
    'x-virgoscorpio-hub-site-id': siteId
  };
  const path = '/api/v1/pages/' + draft.id + '/collaboration/sync?afterSequence=0';

  const positive = await fetch(base + path, { headers });
  assert.equal(positive.status, 200);
  const positivePayload = await positive.json();
  assert.ok(
    positivePayload.operations.some(operation => operation.operation?.payload?.title === marker),
    'the active editor positive control should return its collaboration operation'
  );

  let matchingAuthorizations = 0;
  authorizeSiteInterceptor = async args => {
    if (args[0] !== actor.id || args[1] !== siteId || args[2] !== 'content:edit') return;
    matchingAuthorizations += 1;
    if (matchingAuthorizations !== 1) return;
    preflightCompleted();
    await preflightBarrier;
  };

  requestPromise = fetch(base + path, { headers })
    .then(async response => ({ status: response.status, payload: await response.json() }));

  const preflightObserved = await Promise.race([
    preflight.then(() => true),
    new Promise(resolve => setTimeout(() => resolve(false), 5000))
  ]);
  assert.equal(preflightObserved, true, 'the route must reach its content:edit preflight');

  revocationClient = await pool.connect();
  await revocationClient.query('BEGIN');
  revocationOpen = true;
  await revocationClient.query('SELECT id FROM roles WHERE id=$1 FOR UPDATE', [roleId]);
  await revocationClient.query(
    'UPDATE roles SET capabilities=capabilities-$2 WHERE id=$1',
    [roleId, 'content:edit']
  );

  // Resume while revocation is uncommitted. The pre-fix sync SELECT does not
  // lock/revalidate the role and should return the protected operation first.
  resumePreflight();
  const earlyOutcome = await Promise.race([
    requestPromise,
    new Promise(resolve => setTimeout(() => resolve(null), 500))
  ]);
  assert.ok(earlyOutcome, 'the pre-fix collaboration sync should not wait for role revocation');
  assert.equal(earlyOutcome.status, 200);
  assert.ok(
    earlyOutcome.payload.operations.some(operation => operation.operation?.payload?.title === marker),
    'the response should expose the collaboration operation after content:edit was concurrently revoked'
  );

  await revocationClient.query('COMMIT');
  revocationOpen = false;
  requestOutcome = earlyOutcome;
  assert.equal(matchingAuthorizations, 1);
});
