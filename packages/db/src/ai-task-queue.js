'use strict';

const { randomUUID } = require('node:crypto');
const { createAITaskPayloadCipher } = require('../../security/src/ai-task-payload');
const { withTransaction } = require('./transaction');
const { CONTROL_LOCK_KEY_A, CONTROL_LOCK_KEY_B } = require('./ai-task-worker-control');

const { UUID_RE } = require('../../domain/src/identifiers');
const ERROR_CODE_RE = /^[A-Z0-9_]{1,100}$/;
const TASK_TYPES = new Set(['page_draft', 'content_assist', 'seo', 'translate']);
const MAX_POSTGRES_INTEGER = 2_147_483_647;

function queueError(message, code, statusCode = 400) {
  return Object.assign(new Error(message), { code, statusCode });
}

function requireUuid(value, name) {
  if (typeof value !== 'string' || !UUID_RE.test(value)) {
    throw queueError(name + ' must be a UUID.', 'ERR_VIRGOSCORPIO_HUB_AI_QUEUE_INVALID');
  }
  return value.toLowerCase();
}

function requireInteger(value, name, min, max) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw queueError(name + ' must be an integer between ' + min + ' and ' + max + '.', 'ERR_VIRGOSCORPIO_HUB_AI_QUEUE_INVALID');
  }
  return value;
}

function safeErrorCode(value) {
  return typeof value === 'string' && ERROR_CODE_RE.test(value)
    ? value
    : 'ERR_VIRGOSCORPIO_HUB_AI_FAILURE';
}

function leaseLost() {
  return queueError('The AI task lease is no longer owned by this worker.',
    'ERR_VIRGOSCORPIO_HUB_AI_QUEUE_LEASE_LOST', 409);
}

