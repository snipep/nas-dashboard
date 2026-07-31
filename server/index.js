const http = require('http');
const { loadConfig } = require('./config');
const { initDb } = require('./db');
const { bootstrapAdmin } = require('./bootstrap');
const { createApp } = require('./app');
const logger = require('./logger');

function startServer(app, config) {
  const server = http.createServer(app);
  server.listen(config.port, config.host, () => {
    logger.info(`NAS dashboard listening on ${config.host}:${config.port}`);
  });
  return server;
}

async function main() {
  const config = loadConfig();
  logger.info(`Starting with ROOT_DIR=${config.rootDir}, PORT=${config.port}, HOST=${config.host}`);
  const db = initDb(config.dbPath);
  await bootstrapAdmin(db, config, logger);
  const app = createApp(config, db);
  startServer(app, config);
}

if (require.main === module) {
  main().catch((error) => {
    logger.error(`Failed to start server: ${error.message}`);
    process.exit(1);
  });
}

module.exports = { startServer };
