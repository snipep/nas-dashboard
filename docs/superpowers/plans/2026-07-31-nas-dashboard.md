# NAS Web Dashboard Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a Dockerized, self-authenticating NAS file dashboard (Node/Express + React) with per-user/per-folder permissions, seekable video streaming, and streamed upload/download, replacing the network-share-only workflow.

**Architecture:** A single Express process serves both a JSON API (auth, file browsing/streaming/ops, admin user management) and the pre-built React static frontend, backed by SQLite for users/permissions and a SQLite-backed session store. All file access is gated by resolving the requested path safely under a configurable `ROOT_DIR` and checking the requesting user's folder permissions before touching the filesystem.

**Tech Stack:** Node.js 20, Express 4, better-sqlite3, bcrypt, express-session + connect-sqlite3, multer (disk storage), pino (logging), mime-types; React 18 + Vite + React Router v6 on the frontend; Jest + supertest for backend tests, Vitest + React Testing Library for frontend tests.

## Global Constraints

- `PORT` — configurable via env var, default `3000`. Never hardcode a port.
- `HOST` — configurable via env var, default `0.0.0.0`. Must never default to `127.0.0.1`/`localhost` — the app must be reachable over the network, not just from inside its own container.
- `ROOT_DIR` — required env var, the NAS storage root to serve. Never a hardcoded path in code.
- `SESSION_SECRET` — required env var, no default.
- `ADMIN_USERNAME` / `ADMIN_PASSWORD` — required only on first run (when no users exist yet); the app refuses to start in that specific case if they're missing.
- Persistence is SQLite only — no external database service.
- Uploads and downloads/streams must use Node streams (`fs.createReadStream`/disk-based `multer` storage) — never buffer a whole file into memory.
- Every filesystem path derived from user input must be validated against path traversal before any `fs` call touches it.
- All logging goes to stdout (via `pino`), structured, readable by `docker logs`/`journalctl`. No stack traces are ever sent to HTTP clients.
- Video is direct-served with HTTP Range/206 support — no transcoding.

---

## File Structure

```
NAS-UI/
  package.json                     # backend deps + scripts
  jest.config.js
  .env.example
  Dockerfile
  docker-compose.yml
  server/
    index.js                       # entrypoint: loads config, wires everything, listens
    app.js                         # createApp(config, db) -> express app
    config.js                      # loadConfig()
    logger.js                      # pino logger instance
    db.js                          # initDb(dbPath) -> better-sqlite3 instance + schema
    bootstrap.js                   # bootstrapAdmin(db, config, logger)
    models/
      users.js                     # user CRUD + password verification
    lib/
      pathSafety.js                # resolveSafePath, PathTraversalError
      permissionModel.js           # folder grant CRUD + checkAccess + root visibility
      streaming.js                 # streamFile() Range/206 helper
    middleware/
      auth.js                      # requireAuth, loadUser, requireAdmin
      errorHandler.js              # centralized error -> JSON mapper
    routes/
      auth.js                      # /api/auth/*
      files.js                     # /api/files/*
      admin.js                     # /api/admin/*
  test/
    config.test.js
    db.test.js
    bootstrap.test.js
    pathSafety.test.js
    permissionModel.test.js
    auth.test.js
    files.list.test.js
    files.stream.test.js
    files.upload.test.js
    files.ops.test.js
    admin.test.js
  client/
    package.json                   # frontend deps + scripts (Vite)
    vite.config.js
    index.html
    src/
      main.jsx
      App.jsx
      api/client.js                # fetch wrapper, credentials: 'include'
      context/AuthContext.jsx
      pages/LoginPage.jsx
      pages/DashboardPage.jsx
      pages/AdminPage.jsx
      components/FileBrowser.jsx
      components/Breadcrumbs.jsx
      components/UploadButton.jsx
      components/MediaViewer.jsx
      __tests__/
        App.test.jsx
        FileBrowser.test.jsx
        AdminPage.test.jsx
```

---

### Task 1: Config, Logger, Express Skeleton, Server Bootstrap

**Files:**
- Create: `package.json`
- Create: `jest.config.js`
- Create: `server/config.js`
- Create: `server/logger.js`
- Create: `server/app.js`
- Create: `server/index.js`
- Test: `test/config.test.js`
- Test: `test/server.test.js`

**Interfaces:**
- Produces: `loadConfig(): { port: number, host: string, rootDir: string, sessionSecret: string, adminUsername: string|null, adminPassword: string|null, dbPath: string }` (throws `Error` if `ROOT_DIR` or `SESSION_SECRET` missing)
- Produces: `logger` (default export of `server/logger.js`, a pino instance with `.info()`, `.warn()`, `.error()`)
- Produces: `createApp(config, db): express.Application` — at this stage, `db` is unused (accepted for forward compatibility with Task 2+) and the app only has a `GET /api/health` route returning `{status: 'ok'}`
- Produces: `startServer(app, config): http.Server` — calls `app.listen(config.port, config.host, callback)`, logs the bound address, returns the `http.Server` instance

- [ ] **Step 1: Initialize package.json and install dependencies**

```bash
cd /Users/apple/Documents/PersonalProject/NAS-UI
npm init -y
npm install express better-sqlite3 bcrypt express-session connect-sqlite3 multer mime-types pino pino-http
npm install --save-dev jest supertest
```

Edit `package.json` to add:
```json
{
  "scripts": {
    "start": "node server/index.js",
    "test": "jest"
  }
}
```

- [ ] **Step 2: Write `jest.config.js`**

```js
module.exports = {
  testEnvironment: 'node',
  testMatch: ['**/test/**/*.test.js'],
};
```

- [ ] **Step 3: Write the failing test for config**

`test/config.test.js`:
```js
const { loadConfig } = require('../server/config');

describe('loadConfig', () => {
  const REQUIRED_ENV = { ROOT_DIR: '/data', SESSION_SECRET: 'test-secret' };

  afterEach(() => {
    delete process.env.PORT;
    delete process.env.HOST;
    delete process.env.ROOT_DIR;
    delete process.env.SESSION_SECRET;
  });

  test('throws when ROOT_DIR is missing', () => {
    process.env.SESSION_SECRET = 'test-secret';
    expect(() => loadConfig()).toThrow(/ROOT_DIR/);
  });

  test('throws when SESSION_SECRET is missing', () => {
    process.env.ROOT_DIR = '/data';
    expect(() => loadConfig()).toThrow(/SESSION_SECRET/);
  });

  test('defaults PORT to 3000 and HOST to 0.0.0.0', () => {
    Object.assign(process.env, REQUIRED_ENV);
    const config = loadConfig();
    expect(config.port).toBe(3000);
    expect(config.host).toBe('0.0.0.0');
  });

  test('reads PORT and HOST from env when set', () => {
    Object.assign(process.env, REQUIRED_ENV, { PORT: '4500', HOST: '0.0.0.0' });
    const config = loadConfig();
    expect(config.port).toBe(4500);
    expect(config.host).toBe('0.0.0.0');
  });
});
```

- [ ] **Step 4: Run test to verify it fails**

Run: `npx jest test/config.test.js`
Expected: FAIL with "Cannot find module '../server/config'"

- [ ] **Step 5: Write `server/config.js`**

```js
const path = require('path');

function loadConfig() {
  const missing = ['ROOT_DIR', 'SESSION_SECRET'].filter((key) => !process.env[key]);
  if (missing.length > 0) {
    throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
  }

  return {
    port: parseInt(process.env.PORT, 10) || 3000,
    host: process.env.HOST || '0.0.0.0',
    rootDir: process.env.ROOT_DIR,
    sessionSecret: process.env.SESSION_SECRET,
    adminUsername: process.env.ADMIN_USERNAME || null,
    adminPassword: process.env.ADMIN_PASSWORD || null,
    dbPath: process.env.DB_PATH || path.join(__dirname, '..', 'data', 'nas-dashboard.db'),
  };
}

module.exports = { loadConfig };
```

- [ ] **Step 6: Run test to verify it passes**

Run: `npx jest test/config.test.js`
Expected: PASS (4 tests)

- [ ] **Step 7: Write `server/logger.js`**

```js
const pino = require('pino');

const logger = pino({
  level: process.env.LOG_LEVEL || 'info',
});

module.exports = logger;
```

- [ ] **Step 8: Write `server/app.js`**

```js
const express = require('express');

function createApp(config, db) {
  const app = express();
  app.use(express.json());

  app.get('/api/health', (req, res) => {
    res.json({ status: 'ok' });
  });

  return app;
}

module.exports = { createApp };
```

- [ ] **Step 9: Write `server/index.js`**

```js
const http = require('http');
const { loadConfig } = require('./config');
const { createApp } = require('./app');
const logger = require('./logger');

function startServer(app, config) {
  const server = http.createServer(app);
  server.listen(config.port, config.host, () => {
    logger.info(`NAS dashboard listening on ${config.host}:${config.port}`);
  });
  return server;
}

if (require.main === module) {
  const config = loadConfig();
  logger.info(`Starting with ROOT_DIR=${config.rootDir}, PORT=${config.port}, HOST=${config.host}`);
  const app = createApp(config, null);
  startServer(app, config);
}

module.exports = { startServer };
```

- [ ] **Step 10: Write the failing test for server bootstrap**

`test/server.test.js`:
```js
const { createApp } = require('../server/app');
const { startServer } = require('../server/index');

describe('startServer', () => {
  test('binds to the configured host and an ephemeral port', (done) => {
    const config = { port: 0, host: '0.0.0.0', rootDir: '/tmp', sessionSecret: 'x' };
    const app = createApp(config, null);
    const server = startServer(app, config);
    server.on('listening', () => {
      const address = server.address();
      expect(address.address).toBe('0.0.0.0');
      server.close(done);
    });
  });
});
```

- [ ] **Step 11: Run test to verify it fails, then passes**

Run: `npx jest test/server.test.js`
Expected: initially may fail if `server/index.js` doesn't export `startServer` yet; after Step 9's code is in place, run again and expect PASS (1 test).

- [ ] **Step 12: Commit**

```bash
git add package.json package-lock.json jest.config.js server/config.js server/logger.js server/app.js server/index.js test/config.test.js test/server.test.js
git commit -m "feat: add config loader, logger, and Express server bootstrap"
```

---

### Task 2: SQLite Database Initialization

**Files:**
- Create: `server/db.js`
- Test: `test/db.test.js`

**Interfaces:**
- Consumes: none (standalone module)
- Produces: `initDb(dbPath): Database` — a `better-sqlite3` instance with `users` and `folder_permissions` tables created if not present. Pass `':memory:'` as `dbPath` for tests.

- [ ] **Step 1: Write the failing test**

