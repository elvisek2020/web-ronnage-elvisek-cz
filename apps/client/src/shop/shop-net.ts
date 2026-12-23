/**
 * M6 (docs/milestones/M6.md §12.3): the trades of the client. One request at a time; it ends with
 * the `inventory_delta` of its own reason, with `shop_rejected`, or after `SHOP_TIMEOUT_MS` without
 * an answer (over the rate limit the server drops a message). A delta with another reason (an
 * automatic pickup the trade waited for) never ends it. Nothing is retried and nothing is shown
 * before the answer. No DOM, timers injectable.
 *
 * „Koupit a nasadit“ is a purchase followed by `item_equip` of the new instance: gear always lands in
 * a place of its own, so the instance is the one of the delta the bag did not hold when the purchase
 * was asked for. A refused equip leaves the purchase as it is.
 */
import type {
  InventoryDeltaMessage,
  InventoryRejectedMessage,
  ShopRejectedMessage,
  ShopSellLine,
} from '@ronnage/protocol';
import type { MessageParams } from '../i18n/translator';
import type { InventoryModel } from '../inventory/inventory-model';
import type { InventoryNet, InventorySend } from '../inventory/inventory-net';
import type { MutationBudget } from '../inventory/mutation-budget';

/** A request without an answer gives the controls back after this long (ms). */
export const SHOP_TIMEOUT_MS = 8_000;
/** Shortest gap between two trades (ms): below the smallest rate of the `shop_*` messages (3/s). */
export const SHOP_SEND_GAP_MS = 350;

export type ShopRequest =
  | { kind: 'buy'; itemId: string; qty: number; total: number; equip: boolean }
  | { kind: 'sell'; lines: ShopSellLine[]; total: number }
  | { kind: 'buyback'; entryId: string }
  | { kind: 'equip'; instanceId: string };

export type ShopOutcome =
  | {
      kind: 'done';
      request: ShopRequest;
      /** Buy, take back: instances that are new in the bag. */
      added: string[];
    }
  | { kind: 'refused'; request: ShopRequest; i18nKey: string; params?: MessageParams };

const REASONS = {
  buy: 'shop_buy',
  sell: 'shop_sell',
  buyback: 'shop_buyback',
  equip: 'equip',
} as const;
const NO_ANSWER_KEY = 'ui.shop.no_answer';

export interface ShopNetOptions {
  send: InventorySend;
  model: InventoryModel;
  inventory: Pick<InventoryNet, 'equip' | 'busy'>;
  budget: MutationBudget;
  /** The request ended. */
  settled: (outcome: ShopOutcome) => void;
  now?: () => number;
  setTimer?: (run: () => void, ms: number) => unknown;
  clearTimer?: (timer: unknown) => void;
}

interface Pending {
  request: ShopRequest;
  npcId: string;
  /** Instances in the bag when the request was made. */
  known: ReadonlySet<string>;
}

export class ShopNet {
  private readonly now: () => number;
  private readonly setTimer: (run: () => void, ms: number) => unknown;
  private readonly clearTimer: (timer: unknown) => void;
  private pending: Pending | null = null;
  private timer: unknown = null;
  private lastSentMs = Number.NEGATIVE_INFINITY;

  constructor(private readonly options: ShopNetOptions) {
    this.now = options.now ?? (() => performance.now());
    this.setTimer = options.setTimer ?? ((run, ms) => setTimeout(run, ms));
    this.clearTimer =
      options.clearTimer ?? ((timer) => clearTimeout(timer as ReturnType<typeof setTimeout>));
  }

  get busy(): boolean {
    return this.pending !== null;
  }

  /** The running request, null = none. */
  get request(): ShopRequest | null {
    return this.pending?.request ?? null;
  }

  /** Starts a request; false while another one runs. The message leaves as soon as the rates allow. */
  start(npcId: string, request: ShopRequest): boolean {
    if (this.pending || !this.options.model.loaded) return false;
    this.pending = {
      request,
      npcId,
      known: new Set(this.options.model.entries().map((entry) => entry.instanceId)),
    };
    this.dispatch();
    return true;
  }

  onDelta(delta: InventoryDeltaMessage): void {
    const { pending } = this;
    if (!pending || delta.reason !== REASONS[pending.request.kind]) return;
    const added = delta.upserted
      .filter((item) => item.slot.startsWith('bag:') && !pending.known.has(item.instanceId))
      .map((item) => item.instanceId);
    const { request } = pending;
    const [fresh] = added;
    this.reset();
    if (request.kind === 'buy' && request.equip && fresh !== undefined) {
      this.start(pending.npcId, { kind: 'equip', instanceId: fresh });
    }
    this.options.settled({ kind: 'done', request, added });
  }

  onShopRejected(message: ShopRejectedMessage): void {
    const { pending } = this;
    if (!pending || pending.request.kind !== message.action) return;
    this.refuse(message.i18nKey, message.params);
  }

  /** True when the refusal answers the equip of this window (it is shown on the leaf). */
  onInventoryRejected(message: InventoryRejectedMessage): boolean {
    if (this.pending?.request.kind !== 'equip' || message.action !== 'equip') return false;
    this.refuse(message.i18nKey, message.params);
    return true;
  }

  /** The conversation ended or a new room began: nobody waits any more. */
  reset(): void {
    this.stopTimer();
    this.pending = null;
  }

  private dispatch(): void {
    const { pending } = this;
    if (!pending) return;
    const now = this.now();
    const wait = Math.max(
      this.options.budget.waitMs(now),
      this.lastSentMs + SHOP_SEND_GAP_MS - now,
      this.options.inventory.busy ? SHOP_SEND_GAP_MS : 0,
    );
    if (wait > 0) {
      this.arm(wait, () => this.dispatch());
      return;
    }
    if (!this.deliver(pending)) {
      this.refuse(NO_ANSWER_KEY);
      return;
    }
    this.lastSentMs = now;
    this.arm(SHOP_TIMEOUT_MS, () => this.refuse(NO_ANSWER_KEY));
  }

  private deliver({ npcId, request }: Pending): boolean {
    const { send, inventory, budget } = this.options;
    if (request.kind === 'equip') return inventory.equip(request.instanceId);
    const sent =
      request.kind === 'buy'
        ? send('shop_buy', {
            npcId,
            itemId: request.itemId,
            qty: request.qty,
            total: request.total,
          })
        : request.kind === 'sell'
          ? send('shop_sell', { npcId, lines: request.lines, total: request.total })
          : send('shop_buyback', { npcId, entryId: request.entryId });
    if (sent) budget.spend(this.now());
    return sent;
  }

  private refuse(i18nKey: string, params?: MessageParams): void {
    const { pending } = this;
    if (!pending) return;
    this.reset();
    this.options.settled({
      kind: 'refused',
      request: pending.request,
      i18nKey,
      ...(params ? { params } : {}),
    });
  }

  private arm(ms: number, run: () => void): void {
    this.stopTimer();
    this.timer = this.setTimer(() => {
      this.timer = null;
      run();
    }, ms);
  }

  private stopTimer(): void {
    if (this.timer !== null) this.clearTimer(this.timer);
    this.timer = null;
  }
}
