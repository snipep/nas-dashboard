const path = require('path');
const fs = require('fs');

class PathTraversalError extends Error {}

function resolveSafePath(rootDir, relativePath) {
  const resolvedRoot = path.resolve(rootDir);
  const resolved = path.resolve(resolvedRoot, relativePath || '');
  const relative = path.relative(resolvedRoot, resolved);

  // Lexical check: reject parent directory traversal and absolute paths
  // Check for '..' as a full path segment (not just a string prefix like '..data')
  if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
    throw new PathTraversalError(`Path escapes root: ${relativePath}`);
  }

  // Symlink resolution check: ensure the real path (following symlinks) is still contained
  const realRoot = fs.realpathSync(resolvedRoot);

  // Find the nearest existing ancestor of the resolved path
  let checkPath = resolved;
  let nonExistentTrail = [];

  while (!fs.existsSync(checkPath) && checkPath !== path.dirname(checkPath)) {
    nonExistentTrail.unshift(path.basename(checkPath));
    checkPath = path.dirname(checkPath);
  }

  // Resolve the existing ancestor with symlinks followed
  let realPath = fs.realpathSync(checkPath);

  // Rejoin the non-existent trailing segments
  for (const segment of nonExistentTrail) {
    realPath = path.join(realPath, segment);
  }

  // Check that the real path is contained within the real root
  const realRelative = path.relative(realRoot, realPath);
  if (realRelative === '..' || realRelative.startsWith('..' + path.sep) || path.isAbsolute(realRelative)) {
    throw new PathTraversalError(`Path escapes root (via symlinks): ${relativePath}`);
  }

  return resolved;
}

module.exports = { resolveSafePath, PathTraversalError };
