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

  test('allows legitimate dot-prefixed filenames', () => {
    // Create a real file/directory named '..data' (starts with two dots but is not traversal)
    const dotDataPath = path.join(root, '..data');
    fs.mkdirSync(dotDataPath);

    const resolved = resolveSafePath(root, '..data');
    expect(resolved).toBe(dotDataPath);
  });

  test('throws when symlink inside root points outside root', () => {
    // Create a temp directory outside root
    const outsideRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'nas-outside-'));
    try {
      // Create a symlink inside root pointing to the outside directory
      const symlinkPath = path.join(root, 'escape');
      fs.symlinkSync(outsideRoot, symlinkPath, 'dir');

      // Should throw when trying to access a path through the escape symlink
      expect(() => resolveSafePath(root, 'escape/somefile')).toThrow(PathTraversalError);
    } finally {
      fs.rmSync(outsideRoot, { recursive: true, force: true });
    }
  });

  test('allows symlink inside root pointing to another directory inside root', () => {
    // Create another directory inside root
    const targetDir = path.join(root, 'target');
    fs.mkdirSync(targetDir);

    // Create a symlink inside root pointing to target
    const symlinkPath = path.join(root, 'link');
    fs.symlinkSync(targetDir, symlinkPath, 'dir');

    // Should allow access through the symlink since target is inside root
    // Returns the lexically-resolved path (with symlink in it), not the real path
    const resolved = resolveSafePath(root, 'link/somefile');
    expect(resolved).toBe(path.join(root, 'link', 'somefile'));
  });

  test('allows path targeting non-existent file in existing directory', () => {
    // Path to a file that doesn't exist yet (but parent dir does)
    const resolved = resolveSafePath(root, 'CatCourse/newfile.txt');
    expect(resolved).toBe(path.join(root, 'CatCourse', 'newfile.txt'));
  });
});
