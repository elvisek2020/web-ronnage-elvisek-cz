/**
 * Trading bots (docs/milestones/M6.md §15, ADR 0050): with `--shop <share>` that share of the bots goes
 * shopping about once a minute: walk to the nearest trader, talk, open the shop, sell something, buy a
 * draught (or take the sale back when the money is short), leave. Every trade waits for its answer
 * (`inventory_delta` or `shop_rejected`), so an unanswered or failed one is always a server problem. A
 * pure state machine like LootController (time as `nowMs`); the bot sends what `tick` returns.
 */
import type { ContentBundle, Item, ShopRules } from '@ronnage/content-schema';
import type {
  InventoryDeltaMessage,
  InventoryItemView,
  InventoryMessage,
  NpcDialogueMessage,
  ShopBuybackListMessage,
  ShopOpenMessage,
} from '@ronnage/protocol';
import { isJunk, isPlacedFor, sellTotal, sellUnitPrice } from '@ronnage/shared';
import type { Point, Random } from './nav';
import { isRunningBot } from './run';

export const SHOP_TIMING = {
  /** Between the ends of two shopping trips, ±30 %; the first one starts anywhere within it. */
  intervalMs: 60_000,
  /** Pause after a refused or lost step before the next trip. */
  retryMs: 15_000,
  /** Longest wait for a dialogue (the walk there included), a shop window or a trade. */
  walkTimeoutMs: 25_000,
  answerTimeoutMs: 5_000,
  /** One move towards a far trader. */
  hopTimeoutMs: 15_000,
} as const;

/** A trader farther than this is not worth the way (a `--spread` bot is still on its road). */
export const SHOP_MAX_DISTANCE_M = 150;
/** Straight part of the way per `move_to`. */
const HOP_M = 50;
const MAX_HOPS = 6;
const MAX_LINES = 10;

/** What a trading bot needs to know from the content bundle. */
export interface ShopWorld {
  /** Traders per zone; those who walk (M6.5) belong to players. */
  traders: Readonly<Record<string, readonly { npcId: string; x: number; z: number }[]>>;
  items: Readonly<Record<string, Item>>;
  rules: ShopRules;
  /** Straight distance from which `npc_interact` walks on its own (a little below the limit). */
  approachM: number;
}

export function shopWorldOf(content: ContentBundle): ShopWorld {
  return {
    traders: Object.fromEntries(
      Object.values(content.zones).map((zone) => [
        zone.id,
        zone.npcs
          .filter(
            (one) =>
              !one.route &&
              isPlacedFor(one, () => false) &&
              content.npcs[one.npc]?.shop !== undefined,
          )
          .map(({ npc, x, z }) => ({ npcId: npc, x, z })),
      ]),
    ),
    items: content.items,
    rules: content.balance.shop,
    approachM: content.balance.npc.approach_max_m * 0.8,
  };
}

/** Whether bot `index` trades (`--shop <share>`): the same even spread as `--run`. */
export function isShopBot(index: number, share: number): boolean {
  return isRunningBot(index, share);
}

export interface ShopCounters {
  /** Trips started, shops opened and trips that ended with at least one trade. */
  trips: number;
  opened: number;
  finished: number;
  sold: number;
  bought: number;
  boughtBack: number;
  /** `npc_rejected` and `shop_rejected` by reason. */
  npcRejected: Record<string, number>;
  shopRejected: Record<string, number>;
  /** `npc_closed` during a trip by reason (`ended` is the bot's own goodbye). */
  closed: Record<string, number>;
  /** Trades without any answer. */
  unanswered: number;
}

export function emptyShopCounters(): ShopCounters {
  return {
    trips: 0,
    opened: 0,
    finished: 0,
    sold: 0,
    bought: 0,
    boughtBack: 0,
    npcRejected: {},
    shopRejected: {},
    closed: {},
    unanswered: 0,
  };
}

const bump = (record: Record<string, number>, key: string, by = 1): void => {
  record[key] = (record[key] ?? 0) + by;
};

export function addShopCounters(into: ShopCounters, from: ShopCounters): void {
  into.trips += from.trips;
  into.opened += from.opened;
  into.finished += from.finished;
  into.sold += from.sold;
  into.bought += from.bought;
  into.boughtBack += from.boughtBack;
  into.unanswered += from.unanswered;
  for (const key of ['npcRejected', 'shopRejected', 'closed'] as const) {
    for (const [reason, count] of Object.entries(from[key])) bump(into[key], reason, count);
  }
}

/** Refusals of a well-behaved bot that only a server (or stale bundle) problem explains. */
const BROKEN_REASONS = [
  'failed',
  'invalid',
  'not_found',
  'price_changed',
  'not_in_stock',
  'not_sellable',
  'equipped',
  'buyback_gone',
  'too_fast',
] as const;

