/**
 * P1 (docs/milestones/P1.md §5), M4.7 (docs/milestones/M4.7.md §6.6), P1.2
 * (docs/milestones/P1.2.md §5.4, heat map retention) and M5 (loot claims,
 * docs/milestones/M5.md §6.8): the housekeeping job – schedule (fake timers), cut-off dates, step
 * independence, no overlap, metrics, never rejects.
 */
import { pino } from 'pino';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  HOUSEKEEPING_FIRST_RUN_DELAY_MS,
  RESET_TOKEN_GRACE_MS,
  SESSION_GRACE_MS,
  startHousekeeping,
  type Housekeeping,
  type HousekeepingDeps,
} from '../src/housekeeping';
import { createMetrics, type ServerMetrics } from '../src/metrics';
import { createMemoryBugReportRepository } from '../src/persistence/memory-bug-reports';
import { createMemoryTelemetryHeatRepository } from '../src/persistence/memory-telemetry';
import { reportInput } from './bug-report-cases';
import { counterValue, TEST_EPOCH_MS } from './support-http';

const DAY_MS = 24 * 3600 * 1000;
const INTERVAL_MS = 6 * 3600 * 1000;
const ACCOUNT = '11111111-2222-4333-8444-555555555555';

interface Fakes {
  readonly bugCalls: Date[];
  readonly resetCalls: Date[];
  readonly playerReportCalls: Date[];
  bugResult: () => Promise<number>;
  resetResult: () => Promise<number>;
  playerReportResult: () => Promise<number>;
}

function capture() {
  const lines: Record<string, unknown>[] = [];
  const logger = pino(
    { level: 'trace' },
    { write: (chunk: string) => void lines.push(JSON.parse(chunk) as Record<string, unknown>) },
  );
  return { logger, lines };
}

let running: Housekeeping[] = [];

function start(overrides: Partial<HousekeepingDeps> = {}) {
  const fakes: Fakes = {
    bugCalls: [],
    resetCalls: [],
    playerReportCalls: [],
    bugResult: () => Promise.resolve(0),
    resetResult: () => Promise.resolve(0),
    playerReportResult: () => Promise.resolve(0),
  };
  // Metrics first, on real timers: the default process metrics schedule their own timers, which
  // a fake clock advanced by hours would spin through.
  const metrics: ServerMetrics = createMetrics();
  vi.useFakeTimers();
  const { logger, lines } = capture();
  const housekeeping = startHousekeeping({
    bugReports: {
      deleteOlderThan(before) {
        fakes.bugCalls.push(before);
        return fakes.bugResult();
      },
    },
    passwordResets: {
      deleteStale(before) {
        fakes.resetCalls.push(before);
        return fakes.resetResult();
      },
    },
    retentionDays: 90,
    playerReports: {
      deleteResolvedReportsBefore(before) {
        fakes.playerReportCalls.push(before);
        return fakes.playerReportResult();
      },
    },
    playerReportRetentionDays: 180,
    intervalMs: INTERVAL_MS,
    now: () => TEST_EPOCH_MS,
    logger,
    metrics,
    ...overrides,
  });
  running.push(housekeeping);
  return { housekeeping, fakes, metrics, lines };
}

afterEach(() => {
  for (const housekeeping of running) housekeeping.stop();
  running = [];
  vi.useRealTimers();
});

