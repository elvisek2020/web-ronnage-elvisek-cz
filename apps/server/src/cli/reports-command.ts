/**
 * The bug report CLI without I/O wiring (P1, ADR 0019, docs/milestones/P1.md §4.5): argument
 * parsing, the five commands and the output format. `reports.ts` binds it to PostgreSQL and the
 * process streams; tests bind it to a memory repository.
 *
 * Everything printed that came from a player (description, client errors, user agent, zone…) is
 * stripped of terminal control characters first, so a report cannot inject escape sequences into
 * the operator's terminal.
 */
import { parseArgs } from 'node:util';
import { bugReportViewPath, type BugReportView } from '@ronnage/protocol';
import {
  BUG_REPORT_STATUSES,
  type BugReportRecord,
  type BugReportRepository,
  type BugReportStatus,
} from '../bug-reports/types';
import { BUG_REPORT_LIST_MAX_LIMIT, normalizeReference } from '../persistence/bug-reports';

export const EXIT_OK = 0;
export const EXIT_ERROR = 1;
export const EXIT_USAGE = 2;

/** Default retention of `purge` when neither `--days` nor BUG_REPORT_RETENTION_DAYS is given. */
export const DEFAULT_PURGE_DAYS = 90;
/** Bounds of `purge --days` and BUG_REPORT_RETENTION_DAYS in the CLI (1 day – 10 years). */
export const PURGE_DAYS_MIN = 1;
export const PURGE_DAYS_MAX = 3650;
export const DEFAULT_LIST_LIMIT = 20;
/** Description preview in `list` (code points). */
export const LIST_DESCRIPTION_PREVIEW = 60;

const DAY_MS = 24 * 3600 * 1000;

export const REPORTS_USAGE = `Usage: reports <command> [options]

Commands:
  list   [--status new|seen|resolved|all] [--limit N] [--json]   newest first (default: new, 20)
  show   <ref> [--json]                 one report incl. client errors (ref = id prefix, 8+ chars)
  mark   <ref> <new|seen|resolved>      change the status
  stats  [--json]                       counts per status, oldest and newest report
  purge  [--days N]                     delete reports older than N days
                                        (default BUG_REPORT_RETENTION_DAYS or ${DEFAULT_PURGE_DAYS})

Environment: DATABASE_URL (default postgres://ronnage:ronnage@localhost:5432/ronnage).
Exit codes: 0 ok, 1 error (not found, ambiguous, database), 2 usage.
`;

export interface ReportsCliDeps {
  readonly reports: BugReportRepository;
  /** Oldest and newest `created_at` (not part of BugReportRepository; the CLI queries it itself). */
  readonly createdAtRange: () => Promise<{ oldest: Date | null; newest: Date | null }>;
  /** Wall clock in epoch ms. */
  readonly now: () => number;
  /** BUG_REPORT_RETENTION_DAYS when set (already validated), the default of `purge`. */
  readonly retentionDays?: number;
  readonly out: (text: string) => void;
  readonly err: (text: string) => void;
}

type ListStatus = BugReportStatus | 'all';

export type ReportsCommand =
  | { readonly kind: 'help' }
  | {
      readonly kind: 'list';
      readonly status: ListStatus;
      readonly limit: number;
      readonly json: boolean;
    }
  | { readonly kind: 'show'; readonly reference: string; readonly json: boolean }
  | { readonly kind: 'mark'; readonly reference: string; readonly status: BugReportStatus }
  | { readonly kind: 'stats'; readonly json: boolean }
  | { readonly kind: 'purge'; readonly days: number | null };

export type ParseResult =
  | { readonly ok: true; readonly command: ReportsCommand }
  | { readonly ok: false; readonly error: string };

const usageError = (error: string): ParseResult => ({ ok: false, error });

function isStatus(value: string): value is BugReportStatus {
  return (BUG_REPORT_STATUSES as readonly string[]).includes(value);
}

