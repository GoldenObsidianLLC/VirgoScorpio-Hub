'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { createPostgresPool, createPostgresStore } = require('../../packages/db/src/postgres-store');
const { createIdentityService, hashPassword } = require('../../packages/auth/src/service');
const { createApiServer } = require('../../apps/api/src/server');
const { assertCapabilityRevocationBlocksRead } = require('../helpers/tenant-read-authorization');

const enabled = Boolean(
  process.env.DATABASE_URL &&
  process.env.VIRGOSCORPIO_HUB_RUN_POSTGRES_INTEGRATION === 'true'
);

test('tenant authorization: collaboration sync serializes with content edit revocation and preserves own-content scope', {
  skip: !enabled
}, async t => {
  const pool = createPostgresPool({
    DATABASE_URL: process.env.DATABASE_URL,
    DATABASE_POOL_MAX: '8'
  });
  const nativeStore = createPostgresStore({ pool });
  const siteIds = [];
  const userIds = [];
  const roleIds = [];
  let server = null;
  let authorizeSiteInterceptor = null;
  let syncReads = 0;
  const contentQueryables = [];
  const syncQueryables = [];
  const env = {
    ...process.env,
    NODE_ENV: 'test',
    DATABASE_URL: process.env.DATABASE_URL,
    RATE_LIMIT_MAX_REQUESTS: '1000',
    REQUIRE_VERIFIED_EMAIL: 'false',
    AI_PROVIDER: 'mock'
  };
  delete env.VIRGOSCORPIO_HUB_API_TOKEN;

  // Keep instrumentation outside the frozen native store object while
  // preserving its transaction-queryable capability marker and other methods.
  const store = new Proxy(nativeStore, {
    get(target, property, receiver) {
      if (property === 'getById') {
        return async options => {
          if (options.queryable) contentQueryables.push(options.queryable);
          return target.getById(options);
        };
      }
      if (property === 'getCollaborationSync') {
        return async options => {
          syncReads += 1;
          syncQueryables.push(options.queryable || null);
          return target.getCollaborationSync(options);
        };
      }
      return Reflect.get(target, property, receiver);
    }
  });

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

  const makeRole = async (label, capabilities) => {
    const result = await pool.query(
      'INSERT INTO roles(slug,label,capabilities) VALUES($1,$2,$3::jsonb) RETURNING id',
      ['tenant-collab-sync-' + randomUUID().slice(0, 10), label, JSON.stringify(capabilities)]
    );
    roleIds.push(result.rows[0].id);
    return result.rows[0].id;
  };
  const editRoleId = await makeRole('Tenant Collaboration Sync Editor', ['content:edit']);
  const ownEditRoleId = await makeRole('Tenant Collaboration Sync Own Editor', ['content:edit:own']);

  const password = 'Tenant-Collaboration-Sync-Password-2026';
  const makeUser = async label => {
    const result = await pool.query(
      "INSERT INTO users(email,display_name,password_hash,status) VALUES($1,$2,$3,'active') RETURNING id,email",
      [
        'tenant-collab-sync-' + randomUUID() + '@example.test',
        label,
        await hashPassword(password)
      ]
    );
    userIds.push(result.rows[0].id);
    return result.rows[0];
  };
  const editor = await makeUser('Tenant Collaboration Sync Editor');
  const ownEditor = await makeUser('Tenant Collaboration Sync Own Editor');
  await pool.query(
    'INSERT INTO site_memberships(site_id,user_id,role_id) VALUES($1,$2,$3),($1,$4,$5)',
    [siteId, editor.id, editRoleId, ownEditor.id, ownEditRoleId]
  );

  const saveDraft = async (title, authorId, note) => nativeStore.saveDraft({
    siteId,
    title,
    slug: 'collab-sync-' + randomUUID().slice(0, 12),
    locale: 'en',
    contentType: 'page',
    document: {
      schemaVersion: 1,
      documentId: 'f1-100-collaboration-sync',
      type: 'page',
      title,
      children: []
    },
    authorId,
    note
  });
  const addOperation = async (contentId, actorId, title) => nativeStore.applyCollaborationOperation({
    siteId,
    contentId,
    actorId,
    operation: {
      schemaVersion: 1,
      opId: randomUUID(),
      clientId: 'f1-100-collaboration-sync',
      baseSequence: 0,
      type: 'document.set_title',
      payload: { title }
    }
  });

  const editorMarker = 'F1.100-EDITOR-COLLAB-SYNC-' + randomUUID();
  const ownMarker = 'F1.100-OWN-COLLAB-SYNC-' + randomUUID();
  const editorDraft = await saveDraft(
    'Collaboration sync editor fixture',
    editor.id,
    'F1.100 transaction-bound sync authorization fixture'
  );
  const ownDraft = await saveDraft(
    'Collaboration sync own-editor fixture',
    ownEditor.id,
    'F1.100 own-content sync authorization fixture'
  );
  await addOperation(editorDraft.id, editor.id, editorMarker);
  await addOperation(ownDraft.id, ownEditor.id, ownMarker);

  const editorSession = await identity.login({
    email: editor.email,
    password,
    ip: '127.0.0.1',
    userAgent: 'f1-100-collaboration-sync-editor'
  });
  const ownSession = await identity.login({
    email: ownEditor.email,
    password,
    ip: '127.0.0.1',
    userAgent: 'f1-100-collaboration-sync-own-editor'
  });
  assert.equal(editorSession.mfaRequired, false);
  assert.equal(ownSession.mfaRequired, false);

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
  const editorHeaders = {
    authorization: 'Bearer ' + editorSession.token,
    'x-virgoscorpio-hub-site-id': siteId
  };
  const ownHeaders = {
    authorization: 'Bearer ' + ownSession.token,
    'x-virgoscorpio-hub-site-id': siteId
  };
  const editorPath = '/api/v1/pages/' + editorDraft.id + '/collaboration/sync?afterSequence=0';
  const ownPath = '/api/v1/pages/' + ownDraft.id + '/collaboration/sync?afterSequence=0';
  const assertBoundQueryables = () => {
    const transactionQueryable = syncQueryables.at(-1);
    assert.ok(transactionQueryable, 'the native synchronization read must receive a transaction queryable');
    assert.notEqual(transactionQueryable, pool, 'the sync store must not fall back to its pool-level query path');
    assert.strictEqual(
      contentQueryables.at(-1),
      transactionQueryable,
      'the page and collaboration operation reads must share one transaction queryable'
    );
  };

  await t.test('site-wide content:edit retains collaboration sync through the transaction queryable', async () => {
    const response = await fetch(base + editorPath, { headers: editorHeaders });
    assert.equal(response.status, 200);
    const payload = await response.json();
    assert.ok(payload.operations.some(item => item.operation?.payload?.title === editorMarker));
    assertBoundQueryables();
  });

  await t.test('content:edit:own retains sync for the actor-owned draft', async () => {
    const response = await fetch(base + ownPath, { headers: ownHeaders });
    assert.equal(response.status, 200);
    const payload = await response.json();
    assert.ok(payload.operations.some(item => item.operation?.payload?.title === ownMarker));
    assertBoundQueryables();
  });

  await t.test('content:edit:own cannot sync another author’s draft', async () => {
    const response = await fetch(base + editorPath, { headers: ownHeaders });
    assert.equal(response.status, 403);
    const payload = await response.json();
    assert.equal(Object.hasOwn(payload, 'operations'), false);
  });

  await t.test('GET collaboration sync waits for content:edit revocation and returns no operation payload', async () => {
    const readsBeforeRevocation = syncReads;
    const transactionalPageReadsBeforeRevocation = contentQueryables.length;
    await assertCapabilityRevocationBlocksRead({
      pool,
      base,
      siteId,
      userId: editor.id,
      roleId: editRoleId,
      headers: editorHeaders,
      path: editorPath,
      capability: 'content:edit',
      responseField: 'operations',
      setAuthorizeSiteInterceptor: interceptor => { authorizeSiteInterceptor = interceptor; }
    });
    assert.equal(syncReads, readsBeforeRevocation, 'a revoked read must stop before the collaboration sync store query');
    assert.equal(
      contentQueryables.length,
      transactionalPageReadsBeforeRevocation,
      'a revoked read must stop before the transaction-bound page store read'
    );
  });
});
