const http = require('http');
const { loadConfig } = require('./config');
const { createApp } = require('./app');
const logger = require('./logger');

function startServer(app, config) {
  const server = http.createServer(app);
  server.listen(config.port, config.host, () => {
    logger.info(`NAS dashboard listening on ${config.host}:${config.port}`);
  });
  return server;
}

if (require.main === module) {
  try {
    const config = loadConfig();
    logger.info(`Starting with ROOT_DIR=${config.rootDir}, PORT=${config.port}, HOST=${config.host}`);
    const app = createApp(config, null);
    startServer(app, config);
  } catch (error) {
    logger.error(`Failed to start server: ${error.message}`);
    process.exit(1);
  }
}

module.exports = { startServer };
