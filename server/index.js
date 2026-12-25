const http = require('http');
const { loadConfig } = require('./config');
const { initDb } = require('./db');
const { bootstrapAdmin } = require('./bootstrap');
const { createApp } = require('./app');
const logger = require('./logger');

function startServer(app, config) {
  const server = http.createServer(app);
  // Node aborts requests that take over 5 minutes to arrive, which would cut
  // off large uploads. Slow headers are still bounded by headersTimeout.
  server.requestTimeout = 0;
  server.listen(config.port, config.host, () => {
    logger.info(`NAS dashboard listening on ${config.host}:${config.port}`);
  });
  return server;
}

// Stop accepting connections, let in-flight requests finish, then close the
// database. Long-running streams are cut off after the grace period.
function installShutdownHandlers(server, db, graceMs = 8000) {
  let closing = false;
  const shutdown = (signal) => {
    if (closing) return;
    closing = true;
    logger.info(`Received ${signal}, shutting down`);
    server.close(() => {
      db.close();
      process.exit(0);
    });
    setTimeout(() => server.closeAllConnections(), graceMs).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

async function main() {
  const config = loadConfig();
  logger.info(`Starting with ROOT_DIR=${config.rootDir}, PORT=${config.port}, HOST=${config.host}`);
  const db = initDb(config.dbPath);
  await bootstrapAdmin(db, config, logger);
  const app = createApp(config, db);
  const server = startServer(app, config);
  installShutdownHandlers(server, db);
}

if (require.main === module) {
  main().catch((error) => {
    logger.error(`Failed to start server: ${error.message}`);
    process.exit(1);
  });
}

module.exports = { startServer };
