/**
 * Chat, GM commands, blocks, reports and the moderation poll of the zone room (M4.7,
 * docs/milestones/M4.7.md §6.3–§6.5, ADR 0023, ADR 0024). Keeps `ZoneRoom` thin: the room routes
 * the five social message types here and calls `sendStatus` / `sendWelcome` after `self`,
 * `handleTickReport` after every sim step and `poll` on its moderation interval. World effects
 * (teleport) go through the sim command `gm.teleport`, queued via the host.
 *
 * Privacy: chat text, report notes, report context and GM reasons are never logged.
 *
 * M4.12 (docs/milestones/M4.12.md §6.2–§6.3, ADR 0045): in-game `ban` / `unban` for gm and admin,
 * `player_lookup` (`gm_player`), `mute` / `unmute` of offline characters and the bug report inbox
 * (`bug_reports_list|show|mark` through ZoneAdmin). Sanctions resolve their target in the DB
 * (`findCharacterAccount`), refuse the sender's own ACCOUNT (`self`, also its other characters)
 * and any account of an equal or higher role read from the DB now (`protected`).
 */
import type { Moderation } from '@ronnage/content-schema';
import {
  ADMIN_GM_BAN_PERMANENT_KEY,
  ADMIN_ONLY_GM_COMMANDS,
  ADMIN_TOOLS_LIMITS,
  BOTS_ADMIN_ONLY_COMMANDS,
  type BotsGmCommand,
  type BotsGmRejectReason,
  type AdminToolsGmCommandName,
  type AccountRole,
  bugReportReference,
  type BlockListMessage,
  type ChatPayload,
  type ChatStatusMessage,
  ERROR_CODES,
  EVENT_GM_XP_OFF_KEY,
  GM_REJECT_REASONS,
  GM_SUCCESS_KEYS,
  isBotsGmCommand,
  type GM_TRAVEL_REJECT_REASONS,
  type GmAnnouncementEntry,
  type GmCommandName,
  type GmBugReportFilter,
  type GmBugReportMessage,
  type GmBugReportsMessage,
  type GmBugReportStatus,
  type GmCommandPayload,
  type GmMaintenanceEntry,
  type GmPlayerMessage,
  type GmRejectReason,
  type GmResultMessage,
  type GmWhoMessage,
  type MaintenanceReason,
  type ParseResult,
  type ProtocolError,
  type ReportPlayerPayload,
  type ServerMessages,
  type SocialAction,
  SOCIAL_REJECT_REASONS,
  SOCIAL_SUCCESS_KEYS,
  type SocialRejectReason,
  type SocialResultMessage,
  SYSTEM_MESSAGE_KEYS,
} from '@ronnage/protocol';
import { characterNameKey } from '@ronnage/shared';
import type { Command, EntityId, TickReport } from '@ronnage/sim';
import {
  type AccountsAnswer,
  accountsAuditParams,
  type AccountsCommand,
  AccountsDesk,
  isAccountsCommand,
} from '../accounts-admin';
import {
  type ChatDirectory,
  type ChatParticipant,
  type ChatSender,
  ChatService,
  chatRejection,
  muteActive,
  type RecentSender,
} from '../chat';
import type { BugReportInboxRecord } from '../bug-reports/types';
import type { StoredAnswer } from '../characters/types';
import { type Logger, loggableError } from '../logger';
import type { ServerMetrics } from '../metrics';
import {
  type ActiveMute,
  type AuditEntryInput,
  type AuditRecord,
  type BlockRecord,
  type CharacterAccountRecord,
  isStaff,
  type JoinModerationProfile,
  type ModerationActor,
  type ModerationRepository,
  type ModerationStatus,
  ROLE_RANK,
  type SanctionRecord,
  type StaffStatus,
} from '../moderation/types';

/** The moderation state of one binding (from `joinProfile` in onAuth, kept current here). */
export interface SocialState {
  role: AccountRole;
  mute: ActiveMute | null;
  /** Blocked ACCOUNT ids. */
  blocks: Set<string>;
  /** Oldest first (for `block_list`). */
  blockList: BlockRecord[];
  /** `character.created_at` in epoch ms (stricter chat limits for new characters). */
  createdAtMs: number;
}

/**
 * A Date that may have travelled through the matchmaker: `client.auth` (the onAuth result) is
 * serialised between onAuth and onJoin, so Dates arrive as ISO strings.
 */
function reviveDate(value: Date | string | number): Date {
  return value instanceof Date ? value : new Date(value);
}

/** The binding's state from `client.auth.profile` and `character.created_at` (both revived). */
export function socialStateOf(
  profile: JoinModerationProfile,
  createdAt: Date | string | number,
): SocialState {
  const blockList = profile.blocks.map((b) => ({ ...b, createdAt: reviveDate(b.createdAt) }));
  return {
    role: profile.role,
    mute: profile.mute
      ? { until: profile.mute.until === null ? null : reviveDate(profile.mute.until) }
      : null,
    blocks: new Set(blockList.map((b) => b.blockedAccountId)),
    blockList,
    createdAtMs: reviveDate(createdAt).getTime(),
  };
}

/** Sends typed server messages (a Colyseus client). */
export interface SocialClient {
  /** What `onAuth` read (`ZoneAuth`); absent in tests without a room. */
  readonly auth?: { readonly profileReadAtMs: number } | undefined;
  send<T extends keyof ServerMessages>(type: T, message: ServerMessages[T]): void;
}

/** A binding as seen by the social layer (the room's `Binding` satisfies it structurally). */
export interface SocialMember {
  readonly client: SocialClient;
  readonly accountId: string;
  readonly record: { readonly id: string; readonly name: string };
  readonly entity: EntityId | null;
  social: SocialState;
  /** M4.19 (ADR 0064): a bot of the server: it never writes and nobody can write to it. */
  readonly bot?: boolean;
}

/** The narrow room surface `ZoneSocial` uses. */
export interface ZoneSocialHost {
  /** Spawned, current, non-lingering bindings that are not being kicked. */
  members(): readonly SocialMember[];
  /** True while `member` is still such a binding (re-checked after every await). */
  isLive(member: SocialMember): boolean;
  /** Current position of an entity (undefined when it vanished). */
  positionOf(entity: EntityId): { x: number; z: number } | undefined;
  /** Entities in the AOI of `entity` (sim `visibleTo`). */
  visibleTo(entity: EntityId): readonly EntityId[];
  /** Clears the combat intent of the moved member and queues `gm.teleport`; returns the command. */
  enqueueTeleport(member: SocialMember, x: number, z: number): Command;
  /** Sends `error` and closes the connection (moderated leave: despawn without linger). */
  kick(member: SocialMember, error: ProtocolError, reason: 'kick' | 'ban'): void;
  /** M5 `/gm give`: an item id of the content or the currency id. */
  isGrantable(itemId: string): boolean;
  /**
   * M5 `/gm give`: queues the sim's `inventory.grant` for the member; resolves once the sim
   * refused it or the InventoryService committed / refused the resulting mutation.
   */
  grant(
    member: SocialMember,
    itemId: string,
    qty: number,
    sourceRef: string,
  ): Promise<{ ok: true } | { ok: false; reason: string }>;
  /**
   * M5.1 `/gm event start|stop|xp` (docs/milestones/M5.1.md §7.4): the room's ZoneEvents. Absent =
   * every event command answers `events_disabled`.
   */
  readonly events?: SocialEvents;
  /**
   * M4.10 admin menu (docs/milestones/M4.10.md §7.4, ADR 0037): the room's ZoneAdmin. Absent =
   * `who` answers `error` and the maintenance commands `maintenance_disabled` (always audited).
   */
  readonly admin?: SocialAdmin;
  /**
   * M4.15 staff test mode (docs/milestones/M4.15.md §6.1): the room's ZoneSuper. Absent = `super_mode`
   * answers `super_unavailable`.
   */
  readonly superMode?: SocialSuper;
  /**
   * M4.19 (docs/milestones/M4.19.md §4): the room's ZoneBots. Absent = the `bots_*` commands answer
   * `bots_disabled`.
   */
  readonly bots?: SocialBots;
  /**
   * M4.17 staff travel (docs/milestones/M4.17.md §M24). Absent = `travel` answers `travel_unavailable`.
   */
  readonly travel?: SocialTravel;
  /** Players on the atlas of staff (ADR 0062): the room's ZoneStaffMap. Absent = `map_unavailable`. */
  readonly staffMap?: SocialStaffMap;
}

/** One wish of `map_watch` and the connection it came from. */
export interface StaffMapTicket {
  readonly client: SocialClient;
}

/** The part of ZoneStaffMap `gm_command map_watch` uses; the role, the audit and `gm_result` stay here. */
export interface SocialStaffMap {
  /** A command came in: `off` counts at once, `on` gives the ticket for `start`. */
  wish(member: SocialMember, on: boolean): StaffMapTicket;
  /** After the audit row: sends the first `gm_map`; false = the member is not in the world. */
  start(member: SocialMember, ticket: StaffMapTicket): boolean;
}

/** Outcome of a `bots_*` command (ZoneBots). */
export type SocialBotsOutcome =
  | { readonly ok: true; readonly params?: Record<string, string | number> }
  | {
      readonly ok: false;
      readonly reason: BotsGmRejectReason | 'error';
      readonly params?: Record<string, string | number>;
    };

/** The part of ZoneBots the GM commands use; the role, the audit and `gm_result` stay here. */
export interface SocialBots {
  /** Decides the audit result before anything changes. */
  precheck(member: SocialMember, payload: BotsGmCommand): SocialBotsOutcome;
  /** Does it; `by` = `gm:<name>`. Sends `gm_bots` / `gm_bots_reports` itself. */
  execute(member: SocialMember, payload: BotsGmCommand, by: string): Promise<SocialBotsOutcome>;
}

/** The part of the room `gm_command travel` uses. */
export interface SocialTravel {
  /** Name key of a waystone of a zone this room runs; null = no such stone here. */
  stoneNameKey(zoneId: string, waystone: string): string | null;
  isDead(entity: EntityId): boolean;
  /** Clears the combat intent of the member and queues `travel.jump`; returns the command. */
  enqueueJump(member: SocialMember, waystone: string): Command;
}

/** The three switches as the audit and `gm_result` see them. */
export interface SuperSwitches {
  readonly speed: boolean;
  readonly health: boolean;
  readonly oneHit: boolean;
}

/** Why the server switched the mode off by itself (audit param `by`). */
export type SuperOffCause = 'left' | 'role_lost';

/** `audit_failed` = the audit callback answered the sender already, nothing was changed. */
export type SuperChangeOutcome =
  | { readonly ok: true; readonly switches: SuperSwitches }
  | { readonly ok: false; readonly reason: 'unavailable' | 'audit_failed' };

/** R3: the same for a lent answer (zone-lent-answer.ts). */
export type LendOutcome =
  { readonly ok: true } | { readonly ok: false; readonly reason: 'unavailable' | 'audit_failed' };

/** The part of ZoneSuper (zone-super.ts) the social layer uses. */
export interface SocialSuper {
  change(
    member: SocialMember,
    changes: { [K in keyof SuperSwitches]?: boolean | undefined },
    audit: (switches: SuperSwitches) => Promise<boolean>,
  ): Promise<SuperChangeOutcome>;
  /** R3: `gm_command answer`; `null` gives the lent answer back. */
  lend(
    member: SocialMember,
    answered: StoredAnswer | null,
    audit: () => Promise<boolean>,
  ): Promise<LendOutcome>;
  off(member: SocialMember, by: SuperOffCause): void;
}

/** Outcome of an admin-menu action (ZoneAdmin). */
export type SocialAdminOutcome =
  | { readonly ok: true; readonly params?: Record<string, string | number> }
  | {
      readonly ok: false;
      readonly reason: Extract<
        GmRejectReason,
        'maintenance_open' | 'no_maintenance' | 'maintenance_disabled' | 'error'
      >;
      readonly params?: Record<string, string | number>;
    };

/**
 * The part of ZoneAdmin the GM commands use (M4.10). Role, `admin_only`, the audit rows and the
 * `gm_result` stay in ZoneSocial; ZoneAdmin only reads the room and talks to the P1.2 repository.
 */
