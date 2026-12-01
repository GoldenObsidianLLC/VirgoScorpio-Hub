'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { createPostgresPool } = require('../../packages/db/src/postgres-store');
const { createIdentityService, hashPassword } = require('../../packages/auth/src/service');
const { createApiServer } = require('../../apps/api/src/server');
const { waitForDatabaseWriteLock } = require('../helpers/postgres-locks');
const { assertCapabilityRevocationBlocksRead } = require('../helpers/tenant-read-authorization');

const enabled = Boolean(
  process.env.DATABASE_URL &&
  process.env.VIRGOSCORPIO_HUB_RUN_POSTGRES_INTEGRATION === 'true'
);

async function snapshotCommunitySite(pool, siteId) {
  const queries = {
    groups: [
      'SELECT id,site_id,slug,name,privacy,created_by,created_at FROM social_groups WHERE site_id=$1 ORDER BY id',
      [siteId],
    ],
    groupMembers: [
      `SELECT gm.group_id,gm.user_id,gm.role,gm.status,gm.created_at
         FROM social_group_memberships gm JOIN social_groups g ON g.id=gm.group_id
        WHERE g.site_id=$1 ORDER BY gm.group_id,gm.user_id`,
      [siteId],
    ],
    conversations: [
      'SELECT id,site_id,conversation_type,group_id,created_by,created_at,updated_at FROM social_conversations WHERE site_id=$1 ORDER BY id',
      [siteId],
    ],
    conversationMembers: [
      'SELECT conversation_id,site_id,user_id,joined_at,left_at,last_read_at FROM social_conversation_members WHERE site_id=$1 ORDER BY conversation_id,user_id',
      [siteId],
    ],
    messages: [
      'SELECT id,site_id,conversation_id,sender_id,body,status,created_at,updated_at,deleted_at FROM social_messages WHERE site_id=$1 ORDER BY id',
      [siteId],
    ],
    blocks: [
      'SELECT site_id,blocker_id,blocked_id,reason,created_at FROM social_blocks WHERE site_id=$1 ORDER BY blocker_id,blocked_id',
      [siteId],
    ],
    reports: [
      'SELECT id,site_id,reporter_id,target_type,target_id,category,detail,status,moderation_note,reviewed_by,created_at,updated_at FROM social_reports WHERE site_id=$1 ORDER BY id',
      [siteId],
    ],
    friendships: [
      'SELECT site_id,requester_id,addressee_id,status,created_at,updated_at FROM social_friendships WHERE site_id=$1 ORDER BY requester_id,addressee_id',
      [siteId],
    ],
    activities: [
      'SELECT id,site_id,actor_id,group_id,activity_type,body,visibility,parent_id,metadata,created_at,deleted_at FROM social_activities WHERE site_id=$1 ORDER BY id',
      [siteId],
    ],
    notifications: [
      'SELECT id,site_id,user_id,notification_type,payload,read_at,created_at FROM social_notifications WHERE site_id=$1 ORDER BY id',
      [siteId],
    ],
    outbox: [
      'SELECT id,site_id,actor_id,aggregate_type,aggregate_id,aggregate_version,event_type,payload,status,attempts,correlation_id,classification,created_at FROM outbox_events WHERE site_id=$1 ORDER BY created_at,id',
      [siteId],
    ],
    moderation: [
      'SELECT id,site_id,actor_id,target_type,target_id,action,reason,created_at FROM virgoscorpio_hub_moderation_actions WHERE site_id=$1 ORDER BY id',
      [siteId],
    ],
  };
  const result = {};
  for (const [name, [sql, params]] of Object.entries(queries)) {
    const rows = await pool.query(sql, params);
    result[name] = rows.rows;
  }
  return result;
}

