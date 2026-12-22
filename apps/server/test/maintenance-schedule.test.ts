import { SERVER_NOTICE_KEYS, ServerNoticeSchema } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import {
  cancelledNotice,
  closingNotice,
  MAINTENANCE_REMINDER_OFFSETS_S,
  reminderTimes,
  restartingNotice,
  scheduledNotice,
} from '../src/maintenance/schedule';
import type { MaintenanceWindowView } from '../src/maintenance/types';

/** P1.2 (docs/milestones/P1.2.md §3.1, §5.2): reminder times and notice builders. */
const T = 1_900_000_000_000;
const window = (overrides: Partial<MaintenanceWindowView> = {}): MaintenanceWindowView => ({
  id: '00000000-0000-4000-8000-000000000001',
  shutdownAtMs: T,
  reason: 'update',
  announcedAtMs: T - 600_000,
  ...overrides,
});

describe('reminderTimes', () => {
  it('keeps only offsets after the announcement for a 10 minute window', () => {
    const times = reminderTimes(window(), T - 600_000);
    const offsets = times.map((at) => (T - at) / 1000);
    expect(offsets).toEqual([300, 60, 30, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1]);
    // Ascending, strictly between announcement and shutdown.
    expect([...times].sort((a, b) => a - b)).toEqual(times);
    for (const at of times) {
      expect(at).toBeGreaterThan(T - 600_000);
      expect(at).toBeLessThan(T);
    }
  });

  it('is exclusive of fromMs and empty at or after the shutdown', () => {
    expect(reminderTimes(window(), T - 300_000).map((at) => (T - at) / 1000)[0]).toBe(60);
    expect(reminderTimes(window(), T - 1000)).toEqual([]);
    expect(reminderTimes(window(), T)).toEqual([]);
    expect(reminderTimes(window(), T + 5000)).toEqual([]);
  });

  it('includes every offset for a window more than 30 minutes ahead', () => {
    expect(reminderTimes(window(), T - 3_600_000)).toHaveLength(
      MAINTENANCE_REMINDER_OFFSETS_S.length,
    );
  });
});

describe('scheduledNotice', () => {
  it.each([
    [600_000, SERVER_NOTICE_KEYS.scheduledMinutes, { minutes: 10 }],
    [540_001, SERVER_NOTICE_KEYS.scheduledMinutes, { minutes: 10 }],
    [60_000, SERVER_NOTICE_KEYS.scheduledMinutes, { minutes: 1 }],
    [59_999, SERVER_NOTICE_KEYS.scheduledSeconds, { seconds: 60 }],
    [30_000, SERVER_NOTICE_KEYS.scheduledSeconds, { seconds: 30 }],
    [1001, SERVER_NOTICE_KEYS.scheduledSeconds, { seconds: 2 }],
    [1, SERVER_NOTICE_KEYS.scheduledSeconds, { seconds: 1 }],
    [0, SERVER_NOTICE_KEYS.scheduledSeconds, { seconds: 1 }],
    [-500, SERVER_NOTICE_KEYS.scheduledSeconds, { seconds: 1 }],
  ])('%i ms left → %s %j', (remaining, key, params) => {
    const notice = scheduledNotice(window(), T - remaining);
    expect(notice).toEqual({
      kind: 'scheduled',
      i18nKey: key,
      params,
      shutdownAt: T,
      remainingMs: Math.max(0, remaining),
      reason: 'update',
    });
    expect(ServerNoticeSchema.safeParse(notice).success).toBe(true);
  });

  it('omits the reason when the window has none', () => {
    expect(scheduledNotice(window({ reason: null }), T - 5000)).not.toHaveProperty('reason');
  });
});

describe('other notices', () => {
  it('builds cancelled, closing and restarting per the field table', () => {
    expect(cancelledNotice()).toEqual({ kind: 'cancelled', i18nKey: SERVER_NOTICE_KEYS.cancelled });
    expect(closingNotice(window({ reason: 'database' }))).toEqual({
      kind: 'closing',
      i18nKey: SERVER_NOTICE_KEYS.closing,
      shutdownAt: T,
      reason: 'database',
    });
    expect(closingNotice(window({ reason: null }))).toEqual({
      kind: 'closing',
      i18nKey: SERVER_NOTICE_KEYS.closing,
      shutdownAt: T,
    });
    expect(restartingNotice()).toEqual({
      kind: 'restarting',
      i18nKey: SERVER_NOTICE_KEYS.restarting,
    });
    for (const notice of [cancelledNotice(), closingNotice(window()), restartingNotice()]) {
      expect(ServerNoticeSchema.safeParse(notice).success).toBe(true);
    }
  });
});
