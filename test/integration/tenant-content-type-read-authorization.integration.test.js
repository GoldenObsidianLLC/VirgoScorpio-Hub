'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { createPostgresPool, createPostgresStore } = require('../../packages/db/src/postgres-store');
const { createIdentityService, hashPassword } = require('../../packages/auth/src/service');
const { createApiServer } = require('../../apps/api/src/server');
const { assertCapabilityRevocationBlocksRead } = require('../helpers/tenant-read-authorization');

const enabled = Boolean(process.env.DATABASE_URL && process.env.VIRGOSCORPIO_HUB_RUN_POSTGRES_INTEGRATION === 'true');

test('tenant authorization: custom content-type reads serialize with concurrent role revocation', { skip: !enabled }, async t => {
  const pool = createPostgresPool({ DATABASE_URL: process.env.DATABASE_URL, DATABASE_POOL_MAX: '8' });
  const store = createPostgresStore({ pool });
  const siteIds = [];
  const userIds = [];
  let fullRoleId = null;
  let ownRoleId = null;
  let server = null;
  let authorizeSiteInterceptor = null;
  const env = {
    ...process.env, NODE_ENV: 'test', DATABASE_URL: process.env.DATABASE_URL,
    RATE_LIMIT_MAX_REQUESTS: '1000', REQUIRE_VERIFIED_EMAIL: 'false', AI_PROVIDER: 'mock',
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
    if (fullRoleId) await pool.query('DELETE FROM roles WHERE id=$1', [fullRoleId]).catch(() => {});
    if (ownRoleId) await pool.query('DELETE FROM roles WHERE id=$1', [ownRoleId]).catch(() => {});
    await pool.end();
  });

  const siteResult = await pool.query(
    'INSERT INTO sites(slug,name) VALUES($1,$2) RETURNING id',
    ['tenant-content-read-' + randomUUID().slice(0, 10), 'Tenant Custom Content Read Site'],
  );
  const siteId = siteResult.rows[0].id;
  siteIds.push(siteId);

  const makeRole = async (capability, prefix) => {
    const result = await pool.query(
      'INSERT INTO roles(slug,label,capabilities) VALUES($1,$2,$3::jsonb) RETURNING id',
      [prefix + randomUUID().slice(0, 10), prefix, JSON.stringify([capability])],
    );
    return result.rows[0].id;
  };
  fullRoleId = await makeRole('content:read', 'Tenant Custom Content Reader');
  ownRoleId = await makeRole('content:read:own', 'Tenant Custom Content Own Reader');

  const password = 'Custom-Content-Read-Password-2026';
  const makeUser = async label => {
    const result = await pool.query(
      "INSERT INTO users(email,display_name,password_hash,status) VALUES($1,$2,$3,'active') RETURNING id,email",
      [label.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-' + randomUUID() + '@example.test', label, await hashPassword(password)],
    );
    userIds.push(result.rows[0].id);
    return result.rows[0];
  };
  const actor = await makeUser('Tenant Custom Content Reader');
  const ownActor = await makeUser('Tenant Custom Content Own Reader');
  const otherAuthor = await makeUser('Tenant Custom Content Other Author');
  await pool.query('INSERT INTO site_memberships(site_id,user_id,role_id) VALUES($1,$2,$3)', [siteId, actor.id, fullRoleId]);
  await pool.query('INSERT INTO site_memberships(site_id,user_id,role_id) VALUES($1,$2,$3)', [siteId, ownActor.id, ownRoleId]);

  const slug = 'tenant-record-' + randomUUID().slice(0, 10);
  const definition = {
    apiVersion: 1, name: slug, label: 'Tenant Private Records', source: 'admin', version: 1,
    fields: [{ name: 'title', type: 'string', required: true, maxLength: 180 }],
    capabilities: ['read', 'create', 'edit'], publicationPolicy: 'review-required',
  };
  await pool.query(
    `INSERT INTO content_type_definitions(site_id,slug,label,version,source,active,definition)
     VALUES($1,$2,$3,1,'admin',true,$4::jsonb)`,
    [siteId, slug, definition.label, JSON.stringify(definition)],
  );
  const saveRecord = (title, authorId) => store.saveDraft({
    siteId, title, slug: 'record-' + randomUUID().slice(0, 12), locale: 'en', contentType: slug,
    document: { schemaVersion: 1, documentType: 'custom:' + slug, fields: { title } },
    authorId, note: 'F1.95 custom content read regression fixture',
  });
  const actorRecord = await saveRecord('Full-read custom record', actor.id);
  const ownRecord = await saveRecord('Own-only custom record', ownActor.id);
  const otherRecord = await saveRecord('Other-author custom record', otherAuthor.id);

  const actorSession = await identity.login({ email: actor.email, password, ip: '127.0.0.1', userAgent: 'f1-95-full-reader' });
  const ownSession = await identity.login({ email: ownActor.email, password, ip: '127.0.0.1', userAgent: 'f1-95-own-reader' });
  assert.equal(actorSession.mfaRequired, false);
  assert.equal(ownSession.mfaRequired, false);

  server = createApiServer({ env, pool, contentStore: store, identityService: apiIdentity, logger: { error() {} } });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  const headers = { authorization: 'Bearer ' + actorSession.token, 'x-virgoscorpio-hub-site-id': siteId };
  const ownHeaders = { authorization: 'Bearer ' + ownSession.token, 'x-virgoscorpio-hub-site-id': siteId };

  const verifyRead = async ({ name, path, requestHeaders, userId, roleId, capability, responseField, check }) => {
    await t.test(name, async () => {
      const positive = await fetch(base + path, { headers: requestHeaders });
      assert.equal(positive.status, 200);
      await check(await positive.json());
      await assertCapabilityRevocationBlocksRead({
        pool, base, siteId, userId, roleId, headers: requestHeaders, path, capability, responseField,
        setAuthorizeSiteInterceptor: interceptor => { authorizeSiteInterceptor = interceptor; },
      });
    });
  };

  await verifyRead({
    name: 'content-type registry read waits for content:read revocation',
    path: '/api/v1/content-types', requestHeaders: headers, userId: actor.id, roleId: fullRoleId,
    capability: 'content:read', responseField: 'definitions',
    check: payload => assert.ok(payload.definitions.some(item => item.name === slug)),
  });
  await verifyRead({
    name: 'custom record inventory waits for content:read revocation',
    path: '/api/v1/content-types/' + slug + '/records?limit=100',
    requestHeaders: headers, userId: actor.id, roleId: fullRoleId,
    capability: 'content:read', responseField: 'items',
    check: payload => {
      const ids = new Set(payload.items.map(item => item.id));
      assert.ok(ids.has(actorRecord.id));
      assert.ok(ids.has(otherRecord.id));
    },
  });
  await verifyRead({
    name: 'custom record detail waits for content:read revocation',
    path: '/api/v1/content-types/' + slug + '/records/' + actorRecord.id,
    requestHeaders: headers, userId: actor.id, roleId: fullRoleId,
    capability: 'content:read', responseField: 'record',
    check: payload => assert.equal(payload.record.id, actorRecord.id),
  });
  await verifyRead({
    name: 'content:read:own custom inventory remains author-scoped and waits for revocation',
    path: '/api/v1/content-types/' + slug + '/records?limit=100',
    requestHeaders: ownHeaders, userId: ownActor.id, roleId: ownRoleId,
    capability: 'content:read:own', responseField: 'items',
    check: payload => {
      const ids = new Set(payload.items.map(item => item.id));
      assert.ok(ids.has(ownRecord.id));
      assert.equal(ids.has(actorRecord.id), false);
      assert.equal(ids.has(otherRecord.id), false);
    },
  });
  await verifyRead({
    name: 'content:read:own custom detail waits for revocation',
    path: '/api/v1/content-types/' + slug + '/records/' + ownRecord.id,
    requestHeaders: ownHeaders, userId: ownActor.id, roleId: ownRoleId,
    capability: 'content:read:own', responseField: 'record',
    check: payload => assert.equal(payload.record.id, ownRecord.id),
  });
});