/** Problems of a `--shop` run (empty = fine). */
export function shopProblems(counters: ShopCounters): string[] {
  const problems: string[] = [];
  const broken = BROKEN_REASONS.filter((reason) => counters.shopRejected[reason]);
  if (broken.length > 0) {
    problems.push(
      `shop: unexpected refusals (${broken.map((r) => `${r} ${counters.shopRejected[r]}`).join(', ')})`,
    );
  }
  if (counters.unanswered > 0) problems.push(`shop: ${counters.unanswered} unanswered trade(s)`);
  if (counters.sold + counters.bought + counters.boughtBack === 0) {
    problems.push('shop: nobody traded');
  }
  return problems;
}

/** A message for the server. */
export type ShopSend =
  | { type: 'move_to'; payload: { x: number; z: number; seq: number } }
  | { type: 'npc_interact'; payload: { npcId: string } }
  | { type: 'npc_choose'; payload: { npcId: string; node: string; option: string } }
  | { type: 'npc_close'; payload: Record<string, never> }
  | {
      type: 'shop_sell';
      payload: { npcId: string; lines: { instanceId: string; qty: number }[]; total: number };
    }
  | {
      type: 'shop_buy';
      payload: { npcId: string; itemId: string; qty: number; total: number };
    }
  | { type: 'shop_buyback'; payload: { npcId: string; entryId: string } };

type Phase =
  | { kind: 'idle' }
  /** Walking towards a far trader. */
  | { kind: 'hop'; untilMs: number }
  /** Waiting for `npc_dialogue`, `shop_open`, or the answer to a trade. */
  | { kind: 'talk' | 'open' | 'trade'; untilMs: number }
  /** An answer came: decide the next step. */
  | { kind: 'decide' };

export class ShopController {
  readonly counters: ShopCounters = emptyShopCounters();
  private phase: Phase = { kind: 'idle' };
  private nextTripMs: number;
  private npcId = '';
  private hops = 0;
  private dialogue: NpcDialogueMessage | null = null;
  private shop: ShopOpenMessage | null = null;
  private buyback: ShopBuybackListMessage['entries'] = [];
  private bag = new Map<string, InventoryItemView>();
  private money = 0;
  /** Trades of this trip. */
  private step = 0;
  private trades = 0;
  private seq = 0;

  constructor(
    private readonly world: ShopWorld,
    private readonly random: Random,
    startMs: number,
    /** Reachable point near (x, z) for a hop. */
    private readonly near: (x: number, z: number) => Point,
  ) {
    this.nextTripMs = startMs + random() * SHOP_TIMING.intervalMs;
  }

  /** True during a trip: no wandering, attacks or loot walks. */
  get busy(): boolean {
    return this.phase.kind !== 'idle';
  }

  onInventory(message: InventoryMessage): void {
    this.money = message.currency;
    this.bag = new Map(message.items.map((item) => [item.slot, item]));
  }

  onDelta(message: InventoryDeltaMessage): void {
    if (message.currency !== undefined) this.money = message.currency;
    for (const slot of message.removed) this.bag.delete(slot);
    for (const item of message.upserted) this.bag.set(item.slot, item);
    if (message.reason === 'shop_sell') this.counters.sold++;
    else if (message.reason === 'shop_buy') this.counters.bought++;
    else if (message.reason === 'shop_buyback') this.counters.boughtBack++;
    else return;
    this.trades++;
    if (this.phase.kind === 'trade') this.phase = { kind: 'decide' };
  }

  onDialogue(message: NpcDialogueMessage): void {
    if (this.phase.kind !== 'talk') return;
    this.dialogue = message;
    this.phase = { kind: 'decide' };
  }

  onShopOpen(message: ShopOpenMessage): void {
    this.buyback = message.buyback;
    if (this.phase.kind !== 'open') return;
    this.shop = message;
    this.counters.opened++;
    this.phase = { kind: 'decide' };
  }

  onBuybackList(message: ShopBuybackListMessage): void {
    this.buyback = message.entries;
  }

  onNpcRejected(nowMs: number, reason: string): void {
    bump(this.counters.npcRejected, reason);
    if (this.phase.kind === 'talk' || this.phase.kind === 'open') this.end(nowMs, true);
  }

  onShopRejected(nowMs: number, reason: string): void {
    bump(this.counters.shopRejected, reason);
    if (this.phase.kind !== 'trade') return;
    // The conversation is over; anything else only skips this step.
    if (reason === 'no_session' || reason === 'out_of_range') this.end(nowMs, true);
    else this.phase = { kind: 'decide' };
  }

  onClosed(nowMs: number, reason: string): void {
    if (!this.busy) return;
    bump(this.counters.closed, reason);
    this.end(nowMs, true);
  }

  /** The bot died, was moved or got a new entity: the trip is off. */
  abort(nowMs: number): void {
    if (this.busy) this.end(nowMs, true);
  }

  private end(nowMs: number, early: boolean): void {
    if (this.trades > 0) this.counters.finished++;
    this.phase = { kind: 'idle' };
    this.dialogue = null;
    this.shop = null;
    const { intervalMs, retryMs } = SHOP_TIMING;
    this.nextTripMs = nowMs + (early ? retryMs : intervalMs * (0.7 + this.random() * 0.6));
  }

