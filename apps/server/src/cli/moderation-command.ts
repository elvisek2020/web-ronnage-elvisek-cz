/**
 * The moderation CLI without I/O wiring (M4.7, ADR 0024 §7, docs/milestones/M4.7.md §8): argument
 * parsing, the commands and the output format. `moderation.ts` binds it to PostgreSQL and the
 * process streams; tests bind it to a fake repository.
 *
 * Rules: output goes only through the injected `out`/`err`; everything that came from a player
 * (names, notes, chat context, audit params) is made terminal-safe first; e-mail addresses are
 * never printed (an `email:` target is reported as "the given e-mail address"); every mutating
 * command appends a `source: 'cli'` audit row (in the repository transaction where the contract
 * allows it); database errors are printed without their query parameters.
 */
import { parseArgs } from 'node:util';
import { ACCOUNT_ROLES, CharacterNameRefSchema } from '@ronnage/protocol';
import { loggableError } from '../logger';
import {
  PERMANENT_BAN_UNTIL,
  PLAYER_REPORT_STATUSES,
  type AccountRole,
  type AuditEntryInput,
  type AuditRecord,
  type ModerationActor,
  type ModerationAdminRepository,
  type ModerationStatus,
  type ModerationTargetRef,
  type PlayerReportRecord,
  type PlayerReportStatus,
  type ResolvedTarget,
  type SanctionRecord,
} from '../moderation/types';
import { BUG_REPORT_LIST_MAX_LIMIT, normalizeReference } from '../persistence/bug-reports';
import { isUuid } from '../persistence/pg-errors';
import {
  EXIT_ERROR,
  EXIT_OK,
  EXIT_USAGE,
  isoMinute,
  parseIntInRange,
  preview,
  terminalSafe,
  terminalSafeJson,
} from './reports-command';

export { EXIT_ERROR, EXIT_OK, EXIT_USAGE, terminalSafe } from './reports-command';

export const DEFAULT_REPORT_LIST_LIMIT = 20;
export const DEFAULT_AUDIT_LIMIT = 50;
/** Upper bound of `--limit` (same as the repositories' clamp). */
export const LIST_MAX_LIMIT = BUG_REPORT_LIST_MAX_LIMIT;
/** `mute --minutes` bounds: 1 minute – 1 year. */
export const MUTE_MINUTES_MAX = 525_600;
/** `ban --days` bounds: 1 day – 10 years. */
export const BAN_DAYS_MAX = 3650;
/** Longest `--reason` / `--note` in code points. */
export const MAX_TEXT_CODE_POINTS = 200;
/** Note preview in `reports list` (code points). */
export const LIST_NOTE_PREVIEW = 60;

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 3600 * 1000;
const RESOLVED_STATUSES = ['actioned', 'dismissed'] as const;
type ResolvedStatus = (typeof RESOLVED_STATUSES)[number];
const OPERATOR_PATTERN = /^[A-Za-z0-9._-]{1,32}$/;
const EMAIL_MAX_LENGTH = 254;
/** Controls and bidi overrides are refused in operator texts (they end up in the audit). */
// eslint-disable-next-line no-control-regex -- matching control characters is the point
const FORBIDDEN_TEXT = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\u2028\u2029]/;

export const MODERATION_USAGE = `Usage: moderation <command> [options]

Commands:
  reports list [--status new|actioned|dismissed|all] [--limit N] [--json]
                                    player reports, newest first (default: new, ${DEFAULT_REPORT_LIST_LIMIT})
  reports show <ref> [--json]       one report incl. chat context (ref = id prefix, 8+ chars)
  reports resolve <ref> <actioned|dismissed> [--note <text>]
  mute <target> (--minutes <1-${MUTE_MINUTES_MAX}> | --permanent) [--reason <text>]
  unmute <target>
  ban <target> (--days <1-${BAN_DAYS_MAX}> | --permanent) [--reason <text>]
                                    also revokes every session of the account; keeps the
                                    role (a banned gm/admin loses GM commands at once)
  unban <target>
  role <target> <player|gm|admin>
  sanctions <target> [--json]       role, ban, mute and the sanction history
  audit [--limit N] [--target <target>] [--json]
                                    GM and operator audit, newest first (default ${DEFAULT_AUDIT_LIMIT})

<target>: <character name> | email:<address> | account:<uuid>
Global option: --operator <label>  recorded in the audit as cli:<label> (default: cli)

Live effect: login and refresh are refused at once after a ban; connected players notice bans,
mutes and role changes within MODERATION_POLL_INTERVAL_S (default 15 s).
Environment: DATABASE_URL (default postgres://ronnage:ronnage@localhost:5432/ronnage).
Exit codes: 0 ok, 1 error (not found, ambiguous, conflict, database), 2 usage.
`;

