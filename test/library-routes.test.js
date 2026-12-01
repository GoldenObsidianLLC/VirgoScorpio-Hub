'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { handleLibraryRoute } = require('../apps/api/src/library-routes');
const { handlePlatformRoute } = require('../apps/api/src/platform-routes');

const siteId = '11111111-1111-4111-8111-111111111111';
const assetId = '22222222-2222-4222-8222-222222222222';
const actorId = '33333333-3333-4333-8333-333333333333';
const requestId = 'req-library-test-01';

function fail(statusCode, code, message, details) {
  const error = new Error(message);
  error.statusCode = statusCode;
  error.code = code;
  error.details = details;
  return error;
}

function createContext({
  path = '/api/v1/unmatched',
  method = 'GET',
  body = {},
  events = [],
  pool = {},
  libraryStore = {},
  identity = { async audit(entry, options = {}) { events.push({ type: 'audit', entry, options }); } }
} = {}) {
  const res = {
    statusCode: 0,
    payload: null,
    headers: null,
    data: null,
    writeHead(statusCode, headers) {
      this.statusCode = statusCode;
      this.headers = headers;
      events.push({ type: 'writeHead', statusCode, headers });
    },
    end(data) {
      this.data = data;
      events.push({ type: 'end', data });
    }
  };

  return {
    req: { method, headers: {}, socket: { remoteAddress: '127.0.0.1' } },
    res,
    url: new URL(`http://localhost${path}`),
    actor: { user: { id: actorId, email: 'library-user@example.test' } },
    requestId,
    localPool: pool,
    libraryStore,
    identity,
    firewall: { clearCache() {} },
    env: {},
    maxBody: 1_000_000,
    maxLibraryBody: 750_000,
    maxOptimizerBytes: 8_000_000,
    async withTransaction(_pool, work) {
      events.push({ type: 'transaction-begin' });
      const queryable = { transaction: 'library-read-test' };
      try { const result = await work(queryable); events.push({ type: 'transaction-commit' }); return result; }
      catch (error) { events.push({ type: 'transaction-rollback' }); throw error; }
    },
    async assertSiteCapabilityInTransaction(queryable, _ctx, targetSiteId, userId, capability) {
      events.push({ type: 'transaction-capability', queryable, siteId: targetSiteId, userId, capability });
    },
    async siteIdFor(input) {
      events.push({ type: 'site', siteId: input.routeSiteId || null });
      return input.routeSiteId;
    },
    async requireCapability(_actor, targetSiteId, capability) {
      events.push({ type: 'capability', siteId: targetSiteId, capability });
    },
    async readJson(_req, maxBytes) {
      events.push({ type: 'readJson', maxBytes });
      return body;
    },
    sendJson(response, statusCode, payload) {
      response.statusCode = statusCode;
      response.payload = payload;
      events.push({ type: 'sendJson', statusCode });
      return true;
    },
    fail
  };
}

test('library router declines unrelated paths without touching dependencies', async () => {
  const events = [];
  const ctx = createContext({ events });

  assert.equal(await handleLibraryRoute(ctx), false);
  assert.deepEqual(events, []);
  assert.equal(ctx.res.statusCode, 0);
});

test('library listing resolves site and capability before reading the tenant-scoped store', async () => {
  const events = [];
  const items = [{ id: assetId, site_id: siteId, asset_kind: 'image' }];
  const ctx = createContext({
    path: `/api/v1/sites/${siteId}/library/items?category=image&q=logo&limit=12&offset=3`,
    events,
    libraryStore: {
      async list(input) {
        events.push({ type: 'list', input });
        return items;
      }
    }
  });

  assert.equal(await handleLibraryRoute(ctx), true);
  assert.equal(ctx.res.statusCode, 200);
  assert.deepEqual(ctx.res.payload.items, items);
  assert.deepEqual(events.map(event => event.type), ['site', 'capability', 'transaction-begin', 'transaction-capability', 'list', 'transaction-commit', 'sendJson']);
  assert.deepEqual(events[4].input, {
    siteId,
    category: 'image',
    query: 'logo',
    limit: '12',
    offset: '3',
    queryable: { transaction: 'library-read-test' }
  });
  assert.equal(events[1].capability, 'library:manage');
});

