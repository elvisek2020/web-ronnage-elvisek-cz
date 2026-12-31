/**
 * M4.10 (docs/milestones/M4.10.md §8.5, ADR 0037) and M4.12 (docs/milestones/M4.12.md §7, ADR 0045):
 * the rules of the in-game admin menu „Správa hry“. Pure (no DOM, no timers; callers pass the
 * time), tested in node. The panel only shows what these functions decide; the server re-checks the
 * role on every command (`staffStatusOf`), audits it before the effect and answers with `gm_result`
 * – nothing here is a permission. M4.12 rules of the lookup card and the sanction dialogs live in
 * `admin-sanctions.ts`, the bug report inbox in `admin-bugs.ts`.
 *
 * - who may see the panel and which tabs (`isStaffRole`, `maintenanceAllowed`);
 * - the `gm_who` guard (`toGmWho`) and the row view (role, area, status) and row actions per viewer;
 * - input parsing (minutes, the XP factor, the announce text) with the protocol bounds;
 * - the search key of the item picker (`searchKey`; the picker itself is `item-picker-model.ts`);
 * - the command queue (`AdminCommandQueue`: at most one `gm_command` per `ADMIN_SEND_GAP_MS`, below
 *   the server's 2/s) and the pending results (`AdminPendingResults`: which `gm_result` answers a
 *   command sent from the panel, shown inline there).
 */
import type { AdminCatalog } from '@ronnage/content-schema';
import {
  ACCOUNT_ROLES,
  ACCOUNTS_QUIET_GM_COMMANDS,
  ADMIN_LIMITS,
  ADMIN_QUIET_GM_COMMANDS,
  BOTS_QUIET_GM_COMMANDS,
  GUESTS_QUIET_GM_COMMANDS,
  STAFF_MAP_QUIET_GM_COMMANDS,
  CHAT_LIMITS,
  ChatTextSchema,
  MAINTENANCE_LIMITS,
  type AccountRole,
  type GmCommandName,
  type GmCommandPayload,
  type GmResultMessage,
  type GmWhoEntry,
  type GmWhoMessage,
} from '@ronnage/protocol';
import { toGmResult } from '../chat/chat-net';

/** Least gap between two `gm_command` sends of the panel (server limit 2/s). */
export const ADMIN_SEND_GAP_MS = 550;
/** A pending command without an answer stops waiting after this long (rate-limited, dropped). */
export const ADMIN_PENDING_TIMEOUT_MS = 10_000;
/** Longest maintenance lead the panel offers (minutes; the protocol allows up to 24 h). */
export const ADMIN_MAINTENANCE_MAX_MINUTES = MAINTENANCE_LIMITS.maxLeadS / 60;
/**
 * M4.12 round 2: how long the result line of the window header keeps a success / a refusal (it
 * also clears when the tab changes, so an old answer never sits under an unrelated tab).
 */
export const ADMIN_RESULT_OK_MS = 6_000;
export const ADMIN_RESULT_ERROR_MS = 12_000;

/** Role order of the sanction rule (ADR 0024, ADR 0045): only a LOWER role may be sanctioned. */
export const ROLE_RANK: Readonly<Record<AccountRole, number>> = { player: 0, gm: 1, admin: 2 };

/** True when `target` is a lower role than `viewer` (gm → player; admin → player, gm). */
export function isLowerRole(target: AccountRole, viewer: AccountRole): boolean {
  return ROLE_RANK[target] < ROLE_RANK[viewer];
}

/** The panel is shown to staff only (role from `chat_status`). */
export function isStaffRole(role: AccountRole | null | undefined): boolean {
  return role === 'gm' || role === 'admin';
}

/** The maintenance tab works only for admins (a gm sees `ui.admin.maintenance_admin_only`). */
export function maintenanceAllowed(role: AccountRole | null | undefined): boolean {
  return role === 'admin';
}