/** Strict positive integer in [min, max] from a CLI string, else null. */
export function parseIntInRange(value: string, min: number, max: number): number | null {
  if (!/^\d{1,9}$/.test(value)) return null;
  const parsed = Number(value);
  return parsed >= min && parsed <= max ? parsed : null;
}

/** Options each command accepts (anything else is a usage error). */
const ALLOWED_OPTIONS: Record<Exclude<ReportsCommand['kind'], 'help'>, readonly string[]> = {
  list: ['status', 'limit', 'json'],
  show: ['json'],
  mark: [],
  stats: ['json'],
  purge: ['days'],
};

/** `argv` without `node script` → a command, or a usage error message. Never throws. */
export function parseReportsArgs(argv: readonly string[]): ParseResult {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...argv],
      allowPositionals: true,
      strict: true,
      options: {
        status: { type: 'string' },
        limit: { type: 'string' },
        days: { type: 'string' },
        json: { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
      },
    });
  } catch (error) {
    return usageError(error instanceof Error ? error.message : String(error));
  }
  const { values, positionals } = parsed;
  if (values.help === true) return { ok: true, command: { kind: 'help' } };
  const [name, ...rest] = positionals;
  if (name === undefined) return usageError('missing command');
  if (name === 'help') return { ok: true, command: { kind: 'help' } };
  if (!Object.hasOwn(ALLOWED_OPTIONS, name)) return usageError(`unknown command: ${name}`);
  const kind = name as keyof typeof ALLOWED_OPTIONS;
  const allowed = ALLOWED_OPTIONS[kind];
  for (const option of Object.keys(values)) {
    if (!allowed.includes(option)) return usageError(`${kind} does not accept --${option}`);
  }
  const json = values.json === true;

  switch (kind) {
    case 'list': {
      if (rest.length > 0) return usageError('list takes no arguments');
      const status = values.status ?? 'new';
      if (status !== 'all' && !isStatus(status)) {
        return usageError(`--status must be one of ${BUG_REPORT_STATUSES.join(', ')} or all`);
      }
      let limit = DEFAULT_LIST_LIMIT;
      if (values.limit !== undefined) {
        const value = parseIntInRange(values.limit, 1, BUG_REPORT_LIST_MAX_LIMIT);
        if (value === null) {
          return usageError(`--limit must be an integer 1-${BUG_REPORT_LIST_MAX_LIMIT}`);
        }
        limit = value;
      }
      return { ok: true, command: { kind, status, limit, json } };
    }
    case 'show': {
      if (rest.length !== 1) return usageError('show needs exactly one <ref>');
      const reference = normalizeReference(rest[0] ?? '');
      if (reference === null) return usageError('<ref> must be 8-36 hex characters of the id');
      return { ok: true, command: { kind, reference, json } };
    }
    case 'mark': {
      if (rest.length !== 2) return usageError('mark needs <ref> and <new|seen|resolved>');
      const reference = normalizeReference(rest[0] ?? '');
      if (reference === null) return usageError('<ref> must be 8-36 hex characters of the id');
      const status = rest[1] ?? '';
      if (!isStatus(status)) {
        return usageError(`status must be one of ${BUG_REPORT_STATUSES.join(', ')}`);
      }
      return { ok: true, command: { kind, reference, status } };
    }
    case 'stats':
      if (rest.length > 0) return usageError('stats takes no arguments');
      return { ok: true, command: { kind, json } };
    case 'purge': {
      if (rest.length > 0) return usageError('purge takes no arguments');
      if (values.days === undefined) return { ok: true, command: { kind, days: null } };
      const days = parseIntInRange(values.days, PURGE_DAYS_MIN, PURGE_DAYS_MAX);
      if (days === null) {
        return usageError(`--days must be an integer ${PURGE_DAYS_MIN}-${PURGE_DAYS_MAX}`);
      }
      return { ok: true, command: { kind, days } };
    }
  }
}

