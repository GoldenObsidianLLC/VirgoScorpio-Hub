'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { createPostgresPool, createPostgresStore } = require('../../packages/db/src/postgres-store');
const { createIdentityService, hashPassword } = require('../../packages/auth/src/service');
const { createApiServer } = require('../../apps/api/src/server');
const { assertCapabilityRevocationBlocksRead } = require('../helpers/tenant-read-authorization');

const enabled = Boolean(process.env.DATABASE_URL && process.env.VIRGOSCORPIO_HUB_RUN_POSTGRES_INTEGRATION === 'true');

test('tenant authorization: saved-page AI context reads serialize with concurrent role revocation', { skip: !enabled }, async t => {
  const pool = createPostgresPool({ DATABASE_URL: process.env.DATABASE_URL, DATABASE_POOL_MAX: '8' });
  const store = createPostgresStore({ pool });
  const siteIds = [];
  const userIds = [];
  let fullRoleId = null;
  let ownRoleId = null;
  let server = null;
  let authorizeSiteInterceptor = null;
  const modelCalls = [];
  const env = {
    ...process.env,
    NODE_ENV: 'test',
    DATABASE_URL: process.env.DATABASE_URL,
    RATE_LIMIT_MAX_REQUESTS: '1000',
    REQUIRE_VERIFIED_EMAIL: 'false',
    AI_PROVIDER: 'mock',
    AI_ALLOWED_PROVIDERS: 'mock',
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
  const aiService = {
    providerInfo() {
      return { provider: 'mock', model: 'f1-96-race-test', mock: true, publishToolsEnabled: false };
    },
    async generatePageDraft(input) {
      modelCalls.push(input);
      return { status: 'draft-proposal', saved: false, published: false, document: { type: 'page' } };
    },
  };
  const aiTaskStore = { async isAvailable() { return false; } };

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
    ['tenant-ai-context-' + randomUUID().slice(0, 10), 'Tenant AI Context Read Site'],
  );
  const siteId = siteResult.rows[0].id;
  siteIds.push(siteId);

  const makeRole = async (capabilities, prefix) => {
    const result = await pool.query(
      'INSERT INTO roles(slug,label,capabilities) VALUES($1,$2,$3::jsonb) RETURNING id',
      [prefix + randomUUID().slice(0, 10), prefix, JSON.stringify(capabilities)],
    );
    return result.rows[0].id;
  };
  fullRoleId = await makeRole(['ai:use', 'content:read'], 'Tenant AI Full Content Reader');
  ownRoleId = await makeRole(['ai:use', 'content:read:own'], 'Tenant AI Own Content Reader');

  const password = 'Tenant-AI-Context-Password-2026';
  const makeUser = async label => {
    const result = await pool.query(
      "INSERT INTO users(email,display_name,password_hash,status) VALUES($1,$2,$3,'active') RETURNING id,email",
      [label.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-' + randomUUID() + '@example.test', label, await hashPassword(password)],
    );
    userIds.push(result.rows[0].id);
    return result.rows[0];
  };
  const fullActor = await makeUser('Tenant AI Full Content Reader');
  const ownActor = await makeUser('Tenant AI Own Content Reader');
  const otherAuthor = await makeUser('Tenant AI Context Other Author');
  await pool.query('INSERT INTO site_memberships(site_id,user_id,role_id) VALUES($1,$2,$3)', [siteId, fullActor.id, fullRoleId]);
  await pool.query('INSERT INTO site_memberships(site_id,user_id,role_id) VALUES($1,$2,$3)', [siteId, ownActor.id, ownRoleId]);

  await pool.query(
    'INSERT INTO site_ai_policies(site_id,enabled,allow_external_content,allowed_providers,max_data_classification,daily_request_limit,daily_input_chars_limit,require_human_review,updated_by) ' +
    'VALUES($1,true,false,$2::jsonb,\'confidential\',100,100000,true,$3) ' +
    'ON CONFLICT(site_id) DO UPDATE SET enabled=true,allow_external_content=false,allowed_providers=EXCLUDED.allowed_providers,' +
    'max_data_classification=\'confidential\',daily_request_limit=100,daily_input_chars_limit=100000,' +
    'require_human_review=true,updated_by=EXCLUDED.updated_by,updated_at=now()',
    [siteId, JSON.stringify(['mock']), fullActor.id],
  );

  const savePage = (title, text, authorId) => store.saveDraft({
    siteId,
    title,
    slug: 'ai-context-' + randomUUID().slice(0, 12),
    locale: 'en',
    contentType: 'page',
    document: {
      schemaVersion: 1,
      documentType: 'page',
      children: [{ type: 'widget.text', props: { text }, children: [] }],
    },
    authorId,
    note: 'F1.96 saved-page AI context authorization regression fixture',
  });
  const fullPage = await savePage('Shared launch strategy', 'Confidential shared launch schedule.', otherAuthor.id);
  const ownPage = await savePage('Personal draft notes', 'Confidential personal draft notes.', ownActor.id);

  const fullSession = await identity.login({ email: fullActor.email, password, ip: '127.0.0.1', userAgent: 'f1-96-full-reader' });
  const ownSession = await identity.login({ email: ownActor.email, password, ip: '127.0.0.1', userAgent: 'f1-96-own-reader' });
  assert.equal(fullSession.mfaRequired, false);
  assert.equal(ownSession.mfaRequired, false);

  server = createApiServer({
    env,
    pool,
    contentStore: store,
    identityService: apiIdentity,
    aiService,
    aiTaskStore,
    logger: { error() {} },
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  const fullHeaders = {
    authorization: 'Bearer ' + fullSession.token,
    'x-virgoscorpio-hub-site-id': siteId,
    'content-type': 'application/json',
  };
  const ownHeaders = {
    authorization: 'Bearer ' + ownSession.token,
    'x-virgoscorpio-hub-site-id': siteId,
    'content-type': 'application/json',
  };
  const postBody = pageId => JSON.stringify({
    siteId,
    prompt: 'Prepare a private page draft from the selected source.',
    contextContentIds: [pageId],
    dataClassification: 'public',
  });
  const requestInit = pageId => ({ method: 'POST', body: postBody(pageId) });

  const verifyRead = async ({ name, pageId, requestHeaders, userId, roleId, capability, expectedContext }) => {
    await t.test(name, async () => {
      const positive = await fetch(base + '/api/v1/ai/page-draft', {
        ...requestInit(pageId),
        headers: requestHeaders,
      });
      assert.equal(positive.status, 200);
      const positivePayload = await positive.json();
      assert.equal(positivePayload.status, 'draft-proposal');
      assert.equal(modelCalls.length, verifyRead.modelCallCount + 1);
      assert.match(modelCalls.at(-1).siteContext, new RegExp(expectedContext));

      await assertCapabilityRevocationBlocksRead({
        pool,
        base,
        siteId,
        userId,
        roleId,
        headers: requestHeaders,
        path: '/api/v1/ai/page-draft',
        capability,
        responseField: 'status',
        requestInit: requestInit(pageId),
        setAuthorizeSiteInterceptor: interceptor => { authorizeSiteInterceptor = interceptor; },
      });
      assert.equal(modelCalls.length, verifyRead.modelCallCount + 1, 'a revoked reader must not send page context to the AI provider');
      verifyRead.modelCallCount += 1;
    });
  };
  verifyRead.modelCallCount = 0;

  await verifyRead({
    name: 'saved-page AI context blocks content:read revocation before model invocation',
    pageId: fullPage.id,
    requestHeaders: fullHeaders,
    userId: fullActor.id,
    roleId: fullRoleId,
    capability: 'content:read',
    expectedContext: 'Confidential shared launch schedule',
  });
  await verifyRead({
    name: 'saved-page AI context blocks content:read:own revocation before model invocation',
    pageId: ownPage.id,
    requestHeaders: ownHeaders,
    userId: ownActor.id,
    roleId: ownRoleId,
    capability: 'content:read:own',
    expectedContext: 'Confidential personal draft notes',
  });
});
