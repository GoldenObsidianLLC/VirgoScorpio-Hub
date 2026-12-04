'use strict';

const assert = require('node:assert/strict');
const { waitForDatabaseWriteLock } = require('./postgres-locks');

async function assertCapabilityRevocationBlocksRequest({
  pool, base, siteId, userId, roleId, headers, path, capability,
  responseField, method = 'GET', body, authorizeCallOrdinal = 1, setAuthorizeSiteInterceptor,
}) {
  const roleSnapshot = await pool.query(
    'SELECT capabilities FROM roles WHERE id=$1',
    [roleId],
  );
  assert.equal(roleSnapshot.rowCount, 1);
  const originalCapabilities = roleSnapshot.rows[0].capabilities;
  assert.ok(originalCapabilities.includes(capability));

  let matchingAuthorizations = 0;
  let preflightCompleted;
  let resumePreflight;
  let revocationClient = null;
  let revocationOpen = false;
  let requestPromise = null;
  let requestOutcome = null;
  const preflight = new Promise(resolve => { preflightCompleted = resolve; });
  const preflightBarrier = new Promise(resolve => { resumePreflight = resolve; });

  setAuthorizeSiteInterceptor(async args => {
    if (args[0] !== userId || args[1] !== siteId || args[2] !== capability) return;
    matchingAuthorizations += 1;
    if (matchingAuthorizations !== authorizeCallOrdinal) return;
    preflightCompleted();
    await preflightBarrier;
  });

  try {
    const requestInit = { headers };
    if (method && method !== 'GET') requestInit.method = method;
    if (body !== undefined) requestInit.body = JSON.stringify(body);
    requestPromise = fetch(base + path, requestInit)
      .then(async response => ({ status: response.status, payload: await response.json() }));
    const preflightObserved = await Promise.race([
      preflight.then(() => true),
      new Promise(resolve => setTimeout(() => resolve(false), 5000)),
    ]);
    assert.equal(preflightObserved, true, 'the route must reach its request-time capability check');

    revocationClient = await pool.connect();
    await revocationClient.query('BEGIN');
    revocationOpen = true;
    await revocationClient.query('SELECT id FROM roles WHERE id=$1 FOR UPDATE', [roleId]);
    await revocationClient.query(
      'UPDATE roles SET capabilities=capabilities-$2 WHERE id=$1',
      [roleId, capability],
    );

    // Resume the route while the independent role revocation is uncommitted.
    // The transaction-bound capability check must lock/re-read the role before any protected read or write.
    resumePreflight();
    const earlyOutcome = await Promise.race([
      requestPromise,
      new Promise(resolve => setTimeout(() => resolve(null), 500)),
    ]);
    const lockObserved = earlyOutcome
      ? false
      : await waitForDatabaseWriteLock(
        revocationClient, 'FOR SHARE', 5000, { relationName: 'roles' },
      );

    await revocationClient.query('COMMIT');
    revocationOpen = false;
    requestOutcome = earlyOutcome || await requestPromise;
    assert.equal(earlyOutcome, null, 'the protected request must wait for the concurrent role change');
    assert.equal(lockObserved, true, 'the protected request must serialize against the role row');
    assert.equal(requestOutcome.status, 403);
    assert.equal(requestOutcome.payload.code, 'ERR_VIRGOSCORPIO_HUB_FORBIDDEN');
    assert.equal(Object.hasOwn(requestOutcome.payload, responseField), false);
  } finally {
    resumePreflight();
    setAuthorizeSiteInterceptor(null);
    if (revocationOpen) await revocationClient.query('ROLLBACK').catch(() => {});
    if (requestPromise && !requestOutcome) requestOutcome = await requestPromise.catch(() => null);
    if (revocationClient) revocationClient.release();
    await pool.query(
      'UPDATE roles SET capabilities=$2::jsonb WHERE id=$1',
      [roleId, JSON.stringify(originalCapabilities)],
    ).catch(() => {});
  }
}


/**
 * Characterizes the pre-fix upload race: the request-time permission result is
 * captured before the role revocation lock, but the original upload path does
 * not revisit the role inside its metadata transaction.
 */
async function assertUploadCommitsWithStaleGrant({
  pool, base, siteId, userId, roleId, headers, path, body, setAuthorizeSiteInterceptor,
}) {
  const roleSnapshot = await pool.query(
    'SELECT capabilities FROM roles WHERE id=$1',
    [roleId],
  );
  assert.equal(roleSnapshot.rowCount, 1);
  const originalCapabilities = roleSnapshot.rows[0].capabilities;
  assert.ok(originalCapabilities.includes('media:manage'));

  let matchingAuthorizations = 0;
  let preflightCompleted;
  let resumePreflight;
  let revocationClient = null;
  let revocationOpen = false;
  let requestPromise = null;
  let requestOutcome = null;
  const preflight = new Promise(resolve => { preflightCompleted = resolve; });
  const preflightBarrier = new Promise(resolve => { resumePreflight = resolve; });

  setAuthorizeSiteInterceptor(async (args, allowed) => {
    if (args[0] !== userId || args[1] !== siteId || args[2] !== 'media:manage' || !allowed) return;
    matchingAuthorizations += 1;
    if (matchingAuthorizations !== 1) return;
    preflightCompleted();
    await preflightBarrier;
  });

  try {
    requestPromise = fetch(base + path, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    }).then(async response => ({ status: response.status, payload: await response.json() }));

    const preflightObserved = await Promise.race([
      preflight.then(() => true),
      new Promise(resolve => setTimeout(() => resolve(false), 5000)),
    ]);
    assert.equal(preflightObserved, true, 'upload must reach request-time media:manage authorization');

    revocationClient = await pool.connect();
    await revocationClient.query('BEGIN');
    revocationOpen = true;
    await revocationClient.query('SELECT id FROM roles WHERE id=$1 FOR UPDATE', [roleId]);
    await revocationClient.query(
      'UPDATE roles SET capabilities=capabilities-$2 WHERE id=$1',
      [roleId, 'media:manage'],
    );

    resumePreflight();
    const outcomeBeforeRevocationCommit = await Promise.race([
      requestPromise,
      new Promise(resolve => setTimeout(() => resolve(null), 5000)),
    ]);

    assert.ok(
      outcomeBeforeRevocationCommit,
      'pre-fix upload should complete without waiting for the role revocation lock',
    );
    assert.equal(
      outcomeBeforeRevocationCommit.status,
      201,
      'pre-fix route should commit using the stale request-time authorization result',
    );
    assert.ok(outcomeBeforeRevocationCommit.payload.asset?.id);
    await revocationClient.query('COMMIT');
    revocationOpen = false;
    requestOutcome = outcomeBeforeRevocationCommit;

    return requestOutcome;
  } finally {
    resumePreflight();
    setAuthorizeSiteInterceptor(null);
    if (revocationOpen) await revocationClient.query('ROLLBACK').catch(() => {});
    if (requestPromise && !requestOutcome) requestOutcome = await requestPromise.catch(() => null);
    if (revocationClient) revocationClient.release();
    // The owning integration test restores the role in its own finally block.
  }
}

module.exports = {
  assertCapabilityRevocationBlocksRequest,
  assertCapabilityRevocationBlocksRead: assertCapabilityRevocationBlocksRequest,
  assertUploadCommitsWithStaleGrant,
};
