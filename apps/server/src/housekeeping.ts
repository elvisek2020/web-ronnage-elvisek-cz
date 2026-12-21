/**
 * Periodic housekeeping of the server process (P1, docs/milestones/P1.md §5): bug report
 * retention (BUG_REPORT_RETENTION_DAYS, ADR 0019), stale password reset tokens (ADR 0018) and,
 * since M4.7 (docs/milestones/M4.7.md §6.6), resolved player reports
 * (PLAYER_REPORT_RETENTION_DAYS). index.ts starts it after the database is migrated and stops it
 * on shutdown.
 */
import type { PasswordResetRepository } from './auth/types';
import type { BugReportRepository } from './bug-reports/types';
import { loggableError, type Logger } from './logger';
import type { ServerMetrics } from './metrics';
import type { ModerationRepository } from './moderation/types';

/** Used/expired reset tokens are kept this long after `used_at`/`expires_at` (debugging), then deleted. */
export const RESET_TOKEN_GRACE_MS = 24 * 3600 * 1000;

const DAY_MS = 24 * 3600 * 1000;

export interface HousekeepingDeps {
  readonly bugReports: Pick<BugReportRepository, 'deleteOlderThan'>;
  readonly passwordResets: Pick<PasswordResetRepository, 'deleteStale'>;
  readonly retentionDays: number;
  /** M4.7: player reports (only resolved ones are ever deleted). */
  readonly playerReports: Pick<ModerationRepository, 'deleteResolvedReportsBefore'>;
  /** PLAYER_REPORT_RETENTION_DAYS: resolved reports are kept this long after `resolved_at`. */
  readonly playerReportRetentionDays: number;
  /** HOUSEKEEPING_INTERVAL_S × 1000. */
  readonly intervalMs: number;
  /** Wall clock in epoch ms. */
  readonly now: () => number;
  readonly logger: Logger;
  readonly metrics: ServerMetrics;
}

export interface HousekeepingResult {
  readonly bugReportsDeleted: number;
  readonly resetTokensDeleted: number;
  readonly playerReportsDeleted: number;
}

export interface Housekeeping {
  /**
   * One pass: `bugReports.deleteOlderThan(now − retentionDays)`, `passwordResets.deleteStale(now −
   * RESET_TOKEN_GRACE_MS)`, `playerReports.deleteResolvedReportsBefore(now −
   * playerReportRetentionDays)`; counts `housekeepingDeleted{kind}` and `housekeepingRuns{result}`;
   * logs info with the counts when anything was deleted. A failing step is logged (`error`) and
   * does not stop the other steps; the promise never rejects. A call while a pass is running
   * returns that pass (passes never overlap).
   */
  runOnce(): Promise<HousekeepingResult>;
  /** Stops the timer (shutdown). Idempotent. */
  stop(): void;
}

/**
 * Starts the job: first pass after a short delay (`HOUSEKEEPING_FIRST_RUN_DELAY_MS`), then every
 * `intervalMs` (timers `unref`ed, passes never overlap).
 */
export const HOUSEKEEPING_FIRST_RUN_DELAY_MS = 60_000;

type Step = 'bug_report' | 'password_reset_token' | 'player_report';

export function startHousekeeping(deps: HousekeepingDeps): Housekeeping {
  const { metrics } = deps;
  const logger = deps.logger.child({ component: 'housekeeping' });
  if (!(deps.intervalMs > 0)) {
    throw new RangeError(`housekeeping interval must be > 0 ms, got ${deps.intervalMs}`);
  }
  if (!(deps.retentionDays > 0)) {
    throw new RangeError(`bug report retention must be > 0 days, got ${deps.retentionDays}`);
  }
  if (!(deps.playerReportRetentionDays > 0)) {
    throw new RangeError(
      `player report retention must be > 0 days, got ${deps.playerReportRetentionDays}`,
    );
  }

  let inFlight: Promise<HousekeepingResult> | null = null;
  let stopped = false;
  let firstTimer: ReturnType<typeof setTimeout> | null = null;
  let intervalTimer: ReturnType<typeof setInterval> | null = null;

  /** Runs one step; a failure is logged and counted as `null` (the other steps still run). */
  async function step(kind: Step, run: () => Promise<number>): Promise<number | null> {
    try {
      const deleted = await run();
      if (deleted > 0) metrics.housekeepingDeleted.inc({ kind }, deleted);
      return deleted;
    } catch (error) {
      // Database errors carry their bound parameters: log only the reduced form.
      logger.error({ err: loggableError(error), kind }, 'housekeeping step failed');
      return null;
    }
  }

  async function pass(): Promise<HousekeepingResult> {
    try {
      const nowMs = deps.now();
      const bugReports = await step('bug_report', () =>
        deps.bugReports.deleteOlderThan(new Date(nowMs - deps.retentionDays * DAY_MS)),
      );
      const resetTokens = await step('password_reset_token', () =>
        deps.passwordResets.deleteStale(new Date(nowMs - RESET_TOKEN_GRACE_MS)),
      );
      const playerReports = await step('player_report', () =>
        deps.playerReports.deleteResolvedReportsBefore(
          new Date(nowMs - deps.playerReportRetentionDays * DAY_MS),
        ),
      );
      const ok = bugReports !== null && resetTokens !== null && playerReports !== null;
      metrics.housekeepingRuns.inc({ result: ok ? 'ok' : 'error' });
      const result: HousekeepingResult = {
        bugReportsDeleted: bugReports ?? 0,
        resetTokensDeleted: resetTokens ?? 0,
        playerReportsDeleted: playerReports ?? 0,
      };
      if (
        result.bugReportsDeleted > 0 ||
        result.resetTokensDeleted > 0 ||
        result.playerReportsDeleted > 0
      ) {
        logger.info(result, 'housekeeping deleted stale rows');
      } else {
        logger.debug(result, 'housekeeping pass done');
      }
      return result;
    } catch (error) {
      // Defensive: a broken clock or metrics call must not reject (timers would log unhandled).
      logger.error({ err: error }, 'housekeeping pass failed');
      try {
        metrics.housekeepingRuns.inc({ result: 'error' });
      } catch {
        // ignore
      }
      return { bugReportsDeleted: 0, resetTokensDeleted: 0, playerReportsDeleted: 0 };
    }
  }

  function runOnce(): Promise<HousekeepingResult> {
    if (inFlight) return inFlight;
    const current = pass().finally(() => {
      inFlight = null;
    });
    inFlight = current;
    return current;
  }

  function scheduledRun(): void {
    if (stopped) return;
    if (inFlight) {
      logger.debug('housekeeping pass still running, skipping this tick');
      return;
    }
    void runOnce();
  }

  firstTimer = setTimeout(() => {
    firstTimer = null;
    if (stopped) return;
    intervalTimer = setInterval(scheduledRun, deps.intervalMs);
    intervalTimer.unref();
    scheduledRun();
  }, HOUSEKEEPING_FIRST_RUN_DELAY_MS);
  firstTimer.unref();

  return {
    runOnce,
    stop() {
      stopped = true;
      if (firstTimer) clearTimeout(firstTimer);
      if (intervalTimer) clearInterval(intervalTimer);
      firstTimer = null;
      intervalTimer = null;
    },
  };
}
