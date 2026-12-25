const express = require('express');
const { rateLimit } = require('express-rate-limit');
const { findByUsername, verifyPassword } = require('../models/users');
const { requireAuth, loadUser } = require('../middleware/auth');

function createAuthRouter(db) {
  const router = express.Router();

  // Slows password guessing. Successful logins don't count towards the limit.
  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 20,
    skipSuccessfulRequests: true,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'Too many failed login attempts. Try again later.' },
  });

  router.post('/login', loginLimiter, async (req, res, next) => {
    try {
      const { username, password } = req.body || {};
      const user = username ? findByUsername(db, username) : null;
      if (!user || !(await verifyPassword(user, password || ''))) {
        // Never log the submitted password, only who tried.
        req.log.warn({ username: username || null }, 'Login failed');
        return res.status(401).json({ error: 'Invalid username or password' });
      }
      // Issue a fresh session ID on login to prevent session fixation.
      await new Promise((resolve, reject) => {
        req.session.regenerate((err) => (err ? reject(err) : resolve()));
      });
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
