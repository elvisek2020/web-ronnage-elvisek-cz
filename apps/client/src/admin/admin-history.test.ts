import { describe, expect, it } from 'vitest';
import { ADMIN_TOOLS_LIMITS } from '@ronnage/protocol';
import { TEST_ADMIN_CATALOG } from './admin-catalog';
import {
  maintenanceEntryState,
  maintenancePresetsOf,
  maintenanceStateText,
  toGmAnnouncements,
  toGmMaintenanceHistory,
} from './admin-history';

/** M4.12 round 2 (docs/milestones/M4.12.md §16): history guards and maintenance states. */
const windowOf = (patch: Record<string, unknown> = {}) => ({
  announcedAt: 10,
  shutdownAt: 1000,
  reason: 'fix',
  announcedBy: 'gm:Ája',
  cancelledAt: null,
  cancelledBy: null,
  completedAt: null,
  ...patch,
});

describe('history guards', () => {
  it('keeps valid announcements, drops malformed ones, caps the list', () => {
    const valid = { at: 5, by: 'cli', text: 'Restart' };
    expect(toGmAnnouncements({ entries: [valid, { at: -1, by: 'x', text: 'a' }, null] })).toEqual({
      entries: [valid],
    });
    const many = Array.from({ length: 20 }, () => valid);
    expect(toGmAnnouncements({ entries: many })?.entries).toHaveLength(
      ADMIN_TOOLS_LIMITS.maxAnnouncementHistory,
    );
    expect(toGmAnnouncements({})).toBeNull();
    expect(toGmAnnouncements({ entries: [{ ...valid, text: '' }] })?.entries).toEqual([]);
  });

  it('keeps valid maintenance windows; an unknown reason or a bad time drops the entry', () => {
    expect(
      toGmMaintenanceHistory({ entries: [windowOf(), windowOf({ reason: 'party' })] }),
    ).toEqual({ entries: [windowOf()] });
    expect(toGmMaintenanceHistory({ entries: [windowOf({ shutdownAt: 'x' })] })?.entries).toEqual(
      [],
    );
    expect(toGmMaintenanceHistory({ entries: [windowOf({ reason: null })] })?.entries).toHaveLength(
      1,
    );
    expect(toGmMaintenanceHistory(null)).toBeNull();
  });
});

describe('maintenance window state', () => {
  it('scheduled, closing, cancelled (with its time), completed', () => {
    const open = toGmMaintenanceHistory({ entries: [windowOf()] })!.entries[0]!;
    expect(maintenanceEntryState(open, 500)).toBe('scheduled');
    expect(maintenanceEntryState(open, 1000)).toBe('closing');
    expect(maintenanceEntryState({ ...open, completedAt: 1100 }, 2000)).toBe('completed');
    const cancelled = { ...open, cancelledAt: 400, cancelledBy: 'cli' };
    expect(maintenanceStateText(cancelled, 500)).toEqual({
      key: 'ui.admin.history.maintenance_cancelled',
      params: { at: 400 },
    });
    expect(maintenanceStateText(open, 500)).toEqual({
      key: 'ui.admin.history.maintenance_scheduled',
    });
  });

  it('presets from the catalog, bounded to 24 h', () => {
    expect(maintenancePresetsOf(TEST_ADMIN_CATALOG)).toEqual([5, 10, 30, 60]);
    expect(
      maintenancePresetsOf({ ...TEST_ADMIN_CATALOG, maintenancePresetsMinutes: [0, 30, 1441] }),
    ).toEqual([30]);
    expect(maintenancePresetsOf(null)).toEqual([]);
  });
});