`test/db.test.js`:
```js
const { initDb } = require('../server/db');

describe('initDb', () => {
  test('creates users and folder_permissions tables', () => {
    const db = initDb(':memory:');
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table'")
      .all()
      .map((row) => row.name);
    expect(tables).toContain('users');
    expect(tables).toContain('folder_permissions');
    db.close();
  });

  test('users table enforces unique username', () => {
    const db = initDb(':memory:');
    db.prepare(
      "INSERT INTO users (username, password_hash, role) VALUES ('a', 'hash', 'user')"
    ).run();
    expect(() =>
      db
        .prepare("INSERT INTO users (username, password_hash, role) VALUES ('a', 'hash2', 'admin')")
        .run()
    ).toThrow();
    db.close();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx jest test/db.test.js`
Expected: FAIL with "Cannot find module '../server/db'"

- [ ] **Step 3: Write `server/db.js`**

```js
const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

function initDb(dbPath) {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('admin', 'user')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS folder_permissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      folder_path TEXT NOT NULL,
      access TEXT NOT NULL CHECK(access IN ('read', 'write'))
    );
  `);
  return db;
}

module.exports = { initDb };
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx jest test/db.test.js`
Expected: PASS (2 tests)

- [ ] **Step 5: Commit**

```bash
git add server/db.js test/db.test.js
git commit -m "feat: add SQLite schema initialization for users and folder_permissions"
```

---

### Task 3: User Model + First-Run Admin Bootstrap

**Files:**
- Create: `server/models/users.js`
- Create: `server/bootstrap.js`
- Test: `test/bootstrap.test.js`

**Interfaces:**
- Consumes: `initDb` from `server/db.js` (Task 2)
- Produces (`server/models/users.js`):
  - `createUser(db, { username, password, role }): { id, username, role }`
  - `findByUsername(db, username): { id, username, password_hash, role, created_at } | undefined`
  - `findById(db, id): { id, username, password_hash, role, created_at } | undefined`
  - `listUsers(db): Array<{ id, username, role, created_at }>` (no password_hash)
  - `deleteUser(db, id): void`
  - `countUsers(db): number`
  - `verifyPassword(user, plainPassword): boolean`
- Produces (`server/bootstrap.js`): `bootstrapAdmin(db, config, logger): void` — throws if no users exist and `config.adminUsername`/`config.adminPassword` are missing; otherwise creates the admin user when the table is empty, no-ops if any user already exists.

- [ ] **Step 1: Write `server/models/users.js`**

```js
const bcrypt = require('bcrypt');

function createUser(db, { username, password, role }) {
  const passwordHash = bcrypt.hashSync(password, 10);
  const info = db
    .prepare('INSERT INTO users (username, password_hash, role) VALUES (?, ?, ?)')
    .run(username, passwordHash, role);
  return { id: info.lastInsertRowid, username, role };
}

function findByUsername(db, username) {
  return db.prepare('SELECT * FROM users WHERE username = ?').get(username);
}

function findById(db, id) {
  return db.prepare('SELECT * FROM users WHERE id = ?').get(id);
}

function listUsers(db) {
  return db.prepare('SELECT id, username, role, created_at FROM users').all();
}

function deleteUser(db, id) {
  db.prepare('DELETE FROM users WHERE id = ?').run(id);
}

function countUsers(db) {
  return db.prepare('SELECT COUNT(*) AS count FROM users').get().count;
}

function verifyPassword(user, plainPassword) {
  return bcrypt.compareSync(plainPassword, user.password_hash);
}

module.exports = {
  createUser,
  findByUsername,
  findById,
  listUsers,
  deleteUser,
  countUsers,
  verifyPassword,
};
```

- [ ] **Step 2: Write the failing test for bootstrap**

`test/bootstrap.test.js`:
```js
const { initDb } = require('../server/db');
const { bootstrapAdmin } = require('../server/bootstrap');
const { countUsers, findByUsername, verifyPassword } = require('../server/models/users');

const silentLogger = { info: () => {}, warn: () => {}, error: () => {} };

