/**
 * Chat, GM commands, blocks, reports and the moderation poll of the zone room (M4.7,
 * docs/milestones/M4.7.md §6.3–§6.5, ADR 0023, ADR 0024). Keeps `ZoneRoom` thin: the room routes
 * the five social message types here and calls `sendStatus` / `sendWelcome` after `self`,
 * `handleTickReport` after every sim step and `poll` on its moderation interval. World effects
 * (teleport) go through the sim command `gm.teleport`, queued via the host.
 *
 * Privacy: chat text, report notes, report context and GM reasons are never logged.
 */
import type { Moderation } from '@ronnage/content-schema';
import {
  type AccountRole,
  type BlockListMessage,
  type ChatPayload,
  type ChatStatusMessage,
  ERROR_CODES,
  EVENT_GM_XP_OFF_KEY,
  GM_REJECT_REASONS,
  GM_SUCCESS_KEYS,
  type GmCommandName,
  type GmCommandPayload,
  type GmRejectReason,
  type GmResultMessage,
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
  type ChatDirectory,
  type ChatParticipant,
  type ChatSender,
  ChatService,
  chatRejection,
  muteActive,
  type RecentSender,
} from '../chat';
import { type Logger, loggableError } from '../logger';
import type { ServerMetrics } from '../metrics';
import {
  type ActiveMute,
  type AuditEntryInput,
  type BlockRecord,
  isStaff,
  type JoinModerationProfile,
  type ModerationActor,
  type ModerationRepository,
  type ModerationStatus,
  ROLE_RANK,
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
  send<T extends keyof ServerMessages>(type: T, message: ServerMessages[T]): void;
}

/** A binding as seen by the social layer (the room's `Binding` satisfies it structurally). */
export interface SocialMember {
  readonly client: SocialClient;
  readonly accountId: string;
  readonly record: { readonly id: string; readonly name: string };
  readonly entity: EntityId | null;
  social: SocialState;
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
      { kind: 'start'; eventId: string } | { kind: 'stop' } | { kind: 'xp'; factor: number | null },
  ): SocialEventOutcome;
  startInvasion(eventId: string, source: 'gm', by: string): Promise<SocialEventOutcome>;
  stopInvasion(reason: 'gm', by: string): Promise<SocialEventOutcome>;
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

type SocialMessage = Extract<
  ParseResult,
  { ok: true; type: 'chat' | 'gm_command' | 'block' | 'unblock' | 'report_player' }
>;

const SOCIAL_TYPES: ReadonlySet<string> = new Set([
  'chat',
  'gm_command',
  'block',
  'unblock',
  'report_player',
]);

/** True for the message types the room hands to `ZoneSocial` (never to the sim). */
export function isSocialMessage(
  message: Extract<ParseResult, { ok: true }>,
): message is SocialMessage {
  return SOCIAL_TYPES.has(message.type);
}

/** Polled account ids per `statuses` call (the repository's limit). */
const POLL_CHUNK = 1000;
const HOUR_MS = 3_600_000;
/** At most one "gm command refused" warning per account per this window (metric counts all). */
const GM_REFUSAL_LOG_INTERVAL_MS = 60_000;
/** Above this many remembered accounts, expired refusal-log entries are swept. */
const GM_REFUSAL_LOG_SWEEP_SIZE = 1000;