describe('housekeeping runOnce', () => {
  it('deletes bug reports, reset tokens and resolved player reports past their cut-offs', async () => {
    const { housekeeping, fakes, metrics, lines } = start();
    fakes.bugResult = () => Promise.resolve(3);
    fakes.resetResult = () => Promise.resolve(2);
    fakes.playerReportResult = () => Promise.resolve(7);
    await expect(housekeeping.runOnce()).resolves.toEqual({
      bugReportsDeleted: 3,
      resetTokensDeleted: 2,
      playerReportsDeleted: 7,
      telemetryHeatDeleted: 0,
      lootClaimsDeleted: 0,
      questContractsDeleted: 0,
    });
    expect(fakes.bugCalls.map((d) => d.getTime())).toEqual([TEST_EPOCH_MS - 90 * DAY_MS]);
    expect(fakes.resetCalls.map((d) => d.getTime())).toEqual([
      TEST_EPOCH_MS - RESET_TOKEN_GRACE_MS,
    ]);
    expect(fakes.playerReportCalls.map((d) => d.getTime())).toEqual([TEST_EPOCH_MS - 180 * DAY_MS]);
    expect(await counterValue(metrics, 'housekeepingDeleted', { kind: 'player_report' })).toBe(7);
    expect(await counterValue(metrics, 'housekeepingDeleted', { kind: 'bug_report' })).toBe(3);
    expect(
      await counterValue(metrics, 'housekeepingDeleted', { kind: 'password_reset_token' }),
    ).toBe(2);
    expect(await counterValue(metrics, 'housekeepingRuns', { result: 'ok' })).toBe(1);
    expect(lines.find((line) => line.msg === 'housekeeping deleted stale rows')).toMatchObject({
      level: 30,
      bugReportsDeleted: 3,
      resetTokensDeleted: 2,
      playerReportsDeleted: 7,
      lootClaimsDeleted: 0,
      questContractsDeleted: 0,
    });
  });

  it('logs nothing at info when nothing was deleted', async () => {
    const { housekeeping, metrics, lines } = start();
    await housekeeping.runOnce();
    expect(lines.filter((line) => (line.level as number) >= 30)).toEqual([]);
    expect(await counterValue(metrics, 'housekeepingRuns', { result: 'ok' })).toBe(1);
  });

  it('a failing step does not stop the other one; the run counts as error and resolves', async () => {
    const { housekeeping, fakes, metrics, lines } = start();
    fakes.bugResult = () => Promise.reject(new Error('bug table locked'));
    fakes.resetResult = () => Promise.resolve(4);
    await expect(housekeeping.runOnce()).resolves.toEqual({
      bugReportsDeleted: 0,
      resetTokensDeleted: 4,
      playerReportsDeleted: 0,
      telemetryHeatDeleted: 0,
      lootClaimsDeleted: 0,
      questContractsDeleted: 0,
    });
    expect(fakes.resetCalls).toHaveLength(1);
    expect(await counterValue(metrics, 'housekeepingRuns', { result: 'error' })).toBe(1);
    expect(await counterValue(metrics, 'housekeepingRuns', { result: 'ok' })).toBe(0);
    expect(
      await counterValue(metrics, 'housekeepingDeleted', { kind: 'password_reset_token' }),
    ).toBe(4);
    const errors = lines.filter((line) => line.level === 50);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ kind: 'bug_report', msg: 'housekeeping step failed' });

    fakes.bugResult = () => Promise.resolve(1);
    fakes.resetResult = () => Promise.reject(new Error('reset table locked'));
    await expect(housekeeping.runOnce()).resolves.toEqual({
      bugReportsDeleted: 1,
      resetTokensDeleted: 0,
      playerReportsDeleted: 0,
      telemetryHeatDeleted: 0,
      lootClaimsDeleted: 0,
      questContractsDeleted: 0,
    });
    expect(await counterValue(metrics, 'housekeepingRuns', { result: 'error' })).toBe(2);

    // A failing player report step does not stop the others either.
    fakes.resetResult = () => Promise.resolve(0);
    fakes.playerReportResult = () => Promise.reject(new Error('player_report locked'));
    await expect(housekeeping.runOnce()).resolves.toEqual({
      bugReportsDeleted: 1,
      resetTokensDeleted: 0,
      playerReportsDeleted: 0,
      telemetryHeatDeleted: 0,
      lootClaimsDeleted: 0,
      questContractsDeleted: 0,
    });
    expect(fakes.bugCalls).toHaveLength(3);
    expect(await counterValue(metrics, 'housekeepingRuns', { result: 'error' })).toBe(3);
    expect(lines.filter((line) => line.level === 50).at(-1)).toMatchObject({
      kind: 'player_report',
      msg: 'housekeeping step failed',
    });
  });

  it('logs a failing database step without the query parameters', async () => {
    const { housekeeping, fakes, lines } = start();
    const queryError = Object.assign(
      new Error('Failed query: delete … params: 2026-06-23,secret-param'),
      {
        name: 'DrizzleQueryError',
        query: 'delete from "player_report" where …',
        params: ['secret-param'],
        cause: Object.assign(new Error('canceling statement due to statement timeout'), {
          code: '57014',
        }),
      },
    );
    fakes.playerReportResult = () => Promise.reject(queryError);
    await housekeeping.runOnce();
    const failure = lines.find((line) => line.msg === 'housekeeping step failed');
    expect(failure).toMatchObject({
      kind: 'player_report',
      err: {
        code: '57014',
        message: 'canceling statement due to statement timeout',
      },
    });
    expect(JSON.stringify(lines)).not.toContain('secret-param');
  });

  it('uses PLAYER_REPORT_RETENTION_DAYS for the player report cut-off', async () => {
    const deleted: Date[] = [];
    const { housekeeping } = start({
      playerReportRetentionDays: 30,
      playerReports: {
        deleteResolvedReportsBefore(before) {
          deleted.push(before);
          return Promise.resolve(2);
        },
      },
    });
    await expect(housekeeping.runOnce()).resolves.toMatchObject({ playerReportsDeleted: 2 });
    expect(deleted.map((d) => d.getTime())).toEqual([TEST_EPOCH_MS - 30 * DAY_MS]);
  });

  it('never rejects, even when a repository throws synchronously or the clock fails', async () => {
    const { housekeeping, fakes } = start();
    fakes.bugResult = () => {
      throw new Error('sync throw');
    };
    await expect(housekeeping.runOnce()).resolves.toMatchObject({ bugReportsDeleted: 0 });

    const broken = start({
      now: () => {
        throw new Error('clock broken');
      },
    });
    await expect(broken.housekeeping.runOnce()).resolves.toEqual({
      bugReportsDeleted: 0,
      resetTokensDeleted: 0,
      playerReportsDeleted: 0,
      telemetryHeatDeleted: 0,
      lootClaimsDeleted: 0,
      questContractsDeleted: 0,
    });
    expect(await counterValue(broken.metrics, 'housekeepingRuns', { result: 'error' })).toBe(1);
  });

  it('a call while a pass is running returns that pass (no overlap)', async () => {
    const { housekeeping, fakes } = start();
    let release: (n: number) => void = () => {};
    fakes.bugResult = () => new Promise<number>((resolve) => (release = resolve));
    const first = housekeeping.runOnce();
    const second = housekeeping.runOnce();
    expect(second).toBe(first);
    release(5);
    await expect(first).resolves.toMatchObject({ bugReportsDeleted: 5 });
    expect(fakes.bugCalls).toHaveLength(1);
    // After it settled a new call starts a new pass.
    fakes.bugResult = () => Promise.resolve(0);
    await housekeeping.runOnce();
    expect(fakes.bugCalls).toHaveLength(2);
  });

  it('works with the memory bug report repository (retention boundary)', async () => {
    const reports = createMemoryBugReportRepository();
    const cutoff = TEST_EPOCH_MS - 30 * DAY_MS;
    const old = await reports.insert(reportInput(ACCOUNT), new Date(cutoff - 1));
    const edge = await reports.insert(reportInput(ACCOUNT), new Date(cutoff));
    const fresh = await reports.insert(reportInput(ACCOUNT), new Date(TEST_EPOCH_MS));
    const { housekeeping } = start({ bugReports: reports, retentionDays: 30 });
    await expect(housekeeping.runOnce()).resolves.toMatchObject({ bugReportsDeleted: 1 });
    expect(reports.all().map((r) => r.id)).toEqual([edge.id, fresh.id]);
    expect(reports.all().map((r) => r.id)).not.toContain(old.id);
  });
});

