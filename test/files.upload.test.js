const fs = require('fs');
const os = require('os');
const path = require('path');
const request = require('supertest');
const { initDb } = require('../server/db');
const { createUser } = require('../server/models/users');
const { grantPermission } = require('../server/lib/permissionModel');
const { createApp } = require('../server/app');

describe('POST /api/files/upload', () => {
  let db, app, root, agent;

  beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'nas-upload-'));
    fs.mkdirSync(path.join(root, 'CatCourse'));
    fs.mkdirSync(path.join(root, 'Vishdocs'));

    db = initDb(':memory:');
    const user = createUser(db, { username: 'student', password: 'pw', role: 'user' });
    grantPermission(db, { userId: user.id, folderPath: 'CatCourse', access: 'write' });
    grantPermission(db, { userId: user.id, folderPath: 'Vishdocs', access: 'read' });

    app = createApp({ rootDir: root, sessionSecret: 'test-secret', dbPath: ':memory:' }, db);
    agent = request.agent(app);
    await agent.post('/api/auth/login').send({ username: 'student', password: 'pw' });
  });

  afterEach(() => {
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  test('uploads a file to a write-granted folder', async () => {
    const res = await agent
      .post('/api/files/upload')
      .query({ path: 'CatCourse' })
      .attach('file', Buffer.from('lecture notes content'), 'notes.txt');

    expect(res.status).toBe(200);
    expect(res.body.name).toBe('notes.txt');
    const written = fs.readFileSync(path.join(root, 'CatCourse', 'notes.txt'), 'utf8');
    expect(written).toBe('lecture notes content');
  });

  test('rejects upload to a read-only folder', async () => {
    const res = await agent
      .post('/api/files/upload')
      .query({ path: 'Vishdocs' })
      .attach('file', Buffer.from('x'), 'x.txt');
    expect(res.status).toBe(403);
  });

  test('rejects upload with a path-traversal target', async () => {
    const res = await agent
      .post('/api/files/upload')
      .query({ path: '../../etc' })
      .attach('file', Buffer.from('x'), 'x.txt');
    expect([400, 403]).toContain(res.status);
  });

  test('dot-segment path confusion cannot bypass write-access check', async () => {
    const res = await agent
      .post('/api/files/upload')
      .query({ path: 'CatCourse/../Vishdocs' })
      .attach('file', Buffer.from('x'), 'sneaky.txt');
    expect(res.status).toBe(403);
    expect(fs.existsSync(path.join(root, 'Vishdocs', 'sneaky.txt'))).toBe(false);
  });

  test('malicious filename cannot escape the target directory', async () => {
    const res = await agent
      .post('/api/files/upload')
      .query({ path: 'CatCourse' })
      .attach('file', Buffer.from('evil'), '../../evil.txt');
    // path.basename('../../evil.txt') === 'evil.txt' -- a valid filename, so
    // the sanitized upload succeeds (200), but it must land safely inside
    // the write-granted destination, never at/above root.
    expect(res.status).toBe(200);
    expect(res.body.name).toBe('evil.txt');
    expect(fs.existsSync(path.join(root, 'CatCourse', 'evil.txt'))).toBe(true);
    expect(fs.existsSync(path.join(root, 'evil.txt'))).toBe(false);
    expect(fs.existsSync(path.join(path.dirname(root), 'evil.txt'))).toBe(false);
  });
});
