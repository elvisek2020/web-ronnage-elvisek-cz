#!/bin/sh
# RonnAge – healthcheck of the backup service (P1, ADR 0020, docs/milestones/P1.md §6.1).
#
# Healthy when the last successful backup (BACKUP_ROOT/last-success, written by backup.sh) is at
# most 2 × BACKUP_INTERVAL_S old, or while the loop is still in its grace period: the start marker
# (BACKUP_ROOT/started) is younger than BACKUP_START_DELAY_S + 600 s. POSIX sh for busybox.

set -u

BACKUP_ROOT="${BACKUP_ROOT:-/var/lib/postgresql}"
BACKUP_INTERVAL_S="${BACKUP_INTERVAL_S:-21600}"
BACKUP_START_DELAY_S="${BACKUP_START_DELAY_S:-300}"

case "$BACKUP_INTERVAL_S$BACKUP_START_DELAY_S" in
  *[!0-9]*)
    echo "unhealthy: BACKUP_INTERVAL_S/BACKUP_START_DELAY_S are not integers"
    exit 1
    ;;
esac

now=$(date +%s)

if [ -f "$BACKUP_ROOT/last-success" ]; then
  last=$(cut -d ' ' -f 1 "$BACKUP_ROOT/last-success")
  case "$last" in
    '' | *[!0-9]*) last=0 ;;
  esac
  age=$((now - last))
  if [ "$age" -le $((2 * BACKUP_INTERVAL_S)) ]; then
    echo "healthy: last backup $(cut -d ' ' -f 2 "$BACKUP_ROOT/last-success") ${age} s ago"
    exit 0
  fi
fi

if [ -f "$BACKUP_ROOT/started" ]; then
  started=$(stat -c %Y "$BACKUP_ROOT/started" 2>/dev/null || echo 0)
  up=$((now - started))
  if [ "$up" -le $((BACKUP_START_DELAY_S + 600)) ]; then
    echo "healthy: started ${up} s ago, waiting for the first backup"
    exit 0
  fi
fi

echo "unhealthy: no successful backup within $((2 * BACKUP_INTERVAL_S)) s (see docker compose logs backup)"
exit 1
