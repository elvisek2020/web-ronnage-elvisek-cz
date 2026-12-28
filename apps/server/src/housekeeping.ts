/**
 * Periodic housekeeping of the server process (P1, docs/milestones/P1.md §5): bug report
 * retention (BUG_REPORT_RETENTION_DAYS, ADR 0019), stale password reset tokens (ADR 0018) and,
 * since M4.7 (docs/milestones/M4.7.md §6.6), resolved player reports
 * (PLAYER_REPORT_RETENTION_DAYS), since P1.2 (docs/milestones/P1.2.md §5.4), heat map rows
 * (`telemetry_heat`, TELEMETRY_RETENTION_DAYS) and, since M5 (docs/milestones/M5.md §6.8,
 * ADR 0028), loot claims (LOOT_CLAIM_RETENTION_DAYS; the item ledger is never deleted), since M6.1
 * (ADR 0051) paid daily contracts (QUEST_DAILY_RETENTION_DAYS; finished quests stay), since G1 (ADR 0098) guests whose key died
 * (guests/removal.ts) and what a link nobody opened would have confirmed, and rows of login sessions that expired. index.ts
 * starts it after the database is migrated and stops it on shutdown.
 */
import type { PasswordResetRepository, SessionRepository } from './auth/types';
import type { BugReportRepository } from './bug-reports/types';
import { type GuestRemovalDeps, removeGuests } from './guests/removal';
import { GUEST_LIMITS, type GuestRepository } from './guests/types';
import { loggableError, type Logger } from './logger';
import type { ServerMetrics } from './metrics';
import type { ModerationRepository } from './moderation/types';
import type { QuestRepository } from './characters/quests';
import type { TelemetryHeatRepository } from './telemetry/types';

/** Used/expired reset tokens are kept this long after `used_at`/`expires_at` (debugging), then deleted. */
export const RESET_TOKEN_GRACE_MS = 24 * 3600 * 1000;

/** Rows of login sessions are kept this long after `expires_at`; an expired key is refused with or without its row. */
export const SESSION_GRACE_MS = 24 * 3600 * 1000;

const DAY_MS = 24 * 3600 * 1000;

export interface HousekeepingDeps {
  readonly bugReports: Pick<BugReportRepository, 'deleteOlderThan'>;
  readonly passwordResets: Pick<PasswordResetRepository, 'deleteStale'>;
  readonly retentionDays: number;
  /** M4.7: player reports (only resolved ones are ever deleted). */
  readonly playerReports: Pick<ModerationRepository, 'deleteResolvedReportsBefore'>;
  /** PLAYER_REPORT_RETENTION_DAYS: resolved reports are kept this long after `resolved_at`. */
  readonly playerReportRetentionDays: number;
  /**
   * P1.2 (docs/milestones/P1.2.md §5.4): heat map rows (`telemetry_heat`) older than
   * `telemetryRetentionDays` are deleted (step kind `telemetry_heat`). Optional so older callers
   * compile; both must be set for the step to run.
   */
  readonly telemetryHeat?: Pick<TelemetryHeatRepository, 'deleteOlderThan'>;
  /** TELEMETRY_RETENTION_DAYS (default 90). */
  readonly telemetryRetentionDays?: number;
  /**
   * M5: `loot_claim` rows (ADR 0028). A claim only matters while its room instance runs (the key
   * contains the instance id), so old rows are only kept for investigations. Optional: without it
   * the step is skipped (tests of the older steps).
   */
  readonly lootClaims?: { deleteOlderThan(before: Date): Promise<number> };
  /** LOOT_CLAIM_RETENTION_DAYS (required with `lootClaims`). */
  readonly lootClaimRetentionDays?: number;
  /** M6.1: finished daily contracts whose XP is paid. Optional: without it the step is skipped. */
  readonly quests?: Pick<QuestRepository, 'deleteContractsBefore'>;
  /** QUEST_DAILY_RETENTION_DAYS (required with `quests`). */
  readonly questDailyRetentionDays?: number;
  /** Rows of login sessions (never those of a guest). Optional: without it the step is skipped. */
  readonly sessions?: Pick<SessionRepository, 'deleteStale'>;
  /** G1: guests nobody comes back to. Optional: without it (no `content.guests`) both steps are skipped. */
  readonly guests?: GuestRemovalDeps & {
    readonly repository: Pick<GuestRepository, 'forgetClaims' | 'countKept'>;
  };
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
  /** P1.2: heat map rows (0 when the `telemetry_heat` step is not configured). */
  readonly telemetryHeatDeleted: number;
  /** M5: loot claims older than LOOT_CLAIM_RETENTION_DAYS (0 without `lootClaims`). */
  readonly lootClaimsDeleted: number;
  /** M6.1: paid contracts older than QUEST_DAILY_RETENTION_DAYS (0 without `quests`). */
  readonly questContractsDeleted: number;
  /** Rows of login sessions that expired more than `SESSION_GRACE_MS` ago (absent without `sessions`). */
  readonly sessionsDeleted?: number;
  /** G1: accounts of guests (absent without `guests`). */
  readonly guestsDeleted?: number;
  /** G1: links of guests that expired more than `GUEST_LIMITS.claimHoldMs` ago, with the address and the hash they carried. */
  readonly guestClaimsDeleted?: number;
}

