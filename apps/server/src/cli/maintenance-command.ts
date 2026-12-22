/**
 * The maintenance CLI without I/O wiring (P1.2, ADR 0026, docs/milestones/P1.2.md §4.4): argument
 * parsing, the four commands and the output format. `maintenance.ts` binds it to PostgreSQL and the
 * process streams; tests bind it to `createMemoryMaintenanceRepository`.
 *
 * Rules: output goes only through the injected `out`/`err`; everything printed that came from the
 * database (operator labels, reasons) is made terminal-safe; database errors are printed without
 * their query parameters (`safeErrorMessage`). Players never see anything typed here: a window
 * carries only a reason from `MAINTENANCE_REASONS`, which the client translates.
 */
import { parseArgs } from 'node:util';
import { MAINTENANCE_LIMITS, MAINTENANCE_REASONS, type MaintenanceReason } from '@ronnage/protocol';
import {
  maintenanceWindowStatus,
  type MaintenanceRepository,
  type MaintenanceWindowRecord,
} from '../maintenance/types';
import { MAINTENANCE_LIST_MAX_LIMIT } from '../persistence/maintenance';
import { safeErrorMessage } from './moderation-command';
import { parseIntInRange, terminalSafe, terminalSafeJson } from './reports-command';

export const EXIT_OK = 0;
export const EXIT_ERROR = 1;
export const EXIT_USAGE = 2;

export const DEFAULT_HISTORY_LIMIT = 10;

export const MAINTENANCE_USAGE = `Usage: maintenance <command> [options]

Commands:
  announce --in <duration> [--reason update|fix|database|hardware] [--json]
          open a maintenance window: players get a countdown; at the time the server saves every
          character, closes all connections and refuses joins (4010) until the server process is
          restarted (deploy) or the window is cancelled. Duration: 45s, 10m, 1h30m (10 s – 24 h).
  cancel  [--json]                     cancel the open window (before its time: no shutdown;
                                       after it: the closed server accepts joins again)
  status  [--json]                     the open window and the time left (exit 0 also when none)
  history [--limit N] [--json]         recent windows, newest first (default ${DEFAULT_HISTORY_LIMIT}, max 100)

Global option: --operator <label>  stored as cli:<label> in announced_by / cancelled_by (default: cli)
Environment: DATABASE_URL (default postgres://ronnage:ronnage@localhost:5432/ronnage).
The running server picks a change up within MAINTENANCE_POLL_INTERVAL_S (default 5 s).
Exit codes: 0 ok, 1 error (a window is already open, nothing to cancel, database), 2 usage.
`;

export type MaintenanceCommand =
  | { readonly kind: 'help' }
  | {
      readonly kind: 'announce';
      /** Lead time in seconds, within `MAINTENANCE_LIMITS`. */
      readonly inS: number;
      readonly reason: MaintenanceReason | null;
      /** Audit label written to `announced_by`: `cli` or `cli:<operator>`. */
      readonly operator: string;
      readonly json: boolean;
    }
  | {
      readonly kind: 'cancel';
      /** Audit label written to `cancelled_by`: `cli` or `cli:<operator>`. */
      readonly operator: string;
      readonly json: boolean;
    }
  | { readonly kind: 'status'; readonly json: boolean }
  | { readonly kind: 'history'; readonly limit: number; readonly json: boolean };

export type MaintenanceParseResult =
  | { readonly ok: true; readonly command: MaintenanceCommand }
  | { readonly ok: false; readonly error: string };

export interface MaintenanceCliDeps {
  readonly repository: MaintenanceRepository;
  /** Wall clock in epoch ms. */
  readonly now: () => number;
  readonly out: (text: string) => void;
  readonly err: (text: string) => void;
  /**
   * IANA time zone of the "local time" shown next to UTC (default: the process time zone, `TZ`).
   * Tests pin it.
   */
  readonly timeZone?: string;
}

/** `--operator`: like the moderation CLI (1–32 of A-Z a-z 0-9 . _ -). */
const OPERATOR_PATTERN = /^[A-Za-z0-9._-]{1,32}$/;

/** `1h30m5s` / `10m` / `45s` (each unit at most once, in this order) or a plain number of seconds. */
const DURATION_PATTERN = /^(?:(\d{1,6})h)?(?:(\d{1,6})m)?(?:(\d{1,9})s)?$/;

