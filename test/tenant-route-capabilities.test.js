'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createApiServer } = require('../apps/api/src/server');

const SITE_A = '11111111-1111-4111-8111-111111111111';
const USER_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const SESSION_A = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

test('site-addressed route families deny a member without the required capability before data access', async t => {
  const authorizationCalls = [];
  const protectedDataAccess = [];
  const identity = {
    async authenticate(token) {
      assert.equal(token, 'site-a-member-session');
      return {
        mode: 'session',
        sessionToken: token,
        sessionId: SESSION_A,
        expiresAt: new Date(Date.now() + 60_000),
        user: { id: USER_A, email: 'site-a-member@example.test', displayName: 'Site A Member', status: 'active' },
        memberships: [{ siteId: SITE_A }]
      };
    },
    async authorizeSite(userId, siteId, capability) {
      authorizationCalls.push({ userId, siteId, capability });
      return false;
    },
    async isSessionActive() { return true; }
  };
  const pool = {
    async query(sql, params) {
      // The request firewall loads its shared rules before route authorization.
      // Allow that single, global policy read; deny access to all tenant data.
      if (sql.includes('FROM firewall_rules WHERE enabled=true')) return { rows: [] };
      protectedDataAccess.push({ kind: 'query', sql, params });
      throw new Error('Tenant data access must not occur before site capability authorization.');
    },
    async connect(...args) {
      protectedDataAccess.push({ kind: 'connect', args });
      throw new Error('Tenant data transaction must not occur before site capability authorization.');
    },
    async end() {}
  };
  const server = createApiServer({
    env: {
      NODE_ENV: 'test',
      AI_PROVIDER: 'mock',
      RATE_LIMIT_MAX_REQUESTS: '200'
    },
    pool,
    identityService: identity,
    contentStore: {
      async getById() { throw new Error('Content access must not occur before authorization.'); }
    },
    logger: { error() {} }
  });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await server.virgoScorpioHub.close();
  });

  const base = 'http://127.0.0.1:' + server.address().port;
  // Prime the five-second shared firewall cache so only the required global
  // policy read occurs before the first route-specific authorization check.
  const health = await fetch(base + '/health');
  assert.equal(health.status, 200);

  const routes = [
    { method: 'GET', path: '/api/v1/sites/' + SITE_A + '/design-system', capability: 'content:read' },
    { method: 'GET', path: '/api/v1/sites/' + SITE_A + '/reusable-components', capability: 'content:read' },
    { method: 'POST', path: '/api/v1/sites/' + SITE_A + '/reusable-components', capability: 'content:edit', body: { document: {} } },
    { method: 'PUT', path: '/api/v1/sites/' + SITE_A + '/reusable-components/cccccccc-cccc-4ccc-8ccc-cccccccccccc', capability: 'content:edit', body: { document: {} } },
    { method: 'DELETE', path: '/api/v1/sites/' + SITE_A + '/reusable-components/cccccccc-cccc-4ccc-8ccc-cccccccccccc', capability: 'content:edit' },
    { method: 'GET', path: '/api/v1/sites/' + SITE_A + '/templates', capability: 'content:read' },
    { method: 'GET', path: '/api/v1/sites/' + SITE_A + '/terms', capability: 'content:read' },
    { method: 'GET', path: '/api/v1/sites/' + SITE_A + '/relationships', capability: 'content:read' },
    { method: 'GET', path: '/api/v1/sites/' + SITE_A + '/menus', capability: 'content:read' },
    { method: 'GET', path: '/api/v1/sites/' + SITE_A + '/ai-policy', capability: 'site:manage' },
    { method: 'GET', path: '/api/v1/sites/' + SITE_A + '/members', capability: 'site:manage' },
    { method: 'GET', path: '/api/v1/sites/' + SITE_A + '/library/items', capability: 'library:manage' },
    { method: 'GET', path: '/api/v1/sites/' + SITE_A + '/products', capability: 'commerce:read' },
    { method: 'GET', path: '/api/v1/sites/' + SITE_A + '/commerce/orders', capability: 'commerce:read' },
    { method: 'GET', path: '/api/v1/sites/' + SITE_A + '/memberships', capability: 'memberships:manage' },
    { method: 'GET', path: '/api/v1/sites/' + SITE_A + '/community/groups/cccccccc-cccc-4ccc-8ccc-cccccccccccc/members', capability: 'community:moderate' },
    { method: 'GET', path: '/api/v1/sites/' + SITE_A + '/security/firewall-rules', capability: 'security:manage' },
    { method: 'GET', path: '/api/v1/sites/' + SITE_A + '/cloud/connections', capability: 'cloud:manage' },
    { method: 'GET', path: '/api/v1/sites/' + SITE_A + '/mega-menus', capability: 'content:read' }
  ];

  for (const route of routes) {
    await t.test(route.path, async () => {
      const beforeAuthorization = authorizationCalls.length;
      const beforeDataAccess = protectedDataAccess.length;
      const response = await fetch(base + route.path, {
        method: route.method,
        headers: {
          authorization: 'Bearer site-a-member-session',
          ...(route.body ? { 'content-type': 'application/json' } : {})
        },
        ...(route.body ? { body: JSON.stringify(route.body) } : {})
      });
      const payload = await response.json();

      assert.equal(response.status, 403, 'missing route capability must be denied');
      assert.equal(payload.code, 'ERR_VIRGOSCORPIO_HUB_FORBIDDEN');
      assert.ok(
        authorizationCalls.slice(beforeAuthorization).some(call =>
          call.userId === USER_A && call.siteId === SITE_A && call.capability === route.capability
        ),
        'the route must check the expected capability for the path site'
      );
      assert.equal(protectedDataAccess.length, beforeDataAccess, 'denied route must not query or connect to tenant data stores');
    });
  }
});