test('asset detail and version history share one capability-checked metadata transaction', async () => {
  const events = [];
  const item = { id: assetId, site_id: siteId, status: 'active' };
  const versions = [{ asset_id: assetId, version: 1 }];
  const ctx = createContext({
    path: '/api/v1/sites/' + siteId + '/library/items/' + assetId,
    events,
    libraryStore: {
      async get(input) { events.push({ type: 'get', input }); return item; },
      async history(input) { events.push({ type: 'history', input }); return versions; }
    }
  });
  assert.equal(await handleLibraryRoute(ctx), true);
  assert.deepEqual(ctx.res.payload.item, item);
  assert.deepEqual(ctx.res.payload.versions, versions);
  assert.deepEqual(events.map(event => event.type), ['site', 'capability', 'transaction-begin', 'transaction-capability', 'get', 'history', 'transaction-commit', 'sendJson']);
  assert.equal(events[4].input.queryable, events[5].input.queryable);
  assert.equal(events[4].input.queryable.transaction, 'library-read-test');
});
test('library upload uses the library body limit and records a metadata-only audit event', async () => {
  const events = [];
  const body = {
    category: 'image',
    dataBase64: 'cG5n',
    mimeType: 'image/png',
    fileName: 'brand.png',
    displayName: 'Brand mark',
    isPublic: false,
    metadata: { source: 'test' }
  };
  const asset = {
    id: assetId,
    asset_kind: 'image',
    mime_type: 'image/png',
    byte_size: 3,
    sha256: 'a'.repeat(64),
    is_public: false
  };
  const transactionClient = { transaction: 'upload-client' };
  const ctx = createContext({
    path: `/api/v1/sites/${siteId}/library/items`,
    method: 'POST',
    body,
    events,
    libraryStore: {
      async upload(input) {
        events.push({ type: 'upload', input });
        assert.equal(typeof input.onAssetUploaded, 'function');
        await input.onAssetUploaded({ queryable: transactionClient, result: asset });
        return asset;
      }
    }
  });

  assert.equal(await handleLibraryRoute(ctx), true);
  assert.equal(ctx.res.statusCode, 201);
  assert.deepEqual(ctx.res.payload.item, asset);
  assert.equal(ctx.res.payload.url, null);
  assert.deepEqual(events.map(event => event.type), [
    'site', 'capability', 'readJson', 'upload', 'audit', 'sendJson'
  ]);
  assert.equal(events[2].maxBytes, 750_000);
  assert.equal(events[3].input.siteId, siteId);
  assert.equal(events[3].input.actorId, actorId);
  assert.equal(events[4].entry.action, 'library.asset_uploaded');
  assert.equal(events[4].options.queryable, transactionClient, 'audit must use the store transaction client');
  assert.equal(events[4].entry.details.sha256, 'a'.repeat(64));
  assert.equal(JSON.stringify(events[4]).includes('cG5n'), false, 'audit must not contain uploaded file data');
});

test('cross-site rejection happens before library capability checks or storage access', async () => {
  const events = [];
  const ctx = createContext({
    path: `/api/v1/sites/${siteId}/library/items`,
    events,
    libraryStore: {
      async list() {
        events.push({ type: 'list' });
        throw new Error('cross-site request must not reach storage');
      }
    }
  });
  ctx.siteIdFor = async input => {
    events.push({ type: 'site-reject', siteId: input.routeSiteId });
    throw fail(403, 'ERR_VIRGOSCORPIO_HUB_SITE_SCOPE_MISMATCH', 'Site scope mismatch.');
  };

  await assert.rejects(
    handleLibraryRoute(ctx),
    error => error.statusCode === 403 && error.code === 'ERR_VIRGOSCORPIO_HUB_SITE_SCOPE_MISMATCH'
  );
  assert.deepEqual(events.map(event => event.type), ['site-reject']);
});

