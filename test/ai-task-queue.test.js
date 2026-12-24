'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { createAITaskPayloadCipher } = require('../packages/security/src/ai-task-payload');
const { createAITaskQueueStore } = require('../packages/db/src/ai-task-queue');

const siteId = '11111111-1111-4111-8111-111111111111';
const actorId = '33333333-3333-4333-8333-333333333333';
const taskId = '22222222-2222-4222-8222-222222222222';
const claimToken = '44444444-4444-4444-8444-444444444444';
const workerId = 'worker-test-01';
const encryptionKey = randomBytes(32).toString('base64url');

function createPool({ query, clientQuery } = {}) {
  const calls = [];
  const client = {
    async query(sql, values = []) {
      calls.push({ scope: 'client', sql, values });
      if (clientQuery) return clientQuery(sql, values);
      return { rows: [], rowCount: 1 };
    },
    release() {}
  };
  return {
    calls,
    async query(sql, values = []) {
      calls.push({ scope: 'pool', sql, values });
      if (query) return query(sql, values);
      return { rows: [], rowCount: 1 };
    },
    async connect() { return client; }
  };
}

test('AI task queue remains unavailable until execution-control and key-ID migrations are applied', async () => {
  const readyPool = createPool({ query: async sql => {
    assert.match(sql, /execution_started_at/);
    return { rows: [{ queue_table: 'ai_task_queue', task_table: 'ai_tasks', execution_fence: true, key_id_schema: true }] };
  } });
  const missingFencePool = createPool({ query: async () => ({
    rows: [{ queue_table: 'ai_task_queue', task_table: 'ai_tasks', execution_fence: false, key_id_schema: false }]
  }) });
  assert.equal(await createAITaskQueueStore({ pool: readyPool, encryptionKey }).isAvailable(), true);
  assert.equal(await createAITaskQueueStore({ pool: missingFencePool, encryptionKey }).isAvailable(), false);
});

test('AI task queue exhausted-lease cleanup is serialized with the operator pause barrier', async () => {
  const pool = createPool({ query: async (sql, values) => {
    assert.match(sql, /WITH control_lock AS MATERIALIZED/);
    assert.match(sql, /pg_advisory_xact_lock_shared\(57493100, 2\)/);
    assert.match(sql, /WHERE \(SELECT paused FROM control\) = false/);
    assert.deepEqual(values, [7]);
    return { rows: [], rowCount: 0 };
  } });
  const queue = createAITaskQueueStore({ pool, encryptionKey });
  assert.equal(await queue.reapExhaustedLeases({ limit: 7 }), 0);
});

test('AI task queue quarantines expired leases after the execution fence as unknown provider outcomes', async () => {
  const pool = createPool({ query: async (sql, values) => {
    assert.match(sql, /WITH control_lock AS MATERIALIZED/);
    assert.match(sql, /pg_advisory_xact_lock_shared\(57493100, 2\)/);
    assert.match(sql, /WHERE \(SELECT paused FROM control\) = false/);
    assert.match(sql, /q\.execution_started_at IS NOT NULL AND q\.lease_expires_at <= now\(\)/);
    assert.match(sql, /ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_OUTCOME_UNKNOWN/);
    assert.match(sql, /payload_ciphertext=NULL/);
    assert.match(sql, /claim_token=NULL/);
    assert.deepEqual(values, [7]);
    return { rows: [], rowCount: 2 };
  } });
  const queue = createAITaskQueueStore({ pool, encryptionKey });
  assert.equal(await queue.reapAmbiguousLeases({ limit: 7 }), 2);
});

test('AI task queue quarantines reservations when an execution-fenced lease becomes ambiguous', async () => {
  const pool = createPool({ query: async (sql, values) => {
    assert.match(sql, /quarantined AS/);
    assert.match(sql, /UPDATE ai_provider_budget_reservations/);
    assert.match(sql, /r\.status='reserved'/);
    assert.match(sql, /ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_OUTCOME_UNKNOWN/);
    assert.deepEqual(values, [4]);
    return { rows: [], rowCount: 1 };
  } });
  const queue = createAITaskQueueStore({
    pool, encryptionKey, budgetReservationsEnabled: true
  });
  assert.equal(await queue.reapAmbiguousLeases({ limit: 4 }), 1);
});

test('AI task queue enqueue encrypts payload and binds it to one queued task/site', async () => {
  const pool = createPool({
    query: async (sql, values) => {
      assert.match(sql, /INSERT INTO ai_task_queue/);
      assert.match(sql, /t\.id=\$1 AND t\.site_id=\$2 AND t\.status='queued'/);
      assert.equal(values[0], taskId);
      assert.equal(values[1], siteId);
      assert.equal(values[2].length, 12);
      assert.notEqual(values[3].toString('utf8'), JSON.stringify({ prompt: 'do not store plaintext' }));
      assert.equal(values[4].length, 16);
      assert.equal(values[5], 'legacy');
      assert.equal(values[6], 4);
      return { rows: [{ task_id: taskId, attempts: 0, max_attempts: 4, available_at: new Date(), created_at: new Date() }] };
    }
  });
  const store = createAITaskQueueStore({ pool, encryptionKey });
  const queued = await store.enqueue({
    taskId, siteId, payload: { prompt: 'do not store plaintext' }, maxAttempts: 4
  });
  assert.equal(queued.taskId, taskId);
  assert.equal(queued.maxAttempts, 4);
});

