/**
 * What the module `branches` knows goes to its owner (`branch_state`) and into the state everybody sees (`PlayerState.answer`); the stored
 * answer comes back when the character does, and a new one is saved at once, in one write with the skill points it cost. Rules and checks are
 * the simulation's.
 */
import {
  BRANCH_REJECT_REASONS,
  type BranchAction,
  type BranchRejectReason,
  type BranchStateMessage,
} from '@ronnage/protocol';
import {
  ANSWERS_COMMANDS,
  BRANCHES_COMMANDS,
  type BranchRestorePayload,
  branchStateOf,
  type EntityId,
  findPlayerEntity,
  seenAnswerOf,
  type TickReport,
} from '@ronnage/sim';
import type { BranchAnswer } from '@ronnage/content-schema';
import type { StoredAnswer } from '../../characters/types';
import type { Member, RoomContext } from '../../rooms/host/room-host';
import type { ProgressSaves } from '../../rooms/host/tokens';

const ACTIONS: ReadonlyMap<string, BranchAction> = new Map([
  [ANSWERS_COMMANDS.choose, 'choose'],
  [ANSWERS_COMMANDS.learn, 'learn'],
]);

const isReason = (reason: string): reason is BranchRejectReason =>
  Object.hasOwn(BRANCH_REJECT_REASONS, reason);

export class ZoneAnswers {
  /** Read at the join, until the entity is there. */
  private readonly staged = new Map<string, StoredAnswer | null>();
  /** Whose candle was taken after they left: a join that read the row before that has the old answer. */
  private readonly paidLate = new Map<string, BranchAnswer>();
  /** Whose buttons changed in this step: told once, before `skills`. True = it happened now, false = only restored. */
  private readonly due = new Map<EntityId, boolean>();
  /** Who answered or learned in this step: saved at its end. */
  private readonly toSave = new Set<EntityId>();

  constructor(
    private readonly room: Pick<RoomContext, 'sim' | 'state' | 'sendToEntity' | 'log'>,
    private readonly saves: Pick<ProgressSaves, 'xpMarksOf' | 'saveProgress'>,
  ) {}

  subscribe(): void {
    const { sim, state } = this.room;
    sim.bus.on('branches.changed', ({ entity, cause }) => {
      this.due.set(entity, this.due.get(entity) === true || cause !== 'restore');
      const player = state.players.get(String(entity));
      if (player) player.answer = seenAnswerOf(sim.world, entity) ?? '';
      if (cause === 'choose' || cause === 'learn') this.keep(entity);
    });
    sim.bus.on('inventory.committed', ({ mutation: { answer, characterId } }) => {
      if (answer === undefined || findPlayerEntity(sim.world, characterId) !== undefined) return;
      this.paidLate.set(characterId, answer);
    });
    // The command was accepted, the candle could not be taken.
    sim.bus.on('answers.failed', ({ entity }) => this.refuse(entity, 'choose', 'db_error'));
  }

  /**
   * In the very moment the answer counts, so no snapshot has the points without the button or the button without the points
   * (`QuestXpMarks`). A save that fails keeps the mark for the next one.
   */
  private keep(entity: EntityId): void {
    const { answer = null, rank = 0 } = branchStateOf(this.room.sim.world, entity) ?? {};
    if (answer === null) return;
    const marks = this.saves.xpMarksOf(entity);
    if (!marks) throw new Error(`answer of entity ${entity} without a binding`);
    marks.setAnswer({ answer, rank });
    this.toSave.add(entity);
  }

  /** End of the step: never inside an event, others may still have something to add to the same snapshot. */
  afterStep(): void {
    for (const entity of this.toSave) this.saves.saveProgress(entity);
    this.toSave.clear();
  }

  private refuse(entity: EntityId, action: BranchAction, reason: BranchRejectReason): void {
    const { i18nKey } = BRANCH_REJECT_REASONS[reason];
    this.room.sendToEntity(entity, 'branch_rejected', { action, reason, i18nKey });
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
    const marks = this.saves.xpMarksOf(entity);
    const stored = marks?.answer ?? staged;
    const paid = this.paidLate.get(characterId);
    this.paidLate.delete(characterId);
    if (stored === null) return;
    const now: StoredAnswer = paid === undefined ? stored : { ...stored, answer: paid };
    if (paid !== undefined) marks?.setAnswer(now);
    const payload: BranchRestorePayload = { entity, ...now };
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
      this.refuse(command.actor, action, isReason(result.reason) ? result.reason : 'invalid');
    }
  }
}
