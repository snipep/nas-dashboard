# NAS Web Dashboard — Design Spec

Date: 2026-07-31

## Purpose

Replace the "connect to a network share with credentials" workflow with a web
dashboard that can browse, upload/download, and open/play files (including
video, with seekable playback) on the NAS storage mounted at
`/mnt/pve/NAS_Drive`. The dashboard must be reachable through the existing
WireGuard tunnel (not localhost-only), must have its own login and
per-user/per-folder permissions independent of WireGuard's network-level
access, and must run as a single Docker container alongside the existing
Docker-ready LXC on the host.

## Non-goals (v1)

- Video transcoding (direct-serve only; see "Video Serving" below).
- Thumbnail/preview generation for images or videos.
- Fine-grained per-file ACLs (permissions are per-folder, not per-file).
- Public internet exposure / TLS termination (the app runs inside the
  existing WireGuard tunnel; HTTPS termination, if ever needed, is out of
  scope for this build).
- Self-registration — all user accounts are created by an admin.

## Tech Stack

- **Backend:** Node.js + Express.
- **Frontend:** React, built to static files and served by the same Express
  process (single container, single port — no separate frontend container,
  no CORS/reverse-proxy config needed).
- **Persistence:** SQLite (via `better-sqlite3`), for users, folder
  permissions, and sessions. No external database service.
- **Auth:** server-side cookie sessions (httpOnly, sameSite), not JWT —
  simplest fit for a browser-only dashboard with no near-term mobile/API
  client.
- **Video serving:** direct-serve raw files with HTTP Range/206 support,
  relying on the browser's native codec support. No transcoding — keeps CPU
  load trivial, matching the modest host. Files in browser-incompatible
  formats/codecs (e.g. some HEVC-encoded `.mkv`) may not play inline; this is
  an accepted limitation of v1, not a bug. Standard MP4/H.264/WebM play and
  seek correctly.

## Architecture

```
┌─────────────────────────────────────────────┐
│              Express App (Node)               │
│                                                 │
│  ┌───────────┐  ┌────────────┐  ┌──────────┐ │
│  │ Auth       │  │ Files API  │  │ Admin    │ │
│  │ (session,  │  │ (browse,   │  │ API      │ │
│  │  login)    │  │  stream,   │  │ (users,  │ │
│  │            │  │  upload,   │  │  perms)  │ │
│  │            │  │  ops)      │  │          │ │
│  └─────┬──────┘  └─────┬──────┘  └────┬─────┘ │
│        │                │               │       │
│        └────────┬───────┴───────┬───────┘       │
│                  ▼               ▼                │
│         Permission middleware  SQLite (users,    │
│         (checks role + folder   sessions,        │
│          ACL on every request)  folder ACLs)     │
│                  │                                 │
│                  ▼                                 │
│         fs streaming layer (Range-aware)          │
│                  │                                 │
│                  ▼                                 │
│      Configurable root dir (env: ROOT_DIR)        │
│      e.g. bind-mounted /mnt/pve/NAS_Drive         │
└─────────────────────────────────────────────┘
        Static React build served at "/"
```

Every file-related request (browse, stream, upload, ops) flows through:
session auth check → resolve requested path safely under `ROOT_DIR` (reject
path traversal) → look up the user's folder permissions in SQLite → check
read/write requirement for the operation → proceed or reject.

## Configuration (env vars)

| Var | Purpose | Default |
|---|---|---|
| `PORT` | Port to listen on | `3000` |
| `HOST` | Bind address | `0.0.0.0` (must be all-interfaces, not localhost-only, so the container is reachable over the WireGuard tunnel/LAN, not just from itself) |
| `ROOT_DIR` | NAS root to serve, bind-mounted from the host | none — required |
| `SESSION_SECRET` | Cookie signing secret | none — required |
| `ADMIN_USERNAME` / `ADMIN_PASSWORD` | Bootstrap admin account, used only on first run when the `users` table is empty | none — required on first run |

The container mounts the entire `/mnt/pve/NAS_Drive` pool as `ROOT_DIR`
(rather than mounting only specific subfolders). This pool contains both
shareable content (`CatCourse`, `Vishdocs`) and Proxmox infrastructure
(`images/`, `template/`, `dump/`). Regular (non-admin) users see nothing
until explicitly granted a folder — infra folders are simply never granted
to anyone, so they're unreachable in practice even though the container can
technically see them on disk. The admin account (bypasses folder ACLs) can
see everything, which is acceptable since that account belongs to the NAS
owner.

## Data Model (SQLite)

```
users
  id, username (unique), password_hash (bcrypt), role ('admin' | 'user'), created_at

folder_permissions
  id, user_id (FK), folder_path (relative to ROOT_DIR, e.g. "CatCourse"), access ('read' | 'write')

sessions
  (session store table — session id, user id, expiry; managed by a
  SQLite-backed Express session store)
```

## Permission Rules

- `admin` role bypasses `folder_permissions` entirely: full read/write
  access to everything under `ROOT_DIR`, plus exclusive access to the Admin
  API (manage users, assign folder permissions).
