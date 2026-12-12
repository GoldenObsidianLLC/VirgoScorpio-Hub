'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readRegularFileWithinRoot } = require('../apps/api/src/static-asset-files');

function createFixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vsh-static-assets-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

test('reads a regular asset from the same verified file descriptor', t => {
  const root = createFixture(t);
  fs.mkdirSync(path.join(root, 'fonts'));
  fs.writeFileSync(path.join(root, 'fonts', 'regular.woff2'), Buffer.from([0, 1, 2, 255]));

  assert.deepEqual(
    readRegularFileWithinRoot(root, path.join('fonts', 'regular.woff2')),
    Buffer.from([0, 1, 2, 255])
  );
});

test('rejects absolute paths and traversal outside the asset root', t => {
  const root = createFixture(t);
  assert.throws(() => readRegularFileWithinRoot(root, '../outside.css'), /traversal segments/);
  assert.throws(() => readRegularFileWithinRoot(root, 'nested/../inside.css'), /traversal segments/);
  assert.throws(() => readRegularFileWithinRoot(root, path.resolve(root, 'outside.css')), /relative path/);
});

test('rejects symbolic-link files and symbolic-link parent directories', t => {
  const root = createFixture(t);
  const outside = path.join(path.dirname(root), path.basename(root) + '-outside');
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 'secret.css'), 'not a public asset');
  t.after(() => fs.rmSync(outside, { recursive: true, force: true }));

  try {
    fs.symlinkSync(path.join(outside, 'secret.css'), path.join(root, 'linked.css'), 'file');
    fs.mkdirSync(path.join(root, 'fonts'));
    fs.symlinkSync(outside, path.join(root, 'linked-fonts'), process.platform === 'win32' ? 'junction' : 'dir');
  } catch (error) {
    if (['EPERM', 'EACCES', 'ENOTSUP', 'UNKNOWN'].includes(error.code)) {
      t.skip('Symbolic-link creation is not permitted in this environment.');
      return;
    }
    throw error;
  }

  assert.throws(() => readRegularFileWithinRoot(root, 'linked.css'));
  assert.throws(() => readRegularFileWithinRoot(root, path.join('linked-fonts', 'secret.css')));
});

test('rejects missing paths, directories, and assets over the configured bound', t => {
  const root = createFixture(t);
  fs.mkdirSync(path.join(root, 'directory'));
  fs.writeFileSync(path.join(root, 'large.css'), '12345');

  assert.throws(() => readRegularFileWithinRoot(root, 'missing.css'), { code: 'ENOENT' });
  assert.throws(() => readRegularFileWithinRoot(root, 'directory'), /regular file/);
  assert.throws(() => readRegularFileWithinRoot(root, 'large.css', { maxBytes: 4 }), /size limit/);
});

test('rejects invalid size bounds', t => {
  const root = createFixture(t);
  fs.writeFileSync(path.join(root, 'asset.css'), 'ok');
  assert.throws(() => readRegularFileWithinRoot(root, 'asset.css', { maxBytes: -1 }), /non-negative safe integer/);
});
