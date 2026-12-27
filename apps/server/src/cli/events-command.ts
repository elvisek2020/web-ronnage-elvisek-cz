/**
 * The events CLI without I/O wiring (M5.1, ADR 0033, docs/milestones/M5.1.md §4.3): argument
 * parsing, the five commands and the output format. `events.ts` binds it to PostgreSQL, the content
 * bundle and the process streams; tests bind it to `createMemoryEventRepository`.
 *
 * `start` / `stop` / `xp` never talk to the game server: they insert a row into `event_request`,
 * the running server applies it within EVENTS_POLL_INTERVAL_S and writes the result, and the CLI
 * polls that row for up to `--wait` seconds.
 *
 * Rules: output goes only through the injected `out`/`err`; everything printed that came from the
 * database is made terminal-safe; database errors are printed without their query parameters
 * (`safeErrorMessage`).
 */
import { parseArgs } from 'node:util';
import {
  chainOf,
  invasionOf,
  type ContentBundle,
  type EventsContent,
} from '@ronnage/content-schema';
import { EVENT_LIMITS, EventIdSchema } from '@ronnage/protocol';
import { clampXpFactor, mayStartNow, tideAt, untilMomentMs } from '@ronnage/shared';
import { nextInvasion, scheduledXpBoostAt } from '../events/schedule';
import {
  EVENT_HISTORY_MAX_LIMIT,
  type EventChainRecord,
  type EventRepository,
  type EventRequestAction,
  type EventRequestRecord,
  type EventRunRecord,
} from '../events/types';
import { formatDuration, isoSecond, localTime } from './maintenance-command';
import { safeErrorMessage } from './moderation-command';
import { parseIntInRange, terminalSafe, terminalSafeJson } from './reports-command';

export const EXIT_OK = 0;
export const EXIT_ERROR = 1;
export const EXIT_USAGE = 2;

export const DEFAULT_WAIT_S = 15;
export const MAX_WAIT_S = 300;
export const WAIT_POLL_MS = 500;
export const DEFAULT_HISTORY_LIMIT = 10;
/** `status` counts at most this many unhandled requests. */
const PENDING_COUNT_LIMIT = 1000;
/** `status` looks for open rows among this many newest runs (a few rows a week). */
const STATUS_HISTORY_LIMIT = EVENT_HISTORY_MAX_LIMIT;

export const EVENTS_USAGE = `Usage: events <command> [options]

Commands:
  status  [--json]                     open invasion, chains of events, manual and scheduled XP boost,
                                       effective XP factor, next scheduled invasion, unhandled requests
  start   <eventId> [--wait S]         start an invasion or a chain now (event.ashen_raid or
                                       ashen_raid); the announcement countdown of the event applies
  stop    [<eventId>] [--wait S]       stop the running invasion, or the chain when no invasion runs
                                       (no rewards); with an id that one, also the aftermath of a chain
  xp      <factor|off> [--wait S]      manual XP boost (1-max_factor, one decimal, "1" also
                                       suppresses a scheduled weekend boost; off = back to the
                                       schedule); ends by itself after manual_max_hours
  history [--limit N] [--json]         recent invasions, steps of chains and manual boosts, newest first
                                       (default ${DEFAULT_HISTORY_LIMIT}, max ${EVENT_HISTORY_MAX_LIMIT})

Options of start/stop/xp: --wait S (default ${DEFAULT_WAIT_S}, 0 = do not wait, max ${MAX_WAIT_S}), --json
Global option: --operator <label>  stored as cli:<label> in requested_by (default: cli)
Environment: DATABASE_URL (default postgres://ronnage:ronnage@localhost:5432/ronnage),
  CONTENT_BUNDLE (default content/dist/content.bundle.json; names, bounds, the schedule and the tide),
  WORLD_CLOCK_OFFSET_S (like the server: how long a chain waits for its window of the tide).
The running server applies a request within EVENTS_POLL_INTERVAL_S (default 5 s); a request older
than 120 s when the server sees it is answered "expired".
Exit codes: 0 ok, 1 error / refused / no answer in time, 2 usage (also an unknown event id or a
factor above max_factor when the content bundle is readable).
`;

