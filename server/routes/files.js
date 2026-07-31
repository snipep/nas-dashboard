const express = require('express');
const fs = require('fs');
const path = require('path');
const { requireAuth, loadUser } = require('../middleware/auth');
const { resolveSafePath, PathTraversalError } = require('../lib/pathSafety');
const { checkAccess, getVisibleRootEntries } = require('../lib/permissionModel');
const { streamFile } = require('../lib/streaming');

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
      const relativePath = path.relative(path.resolve(config.rootDir), absolutePath);

      if (relativePath === '' && req.user.role !== 'admin') {
        const allNames = fs.readdirSync(absolutePath);
        const visibleNames = getVisibleRootEntries(db, req.user, allNames);
        const entries = visibleNames.map((name) => statEntry(absolutePath, name));
        return res.json({ path: relativePath, entries });
      }

      if (relativePath !== '' && checkAccess(db, req.user, relativePath) === null) {
        return res.status(404).json({ error: 'Not found' });
      }

      const stat = fs.statSync(absolutePath);
      if (!stat.isDirectory()) {
        return res.status(400).json({ error: 'Not a directory' });
      }

      const names = fs.readdirSync(absolutePath);
      const entries = names.map((name) => statEntry(absolutePath, name));
      res.json({ path: relativePath, entries });
    } catch (err) {
      if (err instanceof PathTraversalError) {
        return res.status(400).json({ error: 'Invalid path' });
      }
      next(err);
    }
  });

  function serveFile(req, res, next, { forceDownload }) {
    try {
      const requestedPath = req.query.path || '';
      const absolutePath = resolveSafePath(config.rootDir, requestedPath);
      const relativePath = path.relative(path.resolve(config.rootDir), absolutePath);
      const access = checkAccess(db, req.user, relativePath);
      if (access === null) {
        return res.status(404).json({ error: 'Not found' });
      }
      streamFile(req, res, absolutePath, { forceDownload });
    } catch (err) {
      if (err instanceof PathTraversalError) {
        return res.status(400).json({ error: 'Invalid path' });
      }
      next(err);
    }
  }

  router.get('/stream', (req, res, next) => serveFile(req, res, next, { forceDownload: false }));
  router.get('/download', (req, res, next) => serveFile(req, res, next, { forceDownload: true }));

  return router;
}

module.exports = { createFilesRouter };