export interface ModerationCliDeps {
  readonly repo: ModerationAdminRepository;
  /** Wall clock in epoch ms. */
  readonly now: () => number;
  readonly out: (text: string) => void;
  readonly err: (text: string) => void;
}

type ListStatus = PlayerReportStatus | 'all';

export type ModerationCommand =
  | { readonly kind: 'help' }
  | {
      readonly kind: 'reports_list';
      readonly status: ListStatus;
      readonly limit: number;
      readonly json: boolean;
    }
  | { readonly kind: 'reports_show'; readonly reference: string; readonly json: boolean }
  | {
      readonly kind: 'reports_resolve';
      readonly reference: string;
      readonly status: ResolvedStatus;
      readonly note: string | null;
    }
  | {
      readonly kind: 'mute';
      readonly target: ModerationTargetRef;
      /** null = permanent (until `unmute`). */
      readonly minutes: number | null;
      readonly reason: string | null;
    }
  | { readonly kind: 'unmute'; readonly target: ModerationTargetRef }
  | {
      readonly kind: 'ban';
      readonly target: ModerationTargetRef;
      /** null = permanent. */
      readonly days: number | null;
      readonly reason: string | null;
    }
  | { readonly kind: 'unban'; readonly target: ModerationTargetRef }
  | { readonly kind: 'role'; readonly target: ModerationTargetRef; readonly role: AccountRole }
  | { readonly kind: 'sanctions'; readonly target: ModerationTargetRef; readonly json: boolean }
  | {
      readonly kind: 'audit';
      readonly limit: number;
      readonly target: ModerationTargetRef | null;
      readonly json: boolean;
    };

export interface ParsedModerationArgs {
  readonly command: ModerationCommand;
  /** Audit actor label: `cli` or `cli:<operator>`. */
  readonly actorLabel: string;
}

export type ModerationParseResult =
  ({ readonly ok: true } & ParsedModerationArgs) | { readonly ok: false; readonly error: string };

const usageError = (error: string): ModerationParseResult => ({ ok: false, error });

type CommandName = Exclude<ModerationCommand['kind'], 'help'>;

/** Options each command accepts besides `--operator` (anything else is a usage error). */
const ALLOWED_OPTIONS: Record<CommandName, readonly string[]> = {
  reports_list: ['status', 'limit', 'json'],
  reports_show: ['json'],
  reports_resolve: ['note'],
  mute: ['minutes', 'permanent', 'reason'],
  unmute: [],
  ban: ['days', 'permanent', 'reason'],
  unban: [],
  role: [],
  sanctions: ['json'],
  audit: ['limit', 'target', 'json'],
};

const TOP_LEVEL = ['mute', 'unmute', 'ban', 'unban', 'role', 'sanctions', 'audit'] as const;
const REPORT_SUBCOMMANDS = ['list', 'show', 'resolve'] as const;

/**
 * `<target>` → a reference, or a usage error message. The message never repeats an e-mail
 * address.
 */
export function parseTarget(raw: string): ModerationTargetRef | string {
  const value = raw.trim();
  if (value.toLowerCase().startsWith('email:')) {
    const email = value.slice('email:'.length).trim();
    const valid =
      email.length >= 3 &&
      email.length <= EMAIL_MAX_LENGTH &&
      /^[^\s@]+@[^\s@]+$/u.test(email) &&
      !FORBIDDEN_TEXT.test(email);
    return valid ? { kind: 'email', email: email.toLowerCase() } : 'invalid e-mail target';
  }
  if (value.toLowerCase().startsWith('account:')) {
    const accountId = value.slice('account:'.length).trim().toLowerCase();
    return isUuid(accountId) ? { kind: 'account', accountId } : 'account:<uuid> needs a full uuid';
  }
  const name = CharacterNameRefSchema.safeParse(value.normalize('NFC'));
  return name.success
    ? { kind: 'character', name: name.data }
    : 'target must be a character name (letters only, 1-32), email:<address> or account:<uuid>';
}