test('community group member listing is reachable only with the site moderation capability', async t => {
  const GROUP_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const authorizationCalls = [];
  const dataQueries = [];
  const transactionQueries = [];
  const identity = {
    async authenticate(token) {
      assert.equal(token, 'site-a-moderator-session');
      return {
        mode: 'session',
        sessionToken: token,
        sessionId: SESSION_A,
        expiresAt: new Date(Date.now() + 60_000),
        user: { id: USER_A, email: 'site-a-moderator@example.test', displayName: 'Site A Moderator', status: 'active' },
        memberships: [{ siteId: SITE_A }]
      };
    },
    async authorizeSite(userId, siteId, capability) {
      authorizationCalls.push({ userId, siteId, capability });
      return userId === USER_A && siteId === SITE_A &&
        ['content:read', 'community:moderate'].includes(capability);
    }
  };
  const expectedMembers = [{
    id: USER_A,
    display_name: 'Site A Moderator',
    email: 'site-a-moderator@example.test',
    role: 'moderator',
    status: 'active'
  }];
  const pool = {
    async query(sql) {
      if (sql.includes('FROM firewall_rules WHERE enabled=true')) return { rows: [] };
      throw new Error('Unexpected pool-level query: ' + sql);
    },
    async connect() {
      return {
        async query(sql, params) {
          transactionQueries.push({ sql, params });
          if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql.trim().toUpperCase())) return { rows: [] };
          if (sql.includes('SELECT id FROM sites WHERE id=$1 FOR KEY SHARE')) {
            assert.deepEqual(params, [SITE_A], 'site authorization lock must use the route site');
            return { rows: [{ id: SITE_A }] };
          }
          if (sql.includes('SELECT r.capabilities FROM users u')) {
            assert.deepEqual(params, [SITE_A, USER_A, 'active'], 'current role lookup must bind site, actor, and active status');
            return { rows: [{ capabilities: ['content:read', 'community:moderate'] }] };
          }
          if (sql.includes('FROM social_group_memberships gm JOIN users u')) {
            dataQueries.push({ sql, params });
            assert.deepEqual(params, [SITE_A, GROUP_ID], 'member listing query must be constrained by both site and group');
            return { rows: expectedMembers };
          }
          throw new Error('Unexpected transaction query: ' + sql);
        },
        release() {}
      };
    },
    async end() {}
  };
  const server = createApiServer({
    env: {
      NODE_ENV: 'test',
      AI_PROVIDER: 'mock',
      RATE_LIMIT_MAX_REQUESTS: '100'
    },
    pool,
    identityService: identity,
    logger: { error() {} }
  });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await server.virgoScorpioHub.close();
  });

  const base = 'http://127.0.0.1:' + server.address().port;
  assert.equal((await fetch(base + '/health')).status, 200);
  const response = await fetch(base + '/api/v1/sites/' + SITE_A + '/community/groups/' + GROUP_ID + '/members', {
    headers: { authorization: 'Bearer site-a-moderator-session' }
  });
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).members, expectedMembers);
  assert.ok(authorizationCalls.some(call => call.siteId === SITE_A && call.capability === 'community:moderate'));
  assert.equal(dataQueries.length, 1);
  const capabilityQueryIndex = transactionQueries.findIndex(query => query.sql.includes('SELECT r.capabilities FROM users u'));
  const memberQueryIndex = transactionQueries.findIndex(query => query.sql.includes('FROM social_group_memberships gm JOIN users u'));
  assert.ok(capabilityQueryIndex >= 0 && capabilityQueryIndex < memberQueryIndex, 'the current site capability must be locked before member details are selected');
});

test('community friendship listing revalidates active site membership in the read transaction', async t => {
  const TARGET_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  const authorizationCalls = [];
  const transactionQueries = [];
  const dataQueries = [];
  const identity = {
    async authenticate(token) {
      assert.equal(token, 'site-a-friend-session');
      return {
        mode: 'session',
        sessionToken: token,
        sessionId: SESSION_A,
        expiresAt: new Date(Date.now() + 60_000),
        user: { id: USER_A, email: 'site-a-friend@example.test', displayName: 'Site A Friend', status: 'active' },
        memberships: [{ siteId: SITE_A }]
      };
    },
    async authorizeSite(userId, siteId, capability) {
      authorizationCalls.push({ userId, siteId, capability });
      return userId === USER_A && siteId === SITE_A && capability === 'content:read';
    }
  };
  const expectedFriendships = [{
    requester_id: USER_A,
    addressee_id: TARGET_ID,
    status: 'accepted',
    created_at: '2026-11-27T12:00:00.000Z',
    requester_name: 'Site A Friend',
    addressee_name: 'Site A Friend Target'
  }];
  const pool = {
    async query(sql) {
      if (sql.includes('FROM firewall_rules WHERE enabled=true')) return { rows: [] };
      throw new Error('Friendship data must use the authorization transaction: ' + sql);
    },
    async connect() {
      return {
        async query(sql, params) {
          transactionQueries.push({ sql, params });
          if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql.trim().toUpperCase())) return { rows: [] };
          if (sql.includes('SELECT id FROM sites WHERE id=$1 FOR KEY SHARE')) {
            assert.deepEqual(params, [SITE_A], 'site authorization lock must use the route site');
            return { rows: [{ id: SITE_A }] };
          }
          if (sql.includes('SELECT r.capabilities FROM users u JOIN site_memberships m')) {
            assert.deepEqual(params, [SITE_A, USER_A, 'active'], 'membership revalidation must bind site, actor and active status');
            return { rows: [{ capabilities: ['content:read'] }] };
          }
          if (sql.includes('FROM social_friendships f JOIN users u1 ON u1.id=f.requester_id')) {
            dataQueries.push({ sql, params });
            assert.deepEqual(params, [SITE_A, USER_A], 'friendship listing must remain bounded by site and authenticated actor');
            return { rows: expectedFriendships };
          }
          throw new Error('Unexpected friendship transaction query: ' + sql);
        },
        release() {}
      };
    },
    async end() {}
  };
  const server = createApiServer({
    env: { NODE_ENV: 'test', AI_PROVIDER: 'mock', RATE_LIMIT_MAX_REQUESTS: '100' },
    pool,
    identityService: identity,
    logger: { error() {} }
  });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await server.virgoScorpioHub.close();
  });

  const base = 'http://127.0.0.1:' + server.address().port;
  assert.equal((await fetch(base + '/health')).status, 200);
  const response = await fetch(base + '/api/v1/sites/' + SITE_A + '/community/friends', {
    headers: { authorization: 'Bearer site-a-friend-session' }
  });
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).friendships, expectedFriendships);
  assert.ok(authorizationCalls.some(call => call.userId === USER_A && call.siteId === SITE_A && call.capability === 'content:read'));
  assert.equal(dataQueries.length, 1);
  const siteLockIndex = transactionQueries.findIndex(query => query.sql.includes('SELECT id FROM sites WHERE id=$1 FOR KEY SHARE'));
  const membershipIndex = transactionQueries.findIndex(query => query.sql.includes('SELECT r.capabilities FROM users u JOIN site_memberships m'));
  const friendshipIndex = transactionQueries.findIndex(query => query.sql.includes('FROM social_friendships f JOIN users u1 ON u1.id=f.requester_id'));
  assert.ok(siteLockIndex >= 0 && siteLockIndex < membershipIndex && membershipIndex < friendshipIndex, 'site and membership locks must precede the friendship detail read');
});