export type EventsCommand =
  | { readonly kind: 'help' }
  | { readonly kind: 'status'; readonly json: boolean }
  | {
      readonly kind: 'start';
      readonly eventId: string;
      readonly waitS: number;
      readonly operator: string;
      readonly json: boolean;
    }
  | {
      readonly kind: 'stop';
      /** null = whatever runs, the invasion first. */
      readonly eventId: string | null;
      readonly waitS: number;
      readonly operator: string;
      readonly json: boolean;
    }
  | {
      readonly kind: 'xp';
      /** null = off. */
      readonly factor: number | null;
      readonly waitS: number;
      readonly operator: string;
      readonly json: boolean;
    }
  | { readonly kind: 'history'; readonly limit: number; readonly json: boolean };

export type EventsParseResult =
  | { readonly ok: true; readonly command: EventsCommand }
  | { readonly ok: false; readonly error: string };

export interface EventsCliDeps {
  readonly repository: EventRepository;
  /**
   * The content bundle (only `events` and the tides of `zones` are read); null/undefined = unreadable: names, the schedule
   * and pre-validation of `start`/`xp` are skipped (the server validates anyway).
   */
  readonly content?: (Pick<ContentBundle, 'events'> & Partial<Pick<ContentBundle, 'zones'>>) | null;
  /** P5: how far the time of the world is ahead of `now` (WORLD_CLOCK_OFFSET_S of the environment, like the server). Default 0. */
  readonly worldClockOffsetMs?: number;
  /** Wall clock in epoch ms. */
  readonly now: () => number;
  readonly out: (text: string) => void;
  readonly err: (text: string) => void;
  /** Waits between polls of `--wait` (tests pass a fake that advances their clock). */
  readonly sleep: (ms: number) => Promise<void>;
  /** IANA time zone of the local times printed next to UTC (default: the process time zone). */
  readonly timeZone?: string;
  /**
   * Whether the server evaluates the schedule (EVENTS_SCHEDULE_ENABLED and EVENTS_POLL_INTERVAL_S
   * > 0 in the CLI's environment, which is the server's in production). False: `status` leaves
   * scheduled windows and the next invasion out. Default true.
   */
  readonly scheduleEnabled?: boolean;
}

const OPERATOR_PATTERN = /^[A-Za-z0-9._-]{1,32}$/;
/** `2`, `1.5`, `1,5` (at most one decimal). */
const FACTOR_PATTERN = /^\d{1,2}(?:[.,]\d)?$/;

const usageError = (error: string): EventsParseResult => ({ ok: false, error });

/** `ashen_raid` → `event.ashen_raid`; null when it is not a valid event id afterwards. */
export function normalizeEventId(raw: string): string | null {
  const value = raw.trim().toLowerCase();
  const id = value.startsWith('event.') ? value : `event.${value}`;
  return EventIdSchema.safeParse(id).success ? id : null;
}

/** `off` → null, `1,5` → 1.5; undefined when malformed or outside 1..EVENT_LIMITS.maxXpFactor. */
export function parseFactor(raw: string): number | null | undefined {
  const value = raw.trim().toLowerCase();
  if (value === 'off') return null;
  if (!FACTOR_PATTERN.test(value)) return undefined;
  const factor = Number(value.replace(',', '.'));
  if (!Number.isFinite(factor) || factor < 1 || factor > EVENT_LIMITS.maxXpFactor) return undefined;
  return factor;
}

type CommandName = Exclude<EventsCommand['kind'], 'help'>;

const ALLOWED_OPTIONS: Record<CommandName, readonly string[]> = {
  status: ['json'],
  start: ['wait', 'json'],
  stop: ['wait', 'json'],
  xp: ['wait', 'json'],
  history: ['limit', 'json'],
};

/** Positional arguments after the command name: at least, at most. */
const ARGUMENTS: Record<CommandName, readonly [number, number]> = {
  status: [0, 0],
  start: [1, 1],
  stop: [0, 1],
  xp: [1, 1],
  history: [0, 0],
};

