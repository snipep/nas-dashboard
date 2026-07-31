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

  beforeEach(() => {
    db = initDb(':memory:');
    createUser(db, { username: 'student', password: 'correcthorse', role: 'user' });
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
});
