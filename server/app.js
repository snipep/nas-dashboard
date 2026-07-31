const express = require('express');
const session = require('express-session');
const { createAuthRouter } = require('./routes/auth');
const { createFilesRouter } = require('./routes/files');
const { createAdminRouter } = require('./routes/admin');
const { SQLiteSessionStore } = require('./lib/sqliteSessionStore');

function createApp(config, db) {
  const app = express();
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

  return app;
}

module.exports = { createApp };