/** `--reason` / `--note`: trimmed NFC text, empty → null, controls and over-long texts refused. */
export function parseOperatorText(raw: string | undefined, option: string): string | null | Error {
  if (raw === undefined) return null;
  const value = raw.normalize('NFC').trim();
  if (value === '') return null;
  if (FORBIDDEN_TEXT.test(value))
    return new Error(`--${option} must not contain control characters`);
  if (Array.from(value).length > MAX_TEXT_CODE_POINTS) {
    return new Error(`--${option} is longer than ${MAX_TEXT_CODE_POINTS} characters`);
  }
  return value;
}

function isOneOf<T extends string>(values: readonly T[], value: string): value is T {
  return (values as readonly string[]).includes(value);
}

/** `argv` without `node script` → a command, or a usage error message. Never throws. */
export function parseModerationArgs(argv: readonly string[]): ModerationParseResult {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...argv],
      allowPositionals: true,
      strict: true,
      options: {
        status: { type: 'string' },
        limit: { type: 'string' },
        json: { type: 'boolean' },
        note: { type: 'string' },
        minutes: { type: 'string' },
        reason: { type: 'string' },
        days: { type: 'string' },
        permanent: { type: 'boolean' },
        target: { type: 'string' },
        operator: { type: 'string' },
        help: { type: 'boolean', short: 'h' },
      },
    });
  } catch (error) {
    return usageError(error instanceof Error ? error.message : String(error));
  }
  const { values, positionals } = parsed;

  let actorLabel = 'cli';
  if (values.operator !== undefined) {
    if (!OPERATOR_PATTERN.test(values.operator)) {
      return usageError('--operator must be 1-32 characters of A-Z, a-z, 0-9, ".", "_" or "-"');
    }
    actorLabel = `cli:${values.operator}`;
  }
  const ok = (command: ModerationCommand): ModerationParseResult => ({
    ok: true,
    command,
    actorLabel,
  });
  if (values.help === true) return ok({ kind: 'help' });

  const [name, ...afterName] = positionals;
  if (name === undefined) return usageError('missing command');
  if (name === 'help') return ok({ kind: 'help' });

  let kind: CommandName;
  let rest: string[];
  if (name === 'reports') {
    const [sub, ...afterSub] = afterName;
    if (sub === undefined) return usageError('reports needs list, show or resolve');
    if (!isOneOf(REPORT_SUBCOMMANDS, sub)) return usageError(`unknown reports command: ${sub}`);
    kind = `reports_${sub}`;
    rest = afterSub;
  } else if (isOneOf(TOP_LEVEL, name)) {
    kind = name;
    rest = afterName;
  } else {
    return usageError(`unknown command: ${terminalSafe(name)}`);
  }
  const label = kind.replace('_', ' ');
  const allowed = ALLOWED_OPTIONS[kind];
  for (const option of Object.keys(values)) {
    if (option !== 'operator' && !allowed.includes(option)) {
      return usageError(`${label} does not accept --${option}`);
    }
  }
  const json = values.json === true;

  const limitOf = (fallback: number): number | string => {
    if (values.limit === undefined) return fallback;
    return (
      parseIntInRange(values.limit, 1, LIST_MAX_LIMIT) ??
      `--limit must be an integer 1-${LIST_MAX_LIMIT}`
    );
  };
  const targetAt = (index: number): ModerationTargetRef | string => {
    const raw = rest[index];
    return raw === undefined ? 'missing <target>' : parseTarget(raw);
  };
  const reasonOf = () => parseOperatorText(values.reason, 'reason');

  switch (kind) {
    case 'reports_list': {
      if (rest.length > 0) return usageError('reports list takes no arguments');
      const status = values.status ?? 'new';
      if (status !== 'all' && !isOneOf(PLAYER_REPORT_STATUSES, status)) {
        return usageError(`--status must be one of ${PLAYER_REPORT_STATUSES.join(', ')} or all`);
      }
      const limit = limitOf(DEFAULT_REPORT_LIST_LIMIT);
      if (typeof limit === 'string') return usageError(limit);
      return ok({ kind, status, limit, json });
    }
    case 'reports_show': {
      if (rest.length !== 1) return usageError('reports show needs exactly one <ref>');
      const reference = normalizeReference(rest[0] ?? '');
      if (reference === null) return usageError('<ref> must be 8-36 hex characters of the id');
      return ok({ kind, reference, json });
    }
    case 'reports_resolve': {
      if (rest.length !== 2)
        return usageError('reports resolve needs <ref> and <actioned|dismissed>');
      const reference = normalizeReference(rest[0] ?? '');
      if (reference === null) return usageError('<ref> must be 8-36 hex characters of the id');
      const status = rest[1] ?? '';
      if (!isOneOf(RESOLVED_STATUSES, status)) {
        return usageError('status must be actioned or dismissed');
      }
      const note = parseOperatorText(values.note, 'note');
      if (note instanceof Error) return usageError(note.message);
      return ok({ kind, reference, status, note });
    }
    case 'mute': {
      if (rest.length !== 1) return usageError('mute needs exactly one <target>');
      const target = targetAt(0);
      if (typeof target === 'string') return usageError(target);
      const permanent = values.permanent === true;
      if (permanent === (values.minutes !== undefined)) {
        return usageError('mute needs exactly one of --minutes <n> or --permanent');
      }
      let minutes: number | null = null;
      if (values.minutes !== undefined) {
        minutes = parseIntInRange(values.minutes, 1, MUTE_MINUTES_MAX);
        if (minutes === null) {
          return usageError(`--minutes must be an integer 1-${MUTE_MINUTES_MAX}`);
        }
      }
      const reason = reasonOf();
      if (reason instanceof Error) return usageError(reason.message);
      return ok({ kind, target, minutes, reason });
    }
    case 'ban': {
      if (rest.length !== 1) return usageError('ban needs exactly one <target>');
      const target = targetAt(0);
      if (typeof target === 'string') return usageError(target);
      const permanent = values.permanent === true;
      if (permanent === (values.days !== undefined)) {
        return usageError('ban needs exactly one of --days <n> or --permanent');
      }
      let days: number | null = null;
      if (values.days !== undefined) {
        days = parseIntInRange(values.days, 1, BAN_DAYS_MAX);
        if (days === null) return usageError(`--days must be an integer 1-${BAN_DAYS_MAX}`);
      }
      const reason = reasonOf();
      if (reason instanceof Error) return usageError(reason.message);
      return ok({ kind, target, days, reason });
    }
    case 'unmute':
    case 'unban':
    case 'sanctions': {
      if (rest.length !== 1) return usageError(`${label} needs exactly one <target>`);
      const target = targetAt(0);
      if (typeof target === 'string') return usageError(target);
      return kind === 'sanctions' ? ok({ kind, target, json }) : ok({ kind, target });
    }
    case 'role': {
      if (rest.length !== 2) return usageError('role needs <target> and <player|gm|admin>');
      const target = targetAt(0);
      if (typeof target === 'string') return usageError(target);
      const role = rest[1] ?? '';
      if (!isOneOf(ACCOUNT_ROLES, role)) {
        return usageError(`role must be one of ${ACCOUNT_ROLES.join(', ')}`);
      }
      return ok({ kind, target, role });
    }
    case 'audit': {
      if (rest.length > 0) return usageError('audit takes no arguments (use --target)');
      const limit = limitOf(DEFAULT_AUDIT_LIMIT);
      if (typeof limit === 'string') return usageError(limit);
      let target: ModerationTargetRef | null = null;
      if (values.target !== undefined) {
        const parsedTarget = parseTarget(values.target);
        if (typeof parsedTarget === 'string') return usageError(parsedTarget);
        target = parsedTarget;
      }
      return ok({ kind, limit, target, json });
    }
  }
}

