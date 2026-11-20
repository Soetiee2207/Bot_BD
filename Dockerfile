# =========================================================
# Stage 1: Builder (compile TypeScript & native addons)
# =========================================================
FROM node:22-bookworm-slim AS builder

WORKDIR /app

# Build tools for native addons (better-sqlite3, @node-rs/argon2 fallback)
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 \
    make \
    g++ \
    && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json tsconfig.build.json ./
COPY src ./src

RUN npm run build && npm prune --omit=dev

# =========================================================
# Stage 2: Runtime (lean non-root Node.js image)
# =========================================================
FROM node:22-bookworm-slim AS runner

WORKDIR /app

ENV NODE_ENV=production

# Prepare persistent data directory owned by non-root 'node' user (UID 1000)
RUN mkdir -p /app/data/reports && chown -R node:node /app

COPY --chown=node:node package.json package-lock.json ./
COPY --chown=node:node --from=builder /app/node_modules ./node_modules
COPY --chown=node:node --from=builder /app/dist ./dist

USER node

EXPOSE 3000

CMD ["npm", "start"]
