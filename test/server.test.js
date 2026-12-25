const request = require('supertest');
const { createApp } = require('../server/app');
const { startServer } = require('../server/index');
const { initDb } = require('../server/db');

describe('unknown API routes', () => {
  test('return the JSON {error} convention rather than Express HTML or the SPA shell', async () => {
    const db = initDb(':memory:');
    const app = createApp({ rootDir: '/tmp', sessionSecret: 'x', dbPath: ':memory:' }, db);

    const res = await request(app).get('/api/definitely-not-a-route');
    expect(res.status).toBe(404);
    expect(res.headers['content-type']).toMatch(/application\/json/);
    expect(res.body).toEqual({ error: 'Not found' });

    db.close();
  });
});

describe('security headers', () => {
  test('are set without forcing HTTPS on plain-HTTP deployments', async () => {
    const db = initDb(':memory:');
    const app = createApp({ rootDir: '/tmp', sessionSecret: 'x', dbPath: ':memory:' }, db);

    const res = await request(app).get('/api/health');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['content-security-policy']).toContain("default-src 'self'");
    expect(res.headers['content-security-policy']).not.toContain('upgrade-insecure-requests');
    expect(res.headers['strict-transport-security']).toBeUndefined();
    expect(res.headers['x-powered-by']).toBeUndefined();

    db.close();
  });
});

describe('startServer', () => {
  test('binds to the configured host and an ephemeral port', (done) => {
    const config = { port: 0, host: '0.0.0.0', rootDir: '/tmp', sessionSecret: 'x' };
    const db = initDb(':memory:');
    const app = createApp(config, db);
    const server = startServer(app, config);
    server.on('listening', () => {
      const address = server.address();
      expect(address.address).toBe('0.0.0.0');
      server.close(() => {
        db.close();
        done();
      });
    });
  });
});