// --- formatting -----------------------------------------------------------------------------

const dash = (value: string | number | null | undefined): string =>
  value === null || value === undefined || value === '' ? '-' : terminalSafe(String(value));

const shortAccount = (accountId: string | null): string =>
  accountId === null ? '-' : `account:${accountId.slice(0, 8)}`;

const isPermanent = (date: Date): boolean => date.getTime() >= PERMANENT_BAN_UNTIL.getTime();

/** `permanent`, an ISO minute, or `-`. */
const until = (date: Date | null | undefined, emptyLabel = '-'): string =>
  date === null || date === undefined
    ? emptyLabel
    : isPermanent(date)
      ? 'permanent'
      : isoMinute(date);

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

function fieldLines(fields: readonly (readonly [string, string])[]): string[] {
  const width = Math.max(...fields.map(([label]) => label.length));
  return fields.map(([label, value]) => `${label.padEnd(width)}  ${value}`);
}

const iso = (date: Date | null): string | null => date?.toISOString() ?? null;

export function reportToJson(record: PlayerReportRecord): Record<string, unknown> {
  return {
    ...record,
    context: record.context.map((line) => ({ ...line })),
    createdAt: record.createdAt.toISOString(),
    resolvedAt: iso(record.resolvedAt),
  };
}

export function sanctionToJson(record: SanctionRecord): Record<string, unknown> {
  return {
    ...record,
    createdAt: record.createdAt.toISOString(),
    expiresAt: iso(record.expiresAt),
    revokedAt: iso(record.revokedAt),
  };
}