test(
  'tenant isolation: community object IDs, moderation, conversations, and notifications stay site-scoped',
  { skip: !enabled },
  async t => {
    const pool = createPostgresPool({
      DATABASE_URL: process.env.DATABASE_URL,
      DATABASE_POOL_MAX: '10',
    });
    const siteIds = [];
    const userIds = [];
    let roleId = null;
    let server = null;

    const env = {
      ...process.env,
      NODE_ENV: 'test',
      VIRGOSCORPIO_HUB_DEBUG_TEST_ERRORS: 'true',
      DATABASE_URL: process.env.DATABASE_URL,
      RATE_LIMIT_MAX_REQUESTS: '1000',
      REQUIRE_VERIFIED_EMAIL: 'false',
      AI_PROVIDER: 'mock',
    };
    delete env.VIRGOSCORPIO_HUB_API_TOKEN;
    const identity = createIdentityService({ pool, env });
    let authorizeSiteInterceptor = null;
    // The identity service is frozen; clone its public methods rather than proxying
    // frozen non-configurable properties, then wrap only the request-time preflight.
    const apiIdentity = {
      ...identity,
      authorizeSite: async (...args) => {
        const allowed = await identity.authorizeSite(...args);
        if (authorizeSiteInterceptor) await authorizeSiteInterceptor(args, allowed);
        return allowed;
      },
    };

    t.after(async () => {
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
      if (roleId) await pool.query('DELETE FROM roles WHERE id=$1', [roleId]).catch(() => {});
      await pool.end();
    });

    const siteAResult = await pool.query(
      'INSERT INTO sites(slug,name) VALUES($1,$2) RETURNING id',
      [`tenant-community-a-${randomUUID().slice(0, 8)}`, 'Tenant Community Site A']
    );
    const siteA = siteAResult.rows[0].id;
    siteIds.push(siteA);

    const siteBResult = await pool.query(
      'INSERT INTO sites(slug,name) VALUES($1,$2) RETURNING id',
      [`tenant-community-b-${randomUUID().slice(0, 8)}`, 'Tenant Community Site B']
    );
    const siteB = siteBResult.rows[0].id;
    siteIds.push(siteB);

    const roleResult = await pool.query(
      'INSERT INTO roles(slug,label,capabilities) VALUES($1,$2,$3::jsonb) RETURNING id',
      [
        `tenant-community-${randomUUID().slice(0, 10)}`,
        'Tenant Community Integration Moderator',
        JSON.stringify(['community:moderate', 'content:create', 'content:edit', 'content:read']),
      ]
    );
    roleId = roleResult.rows[0].id;

    async function createUser(label, withPassword = false, status = 'active') {
      const email = `tenant-community-${label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${randomUUID()}@example.test`;
      const result = await pool.query(
        withPassword
          ? `INSERT INTO users(email,display_name,password_hash,status)
             VALUES($1,$2,$3,$4) RETURNING id,email,display_name`
          : `INSERT INTO users(email,display_name,status)
             VALUES($1,$2,$3) RETURNING id,email,display_name`,
        withPassword
          ? [email, label, await hashPassword('Isolation-Password-2026'), status]
          : [email, label, status]
      );
      userIds.push(result.rows[0].id);
      return result.rows[0];
    }

    const userA = await createUser('Site A Member');
    const userA2 = await createUser('Site A Target');
    const actorB = await createUser('Site B Moderator', true);
    const userB2 = await createUser('Site B Member', true);
    const userBInvited = await createUser('Site B Invited Recipient', false, 'invited');
    const userBDisabled = await createUser('Site B Disabled Recipient', false, 'disabled');
    const userBPublicJoinControl = await createUser('Site B Public Join Control', true);

    await pool.query(
      'INSERT INTO site_memberships(site_id,user_id,role_id) VALUES($1,$2,$3),($1,$4,$3),($5,$6,$3),($5,$7,$3),($5,$8,$3),($5,$9,$3)',
      [siteA, userA.id, roleId, userA2.id, siteB, actorB.id, userB2.id, userBInvited.id, userBDisabled.id]
    );
    await pool.query(
      'INSERT INTO site_memberships(site_id,user_id,role_id) VALUES($1,$2,$3)',
      [siteB, userBPublicJoinControl.id, roleId]
    );

    const groupAResult = await pool.query(
      `INSERT INTO social_groups(site_id,slug,name,description,privacy,created_by)
       VALUES($1,$2,$3,'Private tenant A group','private',$4) RETURNING id`,
      [siteA, `private-a-${randomUUID().slice(0, 8)}`, 'PRIVATE_SITE_A_GROUP_MARKER', userA.id]
    );
    const groupA = groupAResult.rows[0].id;
    await pool.query(
      `INSERT INTO social_group_memberships(group_id,user_id,role,status)
       VALUES($1,$2,'owner','active'),($1,$3,'member','active')`,
      [groupA, userA.id, userA2.id]
    );

    const groupBResult = await pool.query(
      `INSERT INTO social_groups(site_id,slug,name,description,privacy,created_by)
       VALUES($1,$2,$3,'Positive control group','public',$4) RETURNING id`,
      [siteB, `control-b-${randomUUID().slice(0, 8)}`, 'Site B Community Control', actorB.id]
    );
    const groupB = groupBResult.rows[0].id;
    await pool.query(
      "INSERT INTO social_group_memberships(group_id,user_id,role,status) VALUES($1,$2,'owner','active')",
      [groupB, actorB.id]
    );

    const privateGroupBResult = await pool.query(
      `INSERT INTO social_groups(site_id,slug,name,description,privacy,created_by)
       VALUES($1,$2,$3,'Private group join idempotency control','private',$4) RETURNING id`,
      [siteB, `private-control-b-${randomUUID().slice(0, 8)}`, 'Site B Private Group Control', actorB.id]
    );
    const privateGroupB = privateGroupBResult.rows[0].id;
    await pool.query(
      "INSERT INTO social_group_memberships(group_id,user_id,role,status) VALUES($1,$2,'owner','active')",
      [privateGroupB, actorB.id]
    );
    await pool.query(
      "INSERT INTO social_group_memberships(group_id,user_id,role,status) VALUES($1,$2,'member','pending')",
      [privateGroupB, userB2.id]
    );

    const freshPrivateGroupBResult = await pool.query(
      `INSERT INTO social_groups(site_id,slug,name,description,privacy,created_by)
       VALUES($1,$2,$3,'Fresh private-group join control','private',$4) RETURNING id`,
      [siteB, `private-fresh-b-${randomUUID().slice(0, 8)}`, 'Site B Fresh Private Join Control', actorB.id]
    );
    const freshPrivateGroupB = freshPrivateGroupBResult.rows[0].id;
    await pool.query(
      "INSERT INTO social_group_memberships(group_id,user_id,role,status) VALUES($1,$2,'owner','active')",
      [freshPrivateGroupB, actorB.id]
    );

    const conversationAResult = await pool.query(
      `INSERT INTO social_conversations(site_id,conversation_type,created_by)
       VALUES($1,'direct',$2) RETURNING id`,
      [siteA, userA.id]
    );
    const conversationA = conversationAResult.rows[0].id;
    await pool.query(
      'INSERT INTO social_conversation_members(conversation_id,site_id,user_id) VALUES($1,$2,$3),($1,$2,$4)',
      [conversationA, siteA, userA.id, userA2.id]
    );
    const messageAResult = await pool.query(
      `INSERT INTO social_messages(site_id,conversation_id,sender_id,body)
       VALUES($1,$2,$3,'PRIVATE_SITE_A_MESSAGE_MARKER') RETURNING id`,
      [siteA, conversationA, userA.id]
    );
    const messageA = messageAResult.rows[0].id;

    const conversationBResult = await pool.query(
      `INSERT INTO social_conversations(site_id,conversation_type,created_by)
       VALUES($1,'direct',$2) RETURNING id`,
      [siteB, actorB.id]
    );
    const conversationB = conversationBResult.rows[0].id;
    await pool.query(
      'INSERT INTO social_conversation_members(conversation_id,site_id,user_id) VALUES($1,$2,$3),($1,$2,$4)',
      [conversationB, siteB, actorB.id, userB2.id]
    );
    const messageBResult = await pool.query(
      `INSERT INTO social_messages(site_id,conversation_id,sender_id,body)
       VALUES($1,$2,$3,'Site B message control') RETURNING id`,
      [siteB, conversationB, userB2.id]
    );
    const messageB = messageBResult.rows[0].id;

    await pool.query(
      'INSERT INTO social_blocks(site_id,blocker_id,blocked_id,reason) VALUES($1,$2,$3,$4)',
      [siteA, userA.id, userA2.id, 'Site A block fixture']
    );
    await pool.query(
      'INSERT INTO social_friendships(site_id,requester_id,addressee_id,status) VALUES($1,$2,$3,\'accepted\')',
      [siteA, userA.id, userA2.id]
    );

    const reportAResult = await pool.query(
      `INSERT INTO social_reports(site_id,reporter_id,target_type,target_id,category,detail)
       VALUES($1,$2,'user',$3,'harassment','PRIVATE_SITE_A_REPORT_MARKER') RETURNING id`,
      [siteA, userA.id, userA2.id]
    );
    const reportA = reportAResult.rows[0].id;

    const activityAResult = await pool.query(
      `INSERT INTO social_activities(site_id,actor_id,activity_type,body,visibility)
       VALUES($1,$2,'status','PRIVATE_SITE_A_ACTIVITY_MARKER','members') RETURNING id,deleted_at`,
      [siteA, userA.id]
    );
    const activityA = activityAResult.rows[0].id;

    const notificationAResult = await pool.query(
      `INSERT INTO social_notifications(site_id,user_id,notification_type,payload)
       VALUES($1,$2,'community.message.new',jsonb_build_object('messageId',$3::text))
       RETURNING id`,
      [siteA, actorB.id, messageA]
    );
    const notificationA = notificationAResult.rows[0].id;
    const notificationBResult = await pool.query(
      `INSERT INTO social_notifications(site_id,user_id,notification_type,payload)
       VALUES($1,$2,'community.message.new',jsonb_build_object('messageId',$3::text))
       RETURNING id`,
      [siteB, actorB.id, messageB]
    );
    const notificationB = notificationBResult.rows[0].id;

    const session = await identity.login({
      email: actorB.email,
      password: 'Isolation-Password-2026',
      ip: '127.0.0.1',
      userAgent: 'tenant-community-isolation-test',
    });
    assert.equal(session.mfaRequired, false);

    server = createApiServer({
      env,
      pool,
      identityService: apiIdentity,
      logger: { error(record) { console.error('TEST_API_STRUCTURED_ERROR', record); } },
    });
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });

    const base = `http://127.0.0.1:${server.address().port}`;
    const headers = {
      authorization: `Bearer ${session.token}`,
      'x-virgoscorpio-hub-site-id': siteB,
    };
    const before = await snapshotCommunitySite(pool, siteA);
    const beforeSiteB = await snapshotCommunitySite(pool, siteB);

    async function assertSiteAUnchanged() {
      assert.deepEqual(await snapshotCommunitySite(pool, siteA), before);
    }

    async function assertSiteBUnchanged() {
      assert.deepEqual(await snapshotCommunitySite(pool, siteB), beforeSiteB);
    }

    async function assertFriendshipWriteRace({
      description,
      mutation,
      restore,
      verifyMutation,
      method = 'POST',
      targetUserId = userB2.id,
      requestHeaders = headers,
      writeSql = 'INSERT INTO social_friendships',
      expectedStatus = 404,
      expectedCode = 'ERR_VIRGOSCORPIO_HUB_COMMUNITY_USER_NOT_FOUND',
      expectedRemoved,
    }) {
      const originalQueryDescriptor = Object.getOwnPropertyDescriptor(pool, 'query');
      const query = pool.query.bind(pool);
      let mutationStarted = false;
      let mutationApplied = false;
      let siteAAtWrite = null;
      let siteBAtWrite = null;

      pool.query = async (sql, params) => {
        if (
          !mutationApplied &&
          typeof sql === 'string' &&
          sql.toUpperCase().includes(writeSql.toUpperCase())
        ) {
          mutationStarted = true;
          await mutation(query);
          mutationApplied = true;
          siteAAtWrite = await snapshotCommunitySite(pool, siteA);
          siteBAtWrite = await snapshotCommunitySite(pool, siteB);
        }

        return query(sql, params);
      };

      try {
        const response = await fetch(`${base}/api/v1/sites/${siteB}/community/friends/${targetUserId}`, {
          method,
          headers: requestHeaders,
        });
        const payload = await response.json();
        const serialized = JSON.stringify(payload);

        assert.equal(mutationApplied, true, `${description}: state change must run immediately before the write`);
        assert.equal(response.status, expectedStatus, `${description}: unexpected friendship-write status`);
        if (expectedCode !== null) assert.equal(payload.code, expectedCode);
        if (expectedRemoved !== undefined) assert.equal(payload.removed, expectedRemoved);
        assert.equal(serialized.includes(actorB.id), false, 'requester ID must not be disclosed');
        assert.equal(serialized.includes(userB2.id), false, 'recipient ID must not be disclosed');
        assert.equal(serialized.includes(actorB.display_name), false, 'requester display name must not be disclosed');
        assert.equal(serialized.includes(userB2.display_name), false, 'recipient display name must not be disclosed');

        await verifyMutation(query);
        assert.deepEqual(
          await snapshotCommunitySite(pool, siteA),
          siteAAtWrite,
          `${description}: Site A state must remain unchanged`
        );
        assert.deepEqual(
          await snapshotCommunitySite(pool, siteB),
          siteBAtWrite,
          `${description}: denied friendship write must not alter Site B community state`
        );
      } finally {
        if (originalQueryDescriptor) Object.defineProperty(pool, 'query', originalQueryDescriptor);
        else delete pool.query;
        if (mutationStarted) await restore(query);
      }
    }

    async function assertFriendshipWriteSerializesChange({
      description,
      lockSql,
      lockParams,
      mutate,
      restore,
      verifyMutation,
      method = 'POST',
      targetUserId = userB2.id,
      requestHeaders = headers,
      writeSql = 'INSERT INTO social_friendships',
      expectedStatus = 404,
      expectedCode = 'ERR_VIRGOSCORPIO_HUB_COMMUNITY_USER_NOT_FOUND',
      expectedRemoved,
    }) {
      const originalQueryDescriptor = Object.getOwnPropertyDescriptor(pool, 'query');
      const query = pool.query.bind(pool);
      const client = await pool.connect();
      const siteAStateBefore = await snapshotCommunitySite(pool, siteA);
      const siteBStateBefore = await snapshotCommunitySite(pool, siteB);
      let requestPromise = null;
      let transactionOpen = false;
      let mutationCommitted = false;
      let writeStarted = false;

      try {
        await client.query('BEGIN');
        transactionOpen = true;
        const locked = await client.query(lockSql, lockParams);
        assert.equal(locked.rowCount, 1, `${description}: the fixture row must exist`);

        pool.query = async (sql, params) => {
          if (
            !writeStarted &&
            typeof sql === 'string' &&
            sql.toUpperCase().includes(writeSql.toUpperCase())
          ) {
            writeStarted = true;
          }
          return query(sql, params);
        };

        requestPromise = fetch(`${base}/api/v1/sites/${siteB}/community/friends/${targetUserId}`, {
          method,
          headers: requestHeaders,
        });

        const startDeadline = Date.now() + 5000;
        while (!writeStarted && Date.now() < startDeadline) {
          await new Promise(resolve => setTimeout(resolve, 20));
        }
        assert.equal(writeStarted, true, `${description}: friendship write must reach PostgreSQL`);

        const waitingOnLock = await waitForDatabaseWriteLock(client, writeSql);
        assert.equal(
          waitingOnLock,
          true,
          `${description}: the friendship write must wait for the participant row lock`
        );

        await mutate(client);
        await client.query('COMMIT');
        transactionOpen = false;
        mutationCommitted = true;

        const response = await requestPromise;
        const payload = await response.json();
        assert.equal(response.status, expectedStatus, `${description}: unexpected friendship-write response`);
        if (expectedCode !== null) assert.equal(payload.code, expectedCode);
        if (expectedRemoved !== undefined) assert.equal(payload.removed, expectedRemoved);
        assert.equal(JSON.stringify(payload).includes(actorB.id), false);
        assert.equal(JSON.stringify(payload).includes(userB2.id), false);

        await verifyMutation(query);
        assert.deepEqual(await snapshotCommunitySite(pool, siteA), siteAStateBefore);
        assert.deepEqual(await snapshotCommunitySite(pool, siteB), siteBStateBefore);
      } finally {
        if (transactionOpen) await client.query('ROLLBACK').catch(() => {});
        if (originalQueryDescriptor) Object.defineProperty(pool, 'query', originalQueryDescriptor);
        else delete pool.query;
        client.release();
        if (mutationCommitted) await restore(query);
        if (requestPromise) await requestPromise.catch(() => {});
      }
    }

    await t.test('community group creation revalidates creator eligibility at the write boundary', async () => {
      const groupsUrl = `${base}/api/v1/sites/${siteB}/community/groups`;
      const groupHeaders = { ...headers, 'content-type': 'application/json' };
      const makeGroup = label => ({
        slug: `f1-57-${label}-${randomUUID().slice(0, 8)}`,
        name: `F1.57 ${label}`,
        privacy: 'public',
      });
      const deleteGroupBySlug = async (query, group) => {
        await query(
          'DELETE FROM social_group_memberships WHERE group_id IN (SELECT id FROM social_groups WHERE site_id=$1 AND slug=$2)',
          [siteB, group.slug]
        );
        await query('DELETE FROM social_groups WHERE site_id=$1 AND slug=$2', [siteB, group.slug]);
      };
      const originalCapabilities = (await pool.query(
        'SELECT capabilities FROM roles WHERE id=$1',
        [roleId]
      )).rows[0].capabilities;
      const restoreCapabilities = query => query(
        'UPDATE roles SET capabilities=$2::jsonb WHERE id=$1',
        [roleId, JSON.stringify(originalCapabilities)]
      );

      async function createGroupAndAssertOwner(label) {
        const group = makeGroup(label);
        try {
          const response = await fetch(groupsUrl, {
            method: 'POST',
            headers: groupHeaders,
            body: JSON.stringify(group),
          });
          const payload = await response.json();
          assert.equal(response.status, 201, `${label}: authorized group creation must succeed (${JSON.stringify(payload)})`);
          assert.equal(payload.group.site_id, siteB);
          assert.equal(payload.group.created_by, actorB.id);
          const owner = await pool.query(
            'SELECT role,status FROM social_group_memberships WHERE group_id=$1 AND user_id=$2',
            [payload.group.id, actorB.id]
          );
          assert.deepEqual(owner.rows, [{ role: 'owner', status: 'active' }]);
        } finally {
          await deleteGroupBySlug(pool.query.bind(pool), group);
        }
      }

      async function assertGroupCreationRace(scenario) {
        const beforeA = await snapshotCommunitySite(pool, siteA);
        const beforeB = await snapshotCommunitySite(pool, siteB);
        const group = makeGroup(scenario.label);
        const originalConnectDescriptor = Object.getOwnPropertyDescriptor(pool, 'connect');
        const connect = pool.connect.bind(pool);
        const query = pool.query.bind(pool);
        let mutationStarted = false;
        let mutationApplied = false;

        pool.connect = function (callback) {
          if (typeof callback === 'function') return connect(callback);
          return connect().then(client => ({
            query: async (sql, params) => {
              if (
                !mutationStarted &&
                typeof sql === 'string' &&
                sql.toUpperCase().includes('INSERT INTO SOCIAL_GROUPS')
              ) {
                mutationStarted = true;
                await scenario.mutate(query);
                mutationApplied = true;
              }
              return client.query(sql, params);
            },
            release: (...args) => client.release(...args),
          }));
        };

        try {
          const response = await fetch(groupsUrl, {
            method: 'POST',
            headers: groupHeaders,
            body: JSON.stringify(group),
          });
          const payload = await response.json();
          assert.equal(mutationStarted, true, `${scenario.description}: mutation must be injected immediately before the group write`);
          assert.equal(mutationApplied, true, `${scenario.description}: injected authorization change must commit before the write`);
          assert.equal(response.status, 403, `${scenario.description}: stale authorization must be rejected`);
          assert.equal(payload.code, 'ERR_VIRGOSCORPIO_HUB_FORBIDDEN');
          await scenario.verify(query);
          const persisted = await query(
            'SELECT id FROM social_groups WHERE site_id=$1 AND slug=$2',
            [siteB, group.slug]
          );
          assert.equal(persisted.rowCount, 0, `${scenario.description}: no group may persist`);
        } finally {
          if (originalConnectDescriptor) Object.defineProperty(pool, 'connect', originalConnectDescriptor);
          else delete pool.connect;
          try {
            if (mutationStarted) await scenario.restore(query);
          } finally {
            await deleteGroupBySlug(query, group);
            assert.deepEqual(await snapshotCommunitySite(pool, siteA), beforeA);
            assert.deepEqual(await snapshotCommunitySite(pool, siteB), beforeB);
          }
        }
      }

      async function assertGroupCreationSerializesChange(scenario) {
        const beforeA = await snapshotCommunitySite(pool, siteA);
        const beforeB = await snapshotCommunitySite(pool, siteB);
        const group = makeGroup(scenario.label);
        const blocker = await pool.connect();
        const originalConnectDescriptor = Object.getOwnPropertyDescriptor(pool, 'connect');
        const connect = pool.connect.bind(pool);
        const query = pool.query.bind(pool);
        let transactionOpen = false;
        let mutationCommitted = false;
        let writeStarted = false;
        let requestPromise = null;
        const writeQueryFragment = (scenario.writeQueryFragment || 'INSERT INTO SOCIAL_GROUPS').toUpperCase();
        const blockedQueryFragment = scenario.blockedQueryFragment || 'WITH participant_users AS MATERIALIZED';

        try {
          await blocker.query('BEGIN');
          transactionOpen = true;
          const locked = await blocker.query(scenario.lockSql, scenario.lockParams);
          assert.ok(locked.rowCount > 0, `${scenario.description}: the fixture authorization row must exist`);

          pool.connect = function (callback) {
            if (typeof callback === 'function') return connect(callback);
            return connect().then(client => ({
              query: (sql, params) => {
                if (
                  !writeStarted &&
                  typeof sql === 'string' &&
                  sql.toUpperCase().includes(writeQueryFragment)
                ) {
                  writeStarted = true;
                }
                return client.query(sql, params);
              },
              release: (...args) => client.release(...args),
            }));
          };

          requestPromise = fetch(groupsUrl, {
            method: 'POST',
            headers: groupHeaders,
            body: JSON.stringify(group),
          });
          const writeDeadline = Date.now() + 5000;
          while (!writeStarted && Date.now() < writeDeadline) {
            await new Promise(resolve => setTimeout(resolve, 20));
          }
          assert.equal(writeStarted, true, `${scenario.description}: group creation must reach its final PostgreSQL write`);
          const writeWaitsForAuthorizationRow = await waitForDatabaseWriteLock(
            blocker,
            blockedQueryFragment
          );
          assert.equal(
            writeWaitsForAuthorizationRow,
            true,
            `${scenario.description}: the group write must wait for the authorization row lock`
          );

          await scenario.mutate(blocker);
          await blocker.query('COMMIT');
          transactionOpen = false;
          mutationCommitted = true;

          const response = await requestPromise;
          const payload = await response.json();
          const expectedStatus = scenario.expectedStatus ?? 403;
          assert.equal(response.status, expectedStatus, scenario.description + ': the post-lock result must match the expected authorization state');
          if (expectedStatus === 403) {
            assert.equal(payload.code, 'ERR_VIRGOSCORPIO_HUB_FORBIDDEN');
          } else {
            assert.equal(payload.group?.created_by, actorB.id, scenario.description + ': still-authorized creator remains the group owner');
          }
          await scenario.verify(query);
          const persisted = await query(
            'SELECT id FROM social_groups WHERE site_id=$1 AND slug=$2',
            [siteB, group.slug]
          );
          const expectedPersistedCount = expectedStatus === 201 ? 1 : 0;
          assert.equal(persisted.rowCount, expectedPersistedCount, scenario.description + ': persisted-group count must match the result');
          if (expectedStatus === 201) {
            const owner = await query(
              'SELECT role,status FROM social_group_memberships WHERE group_id=$1 AND user_id=$2',
              [persisted.rows[0].id, actorB.id]
            );
            assert.deepEqual(owner.rows, [{ role: 'owner', status: 'active' }]);
          }
        } finally {
          if (transactionOpen) await blocker.query('ROLLBACK').catch(() => {});
          if (originalConnectDescriptor) Object.defineProperty(pool, 'connect', originalConnectDescriptor);
          else delete pool.connect;
          if (requestPromise) await requestPromise.catch(() => {});
          blocker.release();
          try {
            if (mutationCommitted) await scenario.restore(query);
          } finally {
            await deleteGroupBySlug(query, group);
            assert.deepEqual(await snapshotCommunitySite(pool, siteA), beforeA);
            assert.deepEqual(await snapshotCommunitySite(pool, siteB), beforeB);
          }
        }
      }

      try {
        await createGroupAndAssertOwner('content-create-control');

        const additionalRoleSlug = `f1-57-multi-role-${randomUUID().replace(/-/g, '').slice(0, 12)}`;
        const additionalRole = await pool.query(
          'INSERT INTO roles(slug,label,capabilities) VALUES($1,$2,$3::jsonb) RETURNING id',
          [additionalRoleSlug, 'F1.57 Additional Creator Role', JSON.stringify(['content:create'])]
        );
        try {
          await pool.query(
            'INSERT INTO site_memberships(site_id,user_id,role_id) VALUES($1,$2,$3)',
            [siteB, actorB.id, additionalRole.rows[0].id]
          );
          await createGroupAndAssertOwner('multiple-creator-roles');
          const orderedRoleIds = [String(roleId), String(additionalRole.rows[0].id)].sort();
          const trailingRoleId = orderedRoleIds[orderedRoleIds.length - 1];
          const trailingRoleCapabilities = (await pool.query(
            'SELECT capabilities FROM roles WHERE id=$1',
            [trailingRoleId]
          )).rows[0].capabilities;

          await assertGroupCreationSerializesChange({
            label: 'secondary-membership-lock-contention',
            description: 'concurrent removal of a later selected-site membership row',
            expectedStatus: 201,
            lockSql: 'SELECT role_id FROM site_memberships WHERE site_id=$1 AND user_id=$2 AND role_id=$3 FOR UPDATE',
            lockParams: [siteB, actorB.id, trailingRoleId],
            mutate: client => client.query(
              'DELETE FROM site_memberships WHERE site_id=$1 AND user_id=$2 AND role_id=$3',
              [siteB, actorB.id, trailingRoleId]
            ),
            restore: query => query(
              'INSERT INTO site_memberships(site_id,user_id,role_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
              [siteB, actorB.id, trailingRoleId]
            ),
            verify: async query => {
              const result = await query(
                'SELECT 1 FROM site_memberships WHERE site_id=$1 AND user_id=$2 AND role_id=$3',
                [siteB, actorB.id, trailingRoleId]
              );
              assert.equal(result.rowCount, 0);
            },
          });

          await assertGroupCreationSerializesChange({
            label: 'secondary-role-lock-contention',
            description: 'concurrent capability change on a later selected-site role row',
            expectedStatus: 201,
            lockSql: 'SELECT id FROM roles WHERE id=$1 FOR UPDATE',
            lockParams: [trailingRoleId],
            mutate: client => client.query(
              "UPDATE roles SET capabilities=capabilities - 'content:create' WHERE id=$1",
              [trailingRoleId]
            ),
            restore: query => query(
              'UPDATE roles SET capabilities=$2::jsonb WHERE id=$1',
              [trailingRoleId, JSON.stringify(trailingRoleCapabilities)]
            ),
            verify: async query => {
              const result = await query('SELECT capabilities FROM roles WHERE id=$1', [trailingRoleId]);
              assert.equal(result.rows[0]?.capabilities.includes('content:create'), false);
            },
          });
        } finally {
          await pool.query(
            'DELETE FROM site_memberships WHERE site_id=$1 AND user_id=$2 AND role_id=$3',
            [siteB, actorB.id, additionalRole.rows[0].id]
          );
          await pool.query('DELETE FROM roles WHERE id=$1', [additionalRole.rows[0].id]);
        }

        const rollbackGroup = makeGroup('owner-insert-rollback');
        const triggerSuffix = randomUUID().replace(/-/g, '');
        const triggerName = `f1_57_reject_owner_${triggerSuffix}`;
        const functionName = `f1_57_reject_owner_fn_${triggerSuffix}`;
        const rollbackBeforeA = await snapshotCommunitySite(pool, siteA);
        const rollbackBeforeB = await snapshotCommunitySite(pool, siteB);
        let ownerFailureFunctionCreated = false;
        let ownerFailureTriggerCreated = false;
        try {
          await pool.query(
            `CREATE FUNCTION public.${functionName}() RETURNS trigger
               LANGUAGE plpgsql AS $body$
               BEGIN
                 RAISE EXCEPTION 'F1.57 forced owner-membership failure' USING ERRCODE = '23514';
               END;
               $body$`
          );
          ownerFailureFunctionCreated = true;
          await pool.query(
            `CREATE TRIGGER ${triggerName}
               BEFORE INSERT ON social_group_memberships
               FOR EACH ROW
               WHEN (NEW.user_id = '${actorB.id}'::uuid AND NEW.role = 'owner')
               EXECUTE FUNCTION public.${functionName}()`
          );
          ownerFailureTriggerCreated = true;

          const response = await fetch(groupsUrl, {
            method: 'POST',
            headers: groupHeaders,
            body: JSON.stringify(rollbackGroup),
          });
          assert.notEqual(response.status, 201, 'owner-membership failure must not return a successful group creation');
          const persisted = await pool.query(
            'SELECT id FROM social_groups WHERE site_id=$1 AND slug=$2',
            [siteB, rollbackGroup.slug]
          );
          assert.equal(persisted.rowCount, 0, 'owner-membership failure must roll back the group row');
          assert.deepEqual(await snapshotCommunitySite(pool, siteA), rollbackBeforeA);
          assert.deepEqual(await snapshotCommunitySite(pool, siteB), rollbackBeforeB);
        } finally {
          if (ownerFailureTriggerCreated) {
            await pool.query(`DROP TRIGGER IF EXISTS ${triggerName} ON social_group_memberships`);
          }
          if (ownerFailureFunctionCreated) {
            await pool.query(`DROP FUNCTION IF EXISTS public.${functionName}()`);
          }
          await deleteGroupBySlug(pool.query.bind(pool), rollbackGroup);
        }

        await pool.query(
          'UPDATE roles SET capabilities=$2::jsonb WHERE id=$1',
          [roleId, JSON.stringify(['site:manage'])]
        );
        try {
          await createGroupAndAssertOwner('site-manage-capability-control');
        } finally {
          await restoreCapabilities(pool.query.bind(pool));
        }

        await pool.query(
          'UPDATE roles SET capabilities=$2::jsonb WHERE id=$1',
          [roleId, JSON.stringify(['*'])]
        );
        try {
          await createGroupAndAssertOwner('wildcard-capability-control');
        } finally {
          await restoreCapabilities(pool.query.bind(pool));
        }

        const writeBoundaryRaces = [
          {
            label: 'membership-revoked',
            description: 'selected-site membership revocation after preflight',
            mutate: query => query(
              'DELETE FROM site_memberships WHERE site_id=$1 AND user_id=$2',
              [siteB, actorB.id]
            ),
            restore: query => query(
              'INSERT INTO site_memberships(site_id,user_id,role_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
              [siteB, actorB.id, roleId]
            ),
            verify: async query => {
              const result = await query(
                'SELECT 1 FROM site_memberships WHERE site_id=$1 AND user_id=$2',
                [siteB, actorB.id]
              );
              assert.equal(result.rowCount, 0);
            },
          },
          {
            label: 'account-disabled',
            description: 'creator account disablement after preflight',
            mutate: query => query(
              "UPDATE users SET status='disabled' WHERE id=$1",
              [actorB.id]
            ),
            restore: query => query(
              "UPDATE users SET status='active' WHERE id=$1",
              [actorB.id]
            ),
            verify: async query => {
              const result = await query('SELECT status FROM users WHERE id=$1', [actorB.id]);
              assert.equal(result.rows[0]?.status, 'disabled');
            },
          },
          {
            label: 'capability-revoked',
            description: 'content:create capability removal after preflight',
            mutate: query => query(
              "UPDATE roles SET capabilities=capabilities - 'content:create' WHERE id=$1",
              [roleId]
            ),
            restore: restoreCapabilities,
            verify: async query => {
              const result = await query('SELECT capabilities FROM roles WHERE id=$1', [roleId]);
              assert.equal(result.rows[0]?.capabilities.includes('content:create'), false);
              assert.equal(result.rows[0]?.capabilities.includes('site:manage'), false);
              assert.equal(result.rows[0]?.capabilities.includes('*'), false);
            },
          },
        ];

        for (const scenario of writeBoundaryRaces) {
          await assertGroupCreationRace(scenario);
        }

        const lockSerializationCases = [
          {
            label: 'site-lock-contention',
            description: 'site-row locking serializes membership removal before group-create locks',
            lockSql: 'SELECT id FROM sites WHERE id=$1 FOR UPDATE',
            lockParams: [siteB],
            writeQueryFragment: 'SELECT ID FROM SITES WHERE ID=$1 FOR KEY SHARE',
            blockedQueryFragment: 'SELECT id FROM sites WHERE id=$1 FOR KEY SHARE',
            mutate: client => client.query(
              'DELETE FROM site_memberships WHERE site_id=$1 AND user_id=$2',
              [siteB, actorB.id]
            ),
            restore: query => query(
              'INSERT INTO site_memberships(site_id,user_id,role_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
              [siteB, actorB.id, roleId]
            ),
            verify: async query => {
              const result = await query(
                'SELECT 1 FROM site_memberships WHERE site_id=$1 AND user_id=$2',
                [siteB, actorB.id]
              );
              assert.equal(result.rowCount, 0);
            },
          },
          {
            label: 'user-lock-contention',
            description: 'concurrent creator account disablement',
            lockSql: 'SELECT id FROM users WHERE id=$1 FOR UPDATE',
            lockParams: [actorB.id],
            mutate: client => client.query(
              "UPDATE users SET status='disabled' WHERE id=$1",
              [actorB.id]
            ),
            restore: query => query(
              "UPDATE users SET status='active' WHERE id=$1",
              [actorB.id]
            ),
            verify: async query => {
              const result = await query('SELECT status FROM users WHERE id=$1', [actorB.id]);
              assert.equal(result.rows[0]?.status, 'disabled');
            },
          },
          {
            label: 'membership-lock-contention',
            description: 'concurrent selected-site membership revocation',
            lockSql: 'SELECT user_id FROM site_memberships WHERE site_id=$1 AND user_id=$2 ORDER BY role_id FOR UPDATE',
            lockParams: [siteB, actorB.id],
            mutate: client => client.query(
              'DELETE FROM site_memberships WHERE site_id=$1 AND user_id=$2',
              [siteB, actorB.id]
            ),
            restore: query => query(
              'INSERT INTO site_memberships(site_id,user_id,role_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
              [siteB, actorB.id, roleId]
            ),
            verify: async query => {
              const result = await query(
                'SELECT 1 FROM site_memberships WHERE site_id=$1 AND user_id=$2',
                [siteB, actorB.id]
              );
              assert.equal(result.rowCount, 0);
            },
          },
          {
            label: 'role-lock-contention',
            description: 'concurrent removal of the creator effective capability',
            lockSql: 'SELECT id FROM roles WHERE id=$1 FOR UPDATE',
            lockParams: [roleId],
            mutate: client => client.query(
              "UPDATE roles SET capabilities=capabilities - 'content:create' WHERE id=$1",
              [roleId]
            ),
            restore: restoreCapabilities,
            verify: async query => {
              const result = await query('SELECT capabilities FROM roles WHERE id=$1', [roleId]);
              assert.equal(result.rows[0]?.capabilities.includes('content:create'), false);
            },
          },
        ];

        for (const scenario of lockSerializationCases) {
          await assertGroupCreationSerializesChange(scenario);
        }
      } finally {
        await restoreCapabilities(pool.query.bind(pool));
      }

      await assertSiteAUnchanged();
      await assertSiteBUnchanged();
    });

    await t.test('site B group listing and member reads do not reveal a foreign group', async () => {
      const response = await fetch(`${base}/api/v1/sites/${siteB}/community/groups`, { headers });
      const payload = await response.json();
      assert.equal(response.status, 200);
      assert.ok(payload.groups.some(group => group.id === groupB));
      assert.equal(payload.groups.some(group => group.id === groupA), false);
      assert.doesNotMatch(JSON.stringify(payload), /PRIVATE_SITE_A_GROUP_MARKER/);

      const members = await fetch(`${base}/api/v1/sites/${siteB}/community/groups/${groupA}/members`, { headers });
      assert.equal(members.status, 200);
      assert.deepEqual((await members.json()).members, []);
      await assertSiteAUnchanged();
    });

    await t.test('community group listing revalidates site membership before disclosing private group metadata', async () => {
      const siteABefore = await snapshotCommunitySite(pool, siteA);
      const siteBBefore = await snapshotCommunitySite(pool, siteB);
      const groupRowBefore = await pool.query(
        'SELECT id,site_id,slug,name,description,privacy,created_by,created_at FROM social_groups WHERE site_id=$1 AND id=$2',
        [siteB, privateGroupB],
      );
      const membershipRowsBefore = await pool.query(
        'SELECT group_id,user_id,role,status,created_at FROM social_group_memberships WHERE group_id=$1 ORDER BY user_id',
        [privateGroupB],
      );
      assert.equal(groupRowBefore.rowCount, 1);

      const activeResponse = await fetch(`${base}/api/v1/sites/${siteB}/community/groups`, { headers });
      assert.equal(activeResponse.status, 200, 'an active Site B member must retain group-list access');
      const activePayload = await activeResponse.json();
      const activePrivateGroup = activePayload.groups.find(group => group.id === privateGroupB);
      assert.ok(activePrivateGroup, 'the active-member positive control must include its private group');
      assert.equal(activePrivateGroup.privacy, 'private');
      assert.equal(activePrivateGroup.name, 'Site B Private Group Control');
      assert.equal(activePrivateGroup.member_count, 1, 'member_count must continue counting active group members');
      assert.equal(activePrivateGroup.my_status, 'active', 'my_status must remain bound to the authenticated actor');

      const revocationClient = await pool.connect();
      let revocationOpen = false;
      let groupsRequest;
      let groupsOutcome;
      let preflightCompleted;
      let resumePreflight;
      let preflightIntercepted = false;
      const preflight = new Promise(resolve => { preflightCompleted = resolve; });
      const preflightBarrier = new Promise(resolve => { resumePreflight = resolve; });
      authorizeSiteInterceptor = async args => {
        if (!preflightIntercepted && args[0] === actorB.id && args[1] === siteB && args[2] === 'content:read') {
          preflightIntercepted = true;
          preflightCompleted();
          await preflightBarrier;
        }
      };

      try {
        await revocationClient.query('BEGIN');
        revocationOpen = true;
        await revocationClient.query('SELECT id FROM sites WHERE id=$1 FOR UPDATE', [siteB]);
        await revocationClient.query('DELETE FROM site_memberships WHERE site_id=$1 AND user_id=$2', [siteB, actorB.id]);

        groupsRequest = fetch(`${base}/api/v1/sites/${siteB}/community/groups`, { headers })
          .then(async response => ({ status: response.status, payload: await response.json() }));
        const preflightObserved = await Promise.race([
          preflight.then(() => true),
          new Promise(resolve => setTimeout(() => resolve(false), 5000)),
        ]);
        assert.equal(preflightObserved, true, 'group-list request must reach the successful request-time site-membership preflight');

        // Resume the real group-list handler while the Site B revocation still holds the site row lock.
        resumePreflight();
        const earlyOutcome = await Promise.race([
          groupsRequest,
          new Promise(resolve => setTimeout(() => resolve(null), 100)),
        ]);
        const lockObserved = earlyOutcome
          ? false
          : await waitForDatabaseWriteLock(revocationClient, 'FOR KEY SHARE', 5000, { relationName: 'sites' });

        await revocationClient.query('COMMIT');
        revocationOpen = false;
        groupsOutcome = earlyOutcome || await groupsRequest;

        assert.equal(earlyOutcome, null, 'group rows and membership metadata must not be returned before site-membership revocation commits');
        assert.equal(lockObserved, true, 'group listing must serialize against site-membership revocation');
        assert.equal(groupsOutcome.status, 403, 'a revoked Site B member must not list retained groups');
        assert.equal(groupsOutcome.payload.code, 'ERR_VIRGOSCORPIO_HUB_TENANT_FORBIDDEN');
        assert.equal(Object.hasOwn(groupsOutcome.payload, 'groups'), false, 'the denied response must not include a group list');
        const deniedPayload = JSON.stringify(groupsOutcome.payload);
        for (const marker of [privateGroupB, 'Site B Private Group Control', 'member_count', 'my_status']) {
          assert.equal(deniedPayload.includes(marker), false, 'the denied response must not disclose private-group marker: ' + marker);
        }
      } finally {
        resumePreflight();
        authorizeSiteInterceptor = null;
        if (revocationOpen) await revocationClient.query('ROLLBACK').catch(() => {});
        if (groupsRequest && !groupsOutcome) groupsOutcome = await groupsRequest.catch(() => null);
        revocationClient.release();
        await pool.query(
          'INSERT INTO site_memberships(site_id,user_id,role_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
          [siteB, actorB.id, roleId],
        ).catch(() => {});
      }

      assert.deepEqual(await pool.query(
        'SELECT id,site_id,slug,name,description,privacy,created_by,created_at FROM social_groups WHERE site_id=$1 AND id=$2',
        [siteB, privateGroupB],
      ), groupRowBefore, 'private group storage must remain unchanged');
      assert.deepEqual(await pool.query(
        'SELECT group_id,user_id,role,status,created_at FROM social_group_memberships WHERE group_id=$1 ORDER BY user_id',
        [privateGroupB],
      ), membershipRowsBefore, 'group membership rows must remain unchanged');
      assert.deepEqual(await snapshotCommunitySite(pool, siteA), siteABefore, 'Site A community state must remain unchanged');
      assert.deepEqual(await snapshotCommunitySite(pool, siteB), siteBBefore, 'Site B community state must be restored');
      await assertSiteAUnchanged();
    });

    await t.test('group member reads revalidate community:moderate after a concurrent role change', async () => {
      let testRoleId = null;
      let revocationClient = null;
      let revocationOpen = false;
      let memberRequest = null;
      let memberOutcome = null;
      let preflightCompleted;
      let resumePreflight;
      let preflightIntercepted = false;
      const preflight = new Promise(resolve => { preflightCompleted = resolve; });
      const preflightBarrier = new Promise(resolve => { resumePreflight = resolve; });

      const originalRole = await pool.query(
        'SELECT capabilities FROM roles WHERE id=$1',
        [roleId],
      );
      assert.equal(originalRole.rowCount, 1);
      assert.ok(originalRole.rows[0].capabilities.includes('community:moderate'));

      const isolatedRole = await pool.query(
        'INSERT INTO roles(slug,label,capabilities) VALUES($1,$2,$3::jsonb) RETURNING id',
        [
          `tenant-community-read-${randomUUID().slice(0, 10)}`,
          'Tenant Community Read Race Moderator',
          JSON.stringify(originalRole.rows[0].capabilities),
        ],
      );
      testRoleId = isolatedRole.rows[0].id;

      await pool.query(
        'UPDATE site_memberships SET role_id=$3 WHERE site_id=$1 AND user_id=$2',
        [siteB, actorB.id, testRoleId],
      );
      await pool.query(
        "INSERT INTO social_group_memberships(group_id,user_id,role,status) VALUES($1,$2,'member','active')",
        [groupB, userB2.id],
      );

      const groupMembershipsBefore = await pool.query(
        'SELECT group_id,user_id,role,status,created_at FROM social_group_memberships WHERE group_id=$1 ORDER BY user_id',
        [groupB],
      );
      const activeModerator = await fetch(
        `${base}/api/v1/sites/${siteB}/community/groups/${groupB}/members`,
        { headers },
      );
      assert.equal(activeModerator.status, 200, 'an active moderator retains group member-read access');
      const activeModeratorPayload = await activeModerator.json();
      assert.ok(
        activeModeratorPayload.members.some(member => member.email === userB2.email),
        'the active moderator control must include the active group member',
      );

      authorizeSiteInterceptor = async args => {
        if (
          !preflightIntercepted &&
          args[0] === actorB.id &&
          args[1] === siteB &&
          args[2] === 'community:moderate'
        ) {
          preflightIntercepted = true;
          preflightCompleted();
          await preflightBarrier;
        }
      };

      try {
        memberRequest = fetch(
          `${base}/api/v1/sites/${siteB}/community/groups/${groupB}/members`,
          { headers },
        ).then(async response => ({
          status: response.status,
          payload: await response.json(),
        }));

        const preflightObserved = await Promise.race([
          preflight.then(() => true),
          new Promise(resolve => setTimeout(() => resolve(false), 5000)),
        ]);
        assert.equal(preflightObserved, true, 'member request must complete its request-time moderation-capability preflight');
        // Begin the independent revocation only after the request-time
        // capability preflight has succeeded and the real handler is paused.
        revocationClient = await pool.connect();
        await revocationClient.query('BEGIN');
        revocationOpen = true;
        await revocationClient.query(
          'SELECT id FROM roles WHERE id=$1 FOR UPDATE',
          [testRoleId],
        );
        await revocationClient.query(
          "UPDATE roles SET capabilities=capabilities-'community:moderate' WHERE id=$1",
          [testRoleId],
        );


        // Resume the real route while the independent role update is still
        // uncommitted. A direct non-transactional member SELECT does not wait
        // for the roles row and can disclose the active members' email fields.
        resumePreflight();
        const earlyOutcome = await Promise.race([
          memberRequest,
          new Promise(resolve => setTimeout(() => resolve(null), 500)),
        ]);
        const lockObserved = earlyOutcome
          ? false
          : await waitForDatabaseWriteLock(
            revocationClient,
            'FOR SHARE',
            5000,
            { relationName: 'roles' },
          );

        await revocationClient.query('COMMIT');
        revocationOpen = false;
        memberOutcome = earlyOutcome || await memberRequest;

        const memberEmailDisclosed = Boolean(
          memberOutcome.payload.members?.some(member => member.email === userB2.email),
        );
        assert.equal(
          memberEmailDisclosed,
          false,
          'a moderator whose capability was revoked must not receive group member email addresses',
        );
        assert.equal(lockObserved, true, 'member read must serialize against the current role capability row');
        assert.equal(memberOutcome.status, 403, 'a role whose moderation capability was revoked must be denied');
        assert.equal(
          memberOutcome.payload.code,
          'ERR_VIRGOSCORPIO_HUB_FORBIDDEN',
          'the existing capability-denial contract must be preserved',
        );

        const groupMembershipsAfter = await pool.query(
          'SELECT group_id,user_id,role,status,created_at FROM social_group_memberships WHERE group_id=$1 ORDER BY user_id',
          [groupB],
        );
        assert.deepEqual(groupMembershipsAfter.rows, groupMembershipsBefore.rows);
        await assertSiteAUnchanged();
      } finally {
        resumePreflight();
        authorizeSiteInterceptor = null;
        if (revocationOpen) await revocationClient.query('ROLLBACK').catch(() => {});
        if (memberRequest && !memberOutcome) memberOutcome = await memberRequest.catch(() => null);
        if (revocationClient) revocationClient.release();
        await pool.query(
          'UPDATE site_memberships SET role_id=$3 WHERE site_id=$1 AND user_id=$2',
          [siteB, actorB.id, roleId],
        ).catch(() => {});
        await pool.query(
          'DELETE FROM social_group_memberships WHERE group_id=$1 AND user_id=$2',
          [groupB, userB2.id],
        ).catch(() => {});
        if (testRoleId) {
          await pool.query('DELETE FROM roles WHERE id=$1', [testRoleId]).catch(() => {});
        }
      }

      await assertSiteAUnchanged();
      await assertSiteBUnchanged();
    });

    await t.test('foreign group join is rejected without creating a site B membership', async () => {
      const response = await fetch(`${base}/api/v1/sites/${siteB}/community/groups/${groupA}/join`, {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.equal(response.status, 404);
      assert.equal((await response.json()).code, 'ERR_VIRGOSCORPIO_HUB_GROUP_NOT_FOUND');
      const membership = await pool.query(
        'SELECT 1 FROM social_group_memberships WHERE group_id=$1 AND user_id=$2',
        [groupA, actorB.id]
      );
      assert.equal(membership.rows.length, 0);
      await assertSiteAUnchanged();
    });

    await t.test('private-group join retries preserve active, pending, and banned membership states', async () => {
      const activeRetrySnapshot = await snapshotCommunitySite(pool, siteB);
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const response = await fetch(`${base}/api/v1/sites/${siteB}/community/groups/${privateGroupB}/join`, {
          method: 'POST',
          headers: { ...headers, 'content-type': 'application/json' },
          body: JSON.stringify({}),
        });
        const payload = await response.json();
        assert.equal(response.status, 200);
        assert.equal(payload.membership.status, 'active', 'an active private-group member must not be downgraded to pending by retrying join');
        assert.equal(payload.membership.role, 'owner', 'rejoining must preserve the existing group role');
      }
      assert.deepEqual(
        await snapshotCommunitySite(pool, siteB),
        activeRetrySnapshot,
        'repeated active-member joins must not create notifications or other community side effects'
      );

      const pendingSession = await identity.login({
        email: userB2.email,
        password: 'Isolation-Password-2026',
        ip: '127.0.0.1',
        userAgent: 'tenant-community-private-group-pending-join-test',
      });
      assert.equal(pendingSession.mfaRequired, false);
      const pendingHeaders = {
        authorization: `Bearer ${pendingSession.token}`,
        'x-virgoscorpio-hub-site-id': siteB,
        'content-type': 'application/json',
      };
      const pendingRetrySnapshot = await snapshotCommunitySite(pool, siteB);
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const response = await fetch(`${base}/api/v1/sites/${siteB}/community/groups/${privateGroupB}/join`, {
          method: 'POST',
          headers: pendingHeaders,
          body: JSON.stringify({}),
        });
        const payload = await response.json();
        assert.equal(response.status, 200);
        assert.equal(payload.membership.status, 'pending', 'a pending private-group request must remain pending on retry');
        assert.equal(payload.membership.role, 'member');
      }
      assert.deepEqual(
        await snapshotCommunitySite(pool, siteB),
        pendingRetrySnapshot,
        'repeated pending-member joins must not create notifications or other community side effects'
      );

      const membershipBeforeBannedRetry = await pool.query(
        'UPDATE social_group_memberships SET status=$3 WHERE group_id=$1 AND user_id=$2 RETURNING status,role',
        [privateGroupB, userB2.id, 'banned']
      );
      assert.deepEqual(membershipBeforeBannedRetry.rows, [{ status: 'banned', role: 'member' }]);
      const bannedSnapshot = await snapshotCommunitySite(pool, siteB);
      const bannedRetry = await fetch(`${base}/api/v1/sites/${siteB}/community/groups/${privateGroupB}/join`, {
        method: 'POST',
        headers: pendingHeaders,
        body: JSON.stringify({}),
      });
      assert.equal(bannedRetry.status, 403);
      assert.equal((await bannedRetry.json()).code, 'ERR_VIRGOSCORPIO_HUB_GROUP_BANNED');
      assert.deepEqual(
        await snapshotCommunitySite(pool, siteB),
        bannedSnapshot,
        'a banned member retry must neither change the banned state nor create community side effects'
      );

      await pool.query(
        'UPDATE social_group_memberships SET status=$3 WHERE group_id=$1 AND user_id=$2',
        [privateGroupB, userB2.id, 'pending']
      );

      const publicJoinSession = await identity.login({
        email: userBPublicJoinControl.email,
        password: 'Isolation-Password-2026',
        ip: '127.0.0.1',
        userAgent: 'tenant-community-public-group-join-test',
      });
      assert.equal(publicJoinSession.mfaRequired, false);
      const publicJoinHeaders = {
        authorization: 'Bearer ' + publicJoinSession.token,
        'x-virgoscorpio-hub-site-id': siteB,
        'content-type': 'application/json',
      };

      const groupJoinMutations = [
        {
          description: 'site membership revoked after authorization',
          mutate: async query => {
            const r = await query('DELETE FROM site_memberships WHERE site_id=$1 AND user_id=$2 RETURNING role_id', [siteB, userBPublicJoinControl.id]);
            assert.ok(r.rows.length > 0);
          },
          restore: async query => query('INSERT INTO site_memberships(site_id,user_id,role_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING', [siteB, userBPublicJoinControl.id, roleId]),
        },
        {
          description: 'user disabled after authorization',
          mutate: async query => {
            const r = await query("UPDATE users SET status='disabled' WHERE id=$1 RETURNING id", [userBPublicJoinControl.id]);
            assert.equal(r.rows.length, 1);
          },
          restore: async query => query("UPDATE users SET status='active' WHERE id=$1", [userBPublicJoinControl.id]),
        },
      ];
      for (const scenario of groupJoinMutations) {
        const beforeA = await snapshotCommunitySite(pool, siteA);
        const beforeB = await snapshotCommunitySite(pool, siteB);
        const descriptor = Object.getOwnPropertyDescriptor(pool, 'query');
        const query = pool.query.bind(pool);
        const eligibility = await query('SELECT u.status, count(sm.role_id)::int AS membership_count FROM users u LEFT JOIN site_memberships sm ON sm.user_id=u.id AND sm.site_id=$1 WHERE u.id=$2 GROUP BY u.id,u.status', [siteB, userBPublicJoinControl.id]);
        assert.equal(eligibility.rows[0]?.status, 'active', scenario.description + ': actor is active before the injected race');
        assert.ok(eligibility.rows[0]?.membership_count > 0, scenario.description + ': actor has site membership before the injected race');
        let mutationStarted = false;
        let mutationApplied = false;
        pool.query = async (sql, params) => {
          if (!mutationApplied && typeof sql === 'string' && sql.toUpperCase().includes('INSERT INTO SOCIAL_GROUP_MEMBERSHIPS')) {
            mutationStarted = true;
            await scenario.mutate(query);
            mutationApplied = true;
          }
          return query(sql, params);
        };
        try {
          const response = await fetch(base + '/api/v1/sites/' + siteB + '/community/groups/' + freshPrivateGroupB + '/join', { method: 'POST', headers: publicJoinHeaders, body: JSON.stringify({}) });
          const payload = await response.json();
          assert.equal(mutationApplied, true, scenario.description + ': mutate immediately before final INSERT (response ' + response.status + ', code ' + payload.code + ')');
          assert.equal(response.status, 404, scenario.description + ': join must fail closed');
          assert.equal(payload.code, 'ERR_VIRGOSCORPIO_HUB_GROUP_NOT_FOUND');
          const q = await query('SELECT 1 FROM social_group_memberships WHERE group_id=$1 AND user_id=$2', [freshPrivateGroupB, userBPublicJoinControl.id]);
          assert.equal(q.rows.length, 0, scenario.description + ': group membership must not be persisted');
        } finally {
          if (descriptor) Object.defineProperty(pool, 'query', descriptor); else delete pool.query;
          if (mutationStarted) await scenario.restore(query);
          await query('DELETE FROM social_group_memberships WHERE group_id=$1 AND user_id=$2', [freshPrivateGroupB, userBPublicJoinControl.id]);
        }
        assert.deepEqual(await snapshotCommunitySite(pool, siteA), beforeA);
        assert.deepEqual(await snapshotCommunitySite(pool, siteB), beforeB);
      }
      {
        const beforeA = await snapshotCommunitySite(pool, siteA);
        const beforeB = await snapshotCommunitySite(pool, siteB);
        const descriptor = Object.getOwnPropertyDescriptor(pool, 'query');
        const query = pool.query.bind(pool);
        const client = await pool.connect();
        let transactionOpen = false;
        let requestPromise = null;
        let writeStarted = false;
        try {
          await client.query('BEGIN');
          transactionOpen = true;
          const locked = await client.query('SELECT role_id FROM site_memberships WHERE site_id=$1 AND user_id=$2 ORDER BY role_id FOR UPDATE', [siteB, userBPublicJoinControl.id]);
          assert.ok(locked.rowCount > 0, 'the join actor has a site-membership row to lock');
          pool.query = async (sql, params) => {
            if (!writeStarted && typeof sql === 'string' && sql.toUpperCase().includes('INSERT INTO SOCIAL_GROUP_MEMBERSHIPS')) writeStarted = true;
            return query(sql, params);
          };
          requestPromise = fetch(base + '/api/v1/sites/' + siteB + '/community/groups/' + freshPrivateGroupB + '/join', { method: 'POST', headers: publicJoinHeaders, body: JSON.stringify({}) });
          const writeDeadline = Date.now() + 5000;
          while (!writeStarted && Date.now() < writeDeadline) await new Promise(resolve => setTimeout(resolve, 20));
          assert.equal(writeStarted, true, 'group join reaches the final PostgreSQL write');
          let waitingOnLock = false;
          const lockDeadline = Date.now() + 5000;
          while (!waitingOnLock && Date.now() < lockDeadline) {
            const activity = await client.query("SELECT wait_event_type FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND query ILIKE '%INSERT INTO social_group_memberships%' ORDER BY query_start DESC LIMIT 1");
            waitingOnLock = activity.rows[0]?.wait_event_type === 'Lock';
            if (!waitingOnLock) await new Promise(resolve => setTimeout(resolve, 20));
          }
          assert.equal(waitingOnLock, true, 'group-join write waits for the locked site-membership row');
          const removed = await client.query('DELETE FROM site_memberships WHERE site_id=$1 AND user_id=$2 RETURNING role_id', [siteB, userBPublicJoinControl.id]);
          assert.ok(removed.rows.length > 0, 'competing transaction removes the locked site membership');
          await client.query('COMMIT');
          transactionOpen = false;
          const response = await requestPromise;
          const payload = await response.json();
          assert.equal(response.status, 404, 'join fails closed after the competing membership deletion commits');
          assert.equal(payload.code, 'ERR_VIRGOSCORPIO_HUB_GROUP_NOT_FOUND');
          const membership = await query('SELECT 1 FROM social_group_memberships WHERE group_id=$1 AND user_id=$2', [freshPrivateGroupB, userBPublicJoinControl.id]);
          assert.equal(membership.rows.length, 0, 'no group membership is created after the serialized revocation');
        } finally {
          if (transactionOpen) await client.query('ROLLBACK').catch(() => {});
          if (descriptor) Object.defineProperty(pool, 'query', descriptor); else delete pool.query;
          if (requestPromise) await requestPromise.catch(() => {});
          await query('DELETE FROM social_group_memberships WHERE group_id=$1 AND user_id=$2', [freshPrivateGroupB, userBPublicJoinControl.id]);
          await query('INSERT INTO site_memberships(site_id,user_id,role_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING', [siteB, userBPublicJoinControl.id, roleId]);
          client.release();
        }
        assert.deepEqual(await snapshotCommunitySite(pool, siteA), beforeA);
        assert.deepEqual(await snapshotCommunitySite(pool, siteB), beforeB);
      }
      const freshPrivateJoin = await fetch(
        base + '/api/v1/sites/' + siteB + '/community/groups/' + freshPrivateGroupB + '/join',
        { method: 'POST', headers: publicJoinHeaders, body: JSON.stringify({}) }
      );
      assert.equal(freshPrivateJoin.status, 200);
      const freshPrivatePayload = await freshPrivateJoin.json();
      assert.equal(freshPrivatePayload.membership.status, 'pending', 'a first-time private-group join must remain pending');
      assert.equal(freshPrivatePayload.membership.role, 'member');
      const freshPrivateJoinSnapshot = await snapshotCommunitySite(pool, siteB);
      const freshPrivateRetry = await fetch(
        base + '/api/v1/sites/' + siteB + '/community/groups/' + freshPrivateGroupB + '/join',
        { method: 'POST', headers: publicJoinHeaders, body: JSON.stringify({}) }
      );
      assert.equal(freshPrivateRetry.status, 200);
      const freshPrivateRetryPayload = await freshPrivateRetry.json();
      assert.equal(freshPrivateRetryPayload.membership.status, 'pending');
      assert.equal(freshPrivateRetryPayload.membership.role, 'member');
      assert.deepEqual(
        await snapshotCommunitySite(pool, siteB),
        freshPrivateJoinSnapshot,
        'retrying a fresh private-group request must not add notifications or unrelated community side effects'
      );

      const publicFirstJoin = await fetch(
        base + '/api/v1/sites/' + siteB + '/community/groups/' + groupB + '/join',
        { method: 'POST', headers: publicJoinHeaders, body: JSON.stringify({}) }
      );
      assert.equal(publicFirstJoin.status, 200);
      const publicFirstPayload = await publicFirstJoin.json();
      assert.equal(publicFirstPayload.membership.status, 'active', 'a first-time public-group join must remain active');
      assert.equal(publicFirstPayload.membership.role, 'member');
      const publicJoinSnapshot = await snapshotCommunitySite(pool, siteB);
      const publicRetry = await fetch(
        base + '/api/v1/sites/' + siteB + '/community/groups/' + groupB + '/join',
        { method: 'POST', headers: publicJoinHeaders, body: JSON.stringify({}) }
      );
      assert.equal(publicRetry.status, 200);
      const publicRetryPayload = await publicRetry.json();
      assert.equal(publicRetryPayload.membership.status, 'active', 'repeated public-group joins must remain active');
      assert.equal(publicRetryPayload.membership.role, 'member');
      assert.deepEqual(
        await snapshotCommunitySite(pool, siteB),
        publicJoinSnapshot,
        'repeated public-group joins must not add notifications or unrelated community side effects'
      );

      await pool.query(
        'DELETE FROM social_group_memberships WHERE group_id=ANY($1::uuid[]) AND user_id=$2',
        [[freshPrivateGroupB, groupB], userBPublicJoinControl.id]
      );
      await assertSiteAUnchanged();
      await assertSiteBUnchanged();
    });

    await t.test('foreign conversation list, messages, send, and read do not cross sites', async () => {
      const list = await fetch(`${base}/api/v1/sites/${siteB}/community/conversations`, { headers });
      const listed = await list.json();
      assert.equal(list.status, 200);
      assert.ok(listed.conversations.some(conversation => conversation.id === conversationB));
      assert.equal(listed.conversations.some(conversation => conversation.id === conversationA), false);

      const messageList = await fetch(`${base}/api/v1/sites/${siteB}/community/conversations/${conversationA}/messages`, { headers });
      assert.equal(messageList.status, 404);
      assert.equal((await messageList.json()).code, 'ERR_VIRGOSCORPIO_HUB_CONVERSATION_NOT_FOUND');

      const send = await fetch(`${base}/api/v1/sites/${siteB}/community/conversations/${conversationA}/messages`, {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({ body: 'Attempted cross-site message' }),
      });
      assert.equal(send.status, 404);
      assert.equal((await send.json()).code, 'ERR_VIRGOSCORPIO_HUB_CONVERSATION_NOT_FOUND');

      const read = await fetch(`${base}/api/v1/sites/${siteB}/community/conversations/${conversationA}/read`, {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.equal(read.status, 404);
      assert.equal((await read.json()).code, 'ERR_VIRGOSCORPIO_HUB_CONVERSATION_NOT_FOUND');

    });

    await t.test('direct conversation creation rejects foreign recipients without side effects and preserves same-site reuse', async () => {
      const foreignRecipientCreate = await fetch(`${base}/api/v1/sites/${siteB}/community/conversations`, {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({ recipientId: userA.id }),
      });
      const foreignRecipientPayload = await foreignRecipientCreate.json();
      const serializedForeignRecipientPayload = JSON.stringify(foreignRecipientPayload);
      assert.equal(foreignRecipientCreate.status, 404);
      assert.equal(foreignRecipientPayload.code, 'ERR_VIRGOSCORPIO_HUB_COMMUNITY_USER_NOT_FOUND');
      assert.ok(!serializedForeignRecipientPayload.includes(userA.id), 'the response must not disclose the foreign recipient ID');
      assert.ok(!serializedForeignRecipientPayload.includes(siteA), 'the response must not disclose the foreign site ID');
      assert.doesNotMatch(serializedForeignRecipientPayload, /PRIVATE_SITE_A|Site A Member/);
      await assertSiteAUnchanged();
      await assertSiteBUnchanged();

      const sameSiteReuse = await fetch(`${base}/api/v1/sites/${siteB}/community/conversations`, {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({ recipientId: userB2.id }),
      });
      assert.equal(sameSiteReuse.status, 200);
      const sameSiteReusePayload = await sameSiteReuse.json();
      assert.equal(sameSiteReusePayload.created, false);
      assert.equal(sameSiteReusePayload.conversation.id, conversationB);
      await assertSiteAUnchanged();
      await assertSiteBUnchanged();
    });

    await t.test('direct conversation creation rejects participants revoked after request preflight', async () => {
      // Session last-seen touches are intentionally fire-and-forget. A prior
      // authenticated request in this integration test may still have one in
      // flight when the next deterministic lock race starts. Drain those writes
      // before acquiring the blocker so the observed waiter is the post-preflight
      // site-row lock, not an unrelated auth_sessions update.
      async function waitForSessionTouchesToSettle(timeoutMs = 5000) {
        const deadline = Date.now() + timeoutMs;
        let idleSince = null;

        while (Date.now() < deadline) {
          const pending = await pool.query(
            `SELECT pid
               FROM pg_stat_activity
              WHERE datname=current_database()
                AND pid<>pg_backend_pid()
                AND query ILIKE 'UPDATE auth_sessions SET last_seen_at%'
                AND (state='active' OR wait_event_type='Lock')
              LIMIT 1`,
          );

          // pg.Pool exposes waitingCount for queries queued before they have a backend.
          if (pending.rows.length || pool.waitingCount > 0) {
            idleSince = null;
          } else if (idleSince === null) {
            idleSince = Date.now();
          } else if (Date.now() - idleSince >= 100) {
            return;
          }

          await new Promise(resolve => setTimeout(resolve, 20));
        }

        throw new Error('prior auth_sessions last-seen touches did not settle before the direct-conversation lock race');
      }

      async function lockSiteForParticipantRevalidation(client, siteId) {
        // The API acquires the direct-pair advisory lock after recipient preflight,
        // then takes this compatible site row lock before revalidating users and
        // memberships. Holding FOR UPDATE here pauses the request at that exact
        // post-preflight transaction boundary without intercepting authentication.
        return client.query(
          'SELECT id FROM sites WHERE id=$1 FOR UPDATE',
          [siteId],
        );
      }

      async function assertRevocationRace({
        description,
        blockerLock,
        blockingQueryFragment,
        blockingRelationName,
        mutate,
        restore,
      }) {
        // Give each race fresh participants. The recipient is intentionally never
        // authenticated, so no earlier request can leave a throttled session touch
        // queued ahead of the site-row barrier used to reproduce this race.
        const raceActor = await createUser('Site B Direct Conversation Race Actor', true);
        const raceRecipient = await createUser('Site B Direct Conversation Race Recipient');
        await pool.query(
          'INSERT INTO site_memberships(site_id,user_id,role_id) VALUES($1,$2,$3),($1,$4,$3)',
          [siteB, raceActor.id, roleId, raceRecipient.id],
        );
        const recipientId = raceRecipient.id;
        const siteAStateBefore = await snapshotCommunitySite(pool, siteA);
        const siteBStateBefore = await snapshotCommunitySite(pool, siteB);

        // Use a fresh actor session for each race so its throttled last-seen
        // touch cannot obscure the post-preflight site-row wait under test.
        const raceSession = await identity.login({
          email: raceActor.email,
          password: 'Isolation-Password-2026',
          ip: '127.0.0.1',
          userAgent: 'f1-69-direct-conversation-race',
        });
        const raceSessionState = await pool.query(
          `SELECT last_seen_at > now() - interval '1 minute' AS fresh
             FROM auth_sessions WHERE user_id=$1 AND revoked_at IS NULL`,
          [raceActor.id],
        );
        assert.equal(raceSessionState.rows.length, 1);
        assert.equal(raceSessionState.rows[0].fresh, true, 'race actor session must start within the touch throttle window');
        assert.equal(raceSession.mfaRequired, false);
        const raceHeaders = {
          ...headers,
          authorization: `Bearer ${raceSession.token}`,
        };

        // Keep the race actor session fresh before blocker acquisition.
        // Authentication now uses a DB-computed should_touch flag and skips
        // no-op last_seen_at writes for sessions touched within the last minute.
        const refreshedSession = await pool.query(
          'UPDATE auth_sessions SET last_seen_at=now() WHERE user_id=$1 AND revoked_at IS NULL RETURNING id',
          [raceActor.id],
        );
        assert.equal(refreshedSession.rows.length, 1, 'the race actor must have one active session before blocker acquisition');

        await waitForSessionTouchesToSettle();

        const blocker = await pool.connect();
        let requestPromise = null;
        let lockReleased = false;
        let mutationApplied = false;

        try {
          await blocker.query('BEGIN');
          await blockerLock(blocker, raceActor, raceRecipient);

          requestPromise = fetch(`${base}/api/v1/sites/${siteB}/community/conversations`, {
            method: 'POST',
            headers: { ...raceHeaders, 'content-type': 'application/json' },
            body: JSON.stringify({ recipientId }),
          });

          // The route's preflight and pair advisory lock both precede its site
          // FOR KEY SHARE row lock. The shared observer verifies the blocked
          // relation/tuple lock and blocker PID, not a potentially stale query string.
          const waitingOnSiteLock = await waitForDatabaseWriteLock(
            blocker,
            blockingQueryFragment,
            5000,
            { relationName: blockingRelationName },
          );
          if (!waitingOnSiteLock) {
            const blockerIdentity = await blocker.query('SELECT pg_backend_pid() AS pid');
            const [activity, earlyResponse] = await Promise.all([
              blocker.query(
                `SELECT a.pid,a.application_name,a.state,a.wait_event_type,a.wait_event,
                        a.backend_xid,a.xact_start,a.query_start,a.query,
                        pg_blocking_pids(a.pid) AS blocking_pids,
                        (SELECT json_agg(json_build_object(
                          'locktype',l.locktype,
                          'mode',l.mode,
                          'granted',l.granted,
                          'relation',l.relation::regclass::text,
                          'page',l.page,
                          'tuple',l.tuple,
                          'transactionid',l.transactionid::text,
                          'virtualxid',l.virtualxid,
                          'classid',l.classid,
                          'objid',l.objid,
                          'objsubid',l.objsubid
                        ) ORDER BY l.granted,l.locktype)
                           FROM pg_locks l WHERE l.pid=a.pid) AS locks
                   FROM pg_stat_activity a
                  WHERE a.datname=current_database()
                  ORDER BY a.query_start DESC LIMIT 30`,
              ),
              Promise.race([
                requestPromise.then(async response => ({
                  status: response.status,
                  body: await response.clone().text(),
                })),
                new Promise(resolve => setTimeout(() => resolve(null), 100)),
              ]),
            ]);
            assert.equal(
              waitingOnSiteLock,
              true,
              `${description}: post-preflight site-lock wait not observed; blockerPid=${blockerIdentity.rows[0]?.pid}; fragment=${blockingQueryFragment}; activity=${JSON.stringify(activity.rows)}; earlyResponse=${JSON.stringify(earlyResponse)}`,
            );
          }

          await mutate(blocker, raceActor, raceRecipient);
          mutationApplied = true;
          await blocker.query('COMMIT');
          lockReleased = true;

          const response = await requestPromise;
          const payload = await response.json();
          assert.equal(response.status, 404, description);
          assert.equal(payload.code, 'ERR_VIRGOSCORPIO_HUB_COMMUNITY_USER_NOT_FOUND');
          assert.doesNotMatch(JSON.stringify(payload), new RegExp(recipientId));

          assert.deepEqual(await snapshotCommunitySite(pool, siteA), siteAStateBefore);
          assert.deepEqual(await snapshotCommunitySite(pool, siteB), siteBStateBefore);

          const conversation = await pool.query(
            `SELECT c.id
               FROM social_conversations c
               JOIN social_conversation_members actor_member
                 ON actor_member.site_id=c.site_id AND actor_member.conversation_id=c.id
                AND actor_member.user_id=$2 AND actor_member.left_at IS NULL
               JOIN social_conversation_members recipient_member
                 ON recipient_member.site_id=c.site_id AND recipient_member.conversation_id=c.id
                AND recipient_member.user_id=$3 AND recipient_member.left_at IS NULL
              WHERE c.site_id=$1 AND c.conversation_type='direct'`,
            [siteB, raceActor.id, recipientId],
          );
          assert.deepEqual(conversation.rows, [], 'revoked participants must not gain a direct conversation');

          const createdNotifications = await pool.query(
            `SELECT id FROM social_notifications
              WHERE site_id=$1 AND user_id=$2
                AND notification_type='community.message.conversation_created'
                AND payload->>'fromUserId'=$3`,
            [siteB, recipientId, raceActor.id],
          );
          assert.deepEqual(createdNotifications.rows, [], 'denied creation must not emit recipient notifications');
        } finally {
          if (!lockReleased) {
            // On an assertion failure, deny the waiting request before releasing
            // the site row lock so a failed test cannot leak a successful write
            // into later scenarios or snapshots.
            if (requestPromise && !mutationApplied) {
              await mutate(blocker, raceActor, raceRecipient).then(() => {
                mutationApplied = true;
              }).catch(() => {});
            }
            await blocker.query(mutationApplied ? 'COMMIT' : 'ROLLBACK').catch(() => {});
          }
          if (requestPromise) await requestPromise.catch(() => {});
          blocker.release();
          await restore(raceActor, raceRecipient);
        }
      }

      await assertRevocationRace({
        description: 'recipient site-membership removal after preflight',
        blockerLock: client => lockSiteForParticipantRevalidation(client, siteB),
        blockingQueryFragment: 'FOR KEY SHARE',
        blockingRelationName: 'sites',
        mutate: (client, raceActor, raceRecipient) => client.query(
          'DELETE FROM site_memberships WHERE site_id=$1 AND user_id=$2',
          [siteB, raceRecipient.id],
        ),
        restore: (raceActor, raceRecipient) => pool.query(
          'INSERT INTO site_memberships(site_id,user_id,role_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
          [siteB, raceRecipient.id, roleId],
        ),
      });

      await assertRevocationRace({
        description: 'recipient account deactivation after preflight',
        blockerLock: client => lockSiteForParticipantRevalidation(client, siteB),
        blockingQueryFragment: 'FOR KEY SHARE',
        blockingRelationName: 'sites',
        mutate: (client, raceActor, raceRecipient) => client.query(
          "UPDATE users SET status='disabled' WHERE id=$1",
          [raceRecipient.id],
        ),
        restore: (raceActor, raceRecipient) => pool.query(
          "UPDATE users SET status='active' WHERE id=$1",
          [raceRecipient.id],
        ),
      });

      await assertRevocationRace({
        description: 'actor site-membership removal after preflight',
        blockerLock: client => lockSiteForParticipantRevalidation(client, siteB),
        blockingQueryFragment: 'FOR KEY SHARE',
        blockingRelationName: 'sites',
        mutate: (client, raceActor) => client.query(
          'DELETE FROM site_memberships WHERE site_id=$1 AND user_id=$2',
          [siteB, raceActor.id],
        ),
        restore: raceActor => pool.query(
          'INSERT INTO site_memberships(site_id,user_id,role_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
          [siteB, raceActor.id, roleId],
        ),
      });
    });

    await t.test('friendship requests reject foreign, invited, and disabled recipients without side effects', async () => {
      const blocks = await fetch(`${base}/api/v1/sites/${siteB}/community/blocks`, { headers });
      assert.equal(blocks.status, 200);
      assert.deepEqual((await blocks.json()).blocks, []);

      const createBlock = await fetch(`${base}/api/v1/sites/${siteB}/community/blocks`, {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({ userId: userA.id, reason: 'Cross-site block attempt' }),
      });
      assert.equal(createBlock.status, 404);
      assert.equal((await createBlock.json()).code, 'ERR_VIRGOSCORPIO_HUB_COMMUNITY_USER_NOT_FOUND');

      const removeBlock = await fetch(`${base}/api/v1/sites/${siteB}/community/blocks/${userA2.id}`, {
        method: 'DELETE',
        headers,
      });
      assert.equal(removeBlock.status, 404);
      assert.equal((await removeBlock.json()).code, 'ERR_VIRGOSCORPIO_HUB_BLOCK_NOT_FOUND');

      const friends = await fetch(`${base}/api/v1/sites/${siteB}/community/friends`, { headers });
      assert.equal(friends.status, 200);
      assert.deepEqual((await friends.json()).friendships, []);

      const createForeignFriend = await fetch(`${base}/api/v1/sites/${siteB}/community/friends/${userA.id}`, {
        method: 'POST',
        headers,
      });
      assert.equal(createForeignFriend.status, 404);
      assert.equal((await createForeignFriend.json()).code, 'ERR_VIRGOSCORPIO_HUB_COMMUNITY_USER_NOT_FOUND');

      const acceptForeign = await fetch(`${base}/api/v1/sites/${siteB}/community/friends/${userA.id}`, {
        method: 'PUT',
        headers,
      });
      assert.equal(acceptForeign.status, 404);
      assert.equal((await acceptForeign.json()).code, 'ERR_VIRGOSCORPIO_HUB_FRIEND_REQUEST_NOT_FOUND');
      await assertSiteAUnchanged();
      await assertSiteBUnchanged();

      const inactiveMemberships = await pool.query(
        'SELECT sm.user_id,u.status FROM site_memberships sm JOIN users u ON u.id=sm.user_id WHERE sm.site_id=$1 AND sm.user_id=ANY($2::uuid[]) ORDER BY u.status',
        [siteB, [userBInvited.id, userBDisabled.id]]
      );
      assert.deepEqual(
        inactiveMemberships.rows,
        [
          { user_id: userBDisabled.id, status: 'disabled' },
          { user_id: userBInvited.id, status: 'invited' },
        ],
        'both inactive recipient accounts deliberately retain Site B membership rows'
      );

      const createActiveFriend = await fetch(`${base}/api/v1/sites/${siteB}/community/friends/${userB2.id}`, {
        method: 'POST',
        headers,
      });
      assert.equal(createActiveFriend.status, 201);
      const activeFriendPayload = await createActiveFriend.json();
      assert.equal(activeFriendPayload.friendship.requester_id, actorB.id);
      assert.equal(activeFriendPayload.friendship.addressee_id, userB2.id);
      assert.equal(activeFriendPayload.friendship.status, 'pending');
      await assertSiteAUnchanged();

      const addresseeSession = await identity.login({
        email: userB2.email,
        password: 'Isolation-Password-2026',
        ip: '127.0.0.1',
        userAgent: 'tenant-community-friendship-acceptance-test',
      });
      assert.equal(addresseeSession.mfaRequired, false);
      const addresseeHeaders = {
        authorization: `Bearer ${addresseeSession.token}`,
        'x-virgoscorpio-hub-site-id': siteB,
      };
      const acceptActiveFriend = await fetch(`${base}/api/v1/sites/${siteB}/community/friends/${actorB.id}`, {
        method: 'PUT',
        headers: addresseeHeaders,
      });
      assert.equal(acceptActiveFriend.status, 200);
      const acceptedActiveFriendPayload = await acceptActiveFriend.json();
      assert.equal(acceptedActiveFriendPayload.friendship.requester_id, actorB.id);
      assert.equal(acceptedActiveFriendPayload.friendship.addressee_id, userB2.id);
      assert.equal(acceptedActiveFriendPayload.friendship.status, 'accepted');
      const siteBAfterActiveFriend = await snapshotCommunitySite(pool, siteB);
      const inactiveFriendshipAttempts = [];
      for (const recipient of [
        { user: userBInvited, expectedStatus: 'invited' },
        { user: userBDisabled, expectedStatus: 'disabled' },
      ]) {
        const response = await fetch(`${base}/api/v1/sites/${siteB}/community/friends/${recipient.user.id}`, {
          method: 'POST',
          headers,
        });
        inactiveFriendshipAttempts.push({
          recipient,
          status: response.status,
          payload: await response.json(),
        });
      }

      assert.deepEqual(
        inactiveFriendshipAttempts.map(attempt => attempt.status),
        [404, 404],
        'invited and disabled recipients must both be rejected'
      );
      for (const attempt of inactiveFriendshipAttempts) {
        assert.equal(attempt.payload.code, 'ERR_VIRGOSCORPIO_HUB_COMMUNITY_USER_NOT_FOUND');
        assert.doesNotMatch(JSON.stringify(attempt.payload), new RegExp(attempt.recipient.user.id));
        assert.doesNotMatch(JSON.stringify(attempt.payload), new RegExp(attempt.recipient.user.display_name));
      }
      assert.deepEqual(await snapshotCommunitySite(pool, siteA), before, 'inactive-recipient denials must not change Site A state');
      assert.deepEqual(
        await snapshotCommunitySite(pool, siteB),
        siteBAfterActiveFriend,
        'inactive-recipient denials must not create friendships or any other community side effects'
      );

      const inactiveRequesterSession = await identity.login({
        email: userBPublicJoinControl.email,
        password: 'Isolation-Password-2026',
        ip: '127.0.0.1',
        userAgent: 'tenant-community-inactive-friendship-requester-test',
      });
      assert.equal(inactiveRequesterSession.mfaRequired, false);
      const inactiveRequesterHeaders = {
        authorization: `Bearer ${inactiveRequesterSession.token}`,
        'x-virgoscorpio-hub-site-id': siteB,
      };
      const createPendingFriendship = await fetch(`${base}/api/v1/sites/${siteB}/community/friends/${userB2.id}`, {
        method: 'POST',
        headers: inactiveRequesterHeaders,
      });
      assert.equal(createPendingFriendship.status, 201);
      const pendingFriendshipPayload = await createPendingFriendship.json();
      assert.equal(pendingFriendshipPayload.friendship.requester_id, userBPublicJoinControl.id);
      assert.equal(pendingFriendshipPayload.friendship.addressee_id, userB2.id);
      assert.equal(pendingFriendshipPayload.friendship.status, 'pending');

      await pool.query("UPDATE users SET status='disabled' WHERE id=$1", [userBPublicJoinControl.id]);
      const beforeInactiveRequesterAcceptanceA = await snapshotCommunitySite(pool, siteA);
      const beforeInactiveRequesterAcceptanceB = await snapshotCommunitySite(pool, siteB);
      const acceptInactiveRequester = await fetch(`${base}/api/v1/sites/${siteB}/community/friends/${userBPublicJoinControl.id}`, {
        method: 'PUT',
        headers: addresseeHeaders,
      });
      assert.equal(acceptInactiveRequester.status, 404);
      const inactiveRequesterAcceptancePayload = await acceptInactiveRequester.json();
      assert.equal(inactiveRequesterAcceptancePayload.code, 'ERR_VIRGOSCORPIO_HUB_FRIEND_REQUEST_NOT_FOUND');
      assert.doesNotMatch(JSON.stringify(inactiveRequesterAcceptancePayload), new RegExp(userBPublicJoinControl.id));
      assert.doesNotMatch(JSON.stringify(inactiveRequesterAcceptancePayload), new RegExp(userBPublicJoinControl.display_name));
      assert.deepEqual(
        await snapshotCommunitySite(pool, siteA),
        beforeInactiveRequesterAcceptanceA,
        'accepting a friendship from an inactive requester must not change Site A state'
      );
      assert.deepEqual(
        await snapshotCommunitySite(pool, siteB),
        beforeInactiveRequesterAcceptanceB,
        'an inactive requester denial must leave the pending friendship and all Site B community state unchanged'
      );
    });

    await t.test('friendship acceptance revalidates the authenticated addressee at the write boundary', async t => {
      const acceptanceSession = await identity.login({
        email: userB2.email,
        password: 'Isolation-Password-2026',
        ip: '127.0.0.1',
        userAgent: 'tenant-community-friendship-acceptance-race-test',
      });
      assert.equal(acceptanceSession.mfaRequired, false);
      const acceptanceHeaders = {
        authorization: `Bearer ${acceptanceSession.token}`,
        'x-virgoscorpio-hub-site-id': siteB,
      };

      const scenarios = [
        {
          description: 'addressee account disabled after site authorization',
          mutate: query => query("UPDATE users SET status='disabled' WHERE id=$1", [userB2.id]),
          restore: query => query("UPDATE users SET status='active' WHERE id=$1", [userB2.id]),
          verify: async query => {
            const result = await query('SELECT status FROM users WHERE id=$1', [userB2.id]);
            assert.equal(result.rows[0].status, 'disabled');
          },
        },
        {
          description: 'addressee site membership revoked after site authorization',
          mutate: query => query(
            'DELETE FROM site_memberships WHERE site_id=$1 AND user_id=$2 RETURNING user_id',
            [siteB, userB2.id]
          ),
          restore: query => query(
            'INSERT INTO site_memberships(site_id,user_id,role_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
            [siteB, userB2.id, roleId]
          ),
          verify: async query => {
            const result = await query(
              'SELECT 1 FROM site_memberships WHERE site_id=$1 AND user_id=$2',
              [siteB, userB2.id]
            );
            assert.equal(result.rowCount, 0);
          },
        },
      ];

      for (const scenario of scenarios) {
        await t.test(scenario.description, async () => {
          await pool.query(
            "UPDATE social_friendships SET status='pending' WHERE site_id=$1 AND requester_id=$2 AND addressee_id=$3",
            [siteB, actorB.id, userB2.id]
          );
          const siteAStateBefore = await snapshotCommunitySite(pool, siteA);
          const siteBStateBefore = await snapshotCommunitySite(pool, siteB);
          const originalQueryDescriptor = Object.getOwnPropertyDescriptor(pool, 'query');
          const query = pool.query.bind(pool);
          let mutationApplied = false;

          pool.query = async (sql, params) => {
            if (
              !mutationApplied &&
              typeof sql === 'string' &&
              sql.toUpperCase().includes('UPDATE SOCIAL_FRIENDSHIPS')
            ) {
              await scenario.mutate(query);
              mutationApplied = true;
            }
            return query(sql, params);
          };

          try {
            const response = await fetch(`${base}/api/v1/sites/${siteB}/community/friends/${actorB.id}`, {
              method: 'PUT',
              headers: acceptanceHeaders,
            });
            const payload = await response.json();
            const serialized = JSON.stringify(payload);

            assert.equal(mutationApplied, true, 'eligibility change must run after preflight and before the final UPDATE');
            assert.equal(response.status, 404, 'an ineligible addressee must not accept a pending friendship');
            assert.equal(payload.code, 'ERR_VIRGOSCORPIO_HUB_FRIEND_REQUEST_NOT_FOUND');
            assert.equal(serialized.includes(actorB.id), false, 'requester ID must not be disclosed');
            assert.equal(serialized.includes(userB2.id), false, 'addressee ID must not be disclosed');
            assert.equal(serialized.includes(actorB.display_name), false, 'requester name must not be disclosed');
            assert.equal(serialized.includes(userB2.display_name), false, 'addressee name must not be disclosed');

            await scenario.verify(query);
            const friendship = await query(
              'SELECT status FROM social_friendships WHERE site_id=$1 AND requester_id=$2 AND addressee_id=$3',
              [siteB, actorB.id, userB2.id]
            );
            assert.deepEqual(friendship.rows, [{ status: 'pending' }], 'a denied acceptance must leave the request pending');
            assert.deepEqual(await snapshotCommunitySite(pool, siteA), siteAStateBefore);
            assert.deepEqual(await snapshotCommunitySite(pool, siteB), siteBStateBefore);
          } finally {
            if (originalQueryDescriptor) Object.defineProperty(pool, 'query', originalQueryDescriptor);
            else delete pool.query;
            if (mutationApplied) await scenario.restore(query);
            await query(
              "UPDATE social_friendships SET status='accepted' WHERE site_id=$1 AND requester_id=$2 AND addressee_id=$3",
              [siteB, actorB.id, userB2.id]
            );
          }
        });
      }
    });

    await t.test('friendship acceptance serializes concurrent addressee lifecycle changes', async t => {
      const acceptanceSession = await identity.login({
        email: userB2.email,
        password: 'Isolation-Password-2026',
        ip: '127.0.0.1',
        userAgent: 'tenant-community-friendship-acceptance-serialization-test',
      });
      assert.equal(acceptanceSession.mfaRequired, false);
      const acceptanceHeaders = {
        authorization: `Bearer ${acceptanceSession.token}`,
        'x-virgoscorpio-hub-site-id': siteB,
      };
      const scenarios = [
        {
          description: 'concurrent addressee account disablement',
          lockSql: 'SELECT id FROM users WHERE id=$1 FOR UPDATE',
          lockParams: [userB2.id],
          mutate: client => client.query("UPDATE users SET status='disabled' WHERE id=$1", [userB2.id]),
          restore: query => query("UPDATE users SET status='active' WHERE id=$1", [userB2.id]),
          verifyMutation: async query => {
            const result = await query('SELECT status FROM users WHERE id=$1', [userB2.id]);
            assert.equal(result.rows[0].status, 'disabled');
          },
        },
        {
          description: 'concurrent addressee membership revocation',
          lockSql: 'SELECT role_id FROM site_memberships WHERE site_id=$1 AND user_id=$2 ORDER BY role_id FOR UPDATE',
          lockParams: [siteB, userB2.id],
          mutate: client => client.query(
            'DELETE FROM site_memberships WHERE site_id=$1 AND user_id=$2',
            [siteB, userB2.id]
          ),
          restore: query => query(
            'INSERT INTO site_memberships(site_id,user_id,role_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
            [siteB, userB2.id, roleId]
          ),
          verifyMutation: async query => {
            const result = await query(
              'SELECT 1 FROM site_memberships WHERE site_id=$1 AND user_id=$2',
              [siteB, userB2.id]
            );
            assert.equal(result.rowCount, 0);
          },
        },
      ];

      for (const scenario of scenarios) {
        await t.test(scenario.description, async () => {
          await pool.query(
            "UPDATE social_friendships SET status='pending' WHERE site_id=$1 AND requester_id=$2 AND addressee_id=$3",
            [siteB, actorB.id, userB2.id]
          );
          try {
            await assertFriendshipWriteSerializesChange({
              ...scenario,
              method: 'PUT',
              targetUserId: actorB.id,
              requestHeaders: acceptanceHeaders,
              writeSql: 'UPDATE social_friendships',
              expectedCode: 'ERR_VIRGOSCORPIO_HUB_FRIEND_REQUEST_NOT_FOUND',
            });
          } finally {
            await pool.query(
              "UPDATE social_friendships SET status='accepted' WHERE site_id=$1 AND requester_id=$2 AND addressee_id=$3",
              [siteB, actorB.id, userB2.id]
            );
          }
        });
      }
    });

    await t.test('friendship creation revalidates both participants at the write boundary', async t => {
      await t.test('disabled addressee is rejected after the active-membership preflight', async () => {
        await assertFriendshipWriteRace({
          description: 'disabled addressee',
          mutation: query => query("UPDATE users SET status='disabled' WHERE id=$1", [userB2.id]),
          restore: query => query("UPDATE users SET status='active' WHERE id=$1", [userB2.id]),
          verifyMutation: async query => {
            const result = await query('SELECT status FROM users WHERE id=$1', [userB2.id]);
            assert.equal(result.rows[0].status, 'disabled');
          },
        });
      });

      await t.test('disabled requester is rejected after request authentication', async () => {
        await assertFriendshipWriteRace({
          description: 'disabled requester',
          mutation: query => query("UPDATE users SET status='disabled' WHERE id=$1", [actorB.id]),
          restore: query => query("UPDATE users SET status='active' WHERE id=$1", [actorB.id]),
          verifyMutation: async query => {
            const result = await query('SELECT status FROM users WHERE id=$1', [actorB.id]);
            assert.equal(result.rows[0].status, 'disabled');
          },
        });
      });

      await t.test('revoked addressee membership is rejected after the active-membership preflight', async () => {
        await assertFriendshipWriteRace({
          description: 'revoked addressee membership',
          mutation: query => query(
            'DELETE FROM site_memberships WHERE site_id=$1 AND user_id=$2',
            [siteB, userB2.id]
          ),
          restore: query => query(
            'INSERT INTO site_memberships(site_id,user_id,role_id) VALUES($1,$2,$3)',
            [siteB, userB2.id, roleId]
          ),
          verifyMutation: async query => {
            const result = await query(
              'SELECT 1 FROM site_memberships WHERE site_id=$1 AND user_id=$2',
              [siteB, userB2.id]
            );
            assert.equal(result.rowCount, 0);
          },
        });
      });

      await t.test('revoked requester membership is rejected after site authorization', async () => {
        await assertFriendshipWriteRace({
          description: 'revoked requester membership',
          mutation: query => query(
            'DELETE FROM site_memberships WHERE site_id=$1 AND user_id=$2',
            [siteB, actorB.id]
          ),
          restore: query => query(
            'INSERT INTO site_memberships(site_id,user_id,role_id) VALUES($1,$2,$3)',
            [siteB, actorB.id, roleId]
          ),
          verifyMutation: async query => {
            const result = await query(
              'SELECT 1 FROM site_memberships WHERE site_id=$1 AND user_id=$2',
              [siteB, actorB.id]
            );
            assert.equal(result.rowCount, 0);
          },
        });
      });
    });

    await t.test('friendship creation serializes concurrent participant changes', async t => {
      await t.test('account disablement waits for the locked participant user row', async () => {
        await assertFriendshipWriteSerializesChange({
          description: 'concurrent addressee disablement',
          lockSql: 'SELECT id FROM users WHERE id=$1 FOR UPDATE',
          lockParams: [userB2.id],
          mutate: client => client.query(
            "UPDATE users SET status='disabled' WHERE id=$1",
            [userB2.id]
          ),
          restore: query => query(
            "UPDATE users SET status='active' WHERE id=$1",
            [userB2.id]
          ),
          verifyMutation: async query => {
            const result = await query('SELECT status FROM users WHERE id=$1', [userB2.id]);
            assert.equal(result.rows[0].status, 'disabled');
          },
        });
      });

      await t.test('membership revocation waits for the locked participant membership row', async () => {
        await assertFriendshipWriteSerializesChange({
          description: 'concurrent addressee membership revocation',
          lockSql: 'SELECT user_id FROM site_memberships WHERE site_id=$1 AND user_id=$2 FOR UPDATE',
          lockParams: [siteB, userB2.id],
          mutate: client => client.query(
            'DELETE FROM site_memberships WHERE site_id=$1 AND user_id=$2',
            [siteB, userB2.id]
          ),
          restore: query => query(
            'INSERT INTO site_memberships(site_id,user_id,role_id) VALUES($1,$2,$3)',
            [siteB, userB2.id, roleId]
          ),
          verifyMutation: async query => {
            const result = await query(
              'SELECT 1 FROM site_memberships WHERE site_id=$1 AND user_id=$2',
              [siteB, userB2.id]
            );
            assert.equal(result.rowCount, 0);
          },
        });
      });
    });

    async function resetSiteBFriendship(query = pool.query.bind(pool)) {
      await query(
        `INSERT INTO social_friendships(site_id,requester_id,addressee_id,status)
         VALUES($1,$2,$3,'accepted')
         ON CONFLICT(site_id,requester_id,addressee_id)
         DO UPDATE SET status='accepted',updated_at=now()`,
        [siteB, actorB.id, userB2.id]
      );
    }

    await t.test('friendship removal revalidates the actor at the write boundary', async t => {
      const scenarios = [
        {
          description: 'disabled actor account after site authorization',
          mutation: query => query("UPDATE users SET status='disabled' WHERE id=$1", [actorB.id]),
          restore: query => query("UPDATE users SET status='active' WHERE id=$1", [actorB.id]),
          verifyMutation: async query => {
            const result = await query('SELECT status FROM users WHERE id=$1', [actorB.id]);
            assert.equal(result.rows[0].status, 'disabled');
          },
        },
        {
          description: 'revoked actor membership after site authorization',
          mutation: query => query(
            'DELETE FROM site_memberships WHERE site_id=$1 AND user_id=$2',
            [siteB, actorB.id]
          ),
          restore: query => query(
            'INSERT INTO site_memberships(site_id,user_id,role_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
            [siteB, actorB.id, roleId]
          ),
          verifyMutation: async query => {
            const result = await query(
              'SELECT 1 FROM site_memberships WHERE site_id=$1 AND user_id=$2',
              [siteB, actorB.id]
            );
            assert.equal(result.rowCount, 0);
          },
        },
      ];

      for (const scenario of scenarios) {
        await t.test(scenario.description, async () => {
          await resetSiteBFriendship();
          try {
            await assertFriendshipWriteRace({
              ...scenario,
              method: 'DELETE',
              targetUserId: userB2.id,
              requestHeaders: headers,
              writeSql: 'DELETE FROM social_friendships',
              expectedStatus: 200,
              expectedCode: null,
              expectedRemoved: false,
            });
          } finally {
            await resetSiteBFriendship();
          }
        });
      }
    });

    await t.test('friendship removal serializes concurrent actor lifecycle changes', async t => {
      const scenarios = [
        {
          description: 'concurrent actor account disablement',
          lockSql: 'SELECT id FROM users WHERE id=$1 FOR UPDATE',
          lockParams: [actorB.id],
          mutate: client => client.query(
            "UPDATE users SET status='disabled' WHERE id=$1",
            [actorB.id]
          ),
          restore: query => query(
            "UPDATE users SET status='active' WHERE id=$1",
            [actorB.id]
          ),
          verifyMutation: async query => {
            const result = await query('SELECT status FROM users WHERE id=$1', [actorB.id]);
            assert.equal(result.rows[0].status, 'disabled');
          },
        },
        {
          description: 'concurrent actor membership revocation',
          lockSql: 'SELECT role_id FROM site_memberships WHERE site_id=$1 AND user_id=$2 ORDER BY user_id,role_id FOR UPDATE',
          lockParams: [siteB, actorB.id],
          mutate: client => client.query(
            'DELETE FROM site_memberships WHERE site_id=$1 AND user_id=$2',
            [siteB, actorB.id]
          ),
          restore: query => query(
            'INSERT INTO site_memberships(site_id,user_id,role_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
            [siteB, actorB.id, roleId]
          ),
          verifyMutation: async query => {
            const result = await query(
              'SELECT 1 FROM site_memberships WHERE site_id=$1 AND user_id=$2',
              [siteB, actorB.id]
            );
            assert.equal(result.rowCount, 0);
          },
        },
      ];

      for (const scenario of scenarios) {
        await t.test(scenario.description, async () => {
          await resetSiteBFriendship();
          try {
            await assertFriendshipWriteSerializesChange({
              ...scenario,
              method: 'DELETE',
              targetUserId: userB2.id,
              requestHeaders: headers,
              writeSql: 'DELETE FROM social_friendships',
              expectedStatus: 200,
              expectedCode: null,
              expectedRemoved: false,
            });
          } finally {
            await resetSiteBFriendship();
          }
        });
      }
    });

    await t.test('friendship removal remains available for an inactive or departed counterpart', async t => {
      const scenarios = [
        {
          description: 'disabled counterpart account',
          mutate: query => query("UPDATE users SET status='disabled' WHERE id=$1", [userB2.id]),
          restore: query => query("UPDATE users SET status='active' WHERE id=$1", [userB2.id]),
          verifyMutation: async query => {
            const result = await query('SELECT status FROM users WHERE id=$1', [userB2.id]);
            assert.equal(result.rows[0].status, 'disabled');
          },
        },
        {
          description: 'revoked counterpart site membership',
          mutate: query => query(
            'DELETE FROM site_memberships WHERE site_id=$1 AND user_id=$2',
            [siteB, userB2.id]
          ),
          restore: query => query(
            'INSERT INTO site_memberships(site_id,user_id,role_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
            [siteB, userB2.id, roleId]
          ),
          verifyMutation: async query => {
            const result = await query(
              'SELECT 1 FROM site_memberships WHERE site_id=$1 AND user_id=$2',
              [siteB, userB2.id]
            );
            assert.equal(result.rowCount, 0);
          },
        },
      ];

      for (const scenario of scenarios) {
        await t.test(scenario.description, async () => {
          await resetSiteBFriendship();
          const query = pool.query.bind(pool);
          try {
            await scenario.mutate(query);
            await scenario.verifyMutation(query);

            const response = await fetch(`${base}/api/v1/sites/${siteB}/community/friends/${userB2.id}`, {
              method: 'DELETE',
              headers,
            });
            assert.equal(response.status, 200);
            assert.equal((await response.json()).removed, true);

            const retry = await fetch(`${base}/api/v1/sites/${siteB}/community/friends/${userB2.id}`, {
              method: 'DELETE',
              headers,
            });
            assert.equal(retry.status, 200);
            assert.equal((await retry.json()).removed, false);
            await assertSiteAUnchanged();
          } finally {
            await scenario.restore(query);
            await resetSiteBFriendship(query);
          }
        });
      }
    });

    await t.test('friendship create and accept remain single-row when participants have multiple site roles', async () => {
      const siteAStateBefore = await snapshotCommunitySite(pool, siteA);
      const additionalRoleResult = await pool.query(
        'INSERT INTO roles(slug,label,capabilities) VALUES($1,$2,$3::jsonb) RETURNING id',
        [
          `tenant-community-friendship-extra-${randomUUID().slice(0, 10)}`,
          'Tenant Community Additional Friendship Role',
          JSON.stringify([]),
        ]
      );
      const additionalRoleId = additionalRoleResult.rows[0].id;
      let siteBStateAfterRequest = null;

      try {
        await pool.query(
          'INSERT INTO site_memberships(site_id,user_id,role_id) VALUES($1,$2,$3),($1,$4,$3)',
          [siteB, actorB.id, additionalRoleId, userB2.id]
        );

        const response = await fetch(`${base}/api/v1/sites/${siteB}/community/friends/${userB2.id}`, {
          method: 'POST',
          headers,
        });
        assert.equal(response.status, 201);
        const payload = await response.json();
        assert.equal(payload.friendship.requester_id, actorB.id);
        assert.equal(payload.friendship.addressee_id, userB2.id);
        assert.equal(payload.friendship.status, 'accepted');

        let rows = await pool.query(
          'SELECT status FROM social_friendships WHERE site_id=$1 AND requester_id=$2 AND addressee_id=$3',
          [siteB, actorB.id, userB2.id]
        );
        assert.deepEqual(rows.rows, [{ status: 'accepted' }], 'multiple membership roles must still produce one friendship row');

        await pool.query(
          "UPDATE social_friendships SET status='pending' WHERE site_id=$1 AND requester_id=$2 AND addressee_id=$3",
          [siteB, actorB.id, userB2.id]
        );
        const acceptanceSession = await identity.login({
          email: userB2.email,
          password: 'Isolation-Password-2026',
          ip: '127.0.0.1',
          userAgent: 'tenant-community-friendship-multi-role-acceptance-test',
        });
        assert.equal(acceptanceSession.mfaRequired, false);
        const acceptanceHeaders = {
          authorization: `Bearer ${acceptanceSession.token}`,
          'x-virgoscorpio-hub-site-id': siteB,
        };
        const acceptance = await fetch(`${base}/api/v1/sites/${siteB}/community/friends/${actorB.id}`, {
          method: 'PUT',
          headers: acceptanceHeaders,
        });
        assert.equal(acceptance.status, 200);
        const acceptedPayload = await acceptance.json();
        assert.equal(acceptedPayload.friendship.requester_id, actorB.id);
        assert.equal(acceptedPayload.friendship.addressee_id, userB2.id);
        assert.equal(acceptedPayload.friendship.status, 'accepted');

        rows = await pool.query(
          'SELECT status FROM social_friendships WHERE site_id=$1 AND requester_id=$2 AND addressee_id=$3',
          [siteB, actorB.id, userB2.id]
        );
        assert.deepEqual(rows.rows, [{ status: 'accepted' }], 'multiple membership roles must still yield one accepted friendship row');
        siteBStateAfterRequest = await snapshotCommunitySite(pool, siteB);
      } finally {
        await pool.query(
          'DELETE FROM site_memberships WHERE site_id=$1 AND user_id=ANY($2::uuid[]) AND role_id=$3',
          [siteB, [actorB.id, userB2.id], additionalRoleId]
        );
        await pool.query('DELETE FROM roles WHERE id=$1', [additionalRoleId]);
      }

      assert.deepEqual(await snapshotCommunitySite(pool, siteA), siteAStateBefore);
      assert.deepEqual(await snapshotCommunitySite(pool, siteB), siteBStateAfterRequest);
    });

    await t.test('friendship listings revalidate site membership after a concurrent revocation', async () => {
      let friendTarget = null;
      let friendshipCreated = false;
      let siteBBefore = null;
      let revocationClient = null;
      let revocationOpen = false;
      let friendshipRequest = null;
      let friendshipOutcome = null;
      let preflightCompleted;
      let resumePreflight;
      let preflightIntercepted = false;
      const preflight = new Promise(resolve => { preflightCompleted = resolve; });
      const preflightBarrier = new Promise(resolve => { resumePreflight = resolve; });
      const siteABefore = await snapshotCommunitySite(pool, siteA);
      siteBBefore = await snapshotCommunitySite(pool, siteB);

      try {
        friendTarget = await createUser('Site B Friendship List Race Target');
        await pool.query(
          'INSERT INTO site_memberships(site_id,user_id,role_id) VALUES($1,$2,$3)',
          [siteB, friendTarget.id, roleId],
        );
        await pool.query(
          "INSERT INTO social_friendships(site_id,requester_id,addressee_id,status) VALUES($1,$2,$3,'accepted')",
          [siteB, actorB.id, friendTarget.id],
        );
        friendshipCreated = true;
        const activeMember = await fetch(base + '/api/v1/sites/' + siteB + '/community/friends', { headers });
        assert.equal(activeMember.status, 200, 'an active site member retains friendship-list access');
        const activePayload = await activeMember.json();
        assert.ok(
          activePayload.friendships.some(friendship => friendship.requester_id === actorB.id && friendship.addressee_id === friendTarget.id),
          'the active-member control must include the Site B friendship',
        );

        authorizeSiteInterceptor = async args => {
          if (!preflightIntercepted && args[0] === actorB.id && args[1] === siteB && args[2] === 'content:read') {
            preflightIntercepted = true;
            preflightCompleted();
            await preflightBarrier;
          }
        };

        friendshipRequest = fetch(base + '/api/v1/sites/' + siteB + '/community/friends', { headers })
          .then(async response => ({ status: response.status, payload: await response.json() }));
        const preflightObserved = await Promise.race([
          preflight.then(() => true),
          new Promise(resolve => setTimeout(() => resolve(false), 5000)),
        ]);
        assert.equal(preflightObserved, true, 'friendship-list request must complete its request-time site-membership preflight');

        // Revoke Site B membership only after the actual route preflight has succeeded.
        revocationClient = await pool.connect();
        await revocationClient.query('BEGIN');
        revocationOpen = true;
        await revocationClient.query('SELECT id FROM sites WHERE id=$1 FOR UPDATE', [siteB]);
        await revocationClient.query('DELETE FROM site_memberships WHERE site_id=$1 AND user_id=$2', [siteB, actorB.id]);

        resumePreflight();
        const earlyOutcome = await Promise.race([
          friendshipRequest,
          new Promise(resolve => setTimeout(() => resolve(null), 500)),
        ]);
        assert.equal(earlyOutcome, null, 'friendship details must not be returned while site-membership revocation is uncommitted');
        const lockObserved = earlyOutcome
          ? false
          : await waitForDatabaseWriteLock(revocationClient, 'FOR KEY SHARE', 5000, { relationName: 'sites' });

        await revocationClient.query('COMMIT');
        revocationOpen = false;
        friendshipOutcome = earlyOutcome || await friendshipRequest;

        assert.equal(lockObserved, true, 'friendship listing must serialize against site membership revocation');
        assert.equal(friendshipOutcome.status, 403, 'a revoked site member must not list retained friendship rows');
        assert.equal(friendshipOutcome.payload.code, 'ERR_VIRGOSCORPIO_HUB_TENANT_FORBIDDEN');
        assert.equal(Object.hasOwn(friendshipOutcome.payload, 'friendships'), false, 'the denied response must not include friendship records');
        assert.equal(JSON.stringify(friendshipOutcome.payload).includes(friendTarget.email), false, 'the denied response must not disclose participant email');
        assert.equal(JSON.stringify(friendshipOutcome.payload).includes(friendTarget.display_name), false, 'the denied response must not disclose participant display names');
        await assertSiteAUnchanged();
      } finally {
        resumePreflight();
        authorizeSiteInterceptor = null;
        if (revocationOpen) await revocationClient.query('ROLLBACK').catch(() => {});
        if (friendshipRequest && !friendshipOutcome) friendshipOutcome = await friendshipRequest.catch(() => null);
        if (revocationClient) revocationClient.release();
        await pool.query(
          'INSERT INTO site_memberships(site_id,user_id,role_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
          [siteB, actorB.id, roleId],
        ).catch(() => {});
        if (friendshipCreated) await pool.query('DELETE FROM social_friendships WHERE site_id=$1 AND requester_id=$2 AND addressee_id=$3', [siteB, actorB.id, friendTarget.id]).catch(() => {});
        if (friendTarget) await pool.query('DELETE FROM site_memberships WHERE site_id=$1 AND user_id=$2', [siteB, friendTarget.id]).catch(() => {});
      }

      await assertSiteAUnchanged();
      assert.deepEqual(await snapshotCommunitySite(pool, siteB), siteBBefore, 'friendship and community rows must be unchanged after cleanup');
      if (friendTarget) await pool.query('DELETE FROM users WHERE id=$1', [friendTarget.id]);
    });

    await t.test('friendship create preserves an existing blocked state on conflict', async () => {
      const blockedRecipient = await createUser('Site B Blocked Friendship Recipient');
      const siteAStateBeforeBlockedRetry = await snapshotCommunitySite(pool, siteA);
      const siteBStateBeforeBlockedRetry = await snapshotCommunitySite(pool, siteB);
      try {
        await pool.query(
          'INSERT INTO site_memberships(site_id,user_id,role_id) VALUES($1,$2,$3)',
          [siteB, blockedRecipient.id, roleId]
        );
        await pool.query(
          "INSERT INTO social_friendships(site_id,requester_id,addressee_id,status) VALUES($1,$2,$3,'blocked')",
          [siteB, actorB.id, blockedRecipient.id]
        );

        const response = await fetch(`${base}/api/v1/sites/${siteB}/community/friends/${blockedRecipient.id}`, {
          method: 'POST',
          headers,
        });
        assert.equal(response.status, 201);
        const payload = await response.json();
        assert.equal(payload.friendship.status, 'blocked');

        const rows = await pool.query(
          'SELECT status FROM social_friendships WHERE site_id=$1 AND requester_id=$2 AND addressee_id=$3',
          [siteB, actorB.id, blockedRecipient.id]
        );
        assert.deepEqual(rows.rows, [{ status: 'blocked' }], 'conflict upsert must retain one blocked friendship');
      } finally {
        await pool.query(
          'DELETE FROM social_friendships WHERE site_id=$1 AND requester_id=$2 AND addressee_id=$3',
          [siteB, actorB.id, blockedRecipient.id]
        );
        await pool.query(
          'DELETE FROM site_memberships WHERE site_id=$1 AND user_id=$2',
          [siteB, blockedRecipient.id]
        );
        await pool.query('DELETE FROM users WHERE id=$1', [blockedRecipient.id]);
      }

      assert.deepEqual(await snapshotCommunitySite(pool, siteA), siteAStateBeforeBlockedRetry);
      assert.deepEqual(await snapshotCommunitySite(pool, siteB), siteBStateBeforeBlockedRetry);
    });

    await t.test('block listings revalidate site membership before disclosing retained block details', async () => {
      let blockedTarget = null;
      let blockCreated = false;
      let revocationClient = null;
      let revocationOpen = false;
      let blocksRequest = null;
      let blocksOutcome = null;
      let preflightCompleted;
      let resumePreflight;
      let preflightIntercepted = false;
      const preflight = new Promise(resolve => { preflightCompleted = resolve; });
      const preflightBarrier = new Promise(resolve => { resumePreflight = resolve; });
      const siteABefore = await snapshotCommunitySite(pool, siteA);
      const siteBBefore = await snapshotCommunitySite(pool, siteB);

      try {
        blockedTarget = await createUser('Site B Block List Target');
        await pool.query(
          'INSERT INTO site_memberships(site_id,user_id,role_id) VALUES($1,$2,$3)',
          [siteB, blockedTarget.id, roleId],
        );
        await pool.query(
          'INSERT INTO social_blocks(site_id,blocker_id,blocked_id,reason) VALUES($1,$2,$3,$4)',
          [siteB, actorB.id, blockedTarget.id, 'F1.84 private block reason marker'],
        );
        blockCreated = true;

        const activeList = await fetch(base + '/api/v1/sites/' + siteB + '/community/blocks', { headers });
        assert.equal(activeList.status, 200, 'an active site member must retain block-list access');
        const activePayload = await activeList.json();
        const expectedBlock = activePayload.blocks.find(block => block.user_id === blockedTarget.id);
        assert.ok(expectedBlock, 'the active-member control must include the Site B block');
        assert.equal(expectedBlock.display_name, blockedTarget.display_name);
        assert.equal(expectedBlock.reason, 'F1.84 private block reason marker');

        authorizeSiteInterceptor = async args => {
          if (!preflightIntercepted && args[0] === actorB.id && args[1] === siteB && args[2] === 'content:read') {
            preflightIntercepted = true;
            preflightCompleted();
            await preflightBarrier;
          }
        };

        blocksRequest = fetch(base + '/api/v1/sites/' + siteB + '/community/blocks', { headers })
          .then(async response => ({ status: response.status, payload: await response.json() }));
        const preflightObserved = await Promise.race([
          preflight.then(() => true),
          new Promise(resolve => setTimeout(() => resolve(false), 5000)),
        ]);
        assert.equal(preflightObserved, true, 'block-list request must reach the successful request-time site-membership preflight');

        // Revoke Site B membership only after the real route has passed request-time authorization.
        revocationClient = await pool.connect();
        await revocationClient.query('BEGIN');
        revocationOpen = true;
        await revocationClient.query('SELECT id FROM sites WHERE id=$1 FOR UPDATE', [siteB]);
        await revocationClient.query('DELETE FROM site_memberships WHERE site_id=$1 AND user_id=$2', [siteB, actorB.id]);

        resumePreflight();
        const earlyOutcome = await Promise.race([
          blocksRequest,
          new Promise(resolve => setTimeout(() => resolve(null), 100)),
        ]);
        const lockObserved = earlyOutcome
          ? false
          : await waitForDatabaseWriteLock(revocationClient, 'FOR KEY SHARE', 5000, { relationName: 'sites' });

        await revocationClient.query('COMMIT');
        revocationOpen = false;
        blocksOutcome = earlyOutcome || await blocksRequest;

        assert.equal(earlyOutcome, null, 'block rows and blocked-user details must not be returned before membership revocation commits');
        assert.equal(lockObserved, true, 'block listing must serialize against site membership revocation');
        assert.equal(blocksOutcome.status, 403, 'a revoked site member must not list retained block rows');
        assert.equal(blocksOutcome.payload.code, 'ERR_VIRGOSCORPIO_HUB_TENANT_FORBIDDEN');
        assert.equal(Object.hasOwn(blocksOutcome.payload, 'blocks'), false, 'the denied response must not include block records');
        const deniedPayload = JSON.stringify(blocksOutcome.payload);
        assert.equal(deniedPayload.includes(blockedTarget.id), false, 'the denied response must not disclose blocked-user IDs');
        assert.equal(deniedPayload.includes(blockedTarget.display_name), false, 'the denied response must not disclose blocked-user display names');
        assert.equal(deniedPayload.includes('F1.84 private block reason marker'), false, 'the denied response must not disclose block reasons');
      } finally {
        resumePreflight();
        authorizeSiteInterceptor = null;
        if (revocationOpen) await revocationClient.query('ROLLBACK').catch(() => {});
        if (blocksRequest && !blocksOutcome) blocksOutcome = await blocksRequest.catch(() => null);
        if (revocationClient) revocationClient.release();
        await pool.query(
          'INSERT INTO site_memberships(site_id,user_id,role_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
          [siteB, actorB.id, roleId],
        ).catch(() => {});
        if (blockCreated && blockedTarget) {
          await pool.query('DELETE FROM social_blocks WHERE site_id=$1 AND blocker_id=$2 AND blocked_id=$3', [siteB, actorB.id, blockedTarget.id]).catch(() => {});
        }
        if (blockedTarget) await pool.query('DELETE FROM site_memberships WHERE site_id=$1 AND user_id=$2', [siteB, blockedTarget.id]).catch(() => {});
      }

      await assertSiteAUnchanged();
      assert.deepEqual(await snapshotCommunitySite(pool, siteA), siteABefore, 'Site A community state must remain unchanged');
      assert.deepEqual(await snapshotCommunitySite(pool, siteB), siteBBefore, 'Site B block and community state must be restored');
      if (blockedTarget) await pool.query('DELETE FROM users WHERE id=$1', [blockedTarget.id]);
    });

    await t.test('foreign report target and review IDs cannot reveal or change site A reports', async () => {
      const reports = await fetch(`${base}/api/v1/sites/${siteB}/community/reports`, { headers });
      assert.equal(reports.status, 200);
      assert.deepEqual((await reports.json()).reports, []);

      const createReport = await fetch(`${base}/api/v1/sites/${siteB}/community/reports`, {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({ targetType: 'user', targetId: userA.id, category: 'harassment', detail: 'Cross-site report attempt' }),
      });
      assert.equal(createReport.status, 404);
      assert.equal((await createReport.json()).code, 'ERR_VIRGOSCORPIO_HUB_REPORT_TARGET_NOT_FOUND');

      const review = await fetch(`${base}/api/v1/sites/${siteB}/community/reports/${reportA}`, {
        method: 'PATCH',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({ status: 'dismissed', moderationNote: 'Cross-site review attempt' }),
      });
      assert.equal(review.status, 404);
      assert.equal((await review.json()).code, 'ERR_VIRGOSCORPIO_HUB_REPORT_NOT_FOUND');
      await assertSiteAUnchanged();
    });

    await t.test('report listings revalidate community:moderate after a concurrent role change', async () => {
      let reportRoleId = null;
      let revocationClient = null;
      let revocationOpen = false;
      let reportRequest = null;
      let reportOutcome = null;
      let preflightCompleted;
      let resumePreflight;
      let preflightIntercepted = false;
      const preflight = new Promise(resolve => { preflightCompleted = resolve; });
      const preflightBarrier = new Promise(resolve => { resumePreflight = resolve; });
      const siteABefore = await snapshotCommunitySite(pool, siteA);
      const siteBBefore = await snapshotCommunitySite(pool, siteB);
      let reportId = null;
      try {
        const originalRole = await pool.query('SELECT capabilities FROM roles WHERE id=$1', [roleId]);
        assert.equal(originalRole.rowCount, 1);
        assert.ok(originalRole.rows[0].capabilities.includes('community:moderate'));
        const isolatedRole = await pool.query(
          'INSERT INTO roles(slug,label,capabilities) VALUES($1,$2,$3::jsonb) RETURNING id',
          ['tenant-community-report-read-' + randomUUID().slice(0, 10), 'Tenant Community Report Read Moderator', JSON.stringify(originalRole.rows[0].capabilities)],
        );
        reportRoleId = isolatedRole.rows[0].id;
        await pool.query('UPDATE site_memberships SET role_id=$3 WHERE site_id=$1 AND user_id=$2', [siteB, actorB.id, reportRoleId]);
        const privateDetail = 'SITE_B_REPORT_PRIVATE_DETAIL_' + randomUUID();
        const reportResult = await pool.query(
          'INSERT INTO social_reports(site_id,reporter_id,target_type,target_id,category,detail,status) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id',
          [siteB, userB2.id, 'user', userB2.id, 'harassment', privateDetail, 'open'],
        );
        reportId = reportResult.rows[0].id;
        const activeModerator = await fetch(base + '/api/v1/sites/' + siteB + '/community/reports', { headers });
        assert.equal(activeModerator.status, 200, 'an active moderator retains report-list access');
        const activePayload = await activeModerator.json();
        assert.ok(activePayload.reports.some(report => report.id === reportId && report.detail === privateDetail), 'the active moderator control includes the Site B report details');
        authorizeSiteInterceptor = async args => {
          if (!preflightIntercepted && args[0] === actorB.id && args[1] === siteB && args[2] === 'community:moderate') {
            preflightIntercepted = true;
            preflightCompleted();
            await preflightBarrier;
          }
        };
        reportRequest = fetch(base + '/api/v1/sites/' + siteB + '/community/reports', { headers })
          .then(async response => ({ status: response.status, payload: await response.json() }));
        const preflightObserved = await Promise.race([
          preflight.then(() => true),
          new Promise(resolve => setTimeout(() => resolve(false), 5000)),
        ]);
        assert.equal(preflightObserved, true, 'report-list request must complete its request-time moderation-capability preflight');
        // Revoke the isolated moderator role only after preflight has succeeded.
        revocationClient = await pool.connect();
        await revocationClient.query('BEGIN');
        revocationOpen = true;
        await revocationClient.query('SELECT id FROM roles WHERE id=$1 FOR UPDATE', [reportRoleId]);
        await revocationClient.query("UPDATE roles SET capabilities=capabilities-'community:moderate' WHERE id=$1", [reportRoleId]);
        resumePreflight();
        const earlyOutcome = await Promise.race([
          reportRequest,
          new Promise(resolve => setTimeout(() => resolve(null), 500)),
        ]);
        const lockObserved = earlyOutcome
          ? false
          : await waitForDatabaseWriteLock(revocationClient, 'FOR SHARE', 5000, { relationName: 'roles' });
        await revocationClient.query('COMMIT');
        revocationOpen = false;
        reportOutcome = earlyOutcome || await reportRequest;
        const reportDetailsDisclosed = Boolean(reportOutcome.payload.reports?.some(report => report.id === reportId));
        assert.equal(reportDetailsDisclosed, false, 'a moderator whose capability was revoked must not receive community report details');
        assert.equal(lockObserved, true, 'report listing must serialize against the current role capability row');
        assert.equal(reportOutcome.status, 403, 'a role whose moderation capability was revoked must be denied');
        assert.equal(reportOutcome.payload.code, 'ERR_VIRGOSCORPIO_HUB_FORBIDDEN');
        assert.equal(Object.hasOwn(reportOutcome.payload, 'reports'), false, 'the denied response must not include report records');
      } finally {
        resumePreflight();
        authorizeSiteInterceptor = null;
        if (revocationOpen) await revocationClient.query('ROLLBACK').catch(() => {});
        if (reportRequest && !reportOutcome) reportOutcome = await reportRequest.catch(() => null);
        if (revocationClient) revocationClient.release();
        if (reportRoleId) {
          await pool.query('UPDATE site_memberships SET role_id=$3 WHERE site_id=$1 AND user_id=$2', [siteB, actorB.id, roleId]).catch(() => {});
          if (reportId) await pool.query('DELETE FROM social_reports WHERE site_id=$1 AND id=$2', [siteB, reportId]).catch(() => {});
          await pool.query('DELETE FROM roles WHERE id=$1', [reportRoleId]).catch(() => {});
        }
      }
      assert.deepEqual(await snapshotCommunitySite(pool, siteA), siteABefore);
      assert.deepEqual(await snapshotCommunitySite(pool, siteB), siteBBefore);
      await assertSiteAUnchanged();
    });

    await t.test('foreign moderation IDs cannot hide site A activity or emit audit rows', async () => {
      const response = await fetch(`${base}/api/v1/sites/${siteB}/community/moderation`, {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({ targetType: 'activity', targetId: activityA, action: 'hide', reason: 'Cross-site moderation attempt' }),
      });
      assert.equal(response.status, 404);
      assert.equal((await response.json()).code, 'ERR_VIRGOSCORPIO_HUB_MODERATION_TARGET_NOT_FOUND');

      const foreignMessage = await fetch(`${base}/api/v1/sites/${siteB}/community/moderation`, {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({ targetType: 'message', targetId: messageA, action: 'hide', reason: 'Cross-site message moderation attempt' }),
      });
      assert.equal(foreignMessage.status, 404);
      assert.equal((await foreignMessage.json()).code, 'ERR_VIRGOSCORPIO_HUB_MODERATION_TARGET_NOT_FOUND');
      await assertSiteAUnchanged();
    });

    await t.test('notification reads are bounded by both site and recipient', async () => {
      const inbox = await fetch(`${base}/api/v1/sites/${siteB}/community/notifications`, { headers });
      const inboxPayload = await inbox.json();
      assert.equal(inbox.status, 200);
      assert.ok(inboxPayload.notifications.some(item => item.id === notificationB));
      assert.equal(inboxPayload.notifications.some(item => item.id === notificationA), false);

      const readForeign = await fetch(`${base}/api/v1/sites/${siteB}/community/notifications/${notificationA}/read`, {
        method: 'POST',
        headers,
      });
      assert.equal(readForeign.status, 404);
      assert.equal((await readForeign.json()).code, 'ERR_VIRGOSCORPIO_HUB_NOTIFICATION_NOT_FOUND');

      const readAll = await fetch(`${base}/api/v1/sites/${siteB}/community/notifications/read-all`, {
        method: 'POST',
        headers,
      });
      assert.equal(readAll.status, 200);
      const states = await pool.query(
        'SELECT id,site_id,read_at FROM social_notifications WHERE id=ANY($1::uuid[]) ORDER BY site_id',
        [[notificationA, notificationB]]
      );
      const aState = states.rows.find(row => row.id === notificationA);
      const bState = states.rows.find(row => row.id === notificationB);
      assert.equal(aState.site_id, siteA);
      assert.equal(aState.read_at, null, 'site B read-all must not acknowledge a foreign site notification');
      assert.equal(bState.site_id, siteB);
      assert.ok(bState.read_at, 'site B read-all should acknowledge the site B control notification');
      await assertSiteAUnchanged();
    });

    await t.test('notification listing revalidates site membership before disclosing retained notifications', async () => {
      const revocationClient = await pool.connect();
      let revocationOpen = false;
      let notificationPromise;
      let notificationOutcome;
      let preflightCompleted;
      let resumePreflight;
      let preflightIntercepted = false;
      const preflight = new Promise(resolve => { preflightCompleted = resolve; });
      const preflightBarrier = new Promise(resolve => { resumePreflight = resolve; });
      const siteABefore = await snapshotCommunitySite(pool, siteA);
      const siteBBefore = await snapshotCommunitySite(pool, siteB);

      try {
        const activeInbox = await fetch(base + '/api/v1/sites/' + siteB + '/community/notifications', { headers });
        assert.equal(activeInbox.status, 200, 'an active site member must retain notification-list access');
        const activePayload = await activeInbox.json();
        assert.ok(activePayload.notifications.some(item => item.id === notificationB), 'the active-member control must include the Site B notification');
        const expectedUnread = await pool.query(
          'SELECT count(*)::int AS count FROM social_notifications WHERE site_id=$1 AND user_id=$2 AND read_at IS NULL',
          [siteB, actorB.id],
        );
        assert.equal(activePayload.unreadCount, expectedUnread.rows[0].count, 'active unread-count semantics remain unchanged');

        authorizeSiteInterceptor = async args => {
          if (!preflightIntercepted && args[0] === actorB.id && args[1] === siteB && args[2] === 'content:read') {
            preflightIntercepted = true;
            preflightCompleted();
            await preflightBarrier;
          }
        };

        await revocationClient.query('BEGIN');
        revocationOpen = true;
        await revocationClient.query('SELECT id FROM sites WHERE id=$1 FOR UPDATE', [siteB]);
        await revocationClient.query('DELETE FROM site_memberships WHERE site_id=$1 AND user_id=$2', [siteB, actorB.id]);

        notificationPromise = fetch(base + '/api/v1/sites/' + siteB + '/community/notifications', { headers })
          .then(async response => ({ status: response.status, payload: await response.json() }));
        const preflightObserved = await Promise.race([
          preflight.then(() => true),
          new Promise(resolve => setTimeout(() => resolve(false), 5000)),
        ]);
        assert.equal(preflightObserved, true, 'notification-list request must reach the successful request-time site authorization preflight');

        // Resume the actual handler while the membership-deletion transaction still holds the Site B row lock.
        resumePreflight();
        const earlyOutcome = await Promise.race([
          notificationPromise,
          new Promise(resolve => setTimeout(() => resolve(null), 100)),
        ]);
        notificationOutcome = earlyOutcome;
        assert.equal(earlyOutcome, null, 'notification rows and unread metadata must not be returned before membership revocation commits');
        const lockObserved = await waitForDatabaseWriteLock(revocationClient, 'FOR KEY SHARE', 5000, { relationName: 'sites' });

        await revocationClient.query('COMMIT');
        revocationOpen = false;
        notificationOutcome = await notificationPromise;

        assert.equal(lockObserved, true, 'notification listing must serialize against site membership revocation');
        assert.equal(notificationOutcome.status, 403, 'a revoked site member must not list retained notifications');
        assert.equal(notificationOutcome.payload.code, 'ERR_VIRGOSCORPIO_HUB_TENANT_FORBIDDEN');
        assert.equal(Object.hasOwn(notificationOutcome.payload, 'notifications'), false, 'the denied response must not include notification rows');
        assert.equal(Object.hasOwn(notificationOutcome.payload, 'unreadCount'), false, 'the denied response must not disclose unread metadata');
        const deniedPayload = JSON.stringify(notificationOutcome.payload);
        assert.equal(deniedPayload.includes(notificationB), false, 'the denied response must not disclose notification identifiers');
        assert.equal(deniedPayload.includes(messageB), false, 'the denied response must not disclose notification payload identifiers');
      } finally {
        resumePreflight();
        authorizeSiteInterceptor = null;
        if (revocationOpen) await revocationClient.query('ROLLBACK').catch(() => {});
        if (notificationPromise && !notificationOutcome) notificationOutcome = await notificationPromise.catch(() => null);
        revocationClient.release();
        await pool.query(
          'INSERT INTO site_memberships(site_id,user_id,role_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
          [siteB, actorB.id, roleId],
        ).catch(() => {});
      }

      assert.deepEqual(await snapshotCommunitySite(pool, siteA), siteABefore, 'Site A notification and community state must remain unchanged');
      assert.deepEqual(await snapshotCommunitySite(pool, siteB), siteBBefore, 'Site B notification and community state must remain unchanged after restoration');
      await assertSiteAUnchanged();
    });

    await t.test('conversation listing revalidates site membership before disclosing retained conversation rows', async () => {
      const revocationClient = await pool.connect();
      let revocationOpen = false;
      let listPromise;
      let listOutcome;
      let preflightCompleted;
      let resumePreflight;
      let preflightIntercepted = false;
      const preflight = new Promise(resolve => { preflightCompleted = resolve; });
      const preflightBarrier = new Promise(resolve => { resumePreflight = resolve; });
      const beforeSiteB = await snapshotCommunitySite(pool, siteB);

      authorizeSiteInterceptor = async args => {
        if (!preflightIntercepted && args[0] === actorB.id && args[1] === siteB && args[2] === 'content:read') {
          preflightIntercepted = true;
          preflightCompleted();
          await preflightBarrier;
        }
      };

      try {
        await revocationClient.query('BEGIN');
        revocationOpen = true;
        await revocationClient.query('SELECT id FROM sites WHERE id=$1 FOR UPDATE', [siteB]);
        await revocationClient.query('DELETE FROM site_memberships WHERE site_id=$1 AND user_id=$2', [siteB, actorB.id]);

        listPromise = fetch(base + '/api/v1/sites/' + siteB + '/community/conversations', { headers })
          .then(async response => ({ status: response.status, payload: await response.json() }));
        const preflightObserved = await Promise.race([
          preflight.then(() => true),
          new Promise(resolve => setTimeout(() => resolve(false), 5000)),
        ]);
        assert.equal(preflightObserved, true, 'conversation-list request must reach the existing site authorization preflight');

        // Resume the real route while membership revocation remains uncommitted.
        resumePreflight();
        const earlyOutcome = await Promise.race([
          listPromise,
          new Promise(resolve => setTimeout(() => resolve(null), 100)),
        ]);
        const lockObserved = earlyOutcome
          ? false
          : await waitForDatabaseWriteLock(revocationClient, 'FOR KEY SHARE', 5000, { relationName: 'sites' });

        await revocationClient.query('COMMIT');
        revocationOpen = false;
        listOutcome = earlyOutcome || await listPromise;

        assert.equal(lockObserved, true, 'conversation listing must serialize against site-membership removal');
        assert.equal(listOutcome.status, 403, 'a revoked site member must not list retained conversation rows');
        assert.equal(listOutcome.payload.code, 'ERR_VIRGOSCORPIO_HUB_TENANT_FORBIDDEN');
        assert.equal(JSON.stringify(listOutcome.payload).includes('Site B message control'), false);
        assert.equal(Object.hasOwn(listOutcome.payload, 'conversations'), false, 'denied response must not include conversation records');
        assert.deepEqual(await snapshotCommunitySite(pool, siteB), beforeSiteB);
        await assertSiteAUnchanged();
      } finally {
        resumePreflight();
        authorizeSiteInterceptor = null;
        if (revocationOpen) await revocationClient.query('ROLLBACK').catch(() => {});
        if (listPromise && !listOutcome) listOutcome = await listPromise.catch(() => null);
        revocationClient.release();
        await pool.query('INSERT INTO site_memberships(site_id,user_id,role_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING', [siteB, actorB.id, roleId]).catch(() => {});
      }
    });
    await t.test('community profile listing revalidates site membership before disclosing profile fields', async () => {
      const profileBefore = await pool.query(
        'SELECT display_name,bio,avatar_asset_id,website_url,visibility,metadata,version,updated_at FROM social_profiles WHERE site_id=$1 AND user_id=$2',
        [siteB, actorB.id],
      );
      assert.equal(profileBefore.rowCount, 0, 'the fixture user must not already have a profile');
      const profileSeed = {
        displayName: 'F1.85 Private Profile Display Marker',
        bio: 'F1.85 private profile biography marker',
        websiteUrl: 'https://f1-85-private-profile.example.test',
        visibility: 'members',
        metadata: { privateMarker: 'F1.85 private profile metadata marker' },
      };
      await pool.query(
        `INSERT INTO social_profiles(site_id,user_id,display_name,bio,website_url,visibility,metadata)
         VALUES($1,$2,$3,$4,$5,$6,$7::jsonb)`,
        [siteB, actorB.id, profileSeed.displayName, profileSeed.bio, profileSeed.websiteUrl, profileSeed.visibility, JSON.stringify(profileSeed.metadata)],
      );
      const seededProfile = await pool.query(
        'SELECT display_name,bio,avatar_asset_id,website_url,visibility,metadata,version,updated_at FROM social_profiles WHERE site_id=$1 AND user_id=$2',
        [siteB, actorB.id],
      );
      assert.equal(seededProfile.rowCount, 1);
      const siteABefore = await snapshotCommunitySite(pool, siteA);
      const siteBBefore = await snapshotCommunitySite(pool, siteB);

      const activeResponse = await fetch(`${base}/api/v1/sites/${siteB}/community/profile`, { headers });
      assert.equal(activeResponse.status, 200, 'an active site member must retain profile-read access');
      const activePayload = await activeResponse.json();
      assert.equal(activePayload.profile.display_name, profileSeed.displayName);
      assert.equal(activePayload.profile.bio, profileSeed.bio);
      assert.equal(activePayload.profile.website_url, profileSeed.websiteUrl);
      assert.deepEqual(activePayload.profile.metadata, profileSeed.metadata);

      const revocationClient = await pool.connect();
      let revocationOpen = false;
      let profilePromise;
      let profileOutcome;
      let preflightCompleted;
      let resumePreflight;
      let preflightIntercepted = false;
      const preflight = new Promise(resolve => { preflightCompleted = resolve; });
      const preflightBarrier = new Promise(resolve => { resumePreflight = resolve; });
      authorizeSiteInterceptor = async args => {
        if (!preflightIntercepted && args[0] === actorB.id && args[1] === siteB && args[2] === 'content:read') {
          preflightIntercepted = true;
          preflightCompleted();
          await preflightBarrier;
        }
      };

      try {
        await revocationClient.query('BEGIN');
        revocationOpen = true;
        await revocationClient.query('SELECT id FROM sites WHERE id=$1 FOR UPDATE', [siteB]);
        await revocationClient.query(
          'DELETE FROM site_memberships WHERE site_id=$1 AND user_id=$2',
          [siteB, actorB.id],
        );

        profilePromise = fetch(`${base}/api/v1/sites/${siteB}/community/profile`, { headers })
          .then(async response => ({ status: response.status, payload: await response.json() }));
        const preflightObserved = await Promise.race([
          preflight.then(() => true),
          new Promise(resolve => setTimeout(() => resolve(false), 5000)),
        ]);
        assert.equal(preflightObserved, true, 'profile GET must reach the successful request-time site-membership preflight');

        // Resume the real handler while membership deletion still owns the Site B row lock.
        resumePreflight();
        const earlyOutcome = await Promise.race([
          profilePromise,
          new Promise(resolve => setTimeout(() => resolve(null), 100)),
        ]);
        const lockObserved = earlyOutcome
          ? false
          : await waitForDatabaseWriteLock(revocationClient, 'FOR KEY SHARE', 5000, { relationName: 'sites' });

        await revocationClient.query('COMMIT');
        revocationOpen = false;
        profileOutcome = earlyOutcome || await profilePromise;

        assert.equal(earlyOutcome, null, 'profile fields must not be returned before membership revocation commits');
        assert.equal(lockObserved, true, 'profile listing must serialize against site-membership revocation');
        assert.equal(profileOutcome.status, 403, 'a revoked site member must not read retained profile fields');
        assert.equal(profileOutcome.payload.code, 'ERR_VIRGOSCORPIO_HUB_TENANT_FORBIDDEN');
        assert.equal(Object.hasOwn(profileOutcome.payload, 'profile'), false, 'the denied response must not contain a profile object');
        const deniedPayload = JSON.stringify(profileOutcome.payload);
        for (const marker of [profileSeed.displayName, profileSeed.bio, profileSeed.websiteUrl, 'F1.85 private profile metadata marker']) {
          assert.equal(deniedPayload.includes(marker), false, 'the denied response must not disclose profile marker: ' + marker);
        }
        const profileAfter = await pool.query(
          'SELECT display_name,bio,avatar_asset_id,website_url,visibility,metadata,version,updated_at FROM social_profiles WHERE site_id=$1 AND user_id=$2',
          [siteB, actorB.id],
        );
        assert.deepEqual(profileAfter.rows, seededProfile.rows, 'profile storage must remain unchanged during the denied read');
        assert.deepEqual(await snapshotCommunitySite(pool, siteA), siteABefore, 'Site A profile/community state must remain unchanged');
        assert.deepEqual(await snapshotCommunitySite(pool, siteB), siteBBefore, 'Site B profile/community state must remain unchanged');
        await assertSiteAUnchanged();
      } finally {
        resumePreflight();
        authorizeSiteInterceptor = null;
        if (revocationOpen) await revocationClient.query('ROLLBACK').catch(() => {});
        if (profilePromise && !profileOutcome) profileOutcome = await profilePromise.catch(() => null);
        revocationClient.release();
        await pool.query(
          'INSERT INTO site_memberships(site_id,user_id,role_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
          [siteB, actorB.id, roleId],
        ).catch(() => {});
        await pool.query('DELETE FROM social_profiles WHERE site_id=$1 AND user_id=$2', [siteB, actorB.id]).catch(() => {});
      }

      const absentResponse = await fetch(`${base}/api/v1/sites/${siteB}/community/profile`, { headers });
      assert.equal(absentResponse.status, 200);
      assert.equal((await absentResponse.json()).profile, null, 'an active member without a profile must still receive profile:null');
    });

    await t.test('community profile mutation waits for site-member revocation and revalidates access', async () => {
      const profileBefore = await pool.query(
        'SELECT display_name,bio,avatar_asset_id,website_url,visibility,metadata,version FROM social_profiles WHERE site_id=$1 AND user_id=$2',
        [siteB, actorB.id]
      );
      assert.equal(profileBefore.rowCount, 0, 'the new fixture user must not already have a profile');

      const revocationClient = await pool.connect();
      let revocationOpen = false;
      let profilePromise;
      let profileOutcome;
      let preflightCompleted;
      let resumePreflight;
      let preflightIntercepted = false;
      const preflight = new Promise(resolve => { preflightCompleted = resolve; });
      const preflightBarrier = new Promise(resolve => { resumePreflight = resolve; });
      authorizeSiteInterceptor = async args => {
        if (
          !preflightIntercepted &&
          args[0] === actorB.id &&
          args[1] === siteB &&
          args[2] === 'content:read'
        ) {
          preflightIntercepted = true;
          preflightCompleted();
          await preflightBarrier;
        }
      };

      try {
        await revocationClient.query('BEGIN');
        revocationOpen = true;
        await revocationClient.query('SELECT id FROM sites WHERE id=$1 FOR UPDATE', [siteB]);
        await revocationClient.query(
          'DELETE FROM site_memberships WHERE site_id=$1 AND user_id=$2',
          [siteB, actorB.id]
        );

        profilePromise = fetch(`${base}/api/v1/sites/${siteB}/community/profile`, {
          method: 'PUT',
          headers: { ...headers, 'content-type': 'application/json' },
          body: JSON.stringify({
            displayName: 'Revoked Profile Mutation',
            bio: 'This write must not survive a committed membership revocation.',
            visibility: 'members',
          }),
        }).then(async response => ({
          status: response.status,
          payload: await response.json(),
        }));

        const preflightObserved = await Promise.race([
          preflight.then(() => true),
          new Promise(resolve => setTimeout(() => resolve(false), 5000)),
        ]);
        assert.equal(preflightObserved, true, 'profile request must reach the existing site authorization preflight');

        // Let the real route proceed while the site-row lock and membership
        // deletion remain uncommitted on the independent revocation connection.
        resumePreflight();
        const earlyOutcome = await Promise.race([
          profilePromise,
          new Promise(resolve => setTimeout(() => resolve(null), 100)),
        ]);
        const lockObserved = earlyOutcome
          ? false
          : await waitForDatabaseWriteLock(
            revocationClient,
            'FOR KEY SHARE',
            5000,
            { relationName: 'sites' },
          );

        // Commit revocation even if the unsafe route has already completed. This
        // preserves the stale-preflight race ordering and leaves the actor revoked
        // until the finally block restores the fixture membership.
        await revocationClient.query('COMMIT');
        revocationOpen = false;
        profileOutcome = earlyOutcome || await profilePromise;

        const profileAfter = await pool.query(
          'SELECT display_name,bio,avatar_asset_id,website_url,visibility,metadata,version FROM social_profiles WHERE site_id=$1 AND user_id=$2',
          [siteB, actorB.id]
        );
        assert.deepEqual(
          profileAfter.rows,
          profileBefore.rows,
          'a profile write must not commit after site membership has been revoked',
        );
        assert.equal(lockObserved, true, 'profile mutation must serialize against site-membership removal');
        assert.equal(profileOutcome.status, 403, 'a revoked site member must not update their profile');
        assert.equal(
          profileOutcome.payload.code,
          'ERR_VIRGOSCORPIO_HUB_TENANT_FORBIDDEN',
          'the existing tenant-denial contract must be preserved',
        );
        await assertSiteAUnchanged();
      } finally {
        resumePreflight();
        authorizeSiteInterceptor = null;
        if (revocationOpen) await revocationClient.query('ROLLBACK').catch(() => {});
        if (profilePromise && !profileOutcome) profileOutcome = await profilePromise.catch(() => null);
        revocationClient.release();
        await pool.query(
          'INSERT INTO site_memberships(site_id,user_id,role_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
          [siteB, actorB.id, roleId],
        ).catch(() => {});
      }

      const activeProfileInput = {
        displayName: 'Active Profile Positive Control',
        bio: 'An active site member may still update their own profile.',
        visibility: 'members',
      };
      const activeProfileResponse = await fetch(`${base}/api/v1/sites/${siteB}/community/profile`, {
        method: 'PUT',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify(activeProfileInput),
      });
      assert.equal(activeProfileResponse.status, 200, 'an active site member must retain the profile-write capability');
      const activeProfilePayload = await activeProfileResponse.json();
      assert.equal(activeProfilePayload.profile.display_name, activeProfileInput.displayName);
      assert.equal(activeProfilePayload.profile.version, 1);

      const staleVersionResponse = await fetch(`${base}/api/v1/sites/${siteB}/community/profile`, {
        method: 'PUT',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({
          ...activeProfileInput,
          displayName: 'Stale Version Must Not Persist',
          expectedVersion: 0,
        }),
      });
      assert.equal(staleVersionResponse.status, 409, 'the existing optimistic-version conflict must remain intact');
      assert.equal(
        (await staleVersionResponse.json()).code,
        'ERR_VIRGOSCORPIO_HUB_VERSION_CONFLICT',
      );
      const unchangedAfterConflict = await pool.query(
        'SELECT display_name,version FROM social_profiles WHERE site_id=$1 AND user_id=$2',
        [siteB, actorB.id],
      );
      assert.deepEqual(unchangedAfterConflict.rows, [{
        display_name: activeProfileInput.displayName,
        version: 1,
      }]);
    });

    await t.test('document version reads revalidate content:read after a concurrent role-capability change', async () => {
      const contentId = randomUUID();
      const documentId = randomUUID();
      const revisionSnapshot = {
        documentId,
        title: 'F1.86 private document revision marker',
        body: { marker: 'F1.86 private revision metadata' },
      };
      await pool.query(
        `INSERT INTO content_items
          (id,site_id,content_type,slug,locale,title,status,body,created_by,updated_by)
         VALUES($1,$2,'page',$3,'en',$4,'draft',$5::jsonb,$6,$6)`,
        [contentId, siteB, 'f1-86-document-version-' + randomUUID().slice(0, 8), 'F1.86 private document version', JSON.stringify({ documentId, marker: 'F1.86 private document payload marker' }), actorB.id],
      );
      await pool.query(
        `INSERT INTO content_revisions(content_id,version,snapshot,author_id,change_summary)
         VALUES($1,1,$2::jsonb,$3,$4)`,
        [contentId, JSON.stringify(revisionSnapshot), actorB.id, 'F1.86 private revision marker'],
      );
      const contentBefore = await pool.query(
        'SELECT id,site_id,content_type,slug,locale,title,status,schema_version,version,body,created_by,updated_by,published_at,updated_at FROM content_items WHERE site_id=$1 AND id=$2',
        [siteB, contentId],
      );
      const revisionsBefore = await pool.query(
        'SELECT content_id,version,snapshot,author_id,change_summary FROM content_revisions WHERE content_id=$1 ORDER BY version',
        [contentId],
      );
      const capabilitiesBefore = await pool.query('SELECT capabilities FROM roles WHERE id=$1', [roleId]);
      assert.equal(contentBefore.rowCount, 1);
      assert.equal(revisionsBefore.rowCount, 1);
      assert.ok(capabilitiesBefore.rows[0].capabilities.includes('content:read'));
      const siteABefore = await snapshotCommunitySite(pool, siteA);
      const siteBBefore = await snapshotCommunitySite(pool, siteB);

      const route = `${base}/api/v1/sites/${siteB}/content/${contentId}/version`;
      const activeResponse = await fetch(route, { headers });
      assert.equal(activeResponse.status, 200, 'an active content:read member must retain document-version access');
      const activePayload = await activeResponse.json();
      assert.equal(activePayload.contentId, contentId);
      assert.equal(activePayload.documentId, documentId);
      assert.equal(activePayload.version, contentBefore.rows[0].version);
      assert.equal(activePayload.revisionCount, 1);
      assert.equal(activePayload.latestRevisionVersion, 1);

      const revocationClient = await pool.connect();
      let revocationOpen = false;
      let versionPromise;
      let versionOutcome;
      let preflightCompleted;
      let resumePreflight;
      let contentReadChecks = 0;
      const preflight = new Promise(resolve => { preflightCompleted = resolve; });
      const preflightBarrier = new Promise(resolve => { resumePreflight = resolve; });
      authorizeSiteInterceptor = async (args, allowed) => {
        if (args[0] !== actorB.id || args[1] !== siteB || args[2] !== 'content:read') return;
        contentReadChecks += 1;
        // siteIdFor membership preflight is the first check; the route capability
        // check is the second. Pause only after the real route capability passed.
        if (contentReadChecks === 2 && allowed) {
          preflightCompleted();
          await preflightBarrier;
        }
      };

      try {
        await revocationClient.query('BEGIN');
        revocationOpen = true;
        await revocationClient.query('SELECT id FROM roles WHERE id=$1 FOR UPDATE', [roleId]);
        await revocationClient.query(
          `UPDATE roles SET capabilities=capabilities-'content:read' WHERE id=$1`,
          [roleId],
        );

        versionPromise = fetch(route, { headers }).then(async response => ({
          status: response.status,
          payload: await response.json(),
        }));
        const preflightObserved = await Promise.race([
          preflight.then(() => true),
          new Promise(resolve => setTimeout(() => resolve(false), 5000)),
        ]);
        assert.equal(preflightObserved, true, 'document-version request must pass both request-time content:read checks before revocation');

        // Resume the actual handler while the independent role-capability update
        // still owns the role row's exclusive lock.
        resumePreflight();
        const earlyOutcome = await Promise.race([
          versionPromise,
          new Promise(resolve => setTimeout(() => resolve(null), 100)),
        ]);
        const lockObserved = earlyOutcome
          ? false
          : await waitForDatabaseWriteLock(revocationClient, 'FOR SHARE', 5000, { relationName: 'roles' });

        await revocationClient.query('COMMIT');
        revocationOpen = false;
        versionOutcome = earlyOutcome || await versionPromise;

        assert.equal(earlyOutcome, null, 'document-version metadata must not be returned before content:read revocation commits');
        assert.equal(lockObserved, true, 'document-version read must serialize against the role-capability change');
        assert.equal(versionOutcome.status, 403, 'a member whose content:read capability was revoked must not read version metadata');
        assert.equal(versionOutcome.payload.code, 'ERR_VIRGOSCORPIO_HUB_FORBIDDEN');
        for (const field of ['documentId', 'contentId', 'version', 'schemaVersion', 'status', 'revisionCount', 'latestRevisionVersion']) {
          assert.equal(Object.hasOwn(versionOutcome.payload, field), false, 'denied response must not disclose document-version field: ' + field);
        }
        const contentAfter = await pool.query(
          'SELECT id,site_id,content_type,slug,locale,title,status,schema_version,version,body,created_by,updated_by,published_at,updated_at FROM content_items WHERE site_id=$1 AND id=$2',
          [siteB, contentId],
        );
        const revisionsAfter = await pool.query(
          'SELECT content_id,version,snapshot,author_id,change_summary FROM content_revisions WHERE content_id=$1 ORDER BY version',
          [contentId],
        );
        assert.deepEqual(contentAfter.rows, contentBefore.rows, 'content item must remain unchanged by the denied read');
        assert.deepEqual(revisionsAfter.rows, revisionsBefore.rows, 'revision data must remain unchanged by the denied read');
        const capabilitiesAfterRevoke = await pool.query('SELECT capabilities FROM roles WHERE id=$1', [roleId]);
        assert.equal(capabilitiesAfterRevoke.rows[0].capabilities.includes('content:read'), false, 'the role remains revoked until cleanup');
        assert.deepEqual(await snapshotCommunitySite(pool, siteA), siteABefore, 'Site A community state must remain unchanged');
        assert.deepEqual(await snapshotCommunitySite(pool, siteB), siteBBefore, 'Site B community state must remain unchanged');
        await assertSiteAUnchanged();
      } finally {
        resumePreflight();
        authorizeSiteInterceptor = null;
        if (revocationOpen) await revocationClient.query('ROLLBACK').catch(() => {});
        if (versionPromise && !versionOutcome) versionOutcome = await versionPromise.catch(() => null);
        revocationClient.release();
        await pool.query('UPDATE roles SET capabilities=$2::jsonb WHERE id=$1', [roleId, JSON.stringify(capabilitiesBefore.rows[0].capabilities)]).catch(() => {});
        await pool.query('DELETE FROM content_items WHERE site_id=$1 AND id=$2', [siteB, contentId]).catch(() => {});
      }

      const restoredCapabilities = await pool.query('SELECT capabilities FROM roles WHERE id=$1', [roleId]);
      assert.deepEqual(restoredCapabilities.rows[0].capabilities, capabilitiesBefore.rows[0].capabilities, 'the role capability fixture must be restored');
    });

    await t.test('community feed listing revalidates site membership before disclosing retained activities', async () => {
      const siteABefore = await snapshotCommunitySite(pool, siteA);
      const siteBBeforeSeed = await snapshotCommunitySite(pool, siteB);
      const activitySeed = {
        body: 'F1.86 private member-feed body marker',
        metadata: { privateMarker: 'F1.86 private feed metadata marker' },
      };
      const inserted = await pool.query(
        `INSERT INTO social_activities(site_id,actor_id,activity_type,body,visibility,metadata)
         VALUES($1,$2,'status',$3,'members',$4::jsonb) RETURNING id`,
        [siteB, actorB.id, activitySeed.body, JSON.stringify(activitySeed.metadata)],
      );
      const activityId = inserted.rows[0].id;
      const siteBBefore = await snapshotCommunitySite(pool, siteB);

      const activeResponse = await fetch(base + '/api/v1/sites/' + siteB + '/community/feed', { headers });
      assert.equal(activeResponse.status, 200, 'an active Site B member must retain feed-read access');
      const activePayload = await activeResponse.json();
      const activeActivity = activePayload.activities.find(item => item.id === activityId);
      assert.ok(activeActivity, 'the active-member positive control must include the seeded member activity');
      assert.equal(activeActivity.body, activitySeed.body);
      assert.deepEqual(activeActivity.metadata, activitySeed.metadata);
      assert.equal(activeActivity.display_name, actorB.display_name);

      const revocationClient = await pool.connect();
      let revocationOpen = false;
      let feedPromise;
      let feedOutcome;
      let preflightCompleted;
      let resumePreflight;
      let preflightIntercepted = false;
      const preflight = new Promise(resolve => { preflightCompleted = resolve; });
      const preflightBarrier = new Promise(resolve => { resumePreflight = resolve; });
      authorizeSiteInterceptor = async args => {
        if (!preflightIntercepted && args[0] === actorB.id && args[1] === siteB && args[2] === 'content:read') {
          preflightIntercepted = true;
          preflightCompleted();
          await preflightBarrier;
        }
      };

      try {
        await revocationClient.query('BEGIN');
        revocationOpen = true;
        await revocationClient.query('SELECT id FROM sites WHERE id=$1 FOR UPDATE', [siteB]);
        await revocationClient.query('DELETE FROM site_memberships WHERE site_id=$1 AND user_id=$2', [siteB, actorB.id]);

        feedPromise = fetch(base + '/api/v1/sites/' + siteB + '/community/feed', { headers })
          .then(async response => ({ status: response.status, payload: await response.json() }));
        const preflightObserved = await Promise.race([
          preflight.then(() => true),
          new Promise(resolve => setTimeout(() => resolve(false), 5000)),
        ]);
        assert.equal(preflightObserved, true, 'feed-list request must reach the successful request-time site-membership preflight');

        // Resume the actual feed handler while the Site B membership deletion still holds the row lock.
        resumePreflight();
        const earlyOutcome = await Promise.race([
          feedPromise,
          new Promise(resolve => setTimeout(() => resolve(null), 100)),
        ]);
        const lockObserved = earlyOutcome
          ? false
          : await waitForDatabaseWriteLock(revocationClient, 'FOR KEY SHARE', 5000, { relationName: 'sites' });

        await revocationClient.query('COMMIT');
        revocationOpen = false;
        feedOutcome = earlyOutcome || await feedPromise;

        assert.equal(earlyOutcome, null, 'feed activities and author details must not be returned before membership revocation commits');
        assert.equal(lockObserved, true, 'feed listing must serialize against site-membership revocation');
        assert.equal(feedOutcome.status, 403, 'a revoked site member must not list retained member-feed activities');
        assert.equal(feedOutcome.payload.code, 'ERR_VIRGOSCORPIO_HUB_TENANT_FORBIDDEN');
        assert.equal(Object.hasOwn(feedOutcome.payload, 'activities'), false, 'the denied response must not include feed rows');
        const deniedPayload = JSON.stringify(feedOutcome.payload);
        for (const marker of [activitySeed.body, activitySeed.metadata.privateMarker, actorB.display_name, activityId]) {
          assert.equal(deniedPayload.includes(marker), false, 'the denied response must not disclose feed marker: ' + marker);
        }
        assert.deepEqual(await snapshotCommunitySite(pool, siteA), siteABefore, 'Site A activity state must remain unchanged');
        assert.deepEqual(await snapshotCommunitySite(pool, siteB), siteBBefore, 'Site B activity rows and relationships must remain unchanged');
        await assertSiteAUnchanged();
      } finally {
        resumePreflight();
        authorizeSiteInterceptor = null;
        if (revocationOpen) await revocationClient.query('ROLLBACK').catch(() => {});
        if (feedPromise && !feedOutcome) feedOutcome = await feedPromise.catch(() => null);
        revocationClient.release();
        await pool.query('INSERT INTO site_memberships(site_id,user_id,role_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING', [siteB, actorB.id, roleId]).catch(() => {});
        await pool.query('DELETE FROM social_activities WHERE site_id=$1 AND id=$2', [siteB, activityId]).catch(() => {});
      }

      assert.deepEqual(await snapshotCommunitySite(pool, siteB), siteBBeforeSeed, 'Site B fixture must be restored after activity cleanup');
    });

    await t.test('site-scoped configuration and catalog reads serialize with role-capability revocation', async t => {
      const roleResult = await pool.query(
        'INSERT INTO roles(slug,label,capabilities) VALUES($1,$2,$3::jsonb) RETURNING id',
        [
          'tenant-read-race-' + randomUUID().slice(0, 10),
          'Tenant Read-Race Test Role',
          // Keep this role explicit: a site:manage or wildcard grant would
          // intentionally bypass the capability being revoked in each race.
          JSON.stringify(['content:read', 'commerce:read']),
        ],
      );
      const testRoleId = roleResult.rows[0].id;
      await pool.query(
        'UPDATE site_memberships SET role_id=$3 WHERE site_id=$1 AND user_id=$2',
        [siteB, actorB.id, testRoleId],
      );

      const reads = [
        { label: 'design-system', path: '/design-system', capability: 'content:read', field: 'designSystem', ordinal: 1 },
        { label: 'reusable-components', path: '/reusable-components', capability: 'content:read', field: 'components', ordinal: 1 },
        { label: 'templates', path: '/templates', capability: 'content:read', field: 'templates', ordinal: 1 },
        { label: 'taxonomy terms', path: '/terms', capability: 'content:read', field: 'terms', ordinal: 2 },
        { label: 'relationships', path: '/relationships', capability: 'content:read', field: 'relationships', ordinal: 2 },
        { label: 'navigation menus', path: '/menus', capability: 'content:read', field: 'menus', ordinal: 1 },
        { label: 'mega menus', path: '/mega-menus', capability: 'content:read', field: 'menus', ordinal: 2 },
        { label: 'product catalog', path: '/products', capability: 'commerce:read', field: 'products', ordinal: 1 },
        { label: 'membership plans', path: '/memberships/plans', capability: 'content:read', field: 'plans', ordinal: 2 },
        { label: 'AI policy', path: '/ai-policy', capability: 'site:manage', field: 'policy', ordinal: 1 },
      ];

      try {
        for (const route of reads) {
          await t.test(route.label, async () => {
            const path = '/api/v1/sites/' + siteB + route.path;
            const positiveCapabilities = ['content:read', 'commerce:read'];
            if (route.capability === 'site:manage') positiveCapabilities.push('site:manage');
            await pool.query(
              'UPDATE roles SET capabilities=$2::jsonb WHERE id=$1',
              [testRoleId, JSON.stringify(positiveCapabilities)],
            );
            const positive = await fetch(base + path, { headers });
            const positivePayload = await positive.json();
            assert.equal(positive.status, 200, `active member must retain read access: ${JSON.stringify(positivePayload)}`);
            assert.equal(Object.hasOwn(positivePayload, route.field), true);

            await assertCapabilityRevocationBlocksRead({
              pool,
              base,
              siteId: siteB,
              userId: actorB.id,
              roleId: testRoleId,
              headers,
              path,
              capability: route.capability,
              responseField: route.field,
              authorizeCallOrdinal: route.ordinal,
              setAuthorizeSiteInterceptor: interceptor => {
                authorizeSiteInterceptor = interceptor;
              },
            });
          });
        }
      } finally {
        authorizeSiteInterceptor = null;
        await pool.query(
          'UPDATE site_memberships SET role_id=$3 WHERE site_id=$1 AND user_id=$2',
          [siteB, actorB.id, roleId],
        ).catch(() => {});
        await pool.query('DELETE FROM roles WHERE id=$1', [testRoleId]).catch(() => {});
      }
    });

    const ownMessage = await fetch(`${base}/api/v1/sites/${siteB}/community/conversations/${conversationB}/messages`, { headers });
    assert.equal(ownMessage.status, 200, 'the actor can still read a conversation belonging to site B');
    assert.match(JSON.stringify(await ownMessage.json()), /Site B message control/);
  }
);