/** `mutedUntil` of `chat_status`: null = not muted, 0 = without end, else epoch ms. */
function mutedUntilOf(mute: ActiveMute | null, nowMs: number): number | null {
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

const muteKey = (mute: ActiveMute | null): string =>
  mute === null ? 'none' : mute.until === null ? 'permanent' : String(mute.until.getTime());

/** Who a block / report is about: online, or the author of a recent chat line. */
type SocialTarget = RecentSender;

export class ZoneSocial {
  /** Null when the bundle has no `moderation` part (chat disabled). */
  readonly chat: ChatService | null;
  /** Queued teleports waiting for their TickReport outcome. */
  private readonly teleports = new Map<Command, PendingTeleport>();
  private polling = false;
  /**
   * Local moderation changes vs the poll (M4.7 §6.4): every in-room change of an account's mute
   * or role (GM mute/unmute, the role re-read on a GM command) gets the next sequence number. A
   * poll records the sequence when it starts and leaves the mute and role of accounts changed
   * since then alone: its snapshot may predate the change (read before the GM's write committed).
   */
  private localChangeSeq = 0;
  private readonly localChangeOf = new Map<string, number>();
  /** Account id -> epoch ms of its last logged GM refusal (log throttle, not a decision input). */
  private readonly gmRefusalLoggedAt = new Map<string, number>();

  constructor(
    private readonly deps: ZoneSocialDeps,
    private readonly host: ZoneSocialHost,
  ) {
    this.chat = deps.rules ? new ChatService(deps.rules, deps.now) : null;
    if (!deps.rules) {
      deps.log.warn('content has no moderation part: chat, block and report are disabled');
    }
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

  /** `chat_status` + `block_list` to the member's client (after `self`). */
  sendStatus(member: SocialMember): void {
    this.sendChatStatus(member);
    member.client.send('block_list', this.blockListOf(member));
  }

  /** `system_msg system.welcome` (after spawn and takeover, not after a reconnect). */
  sendWelcome(member: SocialMember): void {
    member.client.send('system_msg', { i18nKey: SYSTEM_MESSAGE_KEYS.welcome });
  }

  /** Answers queued GM teleports once the sim ran them (called after every `sim.step()`). */
  handleTickReport(report: TickReport): void {
    if (this.teleports.size === 0) return;
    for (const { command, result } of report.commands) {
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
    if (!this.chat || member.entity === null) {
      metrics.chatRejected.inc({ reason: 'invalid' });
      member.client.send('chat_rejected', chatRejection('invalid'));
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
    };
  }

  /** The chat's view of the room (online, spawned, non-lingering members). */
  private directory(): ChatDirectory {
    const members = this.host.members();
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

    // 2. Target: online only.
    const typed = payload.target;
    const target = this.memberByName(typed);
    if (!target) {
      if (await this.audit(run, { label: typed }, 'not_found', false)) {
        this.gmFinish(run, 'not_found', { name: typed });
      }
      return;
    }
    const targetRef = { accountId: target.accountId, label: target.record.name };
    run.target = target;
    if (payload.cmd === 'give') {
      // M5 (M5.md §6.6): giving is harmless, so `self` is allowed and rank protection does not apply.
      await this.give(run, target, targetRef, payload.itemId, payload.qty);
      return;
    }
    if (target.record.id === gm.record.id) {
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
        await this.mute(run, target, payload.minutes, payload.reason ?? null);
        return;
      case 'unmute':
        await this.unmute(run, target);
        return;
      case 'teleport_to':
      case 'summon':
        if (!(await this.audit(run, targetRef, 'ok', true))) return;
        this.teleport(run, target);
        return;
    }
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
          ? ({ kind: 'stop' } as const)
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
            ? await events.stopInvasion('gm', by)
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
    target: SocialMember,
    minutes: number,
    reason: string | null,
  ): Promise<void> {
    const nowMs = this.deps.now();
    const until = new Date(nowMs + minutes * 60_000);
    const by = this.actorOf(run);
    try {
      await this.deps.repository.mute(
        { accountId: target.accountId, kind: 'mute', reason, expiresAt: until, by },
        this.auditEntry(
          run,
          { accountId: target.accountId, label: target.record.name },
          'ok',
          true,
        ),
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
    for (const member of this.membersOfAccount(target.accountId)) {
      this.applyMute(member, laterMute(member.social.mute, { until }));
    }
    this.gmFinish(run, 'ok', { name: target.record.name, minutes });
  }

  private async unmute(run: GmRun, target: SocialMember): Promise<void> {
    const nowMs = this.deps.now();
    try {
      await this.deps.repository.unmute(
        target.accountId,
        this.actorOf(run),
        this.auditEntry(
          run,
          { accountId: target.accountId, label: target.record.name },
          'ok',
          true,
        ),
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
    for (const member of this.membersOfAccount(target.accountId)) this.applyMute(member, null);
    this.gmFinish(run, 'ok', { name: target.record.name });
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
    const target = this.findTarget(characterNameKey(payload.name));
    if (!target) return finish('not_found', { name: payload.name });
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
   * 1000 accounts). A run is skipped while the previous one is still pending.
   */
  async poll(): Promise<void> {
    if (this.polling) return;
    this.polling = true;
    const { repository, metrics, log } = this.deps;
    const startSeq = this.localChangeSeq;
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
        if (status) this.applyStatus(member, status, this.changedSince(member.accountId, startSeq));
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
   * Applies one account's poll snapshot. A ban always applies (only the CLI bans). With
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

interface PendingTeleport {
  readonly run: GmRun;
  readonly target: SocialMember;
}

/** The GM payload without `cmd` (audit params: reason, minutes, text). */
function paramsOf(payload: GmCommandPayload): Record<string, unknown> {
  const { cmd: _cmd, ...rest } = payload;
  return { ...rest };
}