export function auditToJson(record: AuditRecord): Record<string, unknown> {
  return { ...record, createdAt: record.createdAt.toISOString() };
}

/** `reports list` output. */
export function formatReportList(records: readonly PlayerReportRecord[]): string {
  return table(
    ['REF', 'CREATED', 'STATUS', 'CATEGORY', 'TARGET', 'REPORTER', 'NOTE'],
    records.map((record) => [
      record.id.slice(0, 8),
      isoMinute(record.createdAt),
      record.status,
      dash(record.category),
      dash(record.targetName),
      shortAccount(record.reporterAccountId),
      record.note === null ? '-' : preview(record.note, LIST_NOTE_PREVIEW),
    ]),
  );
}

/** ISO time of a context line, `?` for a broken value. */
function contextTime(ts: unknown): string {
  if (typeof ts !== 'number') return '?';
  const date = new Date(ts);
  return Number.isFinite(date.getTime()) ? date.toISOString() : '?';
}

/** `reports show` output: fields, the note and the chat context. */
export function formatReport(record: PlayerReportRecord): string {
  const lines = fieldLines([
    ['id', record.id],
    ['status', record.status],
    ['created', record.createdAt.toISOString()],
    ['version', String(record.version)],
    ['category', dash(record.category)],
    ['target', dash(record.targetName)],
    ['target account', record.targetAccountId],
    ['target character', dash(record.targetCharacterId)],
    ['reporter account', record.reporterAccountId],
    ['reporter character', dash(record.reporterCharacterId)],
    ['zone', dash(record.zoneId)],
    ['resolved', record.resolvedAt?.toISOString() ?? '-'],
    ['resolved by', dash(record.resolvedBy)],
    ['resolution note', dash(record.resolutionNote)],
  ]);
  lines.push('', 'note:');
  if (record.note === null) lines.push('  -');
  else for (const line of terminalSafe(record.note, true).split('\n')) lines.push(`  ${line}`);
  lines.push('', `chat context (${record.context.length}, oldest first):`);
  if (record.context.length === 0) lines.push('  -');
  for (const line of record.context) {
    const to = line.to === undefined ? '' : ` -> ${terminalSafe(String(line.to))}`;
    lines.push(
      `  ${contextTime(line.ts)} [${terminalSafe(String(line.channel))}] ${terminalSafe(String(line.from))}${to}: ${terminalSafe(String(line.text))}`,
    );
  }
  return lines.join('\n') + '\n';
}

function sanctionState(record: SanctionRecord, now: Date): string {
  if (record.revokedAt !== null) return `revoked ${isoMinute(record.revokedAt)}`;
  if (record.expiresAt !== null && record.expiresAt.getTime() <= now.getTime()) return 'expired';
  return 'active';
}

/** `sanctions` output: current status and the history (newest first). */
export function formatSanctions(
  target: ResolvedTarget,
  status: ModerationStatus | null,
  sanctions: readonly SanctionRecord[],
  now: Date,
): string {
  const mute = status?.mute ?? null;
  const lines = fieldLines([
    ['target', terminalSafe(target.label)],
    ['account', target.accountId],
    ['role', status?.role ?? '-'],
    ['banned', until(status?.bannedUntil)],
    ['muted', mute === null ? '-' : until(mute.until, 'permanent')],
  ]);
  lines.push('');
  if (sanctions.length === 0) {
    lines.push('No sanctions.');
    return lines.join('\n') + '\n';
  }
  return (
    lines.join('\n') +
    '\n' +
    table(
      ['ID', 'KIND', 'CREATED', 'EXPIRES', 'STATE', 'BY', 'REASON'],
      sanctions.map((record) => [
        record.id.slice(0, 8),
        record.kind,
        isoMinute(record.createdAt),
        until(record.expiresAt, 'permanent'),
        sanctionState(record, now),
        dash(record.createdByLabel),
        record.reason === null ? '-' : preview(record.reason, LIST_NOTE_PREVIEW),
      ]),
    )
  );
}