test('community notification listing revalidates active site membership before reading inbox data', async t => {
  const authorizationCalls = [];
  const transactionQueries = [];
  const dataQueries = [];
  const identity = {
    async authenticate(token) {
      assert.equal(token, 'site-a-notification-session');
      return {
        mode: 'session',
        sessionToken: token,
        sessionId: SESSION_A,
        expiresAt: new Date(Date.now() + 60_000),
        user: { id: USER_A, email: 'site-a-notification@example.test', displayName: 'Site A Notification User', status: 'active' },
        memberships: [{ siteId: SITE_A }]
      };
    },
    async authorizeSite(userId, siteId, capability) {
      authorizationCalls.push({ userId, siteId, capability });
      return userId === USER_A && siteId === SITE_A && capability === 'content:read';
    }
  };
  const expectedNotifications = [{
    id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
    notification_type: 'community.message.new',
    payload: { messageId: 'ffffffff-ffff-4fff-8fff-ffffffffffff' },
    read_at: null,
    created_at: '2026-11-27T12:00:00.000Z'
  }];
  const pool = {
    async query(sql) {
      if (sql.includes('FROM firewall_rules WHERE enabled=true')) return { rows: [] };
      throw new Error('Notification data must use the membership-authorization transaction: ' + sql);
    },
    async connect() {
      return {
        async query(sql, params) {
          transactionQueries.push({ sql, params });
          if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql.trim().toUpperCase())) return { rows: [] };
          if (sql.includes('SELECT id FROM sites WHERE id=$1 FOR KEY SHARE')) {
            assert.deepEqual(params, [SITE_A], 'site lock must be bound to the route site');
            return { rows: [{ id: SITE_A }] };
          }
          if (sql.includes('SELECT r.capabilities FROM users u JOIN site_memberships m')) {
            assert.deepEqual(params, [SITE_A, USER_A, 'active'], 'membership validation must bind site, actor and active status');
            return { rows: [{ capabilities: ['content:read'] }] };
          }
          if (sql.includes('FROM social_notifications') && sql.includes('ORDER BY created_at DESC LIMIT $3')) {
            dataQueries.push({ sql, params });
            assert.deepEqual(params, [SITE_A, USER_A, 25], 'notification list must remain scoped to site, recipient and requested limit');
            return { rows: expectedNotifications };
          }
          if (sql.includes('SELECT count(*)::int AS count FROM social_notifications') && sql.includes('read_at IS NULL')) {
            dataQueries.push({ sql, params });
            assert.deepEqual(params, [SITE_A, USER_A], 'unread count must remain scoped to site and recipient');
            return { rows: [{ count: 1 }] };
          }
          throw new Error('Unexpected notification transaction query: ' + sql);
        },
        release() {}
      };
    },
    async end() {}
  };
  const server = createApiServer({
    env: { NODE_ENV: 'test', AI_PROVIDER: 'mock', RATE_LIMIT_MAX_REQUESTS: '100' },
    pool,
    identityService: identity,
    logger: { error() {} }
  });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await server.virgoScorpioHub.close();
  });

  const base = 'http://127.0.0.1:' + server.address().port;
  assert.equal((await fetch(base + '/health')).status, 200);
  const response = await fetch(base + '/api/v1/sites/' + SITE_A + '/community/notifications?limit=25', {
    headers: { authorization: 'Bearer site-a-notification-session' }
  });
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.deepEqual(payload.notifications, expectedNotifications);
  assert.equal(payload.unreadCount, 1);
  assert.ok(authorizationCalls.some(call => call.userId === USER_A && call.siteId === SITE_A && call.capability === 'content:read'));
  assert.equal(dataQueries.length, 2, 'notification rows and unread count must both be read in the same transaction');

  const siteLockIndex = transactionQueries.findIndex(query => query.sql.includes('SELECT id FROM sites WHERE id=$1 FOR KEY SHARE'));
  const membershipIndex = transactionQueries.findIndex(query => query.sql.includes('SELECT r.capabilities FROM users u JOIN site_memberships m'));
  const listIndex = transactionQueries.findIndex(query => query.sql.includes('FROM social_notifications') && query.sql.includes('ORDER BY created_at DESC LIMIT $3'));
  const unreadIndex = transactionQueries.findIndex(query => query.sql.includes('SELECT count(*)::int AS count FROM social_notifications'));
  assert.ok(
    siteLockIndex >= 0 && siteLockIndex < membershipIndex && membershipIndex < listIndex && listIndex < unreadIndex,
    'site and current membership locks must precede both inbox reads',
  );
});

