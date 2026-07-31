const request = require('supertest');
const { initDb } = require('../server/db');
const { createUser } = require('../server/models/users');
const { createApp } = require('../server/app');

describe('admin routes', () => {
  let db, app, adminAgent, userAgent;

  beforeEach(async () => {
    db = initDb(':memory:');
    createUser(db, { username: 'admin', password: 'pw', role: 'admin' });
    createUser(db, { username: 'student', password: 'pw', role: 'user' });

    app = createApp({ sessionSecret: 'test-secret', dbPath: ':memory:' }, db);

    adminAgent = request.agent(app);
    await adminAgent.post('/api/auth/login').send({ username: 'admin', password: 'pw' });

    userAgent = request.agent(app);
    await userAgent.post('/api/auth/login').send({ username: 'student', password: 'pw' });
  });

  afterEach(() => db.close());

  test('non-admin is forbidden from admin routes', async () => {
    const res = await userAgent.get('/api/admin/users');
    expect(res.status).toBe(403);
  });

  test('admin can create a user and assign a folder permission', async () => {
    const created = await adminAgent
      .post('/api/admin/users')
      .send({ username: 'family', password: 'pw123', role: 'user' });
    expect(created.status).toBe(201);

    const grant = await adminAgent
      .post(`/api/admin/users/${created.body.id}/permissions`)
      .send({ folderPath: 'CatCourse', access: 'read' });
    expect(grant.status).toBe(201);

    const perms = await adminAgent.get(`/api/admin/users/${created.body.id}/permissions`);
    expect(perms.body).toHaveLength(1);
    expect(perms.body[0].folder_path).toBe('CatCourse');
  });

  test('admin can list and delete users', async () => {
    const list = await adminAgent.get('/api/admin/users');
    expect(list.body.map((u) => u.username).sort()).toEqual(['admin', 'student']);

    const student = list.body.find((u) => u.username === 'student');
    const del = await adminAgent.delete(`/api/admin/users/${student.id}`);
    expect(del.status).toBe(200);

    const listAfter = await adminAgent.get('/api/admin/users');
    expect(listAfter.body.map((u) => u.username)).toEqual(['admin']);
  });

  test('creating a duplicate username returns 409', async () => {
    const res = await adminAgent.post('/api/admin/users').send({ username: 'admin', password: 'x', role: 'user' });
    expect(res.status).toBe(409);
  });
});
