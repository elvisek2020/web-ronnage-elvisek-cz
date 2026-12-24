#!/bin/sh
# Compares the content hash of the pulled client and server image BEFORE `docker compose up -d`.
# In production the server refuses every client built from other content (4001), so a mixed pair
# (one image of another commit) would let nobody in. Run it in the folder with docker-compose.yml:
#
#   docker compose pull && sh ops/deploy/check-images.sh && docker compose up -d
#
# Starts two short-lived containers without ports or dependencies; the running stack, the
# maintenance window and the database are not touched. Exit 0 = same content, 1 = do not deploy.
set -eu

fail() {
  echo "check-images: $1" >&2
  echo "check-images: do not run 'up -d'. Pin both images to one commit (RONNAGE_TAG=sha-<commit> in .env) and pull again." >&2
  exit 1
}

# -T: no terminal, so no carriage returns in the output; </dev/null: never reads the caller's input.
client=$(docker compose run --rm --no-deps -T --entrypoint cat client \
  /usr/share/nginx/html/content-hash.txt </dev/null) || fail 'the client image has no content-hash.txt (older than M6?)'
server=$(docker compose run --rm --no-deps -T --entrypoint node server -e '
  const bytes = require("node:fs").readFileSync(process.env.CONTENT_BUNDLE ?? "content/dist/content.bundle.json");
  console.log(require("node:crypto").createHash("sha256").update(bytes).digest("hex").slice(0, 16));
' </dev/null) || fail 'the content of the server image could not be read'

printf '%s' "$client" | grep -Eqx '[0-9a-f]{16}' || fail 'the client image has no valid content hash'
printf '%s' "$server" | grep -Eqx '[0-9a-f]{16}' || fail 'the server image has no valid content hash'
[ "$client" = "$server" ] || fail "different content: client $client, server $server"

# M4.19: the opt-in service `bots` carries the content too; only checked when its profile is on.
if docker compose config --services </dev/null | grep -qx bots; then
  bots=$(docker compose run --rm --no-deps -T --entrypoint node bots -e '
    const bytes = require("node:fs").readFileSync("content/dist/content.bundle.json");
    console.log(require("node:crypto").createHash("sha256").update(bytes).digest("hex").slice(0, 16));
  ' </dev/null) || fail 'the content of the bots image could not be read'
  [ "$bots" = "$server" ] || fail "different content: bots $bots, server $server"
fi
echo "check-images: all images have the same content ($client)"