test('community block listing revalidates active site membership before reading blocked-user details', async t => {
  const authorizationCalls = [];
  const transactionQueries = [];
  let blockDataQueries = 0;
  const identity = {
    async authenticate(token) {
      assert.equal(token, 'site-a-block-session');
      return {
        mode: 'session',
        sessionToken: token,
        sessionId: SESSION_A,
        expiresAt: new Date(Date.now() + 60_000),
        user: { id: USER_A, email: 'site-a-block@example.test', displayName: 'Site A Blocker', status: 'active' },
        memberships: [{ siteId: SITE_A }]
      };
    },
    async authorizeSite(userId, siteId, capability) {
      authorizationCalls.push({ userId, siteId, capability });
      return userId === USER_A && siteId === SITE_A && capability === 'content:read';
    },
    async isSessionActive() { return true; }
  };
  const expectedBlocks = [{
    user_id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    display_name: 'Site A Block Target',
    reason: 'Block list reason',
    created_at: '2026-11-27T12:00:00.000Z'
  }];
  const pool = {
    async query(sql) {
      if (sql.includes('FROM firewall_rules WHERE enabled=true')) return { rows: [] };
      throw new Error('Block-list data must use the membership-authorization transaction: ' + sql);
    },
    async connect() {
      return {
        async query(sql, params) {
          transactionQueries.push({ sql, params });
          if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql.trim().toUpperCase())) return { rows: [] };
          if (sql.includes('SELECT id FROM sites WHERE id=$1 FOR KEY SHARE')) {
            assert.deepEqual(params, [SITE_A], 'site lock must be bound to the route site');
            return { rows: [{ id: SITE_A }] };
          }
          if (sql.includes('SELECT r.capabilities FROM users u JOIN site_memberships m')) {
            assert.deepEqual(params, [SITE_A, USER_A, 'active'], 'membership validation must bind site, actor and active status');
            return { rows: [{ capabilities: ['content:read'] }] };
          }
          if (sql.includes('FROM social_blocks b JOIN users u ON u.id=b.blocked_id')) {
            blockDataQueries += 1;
            assert.deepEqual(params, [SITE_A, USER_A], 'block listing must remain scoped to site and authenticated blocker');
            return { rows: expectedBlocks };
          }
          throw new Error('Unexpected block-list transaction query: ' + sql);
        },
        release() {}
      };
    },
    async end() {}
  };
  const server = createApiServer({
    env: { NODE_ENV: 'test', AI_PROVIDER: 'mock', RATE_LIMIT_MAX_REQUESTS: '100' },
    pool,
    identityService: identity,
    logger: { error() {} }
  });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await server.virgoScorpioHub.close();
  });

  const base = 'http://127.0.0.1:' + server.address().port;
  assert.equal((await fetch(base + '/health')).status, 200);
  const response = await fetch(base + '/api/v1/sites/' + SITE_A + '/community/blocks', {
    headers: { authorization: 'Bearer site-a-block-session' }
  });
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.deepEqual(payload.blocks, expectedBlocks);
  assert.ok(authorizationCalls.some(call => call.userId === USER_A && call.siteId === SITE_A && call.capability === 'content:read'));
  assert.equal(blockDataQueries, 1, 'the block list must be read once after transaction-time membership validation');

  const siteLockIndex = transactionQueries.findIndex(query => query.sql.includes('SELECT id FROM sites WHERE id=$1 FOR KEY SHARE'));
  const membershipIndex = transactionQueries.findIndex(query => query.sql.includes('SELECT r.capabilities FROM users u JOIN site_memberships m'));
  const blockListIndex = transactionQueries.findIndex(query => query.sql.includes('FROM social_blocks b JOIN users u ON u.id=b.blocked_id'));
  assert.ok(
    siteLockIndex >= 0 && siteLockIndex < membershipIndex && membershipIndex < blockListIndex,
    'site and current membership locks must precede the block-detail SELECT',
  );
});

test('community profile listing revalidates active site membership before reading profile fields', async t => {
  const authorizationCalls = [];
  const transactionQueries = [];
  let profileRows = [{
    display_name: 'Site A Profile',
    bio: 'Private profile biography',
    avatar_asset_id: null,
    website_url: 'https://site-a-profile.example.test',
    visibility: 'members',
    metadata: { source: 'route-unit-test' },
    version: 3,
    updated_at: '2026-11-27T12:00:00.000Z'
  }];
  let profileQueryCount = 0;
  const identity = {
    async authenticate(token) {
      assert.equal(token, 'site-a-profile-session');
      return {
        mode: 'session',
        sessionToken: token,
        sessionId: SESSION_A,
        expiresAt: new Date(Date.now() + 60_000),
        user: { id: USER_A, email: 'site-a-profile@example.test', displayName: 'Site A Profile User', status: 'active' },
        memberships: [{ siteId: SITE_A }]
      };
    },
    async authorizeSite(userId, siteId, capability) {
      authorizationCalls.push({ userId, siteId, capability });
      return userId === USER_A && siteId === SITE_A && capability === 'content:read';
    },
    async isSessionActive() { return true; }
  };
  const expectedProfile = profileRows[0];
  const pool = {
    async query(sql) {
      if (sql.includes('FROM firewall_rules WHERE enabled=true')) return { rows: [] };
      throw new Error('Profile data must use the membership-authorization transaction: ' + sql);
    },
    async connect() {
      return {
        async query(sql, params) {
          transactionQueries.push({ sql, params });
          if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql.trim().toUpperCase())) return { rows: [] };
          if (sql.includes('SELECT id FROM sites WHERE id=$1 FOR KEY SHARE')) {
            assert.deepEqual(params, [SITE_A], 'site lock must be bound to the route site');
            return { rows: [{ id: SITE_A }] };
          }
          if (sql.includes('SELECT r.capabilities FROM users u JOIN site_memberships m')) {
            assert.deepEqual(params, [SITE_A, USER_A, 'active'], 'membership validation must bind site, actor and active status');
            return { rows: [{ capabilities: ['content:read'] }] };
          }
          if (sql.includes('FROM social_profiles WHERE site_id=$1 AND user_id=$2')) {
            profileQueryCount += 1;
            assert.deepEqual(params, [SITE_A, USER_A], 'profile query must remain constrained by site and authenticated actor');
            return { rows: profileRows };
          }
          throw new Error('Unexpected profile transaction query: ' + sql);
        },
        release() {}
      };
    },
    async end() {}
  };
  const server = createApiServer({
    env: { NODE_ENV: 'test', AI_PROVIDER: 'mock', RATE_LIMIT_MAX_REQUESTS: '100' },
    pool,
    identityService: identity,
    logger: { error() {} }
  });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await server.virgoScorpioHub.close();
  });

  const base = 'http://127.0.0.1:' + server.address().port;
  assert.equal((await fetch(base + '/health')).status, 200);
  const headers = { authorization: 'Bearer site-a-profile-session' };
  const response = await fetch(base + '/api/v1/sites/' + SITE_A + '/community/profile', { headers });
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).profile, expectedProfile);
  assert.ok(authorizationCalls.some(call => call.userId === USER_A && call.siteId === SITE_A && call.capability === 'content:read'));

  const firstRead = transactionQueries.slice();
  const siteLockIndex = firstRead.findIndex(query => query.sql.includes('SELECT id FROM sites WHERE id=$1 FOR KEY SHARE'));
  const membershipIndex = firstRead.findIndex(query => query.sql.includes('SELECT r.capabilities FROM users u JOIN site_memberships m'));
  const profileIndex = firstRead.findIndex(query => query.sql.includes('FROM social_profiles WHERE site_id=$1 AND user_id=$2'));
  assert.ok(
    siteLockIndex >= 0 && siteLockIndex < membershipIndex && membershipIndex < profileIndex,
    'site and current membership locks must precede the profile-detail SELECT',
  );

  profileRows = [];
  const absentResponse = await fetch(base + '/api/v1/sites/' + SITE_A + '/community/profile', { headers });
  assert.equal(absentResponse.status, 200);
  assert.equal((await absentResponse.json()).profile, null, 'an active member without a saved profile must still receive profile:null');
  assert.equal(profileQueryCount, 2, 'each profile read must execute its SELECT once within the transaction');
});

