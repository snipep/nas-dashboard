const express = require('express');
const { requireAuth, loadUser, requireAdmin } = require('../middleware/auth');
const { createUser, listUsers, deleteUser, findById } = require('../models/users');
const { grantPermission, listPermissions, revokePermission } = require('../lib/permissionModel');

function createAdminRouter(db) {
  const router = express.Router();
  router.use(requireAuth, loadUser(db), requireAdmin);

  router.get('/users', (req, res) => {
    res.json(listUsers(db));
  });

  router.post('/users', async (req, res, next) => {
    try {
      const { username, password, role } = req.body || {};
      if (!username || !password || !['admin', 'user'].includes(role)) {
        return res.status(400).json({ error: 'username, password, and a valid role are required' });
      }
      const user = await createUser(db, { username, password, role });
      res.status(201).json(user);
    } catch (err) {
      if (err.code === 'SQLITE_CONSTRAINT_UNIQUE') {
        return res.status(409).json({ error: 'Username already exists' });
      }
      next(err);
    }
  });

  router.delete('/users/:id', (req, res) => {
    const targetId = Number(req.params.id);

    if (targetId === req.user.id) {
      return res.status(409).json({ error: 'Cannot delete your own account' });
    }

    const targetUser = findById(db, targetId);
    if (targetUser && targetUser.role === 'admin') {
      const adminCount = listUsers(db).filter((u) => u.role === 'admin').length;
      if (adminCount === 1) {
        return res.status(409).json({ error: 'Cannot delete the last remaining admin' });
      }
    }

    deleteUser(db, targetId);
    res.json({ ok: true });
  });

  router.get('/users/:id/permissions', (req, res) => {
    res.json(listPermissions(db, Number(req.params.id)));
  });

  router.post('/users/:id/permissions', (req, res, next) => {
    try {
      const { folderPath, access } = req.body || {};
      if (!folderPath || !['read', 'write'].includes(access)) {
        return res.status(400).json({ error: 'folderPath and a valid access level are required' });
      }
      const grant = grantPermission(db, { userId: Number(req.params.id), folderPath, access });
      res.status(201).json(grant);
    } catch (err) {
      if (err.code === 'SQLITE_CONSTRAINT_FOREIGNKEY') {
        return res.status(404).json({ error: 'User not found' });
      }
      next(err);
    }
  });

  router.delete('/permissions/:id', (req, res) => {
    revokePermission(db, Number(req.params.id));
    res.json({ ok: true });
  });

  return router;
}

module.exports = { createAdminRouter };
