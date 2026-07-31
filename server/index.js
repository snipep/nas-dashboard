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
  const config = loadConfig();
  logger.info(`Starting with ROOT_DIR=${config.rootDir}, PORT=${config.port}, HOST=${config.host}`);
  const app = createApp(config, null);
  startServer(app, config);
}

module.exports = { startServer };
