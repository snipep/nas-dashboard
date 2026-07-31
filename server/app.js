const path = require('path');
const express = require('express');
const session = require('express-session');
const pinoHttp = require('pino-http');
const defaultLogger = require('./logger');
const { createAuthRouter } = require('./routes/auth');
const { createFilesRouter } = require('./routes/files');
const { createAdminRouter } = require('./routes/admin');
const { SQLiteSessionStore } = require('./lib/sqliteSessionStore');
const { createErrorHandler } = require('./middleware/errorHandler');

function createApp(config, db, logger = defaultLogger) {
  const app = express();
  app.use(pinoHttp({ logger, redact: ['req.headers.cookie', 'res.headers["set-cookie"]'] }));
  app.use(express.json());

  app.use(
    session({
      store: new SQLiteSessionStore(db),
      secret: config.sessionSecret,
      resave: false,
      saveUninitialized: false,
      cookie: { httpOnly: true, sameSite: 'lax', maxAge: 1000 * 60 * 60 * 24 * 7 },
    })
  );

  app.get('/api/health', (req, res) => {
    res.json({ status: 'ok' });
  });

  app.use('/api/auth', createAuthRouter(db));
  app.use('/api/files', createFilesRouter(db, config));
  app.use('/api/admin', createAdminRouter(db));

  const clientDist = path.join(__dirname, '..', 'client', 'dist');
  app.use(express.static(clientDist));
  app.get(/^(?!\/api).*/, (req, res) => {
    res.sendFile(path.join(clientDist, 'index.html'));
  });

  app.use(createErrorHandler(logger));

  return app;
}

module.exports = { createApp };
