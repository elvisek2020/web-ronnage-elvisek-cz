# syntax=docker/dockerfile:1
# RonnAge client: static Vite build served by unprivileged nginx, which is also the public
# entrypoint (proxies /ws/, /api/ and /health to the game server).
# Build from the repo root: docker build -f apps/client/Dockerfile .

# The build output is platform independent, so build once on the native platform.
FROM --platform=$BUILDPLATFORM node:26-alpine AS build
# Node 26 images ship without corepack.
RUN npm install --global pnpm@12.30.1
WORKDIR /repo

# Dependencies first (cached while the lockfile is unchanged).
COPY pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    pnpm fetch

COPY . .
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    pnpm install --offline --frozen-lockfile \
      --filter "@ronnage/client..." --filter "@ronnage/content-build..."

# The client bakes in the i18n catalog from the content bundle and the version from version.json.
RUN pnpm content:build && pnpm --filter @ronnage/client run build

FROM nginxinc/nginx-unprivileged:1.30-alpine
ENV NGINX_ENTRYPOINT_QUIET_LOGS=1
# Replace the stock config entirely; an empty conf.d also keeps the entrypoint scripts from
# touching files (the root filesystem is read-only at runtime).
USER root
RUN rm -f /etc/nginx/conf.d/*.conf
COPY apps/client/nginx/nginx.conf /etc/nginx/nginx.conf
COPY apps/client/nginx/server.conf /etc/nginx/ronnage/server.conf
COPY --from=build /repo/apps/client/dist /usr/share/nginx/html
USER 101
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:8081/healthz || exit 1
