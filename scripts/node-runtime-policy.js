'use strict';

const { engines } = require('../package.json');

const SUPPORTED_NODE_RANGE = engines?.node;
const RANGE_MATCH = /^>=(\d+)\.(\d+)\.(\d+) <(\d+)\.(\d+)\.(\d+)$/.exec(SUPPORTED_NODE_RANGE || '');

if (!RANGE_MATCH) {
  throw new Error('package.json engines.node must use the supported bounded Node.js range.');
}

const MINIMUM = RANGE_MATCH.slice(1, 4).map(Number);
const MAXIMUM_EXCLUSIVE = RANGE_MATCH.slice(4, 7).map(Number);

function compareVersions(left, right) {
  for (let index = 0; index < 3; index += 1) {
    const delta = left[index] - right[index];
    if (delta !== 0) return Math.sign(delta);
  }
  return 0;
}

function parseStableVersion(value) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(value));
  return match ? match.slice(1, 4).map(Number) : null;
}

function isSupportedNodeVersion(value) {
  const version = parseStableVersion(value);
  return Boolean(version) &&
    compareVersions(version, MINIMUM) >= 0 &&
    compareVersions(version, MAXIMUM_EXCLUSIVE) < 0;
}

function assertSupportedNodeRuntime(value = process.versions.node) {
  if (!isSupportedNodeVersion(value)) {
    throw new Error(
      'Unsupported Node.js runtime ' + value +
      '. VirgoScorpio Hub supports Node.js ' + SUPPORTED_NODE_RANGE + '.'
    );
  }
}

module.exports = {
  SUPPORTED_NODE_RANGE,
  isSupportedNodeVersion,
  assertSupportedNodeRuntime,
};
