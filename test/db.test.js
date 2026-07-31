const { initDb } = require('../server/db');

describe('initDb', () => {
  test('creates users and folder_permissions tables', () => {
    const db = initDb(':memory:');
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table'")
      .all()
      .map((row) => row.name);
    expect(tables).toContain('users');
    expect(tables).toContain('folder_permissions');
    db.close();
  });

  test('users table enforces unique username', () => {
    const db = initDb(':memory:');
    db.prepare(
      "INSERT INTO users (username, password_hash, role) VALUES ('a', 'hash', 'user')"
    ).run();
    expect(() =>
      db
        .prepare("INSERT INTO users (username, password_hash, role) VALUES ('a', 'hash2', 'admin')")
        .run()
    ).toThrow();
    db.close();
  });

  test('folder_permissions cascade deletes when user is deleted', () => {
    const db = initDb(':memory:');
    const userResult = db.prepare(
      "INSERT INTO users (username, password_hash, role) VALUES ('testuser', 'hash', 'user')"
    ).run();
    const userId = userResult.lastInsertRowid;

    db.prepare(
      "INSERT INTO folder_permissions (user_id, folder_path, access) VALUES (?, '/test', 'read')"
    ).run(userId);

    // Verify the permission exists before deletion
    let count = db.prepare(
      'SELECT COUNT(*) AS count FROM folder_permissions WHERE user_id = ?'
    ).get(userId).count;
    expect(count).toBe(1);

    // Delete the user
    db.prepare('DELETE FROM users WHERE id = ?').run(userId);

    // Verify the permission is cascade-deleted
    count = db.prepare(
      'SELECT COUNT(*) AS count FROM folder_permissions WHERE user_id = ?'
    ).get(userId).count;
    expect(count).toBe(0);

    db.close();
  });
});