/** `audit` output (newest first). */
export function formatAudit(records: readonly AuditRecord[]): string {
  return table(
    [
      'ID',
      'CREATED',
      'SOURCE',
      'ACTOR',
      'ROLE',
      'COMMAND',
      'TARGET',
      'RESULT',
      'APPLIED',
      'PARAMS',
    ],
    records.map((record) => [
      String(record.id),
      isoMinute(record.createdAt),
      record.source,
      dash(record.actorLabel),
      dash(record.actorRole),
      dash(record.command),
      record.targetLabel !== null ? dash(record.targetLabel) : shortAccount(record.targetAccountId),
      dash(record.result),
      record.applied ? 'yes' : 'no',
      Object.keys(record.params).length === 0
        ? '-'
        : preview(JSON.stringify(record.params), LIST_NOTE_PREVIEW),
    ]),
  );
}

/**
 * An error message safe to print: database errors lose their query and parameters (drizzle puts
 * both into `message`), anything else keeps its message. Always terminal-safe.
 */
export function safeErrorMessage(error: unknown): string {
  const reduced = loggableError(error);
  if (reduced !== error && typeof reduced === 'object' && reduced !== null) {
    const { code, message } = reduced as { code?: string; message?: string };
    return terminalSafe(`database error${code ? ` ${code}` : ''}${message ? `: ${message}` : ''}`);
  }
  return terminalSafe(error instanceof Error ? error.message : String(error));
}

// --- commands -------------------------------------------------------------------------------

function describeTarget(ref: ModerationTargetRef): string {
  switch (ref.kind) {
    case 'character':
      return `character "${terminalSafe(ref.name)}"`;
    case 'email':
      return 'the given e-mail address';
    case 'account':
      return `account:${ref.accountId}`;
  }
}

/** `Name (account:1234abcd)` or `account:1234abcd`. */
function targetDisplay(target: ResolvedTarget): string {
  const short = shortAccount(target.accountId);
  return target.label === short ? short : `${terminalSafe(target.label)} (${short})`;
}

type Step<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly code: number };

async function resolve(
  deps: ModerationCliDeps,
  ref: ModerationTargetRef,
): Promise<Step<ResolvedTarget>> {
  const target = await deps.repo.resolveTarget(ref);
  if (!target) {
    deps.err(`No account matches ${describeTarget(ref)}.\n`);
    return { ok: false, code: EXIT_ERROR };
  }
  return { ok: true, value: target };
}

async function findReport(
  deps: ModerationCliDeps,
  reference: string,
): Promise<Step<PlayerReportRecord>> {
  const matches = await deps.repo.findReportsByReference(reference);
  const [first] = matches;
  if (!first) {
    deps.err(`No player report matches ${reference}.\n`);
    return { ok: false, code: EXIT_ERROR };
  }
  if (matches.length > 1) {
    deps.err(`Reference ${reference} is ambiguous: give more characters of the id.\n`);
    return { ok: false, code: EXIT_ERROR };
  }
  return { ok: true, value: first };
}

function auditEntry(
  actorLabel: string,
  command: string,
  target: { accountId: string; label: string } | null,
  params: Record<string, unknown>,
): AuditEntryInput {
  return {
    source: 'cli',
    actorAccountId: null,
    actorLabel,
    actorRole: null,
    command,
    targetAccountId: target?.accountId ?? null,
    targetLabel: target?.label ?? null,
    params,
    result: 'ok',
    applied: true,
  };
}

const withReason = (params: Record<string, unknown>, reason: string | null) =>
  reason === null ? params : { ...params, reason };

const LIVE_NOTE = 'connected players notice it within MODERATION_POLL_INTERVAL_S';