test('private asset download sends hardened no-store headers and reads bytes after metadata authorization commits', async () => {
  const events = [];
  const data = Buffer.from('private asset');
  const asset = { id: assetId, status: 'active', original_name: 'report\r\n\"unsafe\".pdf', mime_type: 'application/pdf', storage_key: 'private/key', byte_size: data.length, sha256: require('node:crypto').createHash('sha256').update(data).digest('hex') };
  const ctx = createContext({
    path: '/api/v1/sites/' + siteId + '/library/items/' + assetId + '/download',
    events,
    libraryStore: {
      async get(input) { events.push({ type: 'get', input }); return asset; },
      async getBufferByAsset(input) {
        events.push({ type: 'getBufferByAsset', input });
        assert.ok(events.some(event => event.type === 'transaction-commit'), 'object bytes must be read only after metadata authorization commits');
        return { asset: input.asset, data };
      }
    }
  });

  assert.equal(await handleLibraryRoute(ctx), true);
  assert.equal(ctx.res.statusCode, 200);
  assert.equal(ctx.res.data, data);
  assert.deepEqual(events.map(event => event.type), [
    'site', 'capability', 'transaction-begin', 'transaction-capability', 'get',
    'transaction-commit', 'getBufferByAsset', 'writeHead', 'end'
  ]);
  assert.equal(events[4].input.siteId, siteId);
  assert.equal(events[4].input.id, assetId);
  assert.equal(events[4].input.queryable.transaction, 'library-read-test');
  assert.equal(ctx.res.headers['cache-control'], 'private, no-store');
  assert.equal(ctx.res.headers['x-content-type-options'], 'nosniff');
  assert.equal(ctx.res.headers['content-security-policy'], "default-src 'none'; sandbox");
  assert.equal(ctx.res.headers['content-type'], 'application/pdf');
  assert.equal(ctx.res.headers['content-disposition'], 'attachment; filename="report___unsafe_.pdf"');
});
test('asset version replacement persists its audit inside the versioned store transaction', async () => {
  const events = [];
  const body = { expectedVersion: 2, dataBase64: 'cG5n', mimeType: 'image/png', fileName: 'new.png' };
  const item = { id: assetId, version: 3, mime_type: 'image/png', sha256: 'b'.repeat(64) };
  const transactionClient = { transaction: 'replace-version-client' };
  const ctx = createContext({
    path: `/api/v1/sites/${siteId}/library/items/${assetId}`,
    method: 'PUT',
    body,
    events,
    libraryStore: {
      async replaceVersion(input) {
        events.push({ type: 'replaceVersion', input });
        assert.equal(typeof input.onVersionReplaced, 'function');
        await input.onVersionReplaced({ queryable: transactionClient, result: item });
        return item;
      }
    }
  });

  assert.equal(await handleLibraryRoute(ctx), true);
  assert.equal(ctx.res.statusCode, 200);
  assert.deepEqual(ctx.res.payload.item, item);
  assert.deepEqual(events.map(event => event.type), [
    'site', 'capability', 'readJson', 'replaceVersion', 'audit', 'sendJson'
  ]);
  assert.equal(events[2].maxBytes, 750_000);
  assert.equal(events[3].input.expectedVersion, 2);
  assert.equal(events[4].entry.action, 'library.asset_version_replaced');
  assert.equal(events[4].options.queryable, transactionClient, 'audit must use the version transaction client');
  assert.equal(events[4].entry.details.version, 3);
});

test('library route-level errors use the established Hub error namespace', async t => {
  await t.test('configured storage is required', async () => {
    const ctx = createContext({
      path: `/api/v1/sites/${siteId}/library/items`,
      libraryStore: null,
    });
    await assert.rejects(
      handleLibraryRoute(ctx),
      error => error.statusCode === 503 && error.code === 'ERR_VIRGOSCORPIO_HUB_LIBRARY_DISABLED',
    );
  });

  await t.test('missing private asset preserves its established error code', async () => {
    const ctx = createContext({
      path: `/api/v1/sites/${siteId}/library/items/${assetId}/download`,
      libraryStore: { async get() { return null; }, async getBufferByAsset() { assert.fail('must not read bytes for a missing asset'); } },
    });
    await assert.rejects(
      handleLibraryRoute(ctx),
      error => error.statusCode === 404 && error.code === 'ERR_VIRGOSCORPIO_HUB_LIBRARY_NOT_FOUND',
    );
  });
});

