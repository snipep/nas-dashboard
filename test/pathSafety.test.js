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

  test('throws when symlink exists inside root (regardless of target)', () => {
    // Create another directory inside root
    const targetDir = path.join(root, 'target');
    fs.mkdirSync(targetDir);

    // Create a symlink inside root pointing to target (which is inside root)
    const symlinkPath = path.join(root, 'link');
    fs.symlinkSync(targetDir, symlinkPath, 'dir');

    // Should still throw - we reject all symlinks as a conservative policy
    expect(() => resolveSafePath(root, 'link/somefile')).toThrow(PathTraversalError);
  });

  test('allows path targeting non-existent file in existing directory', () => {
    // Path to a file that doesn't exist yet (but parent dir does)
    const resolved = resolveSafePath(root, 'CatCourse/newfile.txt');
    expect(resolved).toBe(path.join(root, 'CatCourse', 'newfile.txt'));
  });

  test('throws PathTraversalError (not TypeError) on a non-string path', () => {
    // Express turns `?path=a&path=b` into an array; path.resolve would throw a
    // raw TypeError that no caller catches.
    expect(() => resolveSafePath(root, ['CatCourse', 'Vishdocs'])).toThrow(PathTraversalError);
    expect(() => resolveSafePath(root, { toString: () => 'CatCourse' })).toThrow(PathTraversalError);
  });

  test('throws on dangling symlink inside root', () => {
    // Create a symlink whose target does not exist
    const symlinkPath = path.join(root, 'dangling');
    fs.symlinkSync('/nonexistent/target/path', symlinkPath);

    // Should throw even though the target doesn't exist - the symlink itself is the problem
    expect(() => resolveSafePath(root, 'dangling/file')).toThrow(PathTraversalError);
  });
});
