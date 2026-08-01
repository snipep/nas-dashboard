const express = require('express');
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const { requireAuth, loadUser } = require('../middleware/auth');
const { resolveSafePath, PathTraversalError } = require('../lib/pathSafety');
const { checkAccess, getVisibleRootEntries } = require('../lib/permissionModel');
const { streamFile } = require('../lib/streaming');

// A single unreadable entry (dangling symlink, file deleted between readdir and
// stat, EACCES) must never take down the whole listing, so failures degrade to
// a sentinel entry instead of propagating.
async function statEntry(dirAbsolutePath, name) {
  try {
    const stat = await fs.promises.stat(path.join(dirAbsolutePath, name));
    return {
      name,
      type: stat.isDirectory() ? 'directory' : 'file',
      size: stat.size,
      mtime: stat.mtime.toISOString(),
    };
  } catch {
    return { name, type: 'unknown', size: 0, mtime: null };
  }
}

function statEntries(dirAbsolutePath, names) {
  return Promise.all(names.map((name) => statEntry(dirAbsolutePath, name)));
}

function createFilesRouter(db, config) {
  const router = express.Router();
  router.use(requireAuth, loadUser(db));

  // `req.log` is the per-request child logger attached by pino-http, so audit
  // lines inherit the request context (id, method, url) for free.
  function auditDenied(req, relativePath) {
    req.log.warn(
      { userId: req.user && req.user.id, username: req.user && req.user.username, path: relativePath },
      'Permission denied'
    );
  }

  function auditWrite(req, operation, details) {
    req.log.info(
      { userId: req.user.id, username: req.user.username, operation, ...details },
      `File operation: ${operation}`
    );
  }

  router.get('/list', async (req, res, next) => {
    try {
      const requestedPath = req.query.path || '';
      const absolutePath = resolveSafePath(config.rootDir, requestedPath);
      const relativePath = path.relative(path.resolve(config.rootDir), absolutePath);

      if (relativePath === '' && req.user.role !== 'admin') {
        const allNames = await fs.promises.readdir(absolutePath);
        const visibleNames = getVisibleRootEntries(db, req.user, allNames);
        const entries = await statEntries(absolutePath, visibleNames);
        return res.json({ path: relativePath, entries });
      }

      if (relativePath !== '' && checkAccess(db, req.user, relativePath) === null) {
        auditDenied(req, relativePath);
        return res.status(404).json({ error: 'Not found' });
      }

      const stat = await fs.promises.stat(absolutePath);
      if (!stat.isDirectory()) {
        return res.status(400).json({ error: 'Not a directory' });
      }

      const names = await fs.promises.readdir(absolutePath);
      const entries = await statEntries(absolutePath, names);
      res.json({ path: relativePath, entries });
    } catch (err) {
      if (err instanceof PathTraversalError) {
        return res.status(400).json({ error: 'Invalid path' });
      }
      if (err.code === 'ENOENT' || err.code === 'ENOTDIR') {
        return res.status(404).json({ error: 'Not found' });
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
        auditDenied(req, relativePath);
        return res.status(404).json({ error: 'Not found' });
      }
      streamFile(req, res, absolutePath, { forceDownload });
    } catch (err) {
      if (err instanceof PathTraversalError) {
        return res.status(400).json({ error: 'Invalid path' });
      }
      // A grant can cover a path that no longer exists on disk (typo, stale
      // listing, concurrent delete) - that's a 404, not a server error.
      if (err.code === 'ENOENT' || err.code === 'ENOTDIR') {
        return res.status(404).json({ error: 'Not found' });
      }
      next(err);
    }
  }

  router.get('/stream', (req, res, next) => serveFile(req, res, next, { forceDownload: false }));
  router.get('/download', (req, res, next) => serveFile(req, res, next, { forceDownload: true }));

  const upload = multer({
    limits: { fileSize: config.maxUploadSizeBytes },
    // multer defaults to latin1 for multipart filenames, so a UTF-8 name
    // ("café.txt") is stored byte-for-byte as mojibake ("cafÃ©.txt"). Browsers
    // have sent these as UTF-8 for years; without this the RFC 5987 download
    // header faithfully re-encodes the already-corrupted on-disk name.
    defParamCharset: 'utf8',
    storage: multer.diskStorage({
      destination: (req, file, cb) => {
        try {
          const targetDir = req.query.path || '';
          const absoluteDir = resolveSafePath(config.rootDir, targetDir);
          const relativeDir = path.relative(path.resolve(config.rootDir), absoluteDir);
          if (checkAccess(db, req.user, relativeDir) !== 'write') {
            auditDenied(req, relativeDir);
            return cb(new Error('Forbidden'));
          }
          cb(null, absoluteDir);
        } catch (err) {
          cb(err);
        }
      },
      filename: (req, file, cb) => {
        const safeName = path.basename(file.originalname);
        if (!safeName || safeName === '.' || safeName === '..') {
          return cb(new Error('Invalid filename'));
        }
        cb(null, safeName);
      },
    }),
  });

  router.post('/upload', (req, res, next) => {
    upload.single('file')(req, res, (err) => {
      if (err) {
        if (err instanceof PathTraversalError) {
          return res.status(400).json({ error: 'Invalid path' });
        }
        if (err.code === 'LIMIT_FILE_SIZE') {
          return res.status(413).json({ error: 'File exceeds maximum upload size' });
        }
        if (err.message === 'Forbidden') {
          return res.status(403).json({ error: 'Write access required' });
        }
        if (err.message === 'Invalid filename') {
          return res.status(400).json({ error: 'Invalid filename' });
        }
        return next(err);
      }
      if (!req.file) {
        return res.status(400).json({ error: 'No file uploaded' });
      }
      auditWrite(req, 'upload', {
        path: path.join(req.query.path || '', req.file.filename),
        size: req.file.size,
      });
      res.json({ ok: true, name: req.file.filename, size: req.file.size });
    });
  });

  function requireWrite(req, res, relativePath) {
    if (checkAccess(db, req.user, relativePath) !== 'write') {
      auditDenied(req, relativePath);
      res.status(403).json({ error: 'Write access required' });
      return false;
    }
    return true;
  }

  function resolveRelative(requestedPath) {
    const absolutePath = resolveSafePath(config.rootDir, requestedPath);
    const relativePath = path.relative(path.resolve(config.rootDir), absolutePath);
    return { absolutePath, relativePath };
  }

  router.post('/mkdir', (req, res, next) => {
    try {
      const { path: targetPath } = req.body || {};
      if (!targetPath) return res.status(400).json({ error: 'path is required' });
      const { absolutePath, relativePath } = resolveRelative(targetPath);
      if (!requireWrite(req, res, relativePath)) return;
      fs.mkdirSync(absolutePath, { recursive: false });
      auditWrite(req, 'mkdir', { path: relativePath });
      res.json({ ok: true });
    } catch (err) {
      if (err instanceof PathTraversalError) return res.status(400).json({ error: 'Invalid path' });
      next(err);
    }
  });

  router.post('/rename', (req, res, next) => {
    try {
      const { path: targetPath, newName } = req.body || {};
      if (!targetPath || !newName) return res.status(400).json({ error: 'path and newName are required' });
      const safeNewName = path.basename(newName);
      if (!safeNewName || safeNewName === '.' || safeNewName === '..') {
        return res.status(400).json({ error: 'Invalid newName' });
      }
      const { absolutePath: absoluteOld, relativePath: relativeOld } = resolveRelative(targetPath);
      if (relativeOld === '') {
        return res.status(400).json({ error: 'Cannot operate on the root directory' });
      }
      if (!requireWrite(req, res, relativeOld)) return;
      const absoluteNew = path.join(path.dirname(absoluteOld), safeNewName);
      fs.renameSync(absoluteOld, absoluteNew);
      auditWrite(req, 'rename', { path: relativeOld, newName: safeNewName });
      res.json({ ok: true });
    } catch (err) {
      if (err instanceof PathTraversalError) return res.status(400).json({ error: 'Invalid path' });
      next(err);
    }
  });

  router.post('/move', (req, res, next) => {
    try {
      const { from, to } = req.body || {};
      if (!from || !to) return res.status(400).json({ error: 'from and to are required' });
      const { absolutePath: absoluteFrom, relativePath: relativeFrom } = resolveRelative(from);
      const { absolutePath: absoluteTo, relativePath: relativeTo } = resolveRelative(to);
      if (relativeFrom === '') {
        return res.status(400).json({ error: 'Cannot operate on the root directory' });
      }
      if (relativeTo === '') {
        return res.status(400).json({ error: 'Cannot operate on the root directory' });
      }
      if (!requireWrite(req, res, relativeFrom)) return;
      if (checkAccess(db, req.user, relativeTo) !== 'write') {
        auditDenied(req, relativeTo);
        return res.status(403).json({ error: 'Write access required on destination' });
      }
      fs.renameSync(absoluteFrom, absoluteTo);
      auditWrite(req, 'move', { from: relativeFrom, to: relativeTo });
      res.json({ ok: true });
    } catch (err) {
      if (err instanceof PathTraversalError) return res.status(400).json({ error: 'Invalid path' });
      next(err);
    }
  });

  router.delete('/delete', (req, res, next) => {
    try {
      const { path: targetPath } = req.body || {};
      if (!targetPath) return res.status(400).json({ error: 'path is required' });
      const { absolutePath, relativePath } = resolveRelative(targetPath);
      if (relativePath === '') {
        return res.status(400).json({ error: 'Cannot operate on the root directory' });
      }
      if (!requireWrite(req, res, relativePath)) return;
      fs.rmSync(absolutePath, { recursive: true, force: false });
      auditWrite(req, 'delete', { path: relativePath });
      res.json({ ok: true });
    } catch (err) {
      if (err instanceof PathTraversalError) return res.status(400).json({ error: 'Invalid path' });
      next(err);
    }
  });

  return router;
}

module.exports = { createFilesRouter };
