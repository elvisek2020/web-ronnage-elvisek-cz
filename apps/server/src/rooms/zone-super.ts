/**
 * Staff test mode „Super režim“ of the zone room (M4.15, docs/milestones/M4.15.md §6.1,
 * docs/modules/gm.md): faster movement, endless health and mana and one-hit kills of the OWN
 * character. `ZoneSocial` checks the role from the DB and answers the command; this class
 * serialises the changes of one character, writes the audit row BEFORE the effect, queues the
 * trusted sim command `gm.super`, sends `super_state` in the step that applied it and switches
 * everything off (audited too) when the character leaves or its account loses the staff role.
 *
 * The state lives only here and on the sim entity: never persisted, gone with the entity.
 */
import { type ContentBundle, DEFAULT_SUPER_SPEED_FACTOR } from '@ronnage/content-schema';
import type { ServerMessages, SuperStateMessage } from '@ronnage/protocol';
import {
  type Command,
  type EntityId,
  GM_COMMANDS,
  hasOneHit,
  type Simulation,
  SUPER_MODE_OFF,
  type SuperMode,
  type SuperPayload,
  type TickReport,
} from '@ronnage/sim';
import { type Logger, loggableError } from '../logger';
import type { ServerMetrics } from '../metrics';
import { isStaff, type ModerationRepository } from '../moderation/types';
import type { StoredAnswer } from '../characters/types';
import { ZoneLentAnswer } from './zone-lent-answer';
import type {
  LendOutcome,
  SocialMember,
  SocialSuper,
  SuperChangeOutcome,
  SuperOffCause,
  SuperSwitches,
} from './zone-social';

export interface ZoneSuperDeps {
  readonly content: ContentBundle;
  readonly sim: Simulation;
  readonly repository: Pick<ModerationRepository, 'appendAudit'>;
  readonly metrics: ServerMetrics;
  readonly log: Logger;
  /** Wall clock (epoch ms). */
  readonly now: () => number;
}

/** The narrow room surface `ZoneSuper` uses. */
export interface ZoneSuperHost {
  /** Spawned, current, not lingering and not being kicked. */
  isLive(member: SocialMember): boolean;
  /** To the connection that plays `entity` now (dropped when there is none). */
  sendToEntity<T extends keyof ServerMessages>(
    entity: EntityId,
    type: T,
    message: ServerMessages[T],
  ): void;
  /** Telemetry: the session of this character never counts as a newcomer again. */
  superUsed(entity: EntityId): void;
}

const isOff = (state: SuperMode): boolean =>
  state.speedFactor === 1 && !state.health && !state.oneHit;

const switchesOf = (state: SuperMode): SuperSwitches => ({
  speed: state.speedFactor !== 1,
  health: state.health,
  oneHit: state.oneHit,
});

const messageOf = (state: SuperMode): SuperStateMessage => ({
  ...switchesOf(state),
  speedFactor: state.speedFactor,
});

interface PendingSuper {
  readonly entity: EntityId;
  readonly state: SuperMode;
  /** Answers the waiting `change` (absent for automatic switch-offs). */
  readonly settle?: (ok: boolean) => void;
}

export class ZoneSuper implements SocialSuper {
  /** `moderation.gm.super_speed_factor`. */
  private readonly speedFactor: number;
  /** State ordered from the sim per entity (also while its command is still queued); off = absent. */
  private readonly wanted = new Map<EntityId, SuperMode>();
  /** Queued `gm.super` commands; `settle` answers the waiting `change`. */
  private readonly pending = new Map<Command, PendingSuper>();
  /** The running change per entity: a second command starts from the result of the first. */
  private readonly chains = new Map<EntityId, Promise<unknown>>();
  /** Audit rows of automatic switch-offs still being written (room disposal waits for them). */
  private readonly writes = new Set<Promise<void>>();
  /** R3: the other thing staff may lend its own character. */
  private readonly lentAnswer: ZoneLentAnswer;

  constructor(
    private readonly deps: ZoneSuperDeps,
    private readonly host: ZoneSuperHost,
  ) {
    this.speedFactor = deps.content.moderation?.gm.super_speed_factor ?? DEFAULT_SUPER_SPEED_FACTOR;
    this.lentAnswer = new ZoneLentAnswer(deps.sim, {
      allowed: (member, entity) => this.allowed(member, entity),
      auditOff: (member, command, params) => this.auditOff(member, command, params),
    });
  }

  /** R3 `gm_command answer`: see `ZoneLentAnswer`. */
  lend(
    member: SocialMember,
    answered: StoredAnswer | null,
    audit: () => Promise<boolean>,
  ): Promise<LendOutcome> {
    return this.lentAnswer.lend(member, answered, audit);
  }

  /** Counts kills in one-hit mode; the kill itself is an ordinary one (XP, loot, events). */
  subscribe(): void {
    const { sim, metrics } = this.deps;
    sim.bus.on('spawn.mob_killed', ({ killer }) => {
      if (killer !== null && hasOneHit(sim.world, killer)) metrics.comfort.superKills.inc();
    });
  }

  /** A switch is on (telemetry skips the character meanwhile). */
  isActive(entity: EntityId): boolean {
    return this.wanted.has(entity);
  }

  /** `super_state` after `self`, staff only; ends a mode the new connection may not have. */
  sendJoinState(member: SocialMember): void {
    if (member.entity === null) return;
    if (!isStaff(member.social.role)) {
      this.off(member, 'role_lost');
      return;
    }
    member.client.send('super_state', messageOf(this.wanted.get(member.entity) ?? SUPER_MODE_OFF));
  }

