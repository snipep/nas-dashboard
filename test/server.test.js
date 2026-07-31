const { createApp } = require('../server/app');
const { startServer } = require('../server/index');

describe('startServer', () => {
  test('binds to the configured host and an ephemeral port', (done) => {
    const config = { port: 0, host: '0.0.0.0', rootDir: '/tmp', sessionSecret: 'x' };
    const app = createApp(config, null);
    const server = startServer(app, config);
    server.on('listening', () => {
      const address = server.address();
      expect(address.address).toBe('0.0.0.0');
      server.close(done);
    });
  });
});
