const fs = require('fs');
const os = require('os');
const path = require('path');
const request = require('supertest');
const { initDb } = require('../server/db');
const { createUser } = require('../server/models/users');
const { grantPermission } = require('../server/lib/permissionModel');
const { createApp } = require('../server/app');

describe('file operations', () => {
  let db, app, root, agent;

  beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'nas-ops-'));
    fs.mkdirSync(path.join(root, 'CatCourse'));
    fs.mkdirSync(path.join(root, 'Vishdocs'));
    fs.writeFileSync(path.join(root, 'CatCourse', 'old.txt'), 'content');

    db = initDb(':memory:');
    const user = await createUser(db, { username: 'student', password: 'pw', role: 'user' });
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

  test('mkdir creates a subfolder in a write-granted folder', async () => {
    const res = await agent.post('/api/files/mkdir').send({ path: 'CatCourse/NewBatch2026' });
    expect(res.status).toBe(200);
    expect(fs.existsSync(path.join(root, 'CatCourse', 'NewBatch2026'))).toBe(true);
  });

  test('rename renames a file in a write-granted folder', async () => {
    const res = await agent.post('/api/files/rename').send({ path: 'CatCourse/old.txt', newName: 'new.txt' });
    expect(res.status).toBe(200);
    expect(fs.existsSync(path.join(root, 'CatCourse', 'new.txt'))).toBe(true);
  });

  test('move requires write on both source and destination', async () => {
    const res = await agent.post('/api/files/move').send({ from: 'CatCourse/old.txt', to: 'Vishdocs/old.txt' });
    expect(res.status).toBe(403);
    expect(fs.existsSync(path.join(root, 'CatCourse', 'old.txt'))).toBe(true);
  });

  test('delete removes a file in a write-granted folder', async () => {
    const res = await agent.delete('/api/files/delete').send({ path: 'CatCourse/old.txt' });
    expect(res.status).toBe(200);
    expect(fs.existsSync(path.join(root, 'CatCourse', 'old.txt'))).toBe(false);
  });

  test('delete on a read-only folder is forbidden', async () => {
    fs.writeFileSync(path.join(root, 'Vishdocs', 'doc.txt'), 'x');
    const res = await agent.delete('/api/files/delete').send({ path: 'Vishdocs/doc.txt' });
    expect(res.status).toBe(403);
  });

  test('mkdir dot-segment path confusion cannot bypass write-access check', async () => {
    const res = await agent.post('/api/files/mkdir').send({ path: 'CatCourse/../Vishdocs/sneaky' });
    expect(res.status).toBe(403);
    expect(fs.existsSync(path.join(root, 'Vishdocs', 'sneaky'))).toBe(false);
  });

  test('delete dot-segment path confusion cannot bypass write-access check', async () => {
    fs.writeFileSync(path.join(root, 'Vishdocs', 'protected.txt'), 'keep me');
    const res = await agent.delete('/api/files/delete').send({ path: 'CatCourse/../Vishdocs/protected.txt' });
    expect(res.status).toBe(403);
    expect(fs.existsSync(path.join(root, 'Vishdocs', 'protected.txt'))).toBe(true);
  });

  test('move dot-segment path confusion on destination cannot bypass write-access check', async () => {
    const res = await agent
      .post('/api/files/move')
      .send({ from: 'CatCourse/old.txt', to: 'CatCourse/../Vishdocs/old.txt' });
    expect(res.status).toBe(403);
    expect(fs.existsSync(path.join(root, 'CatCourse', 'old.txt'))).toBe(true);
    expect(fs.existsSync(path.join(root, 'Vishdocs', 'old.txt'))).toBe(false);
  });

  test('rename sanitizes newName to prevent escaping the current directory', async () => {
    const res = await agent
      .post('/api/files/rename')
      .send({ path: 'CatCourse/old.txt', newName: '../../escaped.txt' });
    expect(res.status).toBe(200);
    expect(fs.existsSync(path.join(root, 'CatCourse', 'escaped.txt'))).toBe(true);
    expect(fs.existsSync(path.join(path.dirname(root), 'escaped.txt'))).toBe(false);
  });

  test('rename dot-segment path confusion on source cannot bypass write-access check', async () => {
    fs.writeFileSync(path.join(root, 'Vishdocs', 'private.txt'), 'keep');
    const res = await agent
      .post('/api/files/rename')
      .send({ path: 'CatCourse/../Vishdocs/private.txt', newName: 'renamed.txt' });
    expect(res.status).toBe(403);
    expect(fs.existsSync(path.join(root, 'Vishdocs', 'private.txt'))).toBe(true);
  });

  test('move dot-segment path confusion on source cannot bypass write-access check', async () => {
    fs.writeFileSync(path.join(root, 'Vishdocs', 'private2.txt'), 'keep');
    const res = await agent
      .post('/api/files/move')
      .send({ from: 'CatCourse/../Vishdocs/private2.txt', to: 'CatCourse/moved.txt' });
    expect(res.status).toBe(403);
    expect(fs.existsSync(path.join(root, 'Vishdocs', 'private2.txt'))).toBe(true);
  });

  test('move refuses the root directory as a destination', async () => {
    const res = await agent.post('/api/files/move').send({ from: 'CatCourse/old.txt', to: '.' });
    expect(res.status).toBe(400);
    expect(fs.existsSync(path.join(root, 'CatCourse', 'old.txt'))).toBe(true);
  });

  test('delete refuses to operate on the root directory itself', async () => {
    const res = await agent.delete('/api/files/delete').send({ path: '.' });
    expect(res.status).toBe(400);
    expect(fs.existsSync(path.join(root, 'CatCourse'))).toBe(true);
  });
});
