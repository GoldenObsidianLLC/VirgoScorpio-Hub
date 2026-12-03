'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  validateCollaborationOperation,
  transformCollaborationOperation,
  applyCollaborationOperation
} = require('../packages/collaboration/src');
const { createPostgresStore } = require('../packages/db/src/postgres-store');

function fixture() {
  return {
    schemaVersion: 1,
    documentId: 'page-test',
    type: 'page',
    title: 'Test Page',
    children: [{
      id: 'section-1',
      type: 'section',
      props: {},
      children: [
        { id: 'heading-1', type: 'widget.heading', props: { text: 'Hello', level: 1 }, children: [] },
        { id: 'text-1', type: 'widget.text', props: { text: 'abcdef' }, children: [] },
        { id: 'button-1', type: 'widget.button', props: { text: 'Explore', url: '/explore' }, children: [] },
        { id: 'quote-1', type: 'widget.quote', props: { text: 'A quote', cite: 'Editor' }, children: [] }
      ]
    }]
  };
}

function op(type, payload, overrides = {}) {
  return {
    schemaVersion: 1,
    opId: '11111111-1111-4111-8111-111111111111',
    clientId: 'editor-a',
    baseSequence: 0,
    type,
    payload,
    ...overrides
  };
}

test('validates collaboration envelopes and rejects malformed or oversized inputs', () => {
  const valid = op('document.set_title', { title: 'Updated title' });
  assert.deepEqual(validateCollaborationOperation(valid), { valid: true, errors: [] });
  assert.equal(validateCollaborationOperation({ ...valid, opId: 'not-a-uuid' }).valid, false);
  assert.equal(validateCollaborationOperation({ ...valid, clientId: 'x'.repeat(200) }).valid, false);
  assert.equal(validateCollaborationOperation({ ...valid, baseSequence: -1 }).valid, false);
  assert.equal(validateCollaborationOperation({ ...valid, type: 'document.patch' }).valid, false);
  assert.equal(validateCollaborationOperation({ ...valid, payload: { title: 'x'.repeat(181) } }).valid, false);
});

test('applies title and approved property changes without mutating the input tree', () => {
  const source = fixture();
  const titled = applyCollaborationOperation(source, op('document.set_title', { title: 'New title' }));
  assert.equal(titled.document.title, 'New title');
  assert.equal(source.title, 'Test Page');
  const changed = applyCollaborationOperation(titled.document, op('node.set_prop', {
    nodeId: 'heading-1', key: 'level', value: 2
  }));
  assert.equal(changed.document.children[0].children[0].props.level, 2);
  assert.equal(changed.changed, true);
});

test('inserts, moves, and deletes nodes using stable sibling and parent IDs', () => {
  const source = fixture();
  const inserted = applyCollaborationOperation(source, op('node.insert', {
    parentId: 'section-1',
    afterNodeId: 'heading-1',
    node: { id: 'new-text', type: 'widget.text', props: { text: 'New' }, children: [] }
  }));
  assert.deepEqual(inserted.document.children[0].children.map(node => node.id), [
    'heading-1', 'new-text', 'text-1', 'button-1', 'quote-1'
  ]);
  const moved = applyCollaborationOperation(inserted.document, op('node.move', {
    nodeId: 'button-1', parentId: 'section-1', afterNodeId: 'new-text'
  }));
  assert.deepEqual(moved.document.children[0].children.map(node => node.id), [
    'heading-1', 'new-text', 'button-1', 'text-1', 'quote-1'
  ]);
  const deleted = applyCollaborationOperation(moved.document, op('node.delete', { nodeId: 'new-text' }));
  assert.equal(deleted.document.children[0].children.some(node => node.id === 'new-text'), false);
});

test('rejects moves into descendants and node edits after the target was deleted', () => {
  const source = fixture();
  assert.throws(
    () => applyCollaborationOperation(source, op('node.move', {
      nodeId: 'section-1', parentId: 'section-1', afterNodeId: null
    })),
    error => error.code === 'ERR_VIRGOSCORPIO_HUB_OT_CYCLE'
  );
  const deleted = applyCollaborationOperation(source, op('node.delete', { nodeId: 'heading-1' }));
  assert.throws(
    () => applyCollaborationOperation(deleted.document, op('node.set_prop', {
      nodeId: 'heading-1', key: 'text', value: 'Late edit'
    })),
    error => error.code === 'ERR_VIRGOSCORPIO_HUB_OT_TARGET_DELETED'
  );
});