export interface SocialAdmin {
  /** U1: current level of an entity. */
  levelOf(entity: EntityId): number;
  /** `gm_who` for the zone (sorted, capped at `ADMIN_LIMITS.maxWhoEntries`). */
  who(): GmWhoMessage;
  /** Decides the audit result of a maintenance command (nothing is written). */
  precheck(kind: 'announce' | 'cancel'): Promise<SocialAdminOutcome>;
  announce(inS: number, reason: MaintenanceReason | null, by: string): Promise<SocialAdminOutcome>;
  cancel(by: string): Promise<SocialAdminOutcome>;
  /** M4.12: false = the inbox commands answer `bug_reports_disabled` (always audited). */
  bugReportsEnabled(): boolean;
  /** M4.12: one inbox page with the counts; rejects on a DB error. */
  bugReportsPage(filter: {
    status: GmBugReportFilter;
    before?: string | undefined;
    limit: number;
  }): Promise<GmBugReportsMessage>;
  /** M4.12: one report (null = unknown); rejects on a DB error. */
  findBugReport(id: string): Promise<BugReportInboxRecord | null>;
  /** M4.12: `gm_bug_report` for a report just read (re-reads the counts); rejects on a DB error. */
  bugReportMessage(record: BugReportInboxRecord): Promise<GmBugReportMessage>;
  /** M4.12 round 2: false = `maintenance_history` answers `maintenance_disabled` (audited). */
  maintenanceHistoryEnabled(): boolean;
  /** M4.12 round 2: the last maintenance windows, newest first; rejects on a DB error. */
  maintenanceHistory(limit: number): Promise<GmMaintenanceEntry[]>;
  /** M4.12: sets the status (one retry on a lost version race); never rejects. */
  markBugReport(
    record: BugReportInboxRecord,
    status: GmBugReportStatus,
  ): Promise<
    | { readonly ok: true; readonly message: GmBugReportMessage }
    | { readonly ok: false; readonly reason: 'bug_report_not_found' | 'error' }
  >;
}

/** Outcome of an event action (ZoneEvents `EventActionOutcome`). */
export type SocialEventOutcome =
  | { readonly ok: true; readonly nameKey?: string; readonly factor?: number }
  | {
      readonly ok: false;
      readonly reason: Extract<
        GmRejectReason,
        | 'unknown_event'
        | 'event_running'
        | 'no_event'
        | 'invalid_factor'
        | 'events_disabled'
        | 'server_closed'
        | 'error'
      >;
      readonly params?: Record<string, string | number>;
    };

/** The part of ZoneEvents the GM commands use. */
export interface SocialEvents {
  precheck(
    action:
      | { kind: 'start'; eventId: string }
      | { kind: 'stop'; eventId?: string | undefined }
      | { kind: 'xp'; factor: number | null },
  ): SocialEventOutcome;
  startInvasion(eventId: string, source: 'gm', by: string): Promise<SocialEventOutcome>;
  stopInvasion(reason: 'gm', by: string, eventId?: string): Promise<SocialEventOutcome>;
  setManualXp(factor: number | null, by: string): Promise<SocialEventOutcome>;
}

export interface ZoneSocialDeps {
  readonly zoneId: string;
  /** Content part `moderation`; undefined = chat, block and report are disabled. */
  readonly rules: Moderation | undefined;
  readonly repository: ModerationRepository;
  readonly metrics: ServerMetrics;
  readonly log: Logger;
  /** Wall clock (epoch ms); the room passes `Date.now`. */
  readonly now: () => number;
  /**
   * The room runs the moderation poll (MODERATION_POLL_INTERVAL_S > 0), so role changes reach
   * live members within one interval. Then a GM command of a member whose cached role is
   * `player` is refused without a DB read (ADR 0024 §3); without the poll the role is read on
   * every command. Optional for older fixtures; default false (always read).
   */
  readonly moderationPollEnabled?: boolean;
}

/** Message types the room hands to `ZoneSocial`. */
export const SOCIAL_MESSAGES = ['chat', 'gm_command', 'block', 'unblock', 'report_player'] as const;

type SocialMessage = Extract<ParseResult, { ok: true; type: (typeof SOCIAL_MESSAGES)[number] }>;

const SOCIAL_TYPES: ReadonlySet<string> = new Set(SOCIAL_MESSAGES);

/** True for the message types the room hands to `ZoneSocial` (never to the sim). */
export function isSocialMessage(
  message: Extract<ParseResult, { ok: true }>,
): message is SocialMessage {
  return SOCIAL_TYPES.has(message.type);
}

/**
 * How long a change made in the game is kept for connections that are still joining: a seat waits 15 s for its owner, the rest
 * is reserve.
 */
const JOINING_NEWS_MS = 10 * 60_000;

/** The last mute or unmute of an account the room knows of, for a join whose profile was read before it. */
interface MuteNews {
  readonly atMs: number;
  readonly mute: ActiveMute | null;
  /** The whole truth (an unmute, the database); otherwise a mute on top of what the profile knows. */
  readonly isWhole: boolean;
}

/** Forgets what is too old to matter to anybody who joins now. */
function forgetOld<T>(news: Map<string, T>, atMsOf: (entry: T) => number, nowMs: number): void {
  for (const [accountId, entry] of news) {
    if (nowMs - atMsOf(entry) > JOINING_NEWS_MS) news.delete(accountId);
  }
}

/**
 * How long a place is kept for a guest who was let in and has not appeared (G1). He does within a tick or, after a quick return, once his
 * last save is done; whoever closed the page in between gives the place back after this.
 */
const GUEST_COMING_MS = 10_000;

/** Where a guest stood when he was seen there first (G1). */
interface Standing {
  /** A new connection of his begins to count anew. */
  readonly client: SocialClient;
  readonly x: number;
  readonly z: number;
  readonly sinceMs: number;
}

/** Polled account ids per `statuses` call (the repository's limit). */
const POLL_CHUNK = 1000;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
/** At most one "gm command refused" warning per account per this window (metric counts all). */
const GM_REFUSAL_LOG_INTERVAL_MS = 60_000;
/** Above this many remembered accounts, expired refusal-log entries are swept. */
const GM_REFUSAL_LOG_SWEEP_SIZE = 1000;

/**
 * `mutedUntil` of `chat_status` (and M4.10 `gm_who`): null = not muted, 0 = without end, else
 * epoch ms.
 */
export function mutedUntilOf(mute: ActiveMute | null, nowMs: number): number | null {
  if (!mute || !muteActive(mute, nowMs)) return null;
  return mute.until === null ? 0 : mute.until.getTime();
}

/** The later of two mutes (a permanent one wins). */
function laterMute(a: ActiveMute | null, b: ActiveMute | null): ActiveMute | null {
  if (!a) return b;
  if (!b) return a;
  if (a.until === null || b.until === null) return { until: null };
  return a.until.getTime() >= b.until.getTime() ? a : b;
}

/**
 * M4.12 `gm_player.bannedUntil`: null = not banned, 0 = permanent (`banned_until` in the year 9999,
 * `PERMANENT_BAN_UNTIL`), else epoch ms.
 */
export function bannedUntilOf(bannedUntil: Date | null): number | null {
  if (bannedUntil === null) return null;
  return bannedUntil.getUTCFullYear() >= 9999 ? 0 : bannedUntil.getTime();
}

/** M4.12 `gm_player.sanctions`: newest first, at most `ADMIN_TOOLS_LIMITS.maxSanctionEntries`. */
export function sanctionEntriesOf(
  sanctions: readonly SanctionRecord[],
): GmPlayerMessage['sanctions'] {
  return sanctions.slice(0, ADMIN_TOOLS_LIMITS.maxSanctionEntries).map((sanction) => ({
    kind: sanction.kind,
    createdAt: sanction.createdAt.getTime(),
    expiresAt: sanction.expiresAt === null ? null : sanction.expiresAt.getTime(),
    revokedAt: sanction.revokedAt === null ? null : sanction.revokedAt.getTime(),
    by: sanction.createdByLabel,
    reason: sanction.reason,
  }));
}

/**
 * M4.12 round 2 `gm_announcements.entries`: applied `announce` audit rows (newest first) with a
 * string `params.text`; other rows are skipped, at most `ADMIN_TOOLS_LIMITS.maxAnnouncementHistory`.
 */
export function announcementEntriesOf(rows: readonly AuditRecord[]): GmAnnouncementEntry[] {
  const entries: GmAnnouncementEntry[] = [];
  for (const row of rows) {
    const text = row.params.text;
    if (row.command !== 'announce' || !row.applied || typeof text !== 'string') continue;
    entries.push({ at: row.createdAt.getTime(), by: row.actorLabel, text });
    if (entries.length >= ADMIN_TOOLS_LIMITS.maxAnnouncementHistory) break;
  }
  return entries;
}

/**
 * Audit target of a character resolved in the DB. A deleted one is labelled as in the CLI
 * (`resolveTarget`), so the audit tells it from a later owner of the same name (M4.11).
 */
function targetRefOf(target: CharacterAccountRecord): SanctionTarget {
  return {
    accountId: target.accountId,
    label: target.deleted ? `${target.name} (deleted)` : target.name,
    name: target.name,
  };
}

const muteKey = (mute: ActiveMute | null): string =>
  mute === null ? 'none' : mute.until === null ? 'permanent' : String(mute.until.getTime());

/** Who a block / report is about: online, or the author of a recent chat line. */
type SocialTarget = RecentSender & { readonly bot?: true };

export class ZoneSocial {
  /** Null when the bundle has no `moderation` part (chat disabled). */
  readonly chat: ChatService | null;
  /** U1: null without `repository.people`. */
  private readonly accounts: AccountsDesk | null;
  /** Queued teleports waiting for their TickReport outcome. */
  private readonly teleports = new Map<Command, PendingTeleport>();
  /** M4.17: queued staff trips to a waystone, likewise. */
  private readonly jumps = new Map<Command, PendingJump>();
  private polling = false;
  /**
   * Local moderation changes vs the poll (M4.7 §6.4): every in-room change of an account's mute
   * or role (GM mute/unmute, the role re-read on a GM command) gets the next sequence number. A
   * poll records the sequence when it starts and leaves the mute and role of accounts changed
   * since then alone: its snapshot may predate the change (read before the GM's write committed).
   */
  private localChangeSeq = 0;
  private readonly localChangeOf = new Map<string, number>();
  /**
   * Accounts banned in game -> epoch ms right after the ban committed. A connection whose join
   * profile was read before that (it is still joining, so `membersOfAccount` misses it) is refused
   * by the room (`bannedSince`); an unban removes the entry.
   */
  private readonly bannedAtMs = new Map<string, number>();
  /** The same for mutes: account id -> what `sendStatus` puts right in a profile that is older. */
  private readonly muteNews = new Map<string, MuteNews>();
  /** Accounts whose password was reset -> when: whoever proved himself before that is turned away (ADR 0018, addendum). */
  private readonly passwordChangedAtMs = new Map<string, number>();
  /** Account id -> epoch ms of its last logged GM refusal (log throttle, not a decision input). */
  private readonly gmRefusalLoggedAt = new Map<string, number>();
  /** G1: guests at the last poll. */
  private readonly standing = new WeakMap<SocialMember, Standing>();
  /** G1: guests who were let in and do not stand in the world yet: account id -> when. */
  private readonly comingGuests = new Map<string, number>();

  constructor(
    private readonly deps: ZoneSocialDeps,
    private readonly host: ZoneSocialHost,
  ) {
    this.chat = deps.rules ? new ChatService(deps.rules, deps.now) : null;
    const { people } = deps.repository;
    this.accounts = people
      ? new AccountsDesk(
          people,
          { members: () => host.members(), levelOf: (entity) => host.admin?.levelOf(entity) },
          { bannedUntil: bannedUntilOf, mutedUntil: (mute) => mutedUntilOf(mute, deps.now()) },
          deps.now,
        )
      : null;
    if (!deps.rules) {
      deps.log.warn('content has no moderation part: chat, block and report are disabled');
    }
    deps.repository.passwordChanges.listen((accountId) => this.onPasswordChanged(accountId));
  }