/**
 * BUG_REPORT_RETENTION_DAYS from the environment: undefined when unset or empty, a number when
 * valid, an Error otherwise (the CLI then exits with a usage error).
 */
export function retentionDaysFromEnv(value: string | undefined): number | undefined | Error {
  if (value === undefined || value.trim() === '') return undefined;
  const days = parseIntInRange(value.trim(), PURGE_DAYS_MIN, PURGE_DAYS_MAX);
  if (days === null) {
    return new Error(
      `BUG_REPORT_RETENTION_DAYS must be an integer ${PURGE_DAYS_MIN}-${PURGE_DAYS_MAX}`,
    );
  }
  return days;
}

// --- formatting -----------------------------------------------------------------------------

/** C0 controls except tab/newline, DEL, C1 controls, bidi overrides and line/paragraph separators. */
const CONTROL_CHARACTERS =
  // eslint-disable-next-line no-control-regex -- matching control characters is the point
  /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\u2028\u2029]/g;

/** Makes player-supplied text safe for a terminal (keeps `\n` only when `multiline`). */
export function terminalSafe(value: string, multiline = false): string {
  const cleaned = value.replace(/\r\n?/g, '\n').replace(CONTROL_CHARACTERS, '\uFFFD');
  return multiline ? cleaned.replace(/\t/g, '  ') : cleaned.replace(/[\n\t]+/g, ' ');
}

