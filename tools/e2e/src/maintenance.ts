/**
 * P1.2 helpers of the E2E scenario `maintenance` (docs/milestones/P1.2.md §10.1): the operator CLI
 * command and its JSON output, env settings, fresh identities and the checks of received
 * `server_notice` messages. Pure (no I/O), so `maintenance.test.ts` covers them.
 */
import { randomBytes, randomInt } from 'node:crypto';
import {
  ERROR_CODES,
  MAINTENANCE_REASONS,
  SERVER_NOTICE_KEYS,
  type MaintenanceReason,
  type ServerNoticeMessage,
} from '@ronnage/protocol';
import { parseCliJson, splitCommandLine } from './chat';
import type { E2ePlayer } from './config';
import type { ZoneTimelineEntry } from './zone';

/** Env: the operator CLI `maintenance` (arguments are appended). */
export const E2E_MAINTENANCE_CMD_ENV = 'RONNAGE_E2E_MAINTENANCE_CMD';
/** Env: the server's MAINTENANCE_POLL_INTERVAL_S. */
export const E2E_MAINTENANCE_POLL_ENV = 'RONNAGE_E2E_MAINTENANCE_POLL_S';
/** Env: the server's MAINTENANCE_DRAIN_TIMEOUT_S (bound of the final saves). */
export const E2E_MAINTENANCE_DRAIN_ENV = 'RONNAGE_E2E_MAINTENANCE_DRAIN_S';
/** Env (optional): restarts the server process (e.g. `docker compose restart server`). */
export const E2E_RESTART_CMD_ENV = 'RONNAGE_E2E_RESTART_CMD';

export const DEFAULT_MAINTENANCE_CMD =
  'npx --yes pnpm@12.30.1 --filter @ronnage/server maintenance';
export const DEFAULT_MAINTENANCE_POLL_S = 5;
export const DEFAULT_MAINTENANCE_DRAIN_S = 20;

/** RONNAGE_E2E_MAINTENANCE_CMD split into argv (default: the server package script). */
export function maintenanceCommand(env: NodeJS.ProcessEnv = process.env): string[] {
  const raw = env[E2E_MAINTENANCE_CMD_ENV]?.trim();
  const argv = splitCommandLine(raw !== undefined && raw !== '' ? raw : DEFAULT_MAINTENANCE_CMD);
  if (!argv[0]) throw new Error(`${E2E_MAINTENANCE_CMD_ENV} is empty`);
  return argv;
}

/** RONNAGE_E2E_RESTART_CMD split into argv, or null when unset (the restart step is skipped). */
export function restartCommand(env: NodeJS.ProcessEnv = process.env): string[] | null {
  const raw = env[E2E_RESTART_CMD_ENV]?.trim();
  if (raw === undefined || raw === '') return null;
  const argv = splitCommandLine(raw);
  return argv.length > 0 ? argv : null;
}

function secondsFromEnv(
  env: NodeJS.ProcessEnv,
  name: string,
  fallback: number,
  max: number,
): number {
  const raw = env[name]?.trim();
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0 || value > max) {
    throw new Error(`${name} must be a number of seconds in (0, ${max}]`);
  }
  return value;
}

/** RONNAGE_E2E_MAINTENANCE_POLL_S (default 5, like the server). */
export function maintenancePollS(env: NodeJS.ProcessEnv = process.env): number {
  return secondsFromEnv(env, E2E_MAINTENANCE_POLL_ENV, DEFAULT_MAINTENANCE_POLL_S, 300);
}

/** RONNAGE_E2E_MAINTENANCE_DRAIN_S (default 20, like the server). */
export function maintenanceDrainS(env: NodeJS.ProcessEnv = process.env): number {
  return secondsFromEnv(env, E2E_MAINTENANCE_DRAIN_ENV, DEFAULT_MAINTENANCE_DRAIN_S, 25);
}

/** The open window as `maintenance status --json` prints it (only what the scenario needs). */
export interface CliWindow {
  id: string;
  /** Epoch ms. */
  shutdownAt: number;
  reason: MaintenanceReason | null;
}

function epochMs(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const ms = Date.parse(value);
    return Number.isNaN(ms) ? null : ms;
  }
  return null;
}

/**
 * `maintenance status --json` → the open window or null (a `null` line = no window; pnpm may print
 * its own header lines first). Accepts ISO strings or epoch ms for `shutdownAt`; throws on
 * anything else.
 */
export function parseStatusJson(stdout: string): CliWindow | null {
  const lines = stdout.split(/\r?\n/).map((line) => line.trim());
  if (lines.includes('null') && !lines.some((line) => line.startsWith('{'))) return null;
  const document = parseCliJson(stdout);
  if (typeof document !== 'object' || document === null || Array.isArray(document)) {
    throw new Error('maintenance status --json: expected null or an object');
  }
  const row = document as Record<string, unknown>;
  const shutdownAt = epochMs(row.shutdownAt);
  if (typeof row.id !== 'string' || shutdownAt === null) {
    throw new Error('maintenance status --json: missing id or shutdownAt');
  }
  const reason = (MAINTENANCE_REASONS as readonly unknown[]).includes(row.reason)
    ? (row.reason as MaintenanceReason)
    : null;
  return { id: row.id, shutdownAt, reason };
}

/** True when a failed `cancel` only says there was nothing to cancel (cleanup ignores it). */
export function isNoOpenWindowError(output: string): boolean {
  return /no open maintenance window/i.test(output);
}

