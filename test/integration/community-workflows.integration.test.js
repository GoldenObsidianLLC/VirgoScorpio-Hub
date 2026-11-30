'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { createPostgresPool } = require('../../packages/db/src/postgres-store');
const { createIdentityService } = require('../../packages/auth/src/service');
const { handlePlatformRoute } = require('../../apps/api/src/platform-routes');

const enabled = Boolean(process.env.DATABASE_URL && process.env.VIRGOSCORPIO_HUB_RUN_POSTGRES_INTEGRATION === 'true');

function apiContext({
  pool,
  siteId,
  user,
  method,
  pathname,
  body = {},
  query = '',
  afterReadJson = null,
  afterCapabilityCheck = null,
  afterSiteCheck = null,
  afterBlockTargetCheck = null,
  blockTargetId = null,
  failNotificationReadUpdate = false,
}) {
  const url = new URL(`http://virgoscorpio-hub.integration${pathname}${query}`);
  const res = {};
  const wrapLocalPool = typeof afterBlockTargetCheck === 'function' || failNotificationReadUpdate;
  const localPool = wrapLocalPool
    ? {
      async query(sql, params) {
        const result = await pool.query(sql, params);
        if (
          typeof afterBlockTargetCheck === 'function' &&
          typeof sql === 'string' &&
          sql.includes('FROM site_memberships sm JOIN users u ON u.id=sm.user_id') &&
          params?.[1] === blockTargetId
        ) {
          await afterBlockTargetCheck({ sql, params, result });
        }
        return result;
      },
      async connect() {
        const client = await pool.connect();
        if (!failNotificationReadUpdate) return client;
        return {
          async query(sql, params) {
            if (typeof sql === 'string' && sql.includes('UPDATE social_notifications SET read_at=COALESCE')) {
              throw new Error('Forced notification read-marker failure.');
            }
            return client.query(sql, params);
          },
          release: client.release.bind(client),
        };
      },
    }
    : pool;
  return {
    req: { method, headers: {} }, res, url,
    actor: { user: { id: user.id, email: user.email, displayName: user.displayName } },
    localPool, maxBody: 64_000, requestId: randomUUID(),
    async siteIdFor({ body: requested }) {
      const requestedSiteId = requested.siteId;
      const member = await pool.query('SELECT 1 FROM site_memberships WHERE site_id=$1 AND user_id=$2 LIMIT 1', [requestedSiteId, user.id]);
      if (!member.rows[0]) throw Object.assign(new Error('Site membership required.'), { code: 'ERR_VIRGOSCORPIO_HUB_SITE_ACCESS', statusCode: 403 });
      if (typeof afterSiteCheck === 'function') await afterSiteCheck();
      return requestedSiteId;
    },
    async requireCapability(actor, requestedSiteId, capability) {
      const result = await pool.query(
        'SELECT 1 FROM site_memberships sm JOIN roles r ON r.id=sm.role_id WHERE sm.site_id=$1 AND sm.user_id=$2 AND r.capabilities ? $3 LIMIT 1',
        [requestedSiteId, actor.user.id, capability]
      );
      if (!result.rows[0]) throw Object.assign(new Error('Capability required.'), { code: 'ERR_VIRGOSCORPIO_HUB_CAPABILITY', statusCode: 403 });
      if (typeof afterCapabilityCheck === 'function') {
        await afterCapabilityCheck({ actor, requestedSiteId, capability });
      }
    },
    async readJson() {
      if (typeof afterReadJson === 'function') await afterReadJson();
      return body;
    },
    sendJson(response, statusCode, payload) { response.statusCode = statusCode; response.payload = payload; return true; },
    fail(statusCode, code, message, details) { return Object.assign(new Error(message), { statusCode, code, details }); }
  };
}

async function invoke(options) {
  const ctx = apiContext(options);
  const handled = await handlePlatformRoute(ctx);
  assert.equal(handled, true, `route was not handled: ${options.method} ${options.pathname}`);
  return ctx.res;
}

