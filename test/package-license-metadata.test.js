'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const packageManifest = require('../package.json');
const packageLock = require('../package-lock.json');
const releaseManifest = require('../RELEASE-MANIFEST.json');
const { normalizeSbom } = require('../scripts/normalize-sbom');

const readRootFile = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');

test('root GPL license metadata is explicit and consistent across package, lockfile, release manifest and notices', () => {
  const expected = 'GPL-2.0-or-later';
  assert.equal(packageManifest.license, expected);
  assert.equal(packageLock.packages?.['']?.license, expected);
  assert.equal(releaseManifest.license, expected);
  assert.match(readRootFile('README.md'), /License: GPL-2\.0-or-later/);
  assert.match(readRootFile('NOTICE.md'), /GNU General Public License v2\.0 or later/);
  assert.match(readRootFile('COPYRIGHT'), /GNU General Public License, version 2 or \(at your option\) any\s+later version/);
  assert.match(readRootFile('LICENSE'), /^\s*GNU GENERAL PUBLIC LICENSE\s+Version 2/m);
  assert.match(readRootFile('THIRD-PARTY-NOTICES.md'), /The root package virgoscorpio-hub declares GPL-2.0-or-later/);
});

test('CycloneDX root package license matches the root package manifest', () => {
  const bom = {
    bomFormat: 'CycloneDX',
    specVersion: '1.5',
    metadata: { component: {
      type: 'library',
      name: packageManifest.name,
      version: packageManifest.version,
      'bom-ref': packageManifest.name + '@' + packageManifest.version,
      purl: 'pkg:npm/' + packageManifest.name + '@' + packageManifest.version,
      licenses: [{ license: { id: packageManifest.license } }]
    } },
    components: [],
    dependencies: [{ ref: packageManifest.name + '@' + packageManifest.version, dependsOn: [] }]
  };
  assert.doesNotThrow(() => normalizeSbom(bom, packageManifest));
  const mismatched = structuredClone(bom);
  mismatched.metadata.component.licenses = [{ license: { id: 'MIT' } }];
  assert.throws(() => normalizeSbom(mismatched, packageManifest), /root license does not match package.json/);
});
