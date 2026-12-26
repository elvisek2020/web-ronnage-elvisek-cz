/**
 * What the module `branches` knows goes to its owner (`branch_state`) and into the state everybody sees (`PlayerState.answer`); the stored
 * answer comes back when the character does. Rules and checks are the simulation's.
 */
import {
  BRANCH_REJECT_REASONS,
  type BranchAction,
  type BranchRejectReason,
  type BranchStateMessage,
} from '@ronnage/protocol';
import {
  BRANCHES_COMMANDS,
  type BranchRestorePayload,
  branchStateOf,
  type EntityId,
  seenAnswerOf,
  type TickReport,
} from '@ronnage/sim';
import type { StoredAnswer } from '../../characters/types';
import type { Member, RoomContext } from '../../rooms/host/room-host';
import type { ProgressSaves } from '../../rooms/host/tokens';

const ACTIONS: ReadonlyMap<string, BranchAction> = new Map([
  [BRANCHES_COMMANDS.choose, 'choose'],
  [BRANCHES_COMMANDS.learn, 'learn'],
]);

const isReason = (reason: string): reason is BranchRejectReason =>
  Object.hasOwn(BRANCH_REJECT_REASONS, reason);

export class ZoneAnswers {
  /** Read at the join, until the entity is there. */
  private readonly staged = new Map<string, StoredAnswer | null>();
  /** Whose buttons changed in this step: told once, before `skills`. True = it happened now, false = only restored. */
  private readonly due = new Map<EntityId, boolean>();

  constructor(
    private readonly room: Pick<RoomContext, 'sim' | 'state' | 'sendToEntity' | 'log'>,
    private readonly saves: Pick<ProgressSaves, 'xpMarksOf'>,
  ) {}

  subscribe(): void {
    const { sim, state } = this.room;
    sim.bus.on('branches.changed', ({ entity, cause }) => {
      this.due.set(entity, this.due.get(entity) === true || cause !== 'restore');
      const player = state.players.get(String(entity));
      if (player) player.answer = seenAnswerOf(sim.world, entity) ?? '';
    });
  }

  stageJoin(characterId: string, stored: StoredAnswer | null): void {
    this.staged.set(characterId, stored);
  }

  /**
   * Whoever was here moments ago and answered then: the marks that came back with its skill points know better than the row, which may have
   * been read before the last save.
   */
  spawned(characterId: string, entity: EntityId): void {
    const staged = this.staged.get(characterId) ?? null;
    this.staged.delete(characterId);
    const stored = this.saves.xpMarksOf(entity)?.answer ?? staged;
    if (stored === null) return;
    const payload: BranchRestorePayload = { entity, ...stored };
    this.room.sim.enqueue({ type: BRANCHES_COMMANDS.restore, actor: null, payload });
  }

  /** Without a word there is no answer. A stored one comes one step after the first `self`, when it is restored. */
  sendJoinState({ entity, client }: Member): void {
    this.due.delete(entity);
    const state = branchStateOf(this.room.sim.world, entity);
    if (state) client.send('branch_state', { ...state, again: true });
  }

  sendDue({ entity, client }: Member): void {
    const isNews = this.due.get(entity);
    if (isNews === undefined) return;
    this.due.delete(entity);
    const state: BranchStateMessage = branchStateOf(this.room.sim.world, entity) ?? {
      answer: null,
      rank: 0,
    };
    client.send('branch_state', isNews ? state : { ...state, again: true });
  }

  left(entity: EntityId): void {
    this.due.delete(entity);
  }

  report({ commands }: TickReport): void {
    for (const { command, result } of commands) {
      if (result.ok) continue;
      if (command.type === BRANCHES_COMMANDS.restore) {
        // The content lost the branches of this class: the old buttons, the row stays as it is.
        this.room.log.warn({ reason: result.reason }, 'answer not restored');
        continue;
      }
      const action = ACTIONS.get(command.type);
      if (!action || command.actor === null) continue;
      const reason = isReason(result.reason) ? result.reason : 'invalid';
      const { i18nKey } = BRANCH_REJECT_REASONS[reason];
      this.room.sendToEntity(command.actor, 'branch_rejected', { action, reason, i18nKey });
    }
  }
}