test('unsupported optimization is recorded as skipped without invoking a media provider', async () => {
  const events = [];
  const statuses = [];
  const bytes = Buffer.from('%PDF');
  const asset = { id: assetId, status: 'active', asset_kind: 'document', mime_type: 'application/pdf', version: 1, storage_key: 'key', byte_size: bytes.length, sha256: require('node:crypto').createHash('sha256').update(bytes).digest('hex') };
  const ctx = createContext({
    path: '/api/v1/sites/' + siteId + '/library/items/' + assetId + '/optimize',
    method: 'POST',
    events,
    libraryStore: {
      async get(input) { events.push({ type: 'get', input }); return asset; },
      async getBufferByAsset(input) { events.push({ type: 'getBufferByAsset', input }); return { asset: input.asset, data: bytes }; },
      async markOptimization(input) { statuses.push(input); events.push({ type: 'markOptimization', input }); return { id: assetId, version: input.expectedVersion || 1 }; }
    }
  });
  assert.equal(await handleLibraryRoute(ctx), true);
  assert.equal(ctx.res.statusCode, 200);
  assert.deepEqual(ctx.res.payload.optimization, { status: 'skipped', reason: 'no-optimizer-for-this-media-type' });
  assert.deepEqual(statuses.map(entry => entry.status), ['processing', 'skipped']);
  assert.equal(statuses.every(entry => entry.siteId === siteId && entry.id === assetId), true);
  assert.ok(events.findIndex(event => event.type === 'transaction-commit') < events.findIndex(event => event.type === 'getBufferByAsset'));
});
test('platform composition delegates library requests to the dedicated route family', async () => {
  const events = [];
  const items = [{ id: assetId, site_id: siteId, asset_kind: 'image' }];
  const ctx = createContext({
    path: `/api/v1/sites/${siteId}/library/items`,
    events,
    pool: { async connect() { return { async query() { return { rows: [], rowCount: 0 }; }, release() {} }; } },
    libraryStore: {
      async list(input) {
        events.push({ type: 'list', input });
        return items;
      }
    }
  });

  ctx.actor.isDeveloper = true; // Keep this composition test independent of a live identity database.
  assert.equal(await handlePlatformRoute(ctx), true);
  assert.equal(ctx.res.statusCode, 200);
  assert.deepEqual(ctx.res.payload.items, items);
  assert.deepEqual(events.map(event => event.type), ['site', 'capability', 'list', 'sendJson']);
});

test('unauthorized library upload is rejected before reading the request body', async () => {
  const events = [];
  const body = {
    category: 'image',
    dataBase64: 'oversized-payload-sentinel', // readJson call is the observable buffering boundary
    mimeType: 'image/png',
    fileName: 'large.png'
  };
  const ctx = createContext({
    path: `/api/v1/sites/${siteId}/library/items`,
    method: 'POST',
    body,
    events,
    libraryStore: {
      async upload() {
        events.push({ type: 'upload' });
        throw new Error('unauthorized request must not reach storage');
      }
    }
  });
  // Simulate authorization failure (e.g., user lacks library:manage capability)
  ctx.requireCapability = async (_actor, targetSiteId, capability) => {
    events.push({ type: 'capability-reject', siteId: targetSiteId, capability });
    throw fail(403, 'ERR_VIRGOSCORPIO_HUB_CAPABILITY_REQUIRED', 'Capability library:manage is required.');
  };

  await assert.rejects(
    handleLibraryRoute(ctx),
    error => error.statusCode === 403 && error.code === 'ERR_VIRGOSCORPIO_HUB_CAPABILITY_REQUIRED'
  );
  // Verify that readJson was never called - body was not consumed
  assert.deepEqual(events.map(event => event.type), ['site', 'capability-reject']);
  assert.equal(events.some(event => event.type === 'readJson'), false, 'readJson must not be called before authorization');
  assert.equal(events.some(event => event.type === 'upload'), false, 'storage must not be accessed');
});

test('unauthorized asset version replacement is rejected before reading the request body', async () => {
  const events = [];
  const body = {
    expectedVersion: 1,
    dataBase64: 'oversized-payload-sentinel', // readJson call is the observable buffering boundary
    mimeType: 'video/mp4',
    fileName: 'large.mp4'
  };
  const ctx = createContext({
    path: `/api/v1/sites/${siteId}/library/items/${assetId}`,
    method: 'PUT',
    body,
    events,
    libraryStore: {
      async replaceVersion() {
        events.push({ type: 'replaceVersion' });
        throw new Error('unauthorized request must not reach storage');
      }
    }
  });
  // Simulate site membership failure (e.g., user not a member of the site)
  ctx.siteIdFor = async (input) => {
    events.push({ type: 'site-reject', siteId: input.routeSiteId });
    throw fail(403, 'ERR_VIRGOSCORPIO_HUB_SITE_SCOPE_MISMATCH', 'Site scope mismatch.');
  };

  await assert.rejects(
    handleLibraryRoute(ctx),
    error => error.statusCode === 403 && error.code === 'ERR_VIRGOSCORPIO_HUB_SITE_SCOPE_MISMATCH'
  );
  // Verify that readJson was never called - body was not consumed
  assert.deepEqual(events.map(event => event.type), ['site-reject']);
  assert.equal(events.some(event => event.type === 'readJson'), false, 'readJson must not be called before authorization');
  assert.equal(events.some(event => event.type === 'replaceVersion'), false, 'storage must not be accessed');
});