test('transforms concurrent inserts at the same stable anchor in accepted sequence order', () => {
  const first = op('node.insert', {
    parentId: 'section-1', afterNodeId: 'heading-1',
    node: { id: 'insert-a', type: 'widget.text', props: { text: 'A' }, children: [] }
  }, { opId: '11111111-1111-4111-8111-111111111111' });
  const second = op('node.insert', {
    parentId: 'section-1', afterNodeId: 'heading-1',
    node: { id: 'insert-b', type: 'widget.text', props: { text: 'B' }, children: [] }
  }, { opId: '22222222-2222-4222-8222-222222222222', clientId: 'editor-b' });
  const transformed = transformCollaborationOperation(second, [{ sequence: 1, operation: first, appliedOperation: first }]);
  assert.equal(transformed.payload.afterNodeId, 'insert-a');
});

test('allows independent property edits and deterministically keeps the later same-key write', () => {
  const level = op('node.set_prop', { nodeId: 'heading-1', key: 'level', value: 2 });
  const text = op('node.set_prop', { nodeId: 'heading-1', key: 'text', value: 'Latest text' }, {
    opId: '22222222-2222-4222-8222-222222222222', clientId: 'editor-b'
  });
  const transformed = transformCollaborationOperation(text, [{ sequence: 1, operation: level }]);
  assert.equal(transformed.payload.key, 'text');
  const first = applyCollaborationOperation(fixture(), level);
  const second = applyCollaborationOperation(first.document, text);
  assert.equal(second.document.children[0].children[0].props.level, 2);
  assert.equal(second.document.children[0].children[0].props.text, 'Latest text');
});

test('transforms same-offset text inserts in accepted sequence order using code-point offsets', () => {
  const first = op('text.insert', { nodeId: 'text-1', key: 'text', offset: 2, text: '😀' });
  const second = op('text.insert', { nodeId: 'text-1', key: 'text', offset: 2, text: 'B' }, {
    opId: '22222222-2222-4222-8222-222222222222', clientId: 'editor-b'
  });
  const transformed = transformCollaborationOperation(second, [{ sequence: 1, operation: first }]);
  assert.equal(transformed.payload.offset, 3);
  const result = applyCollaborationOperation(fixture(), first);
  const next = applyCollaborationOperation(result.document, transformed);
  assert.equal(next.document.children[0].children[1].props.text, 'ab😀Bcdef');
});

test('maps text deletions through prior deletes and preserves Unicode code points', () => {
  const previous = op('text.delete', { nodeId: 'text-1', key: 'text', offset: 1, length: 2 });
  const stale = op('text.delete', { nodeId: 'text-1', key: 'text', offset: 3, length: 2 }, {
    opId: '22222222-2222-4222-8222-222222222222', clientId: 'editor-b'
  });
  const transformed = transformCollaborationOperation(stale, [{ sequence: 1, operation: previous }]);
  assert.deepEqual({ offset: transformed.payload.offset, length: transformed.payload.length }, { offset: 1, length: 2 });

  const unicode = fixture();
  unicode.children[0].children[1].props.text = 'A😀BC';
  const result = applyCollaborationOperation(unicode, op('text.delete', {
    nodeId: 'text-1', key: 'text', offset: 1, length: 1
  }));
  assert.equal(result.document.children[0].children[1].props.text, 'ABC');
});

test('rejects overlapping concurrent text insertions inside a stale delete range', () => {
  const inserted = op('text.insert', { nodeId: 'text-1', key: 'text', offset: 3, text: 'X' });
  const staleDelete = op('text.delete', { nodeId: 'text-1', key: 'text', offset: 1, length: 4 }, {
    opId: '22222222-2222-4222-8222-222222222222', clientId: 'editor-b'
  });
  assert.throws(
    () => transformCollaborationOperation(staleDelete, [{ sequence: 1, operation: inserted }]),
    error => error.code === 'ERR_VIRGOSCORPIO_HUB_OT_CONFLICT'
  );
});

test('rejects missing or non-sibling anchors and invalid final documents', () => {
  assert.throws(
    () => applyCollaborationOperation(fixture(), op('node.insert', {
      parentId: 'section-1', afterNodeId: 'missing-node',
      node: { id: 'new-node', type: 'widget.text', props: { text: 'X' }, children: [] }
    })),
    error => error.code === 'ERR_VIRGOSCORPIO_HUB_OT_CONFLICT'
  );
  assert.throws(
    () => applyCollaborationOperation(fixture(), op('node.set_prop', {
      nodeId: 'button-1', key: 'url', value: 'javascript:alert(1)'
    })),
    error => error.code === 'ERR_VIRGOSCORPIO_HUB_INVALID_DOCUMENT'
  );
});

