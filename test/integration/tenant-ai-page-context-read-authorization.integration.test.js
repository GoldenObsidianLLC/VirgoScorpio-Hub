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

test('tenant authorization characterization: saved-page AI context can outlive content:read revocation', {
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

  const roleResult = await pool.query(
    'INSERT INTO roles(slug,label,capabilities) VALUES($1,$2,$3::jsonb) RETURNING id',
    [
      'tenant-ai-context-' + randomUUID().slice(0, 12),
      'Tenant AI Context Reader',
      JSON.stringify(['ai:use', 'content:read'])
    ]
  );
  const roleId = roleResult.rows[0].id;
  roleIds.push(roleId);

  const password = 'Tenant-AI-Context-Password-2026';
  const userResult = await pool.query(
    "INSERT INTO users(email,display_name,password_hash,status) VALUES($1,$2,$3,'active') RETURNING id,email",
    [
      'tenant-ai-context-' + randomUUID() + '@example.test',
      'Tenant AI Context Reader',
      await hashPassword(password)
    ]
  );
  const user = userResult.rows[0];
  userIds.push(user.id);

  await pool.query(
    'INSERT INTO site_memberships(site_id,user_id,role_id) VALUES($1,$2,$3)',
    [siteId, user.id, roleId]
  );

  await pool.query(
    `INSERT INTO site_ai_policies(
       site_id,enabled,allow_external_content,allowed_providers,
       max_data_classification,daily_request_limit,daily_input_chars_limit,
       require_human_review,updated_by
     ) VALUES($1,true,false,'["mock"]'::jsonb,'confidential',100,500000,true,$2)`,
    [siteId, user.id]
  );

  const marker = 'f1-99-confidential-page-context-' + randomUUID();
  const page = await store.saveDraft({
    siteId,
    title: 'F1.99 saved page authorization fixture',
    slug: 'f1-99-context-' + randomUUID().slice(0, 12),
    locale: 'en',
    contentType: 'page',
    authorId: user.id,
    document: {
      schemaVersion: 1,
      title: 'F1.99 saved page authorization fixture',
      children: [{
        id: randomUUID(),
        type: 'paragraph',
        props: { text: marker },
        children: []
      }]
    },
    note: 'F1.99 pre-fix content:read revocation characterization'
  });

  const session = await identity.login({
    email: user.email,
    password,
    ip: '127.0.0.1',
    userAgent: 'f1-99-ai-context-revocation'
  });
  assert.equal(session.mfaRequired, false);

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
    contentStore: store,
    identityService: apiIdentity,
    aiService,
    logger: { error() {} }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });

  const base = 'http://127.0.0.1:' + server.address().port;
  const headers = {
    authorization: 'Bearer ' + session.token,
    'x-virgoscorpio-hub-site-id': siteId,
    'content-type': 'application/json'
  };

  let contentReadChecks = 0;
  let authorizedContextReadObservedResolve;
  let resumeContextRead;
  let requestOutcome = null;
  let revocationOpen = false;
  const authorizedContextReadObserved = new Promise(resolve => {
    authorizedContextReadObservedResolve = resolve;
  });
  const contextReadBarrier = new Promise(resolve => {
    resumeContextRead = resolve;
  });
  const revocationClient = await pool.connect();
  let requestPromise;

  authorizeSiteInterceptor = async (args, allowed) => {
    if (args[0] === user.id && args[1] === siteId && args[2] === 'content:read') {
      contentReadChecks += 1;
      // The first content:read check is siteIdFor's membership guard. Pause the
      // second, definitive saved-page context check after its real DB result.
      if (contentReadChecks === 2 && allowed) {
        authorizedContextReadObservedResolve();
        await contextReadBarrier;
      }
    }
  };

  try {
    requestPromise = fetch(base + '/api/v1/ai/page-draft', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        siteId,
        prompt: 'Draft a summary of the selected page.',
        contextContentIds: [page.id]
      })
    }).then(async response => ({
      status: response.status,
      payload: await response.json()
    }));

    const authorizationObserved = await Promise.race([
      authorizedContextReadObserved.then(() => true),
      new Promise(resolve => setTimeout(() => resolve(false), 5000))
    ]);
    assert.equal(authorizationObserved, true, 'saved-page content:read authorization must be observed before revocation');

    await revocationClient.query('BEGIN');
    revocationOpen = true;
    await revocationClient.query('SELECT id FROM sites WHERE id=$1 FOR UPDATE', [siteId]);
    await revocationClient.query('SELECT id FROM roles WHERE id=$1 FOR UPDATE', [roleId]);
    await revocationClient.query(
      "UPDATE roles SET capabilities=capabilities-'content:read' WHERE id=$1",
      [roleId]
    );
    await revocationClient.query('COMMIT');
    revocationOpen = false;

    // The saved-page fetch is allowed to continue only after content:read has
    // been removed and committed. ai:use intentionally remains granted.
    resumeContextRead();
    requestOutcome = await requestPromise;

    assert.equal(requestOutcome.status, 200, 'ai:use remains active so pre-fix route generation completes');
    assert.equal(providerCalls.length, 1, 'the provider is invoked despite the content:read revocation');
    assert.ok(
      providerCalls[0].siteContext.includes(marker),
      'the provider receives saved confidential page text after content:read has been revoked'
    );

    const revokedRole = await pool.query('SELECT capabilities FROM roles WHERE id=$1', [roleId]);
    assert.equal(revokedRole.rows[0].capabilities.includes('ai:use'), true);
    assert.equal(revokedRole.rows[0].capabilities.includes('content:read'), false);
  } finally {
    resumeContextRead();
    authorizeSiteInterceptor = null;
    if (revocationOpen) await revocationClient.query('ROLLBACK').catch(() => {});
    if (requestPromise && !requestOutcome) await requestPromise.catch(() => null);
    revocationClient.release();
  }
});
