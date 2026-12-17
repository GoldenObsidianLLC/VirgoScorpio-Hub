'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID, createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createPostgresPool, createPostgresStore } = require('../../packages/db/src/postgres-store');
const { createIdentityService, hashPassword } = require('../../packages/auth/src/service');
const { createLibraryStore } = require('../../packages/library/src/file-store');
const { createApiServer } = require('../../apps/api/src/server');
const { waitForDatabaseWriteLock } = require('../helpers/postgres-locks');
const { assertCapabilityRevocationBlocksRequest, assertCapabilityRevocationBlocksRead } = require('../helpers/tenant-read-authorization');

const enabled = Boolean(
  process.env.DATABASE_URL &&
  process.env.VIRGOSCORPIO_HUB_RUN_POSTGRES_INTEGRATION === 'true'
);

async function seedLibraryAsset({ pool, libraryRoot, siteId, id, bytes, displayName, isPublic, createdBy = null, assetKind = 'document', mimeType = 'text/plain', extension = 'txt' }) {
  const storageKey = `${siteId}/${id}/v1.${extension}`;
  const digest = createHash('sha256').update(bytes).digest('hex');
  const filePath = path.join(libraryRoot, ...storageKey.split('/'));
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, bytes, { flag: 'wx' });

  await pool.query(
    `INSERT INTO library_assets(
       id,site_id,asset_kind,display_name,original_name,storage_provider,storage_key,
       mime_type,byte_size,sha256,is_public,version,status,optimization_status,
       metadata,created_by,updated_by,malware_scan_status,malware_scan_engine,malware_scanned_at
     ) VALUES($1,$2,$10,$3,$4,'local',$5,$11,$6,$7,$8,1,'active','pending',
       '{}'::jsonb,$9,$9,'clean','integration-fixture',now())`,
    [id, siteId, displayName, `${displayName}.${extension}`, storageKey, bytes.length, digest, isPublic, createdBy, assetKind, mimeType]
  );

  await pool.query(
    `INSERT INTO library_asset_versions(asset_id,version,snapshot,storage_key,sha256,created_by)
     VALUES($1,1,$2::jsonb,$3,$4,$5)`,
    [
      id,
      JSON.stringify({
        displayName,
        originalName: `${displayName}.${extension}`,
        altText: '',
        caption: '',
        description: '',
        isPublic,
        metadata: {},
      }),
      storageKey,
      digest,
      createdBy,
    ]
  );

  return { id, siteId, storageKey, bytes, digest, displayName };
}

async function listFilesRecursively(root) {
  const entries = await fs.readdir(root, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const absolute = path.join(root, entry.name);
    if (entry.isDirectory()) files.push(...await listFilesRecursively(absolute));
    else files.push(path.relative(root, absolute).split(path.sep).join('/'));
  }
  return files.sort();
}

async function assertRevocationWinsAfterBarrier({ pool, roleId, capability, barrierReached, releaseBarrier, requestPromise, responseField }) {
  let barrierTimer;
  const barrierObserved = await Promise.race([
    barrierReached.then(() => true),
    new Promise(resolve => { barrierTimer = setTimeout(() => resolve(false), 5000); }),
  ]);
  clearTimeout(barrierTimer);
  assert.equal(barrierObserved, true, 'the request must reach the protected write barrier');
  const client = await pool.connect();
  let transactionOpen = false;
  let outcome = null;
  try {
    await client.query('BEGIN');
    transactionOpen = true;
    await client.query('SELECT id FROM roles WHERE id=$1 FOR UPDATE', [roleId]);
    await client.query('UPDATE roles SET capabilities=capabilities-$2 WHERE id=$1', [roleId, capability]);
    releaseBarrier();
    const earlyOutcome = await Promise.race([requestPromise, new Promise(resolve => setTimeout(() => resolve(null), 500))]);
    const lockObserved = earlyOutcome ? false : await waitForDatabaseWriteLock(client, 'FOR SHARE', 5000, { relationName: 'roles' });
    await client.query('COMMIT');
    transactionOpen = false;
    outcome = earlyOutcome || await requestPromise;
    assert.equal(earlyOutcome, null, 'the protected write must wait for the concurrent role revocation');
    assert.equal(lockObserved, true, 'the final write must serialize on the role row');
    assert.equal(outcome.status, 403);
    assert.equal(outcome.payload.code, 'ERR_VIRGOSCORPIO_HUB_FORBIDDEN');
    assert.equal(Object.hasOwn(outcome.payload, responseField), false);
  } finally {
    releaseBarrier();
    if (transactionOpen) await client.query('ROLLBACK').catch(() => {});
    client.release();
  }
  return outcome;
}

async function seedMediaAsset({ pool, mediaRoot, siteId, id, bytes, createdBy = null }) {
  const storageKey = String(siteId) + '/' + String(id) + '.png';
  const filePath = path.join(mediaRoot, ...storageKey.split('/'));
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, bytes, { flag: 'wx' });
  await pool.query(
    'INSERT INTO media_assets(id,site_id,storage_key,mime_type,byte_size,alt_text,metadata,created_by,publicly_accessible) ' +
    "VALUES($1,$2,$3,'image/png',$4,'','{}'::jsonb,$5,true)",
    [id, siteId, storageKey, bytes.length, createdBy]
  );
  return { id, siteId, storageKey, bytes };
}