/** `argv` without `node script` → a command, or a usage error message. Never throws. */
export function parseEventsArgs(argv: readonly string[]): EventsParseResult {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...argv],
      allowPositionals: true,
      strict: true,
      options: {
        wait: { type: 'string' },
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
  for (const option of Object.keys(values)) {
    if (option !== 'operator' && !ALLOWED_OPTIONS[kind].includes(option)) {
      return usageError(`${kind} does not accept --${option}`);
    }
  }
  const [least, most] = ARGUMENTS[kind];
  if (rest.length < least || rest.length > most) {
    return usageError(
      most === 0
        ? `${kind} takes no arguments`
        : kind === 'start'
          ? 'start needs exactly one <eventId>'
          : kind === 'stop'
            ? 'stop takes at most one <eventId>'
            : 'xp needs exactly one <factor|off>',
    );
  }
  const json = values.json === true;
  let waitS = DEFAULT_WAIT_S;
  if (values.wait !== undefined) {
    const value = parseIntInRange(values.wait, 0, MAX_WAIT_S);
    if (value === null) return usageError(`--wait must be an integer 0-${MAX_WAIT_S}`);
    waitS = value;
  }

  switch (kind) {
    case 'status':
      return { ok: true, command: { kind, json } };
    case 'start':
    case 'stop': {
      const eventId = rest[0] === undefined ? null : normalizeEventId(rest[0]);
      if (eventId === null && rest[0] !== undefined) {
        return usageError('<eventId> must look like event.some_name or some_name');
      }
      const options = { waitS, operator, json };
      if (kind === 'stop') return { ok: true, command: { kind, eventId, ...options } };
      return { ok: true, command: { kind, eventId: eventId ?? '', ...options } };
    }
    case 'xp': {
      const factor = parseFactor(rest[0] ?? '');
      if (factor === undefined) {
        return usageError(
          `<factor> must be off or a number 1-${EVENT_LIMITS.maxXpFactor} with at most one decimal (1.5 or 1,5)`,
        );
      }
      return { ok: true, command: { kind, factor, waitS, operator, json } };
    }
    case 'history': {
      let limit = DEFAULT_HISTORY_LIMIT;
      if (values.limit !== undefined) {
        const value = parseIntInRange(values.limit, 1, EVENT_HISTORY_MAX_LIMIT);
        if (value === null) {
          return usageError(`--limit must be an integer 1-${EVENT_HISTORY_MAX_LIMIT}`);
        }
        limit = value;
      }
      return { ok: true, command: { kind, limit, json } };
    }
  }
}

// --- formatting -----------------------------------------------------------------------------

const shortId = (id: string) => terminalSafe(id.slice(0, 8));
const isoOrNull = (date: Date | null) => (date === null ? null : date.toISOString());
const factorText = (factor: number) => `x${factor}`;

export function runToJson(run: EventRunRecord): Record<string, unknown> {
  return {
    id: run.id,
    eventId: run.eventId,
    kind: run.kind,
    zoneId: run.zoneId,
    startedAt: run.startedAt.toISOString(),
    startedBy: run.startedBy,
    xpFactor: run.xpFactor,
    endsAt: isoOrNull(run.endsAt),
    endedAt: isoOrNull(run.endedAt),
    outcome: run.outcome,
    endedBy: run.endedBy,
    wavesTotal: run.wavesTotal,
    wavesCleared: run.wavesCleared,
    contributors: run.contributors,
    rewarded: run.rewarded,
    ...(run.step !== undefined && { step: run.step }),
  };
}

export function requestToJson(request: EventRequestRecord): Record<string, unknown> {
  return {
    id: request.id,
    action: request.action,
    eventId: request.eventId,
    xpFactor: request.xpFactor,
    requestedBy: request.requestedBy,
    requestedAt: request.requestedAt.toISOString(),
    handledAt: isoOrNull(request.handledAt),
    result: request.result,
  };
}