export interface Housekeeping {
  /**
   * One pass: `bugReports.deleteOlderThan(now − retentionDays)`, `passwordResets.deleteStale(now −
   * RESET_TOKEN_GRACE_MS)`, `playerReports.deleteResolvedReportsBefore(now −
   * playerReportRetentionDays)` and, when configured, `telemetryHeat.deleteOlderThan(now −
   * telemetryRetentionDays)` and `lootClaims.deleteOlderThan(now − lootClaimRetentionDays)`
   * and `quests.deleteContractsBefore(day of now − questDailyRetentionDays)`, `sessions.deleteStale(now − SESSION_GRACE_MS)`,
   * `removeGuests` and `guests.forgetClaims`;
   * counts `housekeepingDeleted{kind}` and `housekeepingRuns{result}`;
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

type Step =
  | 'bug_report'
  | 'password_reset_token'
  | 'player_report'
  | 'telemetry_heat'
  | 'loot_claim'
  | 'quest_contract'
  | 'session'
  | 'guest'
  | 'guest_claim';

const NOTHING_DELETED: HousekeepingResult = {
  bugReportsDeleted: 0,
  resetTokensDeleted: 0,
  playerReportsDeleted: 0,
  telemetryHeatDeleted: 0,
  lootClaimsDeleted: 0,
  questContractsDeleted: 0,
};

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
  if (deps.telemetryRetentionDays !== undefined && !(deps.telemetryRetentionDays > 0)) {
    throw new RangeError(
      `telemetry retention must be > 0 days, got ${deps.telemetryRetentionDays}`,
    );
  }
  // Both must be set for the heat map step (P1.2); the deps of older callers omit them.
  const telemetryHeat = deps.telemetryHeat;
  const telemetryRetentionDays = deps.telemetryRetentionDays;
  const lootClaims = deps.lootClaims;
  const lootClaimRetentionDays = deps.lootClaimRetentionDays ?? 0;
  if (lootClaims && !(lootClaimRetentionDays > 0)) {
    throw new RangeError(`loot claim retention must be > 0 days, got ${lootClaimRetentionDays}`);
  }
  const { guests, sessions } = deps;
  if (guests && !(guests.noviceKeepDays > 0)) {
    throw new RangeError(`guests must be kept for > 0 days, got ${guests.noviceKeepDays}`);
  }
  const quests = deps.quests;
  const questRetentionDays = deps.questDailyRetentionDays ?? 0;
  if (quests && !(questRetentionDays > 0)) {
    throw new RangeError(`quest contract retention must be > 0 days, got ${questRetentionDays}`);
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

  async function removeGuestsAt(nowMs: number): Promise<number> {
    if (!guests) return 0;
    const { removed, error } = await removeGuests(guests, new Date(nowMs));
    metrics.guestsKept.set(await guests.repository.countKept());
    if (error === null) return removed;
    // `step` counts only what it gets back.
    if (removed > 0) metrics.housekeepingDeleted.inc({ kind: 'guest' }, removed);
    throw error;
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
      const heat =
        telemetryHeat !== undefined && telemetryRetentionDays !== undefined
          ? await step('telemetry_heat', () =>
              telemetryHeat.deleteOlderThan(new Date(nowMs - telemetryRetentionDays * DAY_MS)),
            )
          : 0;
      const lootClaimsDeleted = lootClaims
        ? await step('loot_claim', () =>
            lootClaims.deleteOlderThan(new Date(nowMs - lootClaimRetentionDays * DAY_MS)),
          )
        : 0;
      const questContracts = quests
        ? await step('quest_contract', () =>
            // Contract days are local dates; at this distance the UTC date is as good.
            quests.deleteContractsBefore(
              new Date(nowMs - questRetentionDays * DAY_MS).toISOString().slice(0, 10),
            ),
          )
        : 0;
      const sessionsDeleted = sessions
        ? await step('session', () => sessions.deleteStale(new Date(nowMs - SESSION_GRACE_MS)))
        : 0;
      const guestsDeleted = guests ? await step('guest', () => removeGuestsAt(nowMs)) : 0;
      const guestClaims = guests
        ? await step('guest_claim', () =>
            guests.repository.forgetClaims(new Date(nowMs - GUEST_LIMITS.claimHoldMs)),
          )
        : 0;
      const ok =
        bugReports !== null &&
        resetTokens !== null &&
        playerReports !== null &&
        heat !== null &&
        lootClaimsDeleted !== null &&
        questContracts !== null &&
        sessionsDeleted !== null &&
        guestsDeleted !== null &&
        guestClaims !== null;
      metrics.housekeepingRuns.inc({ result: ok ? 'ok' : 'error' });
      const result: HousekeepingResult = {
        bugReportsDeleted: bugReports ?? 0,
        resetTokensDeleted: resetTokens ?? 0,
        playerReportsDeleted: playerReports ?? 0,
        telemetryHeatDeleted: heat ?? 0,
        lootClaimsDeleted: lootClaimsDeleted ?? 0,
        questContractsDeleted: questContracts ?? 0,
        ...(sessions ? { sessionsDeleted: sessionsDeleted ?? 0 } : {}),
        ...(guests
          ? { guestsDeleted: guestsDeleted ?? 0, guestClaimsDeleted: guestClaims ?? 0 }
          : {}),
      };
      if (Object.values(result).some((deleted) => deleted > 0)) {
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
      return NOTHING_DELETED;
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
