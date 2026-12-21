#!/bin/sh
# RonnAge – database backup loop (P1, ADR 0020, docs/milestones/P1.md §6.1).
#
# Entrypoint of the compose service `backup` (profile `backup`, image postgres:19-alpine, runs as
# uid 70, read-only root, only the ronnage_db network). POSIX sh for busybox ash.
#
# Every BACKUP_INTERVAL_S (first run BACKUP_START_DELAY_S after start):
#   pg_dump -Fc → <prefix>-<UTC>.dump.partial → pg_restore --list (catches truncated files)
#   → <name>.dump.sha256 → rename to <name>.dump → last-success → keep the newest BACKUP_KEEP.
# A failed run removes its partial file, keeps the old backups and the loop goes on.
#
# Env (defaults): PGHOST (postgres) PGPORT (5432) PGUSER (ronnage) PGDATABASE (ronnage)
#   PGPASSWORD (libpq; never printed), BACKUP_ROOT (/var/lib/postgresql), BACKUP_INTERVAL_S
#   (21600), BACKUP_START_DELAY_S (300), BACKUP_KEEP (28), BACKUP_ONCE (0; 1 = one backup now,
#   exit code = result), BACKUP_PREFIX (ronnage).
# Exit codes: 0 ok / stopped by TERM or INT, 1 backup failed (BACKUP_ONCE=1 only), 2 bad env.
#
# With arguments the script runs them instead (docker-entrypoint convention), so one-off commands
# work through the service's entrypoint and PG* environment, e.g.
#   docker compose --profile backup run --rm backup sh /ops/backup/restore-test.sh
#   docker compose --profile backup run --rm backup ls -l /var/lib/postgresql

set -u

if [ "$#" -gt 0 ]; then
  exec "$@"
fi

: "${PGHOST:=postgres}"
: "${PGPORT:=5432}"
: "${PGUSER:=ronnage}"
: "${PGDATABASE:=ronnage}"
export PGHOST PGPORT PGUSER PGDATABASE

BACKUP_ROOT="${BACKUP_ROOT:-/var/lib/postgresql}"
BACKUP_INTERVAL_S="${BACKUP_INTERVAL_S:-21600}"
BACKUP_START_DELAY_S="${BACKUP_START_DELAY_S:-300}"
BACKUP_KEEP="${BACKUP_KEEP:-28}"
BACKUP_ONCE="${BACKUP_ONCE:-0}"
BACKUP_PREFIX="${BACKUP_PREFIX:-ronnage}"

# Seconds to wait for the database before a run counts as failed.
READY_TIMEOUT_S=60

child=''
partial=''

log() {
  printf '%s backup: %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"
}

usage_error() {
  log "error: $*"
  exit 2
}

is_uint() {
  case "$1" in
    '' | *[!0-9]*) return 1 ;;
    *) return 0 ;;
  esac
}

validate_env() {
  is_uint "$BACKUP_INTERVAL_S" && [ "$BACKUP_INTERVAL_S" -ge 60 ] ||
    usage_error "BACKUP_INTERVAL_S must be an integer >= 60 (got '$BACKUP_INTERVAL_S')"
  is_uint "$BACKUP_START_DELAY_S" ||
    usage_error "BACKUP_START_DELAY_S must be an integer >= 0 (got '$BACKUP_START_DELAY_S')"
  is_uint "$BACKUP_KEEP" && [ "$BACKUP_KEEP" -ge 1 ] ||
    usage_error "BACKUP_KEEP must be an integer >= 1 (got '$BACKUP_KEEP')"
  case "$BACKUP_ONCE" in
    0 | 1) ;;
    *) usage_error "BACKUP_ONCE must be 0 or 1 (got '$BACKUP_ONCE')" ;;
  esac
  case "$BACKUP_PREFIX" in
    '' | *[!A-Za-z0-9_-]*) usage_error "BACKUP_PREFIX may contain only A-Z a-z 0-9 _ - (got '$BACKUP_PREFIX')" ;;
  esac
  is_uint "$PGPORT" || usage_error "PGPORT must be an integer (got '$PGPORT')"
  [ -d "$BACKUP_ROOT" ] || usage_error "BACKUP_ROOT $BACKUP_ROOT is not a directory"
  [ -w "$BACKUP_ROOT" ] ||
    usage_error "BACKUP_ROOT $BACKUP_ROOT is not writable for uid $(id -u) (a host directory must be chown 70:70)"
}

on_signal() {
  log "stopping (signal)"
  if [ -n "$child" ]; then
    kill "$child" 2>/dev/null
    wait "$child" 2>/dev/null
  fi
  [ -n "$partial" ] && rm -f "$partial"
  exit 0
}

