const request = require('supertest');
const { initDb } = require('../server/db');
const { createUser } = require('../server/models/users');
const { createApp } = require('../server/app');

describe('auth routes', () => {
  let db, app;

  beforeEach(async () => {
    db = initDb(':memory:');
    await createUser(db, { username: 'student', password: 'correcthorse', role: 'user' });
    app = createApp({ sessionSecret: 'test-secret', dbPath: ':memory:' }, db);
  });

  afterEach(() => db.close());

  test('rejects bad credentials', async () => {
    const res = await request(app).post('/api/auth/login').send({ username: 'student', password: 'wrong' });
    expect(res.status).toBe(401);
  });

  test('logs in, reads /me, then logs out', async () => {
    const agent = request.agent(app);

    const login = await agent.post('/api/auth/login').send({ username: 'student', password: 'correcthorse' });
    expect(login.status).toBe(200);
    expect(login.body.username).toBe('student');

    const me = await agent.get('/api/auth/me');
    expect(me.status).toBe(200);
    expect(me.body.username).toBe('student');

    await agent.post('/api/auth/logout');
    const meAfterLogout = await agent.get('/api/auth/me');
    expect(meAfterLogout.status).toBe(401);
  });

  test('/me without a session returns 401', async () => {
    const res = await request(app).get('/api/auth/me');
    expect(res.status).toBe(401);
  });
});
