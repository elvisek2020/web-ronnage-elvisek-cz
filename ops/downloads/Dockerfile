# Packages of the desktop app behind https://<game>/download/ (docs/modules/desktop.md, ADR 0054).
# Only static files: the packages of one shell version, latest.json and SHA256SUMS.
#
#   docker build --build-context files=<folder with the packages> -t <name>:<shell version> ops/downloads
#
# The folder is prepared by `node desktop/scripts/release.js manifest <folder>`; the packages never lie
# in the repository. No RUN on purpose: both platforms are built without emulation.
FROM nginxinc/nginx-unprivileged:1.30-alpine
COPY nginx.conf /etc/nginx/nginx.conf
COPY --from=files latest.json SHA256SUMS RonnAge-*.dmg RonnAge-*.exe /usr/share/nginx/html/download/
USER 101
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:8081/healthz || exit 1
# Not the entrypoint of the base image: its scripts want to rewrite a configuration we do not have.
ENTRYPOINT ["nginx"]
CMD ["-g", "daemon off;"]