test('document version reads revalidate content:read in the same transaction as version metadata', async t => {
  const CONTENT_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  const DOCUMENT_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
  const authorizationCalls = [];
  const transactionQueries = [];
  let contentRows = [{
    id: CONTENT_ID,
    site_id: SITE_A,
    content_type: 'page',
    slug: 'document-version-control',
    locale: 'en',
    title: 'Document Version Control',
    status: 'draft',
    schema_version: 2,
    version: 4,
    body: { documentId: DOCUMENT_ID },
    published_at: null,
    updated_at: '2026-11-27T12:00:00.000Z'
  }];
  let revisionQueryCount = 0;
  const identity = {
    async authenticate(token) {
      assert.equal(token, 'site-a-version-session');
      return {
        mode: 'session',
        sessionToken: token,
        sessionId: SESSION_A,
        expiresAt: new Date(Date.now() + 60_000),
        user: { id: USER_A, email: 'site-a-version@example.test', displayName: 'Site A Version Reader', status: 'active' },
        memberships: [{ siteId: SITE_A }]
      };
    },
    async authorizeSite(userId, siteId, capability) {
      authorizationCalls.push({ userId, siteId, capability });
      return userId === USER_A && siteId === SITE_A && capability === 'content:read';
    },
    async isSessionActive() { return true; }
  };
  const pool = {
    async query(sql) {
      if (sql.includes('FROM firewall_rules WHERE enabled=true')) return { rows: [] };
      throw new Error('Document-version metadata must use the authorization transaction: ' + sql);
    },
    async connect() {
      return {
        async query(sql, params) {
          transactionQueries.push({ sql, params });
          if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql.trim().toUpperCase())) return { rows: [] };
          if (sql.includes('SELECT id FROM sites WHERE id=$1 FOR KEY SHARE')) {
            assert.deepEqual(params, [SITE_A], 'site lock must be bound to the route site');
            return { rows: [{ id: SITE_A }] };
          }
          if (sql.includes('SELECT r.capabilities FROM users u JOIN site_memberships m')) {
            assert.deepEqual(params, [SITE_A, USER_A, 'active'], 'role capability lookup must bind site, actor and active status');
            return { rows: [{ capabilities: ['content:read'] }] };
          }
          if (sql.includes('FROM content_items WHERE site_id=$1 AND id=$2 AND deleted_at IS NULL')) {
            assert.deepEqual(params, [SITE_A, CONTENT_ID], 'version metadata must remain scoped to site and requested content');
            return { rows: contentRows };
          }
          if (sql.includes('FROM content_revisions WHERE content_id=$1')) {
            revisionQueryCount += 1;
            assert.deepEqual(params, [CONTENT_ID], 'revision history must remain scoped to the selected content item');
            return { rows: [{ count: 2, latest_version: 4 }] };
          }
          throw new Error('Unexpected document-version transaction query: ' + sql);
        },
        release() {}
      };
    },
    async end() {}
  };
  const server = createApiServer({
    env: { NODE_ENV: 'test', AI_PROVIDER: 'mock', RATE_LIMIT_MAX_REQUESTS: '100' },
    pool,
    identityService: identity,
    logger: { error() {} }
  });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await server.virgoScorpioHub.close();
  });

  const base = 'http://127.0.0.1:' + server.address().port;
  assert.equal((await fetch(base + '/health')).status, 200);
  const headers = { authorization: 'Bearer site-a-version-session' };
  const route = base + '/api/v1/sites/' + SITE_A + '/content/' + CONTENT_ID + '/version';
  const response = await fetch(route, { headers });
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.contentId, CONTENT_ID);
  assert.equal(payload.documentId, DOCUMENT_ID);
  assert.equal(payload.version, 4);
  assert.equal(payload.schemaVersion, 2);
  assert.equal(payload.status, 'draft');
  assert.equal(payload.revisionCount, 2);
  assert.equal(payload.latestRevisionVersion, 4);
  assert.ok(authorizationCalls.filter(call =>
    call.userId === USER_A && call.siteId === SITE_A && call.capability === 'content:read'
  ).length >= 2, 'request-time site membership and route capability preflights must remain intact');

  const firstRead = transactionQueries.slice();
  const siteLockIndex = firstRead.findIndex(query => query.sql.includes('SELECT id FROM sites WHERE id=$1 FOR KEY SHARE'));
  const membershipIndex = firstRead.findIndex(query => query.sql.includes('SELECT r.capabilities FROM users u JOIN site_memberships m'));
  const contentIndex = firstRead.findIndex(query => query.sql.includes('FROM content_items WHERE site_id=$1 AND id=$2 AND deleted_at IS NULL'));
  const revisionIndex = firstRead.findIndex(query => query.sql.includes('FROM content_revisions WHERE content_id=$1'));
  assert.ok(
    siteLockIndex >= 0 && siteLockIndex < membershipIndex && membershipIndex < contentIndex && contentIndex < revisionIndex,
    'site and current role capability locks must precede both document-version metadata reads',
  );
  assert.equal(revisionQueryCount, 1, 'revision count must be read once in the same transaction as the content item');

  contentRows = [];
  const missingResponse = await fetch(route, { headers });
  assert.equal(missingResponse.status, 404, 'missing content must retain the existing not-found contract');
  assert.equal((await missingResponse.json()).code, 'ERR_VIRGOSCORPIO_HUB_CONTENT_NOT_FOUND');
  assert.equal(revisionQueryCount, 1, 'the revision query must not run when the content item is absent');
});

