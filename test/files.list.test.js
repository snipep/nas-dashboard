const fs = require('fs');
const os = require('os');
const path = require('path');
const request = require('supertest');
const { initDb } = require('../server/db');
const { createUser } = require('../server/models/users');
const { grantPermission } = require('../server/lib/permissionModel');
const { createApp } = require('../server/app');

describe('GET /api/files/list', () => {
  let db, app, root, agent;

  beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'nas-list-'));
    fs.mkdirSync(path.join(root, 'CatCourse'));
    fs.mkdirSync(path.join(root, 'Vishdocs'));
    fs.mkdirSync(path.join(root, 'images'));
    fs.writeFileSync(path.join(root, 'CatCourse', 'syllabus.pdf'), 'dummy');

    db = initDb(':memory:');
    const user = createUser(db, { username: 'student', password: 'pw', role: 'user' });
    grantPermission(db, { userId: user.id, folderPath: 'CatCourse', access: 'read' });
    createUser(db, { username: 'admin', password: 'pw', role: 'admin' });

    const config = { rootDir: root, sessionSecret: 'test-secret', dbPath: ':memory:' };
    app = createApp(config, db);

    agent = request.agent(app);
    await agent.post('/api/auth/login').send({ username: 'student', password: 'pw' });
  });

  afterEach(() => {
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  test('non-admin root listing only shows granted top-level folders', async () => {
    const res = await agent.get('/api/files/list').query({ path: '' });
    expect(res.status).toBe(200);
    const names = res.body.entries.map((e) => e.name);
    expect(names).toEqual(['CatCourse']);
  });

  test('non-admin can list inside a granted folder', async () => {
    const res = await agent.get('/api/files/list').query({ path: 'CatCourse' });
    expect(res.status).toBe(200);
    expect(res.body.entries).toEqual([
      expect.objectContaining({ name: 'syllabus.pdf', type: 'file' }),
    ]);
  });

  test('non-admin gets 404 for an ungranted folder', async () => {
    const res = await agent.get('/api/files/list').query({ path: 'Vishdocs' });
    expect(res.status).toBe(404);
  });

  test('path traversal attempt returns 400', async () => {
    const res = await agent.get('/api/files/list').query({ path: '../../etc' });
    expect(res.status).toBe(400);
  });

  test('admin root listing shows everything', async () => {
    const adminAgent = request.agent(app);
    await adminAgent.post('/api/auth/login').send({ username: 'admin', password: 'pw' });
    const res = await adminAgent.get('/api/files/list').query({ path: '' });
    const names = res.body.entries.map((e) => e.name).sort();
    expect(names).toEqual(['CatCourse', 'Vishdocs', 'images']);
  });

  test('dot-segment path confusion cannot bypass permission check', async () => {
    fs.writeFileSync(path.join(root, 'Vishdocs', 'secret.txt'), 'private');
    const res = await agent.get('/api/files/list').query({ path: 'CatCourse/../Vishdocs' });
    expect(res.status).toBe(404);
  });

  test('requesting /list on a file (not a directory) returns 400', async () => {
    const res = await agent.get('/api/files/list').query({ path: 'CatCourse/syllabus.pdf' });
    expect(res.status).toBe(400);
  });
});
