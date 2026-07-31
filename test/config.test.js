const { loadConfig } = require('../server/config');

describe('loadConfig', () => {
  const REQUIRED_ENV = { ROOT_DIR: '/data', SESSION_SECRET: 'test-secret' };

  afterEach(() => {
    delete process.env.PORT;
    delete process.env.HOST;
    delete process.env.ROOT_DIR;
    delete process.env.SESSION_SECRET;
  });

  test('throws when ROOT_DIR is missing', () => {
    process.env.SESSION_SECRET = 'test-secret';
    expect(() => loadConfig()).toThrow(/ROOT_DIR/);
  });

  test('throws when SESSION_SECRET is missing', () => {
    process.env.ROOT_DIR = '/data';
    expect(() => loadConfig()).toThrow(/SESSION_SECRET/);
  });

  test('defaults PORT to 3000 and HOST to 0.0.0.0', () => {
    Object.assign(process.env, REQUIRED_ENV);
    const config = loadConfig();
    expect(config.port).toBe(3000);
    expect(config.host).toBe('0.0.0.0');
  });

  test('reads PORT and HOST from env when set', () => {
    Object.assign(process.env, REQUIRED_ENV, { PORT: '4500', HOST: '0.0.0.0' });
    const config = loadConfig();
    expect(config.port).toBe(4500);
    expect(config.host).toBe('0.0.0.0');
  });
});
