#!/bin/sh
# RonnAge – restore a database backup in place of the live database (P1, ADR 0020,
# docs/milestones/P1.md §6.2).
#
#   sh /ops/backup/restore.sh --confirm <dump>
#
# Never runs `pg_restore --clean` over the live schema (a newer schema – tables of later
# migrations referencing account – makes --clean fail half-way and leaves the database
# dismantled). Instead:
#   1. verifies the dump's .sha256 (when present) and that nothing is connected to PGDATABASE
#      (stop the server first),
#   2. restores into a NEW database <PGDATABASE>_restore_<epoch> with --single-transaction
#      --exit-on-error (a failure drops it again; the live database is never touched),
#   3. swaps in one transaction: PGDATABASE → <PGDATABASE>_before_restore_<epoch> (kept as the
#      fallback), the new database → PGDATABASE.
# The restored database has the dump's drizzle.__drizzle_migrations, so a newer server image
# migrates it forward at startup. Drop the fallback by hand once the server runs fine:
#   dropdb --force <PGDATABASE>_before_restore_<epoch>
# Needs free disk space for a second copy of the database. POSIX sh for busybox
# (postgres:19-alpine); the role in PGUSER needs CREATEDB and must own PGDATABASE (the compose
# role is the superuser POSTGRES_USER).
#
# Env: PG* (libpq; PGPASSWORD never printed), RESTORE_MAINTENANCE_DB (postgres): the database
#   the script connects to for CREATE/ALTER DATABASE.
# Exit codes: 0 restored and swapped, 1 failed (the live database is unchanged), 2 bad arguments.

set -u

: "${PGHOST:=postgres}"
: "${PGPORT:=5432}"
: "${PGUSER:=ronnage}"
: "${PGDATABASE:=ronnage}"
export PGHOST PGPORT PGUSER

TARGET_DB="$PGDATABASE"
MAINTENANCE_DB="${RESTORE_MAINTENANCE_DB:-postgres}"
# Everything below connects to the maintenance database unless it names a database itself.
PGDATABASE="$MAINTENANCE_DB"
export PGDATABASE

new_db=''

log() {
  printf '%s restore: %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"
}

fail() {
  log "FAILED: $*"
  exit 1
}

usage() {
  log "usage: restore.sh --confirm <dump file>   (replaces database '$TARGET_DB')"
  exit 2
}

cleanup() {
  if [ -n "$new_db" ]; then
    if dropdb --if-exists --force --maintenance-db="$MAINTENANCE_DB" "$new_db" 2>/dev/null; then
      log "dropped the unfinished restore database $new_db; '$TARGET_DB' is unchanged"
    else
      log "warning: could not drop $new_db; drop it by hand: dropdb --force $new_db"
    fi
    new_db=''
  fi
}

trap cleanup EXIT
trap 'exit 1' INT TERM HUP

confirm=0
dump=''
for arg in "$@"; do
  case "$arg" in
    --confirm) confirm=1 ;;
    -*) usage ;;
    *)
      [ -z "$dump" ] || usage
      dump="$arg"
      ;;
  esac
done
[ -n "$dump" ] || usage
if [ "$confirm" -ne 1 ]; then
  log "refusing without --confirm: this replaces database '$TARGET_DB' (the old one is kept as a fallback)"
  exit 2
fi
case "$TARGET_DB" in
  '' | *[!A-Za-z0-9_]*) fail "PGDATABASE must match [A-Za-z0-9_]+ (got '$TARGET_DB')" ;;
esac
[ "$TARGET_DB" != "$MAINTENANCE_DB" ] || fail "PGDATABASE must differ from RESTORE_MAINTENANCE_DB"

[ -f "$dump" ] || fail "dump $dump not found"
[ -r "$dump" ] || fail "dump $dump is not readable for uid $(id -u)"
dump_dir=$(dirname "$dump")
dump_name=$(basename "$dump")
log "dump $dump_name ($(wc -c <"$dump" | tr -d ' ') bytes)"
if [ -f "$dump.sha256" ]; then
  (cd "$dump_dir" && sha256sum -c "$dump_name.sha256" >/dev/null 2>&1) ||
    fail "checksum mismatch: $dump_name does not match $dump_name.sha256"
  log "checksum ok"
else
  log "no $dump_name.sha256, checksum skipped"
fi
pg_restore --list "$dump" >/dev/null 2>&1 || fail "$dump_name is not a readable pg_dump -Fc archive"

pg_isready -q -t 10 >/dev/null 2>&1 || fail "database server $PGHOST:$PGPORT not ready"

sql() {
  psql -X -q -A -t -v ON_ERROR_STOP=1 -c "$1"
}

# Other sessions on the live database (the server must be stopped: it would keep writing to the
# old database, and ALTER DATABASE … RENAME refuses while anyone is connected).
connections() {
  sql "SELECT count(*) FROM pg_stat_activity WHERE datname = '$TARGET_DB' AND pid <> pg_backend_pid()"
}

target_exists=$(sql "SELECT count(*) FROM pg_database WHERE datname = '$TARGET_DB'") ||
  fail "cannot query pg_database on $PGHOST:$PGPORT"
if [ "$target_exists" = 1 ]; then
  busy=$(connections) || fail "cannot query pg_stat_activity"
  [ "$busy" = 0 ] ||
    fail "$busy session(s) connected to '$TARGET_DB'; stop the server first (docker compose stop server)"
fi

stamp=$(date -u +%Y%m%d%H%M%S)
candidate="${TARGET_DB}_restore_${stamp}"
fallback="${TARGET_DB}_before_restore_${stamp}"
createdb --maintenance-db="$MAINTENANCE_DB" "$candidate" || fail "cannot create $candidate"
new_db="$candidate"
log "created $new_db"

started_at=$(date +%s)
pg_restore --no-owner --no-acl --exit-on-error --single-transaction -d "$new_db" "$dump" ||
  fail "pg_restore into $new_db failed"
log "restored into $new_db in $(($(date +%s) - started_at)) s"

if [ "$target_exists" = 1 ]; then
  busy=$(connections) || fail "cannot query pg_stat_activity"
  [ "$busy" = 0 ] || fail "$busy session(s) connected to '$TARGET_DB' meanwhile; stop the server and run again"
  # ALTER DATABASE … RENAME may run inside a transaction block: both renames or none.
  psql -X -q -v ON_ERROR_STOP=1 -1 \
    -c "ALTER DATABASE \"$TARGET_DB\" RENAME TO \"$fallback\"" \
    -c "ALTER DATABASE \"$new_db\" RENAME TO \"$TARGET_DB\"" ||
    fail "swapping the databases failed"
  new_db=''
  log "OK: '$TARGET_DB' now holds $dump_name; the previous database is kept as '$fallback'"
  log "once the server runs fine: dropdb --force $fallback"
else
  psql -X -q -v ON_ERROR_STOP=1 -c "ALTER DATABASE \"$new_db\" RENAME TO \"$TARGET_DB\"" ||
    fail "renaming $new_db failed"
  new_db=''
  log "OK: '$TARGET_DB' did not exist and now holds $dump_name"
fi
log "start the server: it migrates an older backup forward at startup"
exit 0
