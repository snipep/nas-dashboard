const path = require('path');

function loadConfig() {
  const missing = ['ROOT_DIR', 'SESSION_SECRET'].filter((key) => !process.env[key]);
  if (missing.length > 0) {
    throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
  }

  return {
    port: parseInt(process.env.PORT, 10) || 3000,
    host: process.env.HOST || '0.0.0.0',
    rootDir: process.env.ROOT_DIR,
    sessionSecret: process.env.SESSION_SECRET,
    adminUsername: process.env.ADMIN_USERNAME || null,
    adminPassword: process.env.ADMIN_PASSWORD || null,
    dbPath: process.env.DB_PATH || path.join(__dirname, '..', 'data', 'nas-dashboard.db'),
  };
}

module.exports = { loadConfig };