  /**
   * A password reset ends every game of the account, also one waiting for its reconnection: the way of a kick, with
   * `error 4004`, after which the client asks for a new sign-in. A character in combat linger has no connection left, and
   * coming back to it needs a token of the new password.
   */
  private onPasswordChanged(accountId: string): void {
    const nowMs = this.deps.now();
    forgetOld(this.passwordChangedAtMs, (atMs) => atMs, nowMs);
    this.passwordChangedAtMs.set(accountId, nowMs);
    const members = this.membersOfAccount(accountId);
    for (const member of members) this.host.kick(member, ERROR_CODES.unauthorized, 'kick');
    if (members.length === 0) return;
    this.deps.log.info(
      { accountId, connections: members.length },
      'password reset: the running games of the account ended',
    );
  }

  /**
   * True when the account was banned in game after `profileReadAtMs` (`ZoneAuth.profileReadAtMs`),
   * so the joining connection's profile does not know the ban yet.
   */
  bannedSince(accountId: string, profileReadAtMs: number): boolean {
    const at = this.bannedAtMs.get(accountId);
    return at !== undefined && at >= profileReadAtMs;
  }

  /** Why a join whose account was read at `profileReadAtMs` is turned away before it takes a character over, null = it is not. */
  refusalSince(accountId: string, profileReadAtMs: number): ProtocolError | null {
    if (this.bannedSince(accountId, profileReadAtMs)) return ERROR_CODES.banned;
    const changedAtMs = this.passwordChangedAtMs.get(accountId) ?? -Infinity;
    if (changedAtMs >= profileReadAtMs) return ERROR_CODES.unauthorized;
    return this.guestRefusal(accountId);
  }

  // --- guests (G1, ADR 0098, docs/modules/guests.md) ---------------------------------------------

  /**
   * 4011 / 4012 for a guest who comes in anew. A second tab of one who is inside takes his character over. Whoever is let in has his place at
   * once: his character spawns a tick later, and any number of connections may arrive in between.
   */
  private guestRefusal(accountId: string): ProtocolError | null {
    const { repository, metrics } = this.deps;
    if (this.membersOfAccount(accountId).length > 0) return null;
    const nowMs = this.deps.now();
    for (const [coming, atMs] of this.comingGuests) {
      if (nowMs - atMs > GUEST_COMING_MS) this.comingGuests.delete(coming);
    }
    const others = this.comingGuests.size - (this.comingGuests.has(accountId) ? 1 : 0);
    const refusal = repository.guests.refusal(accountId, this.guestMembers().length + others);
    if (refusal) {
      const reason = refusal === ERROR_CODES.guest_closed ? 'closed' : 'full';
      metrics.guestRefused.inc({ reason });
    } else if (repository.guests.isGuest(accountId)) {
      this.comingGuests.set(accountId, nowMs);
    }
    return refusal;
  }

  /** Without those who linger after a fight or have not spawned yet (`comingGuests`). */
  private guestMembers(): SocialMember[] {
    return this.host
      .members()
      .filter(({ accountId }) => this.deps.repository.guests.isGuest(accountId));
  }

  private isSilent({ accountId, record }: SocialMember): boolean {
    return this.deps.repository.guests.isSilent(accountId, record.name);
  }

  /** `gm_who`: for a guest a ban is final, so the staff has to see who is one. */
  private whoWithGuests(message: GmWhoMessage): GmWhoMessage {
    const guests = new Set(this.guestMembers().map(({ entity }) => entity));
    if (guests.size === 0) return message;
    return {
      ...message,
      players: message.players.map((entry) =>
        guests.has(entry.entityId) ? { ...entry, guest: true } : entry,
      ),
    };
  }

  /** With every poll: counts the guests, and whoever stands on one spot for too long makes room (4013). */
  private checkGuests(): void {
    const { repository, metrics, log } = this.deps;
    const nowMs = this.deps.now();
    const guests = this.guestMembers();
    for (const member of guests) {
      const at = member.entity === null ? undefined : this.host.positionOf(member.entity);
      if (!at) continue;
      const last = this.standing.get(member);
      if (last?.client !== member.client || last.x !== at.x || last.z !== at.z) {
        this.standing.set(member, { client: member.client, x: at.x, z: at.z, sinceMs: nowMs });
      } else if (nowMs - last.sinceMs >= repository.guests.idleMs) {
        metrics.guestRefused.inc({ reason: 'idle' });
        log.info({ accountId: member.accountId }, 'guest stood still for too long');
        this.host.kick(member, ERROR_CODES.guest_idle, 'kick');
      }
    }
    metrics.guests.set(this.guestMembers().length);
  }

  /**
   * `guests {open?}`: the audit row, then the switch, then `gm_guests` and `gm_result ok {open}`. Closing ends nobody's game.
   */
  private async guestsCommand(run: GmRun, open: boolean | undefined): Promise<void> {
    const { guests } = this.deps.repository;
    if (!(await this.audit(run, null, 'ok', true))) return;
    try {
      const now = new Date(this.deps.now());
      // The numbers first: when they cannot be read, nothing has changed yet.
      const numbers = await guests.numbers(now);
      if (open !== undefined) await guests.setOpen(open, this.actorOf(run).label, now);
      if (this.host.isLive(run.gm)) {
        run.gm.client.send('gm_guests', {
          open: guests.open,
          present: this.guestMembers().length,
          max: guests.max,
          ...numbers,
        });
      }
    } catch (err) {
      this.deps.log.error({ err: loggableError(err), cmd: run.cmd }, 'gm guests failed');
      await this.auditFailure(run, null, 'error');
      this.gmFinish(run, 'error');
      return;
    }
    this.gmFinish(run, 'ok', { open: guests.open ? 'yes' : 'no' });
  }

  /** Routes one validated social message of a spawned member. */
  handle(member: SocialMember, message: SocialMessage): void {
    switch (message.type) {
      case 'chat':
        this.onChat(member, message.data);
        return;
      case 'gm_command':
        this.background('gm_command', this.onGmCommand(member, message.data));
        return;
      case 'block':
        this.background('block', this.onBlock(member, message.data.name));
        return;
      case 'unblock':
        this.background('unblock', this.onUnblock(member, message.data.name));
        return;
      case 'report_player':
        this.background('report_player', this.onReport(member, message.data));
        return;
    }
  }

  /** Async handlers never reject into the room (a bug is logged, the client gets no answer). */
  private background(type: string, task: Promise<void>): void {
    task.catch((err: unknown) => {
      this.deps.log.error({ err: loggableError(err), type }, 'social handler failed');
    });
  }

  /** A social message of a client without a spawned character: only `chat` is answered. */
  rejectWithoutEntity(client: SocialClient, type: SocialMessage['type']): boolean {
    if (type !== 'chat') return false;
    client.send('chat_rejected', chatRejection('invalid'));
    return true;
  }

  /**
   * `chat_status` + `block_list` to the member's client: right after every `self`, so this is also where a connection hears what
   * happened to its account between `onAuth` and now.
   */
  sendStatus(member: SocialMember): void {
    this.comingGuests.delete(member.accountId); // G1: he stands in the world and is counted there
    const joinedAtMs = member.client.auth?.profileReadAtMs ?? Infinity;
    if ((this.passwordChangedAtMs.get(member.accountId) ?? -Infinity) >= joinedAtMs) {
      this.host.kick(member, ERROR_CODES.unauthorized, 'kick');
      return;
    }
    const news = this.muteNews.get(member.accountId);
    if (news && news.atMs >= joinedAtMs) {
      member.social.mute = news.isWhole ? news.mute : laterMute(member.social.mute, news.mute);
    }
    this.sendChatStatus(member);
    member.client.send('block_list', this.blockListOf(member));
  }

  /** `system_msg system.welcome` (after spawn and takeover, not after a reconnect). */
  sendWelcome(member: SocialMember): void {
    member.client.send('system_msg', { i18nKey: SYSTEM_MESSAGE_KEYS.welcome });
  }

  /** Answers queued GM teleports once the sim ran them (called after every `sim.step()`). */
  handleTickReport(report: TickReport): void {
    if (this.teleports.size === 0 && this.jumps.size === 0) return;
    for (const { command, result } of report.commands) {
      const jump = this.jumps.get(command);
      if (jump) {
        this.jumps.delete(command);
        if (result.ok) this.gmFinish(jump.run, 'ok', { name: jump.nameKey });
        else void this.jumpFailed(jump, result.reason);
        continue;
      }
      const pending = this.teleports.get(command);
      if (!pending) continue;
      this.teleports.delete(command);
      if (result.ok) this.teleportDone(pending);
      else void this.teleportFailed(pending, result.reason);
    }
  }

  // --- chat ------------------------------------------------------------------------------------

  private onChat(member: SocialMember, payload: ChatPayload): void {
    const { metrics } = this.deps;
    // M4.19: a bot never writes, whatever its service sends.
    if (!this.chat || member.entity === null || member.bot) {
      metrics.chatRejected.inc({ reason: 'invalid' });
      member.client.send('chat_rejected', chatRejection('invalid'));
      return;
    }
    if (this.isSilent(member)) {
      metrics.chatRejected.inc({ reason: 'guest' });
      member.client.send('chat_rejected', chatRejection('guest'));
      return;
    }
    const sender: ChatSender = {
      ...this.participantOf(member, member.entity),
      blockedNameKeys: new Set(member.social.blockList.map((b) => characterNameKey(b.blockedName))),
      createdAtMs: member.social.createdAtMs,
      mute: member.social.mute,
    };
    const outcome = this.chat.send(sender, payload, this.directory());
    if (outcome.kind === 'rejected') {
      metrics.chatRejected.inc({ reason: outcome.message.reason });
      member.client.send('chat_rejected', outcome.message);
      return;
    }
    metrics.chatMessages.inc({ channel: outcome.message.channel });
    const byCharacter = new Map(this.host.members().map((m) => [m.record.id, m]));
    for (const recipient of outcome.recipients) {
      byCharacter.get(recipient.characterId)?.client.send('chat_message', outcome.message);
    }
    member.client.send('chat_message', outcome.echo);
  }

  private participantOf(member: SocialMember, entity: EntityId): ChatParticipant {
    return {
      entity,
      characterId: member.record.id,
      accountId: member.accountId,
      name: member.record.name,
      nameKey: characterNameKey(member.record.name),
      role: member.social.role,
      blocks: member.social.blocks,
      silent: this.isSilent(member),
    };
  }

  /** The chat's view of the room (online, spawned, non-lingering members; M4.19: without bots). */
  private directory(): ChatDirectory {
    const members = this.host.members().filter((member) => !member.bot);
    const participants = (list: readonly SocialMember[]) =>
      list.flatMap((m) => (m.entity === null ? [] : [this.participantOf(m, m.entity)]));
    return {
      byNameKey: (nameKey) => {
        const found = members.find((m) => characterNameKey(m.record.name) === nameKey);
        return found && found.entity !== null ? this.participantOf(found, found.entity) : undefined;
      },
      nearby: (entity, radiusM) => {
        const origin = this.host.positionOf(entity);
        if (!origin) return [];
        const visible = new Set(this.host.visibleTo(entity));
        const r2 = radiusM * radiusM;
        return participants(
          members.filter((m) => {
            if (m.entity === null || m.entity === entity || !visible.has(m.entity)) return false;
            const at = this.host.positionOf(m.entity);
            if (!at) return false;
            const dx = at.x - origin.x;
            const dz = at.z - origin.z;
            return dx * dx + dz * dz <= r2;
          }),
        );
      },
      everyone: () => participants(members),
    };
  }

  // --- GM commands (ADR 0024) ------------------------------------------------------------------