/** JSON with every non-ASCII control and separator escaped (JSON.stringify keeps C1 raw). */
export function terminalSafeJson(value: unknown): string {
  return JSON.stringify(value, null, 2).replace(
    /[\u007f-\u009f\u202a-\u202e\u2066-\u2069\u2028\u2029]/g,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
}

/** `2026-12-21T10:15Z` (UTC, minute precision). */
export function isoMinute(date: Date): string {
  return `${date.toISOString().slice(0, 16)}Z`;
}

/** First `max` code points, newlines → space, `…` when cut. */
export function preview(text: string, max = LIST_DESCRIPTION_PREVIEW): string {
  const flat = terminalSafe(text).replace(/\s+/g, ' ').trim();
  const points = Array.from(flat);
  return points.length <= max ? flat : `${points.slice(0, max).join('')}…`;
}

const dash = (value: string | number | null | undefined): string =>
  value === null || value === undefined || value === '' ? '-' : terminalSafe(String(value));

function table(header: readonly string[], rows: readonly (readonly string[])[]): string {
  const widths = header.map((title, column) =>
    Math.max(Array.from(title).length, ...rows.map((row) => Array.from(row[column] ?? '').length)),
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

/** `list` output: one line per report. */
export function formatList(records: readonly BugReportRecord[]): string {
  return table(
    ['REF', 'CREATED', 'STATUS', 'CATEGORY', 'CLIENT', 'ZONE', 'DESCRIPTION'],
    records.map((record) => [
      record.id.slice(0, 8),
      isoMinute(record.createdAt),
      record.status,
      dash(record.category),
      dash(record.clientVersion),
      dash(record.zoneId),
      preview(record.description),
    ]),
  );
}

/** JSON shape of a record (ISO dates). */
export function recordToJson(record: BugReportRecord): Record<string, unknown> {
  return {
    ...record,
    createdAt: record.createdAt.toISOString(),
    statusChangedAt: record.statusChangedAt?.toISOString() ?? null,
  };
}

/**
 * ISO time of a client-supplied epoch ms, or `?` when it is not a valid `Date` (rows stored before
 * the schema bounded `atMs`, or edited by hand): one odd entry must not hide the whole report.
 */
function isoOrUnknown(atMs: unknown): string {
  if (typeof atMs !== 'number') return '?';
  const date = new Date(atMs);
  return Number.isFinite(date.getTime()) ? date.toISOString() : '?';
}
const positionOf = ({ posX, posZ }: BugReportRecord) =>
  posX === null || posZ === null ? null : { x: posX, z: posZ };

/** What the player saw, for reading; `bugReportViewPath` is for looking. */
function viewLines({ camera, tide, ...view }: BugReportView): string[] {
  const sea = tide ? `, sea ${tide.share}${tide.rising ? ' rising' : ''}` : '';
  return [
    `camera  look ${camera.look}°, tilt ${camera.tilt}°, distance ${camera.dist} m`,
    `figure  heading ${view.heading}°, floor ${view.floorM} m`,
    `world   time ${view.time}, ${view.weather}${sea}`,
    `client  quality ${view.quality}, ${view.touch ? 'touch' : 'mouse'}, windows ${view.windows.join(', ') || '-'}, target ${view.target ?? '-'}`,
  ];
}

/** `show` output: header fields, the description and the client errors. */
export function formatReport(record: BugReportRecord): string {
  const at = positionOf(record);
  const position = at ? `x ${at.x.toFixed(1)}, z ${at.z.toFixed(1)}` : '-';
  const viewport =
    record.viewportWidth === null || record.viewportHeight === null
      ? '-'
      : `${record.viewportWidth}×${record.viewportHeight}`;
  const fields: [string, string][] = [
    ['id', record.id],
    ['status', record.status],
    ['created', record.createdAt.toISOString()],
    ['status changed', record.statusChangedAt?.toISOString() ?? '-'],
    ['version', String(record.version)],
    ['category', dash(record.category)],
    ['account', record.accountId],
    ['character', dash(record.characterId)],
    ['level, class', `${dash(record.characterLevel)}, ${dash(record.characterClass)}`],
    ['client version', dash(record.clientVersion)],
    ['server version', dash(record.serverVersion)],
    ['zone', dash(record.zoneId)],
    ['position', position],
    ['viewport', viewport],
    ['user agent', dash(record.userAgent)],
  ];
  const width = Math.max(...fields.map(([label]) => label.length));
  const lines = fields.map(([label, value]) => `${label.padEnd(width)}  ${value}`);
  lines.push('', 'description:');
  for (const line of terminalSafe(record.description, true).split('\n')) lines.push(`  ${line}`);
  if (record.view !== null) {
    const path = bugReportViewPath(positionOf(record), record.view, record.characterClass);
    lines.push('', 'view:', ...viewLines(record.view).map((line) => `  ${terminalSafe(line)}`));
    // The address part behind the server the game runs on; the picture has no other players in it.
    lines.push(`  open    ${dash(path)}`);
  }
  if (record.performance !== null) {
    lines.push('', 'performance:');
    for (const line of terminalSafe(record.performance, true).split('\n')) lines.push(`  ${line}`);
  }
  lines.push('', `client errors (${record.clientErrors.length}):`);
  if (record.clientErrors.length === 0) lines.push('  -');
  for (const entry of record.clientErrors) {
    const at = isoOrUnknown(entry.atMs);
    const source = entry.source ? ` @ ${terminalSafe(entry.source)}` : '';
    lines.push(`  ${at} [${terminalSafe(entry.kind)}] ${terminalSafe(entry.message)}${source}`);
  }
  return lines.join('\n') + '\n';
}

// --- commands -------------------------------------------------------------------------------

type Found =
  | { readonly ok: true; readonly record: BugReportRecord }
  | { readonly ok: false; readonly code: number };

async function findOne(deps: ReportsCliDeps, reference: string): Promise<Found> {
  const matches = await deps.reports.findByReference(reference);
  const [first] = matches;
  if (!first) {
    deps.err(`No bug report matches ${reference}.\n`);
    return { ok: false, code: EXIT_ERROR };
  }
  if (matches.length > 1) {
    deps.err(`Reference ${reference} is ambiguous: give more characters of the id.\n`);
    return { ok: false, code: EXIT_ERROR };
  }
  return { ok: true, record: first };
}

async function execute(command: ReportsCommand, deps: ReportsCliDeps): Promise<number> {
  switch (command.kind) {
    case 'help':
      deps.out(REPORTS_USAGE);
      return EXIT_OK;

    case 'list': {
      const records = await deps.reports.list({
        ...(command.status === 'all' ? {} : { status: command.status }),
        limit: command.limit,
      });
      if (command.json) {
        deps.out(terminalSafeJson({ reports: records.map(recordToJson) }) + '\n');
      } else if (records.length === 0) {
        deps.out(`No bug reports (status ${command.status}).\n`);
      } else {
        deps.out(formatList(records));
      }
      return EXIT_OK;
    }

    case 'show': {
      const found = await findOne(deps, command.reference);
      if (!found.ok) return found.code;
      deps.out(
        command.json
          ? terminalSafeJson(recordToJson(found.record)) + '\n'
          : formatReport(found.record),
      );
      return EXIT_OK;
    }

    case 'mark': {
      const found = await findOne(deps, command.reference);
      if (!found.ok) return found.code;
      const { record } = found;
      const ref = record.id.slice(0, 8);
      if (record.status === command.status) {
        deps.out(`Bug report ${ref} is already ${command.status}.\n`);
        return EXIT_OK;
      }
      const updated = await deps.reports.setStatus(
        record.id,
        command.status,
        record.version,
        new Date(deps.now()),
      );
      if (!updated) {
        deps.err(`Bug report ${ref} changed meanwhile (or was deleted); try again.\n`);
        return EXIT_ERROR;
      }
      deps.out(`Bug report ${ref}: ${record.status} -> ${command.status}.\n`);
      return EXIT_OK;
    }

    case 'stats': {
      const [counts, range] = await Promise.all([
        deps.reports.countByStatus(),
        deps.createdAtRange(),
      ]);
      const total = BUG_REPORT_STATUSES.reduce((sum, status) => sum + counts[status], 0);
      if (command.json) {
        deps.out(
          terminalSafeJson({
            counts,
            total,
            oldest: range.oldest?.toISOString() ?? null,
            newest: range.newest?.toISOString() ?? null,
          }) + '\n',
        );
        return EXIT_OK;
      }
      const lines = BUG_REPORT_STATUSES.map((status) => `${status.padEnd(8)}  ${counts[status]}`);
      lines.push(`${'total'.padEnd(8)}  ${total}`);
      lines.push(`${'oldest'.padEnd(8)}  ${range.oldest ? isoMinute(range.oldest) : '-'}`);
      lines.push(`${'newest'.padEnd(8)}  ${range.newest ? isoMinute(range.newest) : '-'}`);
      deps.out(lines.join('\n') + '\n');
      return EXIT_OK;
    }

    case 'purge': {
      const days = command.days ?? deps.retentionDays ?? DEFAULT_PURGE_DAYS;
      const before = new Date(deps.now() - days * DAY_MS);
      const deleted = await deps.reports.deleteOlderThan(before);
      deps.out(
        `Deleted ${deleted} bug report(s) older than ${days} days (created before ${before.toISOString()}).\n`,
      );
      return EXIT_OK;
    }
  }
}

/**
 * Runs an already parsed command. Repository errors print `error: <message>` (never the
 * connection string) and return 1; never throws.
 */
export async function runReportsCommand(
  command: ReportsCommand,
  deps: ReportsCliDeps,
): Promise<number> {
  try {
    return await execute(command, deps);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    deps.err(`error: ${terminalSafe(message)}\n`);
    return EXIT_ERROR;
  }
}

/** Parses and runs `argv` (usage errors print the usage and return 2). */
export async function runReportsCli(
  argv: readonly string[],
  deps: ReportsCliDeps,
): Promise<number> {
  const parsed = parseReportsArgs(argv);
  if (!parsed.ok) {
    deps.err(`reports: ${parsed.error}\n\n${REPORTS_USAGE}`);
    return EXIT_USAGE;
  }
  return runReportsCommand(parsed.command, deps);
}