describe('bootstrapAdmin', () => {
  test('creates admin user when table is empty and creds are set', () => {
    const db = initDb(':memory:');
    bootstrapAdmin(db, { adminUsername: 'admin', adminPassword: 'secret123' }, silentLogger);
    expect(countUsers(db)).toBe(1);
    const admin = findByUsername(db, 'admin');
    expect(admin.role).toBe('admin');
    expect(verifyPassword(admin, 'secret123')).toBe(true);
    db.close();
  });

  test('throws when table is empty and creds are missing', () => {
    const db = initDb(':memory:');
    expect(() => bootstrapAdmin(db, { adminUsername: null, adminPassword: null }, silentLogger)).toThrow(
      /ADMIN_USERNAME/
    );
    db.close();
  });

  test('does nothing when a user already exists', () => {
    const db = initDb(':memory:');
    db.prepare("INSERT INTO users (username, password_hash, role) VALUES ('x', 'h', 'user')").run();
    bootstrapAdmin(db, { adminUsername: 'admin', adminPassword: 'secret123' }, silentLogger);
    expect(countUsers(db)).toBe(1);
    db.close();
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npx jest test/bootstrap.test.js`
Expected: FAIL with "Cannot find module '../server/bootstrap'"

- [ ] **Step 4: Write `server/bootstrap.js`**

```js
const { countUsers, createUser } = require('./models/users');

function bootstrapAdmin(db, config, logger) {
  if (countUsers(db) > 0) {
    return;
  }
  if (!config.adminUsername || !config.adminPassword) {
    throw new Error(
      'No users exist and ADMIN_USERNAME/ADMIN_PASSWORD are not set. Refusing to start with no way to log in.'
    );
  }
  createUser(db, { username: config.adminUsername, password: config.adminPassword, role: 'admin' });
  logger.info(`Bootstrapped admin user "${config.adminUsername}"`);
}

module.exports = { bootstrapAdmin };
```

- [ ] **Step 5: Run test to verify it passes**

Run: `npx jest test/bootstrap.test.js`
Expected: PASS (3 tests)

- [ ] **Step 6: Commit**

```bash
git add server/models/users.js server/bootstrap.js test/bootstrap.test.js
git commit -m "feat: add user model and first-run admin bootstrap"
```

---

### Task 4: Path Safety Module

**Files:**
- Create: `server/lib/pathSafety.js`
- Test: `test/pathSafety.test.js`

**Interfaces:**
- Consumes: none
- Produces: `resolveSafePath(rootDir, relativePath): string` (absolute path, guaranteed inside `rootDir`) — throws `PathTraversalError` otherwise. `class PathTraversalError extends Error {}` is exported.

- [ ] **Step 1: Write the failing test**

`test/pathSafety.test.js`:
```js
const os = require('os');
const path = require('path');
const fs = require('fs');
const { resolveSafePath, PathTraversalError } = require('../server/lib/pathSafety');

describe('resolveSafePath', () => {
  let root;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'nas-test-'));
    fs.mkdirSync(path.join(root, 'CatCourse'));
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  test('resolves a valid relative path inside root', () => {
    const resolved = resolveSafePath(root, 'CatCourse');
    expect(resolved).toBe(path.join(root, 'CatCourse'));
  });

  test('resolves the root itself for an empty path', () => {
    expect(resolveSafePath(root, '')).toBe(path.resolve(root));
  });

  test('throws on ../ traversal', () => {
    expect(() => resolveSafePath(root, '../etc/passwd')).toThrow(PathTraversalError);
  });

  test('throws on nested ../ traversal', () => {
    expect(() => resolveSafePath(root, 'CatCourse/../../etc/passwd')).toThrow(PathTraversalError);
  });

  test('throws on an absolute path escaping root', () => {
    expect(() => resolveSafePath(root, '/etc/passwd')).toThrow(PathTraversalError);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx jest test/pathSafety.test.js`
Expected: FAIL with "Cannot find module '../server/lib/pathSafety'"

- [ ] **Step 3: Write `server/lib/pathSafety.js`**

```js
const path = require('path');

class PathTraversalError extends Error {}

function resolveSafePath(rootDir, relativePath) {
  const resolvedRoot = path.resolve(rootDir);
  const resolved = path.resolve(resolvedRoot, relativePath || '');
  const relative = path.relative(resolvedRoot, resolved);

  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new PathTraversalError(`Path escapes root: ${relativePath}`);
  }

  return resolved;
}

module.exports = { resolveSafePath, PathTraversalError };
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx jest test/pathSafety.test.js`
Expected: PASS (5 tests)

- [ ] **Step 5: Commit**

```bash
git add server/lib/pathSafety.js test/pathSafety.test.js
git commit -m "feat: add path traversal protection"
```

---

### Task 5: Folder Permission Model

**Files:**
- Create: `server/lib/permissionModel.js`
- Test: `test/permissionModel.test.js`

**Interfaces:**
- Consumes: `initDb` (Task 2), `createUser` (Task 3, used only in tests to set up fixture users)
- Produces:
  - `normalizeFolderPath(folderPath): string` — strips leading/trailing slashes, converts backslashes to forward slashes
  - `grantPermission(db, { userId, folderPath, access }): { id, userId, folderPath, access }`
  - `listPermissions(db, userId): Array<{ id, user_id, folder_path, access }>`
  - `revokePermission(db, permissionId): void`
  - `checkAccess(db, user, relativePath): 'read' | 'write' | null` — `user` is a row from `models/users.js` (has `.role`, `.id`). Admins always get `'write'`. Non-admins get the access level of the longest matching folder grant (exact match or `relativePath` starting with `grantPath + '/'`), preferring `'write'` over `'read'` if multiple grants match at the same depth. Returns `null` if nothing matches.
  - `getVisibleRootEntries(db, user, allRootEntryNames): Array<string>` — for a non-admin user, returns the subset of `allRootEntryNames` (directory names that actually exist at NAS root) that are the top-level path segment of at least one of the user's grants. Used only when listing the root directory, so non-admin users can see which top-level folders they're allowed into without needing a grant on `''` itself.

- [ ] **Step 1: Write the failing test**

`test/permissionModel.test.js`:
```js
const { initDb } = require('../server/db');
const { createUser } = require('../server/models/users');
const {
  grantPermission,
  listPermissions,
  revokePermission,
  checkAccess,
  getVisibleRootEntries,
} = require('../server/lib/permissionModel');

describe('permissionModel', () => {
  let db, admin, user;

  beforeEach(() => {
    db = initDb(':memory:');
    admin = createUser(db, { username: 'admin', password: 'x', role: 'admin' });
    user = createUser(db, { username: 'student', password: 'x', role: 'user' });
  });

  afterEach(() => db.close());

  test('admin always gets write access', () => {
    expect(checkAccess(db, { ...admin, role: 'admin' }, 'anything/at/all')).toBe('write');
  });

  test('user with no grants gets null', () => {
    expect(checkAccess(db, user, 'CatCourse')).toBeNull();
  });

  test('exact folder grant matches', () => {
    grantPermission(db, { userId: user.id, folderPath: 'CatCourse', access: 'read' });
    expect(checkAccess(db, user, 'CatCourse')).toBe('read');
  });

  test('grant covers nested subfolders, including newly created ones', () => {
    grantPermission(db, { userId: user.id, folderPath: 'CatCourse', access: 'write' });
    expect(checkAccess(db, user, 'CatCourse/DILR Lectures')).toBe('write');
    expect(checkAccess(db, user, 'CatCourse/Quant Lecture/Time Speed Distance')).toBe('write');
    expect(checkAccess(db, user, 'CatCourse/NewBatch2026')).toBe('write');
  });

  test('grant does not leak into a sibling folder with a similar name', () => {
    grantPermission(db, { userId: user.id, folderPath: 'CatCourse', access: 'read' });
    expect(checkAccess(db, user, 'CatCourseExtra')).toBeNull();
  });

  test('unrelated path outside any grant returns null', () => {
    grantPermission(db, { userId: user.id, folderPath: 'CatCourse', access: 'read' });
    expect(checkAccess(db, user, 'Vishdocs')).toBeNull();
    expect(checkAccess(db, user, 'images/103')).toBeNull();
  });

  test('revokePermission removes a grant', () => {
    const grant = grantPermission(db, { userId: user.id, folderPath: 'CatCourse', access: 'read' });
    revokePermission(db, grant.id);
    expect(listPermissions(db, user.id)).toHaveLength(0);
    expect(checkAccess(db, user, 'CatCourse')).toBeNull();
  });

  test('getVisibleRootEntries only returns granted top-level folders', () => {
    grantPermission(db, { userId: user.id, folderPath: 'CatCourse', access: 'read' });
    const visible = getVisibleRootEntries(db, user, ['CatCourse', 'Vishdocs', 'images', 'template', 'dump']);
    expect(visible).toEqual(['CatCourse']);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx jest test/permissionModel.test.js`
Expected: FAIL with "Cannot find module '../server/lib/permissionModel'"

- [ ] **Step 3: Write `server/lib/permissionModel.js`**

```js
function normalizeFolderPath(folderPath) {
  return folderPath.replace(/\\/g, '/').replace(/\/+$/, '').replace(/^\/+/, '');
}

function grantPermission(db, { userId, folderPath, access }) {
  const normalized = normalizeFolderPath(folderPath);
  const info = db
    .prepare('INSERT INTO folder_permissions (user_id, folder_path, access) VALUES (?, ?, ?)')
    .run(userId, normalized, access);
  return { id: info.lastInsertRowid, userId, folderPath: normalized, access };
}

function listPermissions(db, userId) {
  return db.prepare('SELECT * FROM folder_permissions WHERE user_id = ?').all(userId);
}

function revokePermission(db, permissionId) {
  db.prepare('DELETE FROM folder_permissions WHERE id = ?').run(permissionId);
}

function checkAccess(db, user, relativePath) {
  if (user.role === 'admin') {
    return 'write';
  }

  const normalizedPath = normalizeFolderPath(relativePath);
  const grants = listPermissions(db, user.id);

  let best = null;
  for (const grant of grants) {
    const grantPath = grant.folder_path;
    const isMatch = normalizedPath === grantPath || normalizedPath.startsWith(`${grantPath}/`);
    if (!isMatch) continue;
    if (best !== 'write') {
      best = grant.access;
    }
  }
  return best;
}

function getVisibleRootEntries(db, user, allRootEntryNames) {
  const grants = listPermissions(db, user.id);
  const grantedTopSegments = new Set(grants.map((grant) => grant.folder_path.split('/')[0]));
  return allRootEntryNames.filter((name) => grantedTopSegments.has(name));
}

module.exports = {
  normalizeFolderPath,
  grantPermission,
  listPermissions,
  revokePermission,
  checkAccess,
  getVisibleRootEntries,
};
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx jest test/permissionModel.test.js`
Expected: PASS (8 tests)

- [ ] **Step 5: Commit**

```bash
git add server/lib/permissionModel.js test/permissionModel.test.js
git commit -m "feat: add folder permission model with prefix-based inheritance"
```

---

### Task 6: Session Auth Middleware + Auth Routes

**Files:**
- Create: `server/middleware/auth.js`
- Create: `server/routes/auth.js`
- Modify: `server/app.js` (wire up `express-session` and mount `/api/auth`)
- Test: `test/auth.test.js`

**Interfaces:**
- Consumes: `findByUsername`, `findById`, `verifyPassword` (Task 3); `createApp(config, db)` (Task 1, being extended here)
- Produces (`server/middleware/auth.js`):
  - `requireAuth(req, res, next)` — 401 JSON if `req.session.userId` is missing
  - `loadUser(db)` — Express middleware factory; looks up `req.session.userId` via `findById`, attaches the row to `req.user`, or destroys the session and 401s if the user no longer exists
  - `requireAdmin(req, res, next)` — 403 JSON if `req.user.role !== 'admin'` (must run after `loadUser`)
- Produces (`server/routes/auth.js`): `createAuthRouter(db): express.Router` mounting `POST /login`, `POST /logout`, `GET /me`
- Modifies: `createApp(config, db)` now requires a real `db` (not `null`), sets up `express-session` with a `connect-sqlite3` store rooted next to `config.dbPath`, and mounts `createAuthRouter(db)` at `/api/auth`

- [ ] **Step 1: Install session dependencies (already installed in Task 1: `express-session`, `connect-sqlite3`) — confirm present**

Run: `npm ls express-session connect-sqlite3`
Expected: both listed with versions.

- [ ] **Step 2: Write `server/middleware/auth.js`**

```js
const { findById } = require('../models/users');

function requireAuth(req, res, next) {
  if (!req.session || !req.session.userId) {
    return res.status(401).json({ error: 'Not authenticated' });
  }
  next();
}

function loadUser(db) {
  return (req, res, next) => {
    const user = findById(db, req.session.userId);
    if (!user) {
      req.session.destroy(() => {});
      return res.status(401).json({ error: 'Not authenticated' });
    }
    req.user = user;
    next();
  };
}

function requireAdmin(req, res, next) {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Admin access required' });
  }
  next();
}

module.exports = { requireAuth, loadUser, requireAdmin };
```

- [ ] **Step 3: Write `server/routes/auth.js`**

```js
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
```

- [ ] **Step 4: Modify `server/app.js` to wire up sessions and auth routes**

Replace the full contents of `server/app.js` with:

```js
const express = require('express');
const session = require('express-session');
const path = require('path');
const SQLiteStore = require('connect-sqlite3')(session);
const { createAuthRouter } = require('./routes/auth');

function createApp(config, db) {
  const app = express();
  app.use(express.json());

  app.use(
    session({
      store: new SQLiteStore({
        db: 'sessions.db',
        dir: config.dbPath === ':memory:' ? path.join(__dirname, '..', 'data') : path.dirname(config.dbPath),
      }),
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

  return app;
}

module.exports = { createApp };
```

- [ ] **Step 5: Write the failing test**

`test/auth.test.js`:
```js
const request = require('supertest');
const { initDb } = require('../server/db');
const { createUser } = require('../server/models/users');
const { createApp } = require('../server/app');

describe('auth routes', () => {
  let db, app;

  beforeEach(() => {
    db = initDb(':memory:');
    createUser(db, { username: 'student', password: 'correcthorse', role: 'user' });
    app = createApp({ sessionSecret: 'test-secret', dbPath: ':memory:' }, db);
  });

  afterEach(() => db.close());

  test('rejects bad credentials', async () => {
    const res = await request(app).post('/api/auth/login').send({ username: 'student', password: 'wrong' });
    expect(res.status).toBe(401);
  });

  test('logs in, reads /me, then logs out', async () => {
    const agent = request.agent(app);

    const login = await agent.post('/api/auth/login').send({ username: 'student', password: 'correcthorse' });
    expect(login.status).toBe(200);
    expect(login.body.username).toBe('student');

    const me = await agent.get('/api/auth/me');
    expect(me.status).toBe(200);
    expect(me.body.username).toBe('student');

    await agent.post('/api/auth/logout');
    const meAfterLogout = await agent.get('/api/auth/me');
    expect(meAfterLogout.status).toBe(401);
  });

  test('/me without a session returns 401', async () => {
    const res = await request(app).get('/api/auth/me');
    expect(res.status).toBe(401);
  });
});
```

- [ ] **Step 6: Run test to verify it fails, then implement Steps 2-4, then pass**

Run: `npx jest test/auth.test.js`
Expected: after Steps 2-4 are in place, PASS (3 tests). Note `connect-sqlite3` will create a `data/sessions.db` file on disk even under Jest — this is expected; it's cleaned up by `.gitignore` (added in Task 16, so ignore it in git status for now).

- [ ] **Step 7: Commit**

```bash
git add server/middleware/auth.js server/routes/auth.js server/app.js test/auth.test.js
git commit -m "feat: add session-based login/logout/me auth routes"
```

---

### Task 7: Root-Aware Permission-Gated Directory Listing

**Files:**
- Create: `server/routes/files.js`
- Modify: `server/app.js` (mount `/api/files`)
- Test: `test/files.list.test.js`

**Interfaces:**
- Consumes: `requireAuth`, `loadUser` (Task 6); `checkAccess`, `getVisibleRootEntries` (Task 5); `resolveSafePath`, `PathTraversalError` (Task 4)
- Produces: `createFilesRouter(db, config): express.Router` — mounted at `/api/files`, exposing (this task) `GET /list?path=`. Every route on this router assumes `requireAuth` + `loadUser(db)` have already populated `req.user` (applied once at the router level).
- Response shape for `GET /list`: `{ path: string, entries: Array<{ name: string, type: 'file' | 'directory', size: number, mtime: string }> }`

- [ ] **Step 1: Write the failing test**

`test/files.list.test.js`:
```js
const fs = require('fs');
const os = require('os');
const path = require('path');
const request = require('supertest');
const { initDb } = require('../server/db');
const { createUser } = require('../server/models/users');
const { grantPermission } = require('../server/lib/permissionModel');
const { createApp } = require('../server/app');

describe('GET /api/files/list', () => {
  let db, app, root, agent;

  beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'nas-list-'));
    fs.mkdirSync(path.join(root, 'CatCourse'));
    fs.mkdirSync(path.join(root, 'Vishdocs'));
    fs.mkdirSync(path.join(root, 'images'));
    fs.writeFileSync(path.join(root, 'CatCourse', 'syllabus.pdf'), 'dummy');

    db = initDb(':memory:');
    const user = createUser(db, { username: 'student', password: 'pw', role: 'user' });
    grantPermission(db, { userId: user.id, folderPath: 'CatCourse', access: 'read' });
    createUser(db, { username: 'admin', password: 'pw', role: 'admin' });

    const config = { rootDir: root, sessionSecret: 'test-secret', dbPath: ':memory:' };
    app = createApp(config, db);

    agent = request.agent(app);
    await agent.post('/api/auth/login').send({ username: 'student', password: 'pw' });
  });

  afterEach(() => {
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  test('non-admin root listing only shows granted top-level folders', async () => {
    const res = await agent.get('/api/files/list').query({ path: '' });
    expect(res.status).toBe(200);
    const names = res.body.entries.map((e) => e.name);
    expect(names).toEqual(['CatCourse']);
  });

  test('non-admin can list inside a granted folder', async () => {
    const res = await agent.get('/api/files/list').query({ path: 'CatCourse' });
    expect(res.status).toBe(200);
    expect(res.body.entries).toEqual([
      expect.objectContaining({ name: 'syllabus.pdf', type: 'file' }),
    ]);
  });

  test('non-admin gets 404 for an ungranted folder', async () => {
    const res = await agent.get('/api/files/list').query({ path: 'Vishdocs' });
    expect(res.status).toBe(404);
  });

  test('path traversal attempt returns 400', async () => {
    const res = await agent.get('/api/files/list').query({ path: '../../etc' });
    expect(res.status).toBe(400);
  });

  test('admin root listing shows everything', async () => {
    const adminAgent = request.agent(app);
    await adminAgent.post('/api/auth/login').send({ username: 'admin', password: 'pw' });
    const res = await adminAgent.get('/api/files/list').query({ path: '' });
    const names = res.body.entries.map((e) => e.name).sort();
    expect(names).toEqual(['CatCourse', 'Vishdocs', 'images']);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx jest test/files.list.test.js`
Expected: FAIL with "Cannot find module '../server/routes/files'" (or 404s once app.js is touched without the route existing)

- [ ] **Step 3: Write `server/routes/files.js`**

```js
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
```

- [ ] **Step 4: Modify `server/app.js` to mount the files router**

In `server/app.js`, add near the top:
```js
const { createFilesRouter } = require('./routes/files');
```
And after `app.use('/api/auth', createAuthRouter(db));`, add:
```js
  app.use('/api/files', createFilesRouter(db, config));
```

- [ ] **Step 5: Run test to verify it passes**

Run: `npx jest test/files.list.test.js`
Expected: PASS (5 tests)

- [ ] **Step 6: Commit**

```bash
git add server/routes/files.js server/app.js test/files.list.test.js
git commit -m "feat: add permission-gated, root-aware directory listing endpoint"
```

---

### Task 8: Range-Aware Stream/Download Endpoint

**Files:**
- Create: `server/lib/streaming.js`
- Modify: `server/routes/files.js` (add `GET /stream`, `GET /download`)
- Test: `test/files.stream.test.js`

**Interfaces:**
- Consumes: `resolveSafePath`, `checkAccess` (existing)
- Produces: `streamFile(req, res, absolutePath, { forceDownload }): void` — handles both ranged (`206`) and full (`200`) responses, sets `Accept-Ranges: bytes`, `Content-Type` via `mime-types`, and `Content-Disposition: attachment` when `forceDownload` is true.

- [ ] **Step 1: Write `server/lib/streaming.js`**

```js
const fs = require('fs');
const path = require('path');
const mime = require('mime-types');

function streamFile(req, res, absolutePath, { forceDownload = false } = {}) {
  const stat = fs.statSync(absolutePath);
  const contentType = mime.lookup(absolutePath) || 'application/octet-stream';
  const range = req.headers.range;

  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Type', contentType);
  if (forceDownload) {
    res.setHeader('Content-Disposition', `attachment; filename="${path.basename(absolutePath)}"`);
  }

  if (range) {
    const match = /bytes=(\d*)-(\d*)/.exec(range);
    const start = match[1] ? parseInt(match[1], 10) : 0;
    const end = match[2] ? parseInt(match[2], 10) : stat.size - 1;

    if (Number.isNaN(start) || Number.isNaN(end) || start > end || end >= stat.size) {
      res.status(416);
      res.setHeader('Content-Range', `bytes */${stat.size}`);
      return res.end();
    }

    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${stat.size}`);
    res.setHeader('Content-Length', end - start + 1);
    fs.createReadStream(absolutePath, { start, end }).pipe(res);
    return;
  }

  res.status(200);
  res.setHeader('Content-Length', stat.size);
  fs.createReadStream(absolutePath).pipe(res);
}

module.exports = { streamFile };
```

- [ ] **Step 2: Modify `server/routes/files.js` to add stream/download routes**

Add near the top of `server/routes/files.js`:
```js
const { streamFile } = require('../lib/streaming');
```

Add inside `createFilesRouter`, after the `/list` route:
```js
  function serveFile(req, res, next, { forceDownload }) {
    try {
      const requestedPath = req.query.path || '';
      const access = checkAccess(db, req.user, requestedPath);
      if (access === null) {
        return res.status(404).json({ error: 'Not found' });
      }
      const absolutePath = resolveSafePath(config.rootDir, requestedPath);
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
```

- [ ] **Step 3: Write the failing test**

`test/files.stream.test.js`:
```js
const fs = require('fs');
const os = require('os');
const path = require('path');
const request = require('supertest');
const { initDb } = require('../server/db');
const { createUser } = require('../server/models/users');
const { grantPermission } = require('../server/lib/permissionModel');
const { createApp } = require('../server/app');

describe('file streaming', () => {
  let db, app, root, agent, videoPath;

  beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'nas-stream-'));
    fs.mkdirSync(path.join(root, 'CatCourse'));
    const content = Buffer.from('0123456789'.repeat(10)); // 100 bytes
    videoPath = path.join(root, 'CatCourse', 'lecture.mp4');
    fs.writeFileSync(videoPath, content);

    db = initDb(':memory:');
    const user = createUser(db, { username: 'student', password: 'pw', role: 'user' });
    grantPermission(db, { userId: user.id, folderPath: 'CatCourse', access: 'read' });

    app = createApp({ rootDir: root, sessionSecret: 'test-secret', dbPath: ':memory:' }, db);
    agent = request.agent(app);
    await agent.post('/api/auth/login').send({ username: 'student', password: 'pw' });
  });

  afterEach(() => {
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  test('full request without Range returns 200 with full content', async () => {
    const res = await agent.get('/api/files/stream').query({ path: 'CatCourse/lecture.mp4' });
    expect(res.status).toBe(200);
    expect(res.headers['accept-ranges']).toBe('bytes');
    expect(res.body.length).toBe(100);
  });

  test('ranged request returns 206 with correct byte slice', async () => {
    const res = await agent
      .get('/api/files/stream')
      .query({ path: 'CatCourse/lecture.mp4' })
      .set('Range', 'bytes=10-19');
    expect(res.status).toBe(206);
    expect(res.headers['content-range']).toBe('bytes 10-19/100');
    expect(res.headers['content-length']).toBe('10');
    expect(res.body.toString()).toBe('0123456789'.repeat(10).slice(10, 20));
  });

  test('download forces Content-Disposition attachment', async () => {
    const res = await agent.get('/api/files/download').query({ path: 'CatCourse/lecture.mp4' });
    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toContain('attachment');
  });

  test('unauthorized folder returns 404 before touching the file', async () => {
    fs.mkdirSync(path.join(root, 'Vishdocs'));
    fs.writeFileSync(path.join(root, 'Vishdocs', 'private.pdf'), 'secret');
    const res = await agent.get('/api/files/stream').query({ path: 'Vishdocs/private.pdf' });
    expect(res.status).toBe(404);
  });
});
```

- [ ] **Step 4: Run test to verify it fails, then implement, then pass**

Run: `npx jest test/files.stream.test.js`
Expected: PASS (4 tests) once Steps 1-2 are in place.

- [ ] **Step 5: Commit**

```bash
git add server/lib/streaming.js server/routes/files.js test/files.stream.test.js
git commit -m "feat: add Range/206-aware file streaming and download endpoints"
```

---

### Task 9: Streamed Upload Endpoint

**Files:**
- Modify: `server/routes/files.js` (add `POST /upload`)
- Test: `test/files.upload.test.js`

**Interfaces:**
- Consumes: `resolveSafePath`, `checkAccess`
- Produces: `POST /api/files/upload?path=<targetDir>` — multipart form field name `file`. Requires `write` access on `path`. Streams directly to disk via `multer.diskStorage` (no memory buffering). Responds `{ ok: true, name: string, size: number }`. Note: the target directory is read from `req.query.path` (query string), not a multipart body field — multer resolves `destination` before body fields after the file part are guaranteed to be parsed, so passing it as a query param avoids field-ordering issues.

- [ ] **Step 1: Install multer (already installed in Task 1) — confirm present**

Run: `npm ls multer`
Expected: listed with version.

- [ ] **Step 2: Modify `server/routes/files.js` to add the upload route**

Add near the top of `server/routes/files.js`:
```js
const multer = require('multer');
```

Add inside `createFilesRouter`, after the stream/download routes:
```js
  const upload = multer({
    storage: multer.diskStorage({
      destination: (req, file, cb) => {
        try {
          const targetDir = req.query.path || '';
          if (checkAccess(db, req.user, targetDir) !== 'write') {
            return cb(new Error('Forbidden'));
          }
          cb(null, resolveSafePath(config.rootDir, targetDir));
        } catch (err) {
          cb(err);
        }
      },
      filename: (req, file, cb) => cb(null, file.originalname),
    }),
  });

  router.post('/upload', (req, res, next) => {
    upload.single('file')(req, res, (err) => {
      if (err) {
        if (err instanceof PathTraversalError) {
          return res.status(400).json({ error: 'Invalid path' });
        }
        if (err.message === 'Forbidden') {
          return res.status(403).json({ error: 'Write access required' });
        }
        return next(err);
      }
      if (!req.file) {
        return res.status(400).json({ error: 'No file uploaded' });
      }
      res.json({ ok: true, name: req.file.filename, size: req.file.size });
    });
  });
```

- [ ] **Step 3: Write the failing test**

`test/files.upload.test.js`:
```js
const fs = require('fs');
const os = require('os');
const path = require('path');
const request = require('supertest');
const { initDb } = require('../server/db');
const { createUser } = require('../server/models/users');
const { grantPermission } = require('../server/lib/permissionModel');
const { createApp } = require('../server/app');

describe('POST /api/files/upload', () => {
  let db, app, root, agent;

  beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'nas-upload-'));
    fs.mkdirSync(path.join(root, 'CatCourse'));
    fs.mkdirSync(path.join(root, 'Vishdocs'));

    db = initDb(':memory:');
    const user = createUser(db, { username: 'student', password: 'pw', role: 'user' });
    grantPermission(db, { userId: user.id, folderPath: 'CatCourse', access: 'write' });
    grantPermission(db, { userId: user.id, folderPath: 'Vishdocs', access: 'read' });

    app = createApp({ rootDir: root, sessionSecret: 'test-secret', dbPath: ':memory:' }, db);
    agent = request.agent(app);
    await agent.post('/api/auth/login').send({ username: 'student', password: 'pw' });
  });

  afterEach(() => {
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  test('uploads a file to a write-granted folder', async () => {
    const res = await agent
      .post('/api/files/upload')
      .query({ path: 'CatCourse' })
      .attach('file', Buffer.from('lecture notes content'), 'notes.txt');

    expect(res.status).toBe(200);
    expect(res.body.name).toBe('notes.txt');
    const written = fs.readFileSync(path.join(root, 'CatCourse', 'notes.txt'), 'utf8');
    expect(written).toBe('lecture notes content');
  });

  test('rejects upload to a read-only folder', async () => {
    const res = await agent
      .post('/api/files/upload')
      .query({ path: 'Vishdocs' })
      .attach('file', Buffer.from('x'), 'x.txt');
    expect(res.status).toBe(403);
  });

  test('rejects upload with a path-traversal target', async () => {
    const res = await agent
      .post('/api/files/upload')
      .query({ path: '../../etc' })
      .attach('file', Buffer.from('x'), 'x.txt');
    expect([400, 403]).toContain(res.status);
  });
});
```

- [ ] **Step 4: Run test to verify it fails, then passes**

Run: `npx jest test/files.upload.test.js`
Expected: PASS (3 tests) once Step 2 is in place.

- [ ] **Step 5: Commit**

```bash
git add server/routes/files.js test/files.upload.test.js
git commit -m "feat: add streamed, write-gated file upload endpoint"
```

---

### Task 10: mkdir / rename / move / delete Endpoints

**Files:**
- Modify: `server/routes/files.js` (add `POST /mkdir`, `POST /rename`, `POST /move`, `DELETE /delete`)
- Test: `test/files.ops.test.js`

**Interfaces:**
- Consumes: `resolveSafePath`, `checkAccess`
- Produces:
  - `POST /api/files/mkdir { path }` — requires `write` on the **parent** of `path` (i.e. `checkAccess` on `path.split('/').slice(0, -1).join('/')`, or on `path` itself if creating directly inside a granted folder — see implementation)
  - `POST /api/files/rename { path, newName }` — requires `write` on `path`
  - `POST /api/files/move { from, to }` — requires `write` on both `from` and `to`
  - `DELETE /api/files/delete { path }` (body, since DELETE requests can carry a JSON body) — requires `write` on `path`

- [ ] **Step 1: Modify `server/routes/files.js` to add the four operations**

Add inside `createFilesRouter`, after the upload route:
```js
  function requireWrite(req, res, relativePath) {
    if (checkAccess(db, req.user, relativePath) !== 'write') {
      res.status(403).json({ error: 'Write access required' });
      return false;
    }
    return true;
  }

  router.post('/mkdir', (req, res, next) => {
    try {
      const { path: targetPath } = req.body || {};
      if (!targetPath || !requireWrite(req, res, targetPath)) return;
      const absolutePath = resolveSafePath(config.rootDir, targetPath);
      fs.mkdirSync(absolutePath, { recursive: false });
      res.json({ ok: true });
    } catch (err) {
      if (err instanceof PathTraversalError) return res.status(400).json({ error: 'Invalid path' });
      next(err);
    }
  });

  router.post('/rename', (req, res, next) => {
    try {
      const { path: targetPath, newName } = req.body || {};
      if (!targetPath || !newName || !requireWrite(req, res, targetPath)) return;
      const absoluteOld = resolveSafePath(config.rootDir, targetPath);
      const absoluteNew = path.join(path.dirname(absoluteOld), newName);
      fs.renameSync(absoluteOld, absoluteNew);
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
      if (!requireWrite(req, res, from)) return;
      if (checkAccess(db, req.user, to) !== 'write') {
        return res.status(403).json({ error: 'Write access required on destination' });
      }
      const absoluteFrom = resolveSafePath(config.rootDir, from);
      const absoluteTo = resolveSafePath(config.rootDir, to);
      fs.renameSync(absoluteFrom, absoluteTo);
      res.json({ ok: true });
    } catch (err) {
      if (err instanceof PathTraversalError) return res.status(400).json({ error: 'Invalid path' });
      next(err);
    }
  });

  router.delete('/delete', (req, res, next) => {
    try {
      const { path: targetPath } = req.body || {};
      if (!targetPath || !requireWrite(req, res, targetPath)) return;
      const absolutePath = resolveSafePath(config.rootDir, targetPath);
      fs.rmSync(absolutePath, { recursive: true, force: false });
      res.json({ ok: true });
    } catch (err) {
      if (err instanceof PathTraversalError) return res.status(400).json({ error: 'Invalid path' });
      next(err);
    }
  });
```

- [ ] **Step 2: Write the failing test**

`test/files.ops.test.js`:
```js
const fs = require('fs');
const os = require('os');
const path = require('path');
const request = require('supertest');
const { initDb } = require('../server/db');
const { createUser } = require('../server/models/users');
const { grantPermission } = require('../server/lib/permissionModel');
const { createApp } = require('../server/app');

describe('file operations', () => {
  let db, app, root, agent;

  beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'nas-ops-'));
    fs.mkdirSync(path.join(root, 'CatCourse'));
    fs.mkdirSync(path.join(root, 'Vishdocs'));
    fs.writeFileSync(path.join(root, 'CatCourse', 'old.txt'), 'content');

    db = initDb(':memory:');
    const user = createUser(db, { username: 'student', password: 'pw', role: 'user' });
    grantPermission(db, { userId: user.id, folderPath: 'CatCourse', access: 'write' });
    grantPermission(db, { userId: user.id, folderPath: 'Vishdocs', access: 'read' });

    app = createApp({ rootDir: root, sessionSecret: 'test-secret', dbPath: ':memory:' }, db);
    agent = request.agent(app);
    await agent.post('/api/auth/login').send({ username: 'student', password: 'pw' });
  });

  afterEach(() => {
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  test('mkdir creates a subfolder in a write-granted folder', async () => {
    const res = await agent.post('/api/files/mkdir').send({ path: 'CatCourse/NewBatch2026' });
    expect(res.status).toBe(200);
    expect(fs.existsSync(path.join(root, 'CatCourse', 'NewBatch2026'))).toBe(true);
  });

  test('rename renames a file in a write-granted folder', async () => {
    const res = await agent.post('/api/files/rename').send({ path: 'CatCourse/old.txt', newName: 'new.txt' });
    expect(res.status).toBe(200);
    expect(fs.existsSync(path.join(root, 'CatCourse', 'new.txt'))).toBe(true);
  });

  test('move requires write on both source and destination', async () => {
    const res = await agent.post('/api/files/move').send({ from: 'CatCourse/old.txt', to: 'Vishdocs/old.txt' });
    expect(res.status).toBe(403);
    expect(fs.existsSync(path.join(root, 'CatCourse', 'old.txt'))).toBe(true);
  });

  test('delete removes a file in a write-granted folder', async () => {
    const res = await agent.delete('/api/files/delete').send({ path: 'CatCourse/old.txt' });
    expect(res.status).toBe(200);
    expect(fs.existsSync(path.join(root, 'CatCourse', 'old.txt'))).toBe(false);
  });

  test('delete on a read-only folder is forbidden', async () => {
    fs.writeFileSync(path.join(root, 'Vishdocs', 'doc.txt'), 'x');
    const res = await agent.delete('/api/files/delete').send({ path: 'Vishdocs/doc.txt' });
    expect(res.status).toBe(403);
  });
});
```

- [ ] **Step 3: Run test to verify it fails, then passes**

Run: `npx jest test/files.ops.test.js`
Expected: PASS (5 tests) once Step 1 is in place.

- [ ] **Step 4: Commit**

```bash
git add server/routes/files.js test/files.ops.test.js
git commit -m "feat: add write-gated mkdir/rename/move/delete file operations"
```

---

### Task 11: Admin API (User & Permission Management)

**Files:**
- Create: `server/routes/admin.js`
- Modify: `server/app.js` (mount `/api/admin`)
- Test: `test/admin.test.js`

**Interfaces:**
- Consumes: `requireAuth`, `loadUser`, `requireAdmin` (Task 6); `createUser`, `listUsers`, `deleteUser`, `findById` (Task 3); `grantPermission`, `listPermissions`, `revokePermission` (Task 5)
- Produces: `createAdminRouter(db): express.Router` mounted at `/api/admin`, gated by `requireAuth, loadUser(db), requireAdmin` at the router level:
  - `GET /users` -> `Array<{ id, username, role, created_at }>`
  - `POST /users { username, password, role }` -> created user
  - `DELETE /users/:id` -> `{ ok: true }`
  - `GET /users/:id/permissions` -> `Array<{ id, user_id, folder_path, access }>`
  - `POST /users/:id/permissions { folderPath, access }` -> created grant
  - `DELETE /permissions/:id` -> `{ ok: true }`

- [ ] **Step 1: Write `server/routes/admin.js`**

```js
const express = require('express');
const { requireAuth, loadUser, requireAdmin } = require('../middleware/auth');
const { createUser, listUsers, deleteUser } = require('../models/users');
const { grantPermission, listPermissions, revokePermission } = require('../lib/permissionModel');

function createAdminRouter(db) {
  const router = express.Router();
  router.use(requireAuth, loadUser(db), requireAdmin);

  router.get('/users', (req, res) => {
    res.json(listUsers(db));
  });

  router.post('/users', (req, res, next) => {
    try {
      const { username, password, role } = req.body || {};
      if (!username || !password || !['admin', 'user'].includes(role)) {
        return res.status(400).json({ error: 'username, password, and a valid role are required' });
      }
      const user = createUser(db, { username, password, role });
      res.status(201).json(user);
    } catch (err) {
      if (err.code === 'SQLITE_CONSTRAINT_UNIQUE') {
        return res.status(409).json({ error: 'Username already exists' });
      }
      next(err);
    }
  });

  router.delete('/users/:id', (req, res) => {
    deleteUser(db, Number(req.params.id));
    res.json({ ok: true });
  });

  router.get('/users/:id/permissions', (req, res) => {
    res.json(listPermissions(db, Number(req.params.id)));
  });

  router.post('/users/:id/permissions', (req, res) => {
    const { folderPath, access } = req.body || {};
    if (!folderPath || !['read', 'write'].includes(access)) {
      return res.status(400).json({ error: 'folderPath and a valid access level are required' });
    }
    const grant = grantPermission(db, { userId: Number(req.params.id), folderPath, access });
    res.status(201).json(grant);
  });

  router.delete('/permissions/:id', (req, res) => {
    revokePermission(db, Number(req.params.id));
    res.json({ ok: true });
  });

  return router;
}

module.exports = { createAdminRouter };
```

- [ ] **Step 2: Modify `server/app.js` to mount the admin router**

Add near the top of `server/app.js`:
```js
const { createAdminRouter } = require('./routes/admin');
```
And after the `/api/files` mount:
```js
  app.use('/api/admin', createAdminRouter(db));
```

- [ ] **Step 3: Write the failing test**

`test/admin.test.js`:
```js
const request = require('supertest');
const { initDb } = require('../server/db');
const { createUser } = require('../server/models/users');
const { createApp } = require('../server/app');

describe('admin routes', () => {
  let db, app, adminAgent, userAgent;

  beforeEach(async () => {
    db = initDb(':memory:');
    createUser(db, { username: 'admin', password: 'pw', role: 'admin' });
    createUser(db, { username: 'student', password: 'pw', role: 'user' });

    app = createApp({ sessionSecret: 'test-secret', dbPath: ':memory:' }, db);

    adminAgent = request.agent(app);
    await adminAgent.post('/api/auth/login').send({ username: 'admin', password: 'pw' });

    userAgent = request.agent(app);
    await userAgent.post('/api/auth/login').send({ username: 'student', password: 'pw' });
  });

  afterEach(() => db.close());

  test('non-admin is forbidden from admin routes', async () => {
    const res = await userAgent.get('/api/admin/users');
    expect(res.status).toBe(403);
  });

  test('admin can create a user and assign a folder permission', async () => {
    const created = await adminAgent
      .post('/api/admin/users')
      .send({ username: 'family', password: 'pw123', role: 'user' });
    expect(created.status).toBe(201);

    const grant = await adminAgent
      .post(`/api/admin/users/${created.body.id}/permissions`)
      .send({ folderPath: 'CatCourse', access: 'read' });
    expect(grant.status).toBe(201);

    const perms = await adminAgent.get(`/api/admin/users/${created.body.id}/permissions`);
    expect(perms.body).toHaveLength(1);
    expect(perms.body[0].folder_path).toBe('CatCourse');
  });

  test('admin can list and delete users', async () => {
    const list = await adminAgent.get('/api/admin/users');
    expect(list.body.map((u) => u.username).sort()).toEqual(['admin', 'student']);

    const student = list.body.find((u) => u.username === 'student');
    const del = await adminAgent.delete(`/api/admin/users/${student.id}`);
    expect(del.status).toBe(200);

    const listAfter = await adminAgent.get('/api/admin/users');
    expect(listAfter.body.map((u) => u.username)).toEqual(['admin']);
  });

  test('creating a duplicate username returns 409', async () => {
    const res = await adminAgent.post('/api/admin/users').send({ username: 'admin', password: 'x', role: 'user' });
    expect(res.status).toBe(409);
  });
});
```

- [ ] **Step 4: Run test to verify it fails, then passes**

Run: `npx jest test/admin.test.js`
Expected: PASS (4 tests) once Steps 1-2 are in place.

- [ ] **Step 5: Commit**

```bash
git add server/routes/admin.js server/app.js test/admin.test.js
git commit -m "feat: add admin API for user and folder permission management"
```

---

### Task 12: Centralized Error Handling + Request Logging

**Files:**
- Create: `server/middleware/errorHandler.js`
- Modify: `server/app.js` (mount `pino-http` request logging and the error handler as the last middleware)
- Test: `test/errorHandler.test.js`

**Interfaces:**
- Produces: `createErrorHandler(logger): (err, req, res, next) => void` — logs `err` server-side with `logger.error`, never includes `err.stack` in the JSON response, maps `PathTraversalError` to 400 (already handled inline in routes, this is the catch-all for unexpected errors) and defaults to 500 with `{ error: 'Internal server error' }`.
- Modifies: `createApp(config, db, logger)` — new third parameter `logger` (defaults to the shared `server/logger.js` instance when omitted), mounts `pino-http` early and `createErrorHandler(logger)` as the final middleware after all routers.

- [ ] **Step 1: Write `server/middleware/errorHandler.js`**

```js
function createErrorHandler(logger) {
  return (err, req, res, next) => {
    logger.error({ err, path: req.path, method: req.method }, 'Unhandled request error');
    if (res.headersSent) {
      return next(err);
    }
    res.status(500).json({ error: 'Internal server error' });
  };
}

module.exports = { createErrorHandler };
```

- [ ] **Step 2: Replace `server/app.js` with the full updated contents**

By this task, `server/app.js` has accumulated the session setup (Task 6), the `/api/files` mount (Task 7), and the `/api/admin` mount (Task 11). Replace the entire file with:

```js
const express = require('express');
const session = require('express-session');
const path = require('path');
const pinoHttp = require('pino-http');
const SQLiteStore = require('connect-sqlite3')(session);
const defaultLogger = require('./logger');
const { createAuthRouter } = require('./routes/auth');
const { createFilesRouter } = require('./routes/files');
const { createAdminRouter } = require('./routes/admin');
const { createErrorHandler } = require('./middleware/errorHandler');

function createApp(config, db, logger = defaultLogger) {
  const app = express();
  app.use(pinoHttp({ logger }));
  app.use(express.json());

  app.use(
    session({
      store: new SQLiteStore({
        db: 'sessions.db',
        dir: config.dbPath === ':memory:' ? path.join(__dirname, '..', 'data') : path.dirname(config.dbPath),
      }),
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

  app.use(createErrorHandler(logger));

  return app;
}

module.exports = { createApp };
```

This is the complete file — the error handler is registered last, after every router, per Express's error-middleware ordering rule.

- [ ] **Step 3: Write the failing test**

`test/errorHandler.test.js`:
```js
const express = require('express');
const request = require('supertest');
const { createErrorHandler } = require('../server/middleware/errorHandler');

describe('createErrorHandler', () => {
  test('logs the error and returns a 500 with no stack trace', async () => {
    const errors = [];
    const logger = { error: (obj) => errors.push(obj), info: () => {}, warn: () => {} };

    const app = express();
    app.get('/boom', () => {
      throw new Error('kaboom');
    });
    app.use(createErrorHandler(logger));

    const res = await request(app).get('/boom');
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'Internal server error' });
    expect(JSON.stringify(res.body)).not.toContain('kaboom');
    expect(errors).toHaveLength(1);
  });
});
```

- [ ] **Step 4: Run test to verify it fails, then passes**

Run: `npx jest test/errorHandler.test.js`
Expected: PASS (1 test) once Step 1 is in place. Also re-run the full suite (`npx jest`) to confirm Step 2's `app.js` changes didn't break earlier tests — earlier tests call `createApp(config, db)` with two args, which still works since `logger` now defaults.

- [ ] **Step 5: Commit**

```bash
git add server/middleware/errorHandler.js server/app.js test/errorHandler.test.js
git commit -m "feat: add centralized error handling and structured request logging"
```

---

### Task 13: Frontend Scaffolding — Vite App Shell, API Client, Auth Context, Login

**Files:**
- Create: `client/package.json`
- Create: `client/vite.config.js`
- Create: `client/index.html`
- Create: `client/src/main.jsx`
- Create: `client/src/App.jsx`
- Create: `client/src/api/client.js`
- Create: `client/src/context/AuthContext.jsx`
- Create: `client/src/pages/LoginPage.jsx`
- Create: `client/src/pages/DashboardPage.jsx` (placeholder shell, filled in by Task 14)
- Test: `client/src/__tests__/App.test.jsx`

**Interfaces:**
- Produces (`client/src/api/client.js`): `apiFetch(path, options = {}): Promise<any>` — wraps `fetch` with `credentials: 'include'`, `Content-Type: application/json` for non-FormData bodies, JSON-parses responses, throws an `Error` with the server's `{error}` message on non-2xx.
- Produces (`client/src/context/AuthContext.jsx`): `AuthProvider`, `useAuth(): { user: {id, username, role} | null, loading: boolean, login(username, password): Promise<void>, logout(): Promise<void> }`
- Produces (`client/src/pages/LoginPage.jsx`): default-exported `LoginPage` component using `useAuth().login`
- Produces (`client/src/pages/DashboardPage.jsx`): default-exported `DashboardPage` component (placeholder `<div>Dashboard</div>` for now, replaced with real content in Task 14)
- Produces (`client/src/App.jsx`): default-exported `App` — wraps routes in `AuthProvider` + `BrowserRouter`; unauthenticated users are redirected to `/login`, authenticated users see `DashboardPage` at `/` and `AdminPage` (Task 15) at `/admin` only when `user.role === 'admin'`.

- [ ] **Step 1: Scaffold the Vite React app**

```bash
cd /Users/apple/Documents/PersonalProject/NAS-UI
npm create vite@latest client -- --template react
cd client
npm install
npm install react-router-dom
npm install --save-dev vitest @testing-library/react @testing-library/jest-dom jsdom
```

- [ ] **Step 2: Configure Vitest in `client/vite.config.js`**

Replace contents with:
```js
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: './src/setupTests.js',
  },
  server: {
    proxy: {
      '/api': 'http://localhost:3000',
    },
  },
});
```

Create `client/src/setupTests.js`:
```js
import '@testing-library/jest-dom';
```

Add to `client/package.json` scripts:
```json
{
  "scripts": {
    "test": "vitest run"
  }
}
```

- [ ] **Step 3: Write `client/src/api/client.js`**

```js
export async function apiFetch(path, options = {}) {
  const isFormData = options.body instanceof FormData;
  const res = await fetch(`/api${path}`, {
    credentials: 'include',
    headers: isFormData ? undefined : { 'Content-Type': 'application/json', ...options.headers },
    ...options,
  });

  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json() : null;

  if (!res.ok) {
    throw new Error((data && data.error) || `Request failed with status ${res.status}`);
  }
  return data;
}
```

- [ ] **Step 4: Write `client/src/context/AuthContext.jsx`**

```jsx
import { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { apiFetch } from '../api/client';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiFetch('/auth/me')
      .then(setUser)
      .catch(() => setUser(null))
      .finally(() => setLoading(false));
  }, []);

  const login = useCallback(async (username, password) => {
    const loggedInUser = await apiFetch('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    });
    setUser(loggedInUser);
  }, []);

  const logout = useCallback(async () => {
    await apiFetch('/auth/logout', { method: 'POST' });
    setUser(null);
  }, []);

  return <AuthContext.Provider value={{ user, loading, login, logout }}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  return useContext(AuthContext);
}
```

- [ ] **Step 5: Write `client/src/pages/LoginPage.jsx`**

```jsx
import { useState } from 'react';
import { useAuth } from '../context/AuthContext';

export default function LoginPage() {
  const { login } = useAuth();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState(null);

  async function handleSubmit(e) {
    e.preventDefault();
    setError(null);
    try {
      await login(username, password);
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <form onSubmit={handleSubmit}>
      <h1>NAS Dashboard Login</h1>
      <label>
        Username
        <input value={username} onChange={(e) => setUsername(e.target.value)} />
      </label>
      <label>
        Password
        <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
      </label>
      <button type="submit">Log in</button>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}
```

- [ ] **Step 6: Write placeholder `client/src/pages/DashboardPage.jsx`**

```jsx
export default function DashboardPage() {
  return <div>Dashboard</div>;
}
```

- [ ] **Step 7: Write `client/src/App.jsx`**

```jsx
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import LoginPage from './pages/LoginPage';
import DashboardPage from './pages/DashboardPage';

function RequireAuth({ children }) {
  const { user, loading } = useAuth();
  if (loading) return <p>Loading...</p>;
  if (!user) return <Navigate to="/login" replace />;
  return children;
}

function RequireAdmin({ children }) {
  const { user, loading } = useAuth();
  if (loading) return <p>Loading...</p>;
  if (!user || user.role !== 'admin') return <Navigate to="/" replace />;
  return children;
}

function AppRoutes() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route
        path="/"
        element={
          <RequireAuth>
            <DashboardPage />
          </RequireAuth>
        }
      />
    </Routes>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <AppRoutes />
      </AuthProvider>
    </BrowserRouter>
  );
}

export { RequireAdmin };
```

- [ ] **Step 8: Write `client/src/main.jsx`**

```jsx
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>
);
```

- [ ] **Step 9: Write the test**

`client/src/__tests__/App.test.jsx`:
```jsx
import { render, screen } from '@testing-library/react';
import { vi, describe, test, expect, beforeEach } from 'vitest';
import App from '../App';

beforeEach(() => {
  global.fetch = vi.fn(() =>
    Promise.resolve({
      ok: false,
      status: 401,
      headers: { get: () => 'application/json' },
      json: () => Promise.resolve({ error: 'Not authenticated' }),
    })
  );
});

describe('App', () => {
  test('redirects an unauthenticated user to the login page', async () => {
    render(<App />);
    expect(await screen.findByText(/NAS Dashboard Login/i)).toBeInTheDocument();
  });
});
```

- [ ] **Step 10: Run the test**

Run: `cd client && npx vitest run src/__tests__/App.test.jsx`
Expected: PASS (1 test)

- [ ] **Step 11: Commit**

```bash
cd /Users/apple/Documents/PersonalProject/NAS-UI
git add client/package.json client/package-lock.json client/vite.config.js client/index.html client/src
git commit -m "feat: scaffold React frontend with auth context and login page"
```

---

### Task 14: FileBrowser, Breadcrumbs, MediaViewer, UploadButton

**Files:**
- Create: `client/src/components/Breadcrumbs.jsx`
- Create: `client/src/components/FileBrowser.jsx`
- Create: `client/src/components/MediaViewer.jsx`
- Create: `client/src/components/UploadButton.jsx`
- Modify: `client/src/pages/DashboardPage.jsx` (replace placeholder with real composition)
- Test: `client/src/__tests__/FileBrowser.test.jsx`

**Interfaces:**
- Consumes: `apiFetch` (Task 13)
- Produces: `Breadcrumbs({ path, onNavigate }): JSX` — renders clickable path segments; `onNavigate(newPath: string)` called on click
- Produces: `MediaViewer({ path, type, onClose }): JSX` — renders a modal `<video>`/`<img>`/`<audio>` pointed at `/api/files/stream?path=<encoded path>`
- Produces: `UploadButton({ path, onUploaded }): JSX` — file input that `POST`s to `/api/files/upload?path=<path>` as `multipart/form-data`, calls `onUploaded()` on success
- Produces: `FileBrowser(): JSX` — owns `path` state (starts at `''`), fetches `GET /api/files/list?path=<path>` via `apiFetch` on mount and whenever `path` changes, renders `Breadcrumbs`, a list of entries (folders navigate deeper on click, files open `MediaViewer` for media types or trigger a download link otherwise), and an `UploadButton`

- [ ] **Step 1: Write `client/src/components/Breadcrumbs.jsx`**

```jsx
export default function Breadcrumbs({ path, onNavigate }) {
  const segments = path ? path.split('/') : [];

  return (
    <nav>
      <button onClick={() => onNavigate('')}>Root</button>
      {segments.map((segment, index) => {
        const segmentPath = segments.slice(0, index + 1).join('/');
        return (
          <span key={segmentPath}>
            {' / '}
            <button onClick={() => onNavigate(segmentPath)}>{segment}</button>
          </span>
        );
      })}
    </nav>
  );
}
```

- [ ] **Step 2: Write `client/src/components/MediaViewer.jsx`**

```jsx
const MEDIA_TYPE_BY_EXTENSION = {
  mp4: 'video', webm: 'video', mov: 'video',
  mp3: 'audio', wav: 'audio', flac: 'audio',
  jpg: 'image', jpeg: 'image', png: 'image', gif: 'image', webp: 'image',
};

export function detectMediaType(filename) {
  const ext = filename.split('.').pop().toLowerCase();
  return MEDIA_TYPE_BY_EXTENSION[ext] || null;
}

export default function MediaViewer({ path, type, onClose }) {
  const src = `/api/files/stream?path=${encodeURIComponent(path)}`;

  return (
    <div role="dialog" onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()}>
        {type === 'video' && <video src={src} controls autoPlay style={{ maxWidth: '100%' }} />}
        {type === 'audio' && <audio src={src} controls autoPlay />}
        {type === 'image' && <img src={src} alt={path} style={{ maxWidth: '100%' }} />}
        <button onClick={onClose}>Close</button>
      </div>
    </div>
  );
}
```

- [ ] **Step 3: Write `client/src/components/UploadButton.jsx`**

```jsx
export default function UploadButton({ path, onUploaded }) {
  async function handleChange(e) {
    const file = e.target.files[0];
    if (!file) return;

    const formData = new FormData();
    formData.append('file', file);

    const res = await fetch(`/api/files/upload?path=${encodeURIComponent(path)}`, {
      method: 'POST',
      credentials: 'include',
      body: formData,
    });

    if (res.ok) {
      onUploaded();
    }
    e.target.value = '';
  }

  return (
    <label>
      Upload
      <input type="file" onChange={handleChange} />
    </label>
  );
}
```

- [ ] **Step 4: Write `client/src/components/FileBrowser.jsx`**

```jsx
import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '../api/client';
import Breadcrumbs from './Breadcrumbs';
import MediaViewer, { detectMediaType } from './MediaViewer';
import UploadButton from './UploadButton';

export default function FileBrowser() {
  const [path, setPath] = useState('');
  const [entries, setEntries] = useState([]);
  const [error, setError] = useState(null);
  const [viewing, setViewing] = useState(null);

  const loadEntries = useCallback((targetPath) => {
    apiFetch(`/files/list?path=${encodeURIComponent(targetPath)}`)
      .then((data) => {
        setEntries(data.entries);
        setError(null);
      })
      .catch((err) => setError(err.message));
  }, []);

  useEffect(() => {
    loadEntries(path);
  }, [path, loadEntries]);

  function handleEntryClick(entry) {
    const entryPath = path ? `${path}/${entry.name}` : entry.name;
    if (entry.type === 'directory') {
      setPath(entryPath);
      return;
    }
    const mediaType = detectMediaType(entry.name);
    if (mediaType) {
      setViewing({ path: entryPath, type: mediaType });
    } else {
      window.location.href = `/api/files/download?path=${encodeURIComponent(entryPath)}`;
    }
  }

  return (
    <div>
      <Breadcrumbs path={path} onNavigate={setPath} />
      <UploadButton path={path} onUploaded={() => loadEntries(path)} />
      {error && <p role="alert">{error}</p>}
      <ul>
        {entries.map((entry) => (
          <li key={entry.name}>
            <button onClick={() => handleEntryClick(entry)}>
              {entry.type === 'directory' ? '📁' : '📄'} {entry.name}
            </button>
          </li>
        ))}
      </ul>
      {viewing && <MediaViewer path={viewing.path} type={viewing.type} onClose={() => setViewing(null)} />}
    </div>
  );
}
```

- [ ] **Step 5: Modify `client/src/pages/DashboardPage.jsx`**

```jsx
import FileBrowser from '../components/FileBrowser';

export default function DashboardPage() {
  return <FileBrowser />;
}
```

- [ ] **Step 6: Write the failing test**

`client/src/__tests__/FileBrowser.test.jsx`:
```jsx
import { render, screen, waitFor } from '@testing-library/react';
import { vi, describe, test, expect, beforeEach } from 'vitest';
import FileBrowser from '../components/FileBrowser';

beforeEach(() => {
  global.fetch = vi.fn(() =>
    Promise.resolve({
      ok: true,
      status: 200,
      headers: { get: () => 'application/json' },
      json: () =>
        Promise.resolve({
          path: '',
          entries: [
            { name: 'CatCourse', type: 'directory', size: 0, mtime: '2026-01-01T00:00:00.000Z' },
          ],
        }),
    })
  );
});

describe('FileBrowser', () => {
  test('renders entries returned from the list API', async () => {
    render(<FileBrowser />);
    await waitFor(() => expect(screen.getByText(/CatCourse/)).toBeInTheDocument());
  });
});
```

- [ ] **Step 7: Run the test**

Run: `cd client && npx vitest run src/__tests__/FileBrowser.test.jsx`
Expected: PASS (1 test)

- [ ] **Step 8: Commit**

```bash
cd /Users/apple/Documents/PersonalProject/NAS-UI
git add client/src/components client/src/pages/DashboardPage.jsx client/src/__tests__/FileBrowser.test.jsx
git commit -m "feat: add file browser, media viewer, and upload UI"
```

---

### Task 15: Admin Page (User & Permission Management UI)

**Files:**
- Create: `client/src/pages/AdminPage.jsx`
- Modify: `client/src/App.jsx` (add the `/admin` route using the already-exported `RequireAdmin`)
- Test: `client/src/__tests__/AdminPage.test.jsx`

**Interfaces:**
- Consumes: `apiFetch` (Task 13), `RequireAdmin` (already exported from `client/src/App.jsx` in Task 13)
- Produces: `AdminPage(): JSX` — lists users (`GET /admin/users`), a form to create a user (`POST /admin/users`), and per-user folder-permission management (`GET/POST/DELETE /admin/users/:id/permissions`, `DELETE /admin/permissions/:id`)

- [ ] **Step 1: Write `client/src/pages/AdminPage.jsx`**

```jsx
import { useEffect, useState, useCallback } from 'react';
import { apiFetch } from '../api/client';

export default function AdminPage() {
  const [users, setUsers] = useState([]);
  const [permissionsByUser, setPermissionsByUser] = useState({});
  const [newUser, setNewUser] = useState({ username: '', password: '', role: 'user' });
  const [grantForm, setGrantForm] = useState({ userId: '', folderPath: '', access: 'read' });
  const [error, setError] = useState(null);

  const loadUsers = useCallback(() => {
    apiFetch('/admin/users').then(setUsers).catch((err) => setError(err.message));
  }, []);

  useEffect(() => {
    loadUsers();
  }, [loadUsers]);

  async function loadPermissions(userId) {
    const perms = await apiFetch(`/admin/users/${userId}/permissions`);
    setPermissionsByUser((prev) => ({ ...prev, [userId]: perms }));
  }

  async function handleCreateUser(e) {
    e.preventDefault();
    setError(null);
    try {
      await apiFetch('/admin/users', { method: 'POST', body: JSON.stringify(newUser) });
      setNewUser({ username: '', password: '', role: 'user' });
      loadUsers();
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleDeleteUser(id) {
    await apiFetch(`/admin/users/${id}`, { method: 'DELETE' });
    loadUsers();
  }

  async function handleGrant(e) {
    e.preventDefault();
    setError(null);
    try {
      await apiFetch(`/admin/users/${grantForm.userId}/permissions`, {
        method: 'POST',
        body: JSON.stringify({ folderPath: grantForm.folderPath, access: grantForm.access }),
      });
      loadPermissions(grantForm.userId);
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleRevoke(userId, permissionId) {
    await apiFetch(`/admin/permissions/${permissionId}`, { method: 'DELETE' });
    loadPermissions(userId);
  }

  return (
    <div>
      <h1>Admin</h1>
      {error && <p role="alert">{error}</p>}

      <section>
        <h2>Users</h2>
        <ul>
          {users.map((user) => (
            <li key={user.id}>
              {user.username} ({user.role}){' '}
              <button onClick={() => handleDeleteUser(user.id)}>Delete</button>
              <button onClick={() => loadPermissions(user.id)}>Show permissions</button>
              <ul>
                {(permissionsByUser[user.id] || []).map((perm) => (
                  <li key={perm.id}>
                    {perm.folder_path} ({perm.access}){' '}
                    <button onClick={() => handleRevoke(user.id, perm.id)}>Revoke</button>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      </section>

      <section>
        <h2>Create user</h2>
        <form onSubmit={handleCreateUser}>
          <input
            placeholder="username"
            value={newUser.username}
            onChange={(e) => setNewUser({ ...newUser, username: e.target.value })}
          />
          <input
            placeholder="password"
            type="password"
            value={newUser.password}
            onChange={(e) => setNewUser({ ...newUser, password: e.target.value })}
          />
          <select value={newUser.role} onChange={(e) => setNewUser({ ...newUser, role: e.target.value })}>
            <option value="user">user</option>
            <option value="admin">admin</option>
          </select>
          <button type="submit">Create</button>
        </form>
      </section>

      <section>
        <h2>Grant folder permission</h2>
        <form onSubmit={handleGrant}>
          <select
            value={grantForm.userId}
            onChange={(e) => setGrantForm({ ...grantForm, userId: e.target.value })}
          >
            <option value="">Select user</option>
            {users.map((user) => (
              <option key={user.id} value={user.id}>
                {user.username}
              </option>
            ))}
          </select>
          <input
            placeholder="folder path, e.g. CatCourse"
            value={grantForm.folderPath}
            onChange={(e) => setGrantForm({ ...grantForm, folderPath: e.target.value })}
          />
          <select
            value={grantForm.access}
            onChange={(e) => setGrantForm({ ...grantForm, access: e.target.value })}
          >
            <option value="read">read</option>
            <option value="write">write</option>
          </select>
          <button type="submit">Grant</button>
        </form>
      </section>
    </div>
  );
}
```

- [ ] **Step 2: Modify `client/src/App.jsx` to add the `/admin` route**

Add the import near the top:
```jsx
import AdminPage from './pages/AdminPage';
```
Add a new `<Route>` inside `AppRoutes`, alongside the existing `/` route:
```jsx
      <Route
        path="/admin"
        element={
          <RequireAdmin>
            <AdminPage />
          </RequireAdmin>
        }
      />
```

- [ ] **Step 3: Write the failing test**

`client/src/__tests__/AdminPage.test.jsx`:
```jsx
import { render, screen, waitFor } from '@testing-library/react';
import { vi, describe, test, expect, beforeEach } from 'vitest';
import AdminPage from '../pages/AdminPage';

beforeEach(() => {
  global.fetch = vi.fn(() =>
    Promise.resolve({
      ok: true,
      status: 200,
      headers: { get: () => 'application/json' },
      json: () =>
        Promise.resolve([{ id: 1, username: 'admin', role: 'admin', created_at: '2026-01-01' }]),
    })
  );
});

describe('AdminPage', () => {
  test('renders the user list from the admin API', async () => {
    render(<AdminPage />);
    await waitFor(() => expect(screen.getByText(/admin \(admin\)/)).toBeInTheDocument());
  });
});
```

- [ ] **Step 4: Run the test**

Run: `cd client && npx vitest run src/__tests__/AdminPage.test.jsx`
Expected: PASS (1 test)

- [ ] **Step 5: Commit**

```bash
cd /Users/apple/Documents/PersonalProject/NAS-UI
git add client/src/pages/AdminPage.jsx client/src/App.jsx client/src/__tests__/AdminPage.test.jsx
git commit -m "feat: add admin UI for user and folder permission management"
```

---

### Task 16: Dockerfile, docker-compose.yml, .env.example

**Files:**
- Create: `Dockerfile`
- Create: `docker-compose.yml`
- Create: `.env.example`
- Create: `.gitignore`
- Modify: `server/app.js` (serve the built React static files in production)

**Interfaces:**
- Modifies: `createApp` now also serves `client/dist` as static files and falls back to `client/dist/index.html` for any unmatched non-`/api` route (client-side routing support), so the whole dashboard is reachable from the single exposed port.

- [ ] **Step 1: Modify `server/app.js` to serve the built frontend**

Add near the top:
```js
const path = require('path');
```
Add right before `app.use(createErrorHandler(logger));` (after all `/api/*` mounts):
```js
  const clientDist = path.join(__dirname, '..', 'client', 'dist');
  app.use(express.static(clientDist));
  app.get(/^(?!\/api).*/, (req, res) => {
    res.sendFile(path.join(clientDist, 'index.html'));
  });
```

- [ ] **Step 2: Write `.gitignore`**

```
node_modules/
client/node_modules/
client/dist/
data/
*.db
*.db-journal
*.db-wal
*.db-shm
.env
```

- [ ] **Step 3: Write `.env.example`**

```
# Port the server listens on
PORT=3000

# Bind address - must stay 0.0.0.0 so the container is reachable from
# outside itself (over the WireGuard tunnel/LAN), not just localhost-only
HOST=0.0.0.0

# NAS storage root, bind-mounted into the container (see docker-compose.yml)
ROOT_DIR=/data

# Cookie signing secret - generate with: openssl rand -hex 32
SESSION_SECRET=

# Bootstrap admin account, used only on first run when no users exist yet
ADMIN_USERNAME=
ADMIN_PASSWORD=
```

- [ ] **Step 4: Write the `Dockerfile`**

```dockerfile
# --- Stage 1: build the React frontend ---
FROM node:20-alpine AS client-build
WORKDIR /app/client
COPY client/package*.json ./
RUN npm ci
COPY client/ ./
RUN npm run build

# --- Stage 2: build backend native deps (better-sqlite3, bcrypt) ---
FROM node:20-alpine AS server-build
RUN apk add --no-cache python3 make g++
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev

# --- Stage 3: runtime ---
FROM node:20-alpine
WORKDIR /app
COPY --from=server-build /app/node_modules ./node_modules
COPY package*.json ./
COPY server/ ./server/
COPY --from=client-build /app/client/dist ./client/dist

ENV NODE_ENV=production
EXPOSE 3000

CMD ["node", "server/index.js"]
```

- [ ] **Step 5: Write `docker-compose.yml`**

```yaml
services:
  nas-dashboard:
    build: .
    ports:
      - "${PORT:-3000}:${PORT:-3000}"
    environment:
      - PORT=${PORT:-3000}
      - HOST=0.0.0.0
      - ROOT_DIR=/data
      - SESSION_SECRET=${SESSION_SECRET}
      - ADMIN_USERNAME=${ADMIN_USERNAME}
      - ADMIN_PASSWORD=${ADMIN_PASSWORD}
    volumes:
      - /mnt/pve/NAS_Drive:/data
      - db-data:/app/data
    restart: unless-stopped

volumes:
  db-data:
```

- [ ] **Step 6: Build the image and verify it runs**

```bash
cd /Users/apple/Documents/PersonalProject/NAS-UI
cp .env.example .env
# Fill in SESSION_SECRET, ADMIN_USERNAME, ADMIN_PASSWORD in .env before continuing
mkdir -p /tmp/nas-dashboard-test-root/CatCourse
echo "test content" > /tmp/nas-dashboard-test-root/CatCourse/sample.txt
ROOT_DIR_OVERRIDE=/tmp/nas-dashboard-test-root docker compose -f docker-compose.yml build
```

Since the real `/mnt/pve/NAS_Drive` won't exist on a dev machine, temporarily point the volume at the test directory for this verification run:

```bash
docker run --rm -d --name nas-dashboard-verify \
  --env-file .env \
  -e ROOT_DIR=/data \
  -v /tmp/nas-dashboard-test-root:/data \
  -p 3000:3000 \
  nas-ui-nas-dashboard
```

- [ ] **Step 7: Verify the container is reachable and functioning**

```bash
curl -s http://localhost:3000/api/health
# Expected: {"status":"ok"}

curl -s -c /tmp/cookies.txt -X POST http://localhost:3000/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"username":"<ADMIN_USERNAME from .env>","password":"<ADMIN_PASSWORD from .env>"}'
# Expected: {"id":1,"username":"...","role":"admin"}

curl -s -b /tmp/cookies.txt "http://localhost:3000/api/files/list?path="
# Expected: {"path":"","entries":[{"name":"CatCourse","type":"directory",...}]}

curl -s -b /tmp/cookies.txt -H "Range: bytes=0-4" \
  "http://localhost:3000/api/files/stream?path=CatCourse/sample.txt" -D -
# Expected headers include: HTTP/1.1 206 Partial Content, Content-Range: bytes 0-4/13
```

Then stop the verification container:
```bash
docker stop nas-dashboard-verify
rm -rf /tmp/nas-dashboard-test-root /tmp/cookies.txt
```

- [ ] **Step 8: Commit**

```bash
git add Dockerfile docker-compose.yml .env.example .gitignore server/app.js
git commit -m "feat: add Docker packaging with static frontend serving"
```

---

## Post-Plan Notes

- Before deploying alongside the existing Docker LXC, copy `.env.example` to `.env`, fill in `SESSION_SECRET` (e.g. `openssl rand -hex 32`), `ADMIN_USERNAME`, and `ADMIN_PASSWORD`, and change the `docker-compose.yml` volume line to the real host path (`/mnt/pve/NAS_Drive:/data`) if it differs from what's checked in.
- The first login should be with `ADMIN_USERNAME`/`ADMIN_PASSWORD`; use the Admin page at `/admin` to create additional users and grant them folder access (e.g. grant `CatCourse` to a shared-viewer account, leave `images`, `template`, and `dump` ungranted to any non-admin account).
- Full test suite: `npx jest` (backend) and `cd client && npx vitest run` (frontend) — both should be run before every commit that touches their respective sides.
