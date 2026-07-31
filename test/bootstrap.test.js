const { initDb } = require('../server/db');
const { bootstrapAdmin } = require('../server/bootstrap');
const { countUsers, findByUsername, verifyPassword } = require('../server/models/users');

const silentLogger = { info: () => {}, warn: () => {}, error: () => {} };

describe('bootstrapAdmin', () => {
  test('creates admin user when table is empty and creds are set', async () => {
    const db = initDb(':memory:');
    await bootstrapAdmin(db, { adminUsername: 'admin', adminPassword: 'secret123' }, silentLogger);
    expect(countUsers(db)).toBe(1);
    const admin = findByUsername(db, 'admin');
    expect(admin.role).toBe('admin');
    expect(await verifyPassword(admin, 'secret123')).toBe(true);
    db.close();
  });

  test('throws when table is empty and creds are missing', async () => {
    const db = initDb(':memory:');
    await expect(
      bootstrapAdmin(db, { adminUsername: null, adminPassword: null }, silentLogger)
    ).rejects.toThrow(/ADMIN_USERNAME/);
    db.close();
  });

  test('does nothing when a user already exists', async () => {
    const db = initDb(':memory:');
    db.prepare("INSERT INTO users (username, password_hash, role) VALUES ('x', 'h', 'user')").run();
    await bootstrapAdmin(db, { adminUsername: 'admin', adminPassword: 'secret123' }, silentLogger);
    expect(countUsers(db)).toBe(1);
    db.close();
  });
});
