const path = require('path');

function loadConfig() {
  const missing = ['ROOT_DIR', 'SESSION_SECRET'].filter((key) => !process.env[key]);
  if (missing.length > 0) {
    throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
  }

  // Defaults to 10 GB: the primary use case is uploading large video files,
  // but an unbounded limit lets any write-granted user fill ROOT_DIR (the whole
  // NAS pool, shared with other workloads) in a single request.
  const maxUploadSizeMb = parseInt(process.env.MAX_UPLOAD_SIZE_MB, 10) || 10240;

  return {
    port: parseInt(process.env.PORT, 10) || 3000,
    maxUploadSizeMb,
    maxUploadSizeBytes: maxUploadSizeMb * 1024 * 1024,
    host: process.env.HOST || '0.0.0.0',
    rootDir: process.env.ROOT_DIR,
    sessionSecret: process.env.SESSION_SECRET,
    adminUsername: process.env.ADMIN_USERNAME || null,
    adminPassword: process.env.ADMIN_PASSWORD || null,
    trustProxy: parseInt(process.env.TRUST_PROXY, 10) || 0,
    cookieSecure: process.env.COOKIE_SECURE === 'true',
    dbPath: process.env.DB_PATH || path.join(__dirname, '..', 'data', 'nas-dashboard.db'),
  };
}

module.exports = { loadConfig };
