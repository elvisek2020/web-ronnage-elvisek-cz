import { randomUUID } from 'node:crypto';
import { pino } from 'pino';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMaintenanceMonitor } from '../src/maintenance/monitor';
import type {
  AnnounceMaintenanceResult,
  MaintenanceRepository,
  MaintenanceWindowRecord,
  MaintenanceWindowView,
} from '../src/maintenance/types';
import { createMetrics, type ServerMetrics } from '../src/metrics';
import { counterValue } from './support-room';

/**
 * P1.2 (docs/milestones/P1.2.md §5.1): the maintenance monitor against a small in-test fake
 * repository (independent of the memory/Drizzle repositories).
 */
const T = 1_900_000_000_000;

function record(overrides: Partial<MaintenanceWindowRecord> = {}): MaintenanceWindowRecord {
  return {
    id: randomUUID(),
    shutdownAt: new Date(T),
    reason: 'update',
    announcedAt: new Date(T - 600_000),
    announcedBy: 'cli',
    cancelledAt: null,
    cancelledBy: null,
    completedAt: null,
    ...overrides,
  };
}

/** `open()` answers `openRow` (or rejects with `failOpen`); `gate` holds the next `open()` back. */
class FakeRepository implements MaintenanceRepository {
  openRow: MaintenanceWindowRecord | null = null;
  failOpen: Error | null = null;
  failComplete: Error | null = null;
  completed: MaintenanceWindowRecord | null = null;
  readonly calls: string[] = [];
  gate: Promise<void> | null = null;
  inFlight = 0;
  maxInFlight = 0;

  async open(): Promise<MaintenanceWindowRecord | null> {
    this.calls.push('open');
    this.inFlight++;
    this.maxInFlight = Math.max(this.maxInFlight, this.inFlight);
    try {
      if (this.gate) await this.gate;
      if (this.failOpen) throw this.failOpen;
      return this.openRow;
    } finally {
      this.inFlight--;
    }
  }
  completeDue(now: Date): Promise<MaintenanceWindowRecord | null> {
    this.calls.push(`completeDue:${now.getTime()}`);
    if (this.failComplete) return Promise.reject(this.failComplete);
    const done = this.completed;
    this.completed = null;
    return Promise.resolve(done);
  }
  announce(): Promise<AnnounceMaintenanceResult> {
    return Promise.reject(new Error('not used'));
  }
  cancel(): Promise<MaintenanceWindowRecord | null> {
    return Promise.reject(new Error('not used'));
  }
  list(): Promise<MaintenanceWindowRecord[]> {
    return Promise.reject(new Error('not used'));
  }
}

let metrics: ServerMetrics;
const monitors: Array<{ stop(): void }> = [];

function setup(intervalMs = 0, now = () => T - 60_000) {
  const repository = new FakeRepository();
  metrics = createMetrics();
  const logger = pino({ level: 'silent' });
  const monitor = createMaintenanceMonitor({ repository, intervalMs, now, logger, metrics });
  monitors.push(monitor);
  return { repository, monitor, logger };
}

afterEach(() => {
  for (const monitor of monitors.splice(0)) monitor.stop();
  vi.useRealTimers();
});