/** Tabs of the panel in display order (M4.15: „Super režim“ right after „Hráči“; M4.19: „Boti“; „Úkoly“ after „Události“; U1: „Uživatelé“). */
export const ADMIN_TABS = [
  'players',
  'accounts',
  'super',
  'bugs',
  'announce',
  'events',
  'quests',
  'bots',
  'maintenance',
] as const;
export type AdminTab = (typeof ADMIN_TABS)[number];

/** U1: the tabs this role has. „Uživatelé“ does not exist for a gm, the server would only answer `admin_only`. */
export function tabsOf(role: AccountRole | null | undefined): readonly AdminTab[] {
  return role === 'admin' ? ADMIN_TABS : ADMIN_TABS.filter((tab) => tab !== 'accounts');
}

// --- gm_who ---------------------------------------------------------------------------------

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isCount = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 0;
const AREA_KEY = /^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$/u;

function toWhoEntry(value: unknown): GmWhoEntry | null {
  if (!isRecord(value)) return null;
  const { entityId, name, level, classId, areaKey, role, mutedUntil, dead } = value;
  if (!isCount(entityId) || typeof name !== 'string' || name.length === 0) return null;
  if (name.length > CHAT_LIMITS.maxNameLength * 2 || !isCount(level)) return null;
  if (typeof classId !== 'string' || classId.length > 64) return null;
  if (areaKey !== null && (typeof areaKey !== 'string' || !AREA_KEY.test(areaKey))) return null;
  if (typeof role !== 'string' || !(ACCOUNT_ROLES as readonly string[]).includes(role)) return null;
  if (mutedUntil !== null && (typeof mutedUntil !== 'number' || !Number.isFinite(mutedUntil))) {
    return null;
  }
  if (typeof dead !== 'boolean') return null;
  return {
    entityId,
    name,
    level,
    classId,
    areaKey,
    role: role as AccountRole,
    mutedUntil: mutedUntil,
    dead,
    ...(value.bot === true ? { bot: true } : {}), // M4.19
    ...(value.guest === true ? { guest: true } : {}), // G1
  };
}

/** Shape check of `gm_who` (malformed rows are dropped, a malformed message gives null). */
export function toGmWho(value: unknown): GmWhoMessage | null {
  if (!isRecord(value) || !Array.isArray(value.players)) return null;
  const { zoneId, total, truncated } = value;
  if (typeof zoneId !== 'string' || !isCount(total) || typeof truncated !== 'boolean') return null;
  const players: GmWhoEntry[] = [];
  for (const raw of value.players.slice(0, ADMIN_LIMITS.maxWhoEntries)) {
    const entry = toWhoEntry(raw);
    if (entry) players.push(entry);
  }
  const bots = isCount(value.bots) && value.bots > 0 ? { bots: value.bots } : {}; // M4.19
  return { zoneId, total, truncated, players, ...bots };
}

/** One translated status of a row. */
export interface AdminText {
  key: string;
  params?: Record<string, string | number>;
}

/** Status of a row: dead, muted (until / permanently) or ok. */
export function whoStatus(entry: GmWhoEntry, nowMs: number): AdminText {
  if (entry.dead) return { key: 'ui.admin.status_dead' };
  if (entry.mutedUntil === 0) return { key: 'ui.admin.status_muted_permanent' };
  if (entry.mutedUntil !== null && entry.mutedUntil > nowMs) {
    // Round 2: full year (`ui.admin.history.status_muted`, the M4.10 key had a two-digit year).
    return { key: 'ui.admin.history.status_muted', params: { at: entry.mutedUntil } };
  }
  return { key: 'ui.admin.status_ok' };
}

export function isMutedAt(entry: Pick<GmWhoEntry, 'mutedUntil'>, nowMs: number): boolean {
  return entry.mutedUntil === 0 || (entry.mutedUntil !== null && entry.mutedUntil > nowMs);
}

export function roleKey(role: AccountRole): string {
  return `ui.admin.role_${role}`;
}