/**
 * `45s`, `10m`, `2h`, `1h30m`, `90` (plain number = seconds) → seconds; null when malformed or not
 * a positive integer number of seconds. Bounds are checked by the caller.
 */
export function parseDuration(text: string): number | null {
  const value = text.trim().toLowerCase();
  if (value === '') return null;
  if (/^\d{1,9}$/.test(value)) {
    const seconds = Number(value);
    return seconds > 0 ? seconds : null;
  }
  const match = DURATION_PATTERN.exec(value);
  if (!match) return null;
  const [, h, m, s] = match;
  if (h === undefined && m === undefined && s === undefined) return null;
  const seconds = Number(h ?? 0) * 3600 + Number(m ?? 0) * 60 + Number(s ?? 0);
  return Number.isSafeInteger(seconds) && seconds > 0 ? seconds : null;
}

/** Seconds → `1h 30m`, `9m 58s`, `45s`, `0s` (zero parts left out). */
export function formatDuration(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  const parts = [h > 0 ? `${h}h` : '', m > 0 ? `${m}m` : '', s > 0 ? `${s}s` : ''].filter(
    (part) => part !== '',
  );
  return parts.length === 0 ? '0s' : parts.join(' ');
}

/** `2026-12-21T21:30:00Z` (UTC, second precision). */
export function isoSecond(date: Date): string {
  return `${date.toISOString().slice(0, 19)}Z`;
}

/** `2026-12-21 22:30:00 CET` in `timeZone` (default: the process time zone). */
export function localTime(date: Date, timeZone?: string): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    ...(timeZone === undefined ? {} : { timeZone }),
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
    timeZoneName: 'short',
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((entry) => entry.type === type)?.value ?? '';
  const zone = part('timeZoneName');
  return `${part('year')}-${part('month')}-${part('day')} ${part('hour')}:${part('minute')}:${part('second')}${zone ? ` ${zone}` : ''}`;
}

const usageError = (error: string): MaintenanceParseResult => ({ ok: false, error });

function isReason(value: string): value is MaintenanceReason {
  return (MAINTENANCE_REASONS as readonly string[]).includes(value);
}

type CommandName = Exclude<MaintenanceCommand['kind'], 'help'>;

/** Options each command accepts besides the global `--operator` (anything else is a usage error). */
const ALLOWED_OPTIONS: Record<CommandName, readonly string[]> = {
  announce: ['in', 'reason', 'json'],
  cancel: ['json'],
  status: ['json'],
  history: ['limit', 'json'],
};

/** `argv` without `node script` → a command, or a usage error message. Never throws. */
export function parseMaintenanceArgs(argv: readonly string[]): MaintenanceParseResult {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...argv],
      allowPositionals: true,
      strict: true,
      options: {
        in: { type: 'string' },
        reason: { type: 'string' },
        limit: { type: 'string' },
        json: { type: 'boolean' },
        operator: { type: 'string' },
        help: { type: 'boolean', short: 'h' },
      },
    });
  } catch (error) {
    return usageError(terminalSafe(error instanceof Error ? error.message : String(error)));
  }
  const { values, positionals } = parsed;

  let operator = 'cli';
  if (values.operator !== undefined) {
    if (!OPERATOR_PATTERN.test(values.operator)) {
      return usageError('--operator must be 1-32 characters of A-Z, a-z, 0-9, ".", "_" or "-"');
    }
    operator = `cli:${values.operator}`;
  }
  if (values.help === true) return { ok: true, command: { kind: 'help' } };

  const [name, ...rest] = positionals;
  if (name === undefined) return usageError('missing command');
  if (name === 'help') return { ok: true, command: { kind: 'help' } };
  if (!Object.hasOwn(ALLOWED_OPTIONS, name)) {
    return usageError(`unknown command: ${terminalSafe(name)}`);
  }
  const kind = name as CommandName;
  const allowed = ALLOWED_OPTIONS[kind];
  for (const option of Object.keys(values)) {
    if (option !== 'operator' && !allowed.includes(option)) {
      return usageError(`${kind} does not accept --${option}`);
    }
  }
  if (rest.length > 0) return usageError(`${kind} takes no arguments`);
  const json = values.json === true;

  switch (kind) {
    case 'announce': {
      if (values.in === undefined) return usageError('announce needs --in <duration>');
      const inS = parseDuration(values.in);
      if (inS === null) {
        return usageError('--in must be a duration like 45s, 10m, 1h30m or a number of seconds');
      }
      if (inS < MAINTENANCE_LIMITS.minLeadS || inS > MAINTENANCE_LIMITS.maxLeadS) {
        return usageError(
          `--in must be between ${formatDuration(MAINTENANCE_LIMITS.minLeadS)} and ${formatDuration(MAINTENANCE_LIMITS.maxLeadS)}`,
        );
      }
      let reason: MaintenanceReason | null = null;
      if (values.reason !== undefined) {
        if (!isReason(values.reason)) {
          return usageError(`--reason must be one of ${MAINTENANCE_REASONS.join(', ')}`);
        }
        reason = values.reason;
      }
      return { ok: true, command: { kind, inS, reason, operator, json } };
    }
    case 'cancel':
      return { ok: true, command: { kind, operator, json } };
    case 'status':
      return { ok: true, command: { kind, json } };
    case 'history': {
      let limit = DEFAULT_HISTORY_LIMIT;
      if (values.limit !== undefined) {
        const value = parseIntInRange(values.limit, 1, MAINTENANCE_LIST_MAX_LIMIT);
        if (value === null) {
          return usageError(`--limit must be an integer 1-${MAINTENANCE_LIST_MAX_LIMIT}`);
        }
        limit = value;
      }
      return { ok: true, command: { kind, limit, json } };
    }
  }
}