/** `history` table, newest first. */
export function formatEventHistory(runs: readonly EventRunRecord[]): string {
  if (runs.length === 0) return 'no event runs\n';
  const header = [
    'ID',
    'KIND',
    'EVENT',
    'STARTED_AT',
    'STARTED_BY',
    'ENDED_AT',
    'OUTCOME',
    'WAVES',
    'CONTRIBUTORS',
    'REWARDED',
  ];
  const rows = runs.map((run) => [
    shortId(run.id),
    run.kind,
    run.kind === 'xp_boost' && run.xpFactor !== null
      ? `xp_boost ${factorText(run.xpFactor)}`
      : terminalSafe(run.step === undefined ? run.eventId : `${run.eventId}/${run.step}`),
    isoSecond(run.startedAt),
    terminalSafe(run.startedBy),
    run.endedAt === null ? '-' : isoSecond(run.endedAt),
    run.endedAt === null ? 'open' : run.outcome === null ? 'expired' : run.outcome,
    run.wavesTotal === null ? '-' : `${run.wavesCleared ?? 0}/${run.wavesTotal}`,
    run.contributors === null ? '-' : String(run.contributors),
    run.rewarded === null ? '-' : String(run.rewarded),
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

/** Whether a chain may start by itself now as far as the sea is concerned, and for how long yet; else how long it has to wait. */
interface TideWindow {
  readonly chainId: string;
  readonly isOpen: boolean;
  readonly ms: number;
}

function tideWindowsOf({ content, now, worldClockOffsetMs = 0 }: EventsCliDeps): TideWindow[] {
  return (content?.events?.chains ?? []).flatMap((chain) => {
    const tide = content?.zones?.[chain.zone]?.tide;
    if (!chain.start_tide || !tide) return [];
    const { phase, from_s, to_s } = chain.start_tide;
    const sea = tideAt(tide, now() + worldClockOffsetMs);
    const isOpen = mayStartNow(chain, sea);
    const ms = untilMomentMs(tide, sea, { phase, after_s: isOpen ? to_s : from_s });
    return [{ chainId: chain.id, isOpen, ms }];
  });
}

const windowText = ({ isOpen, ms }: TideWindow): string =>
  isOpen
    ? `its window of the tide is open for ${formatDuration(ms / 1000)}`
    : `its window of the tide opens in ${formatDuration(ms / 1000)}`;

interface StatusView {
  readonly invasion: EventRunRecord | null;
  /** R2.3: the stored state of every chain. */
  readonly chains: readonly EventChainRecord[];
  /** P5: the windows of the chains that start with the tide (`start_tide`), in the order of the content. */
  readonly tideWindows: readonly TideWindow[];
  readonly manual: EventRunRecord | null;
  /** The manual boost is open but its `endsAt` passed (the server closes it at its next poll). */
  readonly manualExpired: boolean;
  readonly scheduled: { windowId: string; factor: number; endsAtMs: number } | null;
  readonly effectiveFactor: number;
  readonly effectiveSource: 'manual' | 'schedule' | null;
  readonly next: { eventId: string; atMs: number } | null;
  readonly pending: number;
  readonly contentReadable: boolean;
  readonly scheduleEnabled: boolean;
  readonly nowMs: number;
}

async function statusView(deps: EventsCliDeps): Promise<StatusView> {
  const nowMs = deps.now();
  const events: EventsContent | undefined = deps.content?.events;
  const maxFactor = events?.xp_boost.max_factor ?? EVENT_LIMITS.maxXpFactor;
  const open = (await deps.repository.history(STATUS_HISTORY_LIMIT)).filter(
    (run) => run.endedAt === null,
  );
  const invasion = open.find((run) => run.kind === 'invasion') ?? null;
  const manual = open.find((run) => run.kind === 'xp_boost') ?? null;
  const manualExpired = manual?.endsAt != null && manual.endsAt.getTime() <= nowMs;
  const scheduleEnabled = deps.scheduleEnabled ?? true;
  const scheduled = scheduleEnabled ? scheduledXpBoostAt(events, nowMs) : null;
  let effectiveFactor = 1;
  let effectiveSource: StatusView['effectiveSource'] = null;
  if (manual !== null && !manualExpired) {
    effectiveFactor = clampXpFactor(manual.xpFactor ?? 1, maxFactor);
    effectiveSource = 'manual';
  } else if (scheduled !== null) {
    effectiveFactor = clampXpFactor(scheduled.factor, maxFactor);
    effectiveSource = 'schedule';
  }
  const pending = (await deps.repository.pendingRequests(PENDING_COUNT_LIMIT)).length;
  return {
    invasion,
    chains: await deps.repository.chains(),
    tideWindows: tideWindowsOf(deps),
    manual,
    manualExpired,
    scheduled,
    effectiveFactor,
    effectiveSource: effectiveFactor > 1 || effectiveSource === 'manual' ? effectiveSource : null,
    next: scheduleEnabled ? nextInvasion(events, nowMs) : null,
    pending,
    contentReadable: deps.content != null,
    scheduleEnabled,
    nowMs,
  };
}

/** `chain event.x: step smoke since …`, `resting, aftermath …, no start before …`. */
function chainLine(
  chain: EventChainRecord,
  nowMs: number,
  at: (ms: number) => string,
  window?: TideWindow,
): string {
  const { chainId, step, aftermath, nextAt, updatedAt } = chain;
  const name = `chain ${terminalSafe(chainId)}`;
  if (step !== null) return `${name}: step ${terminalSafe(step)} since ${isoSecond(updatedAt)}`;
  const lasts = aftermath !== null && aftermath.until.getTime() > nowMs;
  const waits = nextAt !== null && nextAt.getTime() > nowMs;
  return (
    `${name}: resting` +
    (lasts
      ? `, aftermath ${terminalSafe(aftermath.id)} until ${at(aftermath.until.getTime())}`
      : '') +
    (waits ? `, no start by itself before ${at(nextAt.getTime())}` : '') +
    (window ? `, ${windowText(window)}` : waits ? '' : ', may start any time')
  );
}

function formatStatus(view: StatusView, timeZone?: string): string {
  const at = (ms: number) => `${isoSecond(new Date(ms))} (${localTime(new Date(ms), timeZone)})`;
  const lines: string[] = [];
  lines.push(
    view.invasion === null
      ? 'invasion: none'
      : `invasion: open ${shortId(view.invasion.id)} ${terminalSafe(view.invasion.eventId)}, ` +
          `started by ${terminalSafe(view.invasion.startedBy)} at ${isoSecond(view.invasion.startedAt)}`,
  );
  const windows = new Map(view.tideWindows.map((window) => [window.chainId, window]));
  for (const chain of view.chains) {
    lines.push(chainLine(chain, view.nowMs, at, windows.get(chain.chainId)));
    windows.delete(chain.chainId);
  }
  for (const [chainId, window] of windows) {
    lines.push(`chain ${terminalSafe(chainId)}: never started, ${windowText(window)}`);
  }
  if (view.manual === null) {
    lines.push('manual xp boost: none');
  } else {
    const until =
      view.manual.endsAt === null
        ? 'until off'
        : view.manualExpired
          ? `expired at ${isoSecond(view.manual.endsAt)} (the server closes it)`
          : `until ${at(view.manual.endsAt.getTime())}`;
    lines.push(
      `manual xp boost: ${factorText(view.manual.xpFactor ?? 1)} ${until}, set by ` +
        `${terminalSafe(view.manual.startedBy)} at ${isoSecond(view.manual.startedAt)}`,
    );
  }
  lines.push(
    !view.scheduleEnabled
      ? 'scheduled xp boost: schedule disabled on the server'
      : !view.contentReadable
        ? 'scheduled xp boost: unknown (content bundle not readable)'
        : view.scheduled === null
          ? 'scheduled xp boost: none now'
          : `scheduled xp boost: ${terminalSafe(view.scheduled.windowId)} ` +
            `${factorText(view.scheduled.factor)} until ${at(view.scheduled.endsAtMs)}`,
  );
  lines.push(
    `effective xp factor: ${factorText(view.effectiveFactor)}` +
      (view.effectiveSource === null ? '' : ` (${view.effectiveSource})`),
  );
  lines.push(
    !view.scheduleEnabled
      ? 'next scheduled invasion: schedule disabled on the server'
      : !view.contentReadable
        ? 'next scheduled invasion: unknown (content bundle not readable)'
        : view.next === null
          ? 'next scheduled invasion: none'
          : `next scheduled invasion: ${terminalSafe(view.next.eventId)} at ${at(view.next.atMs)}`,
  );
  lines.push(`unhandled requests: ${view.pending}`);
  return lines.join('\n') + '\n';
}

function statusToJson(view: StatusView): Record<string, unknown> {
  return {
    invasion: view.invasion === null ? null : runToJson(view.invasion),
    chains: view.chains.map(({ zoneId, chainId, step, aftermath, nextAt, updatedAt }) => ({
      zoneId,
      chainId,
      step,
      aftermath: aftermath && { id: aftermath.id, until: aftermath.until.toISOString() },
      nextAt: isoOrNull(nextAt),
      updatedAt: updatedAt.toISOString(),
    })),
    tideWindows: view.tideWindows,
    manualXpBoost:
      view.manual === null ? null : { ...runToJson(view.manual), expired: view.manualExpired },
    scheduledXpBoost:
      view.scheduled === null
        ? null
        : {
            windowId: view.scheduled.windowId,
            factor: view.scheduled.factor,
            endsAt: new Date(view.scheduled.endsAtMs).toISOString(),
          },
    effectiveXpFactor: view.effectiveFactor,
    effectiveXpSource: view.effectiveSource,
    nextInvasion:
      view.next === null
        ? null
        : { eventId: view.next.eventId, at: new Date(view.next.atMs).toISOString() },
    pendingRequests: view.pending,
    contentReadable: view.contentReadable,
    scheduleEnabled: view.scheduleEnabled,
  };
}

function okText(request: EventRequestRecord): string {
  switch (request.action) {
    case 'start':
      return `ok: ${terminalSafe(request.eventId ?? '?')} announced`;
    case 'stop':
      return request.eventId === null
        ? 'ok: event stopped'
        : `ok: ${terminalSafe(request.eventId)} stopped`;
    case 'xp':
      return request.xpFactor === null
        ? 'ok: manual xp boost off (back to the schedule)'
        : `ok: manual xp factor ${factorText(request.xpFactor)}`;
  }
}

/** Enqueues a request and waits for the server's answer (§4.3). */
async function request(
  deps: EventsCliDeps,
  action: EventRequestAction,
  input: { eventId?: string | null; xpFactor?: number | null },
  command: { waitS: number; operator: string; json: boolean },
): Promise<number> {
  const queued = await deps.repository.enqueueRequest(
    { action, ...input, requestedBy: command.operator },
    new Date(deps.now()),
  );
  if (command.waitS === 0) {
    if (command.json) deps.out(terminalSafeJson(requestToJson(queued)) + '\n');
    else deps.out(`queued ${queued.id} (not waiting for the server)\n`);
    return EXIT_OK;
  }
  const deadline = deps.now() + command.waitS * 1000;
  let current: EventRequestRecord | null = queued;
  while (current !== null && current.handledAt === null && deps.now() < deadline) {
    await deps.sleep(WAIT_POLL_MS);
    current = await deps.repository.request(queued.id);
  }
  if (current === null || current.handledAt === null) {
    if (command.json) deps.out(terminalSafeJson(requestToJson(current ?? queued)) + '\n');
    deps.err(
      `queued ${queued.id}, no answer within ${command.waitS} s ` +
        '(is the server running? EVENTS_POLL_INTERVAL_S)\n',
    );
    return EXIT_ERROR;
  }
  if (command.json) deps.out(terminalSafeJson(requestToJson(current)) + '\n');
  if (current.result === 'ok') {
    if (!command.json) deps.out(okText(current) + '\n');
    return EXIT_OK;
  }
  deps.err(`refused: ${terminalSafe(current.result ?? 'error')}\n`);
  return EXIT_ERROR;
}

async function execute(command: EventsCommand, deps: EventsCliDeps): Promise<number> {
  const { out, err } = deps;
  const events = deps.content?.events;
  const contentReadable = deps.content != null;
  switch (command.kind) {
    case 'help':
      out(EVENTS_USAGE);
      return EXIT_OK;

    case 'status': {
      const view = await statusView(deps);
      out(
        command.json
          ? terminalSafeJson(statusToJson(view)) + '\n'
          : formatStatus(view, deps.timeZone),
      );
      return EXIT_OK;
    }

    case 'start': {
      if (contentReadable) {
        if (events === undefined) {
          err('events: the content bundle has no events part (content/events.yaml)\n');
          return EXIT_USAGE;
        }
        if (!invasionOf(events, command.eventId) && !chainOf(events, command.eventId)) {
          const all = [...events.invasions, ...(events.chains ?? [])];
          const known = all.map(({ id }) => id).join(', ') || 'none';
          err(`events: unknown event ${terminalSafe(command.eventId)} (known: ${known})\n`);
          return EXIT_USAGE;
        }
      }
      return request(deps, 'start', { eventId: command.eventId }, command);
    }

    case 'stop':
      return request(deps, 'stop', { eventId: command.eventId }, command);

    case 'xp': {
      if (command.factor !== null && events !== undefined) {
        const max = events.xp_boost.max_factor;
        if (command.factor > max) {
          err(`events: factor must be between 1 and ${max} (content xp_boost.max_factor)\n`);
          return EXIT_USAGE;
        }
      }
      return request(deps, 'xp', { xpFactor: command.factor }, command);
    }

    case 'history': {
      const runs = await deps.repository.history(command.limit);
      out(command.json ? terminalSafeJson(runs.map(runToJson)) + '\n' : formatEventHistory(runs));
      return EXIT_OK;
    }
  }
}

/** Runs one command; never throws (database errors → message on `err`, EXIT_ERROR). */
export async function runEventsCommand(
  command: EventsCommand,
  deps: EventsCliDeps,
): Promise<number> {
  try {
    return await execute(command, deps);
  } catch (error) {
    deps.err(`error: ${safeErrorMessage(error)}\n`);
    return EXIT_ERROR;
  }
}

/** Parses and runs `argv` (usage errors print the usage and return 2). */
export async function runEventsCli(argv: readonly string[], deps: EventsCliDeps): Promise<number> {
  const parsed = parseEventsArgs(argv);
  if (!parsed.ok) {
    deps.err(`events: ${parsed.error}\n\n${EVENTS_USAGE}`);
    return EXIT_USAGE;
  }
  return runEventsCommand(parsed.command, deps);
}
