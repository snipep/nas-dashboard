const path = require('path');
const fs = require('fs');

class PathTraversalError extends Error {}

function assertNoSymlinkComponents(rootDir, resolvedPath, relative) {
  const resolvedRoot = path.resolve(rootDir);
  const segments = relative.split(path.sep).filter(Boolean);

  let current = resolvedRoot;
  for (const segment of segments) {
    current = path.join(current, segment);
    let lst;
    try {
      lst = fs.lstatSync(current);
    } catch (err) {
      if (err.code === 'ENOENT') break; // rest of the path doesn't exist yet - nothing left to check
      throw err;
    }
    if (lst.isSymbolicLink()) {
      throw new PathTraversalError(`Path contains a symlink: ${relative}`);
    }
  }
}

function resolveSafePath(rootDir, relativePath) {
  // Express's query parser turns `?path=a&path=b` into an array, which
  // path.resolve rejects with a raw TypeError. Callers only ever handle
  // PathTraversalError, so normalize the failure mode here.
  if (relativePath !== undefined && relativePath !== null && typeof relativePath !== 'string') {
    throw new PathTraversalError('Invalid path');
  }

  const resolvedRoot = path.resolve(rootDir);
  const resolved = path.resolve(resolvedRoot, relativePath || '');
  const relative = path.relative(resolvedRoot, resolved);

  // Lexical check: reject parent directory traversal and absolute paths
  // Check for '..' as a full path segment (not just a string prefix like '..data')
  if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
    throw new PathTraversalError(`Path escapes root: ${relativePath}`);
  }

  // Symlink check: reject any path containing symlink components
  assertNoSymlinkComponents(resolvedRoot, resolved, relative);

  return resolved;
}

module.exports = { resolveSafePath, PathTraversalError };
