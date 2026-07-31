const express = require('express');
const fs = require('fs');
const path = require('path');
const { requireAuth, loadUser } = require('../middleware/auth');
const { resolveSafePath, PathTraversalError } = require('../lib/pathSafety');
const { checkAccess, getVisibleRootEntries } = require('../lib/permissionModel');

function statEntry(dirAbsolutePath, name) {
  const stat = fs.statSync(path.join(dirAbsolutePath, name));
  return {
    name,
    type: stat.isDirectory() ? 'directory' : 'file',
    size: stat.size,
    mtime: stat.mtime.toISOString(),
  };
}

function createFilesRouter(db, config) {
  const router = express.Router();
  router.use(requireAuth, loadUser(db));

  router.get('/list', (req, res, next) => {
    try {
      const requestedPath = req.query.path || '';
      const absolutePath = resolveSafePath(config.rootDir, requestedPath);

      if (requestedPath === '' && req.user.role !== 'admin') {
        const allNames = fs.readdirSync(absolutePath);
        const visibleNames = getVisibleRootEntries(db, req.user, allNames);
        const entries = visibleNames.map((name) => statEntry(absolutePath, name));
        return res.json({ path: requestedPath, entries });
      }

      if (requestedPath !== '' && checkAccess(db, req.user, requestedPath) === null) {
        return res.status(404).json({ error: 'Not found' });
      }

      const names = fs.readdirSync(absolutePath);
      const entries = names.map((name) => statEntry(absolutePath, name));
      res.json({ path: requestedPath, entries });
    } catch (err) {
      if (err instanceof PathTraversalError) {
        return res.status(400).json({ error: 'Invalid path' });
      }
      next(err);
    }
  });

  return router;
}

module.exports = { createFilesRouter };
