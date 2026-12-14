# One base image reference for every stage, so all layers share the same base.
ARG NODE_IMAGE=public.ecr.aws/docker/library/node:24-slim
ARG BUN_VERSION=1.4.5-canary.20261214.1

# ---------------------------------------------------------------------------
# Full dependencies (for the build)
# The only inputs are package.json + the lockfile, so app-code edits keep this
# layer cached.
# ---------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS bun
ARG BUN_VERSION=1.4.5-canary.20261214.1
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl \
  && rm -rf /var/lib/apt/lists/*
RUN mkdir -p /tmp/bun \
  && curl -fsSL "https://registry.npmjs.org/@oven/bun-linux-x64/-/bun-linux-x64-${BUN_VERSION}.tgz" | tar -xz -C /tmp/bun \
  && install -m 0755 /tmp/bun/package/bin/bun /usr/local/bin/bun \
  && rm -rf /tmp/bun

FROM bun AS deps
WORKDIR /app
COPY package.json bun.lock ./
# better-sqlite3 13 ships prebuilt binaries for this platform, but the
# package-manager fallback would still demand Python and a C++ toolchain
# (absent from the -slim image). esbuild resolves its binary from its
# platform package, so its postinstall is not needed either.
RUN --mount=type=cache,target=/root/.bun/install/cache \
    bun install --frozen-lockfile --ignore-scripts

# ---------------------------------------------------------------------------
# Build
# node_modules comes from the deps stage as a plain COPY, so a source change
# never triggers a reinstall.
# ---------------------------------------------------------------------------
FROM bun AS build
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN bun run build

# ---------------------------------------------------------------------------
# Production dependencies only
# Kept separate so the runtime stage gets node_modules as a deterministic COPY
# keyed on the lockfile instead of installing again.
# ---------------------------------------------------------------------------
FROM bun AS prod-deps
WORKDIR /app
COPY package.json bun.lock ./
RUN --mount=type=cache,target=/root/.bun/install/cache \
    bun install --frozen-lockfile --production --ignore-scripts

# ---------------------------------------------------------------------------
# Runtime
# ---------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production
WORKDIR /app
# Ownership is set once, before anything is copied in, so it can never be
# invalidated by a code change (it used to sit after the COPYs and re-chown on
# every build). /app/data is the volume mount.
RUN chown node:node /app \
  && mkdir -p /app/data \
  && chown node:node /app/data
# server.js is ESM: Node reads `"type": "module"` from this file to load it.
COPY package.json ./
COPY --from=prod-deps /app/node_modules ./node_modules
# Rarely changing app artifacts first...
COPY --chown=node:node server.js ./
COPY --chown=node:node server ./server
COPY --chown=node:node drizzle ./drizzle
COPY --chown=node:node scripts ./scripts
# Cyrillic fonts for server-side PDF rendering; PDF_FONT_DIR can point elsewhere.
COPY --chown=node:node assets/fonts ./assets/fonts
# ...then the build output, which changes on every code edit, last.
COPY --chown=node:node --from=build /app/build ./build
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# /app/data is the volume mount. Migrations run before the server so a new
# container is only healthy once its schema is ready. `exec` keeps node as PID 1
# so srvx receives SIGTERM and drains in-flight requests during a rolling update.
CMD ["sh", "-c", "node scripts/migrate.mjs && exec node server.js"]