describe('MaintenanceMonitor', () => {
  it('completes a due window at start, then polls once', async () => {
    const { repository, monitor, logger } = setup(0, () => T + 5);
    const info = vi.spyOn(logger, 'info');
    repository.completed = record();
    await monitor.start();
    expect(repository.calls).toEqual([`completeDue:${T + 5}`, 'open']);
    expect(monitor.current()).toBeNull();
    expect(info).toHaveBeenCalled();
    expect(await counterValue(metrics.maintenancePolls, { result: 'ok' })).toBe(1);
  });

  it('keeps starting when completeDue fails', async () => {
    const { repository, monitor } = setup();
    repository.failComplete = new Error('database unavailable');
    repository.openRow = record();
    await expect(monitor.start()).resolves.toBeUndefined();
    expect(monitor.current()?.id).toBe(repository.openRow.id);
  });

  it('notifies listeners only when the window changed', async () => {
    const { repository, monitor } = setup();
    const seen: Array<MaintenanceWindowView | null> = [];
    monitor.subscribe((w) => seen.push(w));
    await monitor.start();
    expect(seen).toEqual([]);

    const row = record({ reason: 'fix' });
    repository.openRow = row;
    await monitor.pollNow();
    await monitor.pollNow();
    expect(seen).toEqual([
      { id: row.id, shutdownAtMs: T, reason: 'fix', announcedAtMs: T - 600_000 },
    ]);
    // Same id, new time → change; new reason → change; gone → null.
    repository.openRow = { ...row, shutdownAt: new Date(T + 1000) };
    await monitor.pollNow();
    repository.openRow = { ...row, shutdownAt: new Date(T + 1000), reason: null };
    await monitor.pollNow();
    repository.openRow = null;
    await monitor.pollNow();
    expect(seen.map((w) => w && [w.shutdownAtMs, w.reason])).toEqual([
      [T, 'fix'],
      [T + 1000, 'fix'],
      [T + 1000, null],
      null,
    ]);
  });

  it('isolates a failing listener and supports unsubscribe', async () => {
    const { repository, monitor } = setup();
    const good = vi.fn();
    monitor.subscribe(() => {
      throw new Error('listener bug');
    });
    const unsubscribe = monitor.subscribe(good);
    repository.openRow = record();
    await expect(monitor.pollNow()).resolves.toBeUndefined();
    expect(good).toHaveBeenCalledTimes(1);
    unsubscribe();
    repository.openRow = null;
    await monitor.pollNow();
    expect(good).toHaveBeenCalledTimes(1);
  });

  it('keeps the last window when a poll fails and counts the error', async () => {
    const { repository, monitor } = setup();
    const row = record();
    repository.openRow = row;
    await monitor.pollNow();
    repository.failOpen = new Error('connection refused');
    await expect(monitor.pollNow()).resolves.toBeUndefined();
    expect(monitor.current()?.id).toBe(row.id);
    expect(await counterValue(metrics.maintenancePolls, { result: 'error' })).toBe(1);
    expect(await counterValue(metrics.maintenancePolls, { result: 'ok' })).toBe(1);
  });

  it('never overlaps polls: a pollNow during a poll waits and runs one more', async () => {
    const { repository, monitor } = setup();
    let release = () => {};
    repository.gate = new Promise<void>((resolve) => (release = resolve));
    const first = monitor.pollNow();
    const second = monitor.pollNow();
    const third = monitor.pollNow();
    expect(second).toBe(third);
    const row = record();
    repository.openRow = row;
    repository.gate = null;
    release();
    await Promise.all([first, second, third]);
    expect(repository.maxInFlight).toBe(1);
    expect(repository.calls.filter((c) => c === 'open')).toHaveLength(2);
    expect(monitor.current()?.id).toBe(row.id);
  });

  it('polls on the interval after start and stops', async () => {
    vi.useFakeTimers();
    const { repository, monitor } = setup(5000);
    await monitor.start();
    expect(repository.calls.filter((c) => c === 'open')).toHaveLength(1);
    repository.openRow = record();
    await vi.advanceTimersByTimeAsync(5000);
    expect(repository.calls.filter((c) => c === 'open')).toHaveLength(2);
    expect(monitor.current()).not.toBeNull();
    monitor.stop();
    monitor.stop();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(repository.calls.filter((c) => c === 'open')).toHaveLength(2);
  });

  it('answers isClosed and info around the shutdown time', async () => {
    const { repository, monitor } = setup();
    expect(monitor.isClosed(T)).toBe(false);
    expect(monitor.info(T)).toBeNull();
    repository.openRow = record({ reason: null });
    await monitor.pollNow();
    expect(monitor.isClosed(T - 1)).toBe(false);
    expect(monitor.isClosed(T)).toBe(true);
    expect(monitor.info(T - 90_000)).toEqual({
      shutdownAt: T,
      remainingMs: 90_000,
      reason: null,
      closed: false,
    });
    expect(monitor.info(T - 1)).toMatchObject({ remainingMs: 1, closed: false });
    expect(monitor.info(T + 10_000)).toEqual({
      shutdownAt: T,
      remainingMs: 0,
      reason: null,
      closed: true,
    });
  });
});
