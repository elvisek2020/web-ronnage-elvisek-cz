#!/bin/sh
# RonnAge – restore test of a database backup (P1, ADR 0020, docs/milestones/P1.md §6.1).
#
#   sh /ops/backup/restore-test.sh [dump]
#
# Restores the newest BACKUP_ROOT/*.dump (or the given file) into a temporary database
# ronnage_restore_test_<epoch> on the same server, checks that the key tables exist and compares
# row counts with the source database (PGDATABASE), then always drops the temporary database.
# Never touches the source database. POSIX sh for busybox (postgres:19-alpine).
#
# Env: PG* (libpq; same as backup.sh, PGPASSWORD never printed), BACKUP_ROOT
#   (/var/lib/postgresql), RESTORE_TEST_COMPARE:
#     present (default)  the migration count equals the source's and every table with rows in
#                        the source has rows in the restore (the live database keeps changing)
#     exact              every table's row count equals the source's (CI: nothing writes meanwhile)
# Exit codes: 0 restore ok, 1 restore or a check failed, 2 bad arguments.

set -u

: "${PGHOST:=postgres}"
: "${PGPORT:=5432}"
: "${PGUSER:=ronnage}"
: "${PGDATABASE:=ronnage}"
export PGHOST PGPORT PGUSER PGDATABASE

BACKUP_ROOT="${BACKUP_ROOT:-/var/lib/postgresql}"
RESTORE_TEST_COMPARE="${RESTORE_TEST_COMPARE:-present}"

# Key tables (schema-qualified, quoted); the migrations table comes first. M5/M7 (night release)
# added the inventory ledger and the hotbar, M5.1 the event run history, M6.2 the discoveries,
# M6.1 the quests, M4.16 the account settings, M6.5 the chests, R2.3 the chains of events, V3 the
# buckles, G1 the door for guests (an older dump already fails on the migration count).
TABLES='drizzle.__drizzle_migrations public.account public.character public.session public.email_verification_token public.password_reset_token public.bug_report public.item_chest public.item_instance public.item_ledger public.character_hotbar public.event_run public.event_chain public.character_discovery public.character_quest public.character_quest_done public.character_buckle public.account_setting public.bot_profile public.bot_control public.bot_load_run public.guest_control'
MIGRATIONS_TABLE='drizzle.__drizzle_migrations'

source_db="$PGDATABASE"
temp_db=''

log() {
  printf '%s restore-test: %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"
}

fail() {
  log "FAILED: $*"
  exit 1
}

cleanup() {
  if [ -n "$temp_db" ]; then
    if dropdb --if-exists --force -d "$source_db" "$temp_db" 2>/dev/null ||
      dropdb --if-exists --force "$temp_db"; then
      log "dropped temporary database $temp_db"
    else
      log "warning: could not drop $temp_db; drop it by hand: dropdb --force $temp_db"
    fi
    temp_db=''
  fi
}

trap cleanup EXIT
trap 'exit 1' INT TERM HUP

case "$RESTORE_TEST_COMPARE" in
  present | exact) ;;
  *)
    log "error: RESTORE_TEST_COMPARE must be present or exact (got '$RESTORE_TEST_COMPARE')"
    exit 2
    ;;
esac
[ "$#" -le 1 ] || {
  log "usage: restore-test.sh [dump file]"
  exit 2
}

dump="${1:-}"
if [ -z "$dump" ]; then
  newest=$(ls -1 "$BACKUP_ROOT" 2>/dev/null | grep -E '\.dump$' | sort | tail -n 1)
  [ -n "$newest" ] || fail "no *.dump in $BACKUP_ROOT"
  dump="$BACKUP_ROOT/$newest"
fi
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

pg_isready -q -t 10 >/dev/null 2>&1 || fail "database $PGHOST:$PGPORT not ready"

candidate="ronnage_restore_test_$(date +%s)"
createdb -d "$source_db" "$candidate" 2>/dev/null || createdb "$candidate" ||
  fail "cannot create the temporary database $candidate"
temp_db="$candidate"
log "created temporary database $temp_db"

started_at=$(date +%s)
pg_restore --no-owner --no-acl --exit-on-error -d "$temp_db" "$dump" ||
  fail "pg_restore into $temp_db failed"
log "restored in $(($(date +%s) - started_at)) s"

# Quoted identifier of schema.table.
quoted() {
  printf '"%s"."%s"' "${1%%.*}" "${1#*.}"
}

# Row count of a table in a database, or "missing".
count_rows() {
  psql -X -q -A -t -v ON_ERROR_STOP=1 -d "$1" -c "SELECT count(*) FROM $(quoted "$2")" 2>/dev/null ||
    echo missing
}

failures=0
printf '%-32s %10s %10s  %s\n' table source restored result
for table in $TABLES; do
  src=$(count_rows "$source_db" "$table")
  dst=$(count_rows "$temp_db" "$table")
  result=ok
  if [ "$dst" = missing ]; then
    result='MISSING in restore'
  elif [ "$src" = missing ]; then
    result='ok (not in source)'
  elif [ "$RESTORE_TEST_COMPARE" = exact ] || [ "$table" = "$MIGRATIONS_TABLE" ]; then
    [ "$src" = "$dst" ] || result='MISMATCH'
  elif [ "$src" -gt 0 ] && [ "$dst" -eq 0 ]; then
    result='EMPTY in restore'
  fi
  case "$result" in
    ok*) ;;
    *) failures=$((failures + 1)) ;;
  esac
  printf '%-32s %10s %10s  %s\n' "$table" "$src" "$dst" "$result"
done

[ "$failures" -eq 0 ] || fail "$failures table check(s) failed (mode $RESTORE_TEST_COMPARE)"
log "OK: $dump_name restores (mode $RESTORE_TEST_COMPARE)"
exit 0
