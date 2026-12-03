'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { createPostgresPool, createPostgresStore } = require('../../packages/db/src/postgres-store');
const { createIdentityService, hashPassword } = require('../../packages/auth/src/service');
const { createApiServer } = require('../../apps/api/src/server');
const {
  assertCapabilityRevocationBlocksRequest
} = require('../helpers/tenant-read-authorization');

const enabled = Boolean(
  process.env.DATABASE_URL &&
  process.env.VIRGOSCORPIO_HUB_RUN_POSTGRES_INTEGRATION === 'true'
);

test('tenant authorization: collaboration operation writes serialize with content edit revocation and preserve own-content scope', {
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
  let appendCalls = 0;
  const contentQueryables = [];
  const appendQueryables = [];
  const publications = [];
  const env = {
    ...process.env,
    NODE_ENV: 'test',
    DATABASE_URL: process.env.DATABASE_URL,
    RATE_LIMIT_MAX_REQUESTS: '1000',
    REQUIRE_VERIFIED_EMAIL: 'false',
    AI_PROVIDER: 'mock'
  };
  delete env.VIRGOSCORPIO_HUB_API_TOKEN;

  // The native adapter is frozen. Instrument a shallow adapter copy and
  // explicitly retain its transaction-queryable capability marker.
  const store = {
    ...nativeStore,
    supportsTransactionQueryables: nativeStore.supportsTransactionQueryables,
    getById: async options => {
      if (options.queryable) contentQueryables.push(options.queryable);
      return nativeStore.getById(options);
    },
    applyCollaborationOperation: async options => {
      appendCalls += 1;
      appendQueryables.push(options.queryable || null);
      return nativeStore.applyCollaborationOperation(options);
    }
  };
  assert.equal(store.supportsTransactionQueryables, true);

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
    ['tenant-collab-write-' + randomUUID().slice(0, 10), 'Tenant Collaboration Operation Write Site']
  );
  const siteId = siteResult.rows[0].id;
  siteIds.push(siteId);

  const makeRole = async (label, capabilities) => {
    const result = await pool.query(
      'INSERT INTO roles(slug,label,capabilities) VALUES($1,$2,$3::jsonb) RETURNING id',
      ['tenant-collab-write-' + randomUUID().slice(0, 10), label, JSON.stringify(capabilities)]
    );
    roleIds.push(result.rows[0].id);
    return result.rows[0].id;
  };
  const editRoleId = await makeRole('Tenant Collaboration Operation Editor', ['content:edit']);
  const ownEditRoleId = await makeRole('Tenant Collaboration Operation Own Editor', ['content:edit:own']);

  const password = 'Tenant-Collaboration-Operation-Password-2026';
  const makeUser = async label => {
    const result = await pool.query(
      "INSERT INTO users(email,display_name,password_hash,status) VALUES($1,$2,$3,'active') RETURNING id,email",
      [
        'tenant-collab-write-' + randomUUID() + '@example.test',
        label,
        await hashPassword(password)
      ]
    );
    userIds.push(result.rows[0].id);
    return result.rows[0];
  };
  const editor = await makeUser('Tenant Collaboration Operation Editor');
  const ownEditor = await makeUser('Tenant Collaboration Operation Own Editor');
  await pool.query(
    'INSERT INTO site_memberships(site_id,user_id,role_id) VALUES($1,$2,$3),($1,$4,$5)',
    [siteId, editor.id, editRoleId, ownEditor.id, ownEditRoleId]
  );

  const saveDraft = async (title, authorId, note) => nativeStore.saveDraft({
    siteId,
    title,
    slug: 'collab-write-' + randomUUID().slice(0, 12),
    locale: 'en',
    contentType: 'page',
    document: {
      schemaVersion: 1,
      documentId: 'f1-101-collaboration-operation-write',
      type: 'page',
      title,
      children: []
    },
    authorId,
    note
  });

  const editorMarker = 'F1.101-SITE-WIDE-COLLAB-WRITE-' + randomUUID();
  const ownMarker = 'F1.101-OWN-COLLAB-WRITE-' + randomUUID();
  const editorDraft = await saveDraft(
    'Collaboration operation editor fixture',
    editor.id,
    'F1.101 transaction-bound operation authorization fixture'
  );
  const ownDraft = await saveDraft(
    'Collaboration operation own-editor fixture',
    ownEditor.id,
    'F1.101 own-content operation authorization fixture'
  );

  const editorSession = await identity.login({
    email: editor.email,
    password,
    ip: '127.0.0.1',
    userAgent: 'f1-101-collaboration-operation-editor'
  });
  const ownSession = await identity.login({
    email: ownEditor.email,
    password,
    ip: '127.0.0.1',
    userAgent: 'f1-101-collaboration-operation-own-editor'
  });
  assert.equal(editorSession.mfaRequired, false);
  assert.equal(ownSession.mfaRequired, false);

  const publisher = async input => {
    // The publisher executes after the append transaction has committed.
    const committed = await pool.query(
      'SELECT sequence FROM content_collaboration_documents WHERE content_id=$1',
      [input.contentId]
    );
    const observation = {
      ...input,
      committedSequence: Number(committed.rows[0]?.sequence || 0)
    };
    publications.push(observation);
    return { degraded: false };
  };

  server = createApiServer({
    env,
    pool,
    contentStore: store,
    identityService: apiIdentity,
    publishDocumentOperation: publisher,
    logger: { error() {} }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });

  const base = 'http://127.0.0.1:' + server.address().port;
  const editorHeaders = {
    authorization: 'Bearer ' + editorSession.token,
    'x-virgoscorpio-hub-site-id': siteId,
    'content-type': 'application/json'
  };
  const ownHeaders = {
    authorization: 'Bearer ' + ownSession.token,
    'x-virgoscorpio-hub-site-id': siteId,
    'content-type': 'application/json'
  };
  const editorPath = '/api/v1/pages/' + editorDraft.id + '/collaboration/operations';
  const ownPath = '/api/v1/pages/' + ownDraft.id + '/collaboration/operations';
  const makeOperation = (title, baseSequence) => ({
    schemaVersion: 1,
    opId: randomUUID(),
    clientId: 'f1-101-collaboration-operation',
    baseSequence,
    type: 'document.set_title',
    payload: { title }
  });
  const postOperation = async (path, headers, operation) => {
    const response = await fetch(base + path, {
      method: 'POST',
      headers,
      body: JSON.stringify({ operation })
    });
    return { status: response.status, payload: await response.json() };
  };
  const assertBoundQueryables = () => {
    const transactionQueryable = appendQueryables.at(-1);
    assert.ok(transactionQueryable, 'native collaboration append must receive the active transaction queryable');
    assert.notEqual(transactionQueryable, pool, 'collaboration append must not open an independent pool transaction');
    assert.strictEqual(
      contentQueryables.at(-1),
      transactionQueryable,
      'the locked page read and collaboration append must use the same transaction queryable'
    );
  };

  await t.test('site-wide content:edit appends through the authorization transaction and publishes after commit', async () => {
    const response = await postOperation(editorPath, editorHeaders, makeOperation(editorMarker, 0));
    assert.equal(response.status, 200);
    assert.equal(response.payload.sequence, 1);
    assert.equal(response.payload.duplicate, false);
    assertBoundQueryables();
    assert.equal(publications.length, 1);
    assert.equal(publications[0].contentId, editorDraft.id);
    assert.equal(publications[0].sequence, 1);
    assert.ok(
      publications[0].committedSequence >= publications[0].sequence,
      'realtime publication must observe the committed operation sequence'
    );
  });

  await t.test('duplicate operation retries remain idempotent and do not publish twice', async () => {
    const operation = makeOperation('F1.101 duplicate retry ' + randomUUID(), 1);
    const first = await postOperation(editorPath, editorHeaders, operation);
    assert.equal(first.status, 200);
    assert.equal(first.payload.sequence, 2);
    const publicationCount = publications.length;
    const duplicate = await postOperation(editorPath, editorHeaders, operation);
    assert.equal(duplicate.status, 200);
    assert.equal(duplicate.payload.duplicate, true);
    assert.equal(duplicate.payload.sequence, 2);
    assert.equal(publications.length, publicationCount);
    assertBoundQueryables();
  });

  await t.test('content:edit:own can append to the actor-owned draft in the same transaction', async () => {
    const response = await postOperation(ownPath, ownHeaders, makeOperation(ownMarker, 0));
    assert.equal(response.status, 200);
    assert.equal(response.payload.sequence, 1);
    assertBoundQueryables();
    assert.equal(publications.at(-1).contentId, ownDraft.id);
    const persisted = await pool.query(
      'SELECT actor_id FROM content_collaboration_operations WHERE content_id=$1 AND sequence=1',
      [ownDraft.id]
    );
    assert.equal(persisted.rows[0].actor_id, ownEditor.id);
  });

  await t.test('content:edit:own cannot append to another author’s draft', async () => {
    const beforeCalls = appendCalls;
    const beforePublications = publications.length;
    const response = await postOperation(
      editorPath,
      ownHeaders,
      makeOperation('F1.101 forbidden foreign owner write', 2)
    );
    assert.equal(response.status, 403);
    assert.equal(response.payload.code, 'ERR_VIRGOSCORPIO_HUB_FORBIDDEN');
    assert.equal(appendCalls, beforeCalls, 'foreign-owner denial must happen before the store append');
    assert.equal(publications.length, beforePublications);
  });

  await t.test('POST collaboration operations wait for content:edit revocation and commit no write', async () => {
    const operation = makeOperation('F1.101-REVOKED-WRITE-' + randomUUID(), 2);
    const beforeCalls = appendCalls;
    const beforePublications = publications.length;
    const beforePage = await pool.query(
      'SELECT version,lock_version FROM content_items WHERE id=$1 AND site_id=$2',
      [editorDraft.id, siteId]
    );
    const beforeCollaboration = await pool.query(
      'SELECT sequence FROM content_collaboration_documents WHERE content_id=$1',
      [editorDraft.id]
    );
    const beforeRevisions = await pool.query(
      'SELECT count(*)::int AS count FROM content_revisions WHERE content_id=$1',
      [editorDraft.id]
    );
    const beforeOperations = await pool.query(
      'SELECT count(*)::int AS count FROM content_collaboration_operations WHERE content_id=$1',
      [editorDraft.id]
    );

    await assertCapabilityRevocationBlocksRequest({
      pool,
      base,
      siteId,
      userId: editor.id,
      roleId: editRoleId,
      headers: editorHeaders,
      path: editorPath,
      method: 'POST',
      body: { operation },
      capability: 'content:edit',
      responseField: 'sequence',
      setAuthorizeSiteInterceptor: interceptor => { authorizeSiteInterceptor = interceptor; }
    });

    assert.equal(appendCalls, beforeCalls, 'revoked writes must stop before the collaboration store append');
    assert.equal(publications.length, beforePublications, 'revoked writes must not reach realtime publication');
    for (const queryable of appendQueryables) {
      assert.ok(
        contentQueryables.includes(queryable),
        'each successful append must share its queryable with the transaction-bound page read'
      );
    }
    const afterPage = await pool.query(
      'SELECT version,lock_version FROM content_items WHERE id=$1 AND site_id=$2',
      [editorDraft.id, siteId]
    );
    const afterCollaboration = await pool.query(
      'SELECT sequence FROM content_collaboration_documents WHERE content_id=$1',
      [editorDraft.id]
    );
    const afterRevisions = await pool.query(
      'SELECT count(*)::int AS count FROM content_revisions WHERE content_id=$1',
      [editorDraft.id]
    );
    const afterOperations = await pool.query(
      'SELECT count(*)::int AS count FROM content_collaboration_operations WHERE content_id=$1',
      [editorDraft.id]
    );
    assert.deepEqual(afterPage.rows[0], beforePage.rows[0]);
    assert.deepEqual(afterCollaboration.rows[0], beforeCollaboration.rows[0]);
    assert.equal(afterRevisions.rows[0].count, beforeRevisions.rows[0].count);
    assert.equal(afterOperations.rows[0].count, beforeOperations.rows[0].count);
  });
});
