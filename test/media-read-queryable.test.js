'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createLocalMediaStore } = require('../packages/media/src/local-store');
const { createS3MediaStore } = require('../packages/media/src/s3-store');

const SITE_ID = '11111111-1111-4111-8111-111111111111';
const ITEMS = [
  { id: '22222222-2222-4222-8222-222222222222', mime_type: 'image/png', byte_size: 123 },
];

const providers = [
  ['local', pool => createLocalMediaStore({ pool, root: process.cwd() })],
  ['S3', pool => createS3MediaStore({
    pool,
    client: {},
    commands: {},
    env: { NODE_ENV: 'test', S3_BUCKET: 'virgoscorpio-hub-media-test', S3_REGION: 'us-east-1' },
  })],
];

for (const [provider, createStore] of providers) {
  test(provider + ' media listing uses a supplied transaction queryable and keeps the pool default', async () => {
    const poolQueries = [];
    const queryableQueries = [];
    const pool = {
      async query(sql, values) {
        poolQueries.push({ sql: String(sql), values });
        return { rows: ITEMS };
      },
    };
    const queryable = {
      async query(sql, values) {
        queryableQueries.push({ sql: String(sql), values });
        return { rows: ITEMS };
      },
    };
    const store = createStore(pool);

    const listed = await store.list({ siteId: SITE_ID, limit: '12', queryable });
    assert.deepEqual(listed, ITEMS);
    assert.equal(queryableQueries.length, 1);
    assert.equal(poolQueries.length, 0, 'transaction reads must not fall back to the independent pool');
    assert.match(queryableQueries[0].sql, /FROM media_assets WHERE site_id=\$1/);
    assert.deepEqual(queryableQueries[0].values, [SITE_ID, 12]);

    const legacy = await store.list({ siteId: SITE_ID, limit: '7' });
    assert.deepEqual(legacy, ITEMS);
    assert.equal(poolQueries.length, 1, 'omitting queryable preserves the pool-backed API');
    assert.deepEqual(poolQueries[0].values, [SITE_ID, 7]);
  });
}