function createAITaskQueueStore({ pool, encryptionKey, encryptionKeyId, decryptionKeys, legacyKeyId, maxPayloadBytes, budgetReservationsEnabled = false } = {}) {
  if (!pool || typeof pool.query !== 'function' || typeof pool.connect !== 'function') {
    throw new TypeError('A PostgreSQL pool with query() and connect() is required.');
  }
  const cipher = createAITaskPayloadCipher({ encryptionKey, encryptionKeyId, decryptionKeys, legacyKeyId, maxBytes: maxPayloadBytes });

  function openPayload(row, purpose) {
    const columnPrefix = purpose === 'input' ? 'payload' : 'result';
    return cipher.open({
      taskId: row.task_id,
      siteId: row.site_id,
      purpose,
      keyId: row[columnPrefix + '_key_id'] || cipher.legacyKeyId,
      envelope: {
        nonce: row[columnPrefix + '_nonce'],
        ciphertext: row[columnPrefix + '_ciphertext'],
        tag: row[columnPrefix + '_tag']
      }
    });
  }

  return Object.freeze({
    async isAvailable() {
      const result = await pool.query(
        "SELECT to_regclass('ai_task_queue') AS queue_table, to_regclass('ai_tasks') AS task_table," +
        "EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=current_schema() " +
        "AND table_name='ai_task_queue' AND column_name='execution_started_at') AS execution_fence," +
        "(SELECT count(*)=2 FROM information_schema.columns WHERE table_schema=current_schema() " +
        "AND table_name='ai_task_queue' AND column_name IN ('payload_key_id','result_key_id')) AS key_id_schema"
      );
      return Boolean(result.rows[0]?.queue_table && result.rows[0]?.task_table && result.rows[0]?.execution_fence && result.rows[0]?.key_id_schema);
    },


    /**
     * Create task metadata and its encrypted queue payload atomically.
     *
     * When queryable is supplied, it must be the caller's active PostgreSQL
     * transaction client. This method participates in that transaction and
     * deliberately does not begin, commit, roll back, or release it.
     */
    async createAndEnqueue({
      siteId, actorId = null, requestId, taskType, inputChars = 0,
      payload, maxAttempts = 5, availableAt = null, queryable = null,
      idempotencyKey = null, requestFingerprint = null
    }) {
      const site = requireUuid(siteId, 'siteId');
      const actor = actorId === null ? null : requireUuid(actorId, 'actorId');
      if (typeof requestId !== 'string' || requestId.length < 1 || requestId.length > 128) {
        throw queueError('requestId must contain between 1 and 128 characters.', 'ERR_VIRGOSCORPIO_HUB_AI_QUEUE_INVALID');
      }
      if (!TASK_TYPES.has(taskType)) {
        throw queueError('taskType is not supported.', 'ERR_VIRGOSCORPIO_HUB_AI_QUEUE_INVALID');
      }
      requireInteger(inputChars, 'inputChars', 0, MAX_POSTGRES_INTEGER);
      const attempts = requireInteger(maxAttempts, 'maxAttempts', 1, 20);
      if (availableAt !== null && (typeof availableAt !== 'string' || !Number.isFinite(Date.parse(availableAt)))) {
        throw queueError('availableAt must be a valid timestamp or null.', 'ERR_VIRGOSCORPIO_HUB_AI_QUEUE_INVALID');
      }
      if (idempotencyKey !== null &&
          (typeof idempotencyKey !== 'string' || !/^[A-Za-z0-9._:-]{8,128}$/.test(idempotencyKey))) {
        throw queueError('idempotencyKey must contain 8-128 safe ASCII characters.', 'ERR_VIRGOSCORPIO_HUB_AI_QUEUE_INVALID');
      }
      if (idempotencyKey !== null && actor === null) {
        throw queueError('Idempotent AI task admission requires an authenticated actor.', 'ERR_VIRGOSCORPIO_HUB_AI_QUEUE_INVALID');
      }
      if (idempotencyKey !== null &&
          (typeof requestFingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(requestFingerprint))) {
        throw queueError('requestFingerprint must be a lowercase SHA-256 digest.', 'ERR_VIRGOSCORPIO_HUB_AI_QUEUE_INVALID');
      }
      if (idempotencyKey === null && requestFingerprint !== null) {
        throw queueError('requestFingerprint requires an idempotencyKey.', 'ERR_VIRGOSCORPIO_HUB_AI_QUEUE_INVALID');
      }

      if (queryable !== null && (queryable === pool || typeof queryable?.query !== 'function')) {
        throw new TypeError('queryable must be a caller-owned PostgreSQL transaction client.');
      }

      const taskId = randomUUID();
      const sealed = cipher.seal({ taskId, siteId: site, purpose: 'input', value: payload });
      const execute = async client => {
        const taskColumns = 'id,site_id,actor_id,request_id,task_type,status,provider,model,input_chars,' +
          'output_chars,latency_ms,error_code,task_version,created_at,started_at,completed_at,updated_at';
        let created;
        if (idempotencyKey === null) {
          created = await client.query(
            'INSERT INTO ai_tasks(id,site_id,actor_id,request_id,task_type,input_chars) ' +
            'VALUES($1,$2,$3,$4,$5,$6) RETURNING ' + taskColumns,
            [taskId, site, actor, requestId, taskType, inputChars]
          );
        } else {
          created = await client.query(
            'INSERT INTO ai_tasks(id,site_id,actor_id,request_id,task_type,input_chars,idempotency_key,request_fingerprint) ' +
            'VALUES($1,$2,$3,$4,$5,$6,$7,$8) ' +
            'ON CONFLICT (site_id,actor_id,idempotency_key) ' +
            'WHERE actor_id IS NOT NULL AND idempotency_key IS NOT NULL DO NOTHING ' +
            'RETURNING ' + taskColumns,
            [taskId, site, actor, requestId, taskType, inputChars, idempotencyKey, requestFingerprint]
          );
        }

        if (!created.rows[0] && idempotencyKey !== null) {
          const existing = await client.query(
            'SELECT t.' + taskColumns.split(',').join(',t.') +
            ',t.request_fingerprint,q.task_id AS queue_task_id,q.attempts AS queue_attempts,' +
            'q.max_attempts AS queue_max_attempts,q.available_at AS queue_available_at,' +
            'q.created_at AS queue_created_at ' +
            'FROM ai_tasks t LEFT JOIN ai_task_queue q ON q.task_id=t.id ' +
            'WHERE t.site_id=$1 AND t.actor_id=$2 AND t.idempotency_key=$3 FOR UPDATE OF t',
            [site, actor, idempotencyKey]
          );
          const prior = existing.rows[0];
          if (!prior) {
            throw queueError('The idempotent AI task could not be resolved.', 'ERR_VIRGOSCORPIO_HUB_AI_QUEUE_CREATE_FAILED', 503);
          }
          if (prior.request_fingerprint !== requestFingerprint || prior.task_type !== taskType) {
            throw queueError('The idempotency key was already used for a different AI request.',
              'ERR_VIRGOSCORPIO_HUB_AI_IDEMPOTENCY_CONFLICT', 409);
          }
          return {
            task: {
              id: prior.id, siteId: prior.site_id, actorId: prior.actor_id,
              requestId: prior.request_id, taskType: prior.task_type, status: prior.status,
              provider: prior.provider, model: prior.model, inputChars: prior.input_chars,
              outputChars: prior.output_chars, latencyMs: prior.latency_ms,
              errorCode: prior.error_code, version: prior.task_version,
              createdAt: prior.created_at, startedAt: prior.started_at,
              completedAt: prior.completed_at, updatedAt: prior.updated_at
            },
            queue: prior.queue_task_id ? {
              taskId: prior.queue_task_id, attempts: prior.queue_attempts,
              maxAttempts: prior.queue_max_attempts, availableAt: prior.queue_available_at,
              createdAt: prior.queue_created_at
            } : null,
            idempotentReplay: true
          };
        }

        if (!created.rows[0]) {
          throw queueError('AI task metadata could not be created.', 'ERR_VIRGOSCORPIO_HUB_AI_QUEUE_CREATE_FAILED', 503);
        }

        const queued = await client.query(
          'INSERT INTO ai_task_queue(task_id,payload_nonce,payload_ciphertext,payload_tag,payload_key_id,max_attempts,available_at) ' +
          'VALUES($1,$2,$3,$4,$5,$6,COALESCE($7::timestamptz,now())) ' +
          'RETURNING task_id,attempts,max_attempts,available_at,created_at',
          [taskId, sealed.nonce, sealed.ciphertext, sealed.tag, sealed.keyId, attempts, availableAt]
        );
        if (!queued.rows[0]) {
          throw queueError('AI task payload could not be queued.', 'ERR_VIRGOSCORPIO_HUB_AI_QUEUE_ENQUEUE_FAILED', 503);
        }

        const task = created.rows[0];
        const queue = queued.rows[0];
        return {
          task: {
            id: task.id, siteId: task.site_id, actorId: task.actor_id,
            requestId: task.request_id, taskType: task.task_type, status: task.status,
            provider: task.provider, model: task.model, inputChars: task.input_chars,
            outputChars: task.output_chars, latencyMs: task.latency_ms,
            errorCode: task.error_code, version: task.task_version,
            createdAt: task.created_at, startedAt: task.started_at,
            completedAt: task.completed_at, updatedAt: task.updated_at
          },
          queue: {
            taskId: queue.task_id, attempts: queue.attempts,
            maxAttempts: queue.max_attempts, availableAt: queue.available_at,
            createdAt: queue.created_at
          },
          idempotentReplay: false
        };
      };
      return queryable ? execute(queryable) : withTransaction(pool, execute);
    },

    async enqueue({ taskId, siteId, payload, maxAttempts = 5, availableAt = null }) {
      const id = requireUuid(taskId, 'taskId');
      const site = requireUuid(siteId, 'siteId');
      const attempts = requireInteger(maxAttempts, 'maxAttempts', 1, 20);
      if (availableAt !== null && (typeof availableAt !== 'string' || !Number.isFinite(Date.parse(availableAt)))) {
        throw queueError('availableAt must be a valid timestamp or null.', 'ERR_VIRGOSCORPIO_HUB_AI_QUEUE_INVALID');
      }
      const sealed = cipher.seal({ taskId: id, siteId: site, purpose: 'input', value: payload });
      const result = await pool.query(
        'INSERT INTO ai_task_queue(task_id,payload_nonce,payload_ciphertext,payload_tag,payload_key_id,max_attempts,available_at) ' +
        "SELECT t.id,$3,$4,$5,$6,$7,COALESCE($8::timestamptz,now()) FROM ai_tasks t " +
        "WHERE t.id=$1 AND t.site_id=$2 AND t.status='queued' " +
        'RETURNING task_id,attempts,max_attempts,available_at,created_at',
        [id, site, sealed.nonce, sealed.ciphertext, sealed.tag, sealed.keyId, attempts, availableAt]
      );
      if (!result.rows[0]) {
        throw queueError('The metadata task does not exist in the selected site or is not queueable.',
          'ERR_VIRGOSCORPIO_HUB_AI_QUEUE_TASK_NOT_QUEUEABLE', 409);
      }
      const row = result.rows[0];
      return { taskId: row.task_id, attempts: row.attempts, maxAttempts: row.max_attempts,
        availableAt: row.available_at, createdAt: row.created_at };
    },

    async claimBatch({ workerId, batchSize = 5, leaseMs = 30_000 } = {}) {
      if (typeof workerId !== 'string' || !/^[A-Za-z0-9._:-]{1,100}$/.test(workerId)) {
        throw queueError('workerId must be a safe 1-100 character identifier.', 'ERR_VIRGOSCORPIO_HUB_AI_QUEUE_INVALID');
      }
      requireInteger(batchSize, 'batchSize', 1, 50);
      requireInteger(leaseMs, 'leaseMs', 1, 300_000);
      const sql = [
        // The shared transaction advisory lock serializes claims with operator changes.
        'WITH control_lock AS MATERIALIZED (',
        '  SELECT pg_advisory_xact_lock_shared(' + CONTROL_LOCK_KEY_A + ', ' + CONTROL_LOCK_KEY_B + ')',
        '), control AS MATERIALIZED (',
        '  SELECT c.paused FROM public.ai_task_worker_control c CROSS JOIN control_lock',
        '  WHERE c.control_id=1',
        '), candidates AS (',
        '  SELECT q.task_id FROM ai_task_queue q JOIN ai_tasks t ON t.id=q.task_id',
        "  WHERE (SELECT paused FROM control) = false",
        "    AND t.status IN ('queued','running') AND q.payload_ciphertext IS NOT NULL",
        '    AND q.attempts < q.max_attempts AND q.available_at <= now()',
        '    AND q.execution_started_at IS NULL',
        '    AND (q.claim_token IS NULL OR q.lease_expires_at <= now())',
        '  ORDER BY q.available_at,q.created_at,q.task_id',
        '  LIMIT $1 FOR UPDATE OF q,t SKIP LOCKED',
        '), claimed AS (',
        '  UPDATE ai_task_queue q SET locked_by=$2,claim_token=gen_random_uuid(),',
        "    lease_expires_at=now()+($3::text || ' milliseconds')::interval,",
        '    attempts=q.attempts+1,execution_started_at=NULL,updated_at=now()',
        '  FROM candidates c WHERE q.task_id=c.task_id',
        '  RETURNING q.task_id,q.payload_nonce,q.payload_ciphertext,q.payload_tag,q.payload_key_id,',
        '    q.attempts,q.max_attempts,q.claim_token,q.lease_expires_at',
        '), started AS (',
        "  UPDATE ai_tasks t SET status='running',started_at=COALESCE(t.started_at,now()),",
        '    updated_at=now(),task_version=t.task_version+1',
        "  FROM claimed c WHERE t.id=c.task_id AND t.status IN ('queued','running')",
        '  RETURNING t.id,t.site_id,t.actor_id,t.request_id,t.task_type,t.status,',
        '    t.provider,t.model,t.input_chars,t.task_version,t.created_at,t.started_at',
        ')',
        'SELECT s.id AS task_id,s.site_id,s.actor_id,s.request_id,s.task_type,s.status,',
        '  s.provider,s.model,s.input_chars,s.task_version,s.created_at,s.started_at,',
        '  c.payload_nonce,c.payload_ciphertext,c.payload_tag,c.payload_key_id,c.attempts,c.max_attempts,',
        '  c.claim_token,c.lease_expires_at FROM claimed c JOIN started s ON s.id=c.task_id',
        'ORDER BY c.lease_expires_at,c.task_id'
      ].join('\n');
      const result = await pool.query(sql, [batchSize, workerId, leaseMs]);
      return result.rows.map(row => ({
        task: {
          id: row.task_id, siteId: row.site_id, actorId: row.actor_id,
          requestId: row.request_id, taskType: row.task_type, status: row.status,
          provider: row.provider, model: row.model, inputChars: row.input_chars,
          version: row.task_version, createdAt: row.created_at, startedAt: row.started_at
        },
        payload: openPayload(row, 'input'),
        workerId, claimToken: row.claim_token, leaseExpiresAt: row.lease_expires_at,
        attempt: row.attempts, maxAttempts: row.max_attempts
      }));
    },

    async renewLease({ taskId, workerId, claimToken, leaseMs = 30_000 }) {
      const id = requireUuid(taskId, 'taskId');
      requireUuid(claimToken, 'claimToken');
      requireInteger(leaseMs, 'leaseMs', 1, 300_000);
      if (typeof workerId !== 'string' || !/^[A-Za-z0-9._:-]{1,100}$/.test(workerId)) {
        throw queueError('workerId must be a safe 1-100 character identifier.', 'ERR_VIRGOSCORPIO_HUB_AI_QUEUE_INVALID');
      }
      const result = await pool.query(
        "UPDATE ai_task_queue q SET lease_expires_at=now()+($4::text || ' milliseconds')::interval,updated_at=now() " +
        "FROM ai_tasks t WHERE q.task_id=$1 AND t.id=q.task_id AND t.status='running' " +
        'AND q.locked_by=$2 AND q.claim_token=$3 AND q.lease_expires_at > now() RETURNING q.task_id',
        [id, workerId, claimToken, leaseMs]
      );
      return Boolean(result.rowCount);
    },

    async startClaim({ taskId, siteId, workerId, claimToken, provider, model, queryable = null }) {
      const id = requireUuid(taskId, 'taskId');
      const site = requireUuid(siteId, 'siteId');
      requireUuid(claimToken, 'claimToken');
      if (typeof workerId !== 'string' || !/^[A-Za-z0-9._:-]{1,100}$/.test(workerId) ||
          typeof provider !== 'string' || provider.length < 1 || provider.length > 80 ||
          typeof model !== 'string' || model.length < 1 || model.length > 180) {
        throw queueError('workerId, provider and model must be valid bounded strings.', 'ERR_VIRGOSCORPIO_HUB_AI_QUEUE_INVALID');
      }
      if (queryable !== null && typeof queryable?.query !== 'function') {
        throw queueError('queryable must expose query().', 'ERR_VIRGOSCORPIO_HUB_AI_QUEUE_INVALID');
      }
      const bind = async client => {
        const locked = await client.query(
          'SELECT t.status,t.provider,t.model FROM ai_task_queue q JOIN ai_tasks t ON t.id=q.task_id ' +
          'WHERE q.task_id=$1 AND t.site_id=$2 AND q.locked_by=$3 AND q.claim_token=$4 ' +
          'AND q.lease_expires_at > now() FOR UPDATE OF q',
          [id, site, workerId, claimToken]
        );
        const current = locked.rows[0];
        if (!current) throw leaseLost();
        if (current.status !== 'running' ||
            (current.provider && current.provider !== provider) ||
            (current.model && current.model !== model)) {
          throw queueError('The active AI task provider does not match the current lease selection.',
            'ERR_VIRGOSCORPIO_HUB_AI_QUEUE_PROVIDER_CONFLICT', 409);
        }
        const result = await client.query(
          "UPDATE ai_tasks SET provider=COALESCE(provider,$3),model=COALESCE(model,$4),updated_at=now()," +
          "task_version=task_version+1 WHERE id=$1 AND site_id=$2 AND status='running' RETURNING id",
          [id, site, provider, model]
        );
        if (!result.rows[0]) throw leaseLost();
        return { taskId: id, status: 'running', provider, model };
      };
      return queryable ? bind(queryable) : withTransaction(pool, bind);
    },

    async markClaimExecuting({ taskId, siteId, workerId, claimToken, queryable = null }) {
      const id = requireUuid(taskId, 'taskId');
      const site = requireUuid(siteId, 'siteId');
      requireUuid(claimToken, 'claimToken');
      if (typeof workerId !== 'string' || !/^[A-Za-z0-9._:-]{1,100}$/.test(workerId)) {
        throw queueError('workerId must be a safe 1-100 character identifier.', 'ERR_VIRGOSCORPIO_HUB_AI_QUEUE_INVALID');
      }
      if (queryable !== null && typeof queryable?.query !== 'function') {
        throw queueError('queryable must expose query().', 'ERR_VIRGOSCORPIO_HUB_AI_QUEUE_INVALID');
      }
      const mark = async client => {
        const locked = await client.query(
          'SELECT t.status FROM ai_task_queue q JOIN ai_tasks t ON t.id=q.task_id ' +
          'WHERE q.task_id=$1 AND t.site_id=$2 AND q.locked_by=$3 AND q.claim_token=$4 ' +
          'AND q.lease_expires_at > now() FOR UPDATE OF q,t',
          [id, site, workerId, claimToken]
        );
        if (locked.rows[0]?.status !== 'running') return false;
        const result = await client.query(
          'UPDATE ai_task_queue SET execution_started_at=COALESCE(execution_started_at,now()),updated_at=now() ' +
          'WHERE task_id=$1 AND locked_by=$2 AND claim_token=$3 AND lease_expires_at > now() RETURNING task_id',
          [id, workerId, claimToken]
        );
        return Boolean(result.rowCount);
      };
      return queryable ? mark(queryable) : withTransaction(pool, mark);
    },

    async completeClaim({ taskId, siteId, workerId, claimToken, result: output, latencyMs = 0 }) {
      const id = requireUuid(taskId, 'taskId');
      const site = requireUuid(siteId, 'siteId');
      requireUuid(claimToken, 'claimToken');
      requireInteger(latencyMs, 'latencyMs', 0, MAX_POSTGRES_INTEGER);
      if (typeof workerId !== 'string' || !/^[A-Za-z0-9._:-]{1,100}$/.test(workerId)) {
        throw queueError('workerId must be a safe 1-100 character identifier.', 'ERR_VIRGOSCORPIO_HUB_AI_QUEUE_INVALID');
      }
      let serialized;
      try { serialized = JSON.stringify(output); }
      catch { throw queueError('AI task result must be JSON-serializable.', 'ERR_VIRGOSCORPIO_HUB_AI_QUEUE_INVALID'); }
      if (typeof serialized !== 'string') throw queueError('AI task result must be JSON-serializable.', 'ERR_VIRGOSCORPIO_HUB_AI_QUEUE_INVALID');
      const sealed = cipher.seal({ taskId: id, siteId: site, purpose: 'result', value: output });

      return withTransaction(pool, async client => {
        const locked = await client.query(
          "SELECT q.task_id FROM ai_task_queue q JOIN ai_tasks t ON t.id=q.task_id " +
          "WHERE q.task_id=$1 AND t.site_id=$2 AND t.status='running' " +
          'AND q.locked_by=$3 AND q.claim_token=$4 AND q.lease_expires_at > now() FOR UPDATE OF q',
          [id, site, workerId, claimToken]
        );
        if (!locked.rows[0]) throw leaseLost();
        const task = await client.query(
          "UPDATE ai_tasks SET status='succeeded',output_chars=$3,latency_ms=$4,error_code=NULL," +
          'completed_at=now(),updated_at=now(),task_version=task_version+1 ' +
          "WHERE id=$1 AND site_id=$2 AND status='running' RETURNING id",
          [id, site, serialized.length, latencyMs]
        );
        if (!task.rows[0]) throw leaseLost();
        await client.query(
          'UPDATE ai_task_queue SET payload_nonce=NULL,payload_ciphertext=NULL,payload_tag=NULL,payload_key_id=NULL,' +
          'result_nonce=$4,result_ciphertext=$5,result_tag=$6,result_key_id=$7,locked_by=NULL,claim_token=NULL,' +
          'lease_expires_at=NULL,last_error_code=NULL,updated_at=now() ' +
          'WHERE task_id=$1 AND locked_by=$2 AND claim_token=$3',
          [id, workerId, claimToken, sealed.nonce, sealed.ciphertext, sealed.tag, sealed.keyId]
        );
        return { taskId: id, status: 'succeeded', outputChars: serialized.length, latencyMs };
      });
    },

    async failClaim({ taskId, siteId, workerId, claimToken, errorCode, retryable = false, retryDelayMs = 1000, latencyMs = 0 }) {
      const id = requireUuid(taskId, 'taskId');
      const site = requireUuid(siteId, 'siteId');
      requireUuid(claimToken, 'claimToken');
      requireInteger(latencyMs, 'latencyMs', 0, MAX_POSTGRES_INTEGER);
      requireInteger(retryDelayMs, 'retryDelayMs', 0, 3_600_000);
      if (typeof workerId !== 'string' || !/^[A-Za-z0-9._:-]{1,100}$/.test(workerId)) {
        throw queueError('workerId must be a safe 1-100 character identifier.', 'ERR_VIRGOSCORPIO_HUB_AI_QUEUE_INVALID');
      }
      const code = safeErrorCode(errorCode);

      return withTransaction(pool, async client => {
        const locked = await client.query(
          "SELECT q.attempts,q.max_attempts FROM ai_task_queue q JOIN ai_tasks t ON t.id=q.task_id " +
          "WHERE q.task_id=$1 AND t.site_id=$2 AND t.status='running' " +
          'AND q.locked_by=$3 AND q.claim_token=$4 AND q.lease_expires_at > now() FOR UPDATE OF q',
          [id, site, workerId, claimToken]
        );
        const row = locked.rows[0];
        if (!row) throw leaseLost();
        const retry = retryable === true && row.attempts < row.max_attempts;
        if (retry) {
          await client.query(
            "UPDATE ai_tasks SET status='queued',started_at=NULL,provider=NULL,model=NULL,updated_at=now(),task_version=task_version+1 " +
            "WHERE id=$1 AND site_id=$2 AND status='running'",
            [id, site]
          );
          await client.query(
            "UPDATE ai_task_queue SET available_at=now()+($4::text || ' milliseconds')::interval," +
            'locked_by=NULL,claim_token=NULL,lease_expires_at=NULL,execution_started_at=NULL,last_error_code=$5,updated_at=now() ' +
            'WHERE task_id=$1 AND locked_by=$2 AND claim_token=$3',
            [id, workerId, claimToken, retryDelayMs, code]
          );
          return { taskId: id, retried: true, attempts: row.attempts, maxAttempts: row.max_attempts, errorCode: code };
        }

        const task = await client.query(
          "UPDATE ai_tasks SET status='failed',latency_ms=$3,error_code=$4," +
          'completed_at=now(),updated_at=now(),task_version=task_version+1 ' +
          "WHERE id=$1 AND site_id=$2 AND status='running' RETURNING id",
          [id, site, latencyMs, code]
        );
        if (!task.rows[0]) throw leaseLost();
        await client.query(
          'UPDATE ai_task_queue SET payload_nonce=NULL,payload_ciphertext=NULL,payload_tag=NULL,payload_key_id=NULL,' +
          'locked_by=NULL,claim_token=NULL,lease_expires_at=NULL,last_error_code=$4,updated_at=now() ' +
          'WHERE task_id=$1 AND locked_by=$2 AND claim_token=$3',
          [id, workerId, claimToken, code]
        );
        return { taskId: id, retried: false, attempts: row.attempts, maxAttempts: row.max_attempts, errorCode: code };
      });
    },

    async blockClaim({ taskId, siteId, workerId, claimToken, errorCode, latencyMs = 0 }) {
      const id = requireUuid(taskId, 'taskId');
      const site = requireUuid(siteId, 'siteId');
      requireUuid(claimToken, 'claimToken');
      requireInteger(latencyMs, 'latencyMs', 0, MAX_POSTGRES_INTEGER);
      if (typeof workerId !== 'string' || !/^[A-Za-z0-9._:-]{1,100}$/.test(workerId)) {
        throw queueError('workerId must be a safe 1-100 character identifier.', 'ERR_VIRGOSCORPIO_HUB_AI_QUEUE_INVALID');
      }
      const code = safeErrorCode(errorCode);

      return withTransaction(pool, async client => {
        const locked = await client.query(
          "SELECT q.attempts,q.max_attempts FROM ai_task_queue q JOIN ai_tasks t ON t.id=q.task_id " +
          "WHERE q.task_id=$1 AND t.site_id=$2 AND t.status='running' " +
          'AND q.locked_by=$3 AND q.claim_token=$4 AND q.lease_expires_at > now() FOR UPDATE OF q',
          [id, site, workerId, claimToken]
        );
        const row = locked.rows[0];
        if (!row) throw leaseLost();

        const task = await client.query(
          "UPDATE ai_tasks SET status='blocked',latency_ms=$3,error_code=$4," +
          'completed_at=now(),updated_at=now(),task_version=task_version+1 ' +
          "WHERE id=$1 AND site_id=$2 AND status='running' RETURNING id",
          [id, site, latencyMs, code]
        );
        if (!task.rows[0]) throw leaseLost();
        await client.query(
          'UPDATE ai_task_queue SET payload_nonce=NULL,payload_ciphertext=NULL,payload_tag=NULL,payload_key_id=NULL,' +
          'locked_by=NULL,claim_token=NULL,lease_expires_at=NULL,last_error_code=$4,updated_at=now() ' +
          'WHERE task_id=$1 AND locked_by=$2 AND claim_token=$3',
          [id, workerId, claimToken, code]
        );
        return {
          taskId: id, blocked: true, attempts: row.attempts,
          maxAttempts: row.max_attempts, errorCode: code
        };
      });
    },

    async cancelQueued({ taskId, siteId, actorId = null }) {
      const id = requireUuid(taskId, 'taskId');
      const site = requireUuid(siteId, 'siteId');
      if (actorId !== null) requireUuid(actorId, 'actorId');
      return withTransaction(pool, async client => {
        const cancelled = await client.query(
          "UPDATE ai_tasks t SET status='cancelled',error_code='ERR_VIRGOSCORPIO_HUB_AI_CANCELLED'," +
          'completed_at=now(),updated_at=now(),task_version=task_version+1 ' +
          'FROM ai_task_queue q WHERE t.id=q.task_id AND t.id=$1 AND t.site_id=$2 ' +
          "AND t.actor_id IS NOT DISTINCT FROM $3::uuid AND t.status='queued' AND q.claim_token IS NULL RETURNING t.id",
          [id, site, actorId]
        );
        if (!cancelled.rows[0]) return false;
        await client.query(
          'UPDATE ai_task_queue SET payload_nonce=NULL,payload_ciphertext=NULL,payload_tag=NULL,payload_key_id=NULL,updated_at=now() WHERE task_id=$1',
          [id]
        );
        return true;
      });
    },

    async cancelTask({ taskId, siteId, actorId = null, queryable = null }) {
      const id = requireUuid(taskId, 'taskId');
      const site = requireUuid(siteId, 'siteId');
      if (actorId !== null) requireUuid(actorId, 'actorId');
      if (queryable !== null && typeof queryable?.query !== 'function') {
        throw queueError('queryable must expose query().', 'ERR_VIRGOSCORPIO_HUB_AI_QUEUE_INVALID');
      }
      const cancel = async client => {
        const locked = await client.query(
          'SELECT t.status,q.execution_started_at FROM ai_tasks t JOIN ai_task_queue q ON q.task_id=t.id ' +
          'WHERE t.id=$1 AND t.site_id=$2 AND t.actor_id IS NOT DISTINCT FROM $3::uuid FOR UPDATE OF t,q',
          [id, site, actorId]
        );
        const current = locked.rows[0];
        if (!current) return null;
        const executionStarted = Boolean(current.execution_started_at);
        if (!['queued', 'running'].includes(current.status)) {
          return {
            taskId: id,
            status: current.status,
            cancelled: current.status === 'cancelled',
            executionStarted,
            abortRequested: false
          };
        }
        const updated = await client.query(
          "UPDATE ai_tasks SET status='cancelled',error_code='ERR_VIRGOSCORPIO_HUB_AI_CANCELLED'," +
          'completed_at=now(),updated_at=now(),task_version=task_version+1 ' +
          "WHERE id=$1 AND site_id=$2 AND actor_id IS NOT DISTINCT FROM $3::uuid AND status IN ('queued','running') RETURNING id",
          [id, site, actorId]
        );
        if (!updated.rows[0]) return null;
        await client.query(
          "UPDATE ai_task_queue SET payload_nonce=NULL,payload_ciphertext=NULL,payload_tag=NULL,payload_key_id=NULL," +
          'locked_by=NULL,claim_token=NULL,lease_expires_at=NULL,last_error_code=$2,updated_at=now() WHERE task_id=$1',
          [id, 'ERR_VIRGOSCORPIO_HUB_AI_CANCELLED']
        );
        if (executionStarted && budgetReservationsEnabled) {
          await client.query(
            "UPDATE ai_provider_budget_reservations SET status='quarantined',updated_at=now() " +
            "WHERE task_id=$1 AND status='reserved'",
            [id]
          );
        }
        return {
          taskId: id, status: 'cancelled', cancelled: true,
          executionStarted, abortRequested: current.status === 'running' && executionStarted
        };
      };
      return queryable ? cancel(queryable) : withTransaction(pool, cancel);
    },

    async reapAmbiguousLeases({ limit = 50 } = {}) {
      requireInteger(limit, 'limit', 1, 500);
      const sql = [
        // An expired lease after the execution fence may have dispatched a
        // billable provider request. Never make it eligible for another claim.
        'WITH control_lock AS MATERIALIZED (',
        ' SELECT pg_advisory_xact_lock_shared(' + CONTROL_LOCK_KEY_A + ', ' + CONTROL_LOCK_KEY_B + ')',
        '), control AS MATERIALIZED (',
        ' SELECT c.paused FROM public.ai_task_worker_control c CROSS JOIN control_lock WHERE c.control_id=1',
        '), expired AS (',
        ' SELECT q.task_id FROM ai_task_queue q JOIN ai_tasks t ON t.id=q.task_id',
        ' WHERE (SELECT paused FROM control) = false',
        "   AND t.status='running' AND q.claim_token IS NOT NULL",
        '   AND q.execution_started_at IS NOT NULL AND q.lease_expires_at <= now()',
        ' ORDER BY q.lease_expires_at,q.task_id LIMIT $1 FOR UPDATE OF q,t SKIP LOCKED',
        '), failed AS (',
        " UPDATE ai_tasks t SET status='failed',error_code='ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_OUTCOME_UNKNOWN',",
        ' completed_at=now(),updated_at=now(),task_version=t.task_version+1',
        " FROM expired e WHERE t.id=e.task_id AND t.status='running' RETURNING t.id",
        ...(budgetReservationsEnabled ? [
          '), quarantined AS (',
          " UPDATE ai_provider_budget_reservations r SET status='quarantined',updated_at=now()",
          " FROM failed f WHERE r.task_id=f.id AND r.status='reserved' RETURNING r.task_id",
          ')'
        ] : [')']),
        'UPDATE ai_task_queue q SET payload_nonce=NULL,payload_ciphertext=NULL,payload_tag=NULL,payload_key_id=NULL,',
        ' locked_by=NULL,claim_token=NULL,lease_expires_at=NULL,',
        " last_error_code='ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_OUTCOME_UNKNOWN',updated_at=now()",
        'FROM failed f WHERE q.task_id=f.id RETURNING q.task_id'
      ].join('\n');
      const result = await pool.query(sql, [limit]);
      return result.rowCount || 0;
    },
    async reapExhaustedLeases({ limit = 50 } = {}) {
      requireInteger(limit, 'limit', 1, 500);
      const sql = [
        // Keep exhausted-lease cleanup behind the same pause barrier as claims.
        'WITH control_lock AS MATERIALIZED (',
        ' SELECT pg_advisory_xact_lock_shared(' + CONTROL_LOCK_KEY_A + ', ' + CONTROL_LOCK_KEY_B + ')',
        '), control AS MATERIALIZED (',
        ' SELECT c.paused FROM public.ai_task_worker_control c CROSS JOIN control_lock WHERE c.control_id=1',
        '), expired AS (',
        ' SELECT q.task_id FROM ai_task_queue q JOIN ai_tasks t ON t.id=q.task_id',
        ' WHERE (SELECT paused FROM control) = false',
        "   AND t.status='running' AND q.claim_token IS NOT NULL",
        '   AND q.lease_expires_at <= now() AND q.attempts >= q.max_attempts',
        '   AND q.execution_started_at IS NULL',
        ' ORDER BY q.lease_expires_at,q.task_id LIMIT $1 FOR UPDATE OF q SKIP LOCKED',
        '), failed AS (',
        " UPDATE ai_tasks t SET status='failed',error_code='ERR_VIRGOSCORPIO_HUB_AI_QUEUE_ATTEMPTS_EXHAUSTED',",
        ' completed_at=now(),updated_at=now(),task_version=t.task_version+1',
        ' FROM expired e WHERE t.id=e.task_id AND t.status=\'running\' RETURNING t.id',
        ')',
        'UPDATE ai_task_queue q SET payload_nonce=NULL,payload_ciphertext=NULL,payload_tag=NULL,payload_key_id=NULL,',
        ' locked_by=NULL,claim_token=NULL,lease_expires_at=NULL,',
        " last_error_code='ERR_VIRGOSCORPIO_HUB_AI_QUEUE_ATTEMPTS_EXHAUSTED',updated_at=now()",
        'FROM failed f WHERE q.task_id=f.id RETURNING q.task_id'
      ].join('\n');
      const result = await pool.query(sql, [limit]);
      return result.rowCount || 0;
    },

    /**
     * Re-encrypt stored input/result envelopes with the active key in bounded,
     * row-locked batches. Old keys remain required until all rows are rotated.
     * Returns counts only; plaintext never leaves this process.
     */
    async rotateEncryptionKeys({ limit = 50 } = {}) {
      requireInteger(limit, 'limit', 1, 500);
      return withTransaction(pool, async client => {
        const selected = await client.query(
          'SELECT q.task_id,t.site_id,q.payload_nonce,q.payload_ciphertext,q.payload_tag,q.payload_key_id,' +
          'q.result_nonce,q.result_ciphertext,q.result_tag,q.result_key_id ' +
          'FROM ai_task_queue q JOIN ai_tasks t ON t.id=q.task_id ' +
          'WHERE (q.payload_ciphertext IS NOT NULL AND (q.payload_key_id IS NULL OR q.payload_key_id<>$1)) ' +
          'OR (q.result_ciphertext IS NOT NULL AND (q.result_key_id IS NULL OR q.result_key_id<>$1)) ' +
          'ORDER BY q.updated_at,q.task_id LIMIT $2 FOR UPDATE OF q SKIP LOCKED',
          [cipher.encryptionKeyId, limit]
        );
        let rotated = 0;
        for (const row of selected.rows) {
          const updates = {};
          if (row.payload_ciphertext) {
            const value = openPayload(row, 'input');
            updates.payload = cipher.seal({ taskId: row.task_id, siteId: row.site_id, purpose: 'input', value });
          }
          if (row.result_ciphertext) {
            const value = openPayload(row, 'result');
            updates.result = cipher.seal({ taskId: row.task_id, siteId: row.site_id, purpose: 'result', value });
          }
          await client.query(
            'UPDATE ai_task_queue SET ' +
            'payload_nonce=COALESCE($2,payload_nonce),payload_ciphertext=COALESCE($3,payload_ciphertext),' +
            'payload_tag=COALESCE($4,payload_tag),payload_key_id=CASE WHEN $2 IS NULL THEN payload_key_id ELSE $5 END,' +
            'result_nonce=COALESCE($6,result_nonce),result_ciphertext=COALESCE($7,result_ciphertext),' +
            'result_tag=COALESCE($8,result_tag),result_key_id=CASE WHEN $6 IS NULL THEN result_key_id ELSE $9 END,' +
            'updated_at=now() WHERE task_id=$1',
            [row.task_id, updates.payload?.nonce || null, updates.payload?.ciphertext || null,
              updates.payload?.tag || null, updates.payload?.keyId || null, updates.result?.nonce || null,
              updates.result?.ciphertext || null, updates.result?.tag || null, updates.result?.keyId || null]
          );
          rotated += 1;
        }
        return { scanned: selected.rows.length, rotated, activeKeyId: cipher.encryptionKeyId };
      });
    },
    async getResult({ taskId, siteId, actorId = null, queryable = pool }) {
      const id = requireUuid(taskId, 'taskId');
      const site = requireUuid(siteId, 'siteId');
      if (actorId !== null) requireUuid(actorId, 'actorId');
      const result = await queryable.query(
        "SELECT t.id AS task_id,t.site_id,q.result_nonce,q.result_ciphertext,q.result_tag,q.result_key_id," +
        't.output_chars,t.completed_at FROM ai_tasks t JOIN ai_task_queue q ON q.task_id=t.id ' +
        "WHERE t.id=$1 AND t.site_id=$2 AND t.actor_id IS NOT DISTINCT FROM $3::uuid " +
        "AND t.status='succeeded' AND q.result_ciphertext IS NOT NULL",
        [id, site, actorId]
      );
      const row = result.rows[0];
      if (!row) return null;
      return { result: openPayload(row, 'result'), outputChars: row.output_chars, completedAt: row.completed_at };
    }
  });
}

module.exports = { createAITaskQueueStore };