test('PostgreSQL store rejects malformed collaboration envelopes before acquiring a client', async () => {
  let acquired = false;
  const store = createPostgresStore({
    pool: { async connect() { acquired = true; throw new Error('connection should not be acquired'); } }
  });
  const valid = op('document.set_title', { title: 'Valid title' });
  const missing = { ...valid }; delete missing.baseSequence;
  const invalidOperations = [
    { label: 'invalid payload', operation: op('document.set_title', { title: '' }) },
    { label: 'extra envelope key', operation: { ...valid, unexpected: true } },
    { label: 'missing envelope key', operation: missing }
  ];
  for (const { label, operation } of invalidOperations) {
    await assert.rejects(store.applyCollaborationOperation({
      siteId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      contentId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      actorId: null, operation
    }), error => error.code === 'ERR_VIRGOSCORPIO_HUB_INVALID_COLLABORATION_OPERATION', label);
    assert.equal(acquired, false, label + ' must fail before acquiring a PostgreSQL client');
  }
});

test('rejects collaboration payload values that cannot round-trip through JSON', () => {
  const undefinedValue = op('node.set_prop', {
    nodeId: 'heading-1', key: 'text', value: undefined
  });
  const bigintValue = op('node.set_prop', {
    nodeId: 'heading-1', key: 'text', value: 1n
  });
  assert.equal(validateCollaborationOperation(undefinedValue).valid, false);
  assert.equal(validateCollaborationOperation(bigintValue).valid, false);
});

test('rejects extra and missing collaboration envelope keys', () => {
  const valid = op('document.set_title', { title: 'Valid Title' });
  assert.deepEqual(validateCollaborationOperation(valid), { valid: true, errors: [] });
  for (const key of Object.keys(valid)) {
    const candidate = { ...valid }; delete candidate[key];
    const result = validateCollaborationOperation(candidate);
    assert.equal(result.valid, false, 'missing envelope key ' + key);
    assert.ok(result.errors.some(error => error.includes('exactly the supported envelope keys')));
  }
  for (const extraKeys of [{ extraKey: 'malicious' }, { extra1: 'a', extra2: 'b' }]) {
    const result = validateCollaborationOperation({ ...valid, ...extraKeys });
    assert.equal(result.valid, false);
    assert.ok(result.errors.some(error => error.includes('exactly the supported envelope keys')));
  }
});

test('requires exact payload keys for every supported collaboration operation', () => {
  const cases = [
    { type: 'document.set_title', payload: { title: 'Valid title' } },
    { type: 'node.insert', payload: { node: { id: 'new-node', type: 'widget.text', props: { text: 'X' }, children: [] }, parentId: 'section-1', afterNodeId: null } },
    { type: 'node.delete', payload: { nodeId: 'heading-1' } },
    { type: 'node.move', payload: { nodeId: 'heading-1', parentId: 'section-1', afterNodeId: null } },
    { type: 'node.set_prop', payload: { nodeId: 'heading-1', key: 'text', value: 'New text' } },
    { type: 'text.insert', payload: { nodeId: 'text-1', key: 'text', offset: 0, text: 'Hello' } },
    { type: 'text.delete', payload: { nodeId: 'text-1', key: 'text', offset: 0, length: 1 } }
  ];
  for (const { type, payload } of cases) {
    const validOperation = op(type, payload);
    assert.deepEqual(validateCollaborationOperation(validOperation), { valid: true, errors: [] }, type + ' valid fixture');
    assert.equal(validateCollaborationOperation(op(type, { ...payload, unexpected: true })).valid, false, type + ' extra key');
    for (const key of Object.keys(payload)) {
      const missingPayloadKey = { ...payload }; delete missingPayloadKey[key];
      assert.equal(validateCollaborationOperation(op(type, missingPayloadKey)).valid, false, type + ' missing ' + key);
    }
  }
});

test('transformed collaboration operations retain the exact version-1 envelope', () => {
  const valid = op('document.set_title', { title: 'Test Title' });
  const transformed = transformCollaborationOperation(valid, []);
  const expectedKeys = ['schemaVersion', 'opId', 'clientId', 'baseSequence', 'type', 'payload'];
  assert.deepEqual(Object.keys(transformed).sort(), [...expectedKeys].sort());
  assert.deepEqual(validateCollaborationOperation(transformed), { valid: true, errors: [] });
});