async function librarySideEffects(pool, siteId, assetId) {
  const [asset, versions, variants] = await Promise.all([
    pool.query(
      `SELECT id,site_id,status,deleted_at,version,is_public,optimization_status,
              updated_at,storage_key,sha256,metadata
       FROM library_assets WHERE site_id=$1 AND id=$2`,
      [siteId, assetId]
    ),
    pool.query(
      'SELECT id,asset_id,version,snapshot,storage_key,sha256 FROM library_asset_versions WHERE asset_id=$1 ORDER BY version',
      [assetId]
    ),
    pool.query(
      'SELECT id,asset_id,variant_key,storage_key,mime_type,byte_size,sha256 FROM media_variants WHERE asset_id=$1 ORDER BY variant_key',
      [assetId]
    ),
  ]);
  return { asset: asset.rows, versions: versions.rows, variants: variants.rows };
}

test(
  'tenant isolation: library metadata, history, downloads, optimization, and public bytes stay site-scoped',
  { skip: !enabled },
  async t => {
    const pool = createPostgresPool({
      DATABASE_URL: process.env.DATABASE_URL,
      DATABASE_POOL_MAX: '8',
    });
    const store = createPostgresStore({ pool });
    const siteIds = [];
    const userIds = [];
    let roleId = null;
    let server = null;
    let libraryRoot = null;
    let mediaRoot = null;

    const env = {
      ...process.env,
      NODE_ENV: 'test',
      DATABASE_URL: process.env.DATABASE_URL,
      REQUIRE_VERIFIED_EMAIL: 'false',
      AI_PROVIDER: 'mock',
      LIBRARY_STORAGE_PROVIDER: 'local',
    };
    delete env.VIRGOSCORPIO_HUB_API_TOKEN;

    const identity = createIdentityService({ pool, env });
    let authorizeSiteInterceptor = null;
    let optimizationStatusBarrier = null;
    let optimizationVariantBarrier = null;
    const internalErrorDiagnostics = [];
    const apiIdentity = {
      ...identity,
      authorizeSite: async (...args) => {
        const allowed = await identity.authorizeSite(...args);
        if (authorizeSiteInterceptor) await authorizeSiteInterceptor(args, allowed);
        return allowed;
      },
    };

    t.after(async () => {
      for (const diagnostic of internalErrorDiagnostics) t.diagnostic(JSON.stringify(diagnostic));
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
      if (libraryRoot) await fs.rm(libraryRoot, { recursive: true, force: true }).catch(() => {});
      if (mediaRoot) await fs.rm(mediaRoot, { recursive: true, force: true }).catch(() => {});
      await pool.end();
    });

    libraryRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'virgoscorpio_hub-tenant-library-'));
    env.LIBRARY_ROOT = libraryRoot;
    mediaRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'virgoscorpio_hub-tenant-media-'));
    env.MEDIA_ROOT = mediaRoot;
    const baseLibraryStore = createLibraryStore({ pool, root: libraryRoot, requireMalwareScan: false });
    const annotateLibraryStoreError = (property, args, error) => {
      if (!error || typeof error !== 'object') return error;
      const options = args[0] && typeof args[0] === 'object' ? args[0] : {};
      const queryable = options.queryable || pool;
      const optionTypes = Object.freeze(Object.fromEntries(
        ['siteId', 'id', 'assetId', 'variantKey', 'category', 'query', 'limit', 'offset', 'mimeType', 'fileName', 'storageKey']
          .map(key => [key, typeof options[key]])
      ));
      try {
        Object.defineProperty(error, 'libraryStoreContext', {
          configurable: true,
          value: Object.freeze({
            method: String(property),
            poolType: typeof pool,
            poolConstructor: pool?.constructor?.name || null,
            poolQueryType: typeof pool?.query,
            poolConnectType: typeof pool?.connect,
            queryableType: typeof queryable,
            queryableConstructor: queryable?.constructor?.name || null,
            queryMethodType: typeof queryable?.query,
            optionTypes,
          }),
        });
      } catch {}
      return error;
    };
    // The production store is intentionally frozen. Proxy invariants prohibit
    // replacing its non-configurable method properties with diagnostic wrappers,
    // so instrument a mutable facade while invoking the original methods with
    // their original receiver.
    const instrumentableLibraryStore = Object.fromEntries(Object.entries(baseLibraryStore));
    const injectedLibraryStore = new Proxy(instrumentableLibraryStore, {
      get(target, property) {
        const value = Reflect.get(target, property, baseLibraryStore);
        if (typeof value !== 'function') return value;
        if (property === 'markOptimization') return async args => {
          const barrier = optimizationStatusBarrier;
          if (barrier) { optimizationStatusBarrier = null; await barrier(); }
          try { return await value.call(baseLibraryStore, args); }
          catch (error) { throw annotateLibraryStoreError(property, [args], error); }
        };
        return (...args) => {
          try {
            const result = value.apply(baseLibraryStore, args);
            return result && typeof result.then === 'function'
              ? result.catch(error => { throw annotateLibraryStoreError(property, args, error); })
              : result;
          } catch (error) {
            throw annotateLibraryStoreError(property, args, error);
          }
        };
      },
    });

    const siteAResult = await pool.query(
      'INSERT INTO sites(slug,name) VALUES($1,$2) RETURNING id',
      [`tenant-library-a-${randomUUID().slice(0, 8)}`, 'Tenant Library Site A']
    );
    const siteA = siteAResult.rows[0].id;
    siteIds.push(siteA);

    const siteBResult = await pool.query(
      'INSERT INTO sites(slug,name) VALUES($1,$2) RETURNING id',
      [`tenant-library-b-${randomUUID().slice(0, 8)}`, 'Tenant Library Site B']
    );
    const siteB = siteBResult.rows[0].id;
    siteIds.push(siteB);

    const roleResult = await pool.query(
      'INSERT INTO roles(slug,label,capabilities) VALUES($1,$2,$3::jsonb) RETURNING id',
      [`tenant-library-${randomUUID().slice(0, 10)}`, 'Tenant Library Test Administrator', JSON.stringify(['*'])]
    );
    roleId = roleResult.rows[0].id;

    const password = 'Isolation-Password-2026';
    const actorResult = await pool.query(
      `INSERT INTO users(email,display_name,password_hash,status)
       VALUES($1,$2,$3,'active') RETURNING id,email`,
      [`tenant-library-actor-${randomUUID()}@example.test`, 'Site B Library Actor', await hashPassword(password)]
    );
    const actor = actorResult.rows[0];
    userIds.push(actor.id);

    await pool.query(
      'INSERT INTO site_memberships(site_id,user_id,role_id) VALUES($1,$2,$3)',
      [siteB, actor.id, roleId]
    );

    const assetAId = randomUUID();
    const assetBId = randomUUID();
    const secretA = Buffer.from('SITE_A_PRIVATE_LIBRARY_PAYLOAD_MUST_NOT_ESCAPE');
    const controlB = Buffer.from('SITE_B_LIBRARY_CONTROL_PAYLOAD');
    const assetA = await seedLibraryAsset({
      pool,
      libraryRoot,
      siteId: siteA,
      id: assetAId,
      bytes: secretA,
      displayName: 'PRIVATE_SITE_A_LIBRARY_MARKER',
      isPublic: false,
    });
    const assetB = await seedLibraryAsset({
      pool,
      libraryRoot,
      siteId: siteB,
      id: assetBId,
      bytes: controlB,
      displayName: 'Site B Library Control',
      isPublic: true,
      createdBy: actor.id,
    });
    const metadataAsset = await seedLibraryAsset({ pool, libraryRoot, siteId: siteB, id: randomUUID(), bytes: Buffer.from('METADATA_REVOCATION_FIXTURE'), displayName: 'Metadata Revocation Fixture', isPublic: false, createdBy: actor.id });
    const replacementAsset = await seedLibraryAsset({ pool, libraryRoot, siteId: siteB, id: randomUUID(), bytes: Buffer.from('REPLACEMENT_REVOCATION_FIXTURE'), displayName: 'Replacement Revocation Fixture', isPublic: false, createdBy: actor.id });
    const deleteAsset = await seedLibraryAsset({ pool, libraryRoot, siteId: siteB, id: randomUUID(), bytes: Buffer.from('DELETE_REVOCATION_FIXTURE'), displayName: 'Delete Revocation Fixture', isPublic: false, createdBy: actor.id });
    const optimizationBytes = Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,0,0,0,0,0x49,0x45,0x4e,0x44,0xae,0x42,0x60,0x82]);
    const optimizationAsset = await seedLibraryAsset({ pool, libraryRoot, siteId: siteB, id: randomUUID(), bytes: optimizationBytes, displayName: 'Optimization Revocation Fixture', isPublic: false, createdBy: actor.id, assetKind: 'image', mimeType: 'image/png', extension: 'png' });

    const variantBytes = Buffer.from('SITE_A_PRIVATE_VARIANT_PAYLOAD');
    const variantKey = `${siteA}/${assetAId}/variants/private-preview.txt`;
    const variantPath = path.join(libraryRoot, ...variantKey.split('/'));
    await fs.mkdir(path.dirname(variantPath), { recursive: true });
    await fs.writeFile(variantPath, variantBytes, { flag: 'wx' });
    await pool.query(
      `INSERT INTO media_variants(asset_id,variant_key,storage_key,mime_type,byte_size,sha256,source_version)
       VALUES($1,'private-preview',$2,'text/plain',$3,$4,1)`,
      [assetAId, variantKey, variantBytes.length, createHash('sha256').update(variantBytes).digest('hex')]
    );

    const mediaAssetId = randomUUID();
    const mediaBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
    const mediaAsset = await seedMediaAsset({ pool, mediaRoot, siteId: siteB, id: mediaAssetId, bytes: mediaBytes, createdBy: actor.id });

    const publicVariantBytes = Buffer.from('SITE_B_PUBLIC_VARIANT_PAYLOAD');
    const publicVariantKey = siteB + '/' + assetBId + '/variants/public-preview.txt';
    const publicVariantPath = path.join(libraryRoot, ...publicVariantKey.split('/'));
    await fs.mkdir(path.dirname(publicVariantPath), { recursive: true });
    await fs.writeFile(publicVariantPath, publicVariantBytes, { flag: 'wx' });
    await pool.query(
      'INSERT INTO media_variants(asset_id,variant_key,storage_key,mime_type,byte_size,sha256,source_version) ' +
      "VALUES($1,'public-preview',$2,'text/plain',$3,$4,1)",
      [assetBId, publicVariantKey, publicVariantBytes.length, createHash('sha256').update(publicVariantBytes).digest('hex')]
    );

    const session = await identity.login({
      email: actor.email,
      password,
      ip: '127.0.0.1',
      userAgent: 'tenant-library-isolation-test',
    });
    assert.equal(session.mfaRequired, false);

    server = createApiServer({
      env,
      pool,
      contentStore: store,
      identityService: apiIdentity,
      libraryStore: injectedLibraryStore,
      libraryOptimizer: {
        optimizeImage: async () => {
          const barrier = optimizationVariantBarrier;
          if (barrier) { optimizationVariantBarrier = null; await barrier(); }
          return {
            optimized: true,
            reason: 'deterministic-integration-fixture',
            buffer: Buffer.from([0x52,0x49,0x46,0x46,0x08,0,0,0,0x57,0x45,0x42,0x50,0x56,0x50,0x38,0x20]),
            mimeType: 'image/webp',
            bytesSaved: 4,
          };
        },
      },
      logger: { error() {} },
      onTestInternalError: diagnostic => internalErrorDiagnostics.push(diagnostic),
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
    const before = await librarySideEffects(pool, siteA, assetAId);
    assert.equal(before.asset.length, 1);
    assert.equal(before.versions.length, 1);
    assert.equal(before.variants.length, 1);

    async function assertSiteAUnchanged() {
      assert.deepEqual(await librarySideEffects(pool, siteA, assetAId), before);
      assert.deepEqual(await fs.readFile(path.join(libraryRoot, ...assetA.storageKey.split('/'))), secretA);
      assert.deepEqual(await fs.readFile(variantPath), variantBytes);
    }

    await t.test('site B library listing excludes site A metadata', async () => {
      const response = await fetch(`${base}/api/v1/sites/${siteB}/library/items`, { headers });
      const payload = await response.json();
      assert.equal(response.status, 200);
      assert.ok(payload.items.some(item => item.id === assetB.id));
      assert.equal(payload.items.some(item => item.id === assetA.id), false);
      assert.equal(payload.items.some(item => item.display_name === assetA.displayName), false);
      assert.doesNotMatch(JSON.stringify(payload), /SITE_A_PRIVATE_LIBRARY_PAYLOAD|PRIVATE_SITE_A_LIBRARY_MARKER/);
      await assertSiteAUnchanged();
    });

    await t.test('site-scoped media inventory serializes with concurrent media:manage revocation', async () => {
      const saved = await pool.query('SELECT capabilities FROM roles WHERE id=$1', [roleId]);
      const originalCapabilities = saved.rows[0].capabilities;
      await pool.query('UPDATE roles SET capabilities=$2::jsonb WHERE id=$1', [roleId, JSON.stringify(['media:manage'])]);
      try {
        const mediaListPath = '/api/v1/media';
        const positive = await fetch(base + mediaListPath, { headers });
        const payload = await positive.json();
        assert.equal(positive.status, 200);
        assert.ok(payload.assets.some(asset => asset.id === mediaAsset.id));
        await assertCapabilityRevocationBlocksRead({
          pool, base, siteId: siteB, userId: actor.id, roleId, headers,
          path: mediaListPath, capability: 'media:manage', responseField: 'assets',
          setAuthorizeSiteInterceptor: interceptor => { authorizeSiteInterceptor = interceptor; },
        });
      } finally {
        authorizeSiteInterceptor = null;
        await pool.query('UPDATE roles SET capabilities=$2::jsonb WHERE id=$1', [roleId, JSON.stringify(originalCapabilities)]);
      }
    });

    await t.test('media uploads revalidate media:manage after storage and before metadata commit', async () => {
      const saved = await pool.query('SELECT capabilities FROM roles WHERE id=$1', [roleId]);
      const originalCapabilities = saved.rows[0].capabilities;
      const altText = 'revocation-upload-' + randomUUID();
      await pool.query('UPDATE roles SET capabilities=$2::jsonb WHERE id=$1', [roleId, JSON.stringify(['media:manage'])]);
      const mediaDirectory = path.join(mediaRoot, siteB);

      try {
        const positiveAltText = 'authorized-upload-' + randomUUID();
        const positiveResponse = await fetch(base + '/api/v1/media/uploads', {
          method: 'POST',
          headers: { ...headers, 'content-type': 'application/json' },
          body: JSON.stringify({
            dataBase64: mediaBytes.toString('base64'),
            mimeType: 'image/png',
            altText: positiveAltText,
            public: false,
          }),
        });
        const positivePayload = await positiveResponse.json();
        assert.equal(positiveResponse.status, 201, JSON.stringify(positivePayload));
        assert.equal(positivePayload.asset.site_id, siteB);
        assert.equal(positivePayload.asset.publicly_accessible, false);
        const positiveAudit = await pool.query(
          'SELECT count(*)::int AS count FROM audit_events WHERE site_id=$1 AND action=$2 AND target_id=$3',
          [siteB, 'media.uploaded', positivePayload.asset.id],
        );
        assert.equal(positiveAudit.rows[0].count, 1, 'active media:manage uploads must commit their audit event');
        const auditsBefore = await pool.query(
          'SELECT count(*)::int AS count FROM audit_events WHERE site_id=$1 AND action=$2',
          [siteB, 'media.uploaded'],
        );
        const filesBefore = (await fs.readdir(mediaDirectory)).sort();

        await assertCapabilityRevocationBlocksRequest({
          pool, base, siteId: siteB, userId: actor.id, roleId,
          headers: { ...headers, 'content-type': 'application/json' },
          path: '/api/v1/media/uploads',
          capability: 'media:manage',
          responseField: 'asset',
          method: 'POST',
          body: {
            dataBase64: mediaBytes.toString('base64'),
            mimeType: 'image/png',
            altText,
            public: false,
          },
          setAuthorizeSiteInterceptor: interceptor => { authorizeSiteInterceptor = interceptor; },
        });
        const auditsAfter = await pool.query(
          'SELECT count(*)::int AS count FROM audit_events WHERE site_id=$1 AND action=$2',
          [siteB, 'media.uploaded'],
        );
        assert.equal(
          auditsAfter.rows[0].count,
          auditsBefore.rows[0].count,
          'a denied upload must not append a media.uploaded audit event',
        );

        const persisted = await pool.query(
          'SELECT id FROM media_assets WHERE site_id=$1 AND alt_text=$2',
          [siteB, altText],
        );
        assert.deepEqual(persisted.rows, [], 'a denied upload must not commit media metadata');
        assert.deepEqual(
          (await fs.readdir(mediaDirectory)).sort(),
          filesBefore,
          'a denied upload must compensate its private storage object',
        );
      } finally {
        authorizeSiteInterceptor = null;
        await pool.query('UPDATE roles SET capabilities=$2::jsonb WHERE id=$1', [roleId, JSON.stringify(originalCapabilities)]);
      }
    });

    await t.test('library collection read serializes with concurrent capability revocation', async () => {
      const saved = await pool.query('SELECT capabilities FROM roles WHERE id=$1', [roleId]);
      const originalCapabilities = saved.rows[0].capabilities;
      await pool.query('UPDATE roles SET capabilities=$2::jsonb WHERE id=$1', [roleId, JSON.stringify(['library:manage'])]);
      try {
        const positive = await fetch(base + '/api/v1/sites/' + siteB + '/library/items', { headers });
        assert.equal(positive.status, 200);
        await assertCapabilityRevocationBlocksRead({
          pool, base, siteId: siteB, userId: actor.id, roleId, headers,
          path: '/api/v1/sites/' + siteB + '/library/items',
          capability: 'library:manage', responseField: 'items',
          setAuthorizeSiteInterceptor: interceptor => { authorizeSiteInterceptor = interceptor; },
        });
      } finally {
        authorizeSiteInterceptor = null;
        await pool.query('UPDATE roles SET capabilities=$2::jsonb WHERE id=$1', [roleId, JSON.stringify(originalCapabilities)]);
      }
    });

    await t.test('library detail read serializes with concurrent capability revocation', async () => {
      const saved = await pool.query('SELECT capabilities FROM roles WHERE id=$1', [roleId]);
      const originalCapabilities = saved.rows[0].capabilities;
      await pool.query('UPDATE roles SET capabilities=$2::jsonb WHERE id=$1', [roleId, JSON.stringify(['library:manage'])]);
      try {
        const positive = await fetch(base + '/api/v1/sites/' + siteB + '/library/items/' + assetB.id, { headers });
        assert.equal(positive.status, 200);
        await assertCapabilityRevocationBlocksRead({
          pool, base, siteId: siteB, userId: actor.id, roleId, headers,
          path: '/api/v1/sites/' + siteB + '/library/items/' + assetB.id,
          capability: 'library:manage', responseField: 'item',
          setAuthorizeSiteInterceptor: interceptor => { authorizeSiteInterceptor = interceptor; },
        });
      } finally {
        authorizeSiteInterceptor = null;
        await pool.query('UPDATE roles SET capabilities=$2::jsonb WHERE id=$1', [roleId, JSON.stringify(originalCapabilities)]);
      }
    });
    await t.test('library version history serializes with concurrent capability revocation', async () => {
      const saved = await pool.query('SELECT capabilities FROM roles WHERE id=$1', [roleId]);
      const originalCapabilities = saved.rows[0].capabilities;
      await pool.query('UPDATE roles SET capabilities=$2::jsonb WHERE id=$1', [roleId, JSON.stringify(['library:manage'])]);
      try {
        const path = '/api/v1/sites/' + siteB + '/library/items/' + assetB.id + '/versions';
        const positive = await fetch(base + path, { headers });
        assert.equal(positive.status, 200);
        await assertCapabilityRevocationBlocksRead({
          pool, base, siteId: siteB, userId: actor.id, roleId, headers, path,
          capability: 'library:manage', responseField: 'versions',
          setAuthorizeSiteInterceptor: interceptor => { authorizeSiteInterceptor = interceptor; },
        });
      } finally {
        authorizeSiteInterceptor = null;
        await pool.query('UPDATE roles SET capabilities=$2::jsonb WHERE id=$1', [roleId, JSON.stringify(originalCapabilities)]);
      }
    });

    await t.test('private download bytes are not returned after concurrent capability revocation wins', async () => {
      const saved = await pool.query('SELECT capabilities FROM roles WHERE id=$1', [roleId]);
      const originalCapabilities = saved.rows[0].capabilities;
      await pool.query('UPDATE roles SET capabilities=$2::jsonb WHERE id=$1', [roleId, JSON.stringify(['library:manage'])]);
      try {
        const path = '/api/v1/sites/' + siteB + '/library/items/' + assetB.id + '/download';
        const positive = await fetch(base + path, { headers });
        assert.equal(positive.status, 200);
        assert.deepEqual(Buffer.from(await positive.arrayBuffer()), controlB);
        await assertCapabilityRevocationBlocksRead({
          pool, base, siteId: siteB, userId: actor.id, roleId, headers, path,
          capability: 'library:manage', responseField: 'data',
          setAuthorizeSiteInterceptor: interceptor => { authorizeSiteInterceptor = interceptor; },
        });
      } finally {
        authorizeSiteInterceptor = null;
        await pool.query('UPDATE roles SET capabilities=$2::jsonb WHERE id=$1', [roleId, JSON.stringify(originalCapabilities)]);
      }
    });
    await t.test('foreign metadata and version history are returned as not found', async () => {
      for (const endpoint of ['', '/versions']) {
        const response = await fetch(`${base}/api/v1/sites/${siteB}/library/items/${assetA.id}${endpoint}`, { headers });
        const payload = await response.json();
        assert.equal(response.status, 404);
        assert.equal(payload.code, 'ERR_VIRGOSCORPIO_HUB_LIBRARY_NOT_FOUND');
        assert.doesNotMatch(JSON.stringify(payload), /SITE_A_PRIVATE_LIBRARY_PAYLOAD|PRIVATE_SITE_A_LIBRARY_MARKER/);
      }
      await assertSiteAUnchanged();
    });

    await t.test('foreign authenticated download cannot read site A bytes', async () => {
      const response = await fetch(`${base}/api/v1/sites/${siteB}/library/items/${assetA.id}/download`, { headers });
      assert.equal(response.status, 404);
      const payload = await response.text();
      assert.doesNotMatch(payload, /SITE_A_PRIVATE_LIBRARY_PAYLOAD|PRIVATE_SITE_A_LIBRARY_MARKER/);
      await assertSiteAUnchanged();
    });

    await t.test('foreign metadata update cannot expose a private site A asset', async () => {
      const response = await fetch(`${base}/api/v1/sites/${siteB}/library/items/${assetA.id}`, {
        method: 'PATCH',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({
          expectedVersion: 1,
          patch: { isPublic: true, description: 'attempted cross-site public promotion' },
        }),
      });
      assert.equal(response.status, 404);
      const payload = await response.json();
      assert.equal(payload.code, 'ERR_VIRGOSCORPIO_HUB_LIBRARY_NOT_FOUND');
      await assertSiteAUnchanged();
    });

    await t.test('foreign optimization cannot update site A optimization state', async () => {
      const response = await fetch(`${base}/api/v1/sites/${siteB}/library/items/${assetA.id}/optimize`, {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.equal(response.status, 404);
      const payload = await response.json();
      assert.equal(payload.code, 'ERR_VIRGOSCORPIO_HUB_LIBRARY_NOT_FOUND');
      await assertSiteAUnchanged();
    });

    await t.test('foreign deletion is rejected without changing site A asset or versions', async () => {
      const response = await fetch(`${base}/api/v1/sites/${siteB}/library/items/${assetA.id}`, {
        method: 'DELETE',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({ expectedVersion: 1 }),
      });
      assert.equal(response.status, 409);
      const payload = await response.json();
      assert.equal(payload.code, 'ERR_VIRGOSCORPIO_HUB_VERSION_CONFLICT');
      await assertSiteAUnchanged();
    });

    await t.test('private site A asset and variant remain unavailable through public byte routes', async () => {
      const assetResponse = await fetch(`${base}/library/public/${assetA.id}`);
      const variantResponse = await fetch(`${base}/library/public/${assetA.id}/variants/private-preview`);
      assert.equal(assetResponse.status, 404);
      assert.equal(variantResponse.status, 404);
      assert.doesNotMatch(await assetResponse.text(), /SITE_A_PRIVATE_LIBRARY_PAYLOAD/);
      assert.doesNotMatch(await variantResponse.text(), /SITE_A_PRIVATE_VARIANT_PAYLOAD/);
      await assertSiteAUnchanged();
    });

    await t.test('site B metadata and private download remain accessible as positive controls', async () => {
      const detail = await fetch(`${base}/api/v1/sites/${siteB}/library/items/${assetB.id}`, { headers });
      assert.equal(detail.status, 200);
      const payload = await detail.json();
      assert.equal(payload.item.id, assetB.id);
      assert.equal(payload.item.site_id, siteB);

      const download = await fetch(`${base}/api/v1/sites/${siteB}/library/items/${assetB.id}/download`, { headers });
      assert.equal(download.status, 200);
      assert.deepEqual(Buffer.from(await download.arrayBuffer()), controlB);
    });

    await t.test('library upload revalidates library:manage after storage and before metadata commit', async () => {
      const saved = await pool.query('SELECT capabilities FROM roles WHERE id=$1', [roleId]);
      const originalCapabilities = saved.rows[0].capabilities;
      await pool.query('UPDATE roles SET capabilities=$2::jsonb WHERE id=$1', [roleId, JSON.stringify(['library:manage'])]);
      const displayName = 'revocation-library-upload-' + randomUUID();
      const libraryDirectory = path.join(libraryRoot, siteB);
      const filesBefore = await listFilesRecursively(libraryDirectory);
      const reservationsBefore = await pool.query('SELECT count(*)::int AS count FROM library_storage_reservations WHERE site_id=$1', [siteB]);
      try {
        await assertCapabilityRevocationBlocksRequest({
          pool, base, siteId: siteB, userId: actor.id, roleId,
          headers: { ...headers, 'content-type': 'application/json' },
          path: '/api/v1/sites/' + siteB + '/library/items',
          capability: 'library:manage', responseField: 'item', method: 'POST',
          body: {
            category: 'document',
            fileName: displayName + '.txt',
            displayName,
            dataBase64: Buffer.from('LIBRARY_UPLOAD_REVOCATION_PAYLOAD').toString('base64'),
            mimeType: 'text/plain',
          },
          setAuthorizeSiteInterceptor: interceptor => { authorizeSiteInterceptor = interceptor; },
        });
        const persisted = await pool.query('SELECT id FROM library_assets WHERE site_id=$1 AND display_name=$2', [siteB, displayName]);
        assert.deepEqual(persisted.rows, [], 'revoked library:manage must not commit upload metadata');
        assert.deepEqual(await listFilesRecursively(libraryDirectory), filesBefore, 'denied upload must compensate its storage object');
        const reservationsAfter = await pool.query('SELECT count(*)::int AS count FROM library_storage_reservations WHERE site_id=$1', [siteB]);
        assert.equal(reservationsAfter.rows[0].count, reservationsBefore.rows[0].count, 'denied upload must release its reservation');
      } finally {
        authorizeSiteInterceptor = null;
        await pool.query('UPDATE roles SET capabilities=$2::jsonb WHERE id=$1', [roleId, JSON.stringify(originalCapabilities)]);
      }
    });

    await t.test('library metadata publication revalidates library:manage at the write boundary', async () => {
      const saved = await pool.query('SELECT capabilities FROM roles WHERE id=$1', [roleId]);
      const originalCapabilities = saved.rows[0].capabilities;
      await pool.query('UPDATE roles SET capabilities=$2::jsonb WHERE id=$1', [roleId, JSON.stringify(['library:manage'])]);
      const before = await librarySideEffects(pool, siteB, metadataAsset.id);
      try {
        await assertCapabilityRevocationBlocksRequest({
          pool, base, siteId: siteB, userId: actor.id, roleId,
          headers: { ...headers, 'content-type': 'application/json' },
          path: '/api/v1/sites/' + siteB + '/library/items/' + metadataAsset.id,
          capability: 'library:manage', responseField: 'item', method: 'PATCH',
          body: { expectedVersion: before.asset[0].version, patch: { isPublic: true, description: 'must-not-commit-after-revocation' } },
          setAuthorizeSiteInterceptor: interceptor => { authorizeSiteInterceptor = interceptor; },
        });
        assert.deepEqual(await librarySideEffects(pool, siteB, metadataAsset.id), before);
      } finally {
        authorizeSiteInterceptor = null;
        await pool.query('UPDATE roles SET capabilities=$2::jsonb WHERE id=$1', [roleId, JSON.stringify(originalCapabilities)]);
      }
    });

    await t.test('library version replacement revalidates library:manage after storage and before commit', async () => {
      const saved = await pool.query('SELECT capabilities FROM roles WHERE id=$1', [roleId]);
      const originalCapabilities = saved.rows[0].capabilities;
      await pool.query('UPDATE roles SET capabilities=$2::jsonb WHERE id=$1', [roleId, JSON.stringify(['library:manage'])]);
      const before = await librarySideEffects(pool, siteB, replacementAsset.id);
      const libraryDirectory = path.join(libraryRoot, siteB);
      const filesBefore = await listFilesRecursively(libraryDirectory);
      const reservationsBefore = await pool.query('SELECT count(*)::int AS count FROM library_storage_reservations WHERE site_id=$1', [siteB]);
      try {
        await assertCapabilityRevocationBlocksRequest({
          pool, base, siteId: siteB, userId: actor.id, roleId,
          headers: { ...headers, 'content-type': 'application/json' },
          path: '/api/v1/sites/' + siteB + '/library/items/' + replacementAsset.id,
          capability: 'library:manage', responseField: 'item', method: 'PUT',
          body: {
            expectedVersion: before.asset[0].version,
            dataBase64: Buffer.from('REPLACEMENT_AFTER_REVOKED_LIBRARY_ACCESS').toString('base64'),
            mimeType: 'text/plain',
            fileName: 'replacement.txt',
          },
          setAuthorizeSiteInterceptor: interceptor => { authorizeSiteInterceptor = interceptor; },
        });
        assert.deepEqual(await librarySideEffects(pool, siteB, replacementAsset.id), before);
        assert.deepEqual(await listFilesRecursively(libraryDirectory), filesBefore, 'denied replacement must remove its staged storage object');
        const reservationsAfter = await pool.query('SELECT count(*)::int AS count FROM library_storage_reservations WHERE site_id=$1', [siteB]);
        assert.equal(reservationsAfter.rows[0].count, reservationsBefore.rows[0].count, 'denied replacement must release its reservation');
      } finally {
        authorizeSiteInterceptor = null;
        await pool.query('UPDATE roles SET capabilities=$2::jsonb WHERE id=$1', [roleId, JSON.stringify(originalCapabilities)]);
      }
    });

    await t.test('library deletion revalidates library:manage in the delete transaction', async () => {
      const saved = await pool.query('SELECT capabilities FROM roles WHERE id=$1', [roleId]);
      const originalCapabilities = saved.rows[0].capabilities;
      await pool.query('UPDATE roles SET capabilities=$2::jsonb WHERE id=$1', [roleId, JSON.stringify(['library:manage'])]);
      const before = await librarySideEffects(pool, siteB, deleteAsset.id);
      try {
        await assertCapabilityRevocationBlocksRequest({
          pool, base, siteId: siteB, userId: actor.id, roleId,
          headers: { ...headers, 'content-type': 'application/json' },
          path: '/api/v1/sites/' + siteB + '/library/items/' + deleteAsset.id,
          capability: 'library:manage', responseField: 'deleted', method: 'DELETE',
          body: { expectedVersion: before.asset[0].version },
          setAuthorizeSiteInterceptor: interceptor => { authorizeSiteInterceptor = interceptor; },
        });
        assert.deepEqual(await librarySideEffects(pool, siteB, deleteAsset.id), before);
      } finally {
        authorizeSiteInterceptor = null;
        await pool.query('UPDATE roles SET capabilities=$2::jsonb WHERE id=$1', [roleId, JSON.stringify(originalCapabilities)]);
      }
    });

    await t.test('library optimization status write revalidates library:manage after source read', async () => {
      const saved = await pool.query('SELECT capabilities FROM roles WHERE id=$1', [roleId]);
      const originalCapabilities = saved.rows[0].capabilities;
      await pool.query('UPDATE roles SET capabilities=$2::jsonb WHERE id=$1', [roleId, JSON.stringify(['library:manage'])]);
      const before = await librarySideEffects(pool, siteB, optimizationAsset.id);
      let signalReached;
      let release;
      const barrierReached = new Promise(resolve => { signalReached = resolve; });
      optimizationStatusBarrier = () => new Promise(resolve => { release = resolve; signalReached(); });
      const requestPromise = fetch(base + '/api/v1/sites/' + siteB + '/library/items/' + optimizationAsset.id + '/optimize', {
        method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: '{}',
      }).then(async response => ({ status: response.status, payload: await response.json() }));
      try {
        await assertRevocationWinsAfterBarrier({ pool, roleId, capability: 'library:manage', barrierReached, releaseBarrier: () => release?.(), requestPromise, responseField: 'optimization' });
        assert.deepEqual(await librarySideEffects(pool, siteB, optimizationAsset.id), before, 'denied optimization status write must leave the asset unchanged');
      } finally {
        optimizationStatusBarrier = null;
        release?.();
        await pool.query('UPDATE roles SET capabilities=$2::jsonb WHERE id=$1', [roleId, JSON.stringify(originalCapabilities)]);
      }
    });

    await t.test('library optimized variant write revalidates library:manage after optimizer I/O and compensates storage', async () => {
      const saved = await pool.query('SELECT capabilities FROM roles WHERE id=$1', [roleId]);
      const originalCapabilities = saved.rows[0].capabilities;
      await pool.query('UPDATE roles SET capabilities=$2::jsonb WHERE id=$1', [roleId, JSON.stringify(['library:manage'])]);
      const before = await librarySideEffects(pool, siteB, optimizationAsset.id);
      const libraryDirectory = path.join(libraryRoot, siteB);
      const filesBefore = await listFilesRecursively(libraryDirectory);
      const reservationsBefore = await pool.query('SELECT count(*)::int AS count FROM library_storage_reservations WHERE site_id=$1', [siteB]);
      let signalReached;
      let release;
      const barrierReached = new Promise(resolve => { signalReached = resolve; });
      optimizationVariantBarrier = () => new Promise(resolve => { release = resolve; signalReached(); });
      const requestPromise = fetch(base + '/api/v1/sites/' + siteB + '/library/items/' + optimizationAsset.id + '/optimize', {
        method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: '{}',
      }).then(async response => ({ status: response.status, payload: await response.json() }));
      try {
        await assertRevocationWinsAfterBarrier({ pool, roleId, capability: 'library:manage', barrierReached, releaseBarrier: () => release?.(), requestPromise, responseField: 'optimization' });
        const after = await librarySideEffects(pool, siteB, optimizationAsset.id);
        assert.deepEqual(after.versions, before.versions, 'revoked optimization must not add asset versions');
        assert.deepEqual(after.variants, before.variants, 'revoked optimization must not commit a variant');
        assert.equal(after.asset[0].version, before.asset[0].version);
        assert.equal(after.asset[0].status, before.asset[0].status);
        assert.equal(after.asset[0].optimization_status, 'processing', 'the earlier authorized processing transition remains visible');
        assert.deepEqual(await listFilesRecursively(libraryDirectory), filesBefore, 'denied variant commit must remove its staged object');
        const reservationsAfter = await pool.query('SELECT count(*)::int AS count FROM library_storage_reservations WHERE site_id=$1', [siteB]);
        assert.equal(reservationsAfter.rows[0].count, reservationsBefore.rows[0].count, 'denied variant commit must release its reservation');
      } finally {
        optimizationVariantBarrier = null;
        release?.();
        await pool.query('UPDATE roles SET capabilities=$2::jsonb WHERE id=$1', [roleId, JSON.stringify(originalCapabilities)]);
      }
    });

        await t.test('site B public asset and variant are non-cacheable and become unavailable immediately after revocation', async () => {
      const assetResponse = await fetch(base + '/library/public/' + assetB.id);
      assert.equal(assetResponse.status, 200);
      assert.equal(assetResponse.headers.get('cache-control'), 'private, no-store');
      assert.deepEqual(Buffer.from(await assetResponse.arrayBuffer()), controlB);

      const variantResponse = await fetch(base + '/library/public/' + assetB.id + '/variants/public-preview');
      assert.equal(variantResponse.status, 200);
      assert.equal(variantResponse.headers.get('cache-control'), 'private, no-store');
      assert.deepEqual(Buffer.from(await variantResponse.arrayBuffer()), publicVariantBytes);

      const revoke = await fetch(base + '/api/v1/sites/' + siteB + '/library/items/' + assetB.id, {
        method: 'PATCH',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({ expectedVersion: 1, patch: { isPublic: false } }),
      });
      assert.equal(revoke.status, 200, await revoke.text());

      const hiddenAsset = await fetch(base + '/library/public/' + assetB.id);
      const hiddenVariant = await fetch(base + '/library/public/' + assetB.id + '/variants/public-preview');
      assert.equal(hiddenAsset.status, 404);
      assert.equal(hiddenVariant.status, 404);
      assert.equal(hiddenAsset.headers.get('cache-control'), 'no-store');
      assert.equal(hiddenVariant.headers.get('cache-control'), 'no-store');
    });

    await t.test('public media uses no-store and checks current visibility on every request', async () => {
      const publicResponse = await fetch(base + '/media/' + mediaAsset.id);
      assert.equal(publicResponse.status, 200);
      assert.equal(publicResponse.headers.get('cache-control'), 'private, no-store');
      assert.deepEqual(Buffer.from(await publicResponse.arrayBuffer()), mediaBytes);

      await pool.query('UPDATE media_assets SET publicly_accessible=false WHERE site_id=$1 AND id=$2', [siteB, mediaAsset.id]);
      const revokedResponse = await fetch(base + '/media/' + mediaAsset.id);
      assert.equal(revokedResponse.status, 404);
      assert.equal(revokedResponse.headers.get('cache-control'), 'no-store');
    });
  }
);
