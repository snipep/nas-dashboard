const express = require('express');
const { findByUsername, verifyPassword } = require('../models/users');
const { requireAuth, loadUser } = require('../middleware/auth');

function createAuthRouter(db) {
  const router = express.Router();

  router.post('/login', (req, res) => {
    const { username, password } = req.body || {};
    const user = username ? findByUsername(db, username) : null;
    if (!user || !verifyPassword(user, password || '')) {
      return res.status(401).json({ error: 'Invalid username or password' });
    }
    req.session.userId = user.id;
    res.json({ id: user.id, username: user.username, role: user.role });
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