test('AI task queue claim decrypts the payload and returns a unique lease token', async () => {
  const cipher = createAITaskPayloadCipher({ encryptionKey });
  const sealed = cipher.seal({ taskId, siteId, purpose: 'input', value: { prompt: 'queued privately' } });
  const pool = createPool({
    query: async (sql, values) => {
      assert.match(sql, /FOR UPDATE OF q,t SKIP LOCKED/);
      assert.match(sql, /gen_random_uuid\(\)/);
      assert.match(sql, /q\.execution_started_at IS NULL/);
      assert.match(sql, /RETURNING t\.id,t\.site_id,t\.actor_id/);
      assert.match(sql, /SELECT s\.id AS task_id,s\.site_id/);
      assert.doesNotMatch(sql, /JOIN ai_tasks t ON t\.id=s\.id/);
      assert.equal(values[0], 3);
      assert.equal(values[1], workerId);
      return { rows: [{
        task_id: taskId, site_id: siteId, actor_id: actorId, request_id: 'request-1',
        task_type: 'page_draft', status: 'running', provider: null, model: null,
        input_chars: 12, task_version: 2, created_at: new Date(), started_at: new Date(),
        payload_nonce: sealed.nonce, payload_ciphertext: sealed.ciphertext, payload_tag: sealed.tag,
        attempts: 1, max_attempts: 4, claim_token: claimToken, lease_expires_at: new Date()
      }] };
    }
  });
  const store = createAITaskQueueStore({ pool, encryptionKey });
  const jobs = await store.claimBatch({ workerId, batchSize: 3, leaseMs: 9000 });
  assert.equal(jobs.length, 1);
  assert.deepEqual(jobs[0].payload, { prompt: 'queued privately' });
  assert.equal(jobs[0].task.siteId, siteId);
  assert.equal(jobs[0].task.actorId, actorId);
  assert.equal(jobs[0].task.status, 'running');
  assert.equal(jobs[0].task.version, 2);
  assert.ok(jobs[0].task.startedAt instanceof Date);
  assert.equal(jobs[0].claimToken, claimToken);
  assert.equal(jobs[0].attempt, 1);
});

test('AI task queue renews only the current unexpired lease', async () => {
  const pool = createPool({
    query: async (sql, values) => {
      assert.match(sql, /q\.locked_by=\$2 AND q\.claim_token=\$3 AND q\.lease_expires_at > now\(\)/);
      assert.deepEqual(values, [taskId, workerId, claimToken, 5000]);
      return { rowCount: 1, rows: [{ task_id: taskId }] };
    }
  });
  const store = createAITaskQueueStore({ pool, encryptionKey });
  assert.equal(await store.renewLease({ taskId, workerId, claimToken, leaseMs: 5000 }), true);
});

