# --- Stage 1: build the React frontend ---
FROM node:22-alpine AS client-build
WORKDIR /app/client
COPY client/package*.json ./
RUN npm ci
COPY client/ ./
RUN npm run build

# --- Stage 2: build backend native deps (better-sqlite3, bcrypt) ---
FROM node:22-alpine AS server-build
RUN apk add --no-cache python3 make g++
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev

# --- Stage 3: runtime ---
FROM node:22-alpine
WORKDIR /app
COPY --from=server-build --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node package*.json ./
COPY --chown=node:node server/ ./server/
COPY --from=client-build --chown=node:node /app/client/dist ./client/dist

# The db-data volume mounts here. Creating the directory node-owned in the image
# makes Docker initialize the named volume with the same ownership; without it
# the volume would be created root:root and the unprivileged process could not
# create the SQLite database.
RUN mkdir -p /app/data && chown node:node /app/data

ENV NODE_ENV=production
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=3s \
  CMD wget -q -O /dev/null "http://127.0.0.1:${PORT:-3000}/api/health" || exit 1

# Run unprivileged. Beyond general hardening this keeps uploaded files off
# root:root on the bind-mounted NAS share, so the existing SMB workflow can
# still modify and delete them. See .env.example for the ownership note.
USER node

CMD ["node", "server/index.js"]