/**
 * Row actions of the players tab, in display order (M4.12 §7.3: right-aligned, „Dát předmět…“
 * always last so it lines up at the right edge of every row).
 */
export const ADMIN_ROW_ACTIONS = [
  'teleport_to',
  'summon',
  'mute',
  'unmute',
  'kick',
  'ban',
  'give',
] as const;
export type AdminRowAction = (typeof ADMIN_ROW_ACTIONS)[number];

export interface AdminViewer {
  role: AccountRole;
  /** The own character's name (case-insensitive match marks the own row). */
  ownName: string;
}

/**
 * True when the row's account has the same or a higher role than the viewer (and is not the own
 * character): the row shows „Chráněno rolí“ instead of „Sankce…“.
 */
export function isRankProtected(
  entry: Pick<GmWhoEntry, 'name' | 'role'>,
  viewer: AdminViewer,
): boolean {
  return (
    isStaffRole(viewer.role) &&
    !isOwnRow(entry, viewer.ownName) &&
    !isLowerRole(entry.role, viewer.role)
  );
}

/** True when the row is the own character. */
export function isOwnRow(entry: Pick<GmWhoEntry, 'name'>, ownName: string): boolean {
  return entry.name.toLocaleLowerCase('cs') === ownName.toLocaleLowerCase('cs');
}

/**
 * Actions offered on a row. Own row: only „Dát předmět“ (teleport/summon/sanctions of oneself are
 * answered `self` by the server). Equal or higher role: teleport and give. Lower role (the server's
 * rule, ADR 0024 / ADR 0045): teleport, summon, mute (or unmute when muted), kick, ban, give.
 * Since M4.12 summon is offered on a lower role only (the server answers `protected` otherwise).
 */
export function rowActions(
  entry: GmWhoEntry,
  viewer: AdminViewer,
  nowMs: number,
): AdminRowAction[] {
  if (!isStaffRole(viewer.role)) return [];
  if (isOwnRow(entry, viewer.ownName)) return ['give'];
  if (entry.bot) return ['teleport_to', 'summon']; // M4.19: nobody to sanction or to give to
  if (!isLowerRole(entry.role, viewer.role)) return ['teleport_to', 'give'];
  return [
    'teleport_to',
    'summon',
    isMutedAt(entry, nowMs) ? 'unmute' : 'mute',
    'kick',
    'ban',
    'give',
  ];
}

/** The sanction actions of a row (they open the „Sankce…“ chooser instead of sitting in the row). */
export const ADMIN_SANCTION_ACTIONS: ReadonlySet<AdminRowAction> = new Set<AdminRowAction>([
  'mute',
  'unmute',
  'kick',
  'ban',
]);

/**
 * Splits the row actions for the one-line layout (M4.12 round 1): the sanctions (mute or unmute,
 * kick, ban) behind one „Sankce…“ button at the start, the tools (teleport, summon, give) after it,
 * „Dát předmět…“ still last at the right edge. Order inside each group is kept.
 */
export function rowActionGroups(actions: readonly AdminRowAction[]): {
  sanctions: AdminRowAction[];
  tools: AdminRowAction[];
} {
  return {
    sanctions: actions.filter((action) => ADMIN_SANCTION_ACTIONS.has(action)),
    tools: actions.filter((action) => !ADMIN_SANCTION_ACTIONS.has(action)),
  };
}

/** The tool slots of a players row, in column order (M4.12 round 3: fixed columns). */
export const ADMIN_TOOL_SLOTS = ['teleport_to', 'summon', 'give'] as const;
export type AdminToolSlot = (typeof ADMIN_TOOL_SLOTS)[number];

/** One tool slot: the button is shown in every row; `reasonKey` says why it is off. */
export interface AdminSlot {
  action: AdminToolSlot;
  enabled: boolean;
  /** i18n key of the tooltip of a disabled slot. */
  reasonKey?: string;
}