describe('housekeeping telemetry_heat step (P1.2)', () => {
  it('deletes heat rows older than TELEMETRY_RETENTION_DAYS and counts them', async () => {
    const cutoffs: Date[] = [];
    const { housekeeping, metrics, lines } = start({
      telemetryHeat: {
        deleteOlderThan(cutoff) {
          cutoffs.push(cutoff);
          return Promise.resolve(12);
        },
      },
      telemetryRetentionDays: 90,
    });
    await expect(housekeeping.runOnce()).resolves.toEqual({
      bugReportsDeleted: 0,
      resetTokensDeleted: 0,
      playerReportsDeleted: 0,
      telemetryHeatDeleted: 12,
      lootClaimsDeleted: 0,
      questContractsDeleted: 0,
    });
    expect(cutoffs.map((d) => d.getTime())).toEqual([TEST_EPOCH_MS - 90 * DAY_MS]);
    expect(await counterValue(metrics, 'housekeepingDeleted', { kind: 'telemetry_heat' })).toBe(12);
    expect(await counterValue(metrics, 'housekeepingRuns', { result: 'ok' })).toBe(1);
    expect(lines.find((line) => line.msg === 'housekeeping deleted stale rows')).toMatchObject({
      level: 30,
      telemetryHeatDeleted: 12,
    });
  });

  it('is not run when the heat repository or the retention is missing', async () => {
    const calls: Date[] = [];
    const telemetryHeat = {
      deleteOlderThan(cutoff: Date) {
        calls.push(cutoff);
        return Promise.resolve(1);
      },
    };
    const onlyRepo = start({ telemetryHeat });
    await expect(onlyRepo.housekeeping.runOnce()).resolves.toMatchObject({
      telemetryHeatDeleted: 0,
    });
    const onlyDays = start({ telemetryRetentionDays: 90 });
    await expect(onlyDays.housekeeping.runOnce()).resolves.toMatchObject({
      telemetryHeatDeleted: 0,
    });
    expect(calls).toEqual([]);
  });

  it('a failing heat step is isolated: the others run, the pass counts as error', async () => {
    const { housekeeping, fakes, metrics, lines } = start({
      telemetryHeat: { deleteOlderThan: () => Promise.reject(new Error('heat locked')) },
      telemetryRetentionDays: 90,
    });
    fakes.bugResult = () => Promise.resolve(2);
    await expect(housekeeping.runOnce()).resolves.toEqual({
      bugReportsDeleted: 2,
      resetTokensDeleted: 0,
      playerReportsDeleted: 0,
      telemetryHeatDeleted: 0,
      lootClaimsDeleted: 0,
      questContractsDeleted: 0,
    });
    expect(await counterValue(metrics, 'housekeepingRuns', { result: 'error' })).toBe(1);
    expect(lines.filter((line) => line.level === 50).at(-1)).toMatchObject({
      kind: 'telemetry_heat',
      msg: 'housekeeping step failed',
    });
  });

  it('works with the memory heat repository (retention boundary)', async () => {
    const heat = createMemoryTelemetryHeatRepository();
    const cutoff = TEST_EPOCH_MS - 90 * DAY_MS;
    const row = (at: number, cellX: number) => ({
      zoneId: 'zone.start',
      bucketStart: new Date(at),
      cellX,
      cellZ: 0,
      samples: 1,
    });
    await heat.addSamples([row(cutoff - 3600_000, 1), row(cutoff, 2), row(TEST_EPOCH_MS, 3)]);
    const { housekeeping } = start({ telemetryHeat: heat, telemetryRetentionDays: 90 });
    await expect(housekeeping.runOnce()).resolves.toMatchObject({ telemetryHeatDeleted: 1 });
    expect(heat.all().map((r) => r.cellX)).toEqual([2, 3]);
  });

  it('refuses a non-positive heat retention', () => {
    expect(() => start({ telemetryRetentionDays: 0 })).toThrow(RangeError);
    expect(() => start({ telemetryRetentionDays: Number.NaN })).toThrow(RangeError);
  });
});