test('community direct messages, blocks, reports, notifications, and moderation are site-scoped', { skip: !enabled }, async t => {
  const pool = createPostgresPool({ ...process.env, DATABASE_POOL_MAX: '8' });
  const siteSlug = `community-it-${randomUUID().slice(0, 10)}`;
  const site = await pool.query('INSERT INTO sites(slug,name) VALUES($1,$2) RETURNING id', [siteSlug, 'Community Workflow Integration']);
  const siteId = site.rows[0].id;
  const otherSite = await pool.query('INSERT INTO sites(slug,name) VALUES($1,$2) RETURNING id', [`${siteSlug}-other`, 'Community Isolation Fixture']);
  const otherSiteId = otherSite.rows[0].id;
  const role = await pool.query(
    'INSERT INTO roles(slug,label,capabilities) VALUES($1,$2,$3::jsonb) RETURNING id',
    [`community-it-${randomUUID().slice(0, 10)}`, 'Integration Moderator', JSON.stringify(['community:moderate', 'content:create', 'content:edit'])]
  );
  const roleId = role.rows[0].id;
  const users = [];
  for (const displayName of ['Community Alice', 'Community Bob']) {
    const user = await pool.query(
      'INSERT INTO users(email,display_name,status) VALUES($1,$2,\'active\') RETURNING id,email,display_name',
      [`${randomUUID()}@example.test`, displayName]
    );
    users.push(user.rows[0]);
    await pool.query('INSERT INTO site_memberships(site_id,user_id,role_id) VALUES($1,$2,$3)', [siteId, user.rows[0].id, roleId]);
  }
  const [alice, bob] = users;
  const fixtures = { conversationId: null, reportId: null, activityId: null };
  t.after(async () => {
    await pool.query('DELETE FROM sites WHERE id=ANY($1::uuid[])', [[siteId, otherSiteId]]).catch(() => {});
    await pool.query('DELETE FROM users WHERE id=ANY($1::uuid[])', [users.map(user => user.id)]).catch(() => {});
    await pool.query('DELETE FROM roles WHERE id=$1', [roleId]).catch(() => {});
    await pool.end();
  });

  const conversation = await invoke({
    pool, siteId, user: alice, method: 'POST', pathname: `/api/v1/sites/${siteId}/community/conversations`,
    body: { recipientId: bob.id }
  });
  assert.equal(conversation.statusCode, 201);
  fixtures.conversationId = conversation.payload.conversation.id;
  const duplicateConversation = await invoke({
    pool, siteId, user: alice, method: 'POST', pathname: `/api/v1/sites/${siteId}/community/conversations`,
    body: { recipientId: bob.id }
  });
  assert.equal(duplicateConversation.statusCode, 200);
  assert.equal(duplicateConversation.payload.conversation.id, fixtures.conversationId);

  const message = await invoke({
    pool, siteId, user: alice, method: 'POST', pathname: `/api/v1/sites/${siteId}/community/conversations/${fixtures.conversationId}/messages`,
    body: { body: 'Hello from Alice' }
  });
  assert.equal(message.statusCode, 201);
  assert.equal(message.payload.message.body, 'Hello from Alice');
  const inbox = await invoke({ pool, siteId, user: bob, method: 'GET', pathname: `/api/v1/sites/${siteId}/community/conversations` });
  assert.equal(inbox.payload.conversations[0].id, fixtures.conversationId);
  const messages = await invoke({ pool, siteId, user: bob, method: 'GET', pathname: `/api/v1/sites/${siteId}/community/conversations/${fixtures.conversationId}/messages` });
  assert.equal(messages.payload.messages.length, 1);
  assert.equal(messages.payload.messages[0].sender_id, alice.id);
  await assert.rejects(
    invoke({ pool, siteId: otherSiteId, user: alice, method: 'GET', pathname: `/api/v1/sites/${otherSiteId}/community/conversations/${fixtures.conversationId}/messages` }),
    error => error.code === 'ERR_VIRGOSCORPIO_HUB_SITE_ACCESS' && error.statusCode === 403
  );

  // A conversation-member row can outlive site membership. A stale request
  // must not update last_read_at or disclose messages after site access is revoked.
  const aliceReadMarkerBefore = await pool.query(
    'SELECT last_read_at FROM social_conversation_members WHERE site_id=$1 AND conversation_id=$2 AND user_id=$3 AND left_at IS NULL',
    [siteId, fixtures.conversationId, alice.id],
  );
  assert.equal(aliceReadMarkerBefore.rowCount, 1);
  const readPreflightGate = createGate();
  let staleMessagesResponse = null;
  let staleMessagesError = null;
  const staleMessagesRequest = invoke({
    pool,
    siteId,
    user: alice,
    method: 'GET',
    pathname: '/api/v1/sites/' + siteId + '/community/conversations/' + fixtures.conversationId + '/messages',
    afterSiteCheck: async () => {
      readPreflightGate.signal();
      await readPreflightGate.wait;
    },
  });
  await readPreflightGate.entered;
  const removedAliceReadMembership = await pool.query(
    'DELETE FROM site_memberships WHERE site_id=$1 AND user_id=$2 RETURNING user_id',
    [siteId, alice.id],
  );
  assert.equal(removedAliceReadMembership.rowCount, 1);
  readPreflightGate.release();
  try {
    staleMessagesResponse = await staleMessagesRequest;
  } catch (error) {
    staleMessagesError = error;
  } finally {
    await pool.query(
      'INSERT INTO site_memberships(site_id,user_id,role_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
      [siteId, alice.id, roleId],
    );
  }
  const aliceReadMarkerAfter = await pool.query(
    'SELECT last_read_at FROM social_conversation_members WHERE site_id=$1 AND conversation_id=$2 AND user_id=$3 AND left_at IS NULL',
    [siteId, fixtures.conversationId, alice.id],
  );
  assert.equal(aliceReadMarkerAfter.rowCount, 1);
  assert.equal(
    aliceReadMarkerAfter.rows[0].last_read_at?.toISOString() ?? null,
    aliceReadMarkerBefore.rows[0].last_read_at?.toISOString() ?? null,
    'A revoked actor must not advance the conversation read marker.',
  );
  assert.equal(
    staleMessagesError?.statusCode ?? staleMessagesResponse?.statusCode,
    403,
    'A stale GET messages request must be denied after site-membership revocation.',
  );
  assert.equal(staleMessagesError?.code, 'ERR_VIRGOSCORPIO_HUB_TENANT_FORBIDDEN');
  assert.equal(staleMessagesResponse, null);
  // Keep an independent site's conversation and notifications as cross-tenant controls.
  await pool.query(
    'INSERT INTO site_memberships(site_id,user_id,role_id) VALUES($1,$2,$3),($1,$4,$3) ON CONFLICT DO NOTHING',
    [otherSiteId, alice.id, roleId, bob.id],
  );
  const otherSiteConversationResult = await invoke({
    pool,
    siteId: otherSiteId,
    user: alice,
    method: 'POST',
    pathname: '/api/v1/sites/' + otherSiteId + '/community/conversations',
    body: { recipientId: bob.id },
  });
  assert.equal(otherSiteConversationResult.statusCode, 201);
  const otherSiteConversationId = otherSiteConversationResult.payload.conversation.id;
  const otherSiteConversationMarkerBefore = await pool.query(
    'SELECT last_read_at FROM social_conversation_members WHERE site_id=$1 AND conversation_id=$2 AND user_id=$3',
    [otherSiteId, otherSiteConversationId, bob.id],
  );
  assert.equal(otherSiteConversationMarkerBefore.rowCount, 1);

  // Conversation-read POST must revalidate membership and atomically update
  // both the participant marker and related notification markers.
  const conversationReadNotification = await pool.query(
    "INSERT INTO social_notifications(site_id,user_id,notification_type,payload) VALUES($1,$2,'community.message.test',jsonb_build_object('conversationId',$3::text)) RETURNING id,read_at",
    [siteId, bob.id, fixtures.conversationId],
  );
  const bobConversationMarkerBefore = await pool.query(
    'SELECT last_read_at FROM social_conversation_members WHERE site_id=$1 AND conversation_id=$2 AND user_id=$3 AND left_at IS NULL',
    [siteId, fixtures.conversationId, bob.id],
  );
  assert.equal(bobConversationMarkerBefore.rowCount, 1);
  const conversationReadGate = createGate();
  let staleConversationReadError = null;
  let staleConversationReadResponse = null;
  const staleConversationReadRequest = invoke({
    pool,
    siteId,
    user: bob,
    method: 'POST',
    pathname: '/api/v1/sites/' + siteId + '/community/conversations/' + fixtures.conversationId + '/read',
    afterSiteCheck: async () => {
      conversationReadGate.signal();
      await conversationReadGate.wait;
    },
  });
  await conversationReadGate.entered;
  const disabledConversationReader = await pool.query(
    "UPDATE users SET status='disabled' WHERE id=$1 RETURNING id",
    [bob.id],
  );
  assert.equal(disabledConversationReader.rowCount, 1);
  conversationReadGate.release();
  try {
    staleConversationReadResponse = await staleConversationReadRequest;
  } catch (error) {
    staleConversationReadError = error;
  } finally {
    await pool.query("UPDATE users SET status='active' WHERE id=$1", [bob.id]);
  }
  assert.equal(staleConversationReadError?.statusCode ?? staleConversationReadResponse?.statusCode, 403);
  assert.equal(staleConversationReadError?.code, 'ERR_VIRGOSCORPIO_HUB_TENANT_FORBIDDEN');
  assert.equal(staleConversationReadResponse, null);
  const bobConversationMarkerAfter = await pool.query(
    'SELECT last_read_at FROM social_conversation_members WHERE site_id=$1 AND conversation_id=$2 AND user_id=$3 AND left_at IS NULL',
    [siteId, fixtures.conversationId, bob.id],
  );
  assert.equal(
    bobConversationMarkerAfter.rows[0].last_read_at?.toISOString() ?? null,
    bobConversationMarkerBefore.rows[0].last_read_at?.toISOString() ?? null,
  );
  const conversationReadNotificationAfter = await pool.query(
    'SELECT read_at FROM social_notifications WHERE site_id=$1 AND user_id=$2 AND id=$3',
    [siteId, bob.id, conversationReadNotification.rows[0].id],
  );
  assert.equal(conversationReadNotificationAfter.rows[0].read_at, null);
  const otherSiteConversationMarkerAfterRevokedRead = await pool.query(
    'SELECT last_read_at FROM social_conversation_members WHERE site_id=$1 AND conversation_id=$2 AND user_id=$3',
    [otherSiteId, otherSiteConversationId, bob.id],
  );
  assert.equal(
    otherSiteConversationMarkerAfterRevokedRead.rows[0].last_read_at?.toISOString() ?? null,
    otherSiteConversationMarkerBefore.rows[0].last_read_at?.toISOString() ?? null,
  );

  // Notification read-all must deny after membership revocation and leave all
  // unread rows untouched; the active-member control remains site-scoped.
  const readAllSiteNotification = await pool.query(
    "INSERT INTO social_notifications(site_id,user_id,notification_type,payload) VALUES($1,$2,'community.read-all.test','{}'::jsonb) RETURNING id,read_at",
    [siteId, bob.id],
  );
  const readAllOtherSiteNotification = await pool.query(
    "INSERT INTO social_notifications(site_id,user_id,notification_type,payload) VALUES($1,$2,'community.read-all.other-site.test','{}'::jsonb) RETURNING id,read_at",
    [otherSiteId, bob.id],
  );
  const readAllGate = createGate();
  let staleReadAllError = null;
  let staleReadAllResponse = null;
  const staleReadAllRequest = invoke({
    pool,
    siteId,
    user: bob,
    method: 'POST',
    pathname: '/api/v1/sites/' + siteId + '/community/notifications/read-all',
    afterSiteCheck: async () => {
      readAllGate.signal();
      await readAllGate.wait;
    },
  });
  await readAllGate.entered;
  const removedReadAllMembership = await pool.query(
    'DELETE FROM site_memberships WHERE site_id=$1 AND user_id=$2 RETURNING user_id',
    [siteId, bob.id],
  );
  assert.equal(removedReadAllMembership.rowCount, 1);
  readAllGate.release();
  try {
    staleReadAllResponse = await staleReadAllRequest;
  } catch (error) {
    staleReadAllError = error;
  } finally {
    await pool.query(
      'INSERT INTO site_memberships(site_id,user_id,role_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
      [siteId, bob.id, roleId],
    );
  }
  assert.equal(staleReadAllError?.statusCode ?? staleReadAllResponse?.statusCode, 403);
  assert.equal(staleReadAllError?.code, 'ERR_VIRGOSCORPIO_HUB_TENANT_FORBIDDEN');
  assert.equal(staleReadAllResponse, null);
  const readAllSiteAfterRevoke = await pool.query(
    'SELECT read_at FROM social_notifications WHERE site_id=$1 AND user_id=$2 AND id=$3',
    [siteId, bob.id, readAllSiteNotification.rows[0].id],
  );
  const readAllOtherSiteAfterRevoke = await pool.query(
    'SELECT read_at FROM social_notifications WHERE site_id=$1 AND user_id=$2 AND id=$3',
    [otherSiteId, bob.id, readAllOtherSiteNotification.rows[0].id],
  );
  assert.equal(readAllSiteAfterRevoke.rows[0].read_at, null);
  assert.equal(readAllOtherSiteAfterRevoke.rows[0].read_at, null);
  const activeReadAll = await invoke({
    pool,
    siteId,
    user: bob,
    method: 'POST',
    pathname: '/api/v1/sites/' + siteId + '/community/notifications/read-all',
  });
  assert.equal(activeReadAll.statusCode, 200);
  assert.ok(activeReadAll.payload.markedRead >= 1);
  const readAllSiteAfterPositive = await pool.query(
    'SELECT read_at FROM social_notifications WHERE site_id=$1 AND user_id=$2 AND id=$3',
    [siteId, bob.id, readAllSiteNotification.rows[0].id],
  );
  const readAllOtherSiteAfterPositive = await pool.query(
    'SELECT read_at FROM social_notifications WHERE site_id=$1 AND user_id=$2 AND id=$3',
    [otherSiteId, bob.id, readAllOtherSiteNotification.rows[0].id],
  );
  assert.ok(readAllSiteAfterPositive.rows[0].read_at);
  assert.equal(readAllOtherSiteAfterPositive.rows[0].read_at, null);

  // Specific-notification read must also serialize with site-membership
  // revocation, then remain scoped to the selected site on the positive path.
  const specificSiteNotification = await pool.query(
    "INSERT INTO social_notifications(site_id,user_id,notification_type,payload) VALUES($1,$2,'community.read-one.test','{}'::jsonb) RETURNING id,read_at",
    [siteId, bob.id],
  );
  const specificOtherSiteNotification = await pool.query(
    "INSERT INTO social_notifications(site_id,user_id,notification_type,payload) VALUES($1,$2,'community.read-one.other-site.test','{}'::jsonb) RETURNING id,read_at",
    [otherSiteId, bob.id],
  );
  const specificReadGate = createGate();
  let staleSpecificReadError = null;
  let staleSpecificReadResponse = null;
  const staleSpecificReadRequest = invoke({
    pool,
    siteId,
    user: bob,
    method: 'POST',
    pathname: '/api/v1/sites/' + siteId + '/community/notifications/' + specificSiteNotification.rows[0].id + '/read',
    afterSiteCheck: async () => {
      specificReadGate.signal();
      await specificReadGate.wait;
    },
  });
  await specificReadGate.entered;
  const removedSpecificReadMembership = await pool.query(
    'DELETE FROM site_memberships WHERE site_id=$1 AND user_id=$2 RETURNING user_id',
    [siteId, bob.id],
  );
  assert.equal(removedSpecificReadMembership.rowCount, 1);
  specificReadGate.release();
  try {
    staleSpecificReadResponse = await staleSpecificReadRequest;
  } catch (error) {
    staleSpecificReadError = error;
  } finally {
    await pool.query(
      'INSERT INTO site_memberships(site_id,user_id,role_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
      [siteId, bob.id, roleId],
    );
  }
  assert.equal(staleSpecificReadError?.statusCode ?? staleSpecificReadResponse?.statusCode, 403);
  assert.equal(staleSpecificReadError?.code, 'ERR_VIRGOSCORPIO_HUB_TENANT_FORBIDDEN');
  assert.equal(staleSpecificReadResponse, null);
  const specificSiteAfterRevoke = await pool.query(
    'SELECT read_at FROM social_notifications WHERE site_id=$1 AND user_id=$2 AND id=$3',
    [siteId, bob.id, specificSiteNotification.rows[0].id],
  );
  const specificOtherSiteAfterRevoke = await pool.query(
    'SELECT read_at FROM social_notifications WHERE site_id=$1 AND user_id=$2 AND id=$3',
    [otherSiteId, bob.id, specificOtherSiteNotification.rows[0].id],
  );
  assert.equal(specificSiteAfterRevoke.rows[0].read_at, null);
  assert.equal(specificOtherSiteAfterRevoke.rows[0].read_at, null);
  const activeSpecificRead = await invoke({
    pool,
    siteId,
    user: bob,
    method: 'POST',
    pathname: '/api/v1/sites/' + siteId + '/community/notifications/' + specificSiteNotification.rows[0].id + '/read',
  });
  assert.equal(activeSpecificRead.statusCode, 200);
  assert.ok(activeSpecificRead.payload.notification.read_at);
  const specificOtherSiteAfterPositive = await pool.query(
    'SELECT read_at FROM social_notifications WHERE site_id=$1 AND user_id=$2 AND id=$3',
    [otherSiteId, bob.id, specificOtherSiteNotification.rows[0].id],
  );
  assert.equal(specificOtherSiteAfterPositive.rows[0].read_at, null);

  // A failed second marker write must roll back the conversation marker as well.
  const atomicReadNotification = await pool.query(
    "INSERT INTO social_notifications(site_id,user_id,notification_type,payload) VALUES($1,$2,'community.message.atomic-test',jsonb_build_object('conversationId',$3::text)) RETURNING id,read_at",
    [siteId, bob.id, fixtures.conversationId],
  );
  const atomicConversationMarkerBefore = await pool.query(
    'SELECT last_read_at FROM social_conversation_members WHERE site_id=$1 AND conversation_id=$2 AND user_id=$3 AND left_at IS NULL',
    [siteId, fixtures.conversationId, bob.id],
  );
  await assert.rejects(
    invoke({
      pool,
      siteId,
      user: bob,
      method: 'POST',
      pathname: '/api/v1/sites/' + siteId + '/community/conversations/' + fixtures.conversationId + '/read',
      failNotificationReadUpdate: true,
    }),
    error => error.message === 'Forced notification read-marker failure.',
  );
  const atomicConversationMarkerAfterFailure = await pool.query(
    'SELECT last_read_at FROM social_conversation_members WHERE site_id=$1 AND conversation_id=$2 AND user_id=$3 AND left_at IS NULL',
    [siteId, fixtures.conversationId, bob.id],
  );
  const atomicNotificationAfterFailure = await pool.query(
    'SELECT read_at FROM social_notifications WHERE site_id=$1 AND user_id=$2 AND id=$3',
    [siteId, bob.id, atomicReadNotification.rows[0].id],
  );
  assert.equal(
    atomicConversationMarkerAfterFailure.rows[0].last_read_at?.toISOString() ?? null,
    atomicConversationMarkerBefore.rows[0].last_read_at?.toISOString() ?? null,
  );
  assert.equal(atomicNotificationAfterFailure.rows[0].read_at, null);
  const activeConversationRead = await invoke({
    pool,
    siteId,
    user: bob,
    method: 'POST',
    pathname: '/api/v1/sites/' + siteId + '/community/conversations/' + fixtures.conversationId + '/read',
  });
  assert.equal(activeConversationRead.statusCode, 200);
  assert.ok(activeConversationRead.payload.conversationRead.last_read_at);
  const atomicNotificationAfterCommit = await pool.query(
    'SELECT read_at FROM social_notifications WHERE site_id=$1 AND user_id=$2 AND id=$3',
    [siteId, bob.id, atomicReadNotification.rows[0].id],
  );
  assert.ok(atomicNotificationAfterCommit.rows[0].read_at);
  const otherSiteConversationMarkerAfterPositive = await pool.query(
    'SELECT last_read_at FROM social_conversation_members WHERE site_id=$1 AND conversation_id=$2 AND user_id=$3',
    [otherSiteId, otherSiteConversationId, bob.id],
  );
  assert.equal(
    otherSiteConversationMarkerAfterPositive.rows[0].last_read_at?.toISOString() ?? null,
    otherSiteConversationMarkerBefore.rows[0].last_read_at?.toISOString() ?? null,
  );

  const block = await invoke({
    pool, siteId, user: bob, method: 'POST', pathname: `/api/v1/sites/${siteId}/community/blocks`,
    body: { userId: alice.id, reason: 'Integration block' }
  });
  assert.equal(block.statusCode, 201);
  await assert.rejects(
    invoke({ pool, siteId, user: alice, method: 'POST', pathname: `/api/v1/sites/${siteId}/community/conversations/${fixtures.conversationId}/messages`, body: { body: 'This should be blocked.' } }),
    error => error.code === 'ERR_VIRGOSCORPIO_HUB_COMMUNITY_BLOCKED' && error.statusCode === 403
  );

  const report = await invoke({
    pool, siteId, user: alice, method: 'POST', pathname: `/api/v1/sites/${siteId}/community/reports`,
    body: { targetType: 'user', targetId: bob.id, category: 'harassment', detail: 'Integration report' }
  });
  assert.equal(report.statusCode, 201);
  fixtures.reportId = report.payload.report.id;
  const reviewed = await invoke({
    pool, siteId, user: bob, method: 'PATCH', pathname: `/api/v1/sites/${siteId}/community/reports/${fixtures.reportId}`,
    body: { status: 'reviewing', moderationNote: 'Review started' }
  });
  assert.equal(reviewed.payload.report.status, 'reviewing');
  const dismissed = await invoke({
    pool, siteId, user: bob, method: 'PATCH', pathname: `/api/v1/sites/${siteId}/community/reports/${fixtures.reportId}`,
    body: { status: 'dismissed', moderationNote: 'Reviewed in integration test' }
  });
  assert.equal(dismissed.payload.report.status, 'dismissed');

  const activity = await pool.query(
    "INSERT INTO social_activities(site_id,actor_id,activity_type,body,visibility) VALUES($1,$2,'status','Moderation fixture','members') RETURNING id",
    [siteId, alice.id]
  );
  fixtures.activityId = activity.rows[0].id;
  const hidden = await invoke({
    pool, siteId, user: bob, method: 'POST', pathname: `/api/v1/sites/${siteId}/community/moderation`,
    body: { targetType: 'activity', targetId: fixtures.activityId, action: 'hide', reason: 'Integration moderation' }
  });
  assert.equal(hidden.payload.moderation.action, 'hide');
  const deletedActivity = await pool.query('SELECT deleted_at FROM social_activities WHERE site_id=$1 AND id=$2', [siteId, fixtures.activityId]);
  assert.ok(deletedActivity.rows[0].deleted_at);

  const notifications = await invoke({ pool, siteId, user: bob, method: 'GET', pathname: `/api/v1/sites/${siteId}/community/notifications` });
  assert.ok(notifications.payload.notifications.length > 0);
  const readAll = await invoke({ pool, siteId, user: bob, method: 'POST', pathname: `/api/v1/sites/${siteId}/community/notifications/read-all` });
  assert.ok(readAll.payload.markedRead >= 1);
  const moderationAudit = await pool.query("SELECT count(*)::int AS count FROM virgoscorpio_hub_moderation_actions WHERE site_id=$1 AND target_id=$2", [siteId, fixtures.reportId]);
  assert.equal(moderationAudit.rows[0].count, 1);


  // Block writes must be serialized with actor and target membership/account revocation.
  const aliceBlockRowsBefore = await pool.query(
    'SELECT count(*)::int AS count FROM social_blocks WHERE site_id=$1 AND blocker_id=$2 AND blocked_id=$3',
    [siteId, alice.id, bob.id],
  );
  assert.equal(aliceBlockRowsBefore.rows[0].count, 0);

  const blockMembershipGate = createGate();
  const staleBlockAfterMembershipRevocation = invoke({
    pool,
    siteId,
    user: alice,
    method: 'POST',
    pathname: '/api/v1/sites/' + siteId + '/community/blocks',
    body: { userId: bob.id, reason: 'Must not persist after blocker membership revocation.' },
    afterReadJson: async () => {
      blockMembershipGate.signal();
      await blockMembershipGate.wait;
    },
  });
  await blockMembershipGate.entered;
  const removedBlockerMembership = await pool.query(
    'DELETE FROM site_memberships WHERE site_id=$1 AND user_id=$2 RETURNING user_id',
    [siteId, alice.id],
  );
  assert.equal(removedBlockerMembership.rowCount, 1);
  blockMembershipGate.release();
  await assert.rejects(
    staleBlockAfterMembershipRevocation,
    error => error.statusCode === 403 && error.code === 'ERR_VIRGOSCORPIO_HUB_TENANT_FORBIDDEN',
  );
  const blockRowsAfterMembershipRevocation = await pool.query(
    'SELECT count(*)::int AS count FROM social_blocks WHERE site_id=$1 AND blocker_id=$2 AND blocked_id=$3',
    [siteId, alice.id, bob.id],
  );
  assert.equal(blockRowsAfterMembershipRevocation.rows[0].count, 0);
  await pool.query(
    'INSERT INTO site_memberships(site_id,user_id,role_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
    [siteId, alice.id, roleId],
  );

  const blockAccountGate = createGate();
  const staleBlockAfterAccountDisable = invoke({
    pool,
    siteId,
    user: alice,
    method: 'POST',
    pathname: '/api/v1/sites/' + siteId + '/community/blocks',
    body: { userId: bob.id, reason: 'Must not persist after blocker account disablement.' },
    afterReadJson: async () => {
      blockAccountGate.signal();
      await blockAccountGate.wait;
    },
  });
  await blockAccountGate.entered;
  await pool.query("UPDATE users SET status='disabled' WHERE id=$1", [alice.id]);
  blockAccountGate.release();
  await assert.rejects(
    staleBlockAfterAccountDisable,
    error => error.statusCode === 403 && error.code === 'ERR_VIRGOSCORPIO_HUB_TENANT_FORBIDDEN',
  );
  const blockRowsAfterAccountDisable = await pool.query(
    'SELECT count(*)::int AS count FROM social_blocks WHERE site_id=$1 AND blocker_id=$2 AND blocked_id=$3',
    [siteId, alice.id, bob.id],
  );
  assert.equal(blockRowsAfterAccountDisable.rows[0].count, 0);
  await pool.query("UPDATE users SET status='active' WHERE id=$1", [alice.id]);

  const blockTargetGate = createGate();
  const staleBlockAfterTargetRevocation = invoke({
    pool,
    siteId,
    user: alice,
    method: 'POST',
    pathname: '/api/v1/sites/' + siteId + '/community/blocks',
    body: { userId: bob.id, reason: 'Must not persist after target membership revocation.' },
    blockTargetId: bob.id,
    afterBlockTargetCheck: async () => {
      blockTargetGate.signal();
      await blockTargetGate.wait;
    },
  });
  await blockTargetGate.entered;
  const removedBlockTargetMembership = await pool.query(
    'DELETE FROM site_memberships WHERE site_id=$1 AND user_id=$2 RETURNING user_id',
    [siteId, bob.id],
  );
  assert.equal(removedBlockTargetMembership.rowCount, 1);
  blockTargetGate.release();
  await assert.rejects(
    staleBlockAfterTargetRevocation,
    error => error.statusCode === 404 && error.code === 'ERR_VIRGOSCORPIO_HUB_COMMUNITY_USER_NOT_FOUND',
  );
  const blockRowsAfterTargetRevocation = await pool.query(
    'SELECT count(*)::int AS count FROM social_blocks WHERE site_id=$1 AND blocker_id=$2 AND blocked_id=$3',
    [siteId, alice.id, bob.id],
  );
  assert.equal(blockRowsAfterTargetRevocation.rows[0].count, 0);
  await pool.query(
    'INSERT INTO site_memberships(site_id,user_id,role_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
    [siteId, bob.id, roleId],
  );

  // DELETE must not remove an existing block once the actor loses site access.
  const blockRowBeforeRevokedUnblock = await pool.query(
    'SELECT count(*)::int AS count FROM social_blocks WHERE site_id=$1 AND blocker_id=$2 AND blocked_id=$3',
    [siteId, bob.id, alice.id],
  );
  assert.equal(blockRowBeforeRevokedUnblock.rows[0].count, 1);
  const unblockGate = createGate();
  const staleUnblockAfterMembershipRevocation = invoke({
    pool,
    siteId,
    user: bob,
    method: 'DELETE',
    pathname: '/api/v1/sites/' + siteId + '/community/blocks/' + alice.id,
    afterSiteCheck: async () => {
      unblockGate.signal();
      await unblockGate.wait;
    },
  });
  await unblockGate.entered;
  const removedUnblockerMembership = await pool.query(
    'DELETE FROM site_memberships WHERE site_id=$1 AND user_id=$2 RETURNING user_id',
    [siteId, bob.id],
  );
  assert.equal(removedUnblockerMembership.rowCount, 1);
  unblockGate.release();
  await assert.rejects(
    staleUnblockAfterMembershipRevocation,
    error => error.statusCode === 403 && error.code === 'ERR_VIRGOSCORPIO_HUB_TENANT_FORBIDDEN',
  );
  const blockRowAfterRevokedUnblock = await pool.query(
    'SELECT count(*)::int AS count FROM social_blocks WHERE site_id=$1 AND blocker_id=$2 AND blocked_id=$3',
    [siteId, bob.id, alice.id],
  );
  assert.equal(blockRowAfterRevokedUnblock.rows[0].count, 1);
  await pool.query(
    'INSERT INTO site_memberships(site_id,user_id,role_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
    [siteId, bob.id, roleId],
  );

  // Preserve the earlier block fixture; the concurrency probe mutates both directions.
  const originalReverseBlock = await pool.query(
    'SELECT reason FROM social_blocks WHERE site_id=$1 AND blocker_id=$2 AND blocked_id=$3',
    [siteId, bob.id, alice.id],
  );
  assert.equal(originalReverseBlock.rowCount, 1);
  const originalReverseBlockReason = originalReverseBlock.rows[0].reason;

  // Reciprocal requests lock both participant sets in the same sorted order.
  const reciprocalBlocks = await Promise.all([
    invoke({
      pool,
      siteId,
      user: alice,
      method: 'POST',
      pathname: '/api/v1/sites/' + siteId + '/community/blocks',
      body: { userId: bob.id, reason: 'Reciprocal lock-order check A.' },
    }),
    invoke({
      pool,
      siteId,
      user: bob,
      method: 'POST',
      pathname: '/api/v1/sites/' + siteId + '/community/blocks',
      body: { userId: alice.id, reason: 'Reciprocal lock-order check B.' },
    }),
  ]);
  assert.deepEqual(reciprocalBlocks.map(result => result.statusCode), [201, 201]);
  const reciprocalBlockCount = await pool.query(
    'SELECT count(*)::int AS count FROM social_blocks WHERE site_id=$1 AND ((blocker_id=$2 AND blocked_id=$3) OR (blocker_id=$3 AND blocked_id=$2))',
    [siteId, alice.id, bob.id],
  );
  assert.equal(reciprocalBlockCount.rows[0].count, 2);

  // Remove only the probe's new Alice -> Bob block and restore Bob -> Alice.
  await pool.query('DELETE FROM social_blocks WHERE site_id=$1 AND blocker_id=$2 AND blocked_id=$3', [siteId, alice.id, bob.id]);
  await pool.query('UPDATE social_blocks SET reason=$4 WHERE site_id=$1 AND blocker_id=$2 AND blocked_id=$3', [siteId, bob.id, alice.id, originalReverseBlockReason]);

  // A successful request-time membership check is not permission to mutate
  // after a site administrator has committed the actor's revocation.
  function createGate() {
    let signalEntered;
    let release;
    const entered = new Promise(resolve => { signalEntered = resolve; });
    const pending = new Promise(resolve => { release = resolve; });
    return {
      entered,
      wait: pending,
      signal: signalEntered,
      release,
    };
  }

  const reportNotificationCountBefore = await pool.query(
    "SELECT count(*)::int AS count FROM social_notifications WHERE site_id=$1 AND notification_type='community.report.created'",
    [siteId],
  );
  const reportSubmissionGate = createGate();
  const staleSubmission = invoke({
    pool,
    siteId,
    user: bob,
    method: 'POST',
    pathname: '/api/v1/sites/' + siteId + '/community/reports',
    body: {
      targetType: 'user',
      targetId: alice.id,
      category: 'other',
      detail: 'Must not persist after reporter membership is revoked.',
    },
    afterReadJson: async () => {
      reportSubmissionGate.signal();
      await reportSubmissionGate.wait;
    },
  });
  await reportSubmissionGate.entered;
  const revokedReporter = await pool.query(
    'DELETE FROM site_memberships WHERE site_id=$1 AND user_id=$2 RETURNING user_id',
    [siteId, bob.id],
  );
  assert.equal(revokedReporter.rowCount, 1);
  reportSubmissionGate.release();
  await assert.rejects(
    staleSubmission,
    error => error.statusCode === 403 &&
      error.code === 'ERR_VIRGOSCORPIO_HUB_TENANT_FORBIDDEN',
  );
  const staleSubmissionRows = await pool.query(
    "SELECT count(*)::int AS count FROM social_reports WHERE site_id=$1 AND reporter_id=$2 AND detail=$3",
    [siteId, bob.id, 'Must not persist after reporter membership is revoked.'],
  );
  assert.equal(staleSubmissionRows.rows[0].count, 0);
  const reportNotificationCountAfter = await pool.query(
    "SELECT count(*)::int AS count FROM social_notifications WHERE site_id=$1 AND notification_type='community.report.created'",
    [siteId],
  );
  assert.equal(
    reportNotificationCountAfter.rows[0].count,
    reportNotificationCountBefore.rows[0].count,
    'A revoked reporter must not notify moderators.',
  );

  // Account disablement also invalidates the preflight result. Restore the
  // membership first so the request reaches body parsing before disablement.
  await pool.query(
    'INSERT INTO site_memberships(site_id,user_id,role_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
    [siteId, bob.id, roleId],
  );
  const accountRevocationGate = createGate();
  const reportAccountNotificationCountBefore = await pool.query(
    "SELECT count(*)::int AS count FROM social_notifications WHERE site_id=$1 AND notification_type='community.report.created'",
    [siteId],
  );
  const staleAccountSubmission = invoke({
    pool,
    siteId,
    user: bob,
    method: 'POST',
    pathname: '/api/v1/sites/' + siteId + '/community/reports',
    body: {
      targetType: 'user',
      targetId: alice.id,
      category: 'other',
      detail: 'Must not persist after reporter account is disabled.',
    },
    afterReadJson: async () => {
      accountRevocationGate.signal();
      await accountRevocationGate.wait;
    },
  });
  await accountRevocationGate.entered;
  const disabledReporter = await pool.query(
    "UPDATE users SET status='disabled' WHERE id=$1 RETURNING id",
    [bob.id],
  );
  assert.equal(disabledReporter.rowCount, 1);
  accountRevocationGate.release();
  await assert.rejects(
    staleAccountSubmission,
    error => error.statusCode === 403 &&
      error.code === 'ERR_VIRGOSCORPIO_HUB_TENANT_FORBIDDEN',
  );
  const disabledReporterRows = await pool.query(
    "SELECT count(*)::int AS count FROM social_reports WHERE site_id=$1 AND reporter_id=$2 AND detail=$3",
    [siteId, bob.id, 'Must not persist after reporter account is disabled.'],
  );
  assert.equal(disabledReporterRows.rows[0].count, 0);
  const reportNotificationCountAfterAccountDisable = await pool.query(
    "SELECT count(*)::int AS count FROM social_notifications WHERE site_id=$1 AND notification_type='community.report.created'",
    [siteId],
  );
  assert.equal(
    reportNotificationCountAfterAccountDisable.rows[0].count,
    reportAccountNotificationCountBefore.rows[0].count,
    'A disabled reporter must not notify moderators.',
  );

  // Repeat the preflight/revocation ordering for the privileged report status
  // mutation. Its capability must still exist at the SQL write boundary.
  await pool.query(
    "UPDATE social_reports SET status='open' WHERE site_id=$1 AND id=$2",
    [siteId, fixtures.reportId],
  );
  const reportModerationGate = createGate();
  const staleModeration = invoke({
    pool,
    siteId,
    user: alice,
    method: 'PATCH',
    pathname: '/api/v1/sites/' + siteId + '/community/reports/' + fixtures.reportId,
    body: { status: 'dismissed', moderationNote: 'Must not persist after capability revocation.' },
    afterCapabilityCheck: async ({ capability }) => {
      assert.equal(capability, 'community:moderate');
      reportModerationGate.signal();
      await reportModerationGate.wait;
    },
  });
  await reportModerationGate.entered;
  const revokedModerationCapability = await pool.query(
    "UPDATE roles SET capabilities=capabilities-'community:moderate' WHERE id=$1 RETURNING capabilities",
    [roleId],
  );
  assert.equal(revokedModerationCapability.rowCount, 1);
  assert.equal(
    revokedModerationCapability.rows[0].capabilities.includes('community:moderate'),
    false,
  );
  reportModerationGate.release();
  await assert.rejects(
    staleModeration,
    error => error.statusCode === 403 &&
      error.code === 'ERR_VIRGOSCORPIO_HUB_FORBIDDEN',
  );
  const unchangedReport = await pool.query(
    'SELECT status FROM social_reports WHERE site_id=$1 AND id=$2',
    [siteId, fixtures.reportId],
  );
  assert.equal(unchangedReport.rows[0].status, 'open');
  const unchangedModerationAudit = await pool.query(
    "SELECT count(*)::int AS count FROM virgoscorpio_hub_moderation_actions WHERE site_id=$1 AND target_id=$2",
    [siteId, fixtures.reportId],
  );
  assert.equal(unchangedModerationAudit.rows[0].count, 1);
});

