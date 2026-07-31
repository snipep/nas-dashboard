const { Writable } = require('stream');
const pino = require('pino');
const request = require('supertest');
const { initDb } = require('../server/db');
const { createUser } = require('../server/models/users');
const { createApp } = require('../server/app');

function createCapturingLogger() {
  let output = '';
  const stream = new Writable({
    write(chunk, encoding, callback) {
      output += chunk.toString();
      callback();
    },
  });
  const logger = pino(stream);
  return { logger, getOutput: () => output };
}

describe('pino-http request logging redaction', () => {
  let db;

  beforeEach(async () => {
    db = initDb(':memory:');
    await createUser(db, { username: 'student', password: 'correcthorse', role: 'user' });
  });

  afterEach(() => db.close());

  test('redacts cookie header values from logged request/response output', async () => {
    const { logger, getOutput } = createCapturingLogger();
    const app = createApp({ sessionSecret: 'test-secret', dbPath: ':memory:' }, db, logger);

    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ username: 'student', password: 'correcthorse' });
    expect(loginRes.status).toBe(200);

    const setCookieHeader = loginRes.headers['set-cookie'][0];
    const rawCookiePair = setCookieHeader.split(';')[0]; // e.g. "connect.sid=s%3A<secret>..."
    const rawCookieValue = rawCookiePair.split('=').slice(1).join('=');
    expect(rawCookieValue.length).toBeGreaterThan(10);

    await request(app).get('/api/health').set('Cookie', rawCookiePair);

    // Give the response 'finish' event handler a turn to flush its log line.
    await new Promise((resolve) => setTimeout(resolve, 50));

    const output = getOutput();
    expect(output.length).toBeGreaterThan(0);
    expect(output).not.toContain(rawCookieValue);
    expect(output).toContain('[Redacted]');
  });

  test('attributes each request line to the session user when there is one', async () => {
    const { logger, getOutput } = createCapturingLogger();
    const app = createApp({ sessionSecret: 'test-secret', dbPath: ':memory:' }, db, logger);

    const agent = request.agent(app);
    const login = await agent
      .post('/api/auth/login')
      .send({ username: 'student', password: 'correcthorse' });
    expect(login.status).toBe(200);
    const userId = login.body.id;

    await agent.get('/api/auth/me');
    await new Promise((resolve) => setTimeout(resolve, 50));

    const lines = getOutput()
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line));

    const meLine = lines.find((entry) => entry.req && entry.req.url === '/api/auth/me');
    expect(meLine).toBeDefined();
    expect(meLine.userId).toBe(userId);

    // A request with no session must not invent a user.
    const healthRes = await request(app).get('/api/health');
    expect(healthRes.status).toBe(200);
    await new Promise((resolve) => setTimeout(resolve, 50));

    const healthLine = getOutput()
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line))
      .find((entry) => entry.req && entry.req.url === '/api/health');
    expect(healthLine).toBeDefined();
    expect(healthLine.userId).toBeUndefined();
  });
});