  private async onGmCommand(gm: SocialMember, payload: GmCommandPayload): Promise<void> {
    const { repository, log } = this.deps;
    const { cmd } = payload;
    const run: GmRun = { gm, cmd, role: 'player', params: paramsOf(payload) };

    // 1. Role and ban. A cached `player` with the poll running is refused without a DB read
    // (promotions reach the member within MODERATION_POLL_INTERVAL_S); staff (so demotions and
    // bans apply at once) and every member without the poll are re-read on every command.
    if (gm.social.role === 'player' && this.deps.moderationPollEnabled === true) {
      this.gmRefuse(run, 'cached');
      return;
    }
    // Before the first await: closing the atlas wins over an opening that still waits for the DB.
    const mapTicket =
      payload.cmd === 'map_watch' ? this.host.staffMap?.wish(gm, payload.on) : undefined;
    let status: StaffStatus | null;
    try {
      status = await repository.staffStatusOf(gm.accountId, new Date(this.deps.now()));
    } catch (err) {
      log.error(
        { err: loggableError(err), accountId: gm.accountId, cmd },
        'gm command: role check failed',
      );
      this.gmFinish(run, 'error');
      return;
    }
    if (status !== null && status.bannedUntil !== null) {
      // Banned staff lose their powers now, not at the next poll; the connection goes the same
      // way the poll would close it (4008).
      this.gmRefuse(run, 'banned');
      for (const member of this.membersOfAccount(gm.accountId)) {
        this.host.kick(member, ERROR_CODES.banned, 'ban');
      }
      return;
    }
    const role = status?.role ?? null;
    if (role === null || !isStaff(role)) {
      if (role !== null) this.refreshRole(gm, role);
      this.gmRefuse(run, 'not_staff');
      return;
    }
    run.role = role;
    this.refreshRole(gm, role);

    if (payload.cmd === 'announce') {
      if (!(await this.audit(run, null, 'ok', true))) return;
      this.announce(gm, payload.text);
      this.gmFinish(run, 'ok');
      return;
    }

    // M5.1 (docs/milestones/M5.1.md §7.4): `/gm event start|stop|xp` have no target.
    if (
      payload.cmd === 'event_start' ||
      payload.cmd === 'event_stop' ||
      payload.cmd === 'event_xp'
    ) {
      await this.eventCommand(run, payload);
      return;
    }

    // M4.10 (docs/milestones/M4.10.md §7.4): admin menu commands without a target.
    if (
      payload.cmd === 'who' ||
      payload.cmd === 'maintenance_announce' ||
      payload.cmd === 'maintenance_cancel'
    ) {
      await this.adminCommand(run, payload);
      return;
    }

    // M4.12 (docs/milestones/M4.12.md §6): in-game ban/unban, account lookup, bug report inbox.
    if (
      payload.cmd === 'ban' ||
      payload.cmd === 'unban' ||
      payload.cmd === 'player_lookup' ||
      payload.cmd === 'bug_reports_list' ||
      payload.cmd === 'bug_report_show' ||
      payload.cmd === 'bug_report_mark' ||
      payload.cmd === 'announce_history' ||
      payload.cmd === 'maintenance_history'
    ) {
      await this.adminToolsCommand(run, payload);
      return;
    }

    // M4.15 (docs/milestones/M4.15.md §6): staff test mode of the own character, no target.
    if (payload.cmd === 'super_mode') {
      await this.superCommand(run, payload);
      return;
    }
    // R3 (docs/milestones/R3.md §4.5): the own character plays with a lent answer.
    if (payload.cmd === 'answer') {
      await this.answerCommand(run, payload);
      return;
    }
    // M4.17 (docs/milestones/M4.17.md §M24): the own character jumps to a waystone.
    if (payload.cmd === 'travel') {
      await this.travelCommand(run, payload);
      return;
    }

    // M4.19 (docs/milestones/M4.19.md §4): bots of the server, no target.
    if (isBotsGmCommand(payload)) {
      await this.botsCommand(run, payload);
      return;
    }

    // ADR 0062: everybody of the zone on the atlas of staff, no target.
    if (payload.cmd === 'map_watch') {
      await this.mapWatchCommand(run, payload.on, mapTicket);
      return;
    }

    // G1 (docs/milestones/G1.md): the door for guests, no target.
    if (payload.cmd === 'guests') {
      await this.guestsCommand(run, payload.open);
      return;
    }

    // U1 (docs/milestones/U1.md): people behind the characters, admin only.
    if (isAccountsCommand(payload)) {
      await this.accountsCommand(run, payload);
      return;
    }

    // 2. Target: online (kick, teleport, summon, give); M4.12 mute/unmute also offline.
    const typed = payload.target;
    const online = this.memberByName(typed);
    // An explicit `account` that is not the online owner's means a former owner of the name.
    const account =
      payload.cmd === 'mute' || payload.cmd === 'unmute' ? payload.account : undefined;
    const target =
      online && account !== undefined && !online.accountId.startsWith(account) ? undefined : online;
    if (!target) {
      if (payload.cmd === 'mute' || payload.cmd === 'unmute') {
        await this.offlineSanction(run, payload);
        return;
      }
      if (await this.audit(run, { label: typed }, 'not_found', false)) {
        this.gmFinish(run, 'not_found', { name: typed });
      }
      return;
    }
    const targetRef = {
      accountId: target.accountId,
      label: target.record.name,
      name: target.record.name,
    };
    run.target = target;
    if (payload.cmd === 'give') {
      // M5 (M5.md §6.6): giving is harmless, so `self` is allowed and rank protection does not apply.
      await this.give(run, target, targetRef, payload.itemId, payload.qty);
      return;
    }
    // M4.12: sanctions refuse the own ACCOUNT (also its other character); kick/teleport/summon
    // keep the character rule.
    const sanction = cmd === 'mute' || cmd === 'unmute';
    if (target.record.id === gm.record.id || (sanction && target.accountId === gm.accountId)) {
      if (await this.audit(run, targetRef, 'self', false)) this.gmFinish(run, 'self');
      return;
    }
    if (cmd !== 'teleport_to') {
      let targetRole: AccountRole | null;
      try {
        targetRole = await repository.roleOf(target.accountId);
      } catch (err) {
        log.error(
          { err: loggableError(err), accountId: gm.accountId, cmd },
          'gm command: target role check failed',
        );
        this.gmFinish(run, 'error');
        return;
      }
      if (targetRole === null) {
        if (await this.audit(run, { label: typed }, 'not_found', false)) {
          this.gmFinish(run, 'not_found', { name: typed });
        }
        return;
      }
      if (ROLE_RANK[targetRole] >= ROLE_RANK[role]) {
        if (await this.audit(run, targetRef, 'protected', false)) {
          this.gmFinish(run, 'protected', { name: target.record.name });
        }
        return;
      }
    }

    // 3. Effect, audit first.
    switch (payload.cmd) {
      case 'kick':
        if (!(await this.audit(run, targetRef, 'ok', true))) return;
        if (this.host.isLive(target)) this.host.kick(target, ERROR_CODES.kicked, 'kick');
        this.gmFinish(run, 'ok', { name: target.record.name });
        return;
      case 'mute':
        await this.mute(run, targetRef, payload.minutes, payload.reason ?? null);
        return;
      case 'unmute':
        await this.unmute(run, targetRef);
        return;
      case 'teleport_to':
      case 'summon':
        if (!(await this.audit(run, targetRef, 'ok', true))) return;
        this.teleport(run, target);
        return;
    }
  }

  /**
   * U1 (ADR 0106) `accounts_list`, `account_show`, `account_items`: a `gm` gets `admin_only`; for an admin the audit row first, then the read, then
   * the answer to him alone. Nobody there, a read that failed, or a role lost while it ran: a second row. `run.params` and the log never hold an address or the search text.
   */
  private async accountsCommand(run: GmRun, payload: AccountsCommand): Promise<void> {
    const target =
      payload.cmd === 'accounts_list'
        ? null
        : { accountId: payload.account, label: payload.account.slice(0, 8) };
    if (run.role !== 'admin') {
      if (await this.audit(run, target, 'admin_only', false)) this.gmFinish(run, 'admin_only');
      return;
    }
    if (!this.accounts) {
      if (await this.audit(run, target, 'error', false)) this.gmFinish(run, 'error');
      return;
    }
    if (!(await this.audit(run, target, 'ok', true))) return;
    let answer: AccountsAnswer | null;
    try {
      answer = await this.accounts.answer(payload);
    } catch (err) {
      this.deps.log.error({ err: loggableError(err), cmd: run.cmd }, 'gm accounts: read failed');
      await this.auditFailure(run, target, 'error');
      this.gmFinish(run, 'error');
      return;
    }
    // The database may have taken seconds, and the room may know by now that he is no admin any more.
    const { role } = run.gm.social;
    if (role !== 'admin') {
      const reason = isStaff(role) ? 'admin_only' : 'forbidden';
      run.role = role;
      await this.auditFailure(run, target, reason);
      this.gmFinish(run, reason);
      return;
    }
    if (answer === null) {
      await this.auditFailure(run, target, 'account_not_found');
      this.gmFinish(run, 'account_not_found');
      return;
    }
    if (this.host.isLive(run.gm)) run.gm.client.send(answer.type, answer.message);
    this.gmFinish(run, 'ok', answer.count === undefined ? undefined : { count: answer.count });
  }

  /**
   * M4.15 `super_mode {speed?, health?, oneHit?}` (docs/milestones/M4.15.md §6.1): no switch →
   * `super_nothing`; character not in the zone → `super_unavailable`; then ZoneSuper: audit row of the
   * resulting state first, sim command, `super_state`, and `gm_result ok` with the state.
   */
  private async superCommand(
    run: GmRun,
    payload: Extract<GmCommandPayload, { cmd: 'super_mode' }>,
  ): Promise<void> {
    const { speed, health, oneHit } = payload;
    if (speed === undefined && health === undefined && oneHit === undefined) {
      this.gmFinish(run, 'super_nothing');
      return;
    }
    const { superMode } = this.host;
    if (!superMode) {
      this.gmFinish(run, 'super_unavailable');
      return;
    }
    let audited: GmRun | null = null;
    const outcome = await superMode.change(run.gm, { speed, health, oneHit }, (switches) => {
      audited = { ...run, params: { ...switches } };
      return this.audit(audited, null, 'ok', true);
    });
    if (outcome.ok) {
      const word = (on: boolean) => (on ? 'on' : 'off');
      this.gmFinish(run, 'ok', {
        speed: word(outcome.switches.speed),
        health: word(outcome.switches.health),
        oneHit: word(outcome.switches.oneHit),
      });
      return;
    }
    if (outcome.reason === 'audit_failed') return; // `audit` answered `error`
    if (audited) await this.auditFailure(audited, null, 'super_unavailable');
    this.gmFinish(run, 'super_unavailable');
  }

  /**
   * R3 `answer {answer | null, rank}` (docs/milestones/R3.md §4.5): not in the zone or a class without answers → `answer_unavailable`; then the audit
   * row, the sim command, `branch_state` (feature `answers`) and `gm_result ok`.
   */
  private async answerCommand(
    run: GmRun,
    { answer, rank }: Extract<GmCommandPayload, { cmd: 'answer' }>,
  ): Promise<void> {
    const answered = answer === null ? null : { answer, rank };
    const audited: GmRun = { ...run, params: answered ?? { answer: null } };
    let isAudited = false;
    const outcome = await this.host.superMode?.lend(run.gm, answered, async () => {
      isAudited = await this.audit(audited, null, 'ok', true);
      return isAudited;
    });
    if (outcome?.ok) {
      this.gmFinish(run, 'ok', { answer: answer ?? 'none', rank: answered?.rank ?? 0 });
      return;
    }
    if (outcome?.reason === 'audit_failed') return; // `audit` answered `error`
    if (isAudited) await this.auditFailure(audited, null, 'answer_unavailable');
    this.gmFinish(run, 'answer_unavailable');
  }