describe('housekeeping loot claims (M5)', () => {
  it('deletes loot claims older than LOOT_CLAIM_RETENTION_DAYS and counts them', async () => {
    const calls: Date[] = [];
    const { housekeeping, metrics, lines } = start({
      lootClaims: {
        deleteOlderThan(before) {
          calls.push(before);
          return Promise.resolve(12);
        },
      },
      lootClaimRetentionDays: 7,
    });
    await expect(housekeeping.runOnce()).resolves.toEqual({
      bugReportsDeleted: 0,
      resetTokensDeleted: 0,
      playerReportsDeleted: 0,
      telemetryHeatDeleted: 0,
      lootClaimsDeleted: 12,
      questContractsDeleted: 0,
    });
    expect(calls.map((d) => d.getTime())).toEqual([TEST_EPOCH_MS - 7 * DAY_MS]);
    expect(await counterValue(metrics, 'housekeepingDeleted', { kind: 'loot_claim' })).toBe(12);
    expect(lines.find((line) => line.msg === 'housekeeping deleted stale rows')).toMatchObject({
      lootClaimsDeleted: 12,
      questContractsDeleted: 0,
    });
  });

  it('a failing loot claim step is logged, counted as error and does not stop the others', async () => {
    const { housekeeping, fakes, metrics, lines } = start({
      lootClaims: { deleteOlderThan: () => Promise.reject(new Error('loot_claim locked')) },
      lootClaimRetentionDays: 1,
    });
    fakes.bugResult = () => Promise.resolve(2);
    await expect(housekeeping.runOnce()).resolves.toMatchObject({
      bugReportsDeleted: 2,
      lootClaimsDeleted: 0,
      questContractsDeleted: 0,
    });
    expect(await counterValue(metrics, 'housekeepingRuns', { result: 'error' })).toBe(1);
    expect(lines.filter((line) => line.level === 50).at(-1)).toMatchObject({
      kind: 'loot_claim',
      msg: 'housekeeping step failed',
    });
  });

  it('refuses loot claims without a positive retention', () => {
    const lootClaims = { deleteOlderThan: () => Promise.resolve(0) };
    expect(() => start({ lootClaims })).toThrow(RangeError);
    expect(() => start({ lootClaims, lootClaimRetentionDays: 0 })).toThrow(RangeError);
  });
});