function collaborationAppendQueryRecorder({ contentId, siteId, body = fixture() }) {
  const calls = [];
  const queryable = {
    async query(sql, params = []) {
      const statement = String(sql);
      calls.push({ statement, params });
      if (statement.includes('FROM content_items') && statement.includes('FOR UPDATE')) {
        return {
          rows: [{
            id: contentId,
            site_id: siteId,
            title: body.title,
            slug: 'test-page',
            locale: 'en',
            content_type: 'page',
            status: 'draft',
            body,
            version: 1,
            lock_version: 1,
            published_snapshot: null
          }]
        };
      }
      if (statement.includes('SELECT sequence,oldest_replay_sequence FROM content_collaboration_documents')) {
        return { rows: [{ sequence: '0', oldest_replay_sequence: '0' }] };
      }
      if (statement.includes('SELECT operation_hash,result,actor_id,client_id')) return { rows: [] };
      if (statement.includes('SELECT sequence,original_operation,applied_operation')) return { rows: [] };
      if (statement.includes('UPDATE content_items')) {
        return {
          rows: [{
            id: contentId,
            site_id: siteId,
            title: params[2],
            slug: 'test-page',
            locale: 'en',
            content_type: 'page',
            status: 'draft',
            version: params[4],
            lock_version: 2,
            body: JSON.parse(params[3]),
            published_version: null,
            updated_at: new Date()
          }]
        };
      }
      return { rows: [], rowCount: 1 };
    }
  };
  return { calls, queryable };
}

test('PostgreSQL collaboration append joins a caller-owned transaction queryable without nesting transaction control', async () => {
  const siteId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const contentId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const actorId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const { calls, queryable } = collaborationAppendQueryRecorder({ siteId, contentId });
  const pool = {
    async connect() {
      throw new Error('caller-supplied queryable must prevent a nested pool connection');
    }
  };
  const store = createPostgresStore({ pool });
  const result = await store.applyCollaborationOperation({
    siteId,
    contentId,
    actorId,
    operation: op('document.set_title', { title: 'Caller transaction title' }),
    queryable
  });
  assert.equal(result.sequence, 1);
  assert.equal(result.duplicate, false);
  assert.equal(result.operation.payload.title, 'Caller transaction title');
  assert.ok(calls.some(call => call.statement.includes('FROM content_items') && call.statement.includes('FOR UPDATE')));
  assert.ok(calls.some(call => call.statement.includes('INSERT INTO content_collaboration_operations')));
  assert.ok(calls.some(call => call.statement.includes('INSERT INTO content_collaboration_operation_keys')));
  assert.equal(
    calls.some(call => /^(BEGIN|COMMIT|ROLLBACK)\\b/i.test(call.statement.trim())),
    false,
    'the outer transaction owns commit and rollback'
  );
});

test('PostgreSQL collaboration append retains a store-owned transaction for existing callers', async () => {
  const siteId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const contentId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const actorId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const { calls, queryable } = collaborationAppendQueryRecorder({ siteId, contentId });
  let released = 0;
  const pool = {
    async connect() {
      return {
        query: queryable.query,
        release() { released += 1; }
      };
    }
  };
  const store = createPostgresStore({ pool });
  const result = await store.applyCollaborationOperation({
    siteId,
    contentId,
    actorId,
    operation: op('document.set_title', { title: 'Store-owned transaction title' })
  });
  assert.equal(result.sequence, 1);
  assert.equal(result.duplicate, false);
  assert.equal(calls[0].statement.trim(), 'BEGIN');
  assert.equal(calls.at(-1).statement.trim(), 'COMMIT');
  assert.equal(released, 1);
});

test('PostgreSQL getById uses FOR UPDATE only with an explicit transaction queryable', async () => {
  const siteId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const contentId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const calls = [];
  const queryable = {
    async query(sql, params) {
      calls.push({ sql: String(sql), params });
      return { rows: [] };
    }
  };
  const store = createPostgresStore({
    pool: {
      async query() {
        throw new Error('this lookup must use the supplied transaction queryable');
      },
      async connect() {
        throw new Error('FOR UPDATE lookup must not open an independent transaction');
      }
    }
  });
  await store.getById({ siteId, id: contentId, queryable });
  await store.getById({ siteId, id: contentId, queryable, forUpdate: true });
  assert.equal(calls.length, 2);
  assert.doesNotMatch(calls[0].sql, /FOR UPDATE/i);
  assert.match(calls[1].sql, /FOR UPDATE$/i);
  await assert.rejects(
    store.getById({ siteId, id: contentId, forUpdate: true }),
    error => error instanceof TypeError && /transaction queryable/.test(error.message)
  );
});