  /**
   * M4.19 `bots_*` (docs/milestones/M4.19.md §4): changes are for the admin only; like the maintenance
   * commands the precheck decides the audit result, the row is written first, and a refusal decided
   * later gets a second row.
   */
  private async botsCommand(run: GmRun, payload: BotsGmCommand): Promise<void> {
    const { bots } = this.host;
    if (BOTS_ADMIN_ONLY_COMMANDS.includes(payload.cmd) && run.role !== 'admin') {
      if (await this.audit(run, null, 'admin_only', false)) this.gmFinish(run, 'admin_only');
      return;
    }
    const check: SocialBotsOutcome = bots
      ? bots.precheck(run.gm, payload)
      : { ok: false, reason: 'bots_disabled' };
    if (!(await this.audit(run, null, check.ok ? 'ok' : check.reason, check.ok))) return;
    if (!check.ok || !bots) {
      if (!check.ok) this.gmFinish(run, check.reason, check.params);
      return;
    }
    let outcome: SocialBotsOutcome;
    try {
      outcome = await bots.execute(run.gm, payload, this.actorOf(run).label);
    } catch (err) {
      this.deps.log.error({ err: loggableError(err), cmd: run.cmd }, 'bots command failed');
      outcome = { ok: false, reason: 'error' };
    }
    if (outcome.ok) {
      this.gmFinish(run, 'ok', outcome.params);
      return;
    }
    await this.auditFailure(run, null, outcome.reason);
    this.gmFinish(run, outcome.reason, outcome.params);
  }

  /**
   * `map_watch {on}` (ADR 0062 addendum): one audit row per opening, written before the first list. Closing
   * shows nothing, so it has no row. A character that left meanwhile gets `map_unavailable` and a second row.
   */
  private async mapWatchCommand(
    run: GmRun,
    on: boolean,
    ticket: StaffMapTicket | undefined,
  ): Promise<void> {
    const { staffMap } = this.host;
    if (!on) {
      this.gmFinish(run, 'ok');
      return;
    }
    if (!staffMap || ticket === undefined) {
      if (await this.audit(run, null, 'map_unavailable', false)) {
        this.gmFinish(run, 'map_unavailable');
      }
      return;
    }
    if (!(await this.audit(run, null, 'ok', true))) return;
    if (staffMap.start(run.gm, ticket)) {
      this.gmFinish(run, 'ok');
      return;
    }
    await this.auditFailure(run, null, 'map_unavailable');
    this.gmFinish(run, 'map_unavailable');
  }

  /**
   * M4.17 `travel {zoneId, waystone}` (docs/milestones/M4.17.md §M24, ADR 0062): unknown zone or stone →
   * `travel_unknown`; character not in the zone → `travel_unavailable`; dead → `travel_dead` (each with
   * an audit row, `applied: false`); then the audit row and the trusted `travel.jump`. Combat, distance,
   * cooldown and discovery do not matter.
   */
  private async travelCommand(
    run: GmRun,
    payload: Extract<GmCommandPayload, { cmd: 'travel' }>,
  ): Promise<void> {
    const { travel } = this.host;
    const nameKey = travel?.stoneNameKey(payload.zoneId, payload.waystone) ?? null;
    const refusal = (): GmTravelRejectReason | null => {
      if (!travel) return 'travel_unavailable';
      if (nameKey === null) return 'travel_unknown';
      const { entity } = run.gm;
      if (entity === null || !this.host.isLive(run.gm)) return 'travel_unavailable';
      return travel.isDead(entity) ? 'travel_dead' : null;
    };
    const refused = refusal();
    if (refused !== null) {
      if (await this.audit(run, null, refused, false)) this.gmFinish(run, refused);
      return;
    }
    if (!(await this.audit(run, null, 'ok', true))) return;
    // The character may have left or died while the row was written.
    const late = refusal();
    if (late !== null || !travel || nameKey === null) {
      const reason = late ?? 'travel_unavailable';
      await this.auditFailure(run, null, reason);
      this.gmFinish(run, reason);
      return;
    }
    this.jumps.set(travel.enqueueJump(run.gm, payload.waystone), { run, nameKey });
  }

  /** The sim refused a jump that was audited as done: a second row tells so. */
  private async jumpFailed({ run }: PendingJump, code: string): Promise<void> {
    const reason: GmTravelRejectReason =
      code === 'dead'
        ? 'travel_dead'
        : code === 'unknown'
          ? 'travel_unknown'
          : 'travel_unavailable';
    this.deps.log.info({ accountId: run.gm.accountId, cmd: run.cmd, code }, 'gm travel failed');
    await this.auditFailure(run, null, reason);
    this.gmFinish(run, reason);
  }

  /**
   * M5 `/gm give` (M5.md §6.6): unknown id → `unknown_item`; audit row first (its id becomes the
   * ledger `source_ref` `gm:<audit id>`), then `inventory.grant`; `given` only after the DB
   * committed, `give_failed` (plus a failure audit row) when the sim or the DB refused.
   */
  private async give(
    run: GmRun,
    target: SocialMember,
    targetRef: { accountId: string; label: string },
    itemId: string,
    qty: number,
  ): Promise<void> {
    if (!this.host.isGrantable(itemId)) {
      if (await this.audit(run, targetRef, 'unknown_item', false)) {
        this.gmFinish(run, 'unknown_item', { name: itemId });
      }
      return;
    }
    let audit: { id: number };
    try {
      audit = await this.deps.repository.appendAudit(
        this.auditEntry(run, targetRef, 'ok', true),
        new Date(this.deps.now()),
      );
    } catch (err) {
      this.deps.log.error(
        { err: loggableError(err), accountId: run.gm.accountId, cmd: run.cmd },
        'gm command: audit write failed, nothing done',
      );
      this.gmFinish(run, 'error');
      return;
    }
    const outcome =
      target.entity !== null && this.host.isLive(target)
        ? await this.host.grant(target, itemId, qty, `gm:${audit.id}`)
        : { ok: false as const, reason: 'not_found' };
    if (outcome.ok) {
      this.gmFinish(run, 'ok', { name: target.record.name, qty, item: itemId });
      return;
    }
    this.deps.log.info(
      { accountId: run.gm.accountId, cmd: run.cmd, reason: outcome.reason },
      'gm give failed',
    );
    try {
      await this.deps.repository.appendAudit(
        this.auditEntry(run, targetRef, 'give_failed', false),
        new Date(this.deps.now()),
      );
    } catch (err) {
      this.deps.log.error(
        { err: loggableError(err), cmd: run.cmd },
        'gm give: failure audit failed',
      );
    }
    this.gmFinish(run, 'give_failed');
  }

  /**
   * M5.1 event commands (docs/milestones/M5.1.md §3.4, §7.4): the synchronous checks decide the
   * audit result (`ok` or the reject reason), the audit row is written first, then ZoneEvents acts
   * (resolved from the next tick). A refusal the sim decides later (a race, e.g. the run ended in
   * between) gets a second audit row with that reason, like a failed `/gm give`.
   */
  private async eventCommand(
    run: GmRun,
    payload: Extract<GmCommandPayload, { cmd: 'event_start' | 'event_stop' | 'event_xp' }>,
  ): Promise<void> {
    const events = this.host.events;
    const by = this.actorOf(run).label;
    const finish = (outcome: SocialEventOutcome) => {
      if (!outcome.ok) {
        this.gmFinish(run, outcome.reason, outcome.params);
      } else if (payload.cmd === 'event_xp') {
        if (payload.factor === null) this.gmFinish(run, 'ok', undefined, EVENT_GM_XP_OFF_KEY);
        else this.gmFinish(run, 'ok', { factor: outcome.factor ?? payload.factor });
      } else {
        this.gmFinish(run, 'ok', outcome.nameKey ? { event: outcome.nameKey } : undefined);
      }
    };
    if (!events) {
      if (await this.audit(run, null, 'events_disabled', false)) {
        this.gmFinish(run, 'events_disabled');
      }
      return;
    }
    const action =
      payload.cmd === 'event_start'
        ? ({ kind: 'start', eventId: payload.eventId } as const)
        : payload.cmd === 'event_stop'
          ? ({ kind: 'stop', eventId: payload.eventId } as const)
          : ({ kind: 'xp', factor: payload.factor } as const);
    const check = events.precheck(action);
    if (!(await this.audit(run, null, check.ok ? 'ok' : check.reason, check.ok))) return;
    if (!check.ok) {
      finish(check);
      return;
    }
    let outcome: SocialEventOutcome;
    try {
      outcome =
        action.kind === 'start'
          ? await events.startInvasion(action.eventId, 'gm', by)
          : action.kind === 'stop'
            ? await events.stopInvasion('gm', by, action.eventId)
            : await events.setManualXp(action.factor, by);
    } catch (err) {
      this.deps.log.error({ err: loggableError(err), cmd: run.cmd }, 'gm event command failed');
      outcome = { ok: false, reason: 'error' };
    }
    if (!outcome.ok) {
      this.deps.log.info(
        { accountId: run.gm.accountId, cmd: run.cmd, reason: outcome.reason },
        'gm event command refused by the simulation',
      );
      try {
        await this.deps.repository.appendAudit(
          this.auditEntry(run, null, outcome.reason, false),
          new Date(this.deps.now()),
        );
      } catch (err) {
        this.deps.log.error(
          { err: loggableError(err), cmd: run.cmd },
          'gm event command: failure audit failed',
        );
      }
    }
    finish(outcome);
  }

  /**
   * M4.10 admin menu commands (docs/milestones/M4.10.md §7.4, ADR 0037). The role was re-read in
   * the DB by `onGmCommand` (staff only). Then, every time with the audit row BEFORE the effect:
   * - `who`: audit `ok` → `gm_who` (ZoneAdmin) → `gm_result ok {count}`;
   * - `maintenance_announce` / `maintenance_cancel`: a `gm` gets `admin_only` (audited); without a
   *   ZoneAdmin `maintenance_disabled`; else ZoneAdmin's precheck decides the audit result
   *   (`ok`, `maintenance_open {at}`, `no_maintenance`, `maintenance_disabled`), and a refusal
   *   decided later (a race with the CLI, a DB error) writes a second audit row with that reason,
   *   like a failed `/gm give`.
   */
  private async adminCommand(
    run: GmRun,
    payload: Extract<
      GmCommandPayload,
      { cmd: 'who' | 'maintenance_announce' | 'maintenance_cancel' }
    >,
  ): Promise<void> {
    const admin = this.host.admin;
    if (payload.cmd === 'who') {
      if (!admin) {
        if (await this.audit(run, null, 'error', false)) this.gmFinish(run, 'error');
        return;
      }
      if (!(await this.audit(run, null, 'ok', true))) return;
      const message = this.whoWithGuests(admin.who());
      if (this.host.isLive(run.gm)) run.gm.client.send('gm_who', message);
      this.gmFinish(run, 'ok', { count: message.total });
      return;
    }
    if (ADMIN_ONLY_GM_COMMANDS.includes(payload.cmd) && run.role !== 'admin') {
      if (await this.audit(run, null, 'admin_only', false)) this.gmFinish(run, 'admin_only');
      return;
    }
    if (!admin) {
      if (await this.audit(run, null, 'maintenance_disabled', false)) {
        this.gmFinish(run, 'maintenance_disabled');
      }
      return;
    }
    const kind = payload.cmd === 'maintenance_announce' ? 'announce' : 'cancel';
    const check = await admin.precheck(kind);
    if (!(await this.audit(run, null, check.ok ? 'ok' : check.reason, check.ok))) return;
    if (!check.ok) {
      this.gmFinish(run, check.reason, check.params);
      return;
    }
    const by = this.actorOf(run).label;
    let outcome: SocialAdminOutcome;
    try {
      outcome =
        payload.cmd === 'maintenance_announce'
          ? await admin.announce(payload.inS, payload.reason ?? null, by)
          : await admin.cancel(by);
    } catch (err) {
      this.deps.log.error({ err: loggableError(err), cmd: run.cmd }, 'admin command failed');
      outcome = { ok: false, reason: 'error' };
    }
    if (!outcome.ok) {
      this.deps.log.info(
        { accountId: run.gm.accountId, cmd: run.cmd, reason: outcome.reason },
        'admin command refused after the audit',
      );
      try {
        await this.deps.repository.appendAudit(
          this.auditEntry(run, null, outcome.reason, false),
          new Date(this.deps.now()),
        );
      } catch (err) {
        this.deps.log.error(
          { err: loggableError(err), cmd: run.cmd },
          'admin command: failure audit failed',
        );
      }
      this.gmFinish(run, outcome.reason, outcome.params);
      return;
    }
    this.gmFinish(run, 'ok', outcome.params);
  }

