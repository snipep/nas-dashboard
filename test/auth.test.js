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

  test('blocks repeated failed logins', async () => {
    const attempt = () =>
      request(app).post('/api/auth/login').send({ username: 'nobody', password: 'wrong' });
    for (let i = 0; i < 20; i++) {
      expect((await attempt()).status).toBe(401);
    }
    const blocked = await attempt();
    expect(blocked.status).toBe(429);
    expect(blocked.body.error).toMatch(/too many/i);
  });

  test('issues a new session ID on each login', async () => {
    const agent = request.agent(app);
    const login = () => agent.post('/api/auth/login').send({ username: 'student', password: 'correcthorse' });
    const first = (await login()).headers['set-cookie'][0].split(';')[0];
    const second = (await login()).headers['set-cookie'][0].split(';')[0];
    expect(second).not.toBe(first);
  });

  test('/me without a session returns 401', async () => {
    const res = await request(app).get('/api/auth/me');
    expect(res.status).toBe(401);
  });
});