test('community feed listing revalidates active site membership before reading activity details', async t => {
  const authorizationCalls = [];
  const transactionQueries = [];
  const activityQueries = [];
  const identity = {
    async authenticate(token) {
      assert.equal(token, 'site-a-feed-session');
      return {
        mode: 'session',
        sessionToken: token,
        sessionId: SESSION_A,
        expiresAt: new Date(Date.now() + 60_000),
        user: { id: USER_A, email: 'site-a-feed@example.test', displayName: 'Site A Feed User', status: 'active' },
        memberships: [{ siteId: SITE_A }]
      };
    },
    async authorizeSite(userId, siteId, capability) {
      authorizationCalls.push({ userId, siteId, capability });
      return userId === USER_A && siteId === SITE_A && capability === 'content:read';
    },
    async isSessionActive() { return true; }
  };
  const expectedActivities = [{
    id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    actor_id: USER_A,
    display_name: 'Site A Feed User',
    group_id: null,
    activity_type: 'status',
    body: 'Member feed activity',
    visibility: 'members',
    parent_id: null,
    metadata: { source: 'route-unit-test' },
    created_at: '2026-11-27T12:00:00.000Z'
  }];
  const pool = {
    async query(sql) {
      if (sql.includes('FROM firewall_rules WHERE enabled=true')) return { rows: [] };
      throw new Error('Feed activity data must use the membership-authorization transaction: ' + sql);
    },
    async connect() {
      return {
        async query(sql, params) {
          transactionQueries.push({ sql, params });
          if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql.trim().toUpperCase())) return { rows: [] };
          if (sql.includes('SELECT id FROM sites WHERE id=$1 FOR KEY SHARE')) {
            assert.deepEqual(params, [SITE_A], 'site lock must be bound to the route site');
            return { rows: [{ id: SITE_A }] };
          }
          if (sql.includes('SELECT r.capabilities FROM users u JOIN site_memberships m')) {
            assert.deepEqual(params, [SITE_A, USER_A, 'active'], 'membership validation must bind site, actor and active status');
            return { rows: [{ capabilities: ['content:read'] }] };
          }
          if (sql.includes('FROM social_activities a JOIN users u ON u.id=a.actor_id')) {
            activityQueries.push({ sql, params });
            assert.deepEqual(params, [SITE_A, USER_A, 15], 'feed query must remain scoped to site, actor and requested limit');
            assert.ok(sql.includes('a.deleted_at IS NULL'), 'deleted activities must remain excluded');
            assert.ok(sql.includes("a.visibility IN ('public','members','private','group')"), 'current activity visibility rules must be preserved');
            assert.ok(sql.includes('community_comment_parent_chain'), 'comment ancestor visibility must remain enforced');
            return { rows: expectedActivities };
          }
          throw new Error('Unexpected feed transaction query: ' + sql);
        },
        release() {}
      };
    },
    async end() {}
  };
  const server = createApiServer({
    env: { NODE_ENV: 'test', AI_PROVIDER: 'mock', RATE_LIMIT_MAX_REQUESTS: '100' },
    pool,
    identityService: identity,
    logger: { error() {} }
  });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await server.virgoScorpioHub.close();
  });

  const base = 'http://127.0.0.1:' + server.address().port;
  assert.equal((await fetch(base + '/health')).status, 200);
  const response = await fetch(base + '/api/v1/sites/' + SITE_A + '/community/feed?limit=15', {
    headers: { authorization: 'Bearer site-a-feed-session' }
  });
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).activities, expectedActivities);
  assert.ok(authorizationCalls.some(call => call.userId === USER_A && call.siteId === SITE_A && call.capability === 'content:read'));
  assert.equal(activityQueries.length, 1, 'the activity feed must be read after transaction-time membership validation');

  const siteLockIndex = transactionQueries.findIndex(query => query.sql.includes('SELECT id FROM sites WHERE id=$1 FOR KEY SHARE'));
  const membershipIndex = transactionQueries.findIndex(query => query.sql.includes('SELECT r.capabilities FROM users u JOIN site_memberships m'));
  const activityIndex = transactionQueries.findIndex(query => query.sql.includes('FROM social_activities a JOIN users u ON u.id=a.actor_id'));
  assert.ok(
    siteLockIndex >= 0 && siteLockIndex < membershipIndex && membershipIndex < activityIndex,
    'site and current membership locks must precede the feed detail SELECT',
  );
});

