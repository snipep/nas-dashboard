const express = require('express');
const { findByUsername, verifyPassword } = require('../models/users');
const { requireAuth, loadUser } = require('../middleware/auth');

function createAuthRouter(db) {
  const router = express.Router();

  router.post('/login', async (req, res, next) => {
    try {
      const { username, password } = req.body || {};
      const user = username ? findByUsername(db, username) : null;
      if (!user || !(await verifyPassword(user, password || ''))) {
        // Never log the submitted password, only who tried.
        req.log.warn({ username: username || null }, 'Login failed');
        return res.status(401).json({ error: 'Invalid username or password' });
      }
      req.session.userId = user.id;
      req.log.info({ userId: user.id, username: user.username }, 'Login succeeded');
      res.json({ id: user.id, username: user.username, role: user.role });
    } catch (err) {
      next(err);
    }
  });

  router.post('/logout', (req, res) => {
    req.session.destroy(() => {
      res.json({ ok: true });
    });
  });

  router.get('/me', requireAuth, loadUser(db), (req, res) => {
    res.json({ id: req.user.id, username: req.user.username, role: req.user.role });
  });

  return router;
}

module.exports = { createAuthRouter };
