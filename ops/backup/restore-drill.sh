#!/bin/sh
# RonnAge – restore drill for CI and throwaway databases (P1, ADR 0020, docs/milestones/P1.md
# §6.2). DESTRUCTIVE: it changes PGDATABASE and then replaces it with a backup. Refuses to run
# unless RESTORE_DRILL=1.
#
#   RESTORE_DRILL=1 sh /ops/backup/restore-drill.sh [dump]
#
# Proves that restore.sh brings back a backup over a live database whose schema is NEWER than the
# dump – the rollback case where `pg_restore --clean` breaks: it records the live counts (rows,
# migrations, foreign keys, indexes), simulates a later migration (a table referencing account
# plus a row in drizzle.__drizzle_migrations) and an extra account, runs
# `restore.sh --confirm <dump>` and checks that PGDATABASE again matches the recorded counts, that
# the simulated table is gone and that the fallback database still has it; then drops the
# fallback. Run it right after a backup of an otherwise idle database (CI job backup-restore).
#
# Env: PG*, BACKUP_ROOT (/var/lib/postgresql), RESTORE_MAINTENANCE_DB (postgres), RESTORE_DRILL.
# Exit codes: 0 drill passed, 1 a check failed, 2 refused / bad arguments.

set -u

: "${PGHOST:=postgres}"
: "${PGPORT:=5432}"
: "${PGUSER:=ronnage}"
: "${PGDATABASE:=ronnage}"
export PGHOST PGPORT PGUSER PGDATABASE

BACKUP_ROOT="${BACKUP_ROOT:-/var/lib/postgresql}"
SCRIPT_DIR=$(dirname "$0")
TARGET_DB="$PGDATABASE"
MAINTENANCE_DB="${RESTORE_MAINTENANCE_DB:-postgres}"

log() {
  printf '%s restore-drill: %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"
}

fail() {
  log "FAILED: $*"
  exit 1
}

if [ "${RESTORE_DRILL:-0}" != 1 ]; then
  log "refusing: this drill modifies and replaces database '$TARGET_DB'; set RESTORE_DRILL=1 (CI / throwaway only)"
  exit 2
fi
[ "$#" -le 1 ] || {
  log "usage: RESTORE_DRILL=1 restore-drill.sh [dump file]"
  exit 2
}

dump="${1:-}"
if [ -z "$dump" ]; then
  newest=$(ls -1 "$BACKUP_ROOT" 2>/dev/null | grep -E '\.dump$' | sort | tail -n 1)
  [ -n "$newest" ] || fail "no *.dump in $BACKUP_ROOT"
  dump="$BACKUP_ROOT/$newest"
fi

q() {
  psql -X -q -A -t -v ON_ERROR_STOP=1 -d "$1" -c "$2"
}

# One line of counts that must survive a backup + restore round trip.
STATE_SQL="SELECT concat_ws(' ',
  (SELECT count(*) FROM drizzle.__drizzle_migrations),
  (SELECT count(*) FROM public.account),
  (SELECT count(*) FROM public.character),
  (SELECT count(*) FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace
     WHERE n.nspname = 'public' AND c.contype = 'f'),
  (SELECT count(*) FROM pg_indexes WHERE schemaname = 'public'))"

before=$(q "$TARGET_DB" "$STATE_SQL") || fail "cannot read the state of '$TARGET_DB'"
log "state before (migrations accounts characters fks indexes): $before"

q "$TARGET_DB" "CREATE TABLE zz_restore_drill (id serial PRIMARY KEY,
    account_id uuid NOT NULL REFERENCES account(id) ON DELETE CASCADE)" >/dev/null ||
  fail "cannot simulate a later migration"
q "$TARGET_DB" "INSERT INTO drizzle.__drizzle_migrations (hash, created_at)
    VALUES ('restore-drill', 9999999999999)" >/dev/null || fail "cannot add a migration row"
q "$TARGET_DB" "INSERT INTO account (email, password_hash)
    VALUES ('restore-drill@ronnage.test', 'not-a-real-hash')" >/dev/null ||
  fail "cannot add an account"
q "$TARGET_DB" "INSERT INTO zz_restore_drill (account_id)
    SELECT id FROM account WHERE email = 'restore-drill@ronnage.test'" >/dev/null ||
  fail "cannot add a row referencing account"
log "state with the simulated newer schema: $(q "$TARGET_DB" "$STATE_SQL")"

# restore.sh refuses while anybody is connected. A psql above has returned, but its server process may
# need a moment to end, so wait for that here (at most 10 s) instead of failing by chance.
tries=0
while [ "$(q "$MAINTENANCE_DB" "SELECT count(*) FROM pg_stat_activity WHERE datname = '$TARGET_DB'")" != 0 ]; do
  tries=$((tries + 1))
  [ "$tries" -le 10 ] || break
  sleep 1
done

sh "$SCRIPT_DIR/restore.sh" --confirm "$dump" || fail "restore.sh failed"

after=$(q "$TARGET_DB" "$STATE_SQL") || fail "cannot read the state of '$TARGET_DB' after the restore"
log "state after the restore: $after"
[ "$after" = "$before" ] || fail "state after the restore ($after) differs from before ($before)"
[ "$(q "$TARGET_DB" "SELECT count(*) FROM pg_tables WHERE tablename = 'zz_restore_drill'")" = 0 ] ||
  fail "the simulated table is still in '$TARGET_DB'"

fallback=$(q "$MAINTENANCE_DB" "SELECT datname FROM pg_database
    WHERE datname LIKE '${TARGET_DB}\\_before\\_restore\\_%' ORDER BY datname DESC LIMIT 1")
[ -n "$fallback" ] || fail "no fallback database ${TARGET_DB}_before_restore_* found"
[ "$(q "$fallback" "SELECT count(*) FROM zz_restore_drill")" = 1 ] ||
  fail "the fallback $fallback lost the simulated table"
dropdb --force --maintenance-db="$MAINTENANCE_DB" "$fallback" || fail "cannot drop the fallback $fallback"
log "dropped the fallback $fallback"
log "OK: restore.sh replaced a newer live schema with $(basename "$dump")"
exit 0