test('community group listing revalidates active site membership before reading group metadata', async t => {
  const authorizationCalls = [];
  const transactionQueries = [];
  const groupQueries = [];
  const identity = {
    async authenticate(token) {
      assert.equal(token, 'site-a-group-list-session');
      return {
        mode: 'session',
        sessionToken: token,
        sessionId: SESSION_A,
        expiresAt: new Date(Date.now() + 60_000),
        user: { id: USER_A, email: 'site-a-group-list@example.test', displayName: 'Site A Group Owner', status: 'active' },
        memberships: [{ siteId: SITE_A }]
      };
    },
    async authorizeSite(userId, siteId, capability) {
      authorizationCalls.push({ userId, siteId, capability });
      return userId === USER_A && siteId === SITE_A && capability === 'content:read';
    },
    async isSessionActive() { return true; }
  };
  const expectedGroups = [{
    id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    slug: 'private-group-control',
    name: 'Site A Private Group',
    description: 'Private group fixture',
    privacy: 'private',
    created_by: USER_A,
    created_at: '2026-11-27T12:00:00.000Z',
    member_count: 1,
    my_status: 'active'
  }];
  const pool = {
    async query(sql) {
      if (sql.includes('FROM firewall_rules WHERE enabled=true')) return { rows: [] };
      throw new Error('Group-list data must use the membership-authorization transaction: ' + sql);
    },
    async connect() {
      return {
        async query(sql, params) {
          transactionQueries.push({ sql, params });
          if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql.trim().toUpperCase())) return { rows: [] };
          if (sql.includes('SELECT id FROM sites WHERE id=$1 FOR KEY SHARE')) {
            assert.deepEqual(params, [SITE_A], 'site lock must be bound to the route site');
            return { rows: [{ id: SITE_A }] };
          }
          if (sql.includes('SELECT r.capabilities FROM users u JOIN site_memberships m')) {
            assert.deepEqual(params, [SITE_A, USER_A, 'active'], 'membership validation must bind site, actor and active status');
            return { rows: [{ capabilities: ['content:read'] }] };
          }
          if (sql.includes('FROM social_groups g') && sql.includes('WHERE g.site_id=$1')) {
            groupQueries.push({ sql, params });
            assert.deepEqual(params, [SITE_A, USER_A], 'group list must remain scoped to site and authenticated actor');
            assert.ok(
              sql.includes("g.privacy='public'") && sql.includes('g.created_by=$2') && sql.includes('gm.status=\'active\''),
              'public, creator-owned and active group-member visibility must remain intact',
            );
            assert.ok(sql.includes('member_count'), 'active group member counts must remain available');
            assert.ok(sql.includes('my_status'), 'actor membership status must remain bound to the authenticated user');
            assert.ok(sql.includes('ORDER BY g.created_at DESC') && sql.includes('LIMIT 200'), 'group ordering and bounded result count must remain unchanged');
            return { rows: expectedGroups };
          }
          throw new Error('Unexpected group-list transaction query: ' + sql);
        },
        release() {}
      };
    },
    async end() {}
  };
  const server = createApiServer({
    env: { NODE_ENV: 'test', AI_PROVIDER: 'mock', RATE_LIMIT_MAX_REQUESTS: '100' },
    pool,
    identityService: identity,
    logger: { error() {} }
  });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await server.virgoScorpioHub.close();
  });

  const base = 'http://127.0.0.1:' + server.address().port;
  assert.equal((await fetch(base + '/health')).status, 200);
  const response = await fetch(base + '/api/v1/sites/' + SITE_A + '/community/groups', {
    headers: { authorization: 'Bearer site-a-group-list-session' }
  });
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).groups, expectedGroups);
  assert.ok(authorizationCalls.some(call => call.userId === USER_A && call.siteId === SITE_A && call.capability === 'content:read'));
  assert.equal(groupQueries.length, 1);

  const siteLockIndex = transactionQueries.findIndex(query => query.sql.includes('SELECT id FROM sites WHERE id=$1 FOR KEY SHARE'));
  const membershipIndex = transactionQueries.findIndex(query => query.sql.includes('SELECT r.capabilities FROM users u JOIN site_memberships m'));
  const groupListIndex = transactionQueries.findIndex(query => query.sql.includes('FROM social_groups g') && query.sql.includes('WHERE g.site_id=$1'));
  assert.ok(
    siteLockIndex >= 0 && siteLockIndex < membershipIndex && membershipIndex < groupListIndex,
    'site and current membership locks must precede the group metadata SELECT',
  );
});

test('cloud connection listing revalidates cloud:manage in the same transaction as provider configuration reads', async t => {
  const authorizationCalls = [];
  const transactionQueries = [];
  const connectionQueries = [];
  const identity = {
    async authenticate(token) {
      assert.equal(token, 'site-a-cloud-session');
      return {
        mode: 'session',
        sessionToken: token,
        sessionId: SESSION_A,
        expiresAt: new Date(Date.now() + 60_000),
        user: { id: USER_A, email: 'site-a-cloud@example.test', displayName: 'Site A Cloud Manager', status: 'active' },
        memberships: [{ siteId: SITE_A }]
      };
    },
    async authorizeSite(userId, siteId, capability) {
      authorizationCalls.push({ userId, siteId, capability });
      return userId === USER_A && siteId === SITE_A &&
        ['content:read', 'cloud:manage'].includes(capability);
    }
  };
  const expectedConnections = [{
    id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    site_id: SITE_A,
    provider: 's3-compatible',
    name: 'Site A Cloud Connection',
    config: { bucket: 'site-a-private-bucket' },
    credential_reference: 'vault://site-a/private-credential',
    status: 'configured',
    last_health_check_at: null,
    created_at: '2026-11-27T12:00:00.000Z',
    updated_at: '2026-11-27T12:00:00.000Z'
  }];
  const pool = {
    async query(sql) {
      if (sql.includes('FROM firewall_rules WHERE enabled=true')) return { rows: [] };
      throw new Error('Cloud connection data must use the authorization transaction: ' + sql);
    },
    async connect() {
      return {
        async query(sql, params) {
          transactionQueries.push({ sql, params });
          if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql.trim().toUpperCase())) return { rows: [] };
          if (sql.includes('SELECT id FROM sites WHERE id=$1 FOR KEY SHARE')) {
            assert.deepEqual(params, [SITE_A], 'site lock must be bound to the route site');
            return { rows: [{ id: SITE_A }] };
          }
          if (sql.includes('SELECT r.capabilities FROM users u JOIN site_memberships m')) {
            assert.deepEqual(params, [SITE_A, USER_A, 'active'], 'capability lookup must bind site, actor and active status');
            return { rows: [{ capabilities: ['cloud:manage'] }] };
          }
          if (sql.includes('FROM cloud_connections WHERE site_id=$1 ORDER BY created_at DESC')) {
            connectionQueries.push({ sql, params });
            assert.deepEqual(params, [SITE_A], 'connection listing must remain scoped to the route site');
            return { rows: expectedConnections };
          }
          throw new Error('Unexpected cloud connection transaction query: ' + sql);
        },
        release() {}
      };
    },
    async end() {}
  };
  const server = createApiServer({
    env: {
      NODE_ENV: 'test',
      AI_PROVIDER: 'mock',
      RATE_LIMIT_MAX_REQUESTS: '100'
    },
    pool,
    identityService: identity,
    logger: { error() {} }
  });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await server.virgoScorpioHub.close();
  });

  const base = 'http://127.0.0.1:' + server.address().port;
  assert.equal((await fetch(base + '/health')).status, 200);
  const response = await fetch(base + '/api/v1/sites/' + SITE_A + '/cloud/connections', {
    headers: { authorization: 'Bearer site-a-cloud-session' }
  });
  const payload = await response.json();
  assert.equal(response.status, 200, 'cloud list should be authorized and queried through the transaction client');
  assert.deepEqual(payload.connections, expectedConnections);
  assert.ok(payload.availableProviders.includes('s3-compatible'));
  assert.ok(authorizationCalls.some(call => call.userId === USER_A && call.siteId === SITE_A && call.capability === 'cloud:manage'));
  assert.equal(connectionQueries.length, 1);

  const siteLockIndex = transactionQueries.findIndex(query => query.sql.includes('SELECT id FROM sites WHERE id=$1 FOR KEY SHARE'));
  const capabilityIndex = transactionQueries.findIndex(query => query.sql.includes('SELECT r.capabilities FROM users u JOIN site_memberships m'));
  const connectionIndex = transactionQueries.findIndex(query => query.sql.includes('FROM cloud_connections WHERE site_id=$1 ORDER BY created_at DESC'));
  assert.ok(
    siteLockIndex >= 0 && siteLockIndex < capabilityIndex && capabilityIndex < connectionIndex,
    'site and current cloud:manage authorization locks must precede provider configuration and credential-reference reads',
  );
});