# Runs a command in the background and waits for it, so TERM/INT are handled at once (a trap
# fires only after a foreground command ends). Returns the command's exit code.
run_waiting() {
  "$@" &
  child=$!
  wait "$child"
  rc=$?
  child=''
  return "$rc"
}

pause() {
  run_waiting sleep "$1"
}

wait_ready() {
  waited=0
  while ! pg_isready -q -t 2 >/dev/null 2>&1; do
    if [ "$waited" -ge "$READY_TIMEOUT_S" ]; then
      log "error: database $PGHOST:$PGPORT/$PGDATABASE not ready after ${READY_TIMEOUT_S} s"
      return 1
    fi
    pause 2
    waited=$((waited + 2))
  done
  return 0
}

file_size() {
  wc -c <"$1" | tr -d ' '
}

rotate() {
  count=0
  # Names carry a sortable UTC time stamp: newest first.
  for file in $(ls -1 "$BACKUP_ROOT" 2>/dev/null | grep -E "^${BACKUP_PREFIX}-[0-9]{8}T[0-9]{6}Z\.dump\$" | sort -r); do
    count=$((count + 1))
    if [ "$count" -gt "$BACKUP_KEEP" ]; then
      rm -f "$BACKUP_ROOT/$file" "$BACKUP_ROOT/$file.sha256"
      log "rotated out $file"
    fi
  done
  # Leftovers of interrupted runs (older than one interval, so a parallel run is never hit).
  stale_min=$((BACKUP_INTERVAL_S / 60))
  find "$BACKUP_ROOT" -maxdepth 1 -type f -name "${BACKUP_PREFIX}-*.partial" -mmin "+$stale_min" \
    -exec rm -f {} \; 2>/dev/null
  find "$BACKUP_ROOT" -maxdepth 1 -type f -name "${BACKUP_PREFIX}-*.dump.sha256" | while read -r sum; do
    [ -f "${sum%.sha256}" ] || rm -f "$sum"
  done
}

backup_once() {
  started_at=$(date +%s)
  name="${BACKUP_PREFIX}-$(date -u +%Y%m%dT%H%M%SZ).dump"
  final="$BACKUP_ROOT/$name"
  partial="$final.partial"

  wait_ready || return 1
  log "dumping $PGDATABASE@$PGHOST:$PGPORT to $name"
  if ! run_waiting pg_dump -Fc -Z 6 --no-owner --no-acl -f "$partial"; then
    log "error: pg_dump failed; $name discarded, older backups kept"
    rm -f "$partial"
    partial=''
    return 1
  fi
  if ! run_waiting pg_restore --list "$partial" >/dev/null; then
    log "error: pg_restore --list cannot read the dump; $name discarded, older backups kept"
    rm -f "$partial"
    partial=''
    return 1
  fi
  # The checksum names the final file, so `sha256sum -c <name>.sha256` works in BACKUP_ROOT.
  if ! hash=$(sha256sum "$partial" | cut -d ' ' -f 1) || [ -z "$hash" ]; then
    log "error: sha256sum failed; $name discarded"
    rm -f "$partial"
    partial=''
    return 1
  fi
  printf '%s  %s\n' "$hash" "$name" >"$final.sha256"
  mv "$partial" "$final"
  partial=''
  printf '%s %s\n' "$(date -u +%s)" "$name" >"$BACKUP_ROOT/last-success.tmp" &&
    mv "$BACKUP_ROOT/last-success.tmp" "$BACKUP_ROOT/last-success"
  log "ok $name ($(file_size "$final") bytes, $(($(date +%s) - started_at)) s)"
  rotate
  return 0
}

validate_env
umask 077
chmod 700 "$BACKUP_ROOT" 2>/dev/null || log "warning: cannot chmod 700 $BACKUP_ROOT"
trap on_signal TERM INT

if [ "$BACKUP_ONCE" = 1 ]; then
  log "one-off backup (BACKUP_ONCE=1), keep $BACKUP_KEEP"
  backup_once
  exit $?
fi

# Container start marker for healthcheck.sh (grace period before the first backup).
: >"$BACKUP_ROOT/started"
log "started: every ${BACKUP_INTERVAL_S} s, first in ${BACKUP_START_DELAY_S} s, keep $BACKUP_KEEP, target $BACKUP_ROOT"
pause "$BACKUP_START_DELAY_S"
while :; do
  backup_once || log "run failed; next attempt in ${BACKUP_INTERVAL_S} s"
  pause "$BACKUP_INTERVAL_S"
done
