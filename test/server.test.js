const { createApp } = require('../server/app');
const { startServer } = require('../server/index');
const { initDb } = require('../server/db');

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