  /** The next message to send, if any. `free` = alive and neither fighting nor picking up. */
  tick(
    nowMs: number,
    zoneId: string,
    own: { x: number; z: number; moving: boolean } | undefined,
    free: boolean,
  ): ShopSend | null {
    if (!own) return null;
    const { phase } = this;
    if (phase.kind === 'idle') {
      if (!free || nowMs < this.nextTripMs) return null;
      const nearest = (this.world.traders[zoneId] ?? [])
        .map((npc) => ({ ...npc, distance: Math.hypot(npc.x - own.x, npc.z - own.z) }))
        .sort((a, b) => a.distance - b.distance)[0];
      if (!nearest || nearest.distance > SHOP_MAX_DISTANCE_M) {
        this.nextTripMs = nowMs + SHOP_TIMING.retryMs;
        return null;
      }
      this.counters.trips++;
      this.npcId = nearest.npcId;
      this.hops = 0;
      this.step = 0;
      this.trades = 0;
      return this.approach(nowMs, zoneId, own);
    }
    if (phase.kind === 'hop') {
      if (own.moving && nowMs < phase.untilMs) return null;
      // Give the server a moment to start the walk.
      if (nowMs < phase.untilMs - SHOP_TIMING.hopTimeoutMs + 1_000) return null;
      return this.approach(nowMs, zoneId, own);
    }
    if (phase.kind === 'decide') return this.decide(nowMs);
    if (nowMs < phase.untilMs) return null;
    if (phase.kind === 'trade') this.counters.unanswered++;
    this.end(nowMs, true);
    return { type: 'npc_close', payload: {} };
  }

  private approach(nowMs: number, zoneId: string, own: Point): ShopSend | null {
    const npc = this.world.traders[zoneId]?.find((candidate) => candidate.npcId === this.npcId);
    if (!npc) {
      this.end(nowMs, true);
      return null;
    }
    const distance = Math.hypot(npc.x - own.x, npc.z - own.z);
    if (distance <= this.world.approachM) {
      this.phase = { kind: 'talk', untilMs: nowMs + SHOP_TIMING.walkTimeoutMs };
      return { type: 'npc_interact', payload: { npcId: this.npcId } };
    }
    if (++this.hops > MAX_HOPS) {
      this.end(nowMs, true);
      return null;
    }
    const k = Math.min(1, HOP_M / distance);
    const target = this.near(own.x + (npc.x - own.x) * k, own.z + (npc.z - own.z) * k);
    this.phase = { kind: 'hop', untilMs: nowMs + SHOP_TIMING.hopTimeoutMs };
    this.seq++;
    return { type: 'move_to', payload: { ...target, seq: this.seq } };
  }

  private decide(nowMs: number): ShopSend | null {
    const { npcId } = this;
    if (!this.shop) {
      const option = this.dialogue?.options.find((candidate) => candidate.kind === 'shop');
      if (this.dialogue && option) {
        this.phase = { kind: 'open', untilMs: nowMs + SHOP_TIMING.answerTimeoutMs };
        return {
          type: 'npc_choose',
          payload: { npcId, node: this.dialogue.node, option: option.id },
        };
      }
      this.end(nowMs, true);
      return { type: 'npc_close', payload: {} };
    }
    const trade = (): Phase => ({
      kind: 'trade',
      untilMs: nowMs + SHOP_TIMING.answerTimeoutMs,
    });
    this.step++;
    if (this.step === 1) {
      const sale = this.sale();
      if (sale) {
        this.phase = trade();
        return { type: 'shop_sell', payload: { npcId, ...sale } };
      }
      this.step++;
    }
    if (this.step === 2) {
      const ware = this.shop.offers
        .filter(({ itemId, price }) => this.world.items[itemId]?.use && price <= this.money)
        .sort((a, b) => a.price - b.price)[0];
      if (ware) {
        this.phase = trade();
        return {
          type: 'shop_buy',
          payload: { npcId, itemId: ware.itemId, qty: 1, total: ware.price },
        };
      }
      const entry = this.buyback[0];
      if (entry && entry.price <= this.money) {
        this.phase = trade();
        return { type: 'shop_buyback', payload: { npcId, entryId: entry.entryId } };
      }
    }
    this.end(nowMs, false);
    return { type: 'npc_close', payload: {} };
  }

  /** Junk and spare gear from the bag, else one piece of whatever can be sold. */
  private sale(): { lines: { instanceId: string; qty: number }[]; total: number } | null {
    const rows = [...this.bag.values()].flatMap((row) => {
      const item = this.world.items[row.itemId];
      const unit = item ? sellUnitPrice(item, this.world.rules) : 0;
      return item && unit > 0 && row.slot.startsWith('bag:') ? [{ row, item, unit }] : [];
    });
    const spare = rows.filter(({ item }) => isJunk(item) || item.type !== 'consumable');
    const chosen = (spare.length > 0 ? spare.slice(0, MAX_LINES) : rows.slice(0, 1)).map(
      ({ row, item, unit }) => ({
        instanceId: row.instanceId,
        qty: item.type === 'consumable' ? 1 : row.qty,
        unit,
      }),
    );
    const total = sellTotal(chosen);
    if (chosen.length === 0 || total === null) return null;
    return { lines: chosen.map(({ instanceId, qty }) => ({ instanceId, qty })), total };
  }
}