// --- formatting -----------------------------------------------------------------------------

const shortId = (id: string) => terminalSafe(id.slice(0, 8));
const reasonText = (reason: string | null) => (reason === null ? 'none' : terminalSafe(reason));
const isoOrNull = (date: Date | null) => (date === null ? null : date.toISOString());

/** The JSON form of a window (ISO timestamps, derived status). */
export function windowToJson(window: MaintenanceWindowRecord): Record<string, unknown> {
  return {
    id: window.id,
    shutdownAt: window.shutdownAt.toISOString(),
    reason: window.reason,
    announcedAt: window.announcedAt.toISOString(),
    announcedBy: window.announcedBy,
    cancelledAt: isoOrNull(window.cancelledAt),
    cancelledBy: window.cancelledBy,
    completedAt: isoOrNull(window.completedAt),
    status: maintenanceWindowStatus(window),
  };
}

/** `status` line of the open window at `nowMs`. */
export function formatOpenWindow(
  window: MaintenanceWindowRecord,
  nowMs: number,
  timeZone?: string,
): string {
  const remainingMs = window.shutdownAt.getTime() - nowMs;
  const timing =
    remainingMs > 0
      ? `in ${formatDuration(Math.ceil(remainingMs / 1000))}`
      : `closed since ${isoSecond(window.shutdownAt)}`;
  return (
    `open ${shortId(window.id)}: shutdown at ${isoSecond(window.shutdownAt)} ` +
    `(${localTime(window.shutdownAt, timeZone)}), ${timing}, reason ${reasonText(window.reason)}, ` +
    `announced by ${terminalSafe(window.announcedBy)} at ${isoSecond(window.announcedAt)}\n`
  );
}

/** `history` table, newest first. */
export function formatHistory(windows: readonly MaintenanceWindowRecord[]): string {
  if (windows.length === 0) return 'no maintenance windows\n';
  const header = ['ID', 'STATUS', 'SHUTDOWN_AT', 'REASON', 'ANNOUNCED_BY', 'ENDED_AT'];
  const rows = windows.map((window) => [
    shortId(window.id),
    maintenanceWindowStatus(window),
    isoSecond(window.shutdownAt),
    window.reason === null ? '-' : terminalSafe(window.reason),
    terminalSafe(window.announcedBy),
    window.cancelledAt !== null
      ? `${isoSecond(window.cancelledAt)} (${terminalSafe(window.cancelledBy ?? '-')})`
      : window.completedAt !== null
        ? isoSecond(window.completedAt)
        : '-',
  ]);
  const widths = header.map((title, column) =>
    Math.max(title.length, ...rows.map((row) => Array.from(row[column] ?? '').length)),
  );
  const line = (cells: readonly string[]) =>
    cells
      .map((cell, column) =>
        column === cells.length - 1
          ? cell
          : cell + ' '.repeat((widths[column] ?? 0) - Array.from(cell).length),
      )
      .join('  ')
      .trimEnd();
  return [line(header), ...rows.map(line)].join('\n') + '\n';
}