const NAME_LETTERS = 'abcdefghijklmnopqrstuvwxyz';

/** Two fresh `.test` identities per run (letters-only character names). */
export function freshMaintenancePlayers(random: (n: number) => number = randomInt): {
  a: E2ePlayer;
  b: E2ePlayer;
} {
  const suffix = (): string => {
    let out = '';
    for (let i = 0; i < 8; i++) out += NAME_LETTERS[random(NAME_LETTERS.length)];
    return out;
  };
  const tag = randomBytes(6).toString('hex');
  return {
    a: {
      label: 'A',
      email: `e2e-maint-a-${tag}@ronnage.test`,
      characterName: `Udrzba${suffix()}`,
      classId: 'class.warden',
    },
    b: {
      label: 'B',
      email: `e2e-maint-b-${tag}@ronnage.test`,
      characterName: `Vyckal${suffix()}`,
      classId: 'class.rune_mage',
    },
  };
}

/**
 * What a `scheduled` notice must satisfy (P1.2 §3.1): key and params consistent with
 * `remainingMs` (minutes = ceil(ms / 60 000) from 60 000 ms, else seconds = max(1, ceil(ms /
 * 1000))), `shutdownAt` set, the expected reason and remaining time bound. Returns the problems
 * (empty = ok).
 */
export function scheduledNoticeProblems(
  notice: ServerNoticeMessage,
  expected: { reason: MaintenanceReason | null; maxRemainingMs: number },
): string[] {
  const problems: string[] = [];
  if (notice.kind !== 'scheduled') return [`kind ${notice.kind}, expected scheduled`];
  const remaining = notice.remainingMs;
  if (remaining === undefined) return ['no remainingMs'];
  if (notice.shutdownAt === undefined) problems.push('no shutdownAt');
  if (remaining > expected.maxRemainingMs) {
    problems.push(`remainingMs ${remaining} > ${expected.maxRemainingMs}`);
  }
  if (remaining >= 60_000) {
    const minutes = Math.ceil(remaining / 60_000);
    if (notice.i18nKey !== SERVER_NOTICE_KEYS.scheduledMinutes) {
      problems.push(`i18nKey ${notice.i18nKey}, expected ${SERVER_NOTICE_KEYS.scheduledMinutes}`);
    }
    if (notice.params?.minutes !== minutes) {
      problems.push(`params.minutes ${String(notice.params?.minutes)}, expected ${minutes}`);
    }
  } else {
    const seconds = Math.max(1, Math.ceil(remaining / 1000));
    if (notice.i18nKey !== SERVER_NOTICE_KEYS.scheduledSeconds) {
      problems.push(`i18nKey ${notice.i18nKey}, expected ${SERVER_NOTICE_KEYS.scheduledSeconds}`);
    }
    if (notice.params?.seconds !== seconds) {
      problems.push(`params.seconds ${String(notice.params?.seconds)}, expected ${seconds}`);
    }
  }
  if ((notice.reason ?? null) !== expected.reason) {
    problems.push(`reason ${String(notice.reason)}, expected ${String(expected.reason)}`);
  }
  return problems;
}

/** `scheduled` notices with at most 10 s left (the per-second reminders of the last 10 s). */
export function lastSecondReminders(notices: readonly ServerNoticeMessage[]): number {
  return notices.filter(
    (notice) =>
      notice.kind === 'scheduled' &&
      notice.remainingMs !== undefined &&
      notice.remainingMs <= 10_000,
  ).length;
}

/**
 * The close sequence of one connection in its timeline from index `from`: `closing` notice, then
 * `error` 4010, then the leave, in this order. Returns a problem description or null.
 */
export function closeSequenceProblem(
  timeline: readonly ZoneTimelineEntry[],
  from = 0,
  kind: 'closing' | 'restarting' = 'closing',
): string | null {
  const tail = timeline.slice(from);
  const closing = tail.findIndex((e) => e.type === 'notice' && e.notice.kind === kind);
  const error = tail.findIndex(
    (e) => e.type === 'error' && e.error.code === ERROR_CODES.maintenance.code,
  );
  const leave = tail.findIndex((e) => e.type === 'leave');
  if (closing < 0) return `no ${kind} notice`;
  if (error < 0) return `no error ${ERROR_CODES.maintenance.code}`;
  if (leave < 0) return 'the connection did not close';
  if (!(closing < error && error < leave)) {
    return `order ${kind} #${closing}, error #${error}, leave #${leave} (expected ${kind} → error → leave)`;
  }
  return null;
}

/** True when `welcome` came before the first `scheduled` notice (a join during the countdown). */
export function welcomeBeforeScheduled(timeline: readonly ZoneTimelineEntry[]): boolean {
  const welcome = timeline.findIndex((e) => e.type === 'welcome');
  const scheduled = timeline.findIndex((e) => e.type === 'notice' && e.notice.kind === 'scheduled');
  return welcome >= 0 && scheduled > welcome;
}

/** Compact description of notices for error messages. */
export function describeNotices(notices: readonly ServerNoticeMessage[]): string {
  if (notices.length === 0) return 'no notices';
  return notices
    .slice(-8)
    .map((n) =>
      n.kind === 'scheduled' ? `scheduled(${String(n.remainingMs)} ms, ${n.i18nKey})` : n.kind,
    )
    .join(', ');
}
