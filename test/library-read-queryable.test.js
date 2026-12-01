'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { createLibraryStore } = require('../packages/library/src/file-store');

const siteId = '11111111-1111-4111-8111-111111111111';
const assetId = '22222222-2222-4222-8222-222222222222';

test('library list, detail, and history use the caller transaction queryable', async () => {
  let poolQueries = 0;
  const pool = {
    async query() {
      poolQueries += 1;
      throw new Error('metadata read escaped the caller transaction');
    },
    async connect() {
      throw new Error('metadata read must not open a second transaction');
    },
  };
  const item = { id: assetId, site_id: siteId, status: 'active' };
  const versions = [{ asset_id: assetId, version: 1 }];
  const calls = [];
  const queryable = {
    async query(sql, values) {
      calls.push({ sql, values });
      if (sql.includes('SELECT 1 FROM library_assets')) return { rowCount: 1, rows: [{}] };
      if (sql.includes('library_asset_versions')) return { rows: versions, rowCount: versions.length };
      if (sql.includes('FROM library_assets')) return { rows: [item], rowCount: 1 };
      throw new Error('Unexpected library query: ' + sql);
    },
  };
  const store = createLibraryStore({ pool });

  const items = await store.list({ siteId, category: 'image', query: 'logo', queryable });
  const detail = await store.get({ siteId, id: assetId, queryable });
  const history = await store.history({ siteId, id: assetId, queryable });

  assert.equal(items[0], item);
  assert.equal(detail, item);
  assert.equal(history, versions);
  assert.equal(poolQueries, 0);
  assert.equal(calls.length, 4);
  assert.ok(calls.every(call => Array.isArray(call.values)));
  assert.match(calls[0].sql, /site_id=\$1/);
  assert.match(calls[1].sql, /site_id=\$1 AND id=\$2/);
  assert.match(calls[2].sql, /site_id=\$1 AND id=\$2/);
  assert.match(calls[3].sql, /library_asset_versions/);
});

test('library object bytes are read from committed metadata and remain size/hash verified', async () => {
  let poolQueries = 0;
  const bytes = Buffer.from('private library bytes');
  const storageReads = [];
  const pool = {
    async query() {
      poolQueries += 1;
      throw new Error('byte fetch must not perform an implicit metadata query');
    },
  };
  const storageAdapter = {
    provider: 'test',
    async getObject({ key }) {
      storageReads.push(key);
      return bytes;
    },
  };
  const store = createLibraryStore({ pool, storageAdapter });
  const asset = {
    id: assetId,
    site_id: siteId,
    status: 'active',
    storage_key: siteId + '/' + assetId + '/v1.bin',
    byte_size: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  };

  const result = await store.getBufferByAsset({ asset });

  assert.equal(result.asset, asset);
  assert.deepEqual(result.data, bytes);
  assert.deepEqual(storageReads, [asset.storage_key]);
  assert.equal(poolQueries, 0);

  const corrupt = await store.getBufferByAsset({
    asset: { ...asset, sha256: '0'.repeat(64) },
  });
  assert.equal(corrupt, null);
  assert.equal(storageReads.length, 2);
});
