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
COPY --from=server-build /app/node_modules ./node_modules
COPY package*.json ./
COPY server/ ./server/
COPY --from=client-build /app/client/dist ./client/dist

ENV NODE_ENV=production
EXPOSE 3000

CMD ["node", "server/index.js"]