// --- commands -------------------------------------------------------------------------------

async function execute(command: MaintenanceCommand, deps: MaintenanceCliDeps): Promise<number> {
  const { repository, out, err, timeZone } = deps;
  switch (command.kind) {
    case 'help':
      out(MAINTENANCE_USAGE);
      return EXIT_OK;

    case 'announce': {
      const nowMs = deps.now();
      // Whole seconds: the shutdown time the operator reads back is exactly `now + --in`.
      const shutdownAt = new Date((Math.floor(nowMs / 1000) + command.inS) * 1000);
      const result = await repository.announce(
        { shutdownAt, reason: command.reason, announcedBy: command.operator },
        new Date(nowMs),
      );
      if (!result.ok) {
        err(
          `error: a maintenance window is already open (${shortId(result.window.id)}, shutdown at ` +
            `${isoSecond(result.window.shutdownAt)}); cancel it first\n`,
        );
        return EXIT_ERROR;
      }
      const { window } = result;
      if (command.json) {
        out(terminalSafeJson(windowToJson(window)) + '\n');
        return EXIT_OK;
      }
      out(
        `announced ${shortId(window.id)}: shutdown at ${isoSecond(window.shutdownAt)} ` +
          `(${localTime(window.shutdownAt, timeZone)}, in ${formatDuration(command.inS)}), ` +
          `reason ${reasonText(window.reason)}\n` +
          'The server picks it up within MAINTENANCE_POLL_INTERVAL_S (default 5 s).\n',
      );
      return EXIT_OK;
    }

    case 'cancel': {
      const window = await repository.cancel(command.operator, new Date(deps.now()));
      if (window === null) {
        err('error: no open maintenance window\n');
        return EXIT_ERROR;
      }
      if (command.json) {
        out(terminalSafeJson(windowToJson(window)) + '\n');
        return EXIT_OK;
      }
      out(`cancelled ${shortId(window.id)} (shutdown was at ${isoSecond(window.shutdownAt)})\n`);
      return EXIT_OK;
    }

    case 'status': {
      const nowMs = deps.now();
      const window = await repository.open();
      if (command.json) {
        if (window === null) {
          out('null\n');
          return EXIT_OK;
        }
        const remainingMs = Math.max(0, window.shutdownAt.getTime() - nowMs);
        out(
          terminalSafeJson({
            ...windowToJson(window),
            remainingMs,
            closed: nowMs >= window.shutdownAt.getTime(),
          }) + '\n',
        );
        return EXIT_OK;
      }
      out(
        window === null
          ? 'no open maintenance window\n'
          : formatOpenWindow(window, nowMs, timeZone),
      );
      return EXIT_OK;
    }

    case 'history': {
      const windows = await repository.list(command.limit);
      if (command.json) {
        out(terminalSafeJson(windows.map(windowToJson)) + '\n');
        return EXIT_OK;
      }
      out(formatHistory(windows));
      return EXIT_OK;
    }
  }
}

/** Runs one command; never throws (database errors → message on `err`, EXIT_ERROR). */
export async function runMaintenanceCommand(
  command: MaintenanceCommand,
  deps: MaintenanceCliDeps,
): Promise<number> {
  try {
    return await execute(command, deps);
  } catch (error) {
    deps.err(`error: ${safeErrorMessage(error)}\n`);
    return EXIT_ERROR;
  }
}

/** Parses and runs `argv` (usage errors print the usage and return 2). */
export async function runMaintenanceCli(
  argv: readonly string[],
  deps: MaintenanceCliDeps,
): Promise<number> {
  const parsed = parseMaintenanceArgs(argv);
  if (!parsed.ok) {
    deps.err(`maintenance: ${parsed.error}\n\n${MAINTENANCE_USAGE}`);
    return EXIT_USAGE;
  }
  return runMaintenanceCommand(parsed.command, deps);
}
