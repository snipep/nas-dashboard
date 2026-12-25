const path = require('path');
const express = require('express');
const helmet = require('helmet');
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
  // Only trust X-Forwarded-* when told how many proxies sit in front;
  // otherwise clients could spoof their IP and dodge the login rate limit.
  if (config.trustProxy) {
    app.set('trust proxy', config.trustProxy);
  }
  app.use(
    pinoHttp({
      logger,
      redact: ['req.headers.cookie', 'res.headers["set-cookie"]'],
      // The spec requires the acting user on every request line. The session
      // middleware runs after this one, so `req.session` is only populated by
      // the time the response-completion log line is serialized - which is
      // exactly when customProps is evaluated.
      customProps: (req) => ({ userId: req.session && req.session.userId }),
    })
  );
  app.use(
    helmet({
      // The app is commonly served over plain HTTP on a LAN/VPN, where
      // upgrading asset requests to HTTPS would leave a blank page. HSTS
      // belongs on the TLS-terminating proxy, if there is one.
      contentSecurityPolicy: { directives: { upgradeInsecureRequests: null } },
      strictTransportSecurity: false,
    })
  );
  app.use(express.json());

  app.use(
    session({
      store: new SQLiteSessionStore(db),
      secret: config.sessionSecret,
      resave: false,
      saveUninitialized: false,
      cookie: { httpOnly: true, sameSite: 'lax', secure: Boolean(config.cookieSecure), maxAge: 1000 * 60 * 60 * 24 * 7 },
    })
  );

  app.get('/api/health', (req, res) => {
    res.json({ status: 'ok' });
  });

  app.use('/api/auth', createAuthRouter(db));
  app.use('/api/files', createFilesRouter(db, config));
  app.use('/api/admin', createAdminRouter(db));

  // Unknown API routes must keep the app's JSON {error} convention rather than
  // falling through to Express's default HTML 404 / the SPA index.html.
  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

  const clientDist = path.join(__dirname, '..', 'client', 'dist');
  app.use(express.static(clientDist));
  app.get(/^(?!\/api).*/, (req, res) => {
    res.sendFile(path.join(clientDist, 'index.html'));
  });

  app.use(createErrorHandler(logger));

  return app;
}

module.exports = { createApp };
