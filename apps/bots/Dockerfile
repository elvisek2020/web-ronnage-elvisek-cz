# syntax=docker/dockerfile:1
# RonnAge bots service (M4.19, ADR 0064): plays the server's own bots through the public entrypoint.
# Build context = repository root, the same commit as the server and the client (content hash):
#   docker build -f apps/bots/Dockerfile -t ronnage-bots .
# The files sent to the builder are whitelisted in apps/bots/Dockerfile.dockerignore.

ARG NODE_VERSION=26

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
      --filter "@ronnage/bots..." --filter "@ronnage/content-build..." \
 && pnpm --filter @ronnage/content-build run build \
 && pnpm --filter @ronnage/bots run build \
 && pnpm --filter @ronnage/bots deploy --prod /out

FROM node:${NODE_VERSION}-alpine AS runtime
LABEL org.opencontainers.image.source="https://github.com/elvisek2020/web-ronnage-elvisek-cz" \
      org.opencontainers.image.title="ronnage-bots" \
      org.opencontainers.image.description="RonnAge bots service"
# npm is not needed at runtime: drop it to shrink the attack surface.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx
ENV NODE_ENV=production
WORKDIR /app

COPY --from=build /out/package.json ./package.json
COPY --from=build /out/node_modules ./node_modules
COPY --from=build /repo/apps/bots/dist ./dist
COPY --from=build /repo/content/dist/content.bundle.json ./content/dist/content.bundle.json

# uid/gid 1000 of the official image; writes nothing, listens on loopback only (healthcheck).
USER node
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.BOTS_HEALTH_PORT ?? 9466}/`).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "--enable-source-maps", "dist/index.js"]
