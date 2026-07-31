const request = require('supertest');
const { initDb } = require('../server/db');
const { createUser } = require('../server/models/users');
const { createApp } = require('../server/app');

describe('admin routes', () => {
  let db, app, adminAgent, userAgent;

  beforeEach(async () => {
    db = initDb(':memory:');
    await createUser(db, { username: 'admin', password: 'pw', role: 'admin' });
    await createUser(db, { username: 'student', password: 'pw', role: 'user' });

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

  test('admin cannot delete their own account', async () => {
    const me = await adminAgent.get('/api/admin/users');
    const myId = me.body.find((u) => u.username === 'admin').id;
    const res = await adminAgent.delete(`/api/admin/users/${myId}`);
    expect(res.status).toBe(409);

    // account must still exist afterwards
    const listAfter = await adminAgent.get('/api/admin/users');
    expect(listAfter.body.map((u) => u.username)).toContain('admin');
  });

  test('deleting a non-last admin succeeds and drops the admin count to one', async () => {
    // Create a second admin so the acting admin is not the last one.
    const created = await adminAgent
      .post('/api/admin/users')
      .send({ username: 'admin2', password: 'pw', role: 'admin' });
    expect(created.status).toBe(201);

    // The original admin (not self) deletes the second admin: two admins exist
    // at the time of the check, so this must succeed and leave exactly one admin.
    const del = await adminAgent.delete(`/api/admin/users/${created.body.id}`);
    expect(del.status).toBe(200);

    const list = await adminAgent.get('/api/admin/users');
    const admins = list.body.filter((u) => u.role === 'admin');
    expect(admins).toHaveLength(1);
    expect(admins[0].username).toBe('admin');

    // Note: exercising the "cannot delete the LAST remaining admin" 409 branch
    // over HTTP would require a session belonging to some admin OTHER than the
    // sole remaining admin to attempt the delete -- but if only one admin exists,
    // no such session can exist (the admin router itself requires the caller to
    // already be an admin), and the self-delete guard above always fires first
    // for the sole admin acting on themselves. That branch is exercised here only
    // indirectly, by confirming the admin-count precondition it depends on
    // (count === 1 blocks, count > 1 allows) behaves correctly at the count > 1
    // boundary.
  });

  test('granting a permission to a nonexistent user returns 404', async () => {
    const res = await adminAgent
      .post('/api/admin/users/999999/permissions')
      .send({ folderPath: 'CatCourse', access: 'read' });
    expect(res.status).toBe(404);
  });
});
