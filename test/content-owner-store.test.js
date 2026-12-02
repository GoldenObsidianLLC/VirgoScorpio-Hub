'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createPostgresStore } = require('../packages/db/src/postgres-store');

test('owner-scoped content lookup binds site, content ID, owner, and deletion state in SQL', async () => {
  const calls = [];
  const row = {
    id: '33333333-3333-4333-8333-333333333333',
    site_id: '11111111-1111-4111-8111-111111111111',
    created_by: '22222222-2222-4222-8222-222222222222',
    content_type: 'page'
  };
  const store = createPostgresStore({
    pool: {
      async query(sql, values) {
        calls.push({ sql, values });
        return { rows: [row] };
      }
    }
  });

  const result = await store.getByIdForOwner({
    siteId: row.site_id,
    id: row.id,
    actorId: row.created_by
  });

  assert.equal(result, row);
  assert.equal(calls.length, 1);
  assert.match(calls[0].sql, /WHERE site_id=\$1 AND id=\$2 AND created_by=\$3 AND deleted_at IS NULL/);
  assert.deepEqual(calls[0].values, [row.site_id, row.id, row.created_by]);
});

test('page detail and revision reads accept a transaction queryable and preserve pool defaults', async () => {
  const poolCalls = [];
  const transactionCalls = [];
  const siteId = '11111111-1111-4111-8111-111111111111';
  const contentId = '33333333-3333-4333-8333-333333333333';
  const content = { id: contentId, site_id: siteId, content_type: 'page', created_by: '22222222-2222-4222-8222-222222222222' };
  const revisions = [{ id: '44444444-4444-4444-8444-444444444444', version: 1 }];
  const pool = {
    async query(sql, values) {
      poolCalls.push({ sql, values });
      return { rows: sql.includes('content_revisions') ? revisions : [content] };
    },
  };
  const transaction = {
    async query(sql, values) {
      transactionCalls.push({ sql, values });
      return { rows: sql.includes('content_revisions') ? revisions : [content] };
    },
  };
  const store = createPostgresStore({ pool });

  assert.equal(store.supportsTransactionQueryables, true);
  assert.equal(await store.getById({ siteId, id: contentId, queryable: transaction }).then(row => row.id), contentId);
  assert.equal(await store.listRevisions({ siteId, contentId, contentType: 'page', queryable: transaction }).then(rows => rows[0].version), 1);
  assert.equal(transactionCalls.length, 2);
  assert.equal(poolCalls.length, 0);

  assert.equal(await store.getById({ siteId, id: contentId }).then(row => row.id), contentId);
  assert.equal(await store.listRevisions({ siteId, contentId, contentType: 'page' }).then(rows => rows[0].version), 1);
  assert.equal(poolCalls.length, 2);
  assert.deepEqual(transactionCalls.map(call => call.values), [[siteId, contentId], [siteId, contentId, 50, 'page']]);
  assert.deepEqual(poolCalls.map(call => call.values), [[siteId, contentId], [siteId, contentId, 50, 'page']]);
});

test('owner-scoped detail accepts a transaction queryable and preserves the pool default', async () => {
  const poolCalls = [];
  const transactionCalls = [];
  const row = {
    id: '33333333-3333-4333-8333-333333333333',
    site_id: '11111111-1111-4111-8111-111111111111',
    created_by: '22222222-2222-4222-8222-222222222222',
    content_type: 'article',
  };
  const pool = {
    async query(sql, values) { poolCalls.push({ sql, values }); return { rows: [row] }; },
  };
  const transaction = {
    async query(sql, values) { transactionCalls.push({ sql, values }); return { rows: [row] }; },
  };
  const store = createPostgresStore({ pool });

  assert.equal(await store.getByIdForOwner({ siteId: row.site_id, id: row.id, actorId: row.created_by, queryable: transaction }), row);
  assert.equal(await store.getByIdForOwner({ siteId: row.site_id, id: row.id, actorId: row.created_by }), row);
  assert.equal(transactionCalls.length, 1);
  assert.equal(poolCalls.length, 1);
  assert.deepEqual(transactionCalls[0].values, [row.site_id, row.id, row.created_by]);
  assert.deepEqual(poolCalls[0].values, [row.site_id, row.id, row.created_by]);
});
