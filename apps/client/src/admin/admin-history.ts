/**
 * M4.12 round 2 (docs/milestones/M4.12.md §16, ADR 0045 addendum): the history lists of the
 * „Oznámení“ and „Údržba“ tabs of „Správa hry“ – the guards of `gm_announcements` and
 * `gm_maintenance_history`, the state of a maintenance window and the maintenance lead presets.
 * Pure (no DOM, no timers; callers pass the time), tested in node.
 */
import type { AdminCatalog } from '@ronnage/content-schema';
import {
  ADMIN_TOOLS_LIMITS,
  CHAT_LIMITS,
  MAINTENANCE_REASONS,
  type GmAnnouncementEntry,
  type GmAnnouncementsMessage,
  type GmMaintenanceEntry,
  type GmMaintenanceHistoryMessage,
} from '@ronnage/protocol';
import { ADMIN_MAINTENANCE_MAX_MINUTES, type AdminText } from './admin-model';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;
const isTimeOrNull = (value: unknown): value is number | null => value === null || isTime(value);
const isLabel = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 80;

function toAnnouncement(value: unknown): GmAnnouncementEntry | null {
  if (!isRecord(value)) return null;
  const { at, by, text } = value;
  if (!isTime(at) || !isLabel(by)) return null;
  // ≤ maxTextCodePoints code points = at most 2 UTF-16 units each.
  if (typeof text !== 'string' || text.length === 0) return null;
  if (text.length > CHAT_LIMITS.maxTextCodePoints * 2) return null;
  return { at, by, text };
}

/** Shape check of `gm_announcements`: malformed entries dropped, at most the protocol maximum. */
export function toGmAnnouncements(value: unknown): GmAnnouncementsMessage | null {
  if (!isRecord(value) || !Array.isArray(value.entries)) return null;
  const entries: GmAnnouncementEntry[] = [];
  for (const raw of value.entries.slice(0, ADMIN_TOOLS_LIMITS.maxAnnouncementHistory)) {
    const entry = toAnnouncement(raw);
    if (entry) entries.push(entry);
  }
  return { entries };
}

function toMaintenance(value: unknown): GmMaintenanceEntry | null {
  if (!isRecord(value)) return null;
  const { announcedAt, shutdownAt, reason, announcedBy, cancelledAt, cancelledBy, completedAt } =
    value;
  if (!isTime(announcedAt) || !isTime(shutdownAt) || !isLabel(announcedBy)) return null;
  if (!isTimeOrNull(cancelledAt) || !isTimeOrNull(completedAt)) return null;
  if (cancelledBy !== null && !isLabel(cancelledBy)) return null;
  if (reason !== null && !(MAINTENANCE_REASONS as readonly unknown[]).includes(reason)) {
    return null;
  }
  return {
    announcedAt,
    shutdownAt,
    reason: reason as GmMaintenanceEntry['reason'],
    announcedBy,
    cancelledAt,
    cancelledBy,
    completedAt,
  };
}

/** Shape check of `gm_maintenance_history`, like `toGmAnnouncements`. */
export function toGmMaintenanceHistory(value: unknown): GmMaintenanceHistoryMessage | null {
  if (!isRecord(value) || !Array.isArray(value.entries)) return null;
  const entries: GmMaintenanceEntry[] = [];
  for (const raw of value.entries.slice(0, ADMIN_TOOLS_LIMITS.maxMaintenanceHistory)) {
    const entry = toMaintenance(raw);
    if (entry) entries.push(entry);
  }
  return { entries };
}

/** State of a maintenance window for its chip. */
export type MaintenanceEntryState = 'scheduled' | 'closing' | 'cancelled' | 'completed';

export function maintenanceEntryState(
  entry: GmMaintenanceEntry,
  nowMs: number,
): MaintenanceEntryState {
  if (entry.cancelledAt !== null) return 'cancelled';
  if (entry.completedAt !== null) return 'completed';
  return entry.shutdownAt > nowMs ? 'scheduled' : 'closing';
}

/** Chip text of a window state (`cancelled` with its time). */
export function maintenanceStateText(entry: GmMaintenanceEntry, nowMs: number): AdminText {
  const state = maintenanceEntryState(entry, nowMs);
  return state === 'cancelled' && entry.cancelledAt !== null
    ? { key: 'ui.admin.history.maintenance_cancelled', params: { at: entry.cancelledAt } }
    : { key: `ui.admin.history.maintenance_${state}` };
}

/**
 * Lead presets of the maintenance form (content `moderation.gm.maintenance_presets_minutes`),
 * bounded by the panel's range; empty without them (the field alone).
 */
export function maintenancePresetsOf(
  catalog: Pick<AdminCatalog, 'maintenancePresetsMinutes'> | null,
): number[] {
  return (catalog?.maintenancePresetsMinutes ?? []).filter(
    (m) => Number.isSafeInteger(m) && m >= 1 && m <= ADMIN_MAINTENANCE_MAX_MINUTES,
  );
}