  /**
   * M4.12 admin tools (docs/milestones/M4.12.md §6.2–§6.3, ADR 0045). The sender's role was
   * re-read in the DB by `onGmCommand` (staff only, not banned). Every branch writes its audit row
   * BEFORE the effect (ban/unban in the same transaction as the sanction).
   */
  private async adminToolsCommand(
    run: GmRun,
    payload: Extract<GmCommandPayload, { cmd: AdminToolsGmCommandName }>,
  ): Promise<void> {
    switch (payload.cmd) {
      case 'ban':
      case 'unban':
      case 'player_lookup':
        await this.accountCommand(run, payload);
        return;
      case 'bug_reports_list':
      case 'bug_report_show':
      case 'bug_report_mark':
        await this.bugReportCommand(run, payload);
        return;
      case 'announce_history':
      case 'maintenance_history':
        await this.historyCommand(run, payload.cmd);
        return;
    }
  }

  /**
   * Resolves a character name in the DB (`findCharacterAccount`, online or offline), with
   * `account` only on that account (a name can change hands, M4.11). `null` = answered already: no such character (audited `not_found {name: typed}`) or a DB error
   * (`error`, logged, not audited – like a failed role read).
   */
  private async resolveAccountTarget(
    run: GmRun,
    typed: string,
    account: string | undefined,
  ): Promise<CharacterAccountRecord | null> {
    let found: CharacterAccountRecord | null;
    try {
      found = await this.deps.repository.findCharacterAccount(
        characterNameKey(typed),
        new Date(this.deps.now()),
        account,
      );
    } catch (err) {
      this.deps.log.error(
        { err: loggableError(err), accountId: run.gm.accountId, cmd: run.cmd },
        'gm command: target lookup failed',
      );
      this.gmFinish(run, 'error');
      return null;
    }
    if (found === null) {
      if (await this.audit(run, { label: typed }, 'not_found', false)) {
        this.gmFinish(run, 'not_found', { name: typed });
      }
      return null;
    }
    return found;
  }

  /**
   * The self and rank rules of every sanction (M4.12 §6.2): the own account → `self`; a target
   * role (read from the DB just now) equal to or above the sender's → `protected {name}`. Both
   * audited. True = allowed.
   */
  private async sanctionAllowed(run: GmRun, target: CharacterAccountRecord): Promise<boolean> {
    const targetRef = targetRefOf(target);
    if (target.accountId === run.gm.accountId) {
      if (await this.audit(run, targetRef, 'self', false)) this.gmFinish(run, 'self');
      return false;
    }
    if (ROLE_RANK[target.role] >= ROLE_RANK[run.role]) {
      if (await this.audit(run, targetRef, 'protected', false)) {
        this.gmFinish(run, 'protected', { name: target.name });
      }
      return false;
    }
    return true;
  }

  /** `ban`, `unban` and `player_lookup`: the target account by character name (also offline). */
  private async accountCommand(
    run: GmRun,
    payload: Extract<GmCommandPayload, { cmd: 'ban' | 'unban' | 'player_lookup' }>,
  ): Promise<void> {
    const target = await this.resolveAccountTarget(run, payload.target, payload.account);
    if (target === null) return;
    if (payload.cmd === 'player_lookup') {
      await this.lookup(run, target);
      return;
    }
    if (!(await this.sanctionAllowed(run, target))) return;
    if (payload.cmd === 'ban') {
      await this.ban(run, target, payload.days, payload.reason);
      return;
    }
    if (target.bannedUntil === null) {
      if (await this.audit(run, targetRefOf(target), 'not_banned', false)) {
        this.gmFinish(run, 'not_banned', { name: target.name });
      }
      return;
    }
    const nowMs = this.deps.now();
    try {
      await this.deps.repository.unban(
        target.accountId,
        this.actorOf(run),
        this.auditEntry(run, targetRefOf(target), 'ok', true),
        new Date(nowMs),
      );
    } catch (err) {
      this.deps.log.error(
        { err: loggableError(err), accountId: run.gm.accountId, cmd: run.cmd },
        'gm unban: sanction write failed, nothing done',
      );
      this.gmFinish(run, 'error');
      return;
    }
    this.bannedAtMs.delete(target.accountId);
    this.deps.log.info(
      { accountId: run.gm.accountId, targetAccountId: target.accountId },
      'account unbanned from the game',
    );
    this.gmFinish(run, 'ok', { name: target.name });
  }

  /**
   * In-game ban (M4.12 §6.2): one transaction (audit + sanction + `banned_until` extended +
   * sessions revoked), then every live connection of the account gets `error 4008` and closes
   * (also a connection waiting for its reconnection; a character in combat linger is not a member
   * and cannot rejoin, onAuth refuses 4008).
   */
  private async ban(
    run: GmRun,
    target: CharacterAccountRecord,
    days: number | null,
    reason: string,
  ): Promise<void> {
    const nowMs = this.deps.now();
    const expiresAt = days === null ? null : new Date(nowMs + days * DAY_MS);
    try {
      await this.deps.repository.ban(
        { accountId: target.accountId, kind: 'ban', reason, expiresAt, by: this.actorOf(run) },
        this.auditEntry(run, targetRefOf(target), 'ok', true),
        new Date(nowMs),
      );
    } catch (err) {
      this.deps.log.error(
        { err: loggableError(err), accountId: run.gm.accountId, cmd: run.cmd },
        'gm ban: sanction write failed, nothing done',
      );
      this.gmFinish(run, 'error');
      return;
    }
    this.bannedAtMs.set(target.accountId, this.deps.now());
    const kicked = this.membersOfAccount(target.accountId);
    for (const member of kicked) this.host.kick(member, ERROR_CODES.banned, 'ban');
    this.deps.log.info(
      {
        accountId: run.gm.accountId,
        targetAccountId: target.accountId,
        days,
        connections: kicked.length,
      },
      'account banned from the game',
    );
    if (days === null) this.gmFinish(run, 'ok', { name: target.name }, ADMIN_GM_BAN_PERMANENT_KEY);
    else this.gmFinish(run, 'ok', { name: target.name, days });
  }

  /** `player_lookup` → `gm_player` (audited `ok` first; a failing sanction read = second row). */
  private async lookup(run: GmRun, target: CharacterAccountRecord): Promise<void> {
    const targetRef = targetRefOf(target);
    if (!(await this.audit(run, targetRef, 'ok', true))) return;
    let sanctions: SanctionRecord[];
    try {
      sanctions = await this.deps.repository.listSanctions(
        target.accountId,
        ADMIN_TOOLS_LIMITS.maxSanctionEntries,
      );
    } catch (err) {
      this.deps.log.error(
        { err: loggableError(err), accountId: run.gm.accountId, cmd: run.cmd },
        'gm player lookup: sanctions read failed',
      );
      await this.auditFailure(run, targetRef, 'error');
      this.gmFinish(run, 'error');
      return;
    }
    const message: GmPlayerMessage = {
      name: target.name,
      level: target.level,
      classId: target.classId,
      accountRef: target.accountId.slice(0, 8),
      role: target.role,
      online: this.host.members().some((m) => m.record.id === target.characterId),
      own: target.accountId === run.gm.accountId,
      bannedUntil: bannedUntilOf(target.bannedUntil),
      mutedUntil: mutedUntilOf(target.mute, this.deps.now()),
      sanctions: sanctionEntriesOf(sanctions),
      ...(target.deleted ? { deleted: true } : {}),
      ...(target.otherAccountIds.length > 0
        ? { otherAccounts: target.otherAccountIds.map((id) => id.slice(0, 8)) }
        : {}),
      ...(target.guest ? { guest: true } : {}), // G1
    };
    if (this.host.isLive(run.gm)) run.gm.client.send('gm_player', message);
    this.gmFinish(run, 'ok', { name: target.name });
  }

  /**
   * M4.12: `mute` / `unmute` of a character nobody plays in the zone right now: resolved in the
   * DB, same self/rank rules and repository calls as the online path.
   */
  private async offlineSanction(
    run: GmRun,
    payload: Extract<GmCommandPayload, { cmd: 'mute' | 'unmute' }>,
  ): Promise<void> {
    const target = await this.resolveAccountTarget(run, payload.target, payload.account);
    if (target === null) return;
    if (!(await this.sanctionAllowed(run, target))) return;
    const targetRef = targetRefOf(target);
    if (payload.cmd === 'mute') {
      await this.mute(run, targetRef, payload.minutes, payload.reason ?? null);
    } else {
      await this.unmute(run, targetRef);
    }
  }

  /**
   * M4.12 bug report inbox (§6.3): `bug_reports_disabled` without a repository (audited); a read
   * before the audit that fails answers `error` without an audit row; a read after the audit that
   * fails writes a second audit row `error`.
   */
  /**
   * M4.12 round 2 (docs/milestones/M4.12.md §16): the read-only history of the Oznámení and
   * Údržba tabs, for gm and admin. Audit `ok` first (like `who`), then the read; a failed read
   * appends an `error` row and answers `error`. `announce_history` reads the last applied
   * `announce` rows of `gm_audit`; `maintenance_history` the last P1.2 windows (no ZoneAdmin or no
   * repository = `maintenance_disabled`, audited).
   */
  private async historyCommand(
    run: GmRun,
    cmd: 'announce_history' | 'maintenance_history',
  ): Promise<void> {
    if (cmd === 'announce_history') {
      if (!(await this.audit(run, null, 'ok', true))) return;
      let entries: GmAnnouncementEntry[];
      try {
        const rows = await this.deps.repository.listAnnouncements(
          ADMIN_TOOLS_LIMITS.maxAnnouncementHistory,
        );
        entries = announcementEntriesOf(rows);
      } catch (err) {
        this.deps.log.error({ err: loggableError(err), cmd }, 'announcement history failed');
        await this.auditFailure(run, null, 'error');
        this.gmFinish(run, 'error');
        return;
      }
      if (this.host.isLive(run.gm)) run.gm.client.send('gm_announcements', { entries });
      this.gmFinish(run, 'ok', { count: entries.length });
      return;
    }
    const admin = this.host.admin;
    if (!admin || !admin.maintenanceHistoryEnabled()) {
      if (await this.audit(run, null, 'maintenance_disabled', false)) {
        this.gmFinish(run, 'maintenance_disabled');
      }
      return;
    }
    if (!(await this.audit(run, null, 'ok', true))) return;
    let entries: GmMaintenanceEntry[];
    try {
      entries = await admin.maintenanceHistory(ADMIN_TOOLS_LIMITS.maxMaintenanceHistory);
    } catch (err) {
      this.deps.log.error({ err: loggableError(err), cmd }, 'maintenance history failed');
      await this.auditFailure(run, null, 'error');
      this.gmFinish(run, 'error');
      return;
    }
    if (this.host.isLive(run.gm)) run.gm.client.send('gm_maintenance_history', { entries });
    this.gmFinish(run, 'ok', { count: entries.length });
  }

