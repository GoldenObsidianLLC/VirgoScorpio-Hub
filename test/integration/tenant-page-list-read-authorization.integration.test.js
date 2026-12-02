'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { createPostgresPool, createPostgresStore } = require('../../packages/db/src/postgres-store');
const { createIdentityService, hashPassword } = require('../../packages/auth/src/service');
const { createApiServer } = require('../../apps/api/src/server');
const { assertCapabilityRevocationBlocksRead } = require('../helpers/tenant-read-authorization');

const enabled = Boolean(process.env.DATABASE_URL && process.env.VIRGOSCORPIO_HUB_RUN_POSTGRES_INTEGRATION === 'true');

test('tenant authorization: page inventory reads serialize with concurrent content:read revocation', { skip: !enabled }, async t => {
  const pool = createPostgresPool({ DATABASE_URL: process.env.DATABASE_URL, DATABASE_POOL_MAX: '8' });
  const store = createPostgresStore({ pool });
  const siteIds = [];
  const userIds = [];
  let roleId = null;
  let ownRoleId = null;
  let server = null;
  let authorizeSiteInterceptor = null;
  const env = {
    ...process.env,
    NODE_ENV: 'test',
    DATABASE_URL: process.env.DATABASE_URL,
    RATE_LIMIT_MAX_REQUESTS: '1000',
    REQUIRE_VERIFIED_EMAIL: 'false',
    AI_PROVIDER: 'mock',
  };
  delete env.VIRGOSCORPIO_HUB_API_TOKEN;
  const identity = createIdentityService({ pool, env });
  const apiIdentity = {
    ...identity,
    authorizeSite: async (...args) => {
      const allowed = await identity.authorizeSite(...args);
      if (authorizeSiteInterceptor) await authorizeSiteInterceptor(args, allowed);
      return allowed;
    },
  };

  t.after(async () => {
    authorizeSiteInterceptor = null;
    if (server) {
      if (server.listening) await new Promise(resolve => server.close(resolve));
      await server.virgoScorpioHub.close().catch(() => {});
    }
    if (siteIds.length) await pool.query('DELETE FROM sites WHERE id=ANY($1::uuid[])', [siteIds]).catch(() => {});
    if (userIds.length) {
      await pool.query('DELETE FROM auth_sessions WHERE user_id=ANY($1::uuid[])', [userIds]).catch(() => {});
      await pool.query('DELETE FROM users WHERE id=ANY($1::uuid[])', [userIds]).catch(() => {});
    }
    if (roleId) await pool.query('DELETE FROM roles WHERE id=$1', [roleId]).catch(() => {});
    if (ownRoleId) await pool.query('DELETE FROM roles WHERE id=$1', [ownRoleId]).catch(() => {});
    await pool.end();
  });

  const siteResult = await pool.query('INSERT INTO sites(slug,name) VALUES($1,$2) RETURNING id',
    ['tenant-page-list-' + randomUUID().slice(0, 10), 'Tenant Page List Read Site']);
  const siteId = siteResult.rows[0].id;
  siteIds.push(siteId);

  const roleResult = await pool.query('INSERT INTO roles(slug,label,capabilities) VALUES($1,$2,$3::jsonb) RETURNING id',
    ['tenant-page-list-' + randomUUID().slice(0, 10), 'Tenant Page List Reader', JSON.stringify(['content:read'])]);
  roleId = roleResult.rows[0].id;

  const ownRoleResult = await pool.query('INSERT INTO roles(slug,label,capabilities) VALUES($1,$2,$3::jsonb) RETURNING id',
    ['tenant-page-own-list-' + randomUUID().slice(0, 10), 'Tenant Page Own-Content Reader', JSON.stringify(['content:read:own'])]);
  ownRoleId = ownRoleResult.rows[0].id;

  const password = 'Page-List-Read-Password-2026';
  const actorResult = await pool.query(
    "INSERT INTO users(email,display_name,password_hash,status) VALUES($1,$2,$3,'active') RETURNING id,email",
    ['tenant-page-list-actor-' + randomUUID() + '@example.test', 'Tenant Page List Reader', await hashPassword(password)]);
  const actor = actorResult.rows[0];
  userIds.push(actor.id);
  await pool.query('INSERT INTO site_memberships(site_id,user_id,role_id) VALUES($1,$2,$3)', [siteId, actor.id, roleId]);

  const ownActorResult = await pool.query(
    "INSERT INTO users(email,display_name,password_hash,status) VALUES($1,$2,$3,'active') RETURNING id,email",
    ['tenant-page-own-list-actor-' + randomUUID() + '@example.test', 'Tenant Page Own-Content Reader', await hashPassword(password)]);
  const ownActor = ownActorResult.rows[0];
  userIds.push(ownActor.id);
  await pool.query('INSERT INTO site_memberships(site_id,user_id,role_id) VALUES($1,$2,$3)', [siteId, ownActor.id, ownRoleId]);

  const otherAuthorResult = await pool.query(
    "INSERT INTO users(email,display_name,status) VALUES($1,$2,'active') RETURNING id",
    ['tenant-page-list-other-' + randomUUID() + '@example.test', 'Another Page Author']);
  const otherAuthorId = otherAuthorResult.rows[0].id;
  userIds.push(otherAuthorId);

  const savePage = (title, authorId) => store.saveDraft({
    siteId, title, slug: 'page-' + randomUUID().slice(0, 12), locale: 'en', contentType: 'page',
    document: { schemaVersion: 1, documentId: randomUUID(), type: 'page', title, children: [] },
    authorId, note: 'F1.93 page-list read regression fixture',
  });
  const actorPage = await savePage('Actor-owned page inventory control', actor.id);
  const otherPage = await savePage('Other-author page inventory control', otherAuthorId);
  const ownActorPage = await savePage('Own-only actor page inventory control', ownActor.id);

  const session = await identity.login({
    email: actor.email, password, ip: '127.0.0.1', userAgent: 'tenant-page-list-read-authorization-test',
  });
  assert.equal(session.mfaRequired, false);

  server = createApiServer({ env, pool, contentStore: store, identityService: apiIdentity, logger: { error() {} } });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });

  const base = 'http://127.0.0.1:' + server.address().port;
  const headers = { authorization: 'Bearer ' + session.token, 'x-virgoscorpio-hub-site-id': siteId };

  await t.test('page list read shares the capability transaction with its content query', async () => {
    const positive = await fetch(base + '/api/v1/pages?status=draft', { headers });
    assert.equal(positive.status, 200);
    const ids = new Set((await positive.json()).items.map(item => item.id));
    assert.ok(ids.has(actorPage.id));
    assert.ok(ids.has(otherPage.id));
    await assertCapabilityRevocationBlocksRead({
      pool, base, siteId, userId: actor.id, roleId, headers,
      path: '/api/v1/pages?status=draft', capability: 'content:read', responseField: 'items',
      setAuthorizeSiteInterceptor: interceptor => { authorizeSiteInterceptor = interceptor; },
    });
  });

  await t.test('draft list read shares the capability transaction with its content query', async () => {
    const positive = await fetch(base + '/api/v1/pages/drafts', { headers });
    assert.equal(positive.status, 200);
    const ids = new Set((await positive.json()).drafts.map(item => item.id));
    assert.ok(ids.has(actorPage.id));
    assert.ok(ids.has(otherPage.id));
    await assertCapabilityRevocationBlocksRead({
      pool, base, siteId, userId: actor.id, roleId, headers,
      path: '/api/v1/pages/drafts', capability: 'content:read', responseField: 'drafts',
      setAuthorizeSiteInterceptor: interceptor => { authorizeSiteInterceptor = interceptor; },
    });
  });

  await t.test('content:read:own keeps page inventory author-scoped and rechecks revocation', async () => {
    const ownSession = await identity.login({
      email: ownActor.email,
      password,
      ip: '127.0.0.1',
      userAgent: 'tenant-page-list-own-read-authorization-test',
    });
    const ownHeaders = {
      authorization: 'Bearer ' + ownSession.token,
      'x-virgoscorpio-hub-site-id': siteId,
    };
    const positive = await fetch(base + '/api/v1/pages?status=draft', { headers: ownHeaders });
    assert.equal(positive.status, 200);
    const ids = new Set((await positive.json()).items.map(item => item.id));
    assert.ok(ids.has(ownActorPage.id));
    assert.equal(ids.has(actorPage.id), false, 'own-only inventory must exclude another author page');
    assert.equal(ids.has(otherPage.id), false, 'own-only inventory must exclude other authors');

    const drafts = await fetch(base + '/api/v1/pages/drafts', { headers: ownHeaders });
    assert.equal(drafts.status, 403, 'content:read:own does not grant the full drafts inventory capability');

    await assertCapabilityRevocationBlocksRead({
      pool, base, siteId, userId: ownActor.id, roleId: ownRoleId, headers: ownHeaders,
      path: '/api/v1/pages?status=draft', capability: 'content:read:own', responseField: 'items',
      setAuthorizeSiteInterceptor: interceptor => { authorizeSiteInterceptor = interceptor; },
    });
  });
  await t.test('page detail read shares its capability transaction with the content query', async () => {
    const path = '/api/v1/pages/' + actorPage.id;
    const positive = await fetch(base + path, { headers });
    assert.equal(positive.status, 200);
    assert.equal((await positive.json()).content.id, actorPage.id);
    await assertCapabilityRevocationBlocksRead({
      pool, base, siteId, userId: actor.id, roleId, headers, path,
      capability: 'content:read', responseField: 'content',
      setAuthorizeSiteInterceptor: interceptor => { authorizeSiteInterceptor = interceptor; },
    });
  });

  await t.test('content:read:own page detail is denied after a concurrent revocation', async () => {
    const ownSession = await identity.login({
      email: ownActor.email, password, ip: '127.0.0.1',
      userAgent: 'tenant-page-detail-own-read-authorization-test',
    });
    const ownHeaders = {
      authorization: 'Bearer ' + ownSession.token,
      'x-virgoscorpio-hub-site-id': siteId,
    };
    const path = '/api/v1/pages/' + ownActorPage.id;
    const positive = await fetch(base + path, { headers: ownHeaders });
    assert.equal(positive.status, 200);
    assert.equal((await positive.json()).content.id, ownActorPage.id);
    await assertCapabilityRevocationBlocksRead({
      pool, base, siteId, userId: ownActor.id, roleId: ownRoleId,
      headers: ownHeaders, path, capability: 'content:read:own',
      responseField: 'content',
      setAuthorizeSiteInterceptor: interceptor => { authorizeSiteInterceptor = interceptor; },
    });
  });

  await t.test('page revision read shares its capability transaction with revision metadata', async () => {
    const path = '/api/v1/pages/' + actorPage.id + '/revisions';
    const positive = await fetch(base + path, { headers });
    assert.equal(positive.status, 200);
    const revisions = (await positive.json()).revisions;
    assert.ok(revisions.some(revision => revision.version === 1));
    await assertCapabilityRevocationBlocksRead({
      pool, base, siteId, userId: actor.id, roleId, headers, path,
      capability: 'content:read', responseField: 'revisions',
      setAuthorizeSiteInterceptor: interceptor => { authorizeSiteInterceptor = interceptor; },
    });
  });

  await t.test('content:read:own revision read is denied after a concurrent revocation', async () => {
    const ownSession = await identity.login({
      email: ownActor.email, password, ip: '127.0.0.1',
      userAgent: 'tenant-page-revisions-own-read-authorization-test',
    });
    const ownHeaders = {
      authorization: 'Bearer ' + ownSession.token,
      'x-virgoscorpio-hub-site-id': siteId,
    };
    const path = '/api/v1/pages/' + ownActorPage.id + '/revisions';
    const positive = await fetch(base + path, { headers: ownHeaders });
    assert.equal(positive.status, 200);
    const revisions = (await positive.json()).revisions;
    assert.ok(revisions.some(revision => revision.version === 1));
    await assertCapabilityRevocationBlocksRead({
      pool, base, siteId, userId: ownActor.id, roleId: ownRoleId,
      headers: ownHeaders, path, capability: 'content:read:own',
      responseField: 'revisions',
      setAuthorizeSiteInterceptor: interceptor => { authorizeSiteInterceptor = interceptor; },
    });
  });

});