describe('housekeeping schedule', () => {
  it('first pass after the start delay, then every interval', async () => {
    const { fakes } = start();
    await vi.advanceTimersByTimeAsync(HOUSEKEEPING_FIRST_RUN_DELAY_MS - 1);
    expect(fakes.bugCalls).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(fakes.bugCalls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(INTERVAL_MS - 1);
    expect(fakes.bugCalls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(fakes.bugCalls).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(3 * INTERVAL_MS);
    expect(fakes.bugCalls).toHaveLength(5);
  });

  it('skips a tick while the previous pass still runs', async () => {
    const { fakes, lines } = start();
    let release: (n: number) => void = () => {};
    fakes.bugResult = () => new Promise<number>((resolve) => (release = resolve));
    await vi.advanceTimersByTimeAsync(HOUSEKEEPING_FIRST_RUN_DELAY_MS);
    expect(fakes.bugCalls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(2 * INTERVAL_MS);
    expect(fakes.bugCalls).toHaveLength(1);
    expect(
      lines.some((line) => line.msg === 'housekeeping pass still running, skipping this tick'),
    ).toBe(true);
    release(0);
    fakes.bugResult = () => Promise.resolve(0);
    await vi.advanceTimersByTimeAsync(INTERVAL_MS);
    expect(fakes.bugCalls).toHaveLength(2);
  });

  it('stop() before the first pass prevents every pass and is idempotent', async () => {
    const { housekeeping, fakes } = start();
    housekeeping.stop();
    housekeeping.stop();
    await vi.advanceTimersByTimeAsync(HOUSEKEEPING_FIRST_RUN_DELAY_MS + 5 * INTERVAL_MS);
    expect(fakes.bugCalls).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('stop() after passes clears the interval', async () => {
    const { housekeeping, fakes } = start();
    await vi.advanceTimersByTimeAsync(HOUSEKEEPING_FIRST_RUN_DELAY_MS + INTERVAL_MS);
    expect(fakes.bugCalls).toHaveLength(2);
    housekeeping.stop();
    await vi.advanceTimersByTimeAsync(5 * INTERVAL_MS);
    expect(fakes.bugCalls).toHaveLength(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('unrefs its timers (does not keep the process alive)', () => {
    const metrics = createMetrics();
    const unrefs: string[] = [];
    const realSetTimeout = globalThis.setTimeout;
    const timeoutSpy = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((
      handler: () => void,
      ms?: number,
    ) => {
      const timer = realSetTimeout(handler, ms);
      const originalUnref = timer.unref.bind(timer);
      timer.unref = () => {
        unrefs.push(`timeout:${ms}`);
        return originalUnref();
      };
      return timer;
    }) as typeof setTimeout);
    try {
      const housekeeping = startHousekeeping({
        bugReports: { deleteOlderThan: () => Promise.resolve(0) },
        passwordResets: { deleteStale: () => Promise.resolve(0) },
        retentionDays: 90,
        playerReports: { deleteResolvedReportsBefore: () => Promise.resolve(0) },
        playerReportRetentionDays: 180,
        intervalMs: INTERVAL_MS,
        now: () => TEST_EPOCH_MS,
        logger: pino({ level: 'silent' }),
        metrics,
      });
      expect(unrefs).toEqual([`timeout:${HOUSEKEEPING_FIRST_RUN_DELAY_MS}`]);
      housekeeping.stop();
    } finally {
      timeoutSpy.mockRestore();
    }
  });

  it('refuses a non-positive interval or retention', () => {
    expect(() => start({ intervalMs: 0 })).toThrow(RangeError);
    expect(() => start({ retentionDays: 0 })).toThrow(RangeError);
    expect(() => start({ playerReportRetentionDays: 0 })).toThrow(RangeError);
  });
});

describe('housekeeping daily contracts (M6.1)', () => {
  it('deletes paid contracts older than QUEST_DAILY_RETENTION_DAYS by their day', async () => {
    const days: string[] = [];
    const { housekeeping, metrics } = start({
      quests: {
        deleteContractsBefore(day) {
          days.push(day);
          return Promise.resolve(4);
        },
      },
      questDailyRetentionDays: 30,
    });
    await expect(housekeeping.runOnce()).resolves.toMatchObject({ questContractsDeleted: 4 });
    expect(days).toEqual([new Date(TEST_EPOCH_MS - 30 * DAY_MS).toISOString().slice(0, 10)]);
    expect(await counterValue(metrics, 'housekeepingDeleted', { kind: 'quest_contract' })).toBe(4);
  });

  it('needs a retention', () => {
    expect(() => start({ quests: { deleteContractsBefore: () => Promise.resolve(0) } })).toThrow(
      RangeError,
    );
  });
});

describe('rows of login sessions', () => {
  it('go a day after they expired, and a failure does not stop the rest', async () => {
    const calls: Date[] = [];
    let answer = () => Promise.resolve(12);
    const { housekeeping, fakes, metrics } = start({
      sessions: {
        deleteStale(before) {
          calls.push(before);
          return answer();
        },
      },
    });
    await expect(housekeeping.runOnce()).resolves.toMatchObject({ sessionsDeleted: 12 });
    expect(calls).toEqual([new Date(TEST_EPOCH_MS - SESSION_GRACE_MS)]);
    expect(await counterValue(metrics, 'housekeepingDeleted', { kind: 'session' })).toBe(12);
    answer = () => Promise.reject(new Error('down'));
    fakes.bugResult = () => Promise.resolve(1);
    await expect(housekeeping.runOnce()).resolves.toMatchObject({
      sessionsDeleted: 0,
      bugReportsDeleted: 1,
    });
    expect(await counterValue(metrics, 'housekeepingRuns', { result: 'error' })).toBe(1);
  });
});