  /**
   * Changes the switches given in `changes` (the others keep their value). `audit` writes the audit
   * row of the resulting state and returns false when it could not (nothing happens then). Resolves
   * after the step that applied the command, i.e. after `super_state` was sent.
   */
  change(
    member: SocialMember,
    changes: { [K in keyof SuperSwitches]?: boolean | undefined },
    audit: (switches: SuperSwitches) => Promise<boolean>,
  ): Promise<SuperChangeOutcome> {
    const { entity } = member;
    if (entity === null) return Promise.resolve({ ok: false, reason: 'unavailable' });
    const run = async (): Promise<SuperChangeOutcome> => {
      if (!this.allowed(member, entity)) return { ok: false, reason: 'unavailable' };
      const before = this.wanted.get(entity) ?? SUPER_MODE_OFF;
      const next: SuperMode = {
        speedFactor:
          changes.speed === undefined ? before.speedFactor : changes.speed ? this.speedFactor : 1,
        health: changes.health ?? before.health,
        oneHit: changes.oneHit ?? before.oneHit,
      };
      const switches = switchesOf(next);
      if (!(await audit(switches))) return { ok: false, reason: 'audit_failed' };
      // The character may have left or lost its role while the audit row was written.
      if (!this.allowed(member, entity)) return { ok: false, reason: 'unavailable' };
      const applied = await new Promise<boolean>((settle) => this.order(entity, next, settle));
      return applied ? { ok: true, switches } : { ok: false, reason: 'unavailable' };
    };
    const task = (this.chains.get(entity) ?? Promise.resolve()).then(run);
    const settled = task.catch(() => {});
    this.chains.set(entity, settled);
    void settled.then(() => {
      if (this.chains.get(entity) === settled) this.chains.delete(entity);
    });
    return task;
  }

  /** Switches everything off at once (leave, linger, kick, ban, lost role). No-op when all is off. */
  off(member: SocialMember, by: SuperOffCause): void {
    this.lentAnswer.off(member, by);
    const { entity } = member;
    if (entity === null || !this.wanted.has(entity)) return;
    this.order(entity, SUPER_MODE_OFF);
    this.auditOff(member, 'super_mode', { ...switchesOf(SUPER_MODE_OFF), by });
  }

  /** The row of something that ended by itself. */
  private auditOff(
    member: SocialMember,
    command: 'super_mode' | 'answer',
    params: Record<string, unknown>,
  ): void {
    const write = this.deps.repository
      .appendAudit(
        {
          source: 'game',
          actorAccountId: member.accountId,
          actorLabel: `gm:${member.record.name}`,
          actorRole: member.social.role,
          command,
          targetAccountId: null,
          targetLabel: null,
          params,
          result: 'ok',
          applied: true,
        },
        new Date(this.deps.now()),
      )
      .then(
        () => {},
        (err: unknown) => {
          this.deps.log.error(
            { err: loggableError(err), accountId: member.accountId, by: params.by },
            `${command === 'answer' ? 'lent answer' : 'super mode'}: audit of the automatic switch-off failed`,
          );
        },
      );
    this.writes.add(write);
    void write.then(() => this.writes.delete(write));
  }

  /** `presence.player_left`: the entity is gone. */
  playerLeft(entity: EntityId): void {
    this.lentAnswer.playerLeft(entity);
    if (this.wanted.delete(entity)) this.updateGauge();
  }

  /** After every step: `super_state` for the commands it ran, then their waiting `change`. */
  handleTickReport(report: TickReport): void {
    this.lentAnswer.handleTickReport(report);
    if (this.pending.size === 0) return;
    for (const { command, result } of report.commands) {
      const pending = this.pending.get(command);
      if (!pending) continue;
      this.pending.delete(command);
      const { state, entity, settle } = pending;
      if (result.ok) this.host.sendToEntity(entity, 'super_state', messageOf(state));
      // Not found: the entity left in the same step (its `player_left` cleared the state).
      settle?.(result.ok);
    }
  }

  /** Resolves when the audit rows of automatic switch-offs are written (room disposal). */
  async settled(): Promise<void> {
    await Promise.all([...this.writes]);
  }

  /** Removes the gauge values of this room. */
  dispose(): void {
    this.wanted.clear();
    this.updateGauge();
  }

  private allowed(member: SocialMember, entity: EntityId): boolean {
    return member.entity === entity && this.host.isLive(member) && isStaff(member.social.role);
  }

  private order(entity: EntityId, state: SuperMode, settle?: (ok: boolean) => void): void {
    if (isOff(state)) this.wanted.delete(entity);
    else {
      this.wanted.set(entity, { ...state });
      this.host.superUsed(entity);
    }
    this.updateGauge();
    const command: Command<SuperPayload> = {
      type: GM_COMMANDS.super,
      actor: null,
      payload: { entity, ...state },
    };
    this.pending.set(command, { entity, state, ...(settle ? { settle } : {}) });
    this.deps.sim.enqueue(command);
  }

  private updateGauge(): void {
    const states = [...this.wanted.values()].map(switchesOf);
    const { superActive } = this.deps.metrics.comfort;
    superActive.set({ switch: 'speed' }, states.filter((s) => s.speed).length);
    superActive.set({ switch: 'health' }, states.filter((s) => s.health).length);
    superActive.set({ switch: 'one_hit' }, states.filter((s) => s.oneHit).length);
  }
}