/**
 * The fixed columns of a players row (M4.12 round 3): the sanction slot („Sankce…“ with the
 * sanctions it offers, or why there are none: `own` / `protected`) and the three tool slots
 * (teleport, summon, give) – every row has every column, an unavailable tool is a disabled button
 * with its reason, so each action stays at the same x in every row. Same rule as `rowActions`.
 */
export function rowSlots(
  entry: GmWhoEntry,
  viewer: AdminViewer,
  nowMs: number,
): {
  sanctions:
    | { kind: 'menu'; actions: AdminRowAction[] }
    | { kind: 'own' }
    | { kind: 'protected' }
    | { kind: 'none' };
  tools: AdminSlot[];
} {
  const actions = rowActions(entry, viewer, nowMs);
  const own = isOwnRow(entry, viewer.ownName);
  const groups = rowActionGroups(actions);
  const sanctions =
    groups.sanctions.length > 0
      ? { kind: 'menu' as const, actions: groups.sanctions }
      : own
        ? { kind: 'own' as const }
        : isRankProtected(entry, viewer)
          ? { kind: 'protected' as const }
          : { kind: 'none' as const };
  const tools = ADMIN_TOOL_SLOTS.map((action): AdminSlot => {
    if (actions.includes(action)) return { action, enabled: true };
    if (own) return { action, enabled: false, reasonKey: 'ui.admin.slots.own_hint' };
    if (entry.bot) return { action, enabled: false, reasonKey: 'ui.bots.target_hint' }; // M4.19
    return {
      action,
      enabled: false,
      reasonKey:
        action === 'summon' ? 'ui.admin.slots.summon_protected_hint' : 'ui.admin.slots.off_hint',
    };
  });
  return { sanctions, tools };
}

/** Rows sorted like the server (name, case-insensitive, Czech collation; M4.19: bots last). */
export function sortWhoRows(players: readonly GmWhoEntry[]): GmWhoEntry[] {
  return [...players].sort(
    (a, b) =>
      Number(a.bot ?? false) - Number(b.bot ?? false) ||
      a.name.localeCompare(b.name, 'cs', { sensitivity: 'base' }),
  );
}

// --- input parsing --------------------------------------------------------------------------