test('AI task queue completes with an encrypted result and atomically clears the input payload', async () => {
  const calls = [];
  const pool = createPool({
    clientQuery: async (sql, values) => {
      calls.push({ sql, values });
      if (sql.startsWith('SELECT q.task_id')) return { rows: [{ task_id: taskId }] };
      if (sql.startsWith('UPDATE ai_tasks')) {
        assert.match(sql, /status='succeeded'/);
        return { rows: [{ id: taskId }], rowCount: 1 };
      }
      if (sql.startsWith('UPDATE ai_task_queue')) {
        assert.match(sql, /payload_ciphertext=NULL/);
        assert.match(sql, /result_ciphertext=\$5/);
        assert.equal(values[3].length, 12);
        assert.equal(values[4].length > 0, true);
        assert.equal(values[5].length, 16);
        return { rows: [], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    }
  });
  const store = createAITaskQueueStore({ pool, encryptionKey });
  const result = await store.completeClaim({
    taskId, siteId, workerId, claimToken, result: { proposal: 'draft' }, latencyMs: 321
  });
  assert.equal(result.status, 'succeeded');
  assert.equal(result.outputChars, JSON.stringify({ proposal: 'draft' }).length);
  assert.equal(calls[0].sql, 'BEGIN');
  assert.equal(calls[calls.length - 1].sql, 'COMMIT');
});

test('AI task queue retries transient failure with bounded availability delay', async () => {
  const pool = createPool({
    clientQuery: async (sql, values) => {
      if (sql.startsWith('SELECT q.attempts')) return { rows: [{ attempts: 1, max_attempts: 4 }] };
      if (sql.startsWith('UPDATE ai_tasks')) {
        assert.match(sql, /status='queued'/);
        return { rows: [], rowCount: 1 };
      }
      if (sql.startsWith('UPDATE ai_task_queue')) {
        assert.match(sql, /available_at=now\(\)/);
        assert.equal(values[3], 1200);
        assert.equal(values[4], 'ERR_PROVIDER_BUSY');
        return { rows: [], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    }
  });
  const store = createAITaskQueueStore({ pool, encryptionKey });
  const result = await store.failClaim({
    taskId, siteId, workerId, claimToken, errorCode: 'ERR_PROVIDER_BUSY',
    retryable: true, retryDelayMs: 1200
  });
  assert.equal(result.retried, true);
  assert.equal(result.attempts, 1);
});

test('AI task queue never retries exhausted failures and clears encrypted input', async () => {
  const pool = createPool({
    clientQuery: async (sql, values) => {
      if (sql.startsWith('SELECT q.attempts')) return { rows: [{ attempts: 4, max_attempts: 4 }] };
      if (sql.startsWith('UPDATE ai_tasks')) {
        assert.match(sql, /status='failed'/);
        assert.equal(values[3], 'ERR_PROVIDER_BUSY');
        return { rows: [{ id: taskId }], rowCount: 1 };
      }
      if (sql.startsWith('UPDATE ai_task_queue')) {
        assert.match(sql, /payload_ciphertext=NULL/);
        assert.equal(values[3], 'ERR_PROVIDER_BUSY');
        return { rows: [], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    }
  });
  const store = createAITaskQueueStore({ pool, encryptionKey });
  const result = await store.failClaim({
    taskId, siteId, workerId, claimToken, errorCode: 'ERR_PROVIDER_BUSY', retryable: true
  });
  assert.equal(result.retried, false);
  assert.equal(result.attempts, 4);
});

test('AI task queue blocks denied execution under the active lease and clears encrypted input', async () => {
  const calls = [];
  const pool = createPool({
    clientQuery: async (sql, values) => {
      calls.push({ sql, values });
      if (sql.startsWith('SELECT q.attempts')) {
        assert.match(sql, /FOR UPDATE OF q/);
        assert.match(sql, /lease_expires_at > now/);
        return { rows: [{ attempts: 2, max_attempts: 4 }] };
      }
      if (sql.startsWith('UPDATE ai_tasks')) {
        assert.match(sql, /status='blocked'/);
        assert.equal(values[3], 'ERR_VIRGOSCORPIO_HUB_AI_TASK_FORBIDDEN');
        return { rows: [{ id: taskId }], rowCount: 1 };
      }
      if (sql.startsWith('UPDATE ai_task_queue')) {
        assert.match(sql, /payload_ciphertext=NULL/);
        assert.match(sql, /claim_token=/);
        return { rows: [], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    }
  });
  const store = createAITaskQueueStore({ pool, encryptionKey });
  const result = await store.blockClaim({
    taskId, siteId, workerId, claimToken,
    errorCode: 'ERR_VIRGOSCORPIO_HUB_AI_TASK_FORBIDDEN', latencyMs: 17
  });

  assert.deepEqual(result, {
    taskId, blocked: true, attempts: 2, maxAttempts: 4,
    errorCode: 'ERR_VIRGOSCORPIO_HUB_AI_TASK_FORBIDDEN'
  });
  assert.equal(calls[0].sql, 'BEGIN');
  assert.equal(calls.at(-1).sql, 'COMMIT');
});

test('AI task queue refuses a stale lease when blocking execution', async () => {
  const pool = createPool({
    clientQuery: async sql => {
      if (sql.startsWith('SELECT q.attempts')) return { rows: [] };
      return { rows: [], rowCount: 1 };
    }
  });
  const store = createAITaskQueueStore({ pool, encryptionKey });
  await assert.rejects(store.blockClaim({
    taskId, siteId, workerId, claimToken,
    errorCode: 'ERR_VIRGOSCORPIO_HUB_AI_TASK_FORBIDDEN'
  }), error => error.code === 'ERR_VIRGOSCORPIO_HUB_AI_QUEUE_LEASE_LOST');
  assert.equal(pool.calls.some(call => call.sql.startsWith('UPDATE ai_tasks')), false);
});

test('AI task queue cancellation is actor/site scoped and removes queued ciphertext', async () => {
  const pool = createPool({
    clientQuery: async sql => {
      if (sql.startsWith('UPDATE ai_tasks')) return { rows: [{ id: taskId }], rowCount: 1 };
      if (sql.startsWith('UPDATE ai_task_queue')) {
        assert.match(sql, /payload_ciphertext=NULL/);
        return { rows: [], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    }
  });
  const store = createAITaskQueueStore({ pool, encryptionKey });
  assert.equal(await store.cancelQueued({ taskId, siteId, actorId }), true);
  assert.match(pool.calls[1].sql, /actor_id IS NOT DISTINCT FROM \$3::uuid/);
});

test('AI task queue marks provider dispatch only while the same running lease is current', async () => {
  const pool = createPool({ clientQuery: async sql => {
    if (sql.startsWith('SELECT t.status')) return { rows: [{ status: 'running' }] };
    if (sql.startsWith('UPDATE ai_task_queue')) {
      assert.match(sql, /execution_started_at=COALESCE\(execution_started_at,now\(\)\)/);
      return { rows: [{ task_id: taskId }], rowCount: 1 };
    }
    return { rows: [], rowCount: 1 };
  } });
  const store = createAITaskQueueStore({ pool, encryptionKey });
  assert.equal(await store.markClaimExecuting({ taskId, siteId, workerId, claimToken }), true);
  assert.ok(pool.calls.some(call => call.sql.includes('FOR UPDATE OF q,t')));

  const cancelledPool = createPool({ clientQuery: async sql =>
    sql.startsWith('SELECT t.status') ? { rows: [{ status: 'cancelled' }] } : { rows: [], rowCount: 1 }
  });
  const cancelledStore = createAITaskQueueStore({ pool: cancelledPool, encryptionKey });
  assert.equal(await cancelledStore.markClaimExecuting({ taskId, siteId, workerId, claimToken }), false);
  assert.equal(cancelledPool.calls.some(call => call.sql.startsWith('UPDATE ai_task_queue')), false);
});

test('AI task queue cancellation joins the authorization transaction and aborts a running claim', async () => {
  const statements = [];
  const queryable = {
    async query(sql, values) {
      statements.push({ sql, values });
      if (sql.startsWith('SELECT t.status,q.execution_started_at')) {
        return { rows: [{ status: 'running', execution_started_at: new Date() }] };
      }
      if (sql.startsWith('UPDATE ai_tasks')) return { rows: [{ id: taskId }], rowCount: 1 };
      if (sql.startsWith('UPDATE ai_task_queue')) {
        assert.match(sql, /payload_ciphertext=NULL/);
        assert.match(sql, /claim_token=NULL/);
        return { rows: [], rowCount: 1 };
      }
      throw new Error('Unexpected cancellation SQL: ' + sql);
    }
  };
  const pool = createPool();
  const store = createAITaskQueueStore({ pool, encryptionKey });
  const outcome = await store.cancelTask({ taskId, siteId, actorId, queryable });
  assert.deepEqual(outcome, {
    taskId, status: 'cancelled', cancelled: true, executionStarted: true, abortRequested: true
  });
  assert.equal(statements.length, 3);
  assert.equal(pool.calls.length, 0);
  assert.match(statements[0].sql, /actor_id IS NOT DISTINCT FROM \$3::uuid/);
  assert.match(statements[0].sql, /FOR UPDATE OF t,q/);
});

test('AI task queue quarantines a budget reservation when cancelling after the execution fence', async () => {
  const statements = [];
  const queryable = {
    async query(sql) {
      statements.push(sql);
      if (sql.startsWith('SELECT t.status,q.execution_started_at')) {
        return { rows: [{ status: 'running', execution_started_at: new Date() }] };
      }
      if (sql.startsWith('UPDATE ai_tasks')) return { rows: [{ id: taskId }], rowCount: 1 };
      if (sql.startsWith('UPDATE ai_task_queue')) return { rows: [], rowCount: 1 };
      if (sql.startsWith('UPDATE ai_provider_budget_reservations')) return { rows: [], rowCount: 1 };
      throw new Error('Unexpected cancellation SQL: ' + sql);
    }
  };
  const store = createAITaskQueueStore({
    pool: createPool(), encryptionKey, budgetReservationsEnabled: true
  });
  const result = await store.cancelTask({ taskId, siteId, actorId, queryable });
  assert.equal(result.executionStarted, true);
  assert.equal(statements.length, 4);
  assert.match(statements[3], /status='quarantined'/);
  assert.match(statements[3], /status='reserved'/);
});

test('AI task queue cancellation is idempotent for terminal tasks and hides actor/site mismatches', async () => {
  const pool = createPool({ clientQuery: async sql =>
    sql.startsWith('SELECT t.status,q.execution_started_at')
      ? { rows: [{ status: 'succeeded', execution_started_at: new Date() }] }
      : { rows: [], rowCount: 1 }
  });
  const store = createAITaskQueueStore({ pool, encryptionKey });
  const terminal = await store.cancelTask({ taskId, siteId, actorId });
  assert.deepEqual(terminal, {
    taskId, status: 'succeeded', cancelled: false, executionStarted: true, abortRequested: false
  });
  assert.equal(pool.calls.some(call => call.sql.startsWith('UPDATE ai_tasks')), false);

  const missingPool = createPool({ clientQuery: async () => ({ rows: [], rowCount: 0 }) });
  const missingStore = createAITaskQueueStore({ pool: missingPool, encryptionKey });
  assert.equal(await missingStore.cancelTask({ taskId, siteId, actorId }), null);
});

test('AI task queue refuses invalid limits before making database calls', async () => {
  const pool = createPool();
  const store = createAITaskQueueStore({ pool, encryptionKey });
  await assert.rejects(store.claimBatch({ workerId: 'worker', batchSize: 51 }), { statusCode: 400 });
  await assert.rejects(store.enqueue({ taskId, siteId, payload: {}, maxAttempts: 21 }), { statusCode: 400 });
  await assert.rejects(store.createAndEnqueue({
    siteId, actorId, requestId: 'request-large-integer', taskType: 'page_draft',
    inputChars: 2_147_483_648, payload: { prompt: 'x' }
  }), { statusCode: 400 });
  await assert.rejects(store.completeClaim({
    taskId, siteId, workerId, claimToken, result: { ok: true }, latencyMs: 2_147_483_648
  }), { statusCode: 400 });
  await assert.rejects(store.failClaim({
    taskId, siteId, workerId, claimToken, errorCode: 'ERR_PROVIDER_BUSY', latencyMs: 2_147_483_648
  }), { statusCode: 400 });
  assert.equal(pool.calls.length, 0);
});

test('AI task queue binds provider/model to the active lease and preserves provider consistency', async () => {
  const statements = [];
  const pool = createPool({
    clientQuery: async (sql, values) => {
      statements.push({ sql, values });
      if (sql.startsWith('SELECT t.status')) {
        return { rows: [{ status: 'running', provider: null, model: null }] };
      }
      if (sql.startsWith('UPDATE ai_tasks')) {
        assert.match(sql, /provider=COALESCE\(provider,\$3\)/);
        assert.match(sql, /status='running'/);
        assert.deepEqual(values, [taskId, siteId, 'mock', 'mock-v1']);
        return { rows: [{ id: taskId }], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    }
  });
  const store = createAITaskQueueStore({ pool, encryptionKey });
  const result = await store.startClaim({
    taskId, siteId, workerId, claimToken, provider: 'mock', model: 'mock-v1'
  });
  assert.deepEqual(result, { taskId, status: 'running', provider: 'mock', model: 'mock-v1' });
  assert.equal(statements.some(statement => statement.sql.startsWith('UPDATE ai_tasks')), true);

  const joinedStatements = [];
  const queryable = {
    async query(sql, values) {
      joinedStatements.push({ sql, values });
      if (sql.startsWith('SELECT t.status')) {
        return { rows: [{ status: 'running', provider: null, model: null }] };
      }
      if (sql.startsWith('UPDATE ai_tasks')) return { rows: [{ id: taskId }], rowCount: 1 };
      return { rows: [], rowCount: 1 };
    }
  };
  const poolCallCount = pool.calls.length;
  await store.startClaim({
    taskId, siteId, workerId, claimToken,
    provider: 'mock', model: 'mock-v1', queryable
  });
  assert.equal(joinedStatements.length, 2);
  assert.equal(pool.calls.length, poolCallCount);
});

test('AI task queue reads only actor/site-scoped results and authenticates encrypted result payloads', async () => {
  const cipher = createAITaskPayloadCipher({ encryptionKey });
  const sealed = cipher.seal({
    taskId, siteId, purpose: 'result', value: { proposal: 'private draft result' }
  });
  const pool = createPool({
    query: async (sql, values) => {
      assert.match(sql, /t\.site_id=\$2/);
      assert.match(sql, /t\.actor_id IS NOT DISTINCT FROM \$3::uuid/);
      assert.match(sql, /t\.status='succeeded'/);
      assert.deepEqual(values, [taskId, siteId, actorId]);
      return { rows: [{
        task_id: taskId, site_id: siteId, result_nonce: sealed.nonce,
        result_ciphertext: sealed.ciphertext, result_tag: sealed.tag,
        output_chars: 32, completed_at: new Date()
      }] };
    }
  });
  const store = createAITaskQueueStore({ pool, encryptionKey });
  const queryable = {
    query: async (sql, values) => pool.query(sql, values)
  };
  const result = await store.getResult({ taskId, siteId, actorId, queryable });
  assert.deepEqual(result.result, { proposal: 'private draft result' });
  assert.equal(result.outputChars, 32);
});

test('AI task queue creates metadata and encrypted payload atomically in one transaction', async () => {
  const cipher = createAITaskPayloadCipher({ encryptionKey });
  const statements = [];
  const pool = createPool({
    clientQuery: async (sql, values) => {
      statements.push({ sql, values });
      if (sql.startsWith('INSERT INTO ai_tasks')) {
        const [id, site, actor, request, taskType, inputChars] = values;
        return { rows: [{
          id, site_id: site, actor_id: actor, request_id: request, task_type: taskType,
          status: 'queued', provider: null, model: null, input_chars: inputChars,
          output_chars: 0, latency_ms: 0, error_code: null, task_version: 1,
          created_at: new Date(), started_at: null, completed_at: null, updated_at: new Date()
        }] };
      }
      if (sql.startsWith('INSERT INTO ai_task_queue')) {
        const [id, nonce, ciphertext, tag, keyId, maxAttempts, availableAt] = values;
        assert.equal(keyId, 'legacy');
        assert.equal(ciphertext.toString('utf8').includes('secret prompt'), false);
        assert.deepEqual(cipher.open({
          taskId: id, siteId, purpose: 'input', keyId,
          envelope: { nonce, ciphertext, tag }
        }), { prompt: 'secret prompt' });
        assert.equal(maxAttempts, 3);
        return { rows: [{
          task_id: id, attempts: 0, max_attempts: maxAttempts,
          available_at: availableAt || new Date(), created_at: new Date()
        }] };
      }
      return { rows: [], rowCount: 1 };
    }
  });
  const store = createAITaskQueueStore({ pool, encryptionKey });
  const created = await store.createAndEnqueue({
    siteId, actorId, requestId: 'request-atomic-1',
    taskType: 'page_draft', inputChars: 41,
    payload: { prompt: 'secret prompt' }, maxAttempts: 3
  });
  assert.equal(created.task.siteId, siteId);
  assert.equal(created.task.actorId, actorId);
  assert.equal(created.task.status, 'queued');
  assert.equal(created.queue.taskId, created.task.id);
  assert.equal(statements[0].sql, 'BEGIN');
  assert.equal(statements.at(-1).sql, 'COMMIT');
  assert.equal(statements.filter(item => item.sql.startsWith('INSERT INTO ai_tasks')).length, 1);
  assert.equal(statements.filter(item => item.sql.startsWith('INSERT INTO ai_task_queue')).length, 1);
});

test('AI task queue joins a caller-owned transaction for metadata and encrypted payload creation', async () => {
  const cipher = createAITaskPayloadCipher({ encryptionKey });
  const pool = createPool({
    clientQuery: async (sql, values) => {
      if (sql.startsWith('INSERT INTO ai_tasks')) {
        const [id, site, actor, request, taskType, inputChars] = values;
        return { rows: [{
          id, site_id: site, actor_id: actor, request_id: request, task_type: taskType,
          status: 'queued', provider: null, model: null, input_chars: inputChars,
          output_chars: 0, latency_ms: 0, error_code: null, task_version: 1,
          created_at: new Date(), started_at: null, completed_at: null, updated_at: new Date()
        }] };
      }
      if (sql.startsWith('INSERT INTO ai_task_queue')) {
        const [id, nonce, ciphertext, tag, keyId, maxAttempts, availableAt] = values;
        assert.deepEqual(cipher.open({
          taskId: id, siteId, purpose: 'input', keyId, envelope: { nonce, ciphertext, tag }
        }), { prompt: 'transaction-bound prompt' });
        return { rows: [{
          task_id: id, attempts: 0, max_attempts: maxAttempts,
          available_at: availableAt || new Date(), created_at: new Date()
        }] };
      }
      return { rows: [], rowCount: 1 };
    }
  });
  const store = createAITaskQueueStore({ pool, encryptionKey });
  const client = await pool.connect();
  await client.query('BEGIN');

  const created = await store.createAndEnqueue({
    siteId, actorId, requestId: 'request-caller-transaction',
    taskType: 'page_draft', inputChars: 27,
    payload: { prompt: 'transaction-bound prompt' }, queryable: client
  });

  assert.equal(created.task.status, 'queued');
  assert.equal(created.queue.taskId, created.task.id);
  assert.deepEqual(pool.calls.map(call => call.sql), [
    'BEGIN',
    'INSERT INTO ai_tasks(id,site_id,actor_id,request_id,task_type,input_chars) VALUES($1,$2,$3,$4,$5,$6) RETURNING id,site_id,actor_id,request_id,task_type,status,provider,model,input_chars,output_chars,latency_ms,error_code,task_version,created_at,started_at,completed_at,updated_at',
    'INSERT INTO ai_task_queue(task_id,payload_nonce,payload_ciphertext,payload_tag,payload_key_id,max_attempts,available_at) VALUES($1,$2,$3,$4,$5,$6,COALESCE($7::timestamptz,now())) RETURNING task_id,attempts,max_attempts,available_at,created_at'
  ]);
  await client.query('COMMIT');
  assert.equal(pool.calls.at(-1).sql, 'COMMIT');

  await assert.rejects(store.createAndEnqueue({
    siteId, actorId, requestId: 'request-invalid-queryable',
    taskType: 'page_draft', inputChars: 1, payload: {}, queryable: pool
  }), /caller-owned PostgreSQL transaction client/);
});

test('AI task queue leaves rollback ownership with the caller when a joined enqueue fails', async () => {
  const pool = createPool({
    clientQuery: async sql => {
      if (sql.startsWith('INSERT INTO ai_tasks')) {
        return { rows: [{
          id: taskId, site_id: siteId, actor_id: actorId, request_id: 'request-failed-joined',
          task_type: 'page_draft', status: 'queued'
        }] };
      }
      if (sql.startsWith('INSERT INTO ai_task_queue')) throw new Error('joined queue insert failed');
      return { rows: [], rowCount: 1 };
    }
  });
  const store = createAITaskQueueStore({ pool, encryptionKey });
  const client = await pool.connect();
  await client.query('BEGIN');

  await assert.rejects(store.createAndEnqueue({
    siteId, actorId, requestId: 'request-failed-joined',
    taskType: 'page_draft', inputChars: 8, payload: { prompt: 'draft' }, queryable: client
  }), /joined queue insert failed/);

  assert.deepEqual(pool.calls.map(call => call.sql), [
    'BEGIN',
    'INSERT INTO ai_tasks(id,site_id,actor_id,request_id,task_type,input_chars) VALUES($1,$2,$3,$4,$5,$6) RETURNING id,site_id,actor_id,request_id,task_type,status,provider,model,input_chars,output_chars,latency_ms,error_code,task_version,created_at,started_at,completed_at,updated_at',
    'INSERT INTO ai_task_queue(task_id,payload_nonce,payload_ciphertext,payload_tag,payload_key_id,max_attempts,available_at) VALUES($1,$2,$3,$4,$5,$6,COALESCE($7::timestamptz,now())) RETURNING task_id,attempts,max_attempts,available_at,created_at'
  ]);
  await client.query('ROLLBACK');
  assert.equal(pool.calls.at(-1).sql, 'ROLLBACK');
});

test('AI task queue replays an actor/site-scoped idempotency key without inserting a second job', async () => {
  const fingerprint = 'a'.repeat(64);
  const createdAt = new Date('2026-12-20T12:00:00.000Z');
  const queueCreatedAt = new Date('2026-12-20T12:00:01.000Z');
  let insertCount = 0;
  let queueInsertCount = 0;
  const pool = createPool({
    clientQuery: async (sql, values) => {
      if (sql.startsWith('INSERT INTO ai_tasks')) {
        assert.match(sql, /ON CONFLICT \(site_id,actor_id,idempotency_key\)/);
        assert.match(sql, /WHERE actor_id IS NOT NULL AND idempotency_key IS NOT NULL DO NOTHING/);
        assert.equal(values[1], siteId);
        assert.equal(values[2], actorId);
        assert.equal(values[6], 'client-key-0001');
        assert.equal(values[7], fingerprint);
        insertCount += 1;
        if (insertCount === 1) {
          return { rows: [{
            id: taskId, site_id: siteId, actor_id: actorId, request_id: values[3],
            task_type: 'page_draft', status: 'queued', provider: null, model: null,
            input_chars: 41, output_chars: 0, latency_ms: 0, error_code: null,
            task_version: 1, created_at: createdAt, started_at: null,
            completed_at: null, updated_at: createdAt
          }] };
        }
        return { rows: [] };
      }
      if (sql.startsWith('INSERT INTO ai_task_queue')) {
        queueInsertCount += 1;
        return { rows: [{
          task_id: taskId, attempts: 0, max_attempts: 5,
          available_at: createdAt, created_at: queueCreatedAt
        }] };
      }
      if (sql.startsWith('SELECT t.id,t.site_id')) {
        assert.match(sql, /LEFT JOIN ai_task_queue/);
        assert.match(sql, /FOR UPDATE OF t/);
        assert.deepEqual(values, [siteId, actorId, 'client-key-0001']);
        return { rows: [{
          id: taskId, site_id: siteId, actor_id: actorId, request_id: 'request-first',
          task_type: 'page_draft', status: 'queued', provider: null, model: null,
          input_chars: 41, output_chars: 0, latency_ms: 0, error_code: null,
          task_version: 1, created_at: createdAt, started_at: null,
          completed_at: null, updated_at: createdAt, request_fingerprint: fingerprint,
          queue_task_id: taskId, queue_attempts: 0, queue_max_attempts: 5,
          queue_available_at: createdAt, queue_created_at: queueCreatedAt
        }] };
      }
      return { rows: [], rowCount: 1 };
    }
  });
  const store = createAITaskQueueStore({ pool, encryptionKey });
  const first = await store.createAndEnqueue({
    siteId, actorId, requestId: 'request-first', taskType: 'page_draft',
    inputChars: 41, payload: { prompt: 'draft' },
    idempotencyKey: 'client-key-0001', requestFingerprint: fingerprint
  });
  const replay = await store.createAndEnqueue({
    siteId, actorId, requestId: 'request-retry', taskType: 'page_draft',
    inputChars: 41, payload: { prompt: 'draft' },
    idempotencyKey: 'client-key-0001', requestFingerprint: fingerprint
  });

  assert.equal(first.idempotentReplay, false);
  assert.equal(replay.idempotentReplay, true);
  assert.equal(replay.task.id, first.task.id);
  assert.equal(replay.task.requestId, 'request-first');
  assert.deepEqual(replay.queue, first.queue);
  assert.equal(insertCount, 2);
  assert.equal(queueInsertCount, 1);
});

test('AI task queue rejects reuse of an idempotency key for a different request fingerprint', async () => {
  const pool = createPool({
    clientQuery: async sql => {
      if (sql.startsWith('INSERT INTO ai_tasks')) return { rows: [] };
      if (sql.startsWith('SELECT t.id,t.site_id')) {
        return { rows: [{
          id: taskId, site_id: siteId, actor_id: actorId, request_id: 'request-first',
          task_type: 'page_draft', status: 'queued', provider: null, model: null,
          input_chars: 41, output_chars: 0, latency_ms: 0, error_code: null,
          task_version: 1, created_at: new Date(), started_at: null,
          completed_at: null, updated_at: new Date(), request_fingerprint: 'b'.repeat(64),
          queue_task_id: taskId, queue_attempts: 0, queue_max_attempts: 5,
          queue_available_at: new Date(), queue_created_at: new Date()
        }] };
      }
      return { rows: [], rowCount: 1 };
    }
  });
  const store = createAITaskQueueStore({ pool, encryptionKey });

  await assert.rejects(store.createAndEnqueue({
    siteId, actorId, requestId: 'request-retry', taskType: 'page_draft',
    inputChars: 41, payload: { prompt: 'different draft' },
    idempotencyKey: 'client-key-0002', requestFingerprint: 'a'.repeat(64)
  }), error => error.code === 'ERR_VIRGOSCORPIO_HUB_AI_IDEMPOTENCY_CONFLICT' && error.statusCode === 409);

  assert.equal(pool.calls.some(call => call.sql.startsWith('INSERT INTO ai_task_queue')), false);
  assert.equal(pool.calls.at(-1).sql, 'ROLLBACK');
});

test('AI task queue requires an authenticated actor and request fingerprint for idempotency', async () => {
  const pool = createPool();
  const store = createAITaskQueueStore({ pool, encryptionKey });

  await assert.rejects(store.createAndEnqueue({
    siteId, requestId: 'request-invalid-idempotency', taskType: 'page_draft',
    inputChars: 1, payload: {}, idempotencyKey: 'client-key-0003',
    requestFingerprint: 'a'.repeat(64)
  }), /authenticated actor/);
  await assert.rejects(store.createAndEnqueue({
    siteId, actorId, requestId: 'request-invalid-fingerprint', taskType: 'page_draft',
    inputChars: 1, payload: {}, idempotencyKey: 'client-key-0003',
    requestFingerprint: 'not-a-sha256-digest'
  }), /lowercase SHA-256 digest/);
  assert.equal(pool.calls.length, 0);
});

test('AI task queue rolls back metadata creation when encrypted payload enqueue fails', async () => {
  const statements = [];
  const pool = createPool({
    clientQuery: async (sql, values) => {
      statements.push(sql);
      if (sql.startsWith('INSERT INTO ai_tasks')) {
        return { rows: [{
          id: values[0], site_id: values[1], actor_id: values[2], request_id: values[3],
          task_type: values[4], status: 'queued'
        }] };
      }
      if (sql.startsWith('INSERT INTO ai_task_queue')) throw new Error('queue insert failed');
      return { rows: [], rowCount: 1 };
    }
  });
  const store = createAITaskQueueStore({ pool, encryptionKey });
  await assert.rejects(store.createAndEnqueue({
    siteId, actorId, requestId: 'request-atomic-rollback',
    taskType: 'page_draft', inputChars: 8, payload: { prompt: 'draft' }
  }), /queue insert failed/);
  assert.equal(statements[0], 'BEGIN');
  assert.equal(statements.at(-1), 'ROLLBACK');
  assert.equal(statements.includes('COMMIT'), false);
});

test('AI task key rotation re-encrypts legacy envelopes with separate typed key and batch parameters', async () => {
  const oldKey = randomBytes(32).toString('base64url');
  const newKey = randomBytes(32).toString('base64url');
  const legacyCipher = createAITaskPayloadCipher({ encryptionKey: oldKey });
  const envelope = legacyCipher.seal({ taskId, siteId, purpose: 'input', value: { prompt: 'legacy queued input' } });
  const pool = createPool({
    clientQuery: async (sql, values) => {
      if (sql.startsWith('SELECT q.task_id')) {
        assert.match(sql, /q\.payload_key_id<>\$1/);
        assert.match(sql, /LIMIT \$2 FOR UPDATE OF q SKIP LOCKED/);
        assert.deepEqual(values, ['active-2026-12', 10]);
        return { rows: [{
          task_id: taskId, site_id: siteId,
          payload_nonce: envelope.nonce, payload_ciphertext: envelope.ciphertext,
          payload_tag: envelope.tag, payload_key_id: 'legacy',
          result_nonce: null, result_ciphertext: null, result_tag: null, result_key_id: null
        }] };
      }
      if (sql.startsWith('UPDATE ai_task_queue SET')) {
        assert.equal(values[0], taskId);
        assert.equal(values[4], 'active-2026-12');
        assert.ok(Buffer.isBuffer(values[1]));
        assert.ok(Buffer.isBuffer(values[2]));
        assert.ok(Buffer.isBuffer(values[3]));
        assert.equal(values[5], null);
        assert.equal(values[8], null);
        return { rows: [], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    }
  });
  const store = createAITaskQueueStore({
    pool, encryptionKey: newKey, encryptionKeyId: 'active-2026-12',
    decryptionKeys: { legacy: oldKey }, legacyKeyId: 'legacy'
  });
  const result = await store.rotateEncryptionKeys({ limit: 10 });
  assert.deepEqual(result, { scanned: 1, rotated: 1, activeKeyId: 'active-2026-12' });
  assert.equal(pool.calls.length, 4);
  assert.equal(pool.calls[0].sql, 'BEGIN');
  assert.match(pool.calls[1].sql, /^SELECT q\.task_id/);
  assert.match(pool.calls[2].sql, /^UPDATE ai_task_queue SET/);
  assert.equal(pool.calls[3].sql, 'COMMIT');
  await assert.rejects(store.rotateEncryptionKeys({ limit: 501 }), /limit must be an integer/);
});

test('AI task result reads select and decrypt with the persisted rotated key ID', async () => {
  const oldKey = randomBytes(32).toString('base64url');
  const newKey = randomBytes(32).toString('base64url');
  const rotatedCipher = createAITaskPayloadCipher({ encryptionKey: newKey, encryptionKeyId: 'active-2026-12', decryptionKeys: { legacy: oldKey }, legacyKeyId: 'legacy' });
  const envelope = rotatedCipher.seal({ taskId, siteId, purpose: 'result', value: { output: 'rotated result' } });
  const pool = createPool({ query: async (sql, values) => {
    assert.match(sql, /q\.result_key_id/);
    assert.deepEqual(values, [taskId, siteId, actorId]);
    return { rows: [{
      task_id: taskId, site_id: siteId, result_nonce: envelope.nonce,
      result_ciphertext: envelope.ciphertext, result_tag: envelope.tag,
      result_key_id: 'active-2026-12', output_chars: 32, completed_at: new Date()
    }] };
  } });
  const store = createAITaskQueueStore({
    pool, encryptionKey: newKey, encryptionKeyId: 'active-2026-12',
    decryptionKeys: { legacy: oldKey }, legacyKeyId: 'legacy'
  });
  const result = await store.getResult({ taskId, siteId, actorId });
  assert.deepEqual(result.result, { output: 'rotated result' });
});
