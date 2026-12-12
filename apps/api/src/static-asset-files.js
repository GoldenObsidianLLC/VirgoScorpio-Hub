'use strict';

const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_MAX_STATIC_ASSET_BYTES = 8 * 1024 * 1024;

function isInsideDirectory(directory, candidate) {
  const relative = path.relative(directory, candidate);
  return Boolean(relative) && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}

function assertNoSymlinkPath(rootRealPath, relativePath) {
  let current = rootRealPath;
  const segments = relativePath.split(path.sep);
  for (let index = 0; index < segments.length; index += 1) {
    current = path.join(current, segments[index]);
    const metadata = fs.lstatSync(current);
    if (metadata.isSymbolicLink()) {
      throw new Error('Static asset paths must not contain symbolic links.');
    }
    if (index < segments.length - 1 && !metadata.isDirectory()) {
      throw new Error('Static asset parent paths must be directories.');
    }
    if (index === segments.length - 1 && !metadata.isFile()) {
      throw new Error('Static asset must be a regular file.');
    }
  }
}

/**
 * Read a bounded regular file beneath a trusted asset root.
 *
 * The file is opened without following a final-component symlink where the
 * platform supports O_NOFOLLOW. The opened descriptor is then checked against
 * the path entry and canonical path, and all bytes are read from that same
 * descriptor. Rechecking path segments after open also rejects replaced
 * symlinked parent directories. Deployments should keep shipped asset trees
 * read-only; this helper is not a substitute for OS-level directory isolation.
 */
function readRegularFileWithinRoot(rootDirectory, relativePath, {
  maxBytes = DEFAULT_MAX_STATIC_ASSET_BYTES
} = {}) {
  if (typeof relativePath !== 'string' || relativePath.length === 0 || path.isAbsolute(relativePath)) {
    throw new Error('Static asset path must be a non-empty relative path.');
  }
  if (relativePath.split(/[\\/]/).some(segment => segment === '.' || segment === '..')) {
    throw new Error('Static asset path must not contain traversal segments.');
  }
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) {
    throw new TypeError('maxBytes must be a non-negative safe integer.');
  }

  const rootRealPath = fs.realpathSync(rootDirectory);
  const candidate = path.resolve(rootRealPath, relativePath);
  const relative = path.relative(rootRealPath, candidate);
  if (!isInsideDirectory(rootRealPath, candidate)) {
    throw new Error('Static asset path must remain inside its configured root.');
  }

  assertNoSymlinkPath(rootRealPath, relative);
  const flags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0);
  const descriptor = fs.openSync(candidate, flags);
  try {
    const openedStats = fs.fstatSync(descriptor);
    const entryStats = fs.lstatSync(candidate);
    if (!openedStats.isFile() || !entryStats.isFile() || entryStats.isSymbolicLink() ||
        openedStats.dev !== entryStats.dev || openedStats.ino !== entryStats.ino) {
      throw new Error('Static asset must remain a regular non-symbolic-link file while being read.');
    }

    assertNoSymlinkPath(rootRealPath, relative);
    const canonicalPath = fs.realpathSync(candidate);
    if (!isInsideDirectory(rootRealPath, canonicalPath)) {
      throw new Error('Static asset path resolves outside its configured root.');
    }
    if (openedStats.size > maxBytes) {
      throw new Error('Static asset exceeds the configured size limit.');
    }

    const chunks = [];
    const chunk = Buffer.alloc(64 * 1024);
    let total = 0;
    while (true) {
      const bytesRead = fs.readSync(descriptor, chunk, 0, chunk.length, null);
      if (bytesRead === 0) break;
      total += bytesRead;
      if (total > maxBytes) {
        throw new Error('Static asset exceeds the configured size limit.');
      }
      chunks.push(Buffer.from(chunk.subarray(0, bytesRead)));
    }
    return Buffer.concat(chunks, total);
  } finally {
    fs.closeSync(descriptor);
  }
}

module.exports = { DEFAULT_MAX_STATIC_ASSET_BYTES, readRegularFileWithinRoot };