/** A whole number in `[min, max]` typed by the staff member, null otherwise. */
export function parseWholeNumber(text: string, min: number, max: number): number | null {
  const trimmed = text.trim();
  if (!/^[0-9]{1,7}$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return value >= min && value <= max ? value : null;
}

/** Mute length in minutes (1 – `CHAT_LIMITS.maxMuteMinutes`). */
export function parseMuteMinutes(text: string): number | null {
  return parseWholeNumber(text, 1, CHAT_LIMITS.maxMuteMinutes);
}

/**
 * Maintenance lead: minutes (1 – `ADMIN_MAINTENANCE_MAX_MINUTES`) → `inS` of
 * `maintenance_announce` (always inside `MAINTENANCE_LIMITS`), null when invalid.
 */
export function maintenanceLeadS(text: string): number | null {
  const minutes = parseWholeNumber(text, 1, ADMIN_MAINTENANCE_MAX_MINUTES);
  if (minutes === null) return null;
  const inS = minutes * 60;
  return inS >= MAINTENANCE_LIMITS.minLeadS && inS <= MAINTENANCE_LIMITS.maxLeadS ? inS : null;
}

/**
 * XP factor typed by the staff member: 1 – `max` (content `xp_boost.max_factor`), at most one
 * decimal place, decimal comma or point; null otherwise.
 */
export function parseXpFactor(text: string, max: number | null): number | null {
  if (max === null) return null;
  const normalized = text.trim().replace(',', '.');
  if (!/^[0-9]{1,2}(\.[0-9])?$/.test(normalized)) return null;
  const value = Math.round(Number(normalized) * 10) / 10;
  return value >= 1 && value <= max ? value : null;
}

/** The announce text as the server will check it (`ChatTextSchema`), null when refused. */
export function announceText(text: string): string | null {
  const parsed = ChatTextSchema.safeParse(text);
  return parsed.success ? parsed.data : null;
}

// --- search ----------------------------------------------------------------------------------

/** Lower case without diacritics (search „lektvar“ finds „Léčivý lektvar“). */
export function searchKey(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLocaleLowerCase('cs')
    .trim();
}

// --- events ---------------------------------------------------------------------------------

/** Invasions the events tab lists (content order); empty without an `events` part. */
export function invasionsOf(catalog: AdminCatalog | null): AdminCatalog['invasions'] {
  return catalog?.invasions ?? [];
}

/** R2.3: the chains of events, started and stopped by the same commands. */
export function chainsOf(catalog: AdminCatalog | null): AdminCatalog['chains'] {
  return catalog?.chains ?? [];
}

// --- command queue and pending results ------------------------------------------------------

/**
 * Read-only panel commands (`ADMIN_QUIET_GM_COMMANDS`: `who`, `player_lookup`, `bug_reports_list`,
 * `bug_report_show`): the chat does not echo their result into the Systém tab (M4.12 §7.8) and the
 * panel does not overwrite its result line with their success (the data itself is the answer);
 * failures are shown in the panel.
 */
export function isQuietCommand(cmd: string): boolean {
  return QUIET_COMMANDS.has(cmd);
}

/** M4.19 with the read-only commands of the tab „Boti“, the players on the atlas of staff, the door for guests (G1) and the accounts (U1). */
const QUIET_COMMANDS: ReadonlySet<string> = new Set([
  ...ADMIN_QUIET_GM_COMMANDS,
  ...BOTS_QUIET_GM_COMMANDS,
  ...STAFF_MAP_QUIET_GM_COMMANDS,
  ...GUESTS_QUIET_GM_COMMANDS,
  ...ACCOUNTS_QUIET_GM_COMMANDS,
]);

/**
 * The panel's `gm_result` parser = `toGmResult`, which keeps the one alternative success key of
 * M4.12 (a permanent ban answers with `ADMIN_GM_BAN_PERMANENT_KEY {name}` instead of
 * `ui.gm.result.banned {name, days}`).
 */
export function toAdminGmResult(value: unknown): GmResultMessage | null {
  return toGmResult(value);
}

/** Commands of the panel waiting for their send slot (≥ `ADMIN_SEND_GAP_MS` apart). */
export class AdminCommandQueue {
  private readonly queue: GmCommandPayload[] = [];
  private lastSentMs = Number.NEGATIVE_INFINITY;

  constructor(private readonly gapMs = ADMIN_SEND_GAP_MS) {}

  get size(): number {
    return this.queue.length;
  }

  enqueue(payload: GmCommandPayload): void {
    // A second identical read-only question (`who`, the same lookup or inbox page) while one
    // waits is the same question.
    if (isQuietCommand(payload.cmd)) {
      const key = JSON.stringify(payload);
      if (this.queue.some((queued) => JSON.stringify(queued) === key)) return;
    }
    // M4.19: „Zastavit test“ works at once, before everything else that waits.
    if (payload.cmd === 'bots_stop') this.queue.unshift(payload);
    else this.queue.push(payload);
  }

  /** M4.19: forgets the waiting commands of this name (a newer one replaces them). */
  drop(cmd: GmCommandName): void {
    this.queue.splice(0, this.queue.length, ...this.queue.filter((entry) => entry.cmd !== cmd));
  }

  /** The next command if its slot has come (it then counts as sent), else null. */
  next(nowMs: number): GmCommandPayload | null {
    if (this.queue.length === 0 || nowMs - this.lastSentMs < this.gapMs) return null;
    this.lastSentMs = nowMs;
    return this.queue.shift() ?? null;
  }

  /** Milliseconds until the next command may go out; null when the queue is empty. */
  nextDueInMs(nowMs: number): number | null {
    if (this.queue.length === 0) return null;
    return Math.max(0, this.lastSentMs + this.gapMs - nowMs);
  }

  /** M4.15: true when a command of this name waits for its slot. */
  has(cmd: GmCommandName): boolean {
    return this.queue.some((payload) => payload.cmd === cmd);
  }

  /** Whether one of the waiting commands is such. */
  some(test: (payload: GmCommandPayload) => boolean): boolean {
    return this.queue.some(test);
  }

  /** True when a command that changes something (not `isQuietCommand`) waits for its slot. */
  hasChange(): boolean {
    return this.queue.some((payload) => !isQuietCommand(payload.cmd));
  }

  clear(): void {
    this.queue.length = 0;
  }
}

/** Which `gm_result` answers a command the panel sent (FIFO per command name). */
export class AdminPendingResults {
  private readonly pending: {
    cmd: GmCommandName;
    sentAtMs: number;
    payload: GmCommandPayload | null;
  }[] = [];

  constructor(private readonly timeoutMs = ADMIN_PENDING_TIMEOUT_MS) {}

  /** A command went out (`payload` is handed back by `take`, e.g. the id of `bug_report_show`). */
  sent(cmd: GmCommandName, nowMs: number, payload: GmCommandPayload | null = null): void {
    this.pending.push({ cmd, sentAtMs: nowMs, payload });
  }

  /** True while a command of the panel waits for its answer. */
  waiting(nowMs: number): boolean {
    this.expire(nowMs);
    return this.pending.length > 0;
  }

  /** Whether one of the commands that wait for their answer is such. */
  some(test: (payload: GmCommandPayload) => boolean, nowMs: number): boolean {
    this.expire(nowMs);
    return this.pending.some(({ payload }) => payload !== null && test(payload));
  }

  /** M4.15: true while a command of this name waits for its answer. */
  waitingFor(cmd: GmCommandName, nowMs: number): boolean {
    this.expire(nowMs);
    return this.pending.some((entry) => entry.cmd === cmd);
  }

  /**
   * True while a command that changes something (not `isQuietCommand`) waits for its answer: the
   * panel shows „Odesílám…“ only then, so a background refresh (`who` after a sanction) never
   * hides the answer just shown.
   */
  waitingForChange(nowMs: number): boolean {
    this.expire(nowMs);
    return this.pending.some((entry) => !isQuietCommand(entry.cmd));
  }

  /** The result answers the oldest waiting command of the same name: true (shown inline). */
  resolve(result: Pick<GmResultMessage, 'cmd'>, nowMs: number): boolean {
    return this.take(result, nowMs) !== null;
  }

  /**
   * Like `resolve`, but hands back the answered command (`payload` null when `sent` got none);
   * null when the result does not answer a command of the panel.
   */
  take(
    result: Pick<GmResultMessage, 'cmd'>,
    nowMs: number,
  ): { payload: GmCommandPayload | null } | null {
    this.expire(nowMs);
    const index = this.pending.findIndex((entry) => entry.cmd === result.cmd);
    if (index < 0) return null;
    const [entry] = this.pending.splice(index, 1);
    return { payload: entry?.payload ?? null };
  }

  /** U1: what the oldest waiting command of this name asked; null = none waits, or it is forgotten. */
  oldest(cmd: GmCommandName, nowMs: number): GmCommandPayload | null {
    this.expire(nowMs);
    return this.pending.find((entry) => entry.cmd === cmd)?.payload ?? null;
  }

  /** U1: such commands go on waiting for their answers, but nobody knows any more what they asked. */
  forget(cmds: readonly GmCommandName[]): void {
    for (const entry of this.pending) if (cmds.includes(entry.cmd)) entry.payload = null;
  }

  clear(): void {
    this.pending.length = 0;
  }

  private expire(nowMs: number): void {
    while (
      this.pending.length > 0 &&
      nowMs - (this.pending[0]?.sentAtMs ?? nowMs) > this.timeoutMs
    ) {
      this.pending.shift();
    }
  }
}
