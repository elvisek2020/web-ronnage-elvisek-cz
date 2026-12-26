/**
 * R3 (docs/milestones/R3.md §4.5, docs/modules/gm.md): staff lends its own character an answer (`gm_command answer`), so that all four branches can
 * be played before anybody has one. The pattern of the super mode, which owns it (`ZoneSuper`): the audit row first, then the trusted
 * command; it lives on the entity alone, nobody stores it, and it is given back when the character leaves or the account loses its role.
 * The feature `answers` tells the client.
 */
import {
  Branch,
  BRANCHES_COMMANDS,
  type BranchLendPayload,
  type Command,
  type EntityId,
  ranksOf,
  type Simulation,
  type TickReport,
} from '@ronnage/sim';
import type { StoredAnswer } from '../characters/types';
import type { LendOutcome, SocialMember, SuperOffCause } from './zone-social';

export interface LentAnswerHost {
  /** Its character is in the zone and it is still staff. */
  allowed(member: SocialMember, entity: EntityId): boolean;
  /** The audit row of an answer that was given back by itself. */
  auditOff(member: SocialMember, command: 'answer', params: Record<string, unknown>): void;
}

export class ZoneLentAnswer {
  /** Queued commands and who waits for them. */
  private readonly pending = new Map<Command, (ok: boolean) => void>();
  /** Also while the command is still queued. */
  private readonly lent = new Set<EntityId>();
  /** The last change of an entity that is still under way. */
  private readonly tails = new Map<EntityId, Promise<unknown>>();

  constructor(
    private readonly sim: Simulation,
    private readonly host: LentAnswerHost,
  ) {}

  /** `null` gives it back. Resolves after the step that did it. Two quick taps go one after the other: the last one counts. */
  lend(
    member: SocialMember,
    answered: StoredAnswer | null,
    audit: () => Promise<boolean>,
  ): Promise<LendOutcome> {
    const { entity } = member;
    if (entity === null) return Promise.resolve({ ok: false, reason: 'unavailable' });
    const task = (this.tails.get(entity) ?? Promise.resolve()).then(() =>
      this.lendNow(member, answered, audit),
    );
    const tail = task.catch(() => {});
    this.tails.set(entity, tail);
    void tail.then(() => {
      if (this.tails.get(entity) === tail) this.tails.delete(entity);
    });
    return task;
  }

  private async lendNow(
    member: SocialMember,
    answered: StoredAnswer | null,
    audit: () => Promise<boolean>,
  ): Promise<LendOutcome> {
    const unavailable: LendOutcome = { ok: false, reason: 'unavailable' };
    const { entity } = member;
    if (entity === null || !this.canLend(member, entity)) return unavailable;
    if (!(await audit())) return { ok: false, reason: 'audit_failed' };
    // The character may have left or lost its role while the row was written.
    if (!this.canLend(member, entity)) return unavailable;
    const ok = await new Promise<boolean>((settle) => this.order(entity, answered, settle));
    return ok ? { ok: true } : unavailable;
  }

  /** Leave, linger, kick, ban, lost role. No-op when nothing is lent. */
  off(member: SocialMember, by: SuperOffCause): void {
    const { entity } = member;
    if (entity === null || !(this.lent.has(entity) || this.isLent(entity))) return;
    this.order(entity, null, () => {});
    this.host.auditOff(member, 'answer', { answer: null, by });
  }

  playerLeft(entity: EntityId): void {
    this.lent.delete(entity);
  }

  handleTickReport({ commands }: TickReport): void {
    if (this.pending.size === 0) return;
    for (const { command, result } of commands) {
      const settle = this.pending.get(command);
      if (!settle) continue;
      this.pending.delete(command);
      settle(result.ok);
    }
  }

  private isLent(entity: EntityId): boolean {
    const { world } = this.sim;
    return world.exists(entity) && (world.get(entity, Branch)?.staff ?? null) !== null;
  }

  private canLend(member: SocialMember, entity: EntityId): boolean {
    return this.host.allowed(member, entity) && ranksOf(this.sim, entity) > 0;
  }

  private order(
    entity: EntityId,
    answered: StoredAnswer | null,
    settle: (ok: boolean) => void,
  ): void {
    if (answered) this.lent.add(entity);
    else this.lent.delete(entity);
    const payload: BranchLendPayload = {
      entity,
      answer: answered?.answer ?? null,
      rank: answered?.rank ?? 1,
    };
    const command: Command<BranchLendPayload> = {
      type: BRANCHES_COMMANDS.lend,
      actor: null,
      payload,
    };
    this.pending.set(command, settle);
    this.sim.enqueue(command);
  }
}
