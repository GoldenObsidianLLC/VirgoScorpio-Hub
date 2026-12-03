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

test('saved-page AI context revalidates read capability in the page-read transaction', {
  skip: !enabled
}, async t => {
  const pool = createPostgresPool({
    DATABASE_URL: process.env.DATABASE_URL,
    DATABASE_POOL_MAX: '10'
  });
  const nativeStore = createPostgresStore({ pool });
  const siteIds = [];
  const userIds = [];
  const roleIds = [];
  let server = null;
  let authorizeSiteInterceptor = null;

  const env = {
    ...process.env,
    NODE_ENV: 'test',
    DATABASE_URL: process.env.DATABASE_URL,
    RATE_LIMIT_MAX_REQUESTS: '1000',
    REQUIRE_VERIFIED_EMAIL: 'false',
    AI_PROVIDER: 'mock',
    AI_ALLOWED_PROVIDERS: 'mock',
    AI_ALLOW_EXTERNAL_CONTENT: 'false'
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

  const selectedPageReads = [];
  const contentStore = {
    ...nativeStore,
    supportsTransactionQueryables: nativeStore.supportsTransactionQueryables === true,
    async getById(options) {
      selectedPageReads.push({ method: 'getById', options });
      return nativeStore.getById(options);
    },
    async getByIdForOwner(options) {
      selectedPageReads.push({ method: 'getByIdForOwner', options });
      return nativeStore.getByIdForOwner(options);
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
    ['tenant-ai-context-' + randomUUID().slice(0, 10), 'Tenant AI Context Revocation Site']
  );
  const siteId = siteResult.rows[0].id;
  siteIds.push(siteId);

  const makeRole = async (label, capabilities) => {
    const result = await pool.query(
      'INSERT INTO roles(slug,label,capabilities) VALUES($1,$2,$3::jsonb) RETURNING id',
      [
        'tenant-ai-context-' + randomUUID().slice(0, 12),
        label,
        JSON.stringify(capabilities)
      ]
    );
    roleIds.push(result.rows[0].id);
    return result.rows[0].id;
  };

  const makeUser = async label => {
    const password = 'Tenant-AI-Context-Password-2026';
    const result = await pool.query(
      "INSERT INTO users(email,display_name,password_hash,status) VALUES($1,$2,$3,'active') RETURNING id,email",
      [
        'tenant-ai-context-' + randomUUID() + '@example.test',
        label,
        await hashPassword(password)
      ]
    );
    userIds.push(result.rows[0].id);
    return { ...result.rows[0], password };
  };

  const readerRoleId = await makeRole('Tenant AI Context Reader', ['ai:use', 'content:read']);
  const reader = await makeUser('Tenant AI Context Reader');
  await pool.query(
    'INSERT INTO site_memberships(site_id,user_id,role_id) VALUES($1,$2,$3)',
    [siteId, reader.id, readerRoleId]
  );

  await pool.query(
    `INSERT INTO site_ai_policies(
       site_id,enabled,allow_external_content,allowed_providers,
       max_data_classification,daily_request_limit,daily_input_chars_limit,
       require_human_review,updated_by
     ) VALUES($1,true,false,'["mock"]'::jsonb,'confidential',100,500000,true,$2)`,
    [siteId, reader.id]
  );

  const makePage = async ({ ownerId, title, marker }) => nativeStore.saveDraft({
    siteId,
    title,
    slug: 'f1-99-context-' + randomUUID().slice(0, 12),
    locale: 'en',
    contentType: 'page',
    authorId: ownerId,
    document: {
      schemaVersion: 1,
      title,
      children: [{
        id: randomUUID(),
        type: 'paragraph',
        props: { text: marker },
        children: []
      }]
    },
    note: 'F1.99 saved-page AI context authorization fixture'
  });

  const revokedMarker = 'f1-99-revoked-page-context-' + randomUUID();
  const readerPage = await makePage({
    ownerId: reader.id,
    title: 'F1.99 site-readable page fixture',
    marker: revokedMarker
  });

  const readerSession = await identity.login({
    email: reader.email,
    password: reader.password,
    ip: '127.0.0.1',
    userAgent: 'f1-99-ai-context-reader'
  });
  assert.equal(readerSession.mfaRequired, false);

  const providerCalls = [];
  const aiService = {
    providerInfo() {
      return { provider: 'mock', model: 'f1-99-context-revocation-test', mock: true, publishToolsEnabled: false };
    },
    async generatePageDraft(input) {
      providerCalls.push(input);
      return { status: 'draft-proposal', saved: false, published: false, document: { schemaVersion: 1, children: [] } };
    }
  };

  server = createApiServer({
    env,
    pool,
    contentStore,
    identityService: apiIdentity,
    aiService,
    logger: { error() {} }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });

  const base = 'http://127.0.0.1:' + server.address().port;
  const headersFor = session => ({
    authorization: 'Bearer ' + session.token,
    'x-virgoscorpio-hub-site-id': siteId,
    'content-type': 'application/json'
  });

  const postPageDraft = (session, pageId) => fetch(base + '/api/v1/ai/page-draft', {
    method: 'POST',
    headers: headersFor(session),
    body: JSON.stringify({
      siteId,
      prompt: 'Draft a summary of the selected page.',
      contextContentIds: [pageId]
    })
  }).then(async response => ({
    status: response.status,
    payload: await response.json()
  }));

  await t.test('revocation committed before the transaction-bound read denies context before storage/provider access', async () => {
    selectedPageReads.length = 0;
    providerCalls.length = 0;

    let preflightObservedResolve;
    let resumePreflight;
    let requestOutcome = null;
    let revocationOpen = false;
    let contentReadPreflightCount = 0;
    let preflightIntercepted = false;
    const preflightObserved = new Promise(resolve => { preflightObservedResolve = resolve; });
    const preflightBarrier = new Promise(resolve => { resumePreflight = resolve; });
    const revocationClient = await pool.connect();
    let requestPromise;

    authorizeSiteInterceptor = async (args, allowed) => {
      if (!preflightIntercepted &&
          args[0] === reader.id &&
          args[1] === siteId &&
          args[2] === 'content:read' &&
          allowed) {
        contentReadPreflightCount += 1;
        preflightIntercepted = true;
        preflightObservedResolve();
        await preflightBarrier;
      }
    };

    try {
      requestPromise = postPageDraft(readerSession, readerPage.id);

      const preflightSeen = await Promise.race([
        preflightObserved.then(() => true),
        new Promise(resolve => setTimeout(() => resolve(false), 5000))
      ]);
      assert.equal(preflightSeen, true, 'request must pass its fast content:read preflight before revocation');

      await revocationClient.query('BEGIN');
      revocationOpen = true;
      await revocationClient.query('SELECT id FROM sites WHERE id=$1 FOR UPDATE', [siteId]);
      await revocationClient.query('SELECT id FROM roles WHERE id=$1 FOR UPDATE', [readerRoleId]);
      await revocationClient.query(
        "UPDATE roles SET capabilities=capabilities-'content:read' WHERE id=$1",
        [readerRoleId]
      );

      // Resume only after the revocation is staged and the site lock is held.
      // The definitive page-read transaction must wait for this commit, then
      // observe the revoked capability before executing either store read.
      resumePreflight();
      await revocationClient.query('COMMIT');
      revocationOpen = false;
      requestOutcome = await requestPromise;

      assert.equal(requestOutcome.status, 403, 'revoked content:read must deny saved-page context even though ai:use remains active');
      assert.equal(providerCalls.length, 0, 'revoked selected-page context must never reach the provider');
      assert.equal(selectedPageReads.length, 0, 'denied context must not fetch the selected page row');

      const revokedRole = await pool.query('SELECT capabilities FROM roles WHERE id=$1', [readerRoleId]);
      assert.equal(revokedRole.rows[0].capabilities.includes('ai:use'), true);
      assert.equal(revokedRole.rows[0].capabilities.includes('content:read'), false);
      assert.equal(contentReadPreflightCount, 1);
    } finally {
      resumePreflight();
      authorizeSiteInterceptor = null;
      if (revocationOpen) await revocationClient.query('ROLLBACK').catch(() => {});
      if (requestPromise && !requestOutcome) await requestPromise.catch(() => null);
      revocationClient.release();
    }
  });

  await t.test('active site-wide content:read retains selected-page generation through the transaction queryable', async () => {
    await pool.query(
      'UPDATE roles SET capabilities=$2::jsonb WHERE id=$1',
      [readerRoleId, JSON.stringify(['ai:use', 'content:read'])]
    );
    selectedPageReads.length = 0;
    providerCalls.length = 0;
    authorizeSiteInterceptor = null;

    const response = await postPageDraft(readerSession, readerPage.id);
    assert.equal(response.status, 200);
    assert.equal(providerCalls.length, 1);
    assert.ok(providerCalls[0].siteContext.includes(revokedMarker));
    assert.equal(selectedPageReads.length, 1);
    assert.equal(selectedPageReads[0].method, 'getById');
    assert.equal(typeof selectedPageReads[0].options.queryable?.query, 'function');
  });

  await t.test('content:read:own remains restricted to pages owned by the actor', async () => {
    const ownMarker = 'f1-99-owner-only-page-context-' + randomUUID();
    const ownRoleId = await makeRole('Tenant AI Context Read Own', ['ai:use', 'content:read:own']);
    const ownReader = await makeUser('Tenant AI Context Read Own');
    await pool.query(
      'INSERT INTO site_memberships(site_id,user_id,role_id) VALUES($1,$2,$3)',
      [siteId, ownReader.id, ownRoleId]
    );
    const ownPage = await makePage({
      ownerId: ownReader.id,
      title: 'F1.99 owner-only page fixture',
      marker: ownMarker
    });
    const ownSession = await identity.login({
      email: ownReader.email,
      password: ownReader.password,
      ip: '127.0.0.1',
      userAgent: 'f1-99-ai-context-owner'
    });
    assert.equal(ownSession.mfaRequired, false);

    selectedPageReads.length = 0;
    providerCalls.length = 0;
    const ownResponse = await postPageDraft(ownSession, ownPage.id);
    assert.equal(ownResponse.status, 200);
    assert.equal(providerCalls.length, 1);
    assert.ok(providerCalls[0].siteContext.includes(ownMarker));
    assert.equal(selectedPageReads.length, 1);
    assert.equal(selectedPageReads[0].method, 'getByIdForOwner');
    assert.equal(selectedPageReads[0].options.actorId, ownReader.id);
    assert.equal(typeof selectedPageReads[0].options.queryable?.query, 'function');

    const providerCallsBeforeForeignRead = providerCalls.length;
    selectedPageReads.length = 0;
    const foreignResponse = await postPageDraft(ownSession, readerPage.id);
    assert.equal(foreignResponse.status, 404);
    assert.equal(foreignResponse.payload.code, 'ERR_VIRGOSCORPIO_HUB_AI_CONTEXT_SOURCE_NOT_FOUND');
    assert.equal(providerCalls.length, providerCallsBeforeForeignRead);
    assert.equal(selectedPageReads.length, 1);
    assert.equal(selectedPageReads[0].method, 'getByIdForOwner');
  });
});
