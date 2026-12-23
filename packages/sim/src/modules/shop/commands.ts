/**
 * Commands of `shop` (docs/milestones/M6.md §9.2). Each one only PLANS a trade as one inventory
 * mutation; money and goods change when the server's InventoryService committed it. Every refusal
 * emits exactly one `shop.rejected`, also for a command that waited behind an automatic pickup.
 */
import { NPC_CONTENT_LIMITS, type Shop } from '@ronnage/content-schema';
import {
  buyTotal,
  isEquipSlotKey,
  isSellable,
  sellTotal,
  sellUnitPrice,
  type InventoryOp,
} from '@ronnage/shared';
import { z } from 'zod';
import type { Command, CommandHandler, CommandResult, EntityId, SimContext } from '../../core';
import {
  deferBehindBackground,
  inventoryOf,
  planGrant,
  requestMutation,
  type Inventory,
  type ShopMutation,
} from '../inventory';
import { tradeStateOf } from '../npc';
import { Dead } from '../vitals';
import { shopStateOf } from './state';
import {
  SHOP_COMMANDS,
  SHOP_ERRORS,
  type ShopBuybackPayload,
  type ShopBuyPayload,
  type ShopError,
  type ShopSellPayload,
  type ShopTradeKind,
} from './types';

const Id = z.string().min(1).max(NPC_CONTENT_LIMITS.maxIdLength);
const Count = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);

const BuySchema = z.strictObject({ npcId: Id, itemId: Id, qty: Count, total: Count });
const SellSchema = z.strictObject({
  npcId: Id,
  lines: z
    .array(z.strictObject({ instanceId: Id, qty: Count }))
    .min(1)
    .max(NPC_CONTENT_LIMITS.maxSellLines)
    .refine((lines) => new Set(lines.map((line) => line.instanceId)).size === lines.length),
  total: Count,
});
const BuybackSchema = z.strictObject({ npcId: Id, entryId: Id });

/** What a planner decided: the mutation, or why there is none. */
type Plan =
  | {
      ok: true;
      ops: InventoryOp[];
      trade: Omit<ShopMutation, 'kind' | 'shopId'>;
      gained?: Array<{ itemId: string; qty: number }>;
    }
  | { ok: false; reason: ShopError; missing?: number };

const no = (reason: ShopError): Plan => ({ ok: false, reason });
const notEnough = (price: number, currency: number): Plan => ({
  ok: false,
  reason: SHOP_ERRORS.not_enough_gold,
  missing: price - currency,
});

interface Trader {
  ctx: SimContext;
  inventory: Inventory;
  shopId: string;
  shop: Shop;
}

const LEDGER_REASON = { buy: 'shop_buy', sell: 'shop_sell', buyback: 'shop_buyback' } as const;

/**
 * The checks every trade starts with (`SHOP_ERRORS` order: payload, dead, conversation, distance,
 * pending mutation), then `plan`, then the request.
 */
function trade<S extends z.ZodType<{ npcId: string }>>(
  command: Command<unknown>,
  ctx: SimContext,
  action: ShopTradeKind,
  schema: S,
  plan: (trader: Trader, payload: z.output<S>) => Plan,
): CommandResult {
  const { world, content, bus } = ctx;
  const entity = command.actor;
  const inventory = entity === null ? undefined : inventoryOf(world, entity);
  // Nobody to answer: not a loaded player.
  if (entity === null || !inventory) return { ok: false, reason: SHOP_ERRORS.invalid };
  const parsed = schema.safeParse(command.payload);
  const npcId = parsed.success ? parsed.data.npcId : npcIdOf(command.payload);
  const refuse = (reason: ShopError, missing?: number): CommandResult => {
    bus.emit('shop.rejected', {
      entity,
      action,
      npcId,
      reason,
      ...(missing !== undefined ? { missing } : {}),
    });
    return { ok: false, reason };
  };
  if (!parsed.success) return refuse(SHOP_ERRORS.invalid);
  if (world.has(entity, Dead)) return refuse(SHOP_ERRORS.dead);
  const state = tradeStateOf(world, content, entity, npcId);
  if (state !== 'ok') return refuse(state);
  const shopId = content.npcs[npcId]?.shop;
  const shop = shopId !== undefined ? content.shops[shopId] : undefined;
  if (shopId === undefined || !shop) return refuse(SHOP_ERRORS.no_session);
  const pending = deferBehindBackground(ctx, command);
  if (pending) return pending.ok ? pending : refuse(SHOP_ERRORS.busy);

  const planned = plan({ ctx, inventory, shopId, shop }, parsed.data);
  if (!planned.ok) return refuse(planned.reason, planned.missing);
  const requested = requestMutation(ctx, entity, {
    reason: LEDGER_REASON[action],
    ops: planned.ops,
    sourceRef: npcId,
    shop: { kind: action, shopId, ...planned.trade },
    ...(planned.gained ? { gained: planned.gained } : {}),
  });
  if (requested.ok) return { ok: true };
  return refuse(requested.reason === 'busy' ? SHOP_ERRORS.busy : SHOP_ERRORS.invalid);
}

