'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const lockfilePath = path.resolve(__dirname, '..', 'package-lock.json');

function parseStableVersion(value) {
  const parts = String(value || '').split('.');
  assert.equal(parts.length, 3, 'fast-xml-parser lockfile versions must be stable semantic versions');
  assert.ok(parts.every(part => /^[0-9]+$/.test(part)), 'fast-xml-parser lockfile versions must be stable semantic versions');
  return parts.map(Number);
}

function isAtLeast(left, right) {
  for (let index = 0; index < right.length; index += 1) {
    if (left[index] !== right[index]) return left[index] > right[index];
  }
  return true;
}

test('every fast-xml-parser lockfile resolution is at or above the GHSA-7cfw-w2rf-f3jc patched release', () => {
  const lockfile = JSON.parse(fs.readFileSync(lockfilePath, 'utf8'));
  const resolutions = Object.entries(lockfile.packages || {})
    .filter(([packagePath]) => packagePath === 'node_modules/fast-xml-parser' ||
      packagePath.endsWith('/node_modules/fast-xml-parser'));

  assert.ok(resolutions.length > 0, 'the expected transitive fast-xml-parser dependency must remain represented in package-lock.json');

  const patchedVersion = [5, 12, 1];
  for (const [packagePath, packageMetadata] of resolutions) {
    const version = parseStableVersion(packageMetadata.version);
    assert.ok(
      isAtLeast(version, patchedVersion),
      packagePath + ' resolves vulnerable fast-xml-parser@' + packageMetadata.version + '; GHSA-7cfw-w2rf-f3jc requires >=5.12.1'
    );
  }
});
