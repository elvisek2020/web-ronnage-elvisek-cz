/**
 * R3: the one button that is asked for (`OneRequest`). It ends when the server says the own answer has it (`branch_state`), refuses it, or does not answer in
 * time. Nothing is shown before the answer. No DOM.
 */
import type { BranchRejectedMessage, BranchStateMessage } from '@ronnage/protocol';
import type { InventoryNet, InventorySend } from '../inventory/inventory-net';
import type { MutationBudget } from '../inventory/mutation-budget';
import { OneRequest } from '../net/one-request';

export type LessonOutcome =
  | { readonly kind: 'done'; readonly rank: number }
  | { readonly kind: 'refused'; readonly rank: number; readonly i18nKey: string };

export interface LessonNetOptions {
  readonly send: InventorySend;
  readonly inventory: Pick<InventoryNet, 'busy'>;
  readonly budget: MutationBudget;
  readonly settled: (outcome: LessonOutcome) => void;
  readonly now?: () => number;
}

export class LessonNet {
  private readonly asked: OneRequest<number>;

  constructor(private readonly options: LessonNetOptions) {
    const { budget, inventory, now, send, settled } = options;
    this.asked = new OneRequest({
      ...{ budget, inventory, ...(now && { now }) },
      send: (rank) => send('branch_learn', { rank }),
      lost: (rank) => settled({ kind: 'refused', rank, i18nKey: 'ui.branch.learn.no_answer' }),
    });
  }

  get busy(): boolean {
    return this.asked.pending !== null;
  }

  /** False while another one runs. */
  start(rank: number): boolean {
    return this.asked.start(rank);
  }

  /** `branch_state` came. */
  told(state: Pick<BranchStateMessage, 'answer' | 'rank'> | null): void {
    const { pending } = this.asked;
    if (pending === null || !state || state.answer === null || state.rank < pending) return;
    this.reset();
    this.options.settled({ kind: 'done', rank: pending });
  }

  /** True = it answers the own request. */
  refused({ action, i18nKey }: BranchRejectedMessage): boolean {
    const { pending } = this.asked;
    if (pending === null || action !== 'learn') return false;
    this.reset();
    this.options.settled({ kind: 'refused', rank: pending, i18nKey });
    return true;
  }

  /** The talk is over or another room began: nobody waits any more. */
  reset(): void {
    this.asked.end();
  }
}