  private async bugReportCommand(
    run: GmRun,
    payload: Extract<
      GmCommandPayload,
      { cmd: 'bug_reports_list' | 'bug_report_show' | 'bug_report_mark' }
    >,
  ): Promise<void> {
    const admin = this.host.admin;
    if (!admin || !admin.bugReportsEnabled()) {
      if (await this.audit(run, null, 'bug_reports_disabled', false)) {
        this.gmFinish(run, 'bug_reports_disabled');
      }
      return;
    }
    if (payload.cmd === 'bug_reports_list') {
      if (!(await this.audit(run, null, 'ok', true))) return;
      let message: GmBugReportsMessage;
      try {
        message = await admin.bugReportsPage({
          status: payload.status,
          before: payload.before,
          limit: payload.limit,
        });
      } catch (err) {
        this.deps.log.error({ err: loggableError(err), cmd: run.cmd }, 'bug report inbox failed');
        await this.auditFailure(run, null, 'error');
        this.gmFinish(run, 'error');
        return;
      }
      if (this.host.isLive(run.gm)) run.gm.client.send('gm_bug_reports', message);
      this.gmFinish(run, 'ok', { count: message.reports.length });
      return;
    }
    const ref = bugReportReference(payload.id);
    const label = `bug:${ref}`;
    let record: BugReportInboxRecord | null;
    try {
      record = await admin.findBugReport(payload.id);
    } catch (err) {
      this.deps.log.error({ err: loggableError(err), cmd: run.cmd }, 'bug report read failed');
      this.gmFinish(run, 'error');
      return;
    }
    if (record === null) {
      if (await this.audit(run, { label }, 'bug_report_not_found', false)) {
        this.gmFinish(run, 'bug_report_not_found');
      }
      return;
    }
    const targetRef = { accountId: record.accountId, label };
    if (!(await this.audit(run, targetRef, 'ok', true))) return;
    if (payload.cmd === 'bug_report_show') {
      let message: GmBugReportMessage;
      try {
        message = await admin.bugReportMessage(record);
      } catch (err) {
        this.deps.log.error({ err: loggableError(err), cmd: run.cmd }, 'bug report read failed');
        await this.auditFailure(run, targetRef, 'error');
        this.gmFinish(run, 'error');
        return;
      }
      if (this.host.isLive(run.gm)) run.gm.client.send('gm_bug_report', message);
      this.gmFinish(run, 'ok', { ref });
      return;
    }
    const outcome = await admin.markBugReport(record, payload.status);
    if (!outcome.ok) {
      this.deps.log.info(
        { accountId: run.gm.accountId, cmd: run.cmd, reason: outcome.reason },
        'bug report mark refused after the audit',
      );
      await this.auditFailure(run, targetRef, outcome.reason);
      this.gmFinish(run, outcome.reason);
      return;
    }
    if (this.host.isLive(run.gm)) run.gm.client.send('gm_bug_report', outcome.message);
    this.gmFinish(run, 'ok', { ref, status: payload.status });
  }

  /** A second audit row after a refusal decided after the first one (failures only logged). */
  private async auditFailure(
    run: GmRun,
    target: { accountId?: string; label: string } | null,
    result: string,
  ): Promise<void> {
    try {
      await this.deps.repository.appendAudit(
        this.auditEntry(run, target, result, false),
        new Date(this.deps.now()),
      );
    } catch (err) {
      this.deps.log.error(
        { err: loggableError(err), cmd: run.cmd },
        'gm command: failure audit failed',
      );
    }
  }

  private actorOf(run: GmRun): ModerationActor {
    return { accountId: run.gm.accountId, label: `gm:${run.gm.record.name}` };
  }

  private auditEntry(
    run: GmRun,
    target: { accountId?: string; label: string } | null,
    result: string,
    applied: boolean,
  ): AuditEntryInput {
    const actor = this.actorOf(run);
    return {
      source: 'game',
      actorAccountId: actor.accountId,
      actorLabel: actor.label,
      actorRole: run.role,
      command: run.cmd,
      targetAccountId: target?.accountId ?? null,
      targetLabel: target?.label ?? null,
      params: run.params,
      result,
      applied,
    };
  }

  /** Appends one audit row; on failure answers `gm_result error` and returns false. */
  private async audit(
    run: GmRun,
    target: { accountId?: string; label: string } | null,
    result: string,
    applied: boolean,
  ): Promise<boolean> {
    try {
      await this.deps.repository.appendAudit(
        this.auditEntry(run, target, result, applied),
        new Date(this.deps.now()),
      );
      return true;
    } catch (err) {
      this.deps.log.error(
        { err: loggableError(err), accountId: run.gm.accountId, cmd: run.cmd },
        'gm command: audit write failed, nothing done',
      );
      this.gmFinish(run, 'error');
      return false;
    }
  }

  private announce(gm: SocialMember, text: string): void {
    const message = {
      i18nKey: SYSTEM_MESSAGE_KEYS.announce,
      params: { text, from: gm.record.name },
    };
    for (const member of this.host.members()) member.client.send('system_msg', message);
    this.deps.metrics.chatAnnouncements.inc();
  }

  private async mute(
    run: GmRun,
    target: SanctionTarget,
    minutes: number,
    reason: string | null,
  ): Promise<void> {
    const nowMs = this.deps.now();
    const until = new Date(nowMs + minutes * 60_000);
    const by = this.actorOf(run);
    try {
      await this.deps.repository.mute(
        { accountId: target.accountId, kind: 'mute', reason, expiresAt: until, by },
        this.auditEntry(run, target, 'ok', true),
        new Date(nowMs),
      );
    } catch (err) {
      this.deps.log.error(
        { err: loggableError(err), accountId: run.gm.accountId, cmd: run.cmd },
        'gm mute: sanction write failed, nothing done',
      );
      this.gmFinish(run, 'error');
      return;
    }
    this.markLocalChange(target.accountId);
    const known = this.muteNews.get(target.accountId);
    this.noteMute(target.accountId, {
      atMs: this.deps.now(),
      mute: laterMute(known?.mute ?? null, { until }),
      isWhole: known?.isWhole ?? false,
    });
    for (const member of this.membersOfAccount(target.accountId)) {
      this.applyMute(member, laterMute(member.social.mute, { until }));
    }
    this.gmFinish(run, 'ok', { name: target.name, minutes });
  }

  private async unmute(run: GmRun, target: SanctionTarget): Promise<void> {
    const nowMs = this.deps.now();
    try {
      await this.deps.repository.unmute(
        target.accountId,
        this.actorOf(run),
        this.auditEntry(run, target, 'ok', true),
        new Date(nowMs),
      );
    } catch (err) {
      this.deps.log.error(
        { err: loggableError(err), accountId: run.gm.accountId, cmd: run.cmd },
        'gm unmute: sanction write failed, nothing done',
      );
      this.gmFinish(run, 'error');
      return;
    }
    this.markLocalChange(target.accountId);
    this.noteMute(target.accountId, { atMs: this.deps.now(), mute: null, isWhole: true });
    for (const member of this.membersOfAccount(target.accountId)) this.applyMute(member, null);
    this.gmFinish(run, 'ok', { name: target.name });
  }

  private noteMute(accountId: string, news: MuteNews): void {
    forgetOld(this.muteNews, ({ atMs }) => atMs, news.atMs);
    this.muteNews.set(accountId, news);
  }

  /** Sets a member's mute; on a change sends `chat_status` and the matching system line. */
  private applyMute(member: SocialMember, mute: ActiveMute | null): void {
    const nowMs = this.deps.now();
    const before = mutedUntilOf(member.social.mute, nowMs);
    member.social.mute = mute;
    const after = mutedUntilOf(mute, nowMs);
    if (before === after) return;
    this.sendChatStatus(member);
    if (after === null) {
      member.client.send('system_msg', { i18nKey: SYSTEM_MESSAGE_KEYS.unmuted });
    } else if (after === 0) {
      member.client.send('system_msg', { i18nKey: SYSTEM_MESSAGE_KEYS.mutedPermanent });
    } else {
      member.client.send('system_msg', {
        i18nKey: SYSTEM_MESSAGE_KEYS.muted,
        params: { until: after },
      });
    }
  }

  private teleport(run: GmRun, target: SocialMember): void {
    const mover = run.cmd === 'summon' ? target : run.gm;
    const anchor = run.cmd === 'summon' ? run.gm : target;
    const destination =
      anchor.entity !== null && this.host.isLive(anchor)
        ? this.host.positionOf(anchor.entity)
        : undefined;
    if (!destination || mover.entity === null || !this.host.isLive(mover)) {
      void this.teleportFailed({ run, target }, 'not_found');
      return;
    }
    const command = this.host.enqueueTeleport(mover, destination.x, destination.z);
    this.teleports.set(command, { run, target });
  }

  private teleportDone({ run, target }: PendingTeleport): void {
    if (run.cmd === 'summon' && this.host.isLive(target)) {
      target.client.send('system_msg', { i18nKey: SYSTEM_MESSAGE_KEYS.teleported });
    }
    this.gmFinish(run, 'ok', { name: target.record.name });
  }

  private async teleportFailed({ run, target }: PendingTeleport, reason: string): Promise<void> {
    this.deps.log.info({ accountId: run.gm.accountId, cmd: run.cmd, reason }, 'gm teleport failed');
    try {
      await this.deps.repository.appendAudit(
        this.auditEntry(
          run,
          { accountId: target.accountId, label: target.record.name },
          'teleport_failed',
          false,
        ),
        new Date(this.deps.now()),
      );
    } catch (err) {
      this.deps.log.error(
        { err: loggableError(err), cmd: run.cmd },
        'gm teleport: failure audit failed',
      );
    }
    this.gmFinish(run, 'teleport_failed');
  }

  /**
   * `gm_result forbidden`. Never audited (anybody could fill the table), always counted, logged
   * at most once per account per GM_REFUSAL_LOG_INTERVAL_MS.
   */
  private gmRefuse(run: GmRun, why: 'cached' | 'not_staff' | 'banned'): void {
    const nowMs = this.deps.now();
    const accountId = run.gm.accountId;
    const last = this.gmRefusalLoggedAt.get(accountId);
    if (last === undefined || nowMs - last >= GM_REFUSAL_LOG_INTERVAL_MS) {
      if (this.gmRefusalLoggedAt.size >= GM_REFUSAL_LOG_SWEEP_SIZE) {
        for (const [id, at] of this.gmRefusalLoggedAt) {
          if (nowMs - at >= GM_REFUSAL_LOG_INTERVAL_MS) this.gmRefusalLoggedAt.delete(id);
        }
      }
      this.gmRefusalLoggedAt.set(accountId, nowMs);
      this.deps.log.warn({ accountId, cmd: run.cmd, why }, 'gm command refused');
    }
    this.gmFinish(run, 'forbidden');
  }

  /** Sends `gm_result` (if the GM is still connected) and counts it. */
  private gmFinish(
    run: GmRun,
    result: 'ok' | GmRejectReason,
    params?: Record<string, string | number>,
    /** M5.1: success key override (`event_xp` off → `ui.gm.result.event_xp_off`). */
    successKey?: string,
  ): void {
    this.deps.metrics.gmCommands.inc({ cmd: run.cmd, result });
    const message: GmResultMessage =
      result === 'ok'
        ? { cmd: run.cmd, ok: true, i18nKey: successKey ?? GM_SUCCESS_KEYS[run.cmd] }
        : { cmd: run.cmd, ok: false, reason: result, i18nKey: GM_REJECT_REASONS[result].i18nKey };
    if (params) message.params = params;
    if (this.host.isLive(run.gm)) run.gm.client.send('gm_result', message);
  }

  /** The GM's role read from the DB differs from the binding's: keep the client current. */
  private refreshRole(member: SocialMember, role: AccountRole): void {
    if (member.social.role === role) return;
    this.markLocalChange(member.accountId);
    for (const m of this.membersOfAccount(member.accountId)) {
      m.social.role = role;
      this.sendChatStatus(m);
      if (!isStaff(role)) this.host.superMode?.off(m, 'role_lost'); // M4.15
    }
  }

  // --- block, unblock, report ------------------------------------------------------------------

  private async onBlock(member: SocialMember, name: string): Promise<void> {
    const { repository, metrics, log, rules } = this.deps;
    const finish = (result: 'ok' | SocialRejectReason, params?: Record<string, string>) => {
      metrics.blockChanges.inc({ action: 'block', result });
      this.socialFinish(member, 'block', result, params);
    };
    if (!rules) return finish('error');
    const nameKey = characterNameKey(name);
    const target = this.findTarget(nameKey);
    if (!target) return finish('not_found', { name });
    if (target.bot) return finish('bot', { name: target.name }); // M4.19
    if (target.accountId === member.accountId) return finish('self');
    const nowMs = this.deps.now();
    let result;
    try {
      result = await repository.block(
        {
          accountId: member.accountId,
          blockedAccountId: target.accountId,
          blockedName: target.name,
          blockedNameKey: characterNameKey(target.name),
        },
        rules.blocks.max_per_account,
        new Date(nowMs),
      );
    } catch (err) {
      log.error({ err: loggableError(err), accountId: member.accountId }, 'block failed');
      return finish('error');
    }
    if (result === 'already') {
      // Blocks are per account but named by character: `already` only for the very name that
      // was blocked. Another character of a blocked account gets the answer of a fresh block,
      // so the reply never reveals that two characters share an account (the list keeps the
      // originally blocked name). When the stored name cannot be read, the answer is `ok` too.
      const stored = await this.storedBlockOf(member, target.accountId);
      if (stored !== undefined && characterNameKey(stored.blockedName) === nameKey) {
        return finish('already', { name: target.name });
      }
      // The metric is server-side only: it may say what really happened.
      metrics.blockChanges.inc({ action: 'block', result: 'already' });
      // A fresh block would be refused on a full list: so is this one (else `ok` here vs
      // `limit` for an unrelated name would reveal the shared account).
      if (member.social.blockList.length >= rules.blocks.max_per_account) {
        this.socialFinish(member, 'block', 'limit');
        return;
      }
      this.socialFinish(member, 'block', 'ok', { name: target.name });
      if (this.host.isLive(member)) member.client.send('block_list', this.blockListOf(member));
      return;
    }
    if (result !== 'ok') return finish(result);
    const record: BlockRecord = {
      blockedAccountId: target.accountId,
      blockedName: target.name,
      createdAt: new Date(nowMs),
    };
    for (const m of this.membersOfAccount(member.accountId)) {
      if (!m.social.blocks.has(target.accountId)) {
        m.social.blocks.add(target.accountId);
        m.social.blockList = [...m.social.blockList, record];
      }
      if (m !== member) m.client.send('block_list', this.blockListOf(m));
    }
    finish('ok', { name: target.name });
    if (this.host.isLive(member)) member.client.send('block_list', this.blockListOf(member));
  }

