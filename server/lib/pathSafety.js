const path = require('path');

class PathTraversalError extends Error {}

function resolveSafePath(rootDir, relativePath) {
  const resolvedRoot = path.resolve(rootDir);
  const resolved = path.resolve(resolvedRoot, relativePath || '');
  const relative = path.relative(resolvedRoot, resolved);

  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new PathTraversalError(`Path escapes root: ${relativePath}`);
  }

  return resolved;
}

module.exports = { resolveSafePath, PathTraversalError };
