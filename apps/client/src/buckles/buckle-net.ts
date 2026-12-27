/**
 * V3: the one step that is asked for (`OneRequest`). It ends when the server says the buckle has it (`buckles`), refuses it, or does not answer for
 * `BUCKLE_TIMEOUT_MS`. Nothing is shown before the answer. `failed` is an answer as well: what the database has comes right behind it. No DOM.
 */
import type { BuckleRejectedMessage, BuckleTemperMessage } from '@ronnage/protocol';
import { buckleStepOf } from '@ronnage/shared';
import type { MessageParams } from '../i18n/translator';
import type { InventoryModel } from '../inventory/inventory-model';
import type { InventoryNet, InventorySend } from '../inventory/inventory-net';
import type { MutationBudget } from '../inventory/mutation-budget';
import { OneRequest, REQUEST_GAP_MS, REQUEST_TIMEOUT_MS } from '../net/one-request';
import type { OwnSteps } from './buckle-model';

export const BUCKLE_TIMEOUT_MS = REQUEST_TIMEOUT_MS;
export const BUCKLE_SEND_GAP_MS = REQUEST_GAP_MS;

export type BuckleOutcome =
  | { readonly kind: 'done'; readonly request: BuckleTemperMessage }
  | {
      readonly kind: 'refused';
      readonly request: BuckleTemperMessage;
      readonly i18nKey: string;
      readonly params?: MessageParams;
    };

export interface BuckleNetOptions {
  readonly send: InventorySend;
  readonly model: Pick<InventoryModel, 'loaded'>;
  readonly inventory: Pick<InventoryNet, 'busy'>;
  readonly budget: MutationBudget;
  readonly settled: (outcome: BuckleOutcome) => void;
  readonly now?: () => number;
}

export class BuckleNet {
  private readonly asked: OneRequest<BuckleTemperMessage>;

  constructor(private readonly options: BuckleNetOptions) {
    const { budget, inventory, now, send, settled } = options;
    this.asked = new OneRequest({
      ...{ budget, inventory, ...(now && { now }) },
      send: (request) => send('buckle_temper', request),
      lost: (request) => settled({ kind: 'refused', request, i18nKey: 'ui.buckles.no_answer' }),
    });
  }

  get busy(): boolean {
    return this.asked.pending !== null;
  }

  /** False while another one runs. The message leaves as soon as the limits allow. */
  start(request: BuckleTemperMessage): boolean {
    return this.options.model.loaded && this.asked.start(request);
  }

  /** `buckles` came. */
  told(steps: OwnSteps): void {
    const { pending } = this.asked;
    if (!pending || buckleStepOf(steps, pending.slot) < pending.step) return;
    this.reset();
    this.options.settled({ kind: 'done', request: pending });
  }

  /** True = it answers the own request. */
  refused({ i18nKey, params }: BuckleRejectedMessage): boolean {
    const { pending } = this.asked;
    if (!pending) return false;
    this.reset();
    this.options.settled({ kind: 'refused', request: pending, i18nKey, ...(params && { params }) });
    return true;
  }

  /** The talk is over or another room began: nobody waits any more. */
  reset(): void {
    this.asked.end();
  }
}