- `user` role: for any path being accessed, the server finds the **longest
  matching prefix** among that user's `folder_permissions` rows. Example: a
  grant of `write` on `CatCourse` covers `CatCourse/DILR Lectures`,
  `CatCourse/Quant Lecture/Time Speed Distance`, and any new folder created
  later inside `CatCourse` (e.g. `CatCourse/NewBatch2026`) — permissions are
  inherited by subfolders automatically; there is no per-subfolder
  permission row to manage.
- No matching prefix → the server returns `404` (not `403`), so unauthorized
  users can't distinguish "folder exists but you can't see it" from "folder
  doesn't exist."
- `write` access on a folder allows: upload into it, delete/rename/move
  within paths covered by that same write grant, and create subfolders.
  `read` access allows browse, download, and stream/open only.
- Move operations require write access on **both** source and destination
  paths.
- Users and their folder permissions are managed through an in-app Admin UI
  (a settings page visible only to the `admin` role), backed by the tables
  above — no config file editing or container restart needed to add a user
  or change a permission.

## Auth Flow

- `POST /api/auth/login` — username + password → bcrypt compare → create
  server-side session → set httpOnly, sameSite cookie.
- `POST /api/auth/logout` — destroy session.
- `GET /api/auth/me` — current user + role, used by the frontend to decide
  what to render (e.g. whether to show the Admin UI).
- All `/api/files/*` and `/api/admin/*` routes require a valid session;
  `/api/admin/*` additionally requires `role === 'admin'`.
- First-run bootstrap: on startup, if the `users` table is empty, the app
  creates one admin user from `ADMIN_USERNAME`/`ADMIN_PASSWORD`. If those
  env vars are missing and no users exist, the app logs an error and refuses
  to start (there would be no way to log in otherwise).

## File API

Every incoming relative path is normalized and resolved against `ROOT_DIR`;
any resolved path that escapes `ROOT_DIR` (via `../` or symlink tricks) is
rejected with `400` before any permission check runs.

- `GET /api/files/list?path=...` — directory entries (name, type, size,
  mtime) for permitted folders only.
- `GET /api/files/stream?path=...` — the core "open/play" endpoint.
  - If a `Range` header is present, streams via
    `fs.createReadStream(path, {start, end})` and responds `206 Partial
    Content` with `Content-Range`, `Accept-Ranges: bytes`, and the correct
    `Content-Length` for the requested chunk — this is what lets a `<video>`
    element seek instead of only playing from the start.
  - If no `Range` header, streams the whole file with `200` and a
    `Content-Type` derived from the file extension.
  - Always sets `Accept-Ranges: bytes`.
- `GET /api/files/download?path=...` — same streaming mechanism, forces
  `Content-Disposition: attachment`.
- `POST /api/files/upload` (multipart) — streamed directly to disk (disk
  storage, not memory buffering) so a large video upload can't exhaust RAM
  on the host; requires write access on the target folder.
- `POST /api/files/mkdir`, `POST /api/files/rename`, `POST /api/files/move`,
  `DELETE /api/files/delete` — all folder-write-gated per the rules above.

**Frontend:** file browser with breadcrumb navigation and list/grid view, an
upload control with progress bar, and an inline `<video>`/`<img>`/`<audio>`
viewer (opened in a modal) that points its `src` directly at
`/api/files/stream` — the browser's native media element handles Range
requests automatically. No thumbnail generation in v1; entries show a
type-based icon.

## Docker

**Dockerfile:** multi-stage build. Stage 1 builds the React app (`npm run
build`). Stage 2 is a slim `node:20-alpine` runtime that copies the built
frontend, backend code, and production `node_modules`. `better-sqlite3`
requires native compilation, so build tools are present only in the build
stage, keeping the runtime image slim.

**docker-compose.yml:**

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

An `.env.example` file lists all required variables so nothing is
hardcoded, and `PORT`/`HOST` are both configurable to satisfy the
"must not default to localhost-only" requirement.

## Logging

Structured, readable stdout logging (via `pino`, falling back to
timestamped `console.log` if a dependency-free approach is preferred): one
line per request (method, path, user, status, duration), plus explicit log
lines for login success/failure, permission denials, and file operations
(who did what to which path). Startup logs print the resolved config
(root dir, port, bind address) so `docker logs`/`journalctl` immediately
show whether the container is misconfigured.

## Error Handling

Centralized Express error middleware returns consistent JSON
`{error: "message"}` with correct status codes (`400` bad/traversal path,
`401` not logged in, `403`/`404` permission, `500` unexpected). No stack
traces are ever sent to the client; full stack traces are logged
server-side only.

## Testing

- Backend integration tests (Jest + supertest): path-traversal rejection,
  folder-permission prefix matching (including subfolder inheritance and
  newly created subfolders), Range/206 streaming correctness, streamed
  upload behavior, and the full login/session flow.
- Frontend: basic component/rendering tests. Deep E2E testing is out of
  scope (YAGNI) for a personal-use tool.
