const os = require('os');
const path = require('path');
const fs = require('fs');
const { resolveSafePath, PathTraversalError } = require('../server/lib/pathSafety');

describe('resolveSafePath', () => {
  let root;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'nas-test-'));
    fs.mkdirSync(path.join(root, 'CatCourse'));
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  test('resolves a valid relative path inside root', () => {
    const resolved = resolveSafePath(root, 'CatCourse');
    expect(resolved).toBe(path.join(root, 'CatCourse'));
  });

  test('resolves the root itself for an empty path', () => {
    expect(resolveSafePath(root, '')).toBe(path.resolve(root));
  });

  test('throws on ../ traversal', () => {
    expect(() => resolveSafePath(root, '../etc/passwd')).toThrow(PathTraversalError);
  });

  test('throws on nested ../ traversal', () => {
    expect(() => resolveSafePath(root, 'CatCourse/../../etc/passwd')).toThrow(PathTraversalError);
  });

  test('throws on an absolute path escaping root', () => {
    expect(() => resolveSafePath(root, '/etc/passwd')).toThrow(PathTraversalError);
  });
});