  /**
   * The account's stored block of `blockedAccountId` (its originally blocked name): from the
   * member's list, else (out of sync with the DB) re-read and adopted by every member of the
   * account. Undefined when it cannot be found or read.
   */
  private async storedBlockOf(
    member: SocialMember,
    blockedAccountId: string,
  ): Promise<BlockRecord | undefined> {
    const cached = member.social.blockList.find((b) => b.blockedAccountId === blockedAccountId);
    if (cached) return cached;
    let list: BlockRecord[];
    try {
      list = await this.deps.repository.listBlocks(member.accountId);
    } catch (err) {
      this.deps.log.warn(
        { err: loggableError(err), accountId: member.accountId },
        'reloading blocks failed',
      );
      return undefined;
    }
    for (const m of this.membersOfAccount(member.accountId)) {
      m.social.blockList = [...list];
      m.social.blocks = new Set(list.map((b) => b.blockedAccountId));
    }
    return list.find((b) => b.blockedAccountId === blockedAccountId);
  }

  private async onUnblock(member: SocialMember, name: string): Promise<void> {
    const { repository, metrics, log } = this.deps;
    const finish = (result: 'ok' | SocialRejectReason, params?: Record<string, string>) => {
      metrics.blockChanges.inc({ action: 'unblock', result });
      this.socialFinish(member, 'unblock', result, params);
    };
    const nameKey = characterNameKey(name);
    let result;
    try {
      result = await repository.unblock(member.accountId, nameKey);
    } catch (err) {
      log.error({ err: loggableError(err), accountId: member.accountId }, 'unblock failed');
      return finish('error');
    }
    if (result === 'not_blocked') return finish('not_blocked', { name });
    let list: BlockRecord[];
    try {
      list = await repository.listBlocks(member.accountId);
    } catch (err) {
      log.warn({ err: loggableError(err), accountId: member.accountId }, 'reloading blocks failed');
      list = member.social.blockList.filter((b) => characterNameKey(b.blockedName) !== nameKey);
    }
    const shown =
      member.social.blockList.find((b) => characterNameKey(b.blockedName) === nameKey)
        ?.blockedName ?? name;
    for (const m of this.membersOfAccount(member.accountId)) {
      m.social.blockList = [...list];
      m.social.blocks = new Set(list.map((b) => b.blockedAccountId));
      if (m !== member) m.client.send('block_list', this.blockListOf(m));
    }
    finish('ok', { name: shown });
    if (this.host.isLive(member)) member.client.send('block_list', this.blockListOf(member));
  }

  private async onReport(member: SocialMember, payload: ReportPlayerPayload): Promise<void> {
    const { repository, metrics, log, rules, zoneId } = this.deps;
    const finish = (result: 'ok' | SocialRejectReason, params?: Record<string, string>) => {
      metrics.playerReports.inc({ result });
      this.socialFinish(member, 'report', result, params);
    };
    if (!rules || !this.chat) return finish('error');
    if (this.isSilent(member)) return finish('guest'); // G1
    const target = this.findTarget(characterNameKey(payload.name));
    if (!target) return finish('not_found', { name: payload.name });
    if (target.bot) return finish('bot', { name: target.name }); // M4.19: nobody sits behind it
    if (target.accountId === member.accountId) return finish('self');
    const nowMs = this.deps.now();
    try {
      const recent = await repository.countReportsSince(
        member.accountId,
        new Date(nowMs - HOUR_MS),
      );
      if (recent >= rules.reports.max_per_hour) return finish('limit');
      const context = this.chat.ring.contextFor({
        targetCharacterId: target.characterId,
        reporterCharacterId: member.record.id,
        limit: rules.reports.context_lines,
        maxAgeMs: rules.reports.context_max_age_s * 1000,
        nowMs,
      });
      const report = await repository.insertReport(
        {
          reporterAccountId: member.accountId,
          reporterCharacterId: member.record.id,
          targetAccountId: target.accountId,
          targetCharacterId: target.characterId,
          targetName: target.name,
          category: payload.category,
          note: payload.note ?? null,
          zoneId,
          context,
        },
        new Date(nowMs),
      );
      log.info(
        {
          reportId: report.id,
          reporterAccountId: member.accountId,
          targetAccountId: target.accountId,
          category: payload.category,
        },
        'player report stored',
      );
    } catch (err) {
      log.error({ err: loggableError(err), accountId: member.accountId }, 'player report failed');
      return finish('error');
    }
    finish('ok', { name: target.name });
  }

  /** Online character by name key, else the newest author of that name in the ring buffer. */
  private findTarget(nameKey: string): SocialTarget | undefined {
    const online = this.host.members().find((m) => characterNameKey(m.record.name) === nameKey);
    if (online) {
      return {
        accountId: online.accountId,
        characterId: online.record.id,
        name: online.record.name,
        ...(online.bot ? { bot: true } : {}),
      };
    }
    return this.chat?.ring.recentFrom(nameKey);
  }

  private socialFinish(
    member: SocialMember,
    action: SocialAction,
    result: 'ok' | SocialRejectReason,
    params?: Record<string, string>,
  ): void {
    if (!this.host.isLive(member)) return;
    const message: SocialResultMessage =
      result === 'ok'
        ? { action, ok: true, i18nKey: SOCIAL_SUCCESS_KEYS[action] }
        : { action, ok: false, reason: result, i18nKey: SOCIAL_REJECT_REASONS[result].i18nKey };
    if (params) message.params = params;
    member.client.send('social_result', message);
  }

  // --- moderation poll (§6.4) -----------------------------------------------------------------

  /**
   * Picks up CLI bans, mutes and role changes for every live member (one `statuses` call per
   * 1000 accounts). A run is skipped while the previous one is still pending. G1: and sees who of the guests stands still.
   */
  async poll(): Promise<void> {
    this.checkGuests();
    if (this.polling) return;
    this.polling = true;
    const { repository, metrics, log } = this.deps;
    const startSeq = this.localChangeSeq;
    const startMs = this.deps.now();
    try {
      const ids = [...new Set(this.host.members().map((m) => m.accountId))];
      const now = new Date(this.deps.now());
      const statuses = new Map<string, ModerationStatus>();
      for (let i = 0; i < ids.length; i += POLL_CHUNK) {
        for (const status of await repository.statuses(ids.slice(i, i + POLL_CHUNK), now)) {
          statuses.set(status.accountId, status);
        }
      }
      for (const member of this.host.members()) {
        const status = statuses.get(member.accountId);
        if (!status) continue;
        const isStale = this.changedSince(member.accountId, startSeq);
        // The CLI may have lifted or prolonged what the game knows: the note must not bring the old state back.
        if (!isStale && this.muteNews.has(member.accountId)) {
          this.noteMute(member.accountId, { atMs: startMs, mute: status.mute, isWhole: true });
        }
        this.applyStatus(member, status, isStale);
      }
      metrics.moderationPolls.inc({ result: 'ok' });
    } catch (err) {
      metrics.moderationPolls.inc({ result: 'error' });
      log.warn({ err: loggableError(err) }, 'moderation poll failed');
    } finally {
      this.polling = false;
      // Polls never overlap: changes this poll already saw cannot matter to a later one.
      for (const [accountId, seq] of this.localChangeOf) {
        if (seq <= startSeq) this.localChangeOf.delete(accountId);
      }
    }
  }

  /** Records an in-room change of the account's mute or role (see `localChangeSeq`). */
  private markLocalChange(accountId: string): void {
    this.localChangeSeq += 1;
    this.localChangeOf.set(accountId, this.localChangeSeq);
  }

  /** True when the account's mute or role changed in the room after sequence `seq`. */
  private changedSince(accountId: string, seq: number): boolean {
    return (this.localChangeOf.get(accountId) ?? 0) > seq;
  }

  /**
   * Applies one account's poll snapshot. A ban always applies (the CLI and, since M4.12, the game
   * ban; an in-game ban already kicked the account's members of this room). With
   * `stale` (the mute or role changed in the room while the poll was in flight) the snapshot's
   * mute and role may be older than the in-room state and are skipped; the next poll catches up.
   */
  private applyStatus(member: SocialMember, status: ModerationStatus, stale: boolean): void {
    if (status.bannedUntil !== null) {
      this.host.kick(member, ERROR_CODES.banned, 'ban');
      return;
    }
    if (stale) return;
    const roleChanged = member.social.role !== status.role;
    if (!roleChanged && muteKey(member.social.mute) === muteKey(status.mute)) return;
    member.social.role = status.role;
    if (!isStaff(status.role)) this.host.superMode?.off(member, 'role_lost'); // M4.15
    const nowMs = this.deps.now();
    if (mutedUntilOf(member.social.mute, nowMs) !== mutedUntilOf(status.mute, nowMs)) {
      // Sends `chat_status` (with the new role) and the matching system line.
      this.applyMute(member, status.mute);
      return;
    }
    member.social.mute = status.mute;
    if (roleChanged) this.sendChatStatus(member);
  }

  // --- helpers ---------------------------------------------------------------------------------

  private sendChatStatus(member: SocialMember): void {
    const message: ChatStatusMessage = {
      role: member.social.role,
      mutedUntil: mutedUntilOf(member.social.mute, this.deps.now()),
    };
    member.client.send('chat_status', message);
  }

  private blockListOf(member: SocialMember): BlockListMessage {
    return {
      entries: member.social.blockList.map((b) => ({ name: b.blockedName })),
      max: this.deps.rules?.blocks.max_per_account ?? 0,
    };
  }

  private memberByName(name: string): SocialMember | undefined {
    const key = characterNameKey(name);
    return this.host.members().find((m) => characterNameKey(m.record.name) === key);
  }

  private membersOfAccount(accountId: string): SocialMember[] {
    return this.host.members().filter((m) => m.accountId === accountId);
  }
}

interface GmRun {
  readonly gm: SocialMember;
  readonly cmd: GmCommandName;
  /** The role read from the DB for this command (`player` until read). */
  role: AccountRole;
  /** The payload without `cmd` (audit `params`). */
  readonly params: Readonly<Record<string, unknown>>;
  target?: SocialMember;
}

/** Who a mute / unmute / ban applies to: `label` for the audit, `name` for `gm_result`. */
interface SanctionTarget {
  readonly accountId: string;
  readonly label: string;
  readonly name: string;
}

interface PendingTeleport {
  readonly run: GmRun;
  readonly target: SocialMember;
}

interface PendingJump {
  readonly run: GmRun;
  readonly nameKey: string;
}

type GmTravelRejectReason = keyof typeof GM_TRAVEL_REJECT_REASONS;

/** The GM payload without `cmd` (audit params: reason, minutes, text). */
function paramsOf(payload: GmCommandPayload): Record<string, unknown> {
  if (isAccountsCommand(payload)) return accountsAuditParams(payload); // U1: never the search text
  const { cmd: _cmd, ...rest } = payload;
  return { ...rest };
}
