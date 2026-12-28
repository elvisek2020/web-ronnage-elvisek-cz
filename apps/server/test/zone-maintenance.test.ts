import { SERVER_NOTICE_KEYS, type ServerNoticeMessage } from '@ronnage/protocol';
import { pino } from 'pino';
import { beforeEach, describe, expect, it } from 'vitest';
import type { MaintenanceWindowView } from '../src/maintenance/types';
import { createMetrics, type ServerMetrics } from '../src/metrics';
import { ZoneMaintenance, type ZoneMaintenanceHost } from '../src/rooms/zone-maintenance';
import { counterValue, FakeMaintenanceMonitor } from './support-room';

/**
 * P1.2 (docs/milestones/P1.2.md §5.2 table): the ZoneMaintenance phase machine with a fake
 * monitor, a fake host and fixed times.
 */
const T = 1_900_000_000_000;
const MIN = 60_000;

class FakeHost implements ZoneMaintenanceHost {
  readonly notices: ServerNoticeMessage[] = [];
  readonly drains: MaintenanceWindowView[] = [];
  private finish: (() => void) | null = null;

  broadcast(notice: ServerNoticeMessage): void {
    this.notices.push(notice);
  }
  drain(window: MaintenanceWindowView): Promise<void> {
    this.drains.push(window);
    return new Promise((resolve) => (this.finish = resolve));
  }
  /** Lets the running drain finish (and its `.then` run). */
  async finishDrain(): Promise<void> {
    this.finish?.();
    this.finish = null;
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  kinds(): string[] {
    return this.notices.map((n) => n.kind);
  }
}

let monitor: FakeMaintenanceMonitor;
let host: FakeHost;
let metrics: ServerMetrics;
let zone: ZoneMaintenance;

beforeEach(() => {
  monitor = new FakeMaintenanceMonitor();
  host = new FakeHost();
  metrics = createMetrics();
  zone = new ZoneMaintenance({ monitor, metrics, log: pino({ level: 'silent' }) }, host);
});

const gauge = async () => (await metrics.maintenanceState.get()).values[0]?.value;

describe('ZoneMaintenance', () => {
  it('stays idle without a window', async () => {
    zone.tick(T);
    expect(zone.phase).toBe('idle');
    expect(host.notices).toEqual([]);
    expect(zone.isClosed(T)).toBe(false);
    expect(zone.noticeForJoin(T)).toBeNull();
    expect(await gauge()).toBe(0);
  });

  it('announces a new window on the next tick, not in the listener', async () => {
    monitor.open(T, 'update');
    expect(host.notices).toEqual([]);
    zone.tick(T - 10 * MIN);
    expect(zone.phase).toBe('scheduled');
    expect(host.notices).toEqual([
      {
        kind: 'scheduled',
        i18nKey: SERVER_NOTICE_KEYS.scheduledMinutes,
        params: { minutes: 10 },
        shutdownAt: T,
        remainingMs: 10 * MIN,
        reason: 'update',
      },
    ]);
    expect(await gauge()).toBe(1);
    expect(zone.noticeForJoin(T - 7 * MIN)).toMatchObject({ params: { minutes: 7 } });
    expect(await counterValue(metrics.maintenanceNotices, { kind: 'scheduled' })).toBe(1);
  });

  it('sends reminders at T-5 min, T-1 min, T-30 s and every second of the last 10 s', () => {
    monitor.open(T);
    zone.tick(T - 10 * MIN);
    for (let now = T - 10 * MIN + 100; now < T; now += 100) zone.tick(now);
    const remaining = host.notices.slice(1).map((n) => Math.ceil((n.remainingMs ?? 0) / 1000));
    expect(remaining).toEqual([300, 60, 30, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1]);
    expect(host.notices.slice(1).every((n) => n.kind === 'scheduled')).toBe(true);
  });

  it('sends one notice when several reminders are due at once', () => {
    monitor.open(T);
    zone.tick(T - 10 * MIN);
    zone.tick(T - 5000); // 300, 60, 30, 10 … 6 s reminders all due
    expect(host.notices).toHaveLength(2);
    expect(host.notices[1]).toMatchObject({ params: { seconds: 5 }, remainingMs: 5000 });
    zone.tick(T - 4000);
    expect(host.notices).toHaveLength(3);
    zone.tick(T - 3500);
    expect(host.notices).toHaveLength(3);
  });

  it('re-announces a moved window and restarts its reminders', () => {
    const first = monitor.open(T, 'update');
    zone.tick(T - 10 * MIN);
    monitor.set({ ...first, shutdownAtMs: T + 20 * MIN });
    zone.tick(T - 9 * MIN);
    expect(host.notices[1]).toMatchObject({
      kind: 'scheduled',
      shutdownAt: T + 20 * MIN,
      params: { minutes: 29 },
    });
    // The old T no longer closes the zone.
    zone.tick(T + 1000);
    expect(zone.phase).toBe('scheduled');
    expect(host.drains).toEqual([]);
  });

  it('cancels before T', async () => {
    monitor.open(T);
    zone.tick(T - MIN);
    monitor.set(null);
    zone.tick(T - 30_000);
    expect(zone.phase).toBe('idle');
    expect(host.kinds()).toEqual(['scheduled', 'cancelled']);
    expect(await gauge()).toBe(0);
    zone.tick(T + 1000);
    expect(host.drains).toEqual([]);
  });

  it('tells who comes back from a dropped connection what the banner has to show', () => {
    expect(zone.noticeForReturn(T - 10 * MIN)).toBeNull();
    monitor.open(T);
    zone.tick(T - 3 * MIN);
    expect(zone.noticeForReturn(T - 2 * MIN)).toMatchObject({ params: { minutes: 2 } });
    monitor.set(null);
    zone.tick(T - 2 * MIN);
    expect(zone.noticeForReturn(T - 2 * MIN + 30_000)).toMatchObject({ kind: 'cancelled' });
    // Nobody is away that long, and who was here all the time need not hear it again.
    expect(zone.noticeForReturn(T)).toBeNull();
    // A fresh join has no banner.
    expect(zone.noticeForJoin(T - 2 * MIN)).toBeNull();
    monitor.open(T + 10 * MIN);
    zone.tick(T - 2 * MIN + 1000);
    expect(zone.noticeForReturn(T - 2 * MIN + 2000)).toMatchObject({ kind: 'scheduled' });
  });

  it('closes at T: closing notice, drain, then closed', async () => {
    const window = monitor.open(T, 'fix');
    zone.tick(T - MIN);
    zone.tick(T);
    expect(zone.phase).toBe('draining');
    expect(zone.isClosed(T)).toBe(true);
    expect(host.notices.at(-1)).toEqual({
      kind: 'closing',
      i18nKey: SERVER_NOTICE_KEYS.closing,
      shutdownAt: T,
      reason: 'fix',
    });
    expect(host.drains).toEqual([window]);
    expect(await gauge()).toBe(2);
    expect(zone.noticeForJoin(T)).toBeNull();
    zone.tick(T + 100);
    expect(host.drains).toHaveLength(1);
    await host.finishDrain();
    expect(zone.phase).toBe('closed');
    expect(zone.isClosed(T + 200)).toBe(true);
    expect(await gauge()).toBe(2);
    expect(await counterValue(metrics.maintenanceNotices, { kind: 'closing' })).toBe(1);
  });

  it('drains at once on a late poll (window already past T)', () => {
    monitor.open(T - 2000);
    zone.tick(T);
    expect(host.kinds()).toEqual(['closing']);
    expect(zone.phase).toBe('draining');
    expect(host.drains).toHaveLength(1);
  });

  it('reopens on a cancel after T (while draining and when closed)', async () => {
    monitor.open(T);
    zone.tick(T);
    monitor.set(null);
    zone.tick(T + 100);
    expect(zone.phase).toBe('idle');
    expect(zone.isClosed(T + 100)).toBe(false);
    // The stale drain finishing must not close the zone again.
    await host.finishDrain();
    expect(zone.phase).toBe('idle');

    monitor.open(T + 10_000);
    zone.tick(T + 10_000);
    await host.finishDrain();
    expect(zone.phase).toBe('closed');
    monitor.set(null);
    zone.tick(T + 11_000);
    expect(zone.phase).toBe('idle');
    expect(host.kinds()).toEqual(['closing', 'cancelled', 'closing', 'cancelled']);
    expect(await gauge()).toBe(0);
  });

  it('schedules a new window announced while closed', async () => {
    monitor.open(T);
    zone.tick(T);
    await host.finishDrain();
    monitor.open(T + 10 * MIN);
    zone.tick(T + 5 * MIN);
    expect(zone.phase).toBe('scheduled');
    expect(host.notices.at(-1)).toMatchObject({ kind: 'scheduled', params: { minutes: 5 } });
  });

  it('picks up a window the monitor already knew at construction', () => {
    const other = new FakeMaintenanceMonitor();
    other.open(T);
    const late = new ZoneMaintenance(
      { monitor: other, metrics, log: pino({ level: 'silent' }) },
      host,
    );
    late.tick(T - MIN);
    expect(late.phase).toBe('scheduled');
    late.dispose();
    expect(other.listenerCount()).toBe(0);
  });

  it('is inert without a monitor', () => {
    const inert = new ZoneMaintenance(
      { monitor: null, metrics, log: pino({ level: 'silent' }) },
      host,
    );
    inert.tick(T);
    expect(inert.phase).toBe('idle');
    expect(inert.isClosed(T)).toBe(false);
    inert.dispose();
  });
});