test(
  'site membership removal preserves conversation history and message notifications until rejoin',
  { skip: !enabled },
  async t => {
    const pool = createPostgresPool({ ...process.env, DATABASE_POOL_MAX: '8' });
    const siteIds = [];
    const userIds = [];

    t.after(async () => {
      if (siteIds.length) {
        await pool.query('DELETE FROM sites WHERE id=ANY($1::uuid[])', [siteIds]).catch(() => {});
      }
      if (userIds.length) {
        await pool.query('DELETE FROM auth_sessions WHERE user_id=ANY($1::uuid[])', [userIds]).catch(() => {});
        await pool.query('DELETE FROM users WHERE id=ANY($1::uuid[])', [userIds]).catch(() => {});
      }
      await pool.end();
    });

    const siteAResult = await pool.query(
      'INSERT INTO sites(slug,name) VALUES($1,$2) RETURNING id',
      ['membership-preserve-a-' + randomUUID().slice(0, 10), 'Membership Preserve Site A'],
    );
    const siteA = siteAResult.rows[0].id;
    siteIds.push(siteA);

    const siteBResult = await pool.query(
      'INSERT INTO sites(slug,name) VALUES($1,$2) RETURNING id',
      ['membership-preserve-b-' + randomUUID().slice(0, 10), 'Membership Preserve Site B'],
    );
    const siteB = siteBResult.rows[0].id;
    siteIds.push(siteB);

    const rolesResult = await pool.query(
      "SELECT id,slug FROM roles WHERE slug IN ('site-owner','editor')",
    );
    const roles = new Map(rolesResult.rows.map(role => [role.slug, role.id]));
    assert.ok(roles.get('site-owner'), 'the site-owner role must be seeded');
    assert.ok(roles.get('editor'), 'the editor role must be seeded');

    async function createUser(label) {
      const emailLocalPart = label.toLowerCase().replace(/[^a-z0-9]+/g, '-');
      const email = 'membership-preserve-' + emailLocalPart + '-' + randomUUID() + '@example.test';
      const result = await pool.query(
        "INSERT INTO users(email,display_name,status) VALUES($1,$2,'active') RETURNING id,email,display_name",
        [email, label],
      );
      userIds.push(result.rows[0].id);
      return {
        id: result.rows[0].id,
        email: result.rows[0].email,
        displayName: result.rows[0].display_name,
      };
    }

    const owner = await createUser('Site Owner');
    const alice = await createUser('Conversation Sender');
    const bob = await createUser('Conversation Recipient');

    await pool.query(
      'INSERT INTO site_memberships(site_id,user_id,role_id) VALUES($1,$2,$3),($1,$4,$5),($1,$6,$5),($7,$2,$3),($7,$4,$5),($7,$6,$5)',
      [siteA, owner.id, roles.get('site-owner'), alice.id, roles.get('editor'), bob.id, siteB],
    );

    const identity = createIdentityService({
      pool,
      env: { ...process.env, NODE_ENV: 'test' },
      onAuthorizationChange: async () => {},
    });

    const conversationAResponse = await invoke({
      pool,
      siteId: siteA,
      user: alice,
      method: 'POST',
      pathname: '/api/v1/sites/' + siteA + '/community/conversations',
      body: { recipientId: bob.id },
    });
    assert.equal(conversationAResponse.statusCode, 201);
    const conversationA = conversationAResponse.payload.conversation.id;

    const baselineMessage = await invoke({
      pool,
      siteId: siteA,
      user: alice,
      method: 'POST',
      pathname: '/api/v1/sites/' + siteA + '/community/conversations/' + conversationA + '/messages',
      body: { body: 'Created before the recipient is temporarily off-site.' },
    });
    assert.equal(baselineMessage.statusCode, 201);
    const baselineMessageId = baselineMessage.payload.message.id;
    const baselineMessageNotification = await pool.query(
      "SELECT id,read_at FROM social_notifications WHERE site_id=$1 AND user_id=$2 AND notification_type='community.message.new' AND payload->>'messageId'=$3",
      [siteA, bob.id, baselineMessageId],
    );
    assert.equal(baselineMessageNotification.rowCount, 1);
    const baselineNotificationId = baselineMessageNotification.rows[0].id;
    assert.equal(baselineMessageNotification.rows[0].read_at, null);

    const markBaselineNotificationRead = await invoke({
      pool,
      siteId: siteA,
      user: bob,
      method: 'POST',
      pathname: '/api/v1/sites/' + siteA + '/community/notifications/' + baselineNotificationId + '/read',
    });
    assert.equal(markBaselineNotificationRead.statusCode, 200);
    assert.equal(markBaselineNotificationRead.payload.notification.id, baselineNotificationId);
    assert.ok(markBaselineNotificationRead.payload.notification.read_at);
    const baselineReadAt = new Date(markBaselineNotificationRead.payload.notification.read_at);
    assert.ok(Number.isFinite(baselineReadAt.getTime()), 'the baseline notification must have a valid read timestamp');

    const persistedReadBaseline = await pool.query(
      'SELECT read_at FROM social_notifications WHERE site_id=$1 AND user_id=$2 AND id=$3',
      [siteA, bob.id, baselineNotificationId],
    );
    assert.equal(persistedReadBaseline.rowCount, 1);
    assert.equal(persistedReadBaseline.rows[0].read_at.toISOString(), baselineReadAt.toISOString());

    const conversationBResponse = await invoke({
      pool,
      siteId: siteB,
      user: alice,
      method: 'POST',
      pathname: '/api/v1/sites/' + siteB + '/community/conversations',
      body: { recipientId: bob.id },
    });
    assert.equal(conversationBResponse.statusCode, 201);
    const conversationB = conversationBResponse.payload.conversation.id;

    const siteBMessage = await invoke({
      pool,
      siteId: siteB,
      user: alice,
      method: 'POST',
      pathname: '/api/v1/sites/' + siteB + '/community/conversations/' + conversationB + '/messages',
      body: { body: 'Site B positive-control message.' },
    });
    assert.equal(siteBMessage.statusCode, 201);

    async function snapshotSite(siteId) {
      const queries = {
        memberships: [
          'SELECT site_id,user_id,role_id,created_at FROM site_memberships WHERE site_id=$1 ORDER BY user_id,role_id',
        ],
        conversations: [
          'SELECT id,site_id,conversation_type,group_id,created_by,created_at,updated_at FROM social_conversations WHERE site_id=$1 ORDER BY id',
        ],
        conversationMembers: [
          'SELECT conversation_id,site_id,user_id,joined_at,left_at,last_read_at FROM social_conversation_members WHERE site_id=$1 ORDER BY conversation_id,user_id',
        ],
        messages: [
          'SELECT id,site_id,conversation_id,sender_id,body,status,created_at,updated_at,deleted_at FROM social_messages WHERE site_id=$1 ORDER BY id',
        ],
        notifications: [
          'SELECT id,site_id,user_id,notification_type,payload,read_at,created_at FROM social_notifications WHERE site_id=$1 ORDER BY id',
        ],
        auditEvents: [
          'SELECT id,site_id,actor_id,action,target_type,target_id,result,request_id,details,created_at FROM audit_events WHERE site_id=$1 ORDER BY id',
        ],
      };
      const snapshot = {};
      for (const [name, [sql]] of Object.entries(queries)) {
        snapshot[name] = (await pool.query(sql, [siteId])).rows;
      }
      return snapshot;
    }

    const siteBSnapshotBefore = await snapshotSite(siteB);
    const originalConversationMember = await pool.query(
      'SELECT joined_at,left_at,last_read_at FROM social_conversation_members WHERE site_id=$1 AND conversation_id=$2 AND user_id=$3',
      [siteA, conversationA, bob.id],
    );
    assert.equal(originalConversationMember.rowCount, 1);
    assert.equal(originalConversationMember.rows[0].left_at, null);

    await identity.removeMember({ siteId: siteA, userId: bob.id, actorId: owner.id });
    const removedSiteMembership = await pool.query(
      'SELECT user_id FROM site_memberships WHERE site_id=$1 AND user_id=$2',
      [siteA, bob.id],
    );
    assert.equal(removedSiteMembership.rowCount, 0);

    const messageDuringAbsence = await invoke({
      pool,
      siteId: siteA,
      user: alice,
      method: 'POST',
      pathname: '/api/v1/sites/' + siteA + '/community/conversations/' + conversationA + '/messages',
      body: { body: 'Created while the recipient is temporarily off-site.' },
    });
    assert.equal(messageDuringAbsence.statusCode, 201);
    const messageId = messageDuringAbsence.payload.message.id;

    const preservedParticipant = await pool.query(
      'SELECT joined_at,left_at,last_read_at FROM social_conversation_members WHERE site_id=$1 AND conversation_id=$2 AND user_id=$3',
      [siteA, conversationA, bob.id],
    );
    assert.equal(preservedParticipant.rowCount, 1);
    assert.equal(preservedParticipant.rows[0].joined_at.toISOString(), originalConversationMember.rows[0].joined_at.toISOString());
    assert.equal(preservedParticipant.rows[0].left_at, null);
    assert.equal(
      preservedParticipant.rows[0].last_read_at?.toISOString() ?? null,
      originalConversationMember.rows[0].last_read_at?.toISOString() ?? null,
    );

    const persistedMessageNotifications = await pool.query(
      "SELECT id,user_id,notification_type,payload,read_at FROM social_notifications WHERE site_id=$1 AND notification_type='community.message.new' AND payload->>'messageId'=$2 ORDER BY user_id",
      [siteA, messageId],
    );
    assert.deepEqual(
      persistedMessageNotifications.rows.map(row => row.user_id),
      [bob.id],
      'the non-left recipient must receive exactly one persisted message notification while site membership is absent',
    );
    const notificationId = persistedMessageNotifications.rows[0].id;
    assert.equal(persistedMessageNotifications.rows[0].payload.conversationId, conversationA);
    assert.equal(persistedMessageNotifications.rows[0].read_at, null);

    for (const pathname of [
      '/api/v1/sites/' + siteA + '/community/conversations',
      '/api/v1/sites/' + siteA + '/community/conversations/' + conversationA + '/messages',
      '/api/v1/sites/' + siteA + '/community/notifications',
    ]) {
      await assert.rejects(
        invoke({ pool, siteId: siteA, user: bob, method: 'GET', pathname }),
        error => error.statusCode === 403 && error.code === 'ERR_VIRGOSCORPIO_HUB_SITE_ACCESS',
        'site access must remain denied while the site membership is absent: ' + pathname,
      );
    }

    await assert.rejects(
      invoke({
        pool,
        siteId: siteA,
        user: bob,
        method: 'POST',
        pathname: '/api/v1/sites/' + siteA + '/community/notifications/' + baselineNotificationId + '/read',
      }),
      error => error.statusCode === 403 && error.code === 'ERR_VIRGOSCORPIO_HUB_SITE_ACCESS',
      'a removed member must not mark a retained notification as read while site access is absent',
    );
    const unchangedReadBaseline = await pool.query(
      'SELECT read_at FROM social_notifications WHERE site_id=$1 AND user_id=$2 AND id=$3',
      [siteA, bob.id, baselineNotificationId],
    );
    assert.equal(unchangedReadBaseline.rowCount, 1);
    assert.equal(
      unchangedReadBaseline.rows[0].read_at.toISOString(),
      baselineReadAt.toISOString(),
      'the previously-read notification timestamp must remain unchanged during the membership gap',
    );

    const siteBWhileAbsent = await invoke({
      pool,
      siteId: siteB,
      user: bob,
      method: 'GET',
      pathname: '/api/v1/sites/' + siteB + '/community/conversations',
    });
    assert.equal(siteBWhileAbsent.statusCode, 200);
    assert.ok(
      siteBWhileAbsent.payload.conversations.some(conversation => conversation.id === conversationB),
      'the same user must retain independent Site B conversation access',
    );

    await identity.addMember({
      siteId: siteA,
      email: bob.email,
      roleSlug: 'editor',
      actorId: owner.id,
    });

    const restoredConversations = await invoke({
      pool,
      siteId: siteA,
      user: bob,
      method: 'GET',
      pathname: '/api/v1/sites/' + siteA + '/community/conversations',
    });
    assert.equal(restoredConversations.statusCode, 200);
    assert.ok(restoredConversations.payload.conversations.some(conversation => conversation.id === conversationA));

    const rejoinedConversationMember = await pool.query(
      'SELECT joined_at,left_at,last_read_at FROM social_conversation_members WHERE site_id=$1 AND conversation_id=$2 AND user_id=$3',
      [siteA, conversationA, bob.id],
    );
    assert.equal(rejoinedConversationMember.rowCount, 1);
    assert.equal(rejoinedConversationMember.rows[0].joined_at.toISOString(), originalConversationMember.rows[0].joined_at.toISOString());
    assert.equal(rejoinedConversationMember.rows[0].left_at, null, 'site rejoin must restore the original non-left conversation participant');
    assert.equal(
      rejoinedConversationMember.rows[0].last_read_at?.toISOString() ?? null,
      originalConversationMember.rows[0].last_read_at?.toISOString() ?? null,
      'the membership gap must not advance or reset the original conversation read marker',
    );

    const restoredMessages = await invoke({
      pool,
      siteId: siteA,
      user: bob,
      method: 'GET',
      pathname: '/api/v1/sites/' + siteA + '/community/conversations/' + conversationA + '/messages',
    });
    assert.equal(restoredMessages.statusCode, 200);
    assert.ok(
      restoredMessages.payload.messages.some(message => message.id === messageId && message.body === 'Created while the recipient is temporarily off-site.'),
      'rejoining must restore access to the original message created during absence',
    );

    const restoredInbox = await invoke({
      pool,
      siteId: siteA,
      user: bob,
      method: 'GET',
      pathname: '/api/v1/sites/' + siteA + '/community/notifications',
    });
    assert.equal(restoredInbox.statusCode, 200);
    const restoredReadNotification = restoredInbox.payload.notifications.find(
      notification => notification.id === baselineNotificationId,
    );
    assert.ok(restoredReadNotification, 'rejoining must restore access to the previously-read notification');
    assert.equal(
      new Date(restoredReadNotification.read_at).toISOString(),
      baselineReadAt.toISOString(),
      'the previously-read notification must retain its original read timestamp after rejoin',
    );

    const restoredNotification = restoredInbox.payload.notifications.find(notification => notification.id === notificationId);
    assert.ok(restoredNotification, 'rejoining must restore access to the exact notification created during absence');
    assert.equal(restoredNotification.notification_type, 'community.message.new');
    assert.equal(restoredNotification.payload.messageId, messageId);
    assert.equal(restoredNotification.payload.conversationId, conversationA);
    assert.equal(restoredNotification.read_at, null, 'the retained notification remains unread until explicitly read');

    assert.deepEqual(
      await snapshotSite(siteB),
      siteBSnapshotBefore,
      'the Site A membership lifecycle must not mutate Site B memberships, conversations, messages, notifications, or audit history',
    );
  },
);