test('unauthorized asset metadata update is rejected before reading the request body', async () => {
  const events = [];
  const body = {
    expectedVersion: 1,
    patch: { displayName: 'Updated', metadata: { key: 'oversized-payload-sentinel' } } // readJson call is the observable buffering boundary
  };
  const ctx = createContext({
    path: `/api/v1/sites/${siteId}/library/items/${assetId}`,
    method: 'PATCH',
    body,
    events,
    libraryStore: {
      async updateMetadata() {
        events.push({ type: 'updateMetadata' });
        throw new Error('unauthorized request must not reach storage');
      }
    }
  });
  // Simulate capability failure
  ctx.requireCapability = async (_actor, targetSiteId, capability) => {
    events.push({ type: 'capability-reject', siteId: targetSiteId, capability });
    throw fail(403, 'ERR_VIRGOSCORPIO_HUB_CAPABILITY_REQUIRED', 'Capability library:manage is required.');
  };

  await assert.rejects(
    handleLibraryRoute(ctx),
    error => error.statusCode === 403 && error.code === 'ERR_VIRGOSCORPIO_HUB_CAPABILITY_REQUIRED'
  );
  // Verify that readJson was never called - body was not consumed
  assert.deepEqual(events.map(event => event.type), ['site', 'capability-reject']);
  assert.equal(events.some(event => event.type === 'readJson'), false, 'readJson must not be called before authorization');
  assert.equal(events.some(event => event.type === 'updateMetadata'), false, 'storage must not be accessed');
});

test('unauthorized asset deletion is rejected before reading the request body', async () => {
  const events = [];
  const body = {
    expectedVersion: 1,
    reason: 'oversized-payload-sentinel' // readJson call is the observable buffering boundary
  };
  const ctx = createContext({
    path: `/api/v1/sites/${siteId}/library/items/${assetId}`,
    method: 'DELETE',
    body,
    events,
    libraryStore: {
      async delete() {
        events.push({ type: 'delete' });
        throw new Error('unauthorized request must not reach storage');
      }
    }
  });
  // Simulate site-membership rejection before capability checks or body parsing.
  ctx.siteIdFor = async (input) => {
    events.push({ type: 'site-reject', siteId: input.routeSiteId });
    throw fail(403, 'ERR_VIRGOSCORPIO_HUB_SITE_SCOPE_MISMATCH', 'Site scope mismatch.');
  };

  await assert.rejects(
    handleLibraryRoute(ctx),
    error => error.statusCode === 403 && error.code === 'ERR_VIRGOSCORPIO_HUB_SITE_SCOPE_MISMATCH'
  );
  // Verify that readJson was never called - body was not consumed
  assert.deepEqual(events.map(event => event.type), ['site-reject']);
  assert.equal(events.some(event => event.type === 'readJson'), false, 'readJson must not be called before authorization');
  assert.equal(events.some(event => event.type === 'delete'), false, 'storage must not be accessed');
});

