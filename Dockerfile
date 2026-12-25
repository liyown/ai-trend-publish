# syntax=docker/dockerfile:1

# ── Build stage: install workspace and produce the Dashboard bundle ──────────
FROM node:24-slim AS build
WORKDIR /app

RUN corepack enable \
  && apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/cli/package.json ./apps/cli/package.json
COPY apps/dashboard/package.json ./apps/dashboard/package.json
COPY apps/docs/package.json ./apps/docs/package.json
COPY apps/extension/package.json ./apps/extension/package.json
COPY apps/server/package.json ./apps/server/package.json
COPY packages/contracts/package.json ./packages/contracts/package.json

RUN pnpm install --frozen-lockfile --filter . --filter @trendpublish/server... --filter @trendpublish/dashboard...

COPY tsconfig.json ./
COPY apps ./apps
COPY packages ./packages

RUN pnpm run build

# ── Runtime stage: the server runs TypeScript sources through tsx ────────────
FROM node:24-slim AS runtime
WORKDIR /app

ENV NODE_ENV=production
ENV TRENDPUBLISH_SQLITE_PATH=/app/data/trendpublish.sqlite3
ENV TRENDPUBLISH_OBJECT_STORAGE_PATH=/app/data/objects

# Pin pnpm in the image so startup needs no network download.
RUN npm install -g pnpm@10.24.0

COPY --from=build /app ./
RUN mkdir -p /app/data && chown -R node:node /app

USER node

EXPOSE 8000

CMD ["node_modules/.bin/tsx", "apps/server/src/server.ts"]