# NAS Dashboard

[![CI](https://github.com/snipep/nas-dashboard/actions/workflows/ci.yml/badge.svg)](https://github.com/snipep/nas-dashboard/actions/workflows/ci.yml)
![Node.js](https://img.shields.io/badge/Node.js-22-5FA04E?logo=nodedotjs&logoColor=white)
![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)
![Docker](https://img.shields.io/badge/Docker-ready-2496ED?logo=docker&logoColor=white)

A self-hosted web dashboard for browsing, streaming, and managing files on a
NAS, with its own authentication and per-user, per-folder permissions. It
replaces the "connect to a network share with credentials" workflow with a
browser-based UI that can be reached over a LAN or VPN tunnel, while still
running safely alongside the storage's existing network-share access.

## Features

- **Authentication & authorization** — server-side cookie sessions
  (httpOnly, `SameSite=Lax`) with bcrypt-hashed passwords. Every user has a
  role (`admin` or `user`); non-admin users only see the folders an admin has
  explicitly granted them, with folder grants inheriting to subfolders.
- **File browsing** — breadcrumb navigation and a directory listing scoped
  to whatever the logged-in user has been granted access to.
- **Media streaming** — video, audio, and images are streamed directly to
  the browser's native player using HTTP `Range`/`206 Partial Content`
  support, so scrubbing through a large video seeks instantly instead of
  downloading the whole file first. No transcoding.
- **Upload & download** — both stream to/from disk rather than buffering
  whole files in memory, so large video uploads don't exhaust the host's
  RAM. Uploads are size-limited and permission-gated.
- **File management** — create folders, rename, move, and delete files or
  folders, gated by the same per-folder write permissions.
- **Admin panel** — an in-app page (visible only to admins) for creating
  and deleting users and assigning read/write access to specific folders.
  No config file edits or restarts required to manage users.
- **Structured logging** — every request and every file operation is logged
  to stdout as structured JSON (via [pino](https://getpino.io)), including
  the acting user, so `docker logs`/`journalctl` can answer "who did what."
- **Single container, single port** — the Express backend serves the built
  React frontend as static files, so there's exactly one process, one port,
  and one Docker image to run.

## Architecture

```
┌──────-───────────────────────────────────────-┐
│              Express App (Node)               │
│                                               │
│  ┌──-─────────┐  ┌────────────┐  ┌──────────┐ │
│  │ Auth       │  │ Files API  │  │ Admin    │ │
│  │ (session,  │  │ (browse,   │  │ API      │ │
│  │  login)    │  │  stream,   │  │ (users,  │ │
│  │            │  │  upload,   │  │  perms)  │ │
│  │            │  │  ops)      │  │          │ │
│  └─────┬──────┘  └─────┬──────┘  └────┬─────┘ │
│        │                │              │      │
│        └───────┬────────┴──────┬───────┘      │
│                 ▼               ▼             │
│        Permission middleware  SQLite (users,  │
│        (checks role + folder   sessions,      │
│         ACL on every request)  folder ACLs)   │
│                 │                             │
│                 ▼                             │
│        fs streaming layer (Range-aware)       │
│                 │                             │
│                 ▼                             │
│     Configurable root dir (env: ROOT_DIR)     │
│     e.g. bind-mounted NAS storage             │
└────────────────────────────────────────────--─┘
       Static React build served at "/"
```

Every file-related request follows the same path: session check → resolve
the requested path safely under `ROOT_DIR` (rejecting traversal attempts and
symlink escapes) → look up the user's folder permissions in SQLite → check
the read/write requirement for the operation → proceed or reject.

## Tech stack

| Layer | Choice |
|---|---|
| Backend | Node.js 22, Express 5 |
| Frontend | React 19, Vite, React Router |
| Persistence | SQLite (`better-sqlite3`) — users, folder permissions, and sessions all in one embedded database file |
| Auth | `express-session` with a custom SQLite-backed session store |
| Logging | `pino` / `pino-http`, structured JSON to stdout |
| Packaging | Docker (multi-stage build), Docker Compose |
| Tests | Jest + Supertest (backend), Vitest + React Testing Library (frontend) |

## Quick start (Docker)

1. Copy the example environment file and fill it in:

   ```bash
   cp .env.example .env
   ```

   At minimum, set:
   - `SESSION_SECRET` — generate one with `openssl rand -hex 32`
   - `ADMIN_USERNAME` / `ADMIN_PASSWORD` — used to create the first admin
     account on first run only
   - `NAS_MOUNT_PATH` — the host folder to serve. It must be readable and
     writable by uid 1000, the container's unprivileged user.

2. Build and start the container:

   ```bash
   docker compose up -d --build
   ```

3. Open `http://<host>:3000` (or whatever `PORT` you configured) and log in
   with the admin credentials from step 1.

The container binds to `0.0.0.0` by default so it's reachable from other
devices on your network — not just from `localhost` — as long as the port is
published and reachable through your firewall/VPN.

## Configuration

All configuration is via environment variables (see `.env.example`):

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `PORT` | No | `3000` | Port the server listens on |
| `HOST` | No | `0.0.0.0` | Bind address — keep this at `0.0.0.0` so the app is reachable from outside the container |
| `ROOT_DIR` | **Yes** | — | The NAS storage root to serve, bind-mounted from the host |
| `SESSION_SECRET` | **Yes** | — | Cookie-signing secret |
| `ADMIN_USERNAME` / `ADMIN_PASSWORD` | Yes, on first run only | — | Bootstraps the first admin account when no users exist yet |
| `MAX_UPLOAD_SIZE_MB` | No | `10240` (10 GB) | Largest single upload accepted |
| `NAS_MOUNT_PATH` | No | `/mnt/nas` | Docker Compose only: host folder mounted at `ROOT_DIR` |
| `TRUST_PROXY` | No | `0` | Number of reverse proxies in front of the app |
| `COOKIE_SECURE` | No | `false` | Set to `true` when served over HTTPS, so the session cookie is never sent over plain HTTP |
| `DB_PATH` | No | `data/nas-dashboard.db` | SQLite database file |
| `LOG_LEVEL` | No | `info` | Pino log level: `trace`\|`debug`\|`info`\|`warn`\|`error`\|`fatal`\|`silent` |

If `ROOT_DIR` or `SESSION_SECRET` is missing, the server logs a clear error
and exits rather than starting in a broken state. If no users exist yet and
`ADMIN_USERNAME`/`ADMIN_PASSWORD` aren't set, it does the same — there would
be no way to log in otherwise.

### Behind an HTTPS reverse proxy

Set `TRUST_PROXY=1` and `COOKIE_SECURE=true`, and make sure the proxy sends
`X-Forwarded-For` and `X-Forwarded-Proto`. Without `TRUST_PROXY`, every visitor
appears to come from the proxy's address and shares one login rate limit. Also
raise the proxy's own body-size and timeout limits if you upload large files.

## Backups

Users, permissions and sessions live in the `db-data` Docker volume, separate
from your files. To back it up:

```bash
docker compose stop
docker compose cp nas-dashboard:/app/data ./nas-dashboard-backup
docker compose start
```

## Permissions model

- **Admins** bypass folder permissions entirely: full read/write access to
  everything under `ROOT_DIR`, plus exclusive access to the Admin panel.
- **Regular users** only see and can access folders an admin has explicitly
  granted them. A grant on a folder (e.g. `Movies`) automatically covers
  every subfolder underneath it, including ones created later — there's no
  need to grant permissions folder-by-folder as content is added.
- Each grant is `read` (browse/download/stream) or `write` (also
  upload/rename/move/delete/create subfolders). A more specific grant
  (deeper in the tree) always takes precedence over a broader one at the
  same or shallower depth.
- Requesting a folder with no matching grant returns "not found" rather than
  "forbidden," so a user can't tell the difference between a folder that
  doesn't exist and one they simply can't see.

Manage users and folder grants from the Admin panel (visible in the header
for admin accounts) — no config file edits or container restarts needed.

## Managing users and permissions

All of this happens in the browser, from the **Admin** link in the header
(only visible when you're logged in as an admin) — no SSH, no config files,
no restarting the container.

**Add a new user:**

1. Log in as an admin and click **Admin** in the header.
2. Under **Create user**, fill in a username and password, choose the role
   (`user` for a regular account, `admin` for another full-access account),
   and click **Create**.
3. Share that username/password with the person — they can log in
   immediately.

A brand-new `user` account can log in right away but won't see anything
until you grant it access to at least one folder (see below) — with no
grants, the root listing is empty for that account.

**Grant folder access:**

1. On the same Admin page, under **Grant folder permission**, pick the user
   from the dropdown.
2. Type the folder path *relative to your NAS root*, exactly as it appears
   when you browse it in the dashboard — e.g. `CatCourse` for a top-level
   folder, or `CatCourse/DILR Lectures` for a subfolder. No leading slash.
3. Choose the access level:
   - **read** — browse, stream/open, and download only.
   - **write** — everything `read` allows, plus upload, rename, move,
     delete, and creating new subfolders.
4. Click **Grant**.

A grant on a folder automatically covers everything inside it, including
subfolders you create later — you don't need to re-grant access every time
new content is added under an already-granted folder. If you want a
subfolder to have *different* access than its parent (e.g. `write` on
`CatCourse` but only `read` on `CatCourse/Answer Keys`), grant that
subfolder separately with its own access level — the more specific
(deeper) grant wins.

**Review or revoke a user's access:**

1. On the Admin page, click **Show permissions** next to a user to list
   their current folder grants.
2. Click **Revoke** next to any grant to remove it immediately.

**Remove a user:**

Click **Delete** next to their name in the Users list. You can't delete
your own account, or the last remaining admin account — the dashboard
blocks both so you can't accidentally lock yourself out.

## Local development (without Docker)

Backend:

```bash
npm install
ROOT_DIR=/path/to/test/folder SESSION_SECRET=dev-secret \
  ADMIN_USERNAME=admin ADMIN_PASSWORD=changeme \
  npm start
```

Frontend (in a separate terminal — proxies API calls to the backend above):

```bash
cd client
npm install
npm run dev
```

For a production-style run, build the frontend first and let the backend
serve it directly:

```bash
cd client && npm run build && cd ..
ROOT_DIR=... SESSION_SECRET=... ADMIN_USERNAME=... ADMIN_PASSWORD=... npm start
```

## Testing

```bash
# Backend (Jest + Supertest)
npm test

# Frontend (Vitest + React Testing Library)
cd client && npm test
```

## Project structure

```
server/
  index.js              Entry point: config, DB init, admin bootstrap, listen
  app.js                Express app assembly (middleware, routes, static serving)
  config.js              Environment variable loading/validation
  db.js                  SQLite schema initialization
  bootstrap.js           First-run admin account creation
  models/users.js         User CRUD + password hashing
  lib/
    pathSafety.js         Path traversal / symlink-escape protection
    permissionModel.js    Folder permission grants and access checks
    streaming.js           Range/206-aware file streaming
    sqliteSessionStore.js  Custom SQLite-backed express-session store
  routes/
    auth.js               Login / logout / current-user
    files.js               Browse, stream, download, upload, and file ops
    admin.js               User and folder-permission management
client/
  src/
    api/client.js          Fetch wrapper (cookies, JSON handling)
    context/AuthContext.jsx Auth state and session bootstrap
    pages/                  Login, Dashboard, Admin pages
    components/             File browser, media viewer, upload control, etc.
test/                    Backend test suite (Jest)
```

## Security notes

- All filesystem paths derived from user input are resolved and validated
  against `ROOT_DIR` before any file operation runs, rejecting both `../`
  traversal and symlinks that would escape the configured root.
- The container runs as an unprivileged user, not root.
- Failed logins are limited to 20 per IP address every 15 minutes, and each
  login gets a new session ID.
- Standard security headers, including a Content Security Policy, are set via
  [Helmet](https://helmetjs.github.io/).
- Session cookies are redacted from application logs.
- This application handles its own authentication and authorization; it
  does not provide TLS termination or network-level access control. Run it
  behind a reverse proxy or VPN (e.g. WireGuard) rather than exposing it
  directly to the public internet.

## Known limitations

- A handful of file-mutation operations (`mkdir`/`rename`/`move`/`delete`)
  are still synchronous on the Node event loop; deleting a very large number
  of files in one request can briefly delay other in-flight requests.
- Renaming or moving a file onto an existing filename overwrites the target
  without warning.
- Video/audio/image playback relies on the browser's native codec support;
  files in formats the browser can't decode natively will download instead
  of playing inline (there is no server-side transcoding).
