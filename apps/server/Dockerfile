# syntax=docker/dockerfile:1
# RonnAge game server (Colyseus). Build context = repository root:
#   docker build -f apps/server/Dockerfile -t ronnage-server .
# The files sent to the builder are whitelisted in apps/server/Dockerfile.dockerignore.

ARG NODE_VERSION=26

# --- build: install workspace deps, compile content bundle, bundle server, prune to prod deps ---
FROM node:${NODE_VERSION}-alpine AS build
# Node 26 images ship without corepack; pnpm exists only in this stage.
ARG PNPM_VERSION=12.30.1
RUN npm install --global pnpm@${PNPM_VERSION}
ENV CI=true
WORKDIR /repo

COPY pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=cache,id=ronnage-pnpm-store,target=/root/.local/share/pnpm/store,sharing=locked \
    pnpm fetch

COPY . .
RUN --mount=type=cache,id=ronnage-pnpm-store,target=/root/.local/share/pnpm/store,sharing=locked \
    pnpm install --frozen-lockfile --offline \
      --filter "@ronnage/server..." --filter "@ronnage/content-build..." \
 && pnpm --filter @ronnage/content-build run build \
 && pnpm --filter @ronnage/server run build \
 && pnpm --filter @ronnage/server deploy --prod /out

# --- runtime: bundled server + production node_modules, non-root, read-only friendly ---
FROM node:${NODE_VERSION}-alpine AS runtime
LABEL org.opencontainers.image.source="https://github.com/elvisek2020/web-ronnage-elvisek-cz" \
      org.opencontainers.image.title="ronnage-server" \
      org.opencontainers.image.description="RonnAge game server (Colyseus)"
# npm is not needed at runtime: drop it to shrink the attack surface.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx
ENV NODE_ENV=production
WORKDIR /app

# Relative paths below are the config defaults (CONTENT_BUNDLE, MIGRATIONS_DIR) resolved from /app.
COPY --from=build /out/package.json ./package.json
COPY --from=build /out/node_modules ./node_modules
COPY --from=build /repo/apps/server/dist ./dist
COPY --from=build /repo/apps/server/drizzle ./drizzle
COPY --from=build /repo/content/dist/content.bundle.json ./content/dist/content.bundle.json

# uid/gid 1000 of the official image; writes nothing, so it runs with a read-only root fs.
USER node
# 2567: Colyseus + /health (behind the client nginx). 9464: /metrics (internal network only).
EXPOSE 2567 9464
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.PORT ?? 2567}/health`).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "--enable-source-maps", "dist/index.js"]