test('firewall rule listing revalidates security:manage before selecting site and global rules', async t => {
  const authorizationCalls = [];
  const transactionQueries = [];
  const ruleQueries = [];
  const identity = {
    async authenticate(token) {
      assert.equal(token, 'site-a-firewall-session');
      return {
        mode: 'session',
        sessionToken: token,
        sessionId: SESSION_A,
        expiresAt: new Date(Date.now() + 60_000),
        user: { id: USER_A, email: 'site-a-firewall@example.test', displayName: 'Site A Firewall Manager', status: 'active' },
        memberships: [{ siteId: SITE_A }]
      };
    },
    async authorizeSite(userId, siteId, capability) {
      authorizationCalls.push({ userId, siteId, capability });
      return userId === USER_A && siteId === SITE_A &&
        ['content:read', 'security:manage'].includes(capability);
    },
    async isSessionActive() { return true; }
  };
  const expectedRules = [
    {
      id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
      site_id: SITE_A,
      action: 'deny',
      scope: 'path',
      pattern: '/private/site-a',
      reason: 'Site A firewall rule',
      enabled: true,
      created_by: USER_A,
      created_at: '2026-11-27T12:00:00.000Z',
      updated_at: '2026-11-27T12:00:00.000Z'
    },
    {
      id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
      site_id: null,
      action: 'challenge',
      scope: 'ip',
      pattern: '192.0.2.0/24',
      reason: 'Global firewall rule',
      enabled: true,
      created_by: null,
      created_at: '2026-11-27T11:00:00.000Z',
      updated_at: '2026-11-27T11:00:00.000Z'
    }
  ];
  const pool = {
    async query(sql) {
      // The process-wide firewall engine loads enabled rules independently of
      // this site-admin route. All route-specific rule reads must use the tx.
      if (sql.includes('FROM firewall_rules WHERE enabled=true')) return { rows: [] };
      throw new Error('Site firewall-rule data must use the authorization transaction: ' + sql);
    },
    async connect() {
      return {
        async query(sql, params) {
          transactionQueries.push({ sql, params });
          if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql.trim().toUpperCase())) return { rows: [] };
          if (sql.includes('SELECT id FROM sites WHERE id=$1 FOR KEY SHARE')) {
            assert.deepEqual(params, [SITE_A], 'site authorization lock must use the route site');
            return { rows: [{ id: SITE_A }] };
          }
          if (sql.includes('SELECT r.capabilities FROM users u')) {
            assert.deepEqual(params, [SITE_A, USER_A, 'active'], 'transactional capability check must bind site, actor and active status');
            return { rows: [{ capabilities: ['content:read', 'security:manage'] }] };
          }
          if (sql.includes('FROM firewall_rules WHERE site_id=$1 OR site_id IS NULL')) {
            ruleQueries.push({ sql, params });
            assert.deepEqual(params, [SITE_A], 'firewall listing must remain scoped to the site plus global rules');
            return { rows: expectedRules };
          }
          throw new Error('Unexpected firewall transaction query: ' + sql);
        },
        release() {}
      };
    },
    async end() {}
  };
  const server = createApiServer({
    env: { NODE_ENV: 'test', AI_PROVIDER: 'mock', RATE_LIMIT_MAX_REQUESTS: '100' },
    pool,
    identityService: identity,
    logger: { error() {} }
  });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await server.virgoScorpioHub.close();
  });

  const base = 'http://127.0.0.1:' + server.address().port;
  assert.equal((await fetch(base + '/health')).status, 200);
  const response = await fetch(base + '/api/v1/sites/' + SITE_A + '/security/firewall-rules', {
    headers: { authorization: 'Bearer site-a-firewall-session' }
  });
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).rules, expectedRules);
  assert.ok(authorizationCalls.some(call => call.userId === USER_A && call.siteId === SITE_A && call.capability === 'security:manage'));
  assert.equal(ruleQueries.length, 1);

  const siteLockIndex = transactionQueries.findIndex(query => query.sql.includes('SELECT id FROM sites WHERE id=$1 FOR KEY SHARE'));
  const capabilityIndex = transactionQueries.findIndex(query => query.sql.includes('SELECT r.capabilities FROM users u'));
  const rulesIndex = transactionQueries.findIndex(query => query.sql.includes('FROM firewall_rules WHERE site_id=$1 OR site_id IS NULL'));
  assert.ok(
    siteLockIndex >= 0 && siteLockIndex < capabilityIndex && capabilityIndex < rulesIndex,
    'site and current security:manage locks must precede site/global firewall rule selection',
  );
});
