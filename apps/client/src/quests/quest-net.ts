/**
 * M6.1 (docs/milestones/M6.1.md §9.2): the quest requests of the client: accept, hand in, abandon. One
 * at a time; it ends with the server's answer or after `QUEST_TIMEOUT_MS` without one (over the rate
 * limit a message is dropped silently). Nothing is shown before the answer. A hand-in also draws from the
 * budget of the bag. No DOM, timers injectable.
 *
 * An answer that arrives after the timeout changes nothing here; store and completion moment follow
 * the messages by themselves.
 */
import type {
  QuestCompletedMessage,
  QuestLogMessage,
  QuestRejectedMessage,
  QuestRejectReason,
  QuestUpdateMessage,
} from '@ronnage/protocol';
import type { MessageParams } from '../i18n/translator';
import type { InventorySend } from '../inventory/inventory-net';
import type { MutationBudget } from '../inventory/mutation-budget';

/** A request without an answer gives the buttons back after this long (ms). */
export const QUEST_TIMEOUT_MS = 8_000;
/** Shortest gap between two requests (ms): below the smallest rate of the messages (2/s). */
export const QUEST_SEND_GAP_MS = 550;

export type QuestRequest =
  | { action: 'accept'; npcId: string; questId: string }
  | { action: 'turn_in'; npcId: string; questId: string; choice?: string }
  | { action: 'abandon'; questId: string };

export type QuestOutcome =
  | { kind: 'done'; request: QuestRequest; completed?: QuestCompletedMessage }
  | {
      kind: 'refused';
      request: QuestRequest;
      reason: QuestRejectReason;
      i18nKey: string;
      params?: MessageParams;
    };

export interface QuestNetOptions {
  send: InventorySend;
  budget: MutationBudget;
  /** The request ended. */
  settled: (outcome: QuestOutcome) => void;
  now?: () => number;
  setTimer?: (run: () => void, ms: number) => unknown;
  clearTimer?: (timer: unknown) => void;
}

export class QuestNet {
  private pending: QuestRequest | null = null;
  private timer: unknown = null;
  private lastSentMs = Number.NEGATIVE_INFINITY;
  private readonly now: () => number;
  private readonly setTimer: (run: () => void, ms: number) => unknown;
  private readonly clearTimer: (timer: unknown) => void;

  constructor(private readonly options: QuestNetOptions) {
    this.now = options.now ?? (() => performance.now());
    this.setTimer = options.setTimer ?? ((run, ms) => setTimeout(run, ms));
    this.clearTimer =
      options.clearTimer ?? ((timer) => clearTimeout(timer as ReturnType<typeof setTimeout>));
  }

  get busy(): boolean {
    return this.pending !== null;
  }

  /** The answer about this quest is still to come. */
  waitsFor(questId: string): boolean {
    return this.pending?.questId === questId;
  }

  /** False while another request runs. The message leaves as soon as the rates allow. */
  start(request: QuestRequest): boolean {
    if (this.pending) return false;
    this.pending = request;
    this.dispatch();
    return true;
  }

  onUpdate({ change, questId }: QuestUpdateMessage): void {
    const action = change === 'abandoned' ? 'abandon' : change === 'accepted' ? 'accept' : null;
    if (this.pending?.action === action && this.pending?.questId === questId) this.finish();
  }

  /** Accepted and abandoned in one step comes as a whole log. */
  onLog({ available, active }: QuestLogMessage): void {
    const { pending } = this;
    if (!available || !pending || pending.action === 'turn_in') return;
    const running = active.some(({ questId }) => questId === pending.questId);
    if (running === (pending.action === 'accept')) this.finish();
  }

  onCompleted(message: QuestCompletedMessage): void {
    if (this.pending?.action === 'turn_in' && this.pending.questId === message.questId) {
      this.finish(message);
    }
  }

  /** True = it answers the running request (somebody shows it). */
  onRejected({ action, questId, reason, i18nKey, params }: QuestRejectedMessage): boolean {
    const { pending } = this;
    if (pending?.action !== action) return false;
    if (questId !== undefined && questId !== pending.questId) return false;
    this.refuse(reason, i18nKey, params);
    return true;
  }

  /** The conversation ended or a new room began: nobody waits any more. */
  reset(): void {
    if (this.timer !== null) this.clearTimer(this.timer);
    this.timer = null;
    this.pending = null;
  }

  private dispatch(): void {
    const { pending, options } = this;
    if (!pending) return;
    const now = this.now();
    const wait = Math.max(
      this.lastSentMs + QUEST_SEND_GAP_MS - now,
      pending.action === 'turn_in' ? options.budget.waitMs(now) : 0,
    );
    if (wait > 0) {
      this.arm(wait, () => this.dispatch());
      return;
    }
    if (!this.deliver(pending)) {
      this.failed();
      return;
    }
    if (pending.action === 'turn_in') options.budget.spend(now);
    this.lastSentMs = now;
    this.arm(QUEST_TIMEOUT_MS, () => this.failed());
  }

  private deliver(request: QuestRequest): boolean {
    const { send } = this.options;
    const { questId } = request;
    switch (request.action) {
      case 'accept':
        return send('quest_accept', { npcId: request.npcId, questId });
      case 'turn_in':
        return send('quest_turn_in', {
          npcId: request.npcId,
          questId,
          ...(request.choice === undefined ? {} : { choice: request.choice }),
        });
      case 'abandon':
        return send('quest_abandon', { questId });
    }
  }

  private finish(completed?: QuestCompletedMessage): void {
    const { pending } = this;
    if (!pending) return;
    this.reset();
    this.options.settled({ kind: 'done', request: pending, ...(completed ? { completed } : {}) });
  }

  private failed(): void {
    const handIn = this.pending?.action === 'turn_in';
    this.refuse(
      handIn ? 'failed' : 'unavailable',
      handIn ? 'error.quest_failed' : 'error.quest_unavailable',
    );
  }

  private refuse(reason: QuestRejectReason, i18nKey: string, params?: MessageParams): void {
    const { pending } = this;
    if (!pending) return;
    this.reset();
    this.options.settled({
      kind: 'refused',
      request: pending,
      reason,
      i18nKey,
      ...(params ? { params } : {}),
    });
  }

  private arm(ms: number, run: () => void): void {
    if (this.timer !== null) this.clearTimer(this.timer);
    this.timer = this.setTimer(() => {
      this.timer = null;
      run();
    }, ms);
  }
}