/** The NPC a malformed payload names, '' when it names none (for `shop.rejected`). */
function npcIdOf(payload: unknown): string {
  const npcId = (payload as { npcId?: unknown } | null | undefined)?.npcId;
  return typeof npcId === 'string' && npcId.length <= NPC_CONTENT_LIMITS.maxIdLength ? npcId : '';
}

/** Goods into the bag for `price`: money first, then room. */
function purchase(
  { ctx, inventory }: Trader,
  entity: EntityId,
  goods: { itemId: string; qty: number },
  price: number,
  tradeInfo: Omit<ShopMutation, 'kind' | 'shopId'>,
): Plan {
  if (inventory.currency < price) return notEnough(price, inventory.currency);
  const ops = planGrant(ctx, entity, [goods]);
  if (!ops) return no(SHOP_ERRORS.bag_full);
  ops.push({ op: 'currency', delta: -price });
  return { ok: true, ops, trade: tradeInfo, gained: [{ ...goods }] };
}

/** `shop.buy`: stock → pieces → price the player saw → money → room. Level and class are free. */
export const buyCommand: CommandHandler<ShopBuyPayload> = {
  type: SHOP_COMMANDS.buy,
  handle: (command, ctx) =>
    trade(command, ctx, 'buy', BuySchema, (trader, { itemId, qty, total }) => {
      const { content } = ctx;
      const item = trader.shop.stock.some((ware) => ware.item === itemId)
        ? content.items[itemId]
        : undefined;
      if (!item) return no(SHOP_ERRORS.not_in_stock);
      if (qty > (item.stackable ? content.balance.shop.max_buy_qty : 1)) {
        return no(SHOP_ERRORS.invalid);
      }
      const price = buyTotal(item, trader.shop, qty);
      if (price === null) return no(SHOP_ERRORS.invalid);
      if (price !== total) return no(SHOP_ERRORS.price_changed);
      return purchase(trader, command.actor as EntityId, { itemId, qty }, price, {});
    }),
};

/** `shop.sell`: every line in the bag, whole or in part; one bad line refuses the whole sale. */
export const sellCommand: CommandHandler<ShopSellPayload> = {
  type: SHOP_COMMANDS.sell,
  handle: (command, ctx) =>
    trade(command, ctx, 'sell', SellSchema, ({ inventory }, { lines, total }) => {
      const { content } = ctx;
      const rules = content.balance.shop;
      const held = new Map(Object.values(inventory.items).map((item) => [item.instanceId, item]));
      const ops: InventoryOp[] = [];
      const priced: Array<{ unit: number; qty: number }> = [];
      const sold: NonNullable<ShopMutation['lines']> = [];
      for (const { instanceId, qty } of lines) {
        const stack = held.get(instanceId);
        if (!stack) return no(SHOP_ERRORS.not_found);
        if (isEquipSlotKey(stack.slot)) return no(SHOP_ERRORS.equipped);
        if (qty > stack.qty) return no(SHOP_ERRORS.not_found);
        const item = Object.hasOwn(content.items, stack.itemId)
          ? content.items[stack.itemId]
          : undefined;
        if (!item || !isSellable(item, rules)) return no(SHOP_ERRORS.not_sellable);
        const unit = sellUnitPrice(item, rules);
        ops.push({ op: 'remove', instanceId, qty });
        priced.push({ unit, qty });
        sold.push({ itemId: stack.itemId, qty, price: unit * qty });
      }
      const price = sellTotal(priced);
      if (price === null || !Number.isSafeInteger(inventory.currency + price)) {
        return no(SHOP_ERRORS.invalid);
      }
      if (price !== total) return no(SHOP_ERRORS.price_changed);
      ops.push({ op: 'currency', delta: price });
      return { ok: true, ops, trade: { lines: sold } };
    }),
};

/** `shop.buyback`: a whole sold line for exactly the paid price, at every trader. */
export const buybackCommand: CommandHandler<ShopBuybackPayload> = {
  type: SHOP_COMMANDS.buyback,
  handle: (command, ctx) =>
    trade(command, ctx, 'buyback', BuybackSchema, (trader, { entryId }) => {
      const entry = shopStateOf(ctx.world)
        .buyback.get(trader.inventory.characterId)
        ?.entries.find((candidate) => candidate.entryId === entryId);
      if (!entry) return no(SHOP_ERRORS.buyback_gone);
      const { itemId, qty, price } = entry;
      return purchase(trader, command.actor as EntityId, { itemId, qty }, price, { entryId });
    }),
};