test('body site selector is revalidated after parsing without repeating membership authorization', async () => {
  const events = [];
  const otherSiteId = '44444444-4444-4444-8444-444444444444';
  const body = { siteId: otherSiteId, category: 'image', dataBase64: 'cG5n', mimeType: 'image/png', fileName: 'wrong-site.png' };
  const ctx = createContext({
    path: '/api/v1/sites/' + siteId + '/library/items',
    method: 'POST',
    body,
    events,
    libraryStore: {
      async upload() {
        events.push({ type: 'upload' });
        throw new Error('mismatched body site must not reach storage');
      }
    }
  });
  ctx.siteIdFor = async input => {
    const selectedBodySiteId = input.body?.siteId;
    events.push({ type: 'site', bodySiteId: selectedBodySiteId || null, requireMembership: input.requireMembership });
    if (selectedBodySiteId && selectedBodySiteId !== input.routeSiteId) {
      throw fail(400, 'ERR_VIRGOSCORPIO_HUB_SITE_CONTEXT_MISMATCH', 'All site selectors in the request must identify the same site.');
    }
    return input.routeSiteId;
  };

  await assert.rejects(
    handleLibraryRoute(ctx),
    error => error.statusCode === 400 && error.code === 'ERR_VIRGOSCORPIO_HUB_SITE_CONTEXT_MISMATCH'
  );
  assert.deepEqual(events, [
    { type: 'site', bodySiteId: null, requireMembership: undefined },
    { type: 'capability', siteId, capability: 'library:manage' },
    { type: 'readJson', maxBytes: 750_000 },
    { type: 'site', bodySiteId: otherSiteId, requireMembership: false }
  ]);
});

test('authorized library upload reads body after authorization checks pass', async () => {
  const events = [];
  const body = {
    category: 'image',
    dataBase64: 'cG5n',
    mimeType: 'image/png',
    fileName: 'authorized.png'
  };
  const asset = {
    id: assetId,
    asset_kind: 'image',
    mime_type: 'image/png',
    byte_size: 3,
    sha256: 'c'.repeat(64),
    is_public: false
  };
  const ctx = createContext({
    path: `/api/v1/sites/${siteId}/library/items`,
    method: 'POST',
    body,
    events,
    libraryStore: {
      async upload(input) {
        events.push({ type: 'upload', input });
        return asset;
      }
    }
  });

  assert.equal(await handleLibraryRoute(ctx), true);
  assert.equal(ctx.res.statusCode, 201);
  // Verify authorization happens before body read
  assert.deepEqual(events.map(event => event.type), [
    'site', 'capability', 'readJson', 'upload', 'sendJson'
  ]);
  const siteIndex = events.findIndex(e => e.type === 'site');
  const capabilityIndex = events.findIndex(e => e.type === 'capability');
  const readJsonIndex = events.findIndex(e => e.type === 'readJson');
  assert.ok(siteIndex < readJsonIndex, 'site check must happen before readJson');
  assert.ok(capabilityIndex < readJsonIndex, 'capability check must happen before readJson');
});

test('library GET requests do not consume request body even when authorized', async () => {
  const events = [];
  const items = [{ id: assetId, site_id: siteId, asset_kind: 'image' }];
  const ctx = createContext({
    path: `/api/v1/sites/${siteId}/library/items`,
    method: 'GET',
    events,
    libraryStore: {
      async list(input) {
        events.push({ type: 'list', input });
        return items;
      }
    }
  });

  assert.equal(await handleLibraryRoute(ctx), true);
  assert.equal(ctx.res.statusCode, 200);
  // Verify readJson is never called for GET requests
  assert.deepEqual(events.map(event => event.type), ['site', 'capability', 'transaction-begin', 'transaction-capability', 'list', 'transaction-commit', 'sendJson']);
  assert.equal(events.some(event => event.type === 'readJson'), false, 'GET requests must not read body');
});

test('library download requests do not consume request body and read bytes after metadata commit', async () => {
  const events = [];
  const data = Buffer.from('asset data');
  const asset = { id: assetId, status: 'active', original_name: 'file.pdf', mime_type: 'application/pdf', storage_key: 'key', byte_size: data.length, sha256: require('node:crypto').createHash('sha256').update(data).digest('hex') };
  const ctx = createContext({
    path: '/api/v1/sites/' + siteId + '/library/items/' + assetId + '/download',
    method: 'GET',
    events,
    libraryStore: {
      async get(input) { events.push({ type: 'get', input }); return asset; },
      async getBufferByAsset(input) { events.push({ type: 'getBufferByAsset', input }); return { asset: input.asset, data }; }
    }
  });
  assert.equal(await handleLibraryRoute(ctx), true);
  assert.equal(ctx.res.statusCode, 200);
  assert.equal(events.some(event => event.type === 'readJson'), false, 'download requests must not read body');
  assert.ok(events.findIndex(event => event.type === 'transaction-commit') < events.findIndex(event => event.type === 'getBufferByAsset'));
  assert.deepEqual(ctx.res.data, data);
});
