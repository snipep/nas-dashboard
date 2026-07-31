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
});