async function execute(
  command: ModerationCommand,
  actorLabel: string,
  deps: ModerationCliDeps,
): Promise<number> {
  const { repo } = deps;
  const by: ModerationActor = { accountId: null, label: actorLabel };
  switch (command.kind) {
    case 'help':
      deps.out(MODERATION_USAGE);
      return EXIT_OK;

    case 'reports_list': {
      const records = await repo.listReports({
        ...(command.status === 'all' ? {} : { status: command.status }),
        limit: command.limit,
      });
      if (command.json) {
        deps.out(terminalSafeJson({ reports: records.map(reportToJson) }) + '\n');
      } else if (records.length === 0) {
        deps.out(`No player reports (status ${command.status}).\n`);
      } else {
        deps.out(formatReportList(records));
      }
      return EXIT_OK;
    }

    case 'reports_show': {
      const found = await findReport(deps, command.reference);
      if (!found.ok) return found.code;
      deps.out(
        command.json
          ? terminalSafeJson(reportToJson(found.value)) + '\n'
          : formatReport(found.value),
      );
      return EXIT_OK;
    }

    case 'reports_resolve': {
      const found = await findReport(deps, command.reference);
      if (!found.ok) return found.code;
      const record = found.value;
      const ref = record.id.slice(0, 8);
      if (record.status === command.status) {
        deps.out(`Player report ${ref} is already ${command.status}.\n`);
        return EXIT_OK;
      }
      const now = new Date(deps.now());
      const resolved = await repo.resolveReport(
        record.id,
        command.status,
        command.note,
        actorLabel,
        record.version,
        now,
      );
      if (!resolved) {
        deps.err(`Player report ${ref} changed meanwhile (or was deleted); try again.\n`);
        return EXIT_ERROR;
      }
      // resolveReport takes no audit entry, so this row follows the update (not one transaction).
      await repo.appendAudit(
        auditEntry(
          actorLabel,
          'reports_resolve',
          { accountId: record.targetAccountId, label: record.targetName },
          {
            report: record.id,
            from: record.status,
            to: command.status,
            ...(command.note === null ? {} : { note: command.note }),
          },
        ),
        now,
      );
      deps.out(`Player report ${ref}: ${record.status} -> ${command.status}.\n`);
      return EXIT_OK;
    }

    case 'mute': {
      const target = await resolve(deps, command.target);
      if (!target.ok) return target.code;
      const now = new Date(deps.now());
      const expiresAt =
        command.minutes === null ? null : new Date(now.getTime() + command.minutes * MINUTE_MS);
      const sanction = await repo.mute(
        { accountId: target.value.accountId, kind: 'mute', reason: command.reason, expiresAt, by },
        auditEntry(
          actorLabel,
          'mute',
          target.value,
          withReason(
            command.minutes === null ? { permanent: true } : { minutes: command.minutes },
            command.reason,
          ),
        ),
        now,
      );
      const span = expiresAt === null ? 'permanently' : `until ${isoMinute(expiresAt)}`;
      deps.out(
        `Muted ${targetDisplay(target.value)} ${span} (sanction ${sanction.id.slice(0, 8)}); ${LIVE_NOTE}.\n`,
      );
      return EXIT_OK;
    }

    case 'unmute': {
      const target = await resolve(deps, command.target);
      if (!target.ok) return target.code;
      const now = new Date(deps.now());
      const [status] = await repo.statuses([target.value.accountId], now);
      if (!status?.mute) {
        deps.out(`${targetDisplay(target.value)} is not muted.\n`);
        return EXIT_OK;
      }
      const revoked = await repo.unmute(
        target.value.accountId,
        by,
        auditEntry(actorLabel, 'unmute', target.value, {}),
        now,
      );
      deps.out(
        `Unmuted ${targetDisplay(target.value)}: ${revoked} mute(s) revoked; ${LIVE_NOTE}.\n`,
      );
      return EXIT_OK;
    }

    case 'ban': {
      const target = await resolve(deps, command.target);
      if (!target.ok) return target.code;
      const now = new Date(deps.now());
      const expiresAt =
        command.days === null ? null : new Date(now.getTime() + command.days * DAY_MS);
      const sanction = await repo.ban(
        { accountId: target.value.accountId, kind: 'ban', reason: command.reason, expiresAt, by },
        auditEntry(
          actorLabel,
          'ban',
          target.value,
          withReason(
            command.days === null ? { permanent: true } : { days: command.days },
            command.reason,
          ),
        ),
        now,
      );
      const span = expiresAt === null ? 'permanently' : `until ${isoMinute(expiresAt)}`;
      deps.out(
        `Banned ${targetDisplay(target.value)} ${span} (sanction ${sanction.id.slice(0, 8)}); ` +
          `every session revoked, login refused now; ${LIVE_NOTE}.\n`,
      );
      return EXIT_OK;
    }

    case 'unban': {
      const target = await resolve(deps, command.target);
      if (!target.ok) return target.code;
      const now = new Date(deps.now());
      const [[status], sanctions] = await Promise.all([
        repo.statuses([target.value.accountId], now),
        repo.listSanctions(target.value.accountId),
      ]);
      const activeBans = sanctions.filter(
        (s) => s.kind === 'ban' && sanctionState(s, now) === 'active',
      );
      if (!status?.bannedUntil && activeBans.length === 0) {
        deps.out(`${targetDisplay(target.value)} is not banned.\n`);
        return EXIT_OK;
      }
      const revoked = await repo.unban(
        target.value.accountId,
        by,
        auditEntry(actorLabel, 'unban', target.value, {}),
        now,
      );
      deps.out(`Unbanned ${targetDisplay(target.value)}: ${revoked} ban(s) revoked.\n`);
      return EXIT_OK;
    }

    case 'role': {
      const target = await resolve(deps, command.target);
      if (!target.ok) return target.code;
      const current = await repo.roleOf(target.value.accountId);
      if (current === null) {
        deps.err(`No account matches ${describeTarget(command.target)}.\n`);
        return EXIT_ERROR;
      }
      if (current === command.role) {
        deps.out(`${targetDisplay(target.value)} already has role ${command.role}.\n`);
        return EXIT_OK;
      }
      // M4.19 (ADR 0064): the database would refuse it as well (`account_bot_ck`).
      const profile = await repo.joinProfile(target.value.accountId, new Date(deps.now()));
      if (profile?.kind === 'bot') {
        deps.err(`${targetDisplay(target.value)} is a bot of the server: it cannot have a role.\n`);
        return EXIT_ERROR;
      }
      // G1 (ADR 0098): likewise (`account_guest_ck`).
      if (profile?.kind === 'guest') {
        deps.err(
          `${targetDisplay(target.value)} plays as a guest: a role needs an account with an e-mail.\n`,
        );
        return EXIT_ERROR;
      }
      const previous = await repo.setRole(
        target.value.accountId,
        command.role,
        auditEntry(actorLabel, 'role', target.value, { role: command.role, previous: current }),
      );
      if (previous === null) {
        deps.err(`No account matches ${describeTarget(command.target)}.\n`);
        return EXIT_ERROR;
      }
      deps.out(
        `${targetDisplay(target.value)}: role ${previous} -> ${command.role}; ${LIVE_NOTE}.\n`,
      );
      return EXIT_OK;
    }

    case 'sanctions': {
      const target = await resolve(deps, command.target);
      if (!target.ok) return target.code;
      const now = new Date(deps.now());
      const [[status], sanctions] = await Promise.all([
        repo.statuses([target.value.accountId], now),
        repo.listSanctions(target.value.accountId),
      ]);
      if (command.json) {
        deps.out(
          terminalSafeJson({
            target: { accountId: target.value.accountId, label: target.value.label },
            status: status
              ? {
                  role: status.role,
                  bannedUntil: iso(status.bannedUntil),
                  mute: status.mute ? { until: iso(status.mute.until) } : null,
                }
              : null,
            sanctions: sanctions.map(sanctionToJson),
          }) + '\n',
        );
      } else {
        deps.out(formatSanctions(target.value, status ?? null, sanctions, now));
      }
      return EXIT_OK;
    }

    case 'audit': {
      let targetAccountId: string | undefined;
      if (command.target !== null) {
        const target = await resolve(deps, command.target);
        if (!target.ok) return target.code;
        targetAccountId = target.value.accountId;
      }
      const records = await repo.listAudit({
        limit: command.limit,
        ...(targetAccountId === undefined ? {} : { targetAccountId }),
      });
      if (command.json) {
        deps.out(terminalSafeJson({ entries: records.map(auditToJson) }) + '\n');
      } else if (records.length === 0) {
        deps.out('No audit entries.\n');
      } else {
        deps.out(formatAudit(records));
      }
      return EXIT_OK;
    }
  }
}

/** Runs an already parsed command. Errors print `error: <safe message>` and return 1; never throws. */
export async function runModerationCommand(
  parsed: ParsedModerationArgs,
  deps: ModerationCliDeps,
): Promise<number> {
  try {
    return await execute(parsed.command, parsed.actorLabel, deps);
  } catch (error) {
    deps.err(`error: ${safeErrorMessage(error)}\n`);
    return EXIT_ERROR;
  }
}

/** Parses and runs `argv` (usage errors print the usage and return 2). */
export async function runModerationCli(
  argv: readonly string[],
  deps: ModerationCliDeps,
): Promise<number> {
  const parsed = parseModerationArgs(argv);
  if (!parsed.ok) {
    deps.err(`moderation: ${parsed.error}\n\n${MODERATION_USAGE}`);
    return EXIT_USAGE;
  }
  return runModerationCommand(parsed, deps);
}
