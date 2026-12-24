/**
 * M6 (docs/milestones/M6.md §12.4, M6-UI.md §9): the pure rules of the trade window: what is better
 * than the worn piece, how the goods are grouped, what the window opens on, what the leaf („deed“)
 * says and asks, and which things the sale list offers. No DOM, no time, no messages.
 *
 * The server decides every trade; these rules only choose words. Prices: buying = `ShopOffer.price`,
 * selling = `ItemCatalogEntry.sellPrice` (0 = nobody buys it).
 */
import type { ItemCatalog, ItemCatalogEntry, ItemStats, Rarity } from '@ronnage/content-schema';
import {
  NPC_LIMITS,
  type BuybackEntry,
  type EquipSlotName,
  type ShopOffer,
  type ShopSellLine,
} from '@ronnage/protocol';
import { isJunk, sellTotal } from '@ronnage/shared';
import type { MessageParams } from '../i18n/translator';
import {
  bagIndexOf,
  equipSlotKey,
  type InventoryEntry,
  type InventoryModel,
} from '../inventory/inventory-model';
import { catalogItem } from '../inventory/item-catalog';
import type { NeededItems } from '../npc/contracts';

export type TradeStat = keyof ItemStats;
/** Order of the rows on the leaf. */
export const TRADE_STATS = [
  'patk',
  'matk',
  'pdef',
  'mdef',
  'max_hp',
  'max_mp',
  'atk_speed_pct',
] as const satisfies readonly TradeStat[];

export interface Text {
  key: string;
  params?: MessageParams;
}

/** The own character as the shop sees it. */
export interface Buyer {
  classId: string;
  level: number;
  /** What the class fights with: decides which weapon and rune is better. */
  mainStat: 'patk' | 'matk';
}

// --- comparison -------------------------------------------------------------------------------------

export interface StatDelta {
  stat: TradeStat;
  now: number;
  after: number;
  diff: number;
}

const statOf = (item: ItemCatalogEntry | null, stat: TradeStat): number => item?.stats?.[stat] ?? 0;

/** Every stat either piece has, in the order of the leaf. */
export function statDeltas(item: ItemCatalogEntry, worn: ItemCatalogEntry | null): StatDelta[] {
  return TRADE_STATS.map((stat) => {
    const now = statOf(worn, stat);
    const after = statOf(item, stat);
    return { stat, now, after, diff: after - now };
  }).filter(({ now, after }) => now !== 0 || after !== 0);
}

/** What a stat counts for on armour; weapons and runes count the main stat of the class. */
const ARMOUR_WEIGHT: Readonly<Partial<Record<TradeStat, number>>> = {
  pdef: 1,
  mdef: 0.5,
  max_hp: 0.1,
};
/** Weight of a stat the score leaves out, only to pick the change the chip names. */
const REST_WEIGHT = 0.05;

/** Weapons and the runes of casters are compared by the main stat, everything else by protection. */
function weightOf(item: ItemCatalogEntry, buyer: Buyer): (stat: TradeStat) => number {
  const offensive =
    item.type === 'weapon' || (item.slot === 'left_hand' && statOf(item, buyer.mainStat) > 0);
  return (stat) => (offensive ? (stat === buyer.mainStat ? 1 : 0) : (ARMOUR_WEIGHT[stat] ?? 0));
}

export interface Comparison {
  /** `worn`: the same thing is on the body; `mixed`: only the numbers can say it. */
  verdict: 'worn' | 'better' | 'same' | 'worse' | 'mixed';
  deltas: StatDelta[];
  /** The one change worth a chip, null without a change. */
  strongest: StatDelta | null;
}

/** „Lepší“ is a promise: the score grows and nothing gets worse. */
export function compareWithWorn(
  item: ItemCatalogEntry,
  worn: ItemCatalogEntry | null,
  buyer: Buyer,
): Comparison {
  const deltas = statDeltas(item, worn);
  if (worn?.id === item.id) return { verdict: 'worn', deltas, strongest: null };
  const weight = weightOf(item, buyer);
  const changed = deltas.filter(({ diff }) => diff !== 0);
  const value = (delta: StatDelta) => Math.abs(delta.diff) * (weight(delta.stat) || REST_WEIGHT);
  const strongest = [...changed].sort((a, b) => value(b) - value(a))[0] ?? null;
  const score = changed.reduce((sum, { stat, diff }) => sum + diff * weight(stat), 0);
  const verdict =
    changed.length === 0
      ? 'same'
      : score > 0 && changed.every(({ diff }) => diff > 0)
        ? 'better'
        : score <= 0 && changed.every(({ diff }) => diff < 0)
          ? 'worse'
          : 'mixed';
  return { verdict, deltas, strongest };
}

export const isUsableClass = (item: ItemCatalogEntry, buyer: Buyer): boolean =>
  item.classes === null || item.classes.includes(buyer.classId);
export const isTooHigh = (item: ItemCatalogEntry, buyer: Buyer): boolean =>
  item.reqLevel > buyer.level;

/** The worn piece a thing would replace, null = nothing there or no place on the body. */
export function wornFor(
  item: ItemCatalogEntry,
  model: Pick<InventoryModel, 'at'>,
  catalog: ItemCatalog,
): ItemCatalogEntry | null {
  const entry = item.slot === null ? undefined : model.at(equipSlotKey(item.slot));
  return (entry && catalogItem(catalog, entry.itemId)) ?? null;
}

// --- goods ------------------------------------------------------------------------------------------

export interface Ware {
  item: ItemCatalogEntry;
  price: number;
}

/** Offers the catalog of this build knows, in the order of the message. */
export function waresOf(offers: readonly ShopOffer[], catalog: ItemCatalog): Ware[] {
  return offers.flatMap(({ itemId, price }) => {
    const item = catalogItem(catalog, itemId);
    return item ? [{ item, price }] : [];
  });
}

export const WARE_CATEGORIES = ['weapon', 'off_hand', 'armor', 'consumable'] as const;
export type WareCategory = (typeof WARE_CATEGORIES)[number];
/** Filter pills appear only in a shop with more goods than this (and more than one category). */
export const FILTER_MIN_WARES = 8;

export function categoryOf(item: ItemCatalogEntry): WareCategory {
  if (item.type === 'weapon') return 'weapon';
  if (item.slot === 'left_hand') return 'off_hand';
  return item.slot === null ? 'consumable' : 'armor';
}

/** Categories to offer as filter pills, empty = no pills. */
export function filtersOf(wares: readonly Ware[]): WareCategory[] {
  const present = WARE_CATEGORIES.filter((category) =>
    wares.some(({ item }) => categoryOf(item) === category),
  );
  return wares.length > FILTER_MIN_WARES && present.length > 1 ? present : [];
}

export interface WareGroup {
  title: Text;
  wares: Ware[];
}

export interface WareList {
  groups: WareGroup[];
  /** Goods of other classes (of the chosen category), shown or not. */
  otherCount: number;
  /** The shop has nothing for the own class. */
  nothingForMe: boolean;
}

export interface GoodsContext {
  buyer: Buyer;
  /** The worn piece in the place of an item. */
  worn: (item: ItemCatalogEntry) => ItemCatalogEntry | null;
}

const RANK: Readonly<Record<Comparison['verdict'], number>> = {
  better: 0,
  worn: 1,
  mixed: 1,
  same: 1,
  worse: 2,
};

/** Goods in the order of the list: useful now (better first), by level, other classes. */
export function groupsOf(
  wares: readonly Ware[],
  { buyer, worn }: GoodsContext,
  filter: WareCategory | null,
  showOther: boolean,
): WareList {
  const shown = wares.filter(({ item }) => filter === null || categoryOf(item) === filter);
  const mine = shown.filter(({ item }) => isUsableClass(item, buyer));
  const other = shown.filter(({ item }) => !isUsableClass(item, buyer));
  const dearer = (a: Ware, b: Ware) => b.price - a.price;
  const rank = ({ item }: Ware) =>
    item.slot === null ? 0 : RANK[compareWithWorn(item, worn(item), buyer).verdict];
  const supplies = wares.every(({ item }) => item.slot === null);
  const now = mine.filter(({ item }) => !isTooHigh(item, buyer));
  const later = mine.filter(({ item }) => isTooHigh(item, buyer));
  const levels = [...new Set(later.map(({ item }) => item.reqLevel))].sort((a, b) => a - b);

  const groups: WareGroup[] = [
    {
      title: { key: supplies ? 'ui.shop.group_supplies' : 'ui.shop.group_now' },
      wares: supplies ? now : [...now].sort((a, b) => rank(a) - rank(b) || dearer(a, b)),
    },
    ...levels.map((level) => ({
      title: { key: 'ui.shop.group_level', params: { level } },
      wares: later.filter(({ item }) => item.reqLevel === level).sort(dearer),
    })),
    {
      title: { key: 'ui.shop.group_other' },
      wares: showOther ? [...other].sort((a, b) => a.item.reqLevel - b.item.reqLevel) : [],
    },
  ];
  return {
    groups: groups.filter((group) => group.wares.length > 0),
    otherCount: other.length,
    nothingForMe: mine.length === 0,
  };
}

/** Goods better than the worn piece, dearest first; later levels included. */
function upgradesOf(wares: readonly Ware[], { buyer, worn }: GoodsContext): Ware[] {
  return wares
    .filter(
      ({ item }) =>
        item.slot !== null &&
        isUsableClass(item, buyer) &&
        compareWithWorn(item, worn(item), buyer).verdict === 'better',
    )
    .sort((a, b) => b.price - a.price);
}

/** The dearest upgrade that can be worn now and paid from the purse, null = none. */
export function payableUpgrade(
  wares: readonly Ware[],
  context: GoodsContext,
  purse: number,
): Ware | null {
  const top = topUpgrade(wares, context, purse);
  return top !== null && top.price <= purse ? top : null;
}

/** The one upgrade the list marks: the dearest payable one, else the dearest that can be worn now. */
export function topUpgrade(
  wares: readonly Ware[],
  context: GoodsContext,
  purse: number,
): Ware | null {
  const now = upgradesOf(wares, context).filter(({ item }) => !isTooHigh(item, context.buyer));
  return now.find(({ price }) => price <= purse) ?? now[0] ?? null;
}

/** Most px a row may grow so that the list ends in the middle of one. */
const MAX_STRETCH = 14;
/** Shares of a row that count as „the list goes on“. */
const CUT = { from: 0.35, to: 0.65 } as const;

/**
 * How much higher every row of a scrolling list gets, so that its lower edge cuts one in half: whole
 * rows at the edge would look like the end of the goods. `tops` = offsets of the rows, `rowHeight` =
 * their height, `edge` = height of the view. 0 = it is cut well already, or no small change helps.
 */
export function rowStretch(tops: readonly number[], rowHeight: number, edge: number): number {
  const cutOf = (extra: number) => {
    const height = rowHeight + extra;
    const at = tops.findIndex((top, index) => top + index * extra + height > edge);
    return at < 0 ? null : (edge - (tops[at] ?? 0) - at * extra) / height;
  };
  for (let extra = 0; extra <= MAX_STRETCH; extra += 1) {
    const cut = cutOf(extra);
    if (cut === null) return 0;
    if (cut >= CUT.from && cut <= CUT.to) return extra;
  }
  return 0;
}

/**
 * What the window opens on: the marked upgrade, else the nearest upgrade of a later level, else
 * nothing. Never something worse. Supplies: the first usable.
 */
export function bestPick(
  wares: readonly Ware[],
  context: GoodsContext,
  purse: number,
): string | null {
  if (wares.every(({ item }) => item.slot === null)) {
    return wares.find(({ item }) => !isTooHigh(item, context.buyer))?.item.id ?? null;
  }
  const later = () =>
    upgradesOf(wares, context).sort((a, b) => a.item.reqLevel - b.item.reqLevel)[0];
  return (topUpgrade(wares, context, purse) ?? later())?.item.id ?? null;
}

// --- the deed ---------------------------------------------------------------------------------------

/** What lies on the leaf. */
export type Subject =
  | { side: 'buy'; item: ItemCatalogEntry; unit: number }
  | { side: 'sell'; item: ItemCatalogEntry; unit: number; entry: InventoryEntry }
  | { side: 'back'; item: ItemCatalogEntry; entry: BuybackEntry };

/** Pieces of an item the bag can still take. */
export function bagRoomFor(
  item: ItemCatalogEntry,
  entries: Iterable<InventoryEntry>,
  bagSlots: number,
): number {
  let free = bagSlots;
  let room = 0;
  for (const entry of entries) {
    if (bagIndexOf(entry.slot) === null) continue;
    free -= 1;
    if (entry.itemId === item.id) room += Math.max(0, item.maxStack - entry.qty);
  }
  return room + Math.max(0, free) * item.maxStack;
}

/** Most pieces one request may carry (at least 1: the button then says what is missing). */
export function maxQtyOf(
  subject: Subject,
  purse: number,
  room: number,
  maxBuyQty: number = NPC_LIMITS.maxBuyQty,
): number {
  if (subject.side === 'back') return subject.entry.qty;
  if (subject.side === 'sell') return subject.entry.qty;
  if (subject.item.maxStack <= 1) return 1;
  const payable = Math.floor(purse / subject.unit);
  return Math.max(1, Math.min(maxBuyQty, payable, room));
}

export type AskKind = 'rare' | 'quest' | 'unusable' | 'worn' | 'expensive';

export interface DealContext {
  buyer: Buyer;
  purse: number;
  qty: number;
  /** Pieces the bag can still take of this item. */
  room: number;
  /** The same item is worn: „Koupit a nasadit“ makes no sense. */
  isWorn: boolean;
  /** Title of the quest that needs the item. */
  quest: string | null;
  /** What the free materials of the bag would bring. */
  junkValue: number;
  /** Class name in the words of the player. */
  className: (classId: string) => string;
}

export interface Deal {
  /** Pieces × unit, or the price of the whole entry. */
  sum: number;
  /** The purse afterwards; negative = this much is missing. */
  rest: number;
  /** Why the gold button is off, null = it works. */
  blocked: Text | null;
  /** Words of the gold button when it works. */
  verb: Text;
  canEquipNow: boolean;
  /** A ware the character already wears: the page says so, another one is only the second button. */
  worn: boolean;
  /** The one line under the sum. */
  reason: { icon: 'purse' | 'lock' | 'undo' | 'quest'; text: Text; bad: boolean } | null;
  /** What the button asks before it trades. */
  ask: Exclude<AskKind, 'expensive'> | null;
}

/** Every row of the state table of M6-UI.md §9 that does not depend on a running request. */
export function dealOf(subject: Subject, context: DealContext): Deal {
  const { item, side } = subject;
  const { buyer, purse, quest } = context;
  const qty = side === 'back' ? subject.entry.qty : context.qty;
  const sum = side === 'back' ? subject.entry.price : subject.unit * qty;
  const rest = side === 'sell' ? purse + sum : purse - sum;
  const poor = rest < 0;
  const gear = item.slot !== null;
  const foreign = !isUsableClass(item, buyer);
  const low = isTooHigh(item, buyer);

  let blocked: Text | null = null;
  if (side === 'sell' && sum === 0) blocked = { key: 'ui.shop.unsellable' };
  else if (poor) blocked = { key: 'ui.shop.no_gold' };
  else if (side !== 'sell' && context.room < qty) blocked = { key: 'ui.shop.bag_full' };

  const many = qty > 1 && side !== 'back';
  const verb: Text = {
    key:
      side === 'back'
        ? 'ui.shop.take_back'
        : `ui.shop.${side === 'sell' ? 'sell' : 'buy'}${many ? '_n' : ''}`,
    ...(many ? { params: { qty } } : {}),
  };

  let reason: Deal['reason'] = null;
  if (poor) {
    const text: Text =
      context.junkValue > 0
        ? { key: 'ui.shop.junk_value', params: { amount: context.junkValue } }
        : { key: 'ui.shop.hunt_hint' };
    reason = { icon: 'purse', text, bad: true };
  } else if (side === 'sell') {
    if (quest !== null) {
      reason = {
        icon: 'quest',
        text: { key: 'ui.shop.why_quest', params: { quest } },
        bad: false,
      };
    }
  } else if (side === 'back') {
    reason = { icon: 'undo', text: { key: 'ui.shop.why_back' }, bad: false };
  } else if (foreign) {
    const names = (item.classes ?? []).map(context.className).join(', ');
    const text: Text = { key: 'ui.shop.why_class', params: { class: names } };
    reason = { icon: 'lock', text, bad: false };
  } else if (low) {
    const params = { level: item.reqLevel, have: buyer.level };
    reason = { icon: 'lock', text: { key: 'ui.shop.why_level', params }, bad: false };
  }

  let ask: Deal['ask'] = null;
  if (side === 'sell') {
    if (item.rarity === 'rare' || item.rarity === 'epic') ask = 'rare';
    else if (quest !== null) ask = 'quest';
  } else if (side === 'buy' && (foreign || low)) ask = 'unusable';
  else if (side === 'buy' && gear && context.isWorn) ask = 'worn';

  return {
    sum,
    rest,
    blocked,
    verb,
    worn: side === 'buy' && gear && context.isWorn,
    canEquipNow: side === 'buy' && gear && !foreign && !low && !context.isWorn && blocked === null,
    reason,
    ask,
  };
}

/** The question a DOUBLE click asks on top of `Deal.ask`: a big part of the purse at once. */
export function isExpensive(
  deal: Pick<Deal, 'sum' | 'rest'>,
  purse: number,
  share: number,
): boolean {
  return deal.rest >= 0 && deal.sum > purse * share;
}

/** Words of a question on the leaf. */
export function askText(
  kind: AskKind,
  deal: Pick<Deal, 'sum' | 'rest'>,
  rarityThing: string,
): Text {
  switch (kind) {
    case 'rare':
      return { key: 'ui.shop.confirm_rare', params: { rarity: rarityThing } };
    case 'quest':
      return { key: 'ui.shop.confirm_quest' };
    case 'unusable':
      return { key: 'ui.shop.confirm_unusable' };
    case 'worn':
      return { key: 'ui.shop.confirm_worn' };
    case 'expensive':
      return { key: 'ui.shop.confirm_expensive', params: { amount: deal.sum, rest: deal.rest } };
  }
}

/** The merchant's line for the thing on the leaf (`ui.shop.quip.*`). */
export function quipOf(
  subject: Subject,
  context: Pick<DealContext, 'buyer' | 'purse' | 'quest'>,
  comparison: Comparison | null,
): string {
  const { item, side } = subject;
  if (side === 'back') return 'buyback';
  if (side === 'sell') return context.quest === null ? 'sell' : 'quest';
  if (!isUsableClass(item, context.buyer)) return 'class';
  if (isTooHigh(item, context.buyer)) return 'level';
  if (subject.unit > context.purse) return 'poor';
  if (item.slot === null) return 'supply';
  return comparison?.verdict === 'better' ? 'better' : 'same';
}

// --- sale list --------------------------------------------------------------------------------------

/** A thing of the bag as the sale list sees it (docs/milestones/M4.18.md §10). */
export interface SaleThing {
  entry: InventoryEntry;
  item: ItemCatalogEntry;
  /** Most pieces that may go: the stack without what a running quest still needs; 0 = protected. */
  max: number;
  /** Quest that needs it, null = free. */
  quest: string | null;
}

/** A line of the list: `qty` pieces of a thing. */
export interface SaleLine extends SaleThing {
  qty: number;
  total: number;
}

export interface SaleContext extends GoodsContext {
  catalog: ItemCatalog;
  needed: NeededItems;
}

/** Quick picks over the list, in the order on screen. */
export const SALE_KINDS = ['junk', 'materials', 'worse', 'draughts'] as const;
export type SaleKind = (typeof SALE_KINDS)[number];

/** Rare and epic things are chosen only by hand and asked about before the sale. */
const PLAIN: ReadonlySet<Rarity> = new Set(['common', 'uncommon']);
export const isPrecious = (item: Pick<ItemCatalogEntry, 'rarity'>): boolean =>
  !PLAIN.has(item.rarity);

/**
 * Everything of the bag somebody buys, in bag order. What a running quest still needs stays: its pieces are
 * kept back from the first stacks of the item, only the rest may go.
 */
export function saleThings(
  entries: Iterable<InventoryEntry>,
  { catalog, needed }: Pick<SaleContext, 'catalog' | 'needed'>,
): SaleThing[] {
  const place = ({ slot }: InventoryEntry) => bagIndexOf(slot) ?? 0;
  const bag = [...entries].filter(({ slot }) => bagIndexOf(slot) !== null);
  const kept = new Map<string, number>();
  return bag
    .sort((a, b) => place(a) - place(b))
    .flatMap((entry) => {
      const item = catalogItem(catalog, entry.itemId);
      if (!item || item.sellPrice === 0) return [];
      const quest = needed.questFor(item.id);
      const wanted = quest === null ? 0 : (needed.pieces?.(item.id) ?? Number.POSITIVE_INFINITY);
      const missing = Math.max(0, wanted - (kept.get(item.id) ?? 0));
      const keep = Math.min(entry.qty, missing);
      kept.set(item.id, (kept.get(item.id) ?? 0) + keep);
      return [{ entry, item, max: entry.qty - keep, quest }];
    });
}

/** Does a quick pick take this thing? Never rare or epic things. */
export function isOfKind(
  { item, quest }: SaleThing,
  kind: SaleKind,
  { buyer, worn, needed }: SaleContext,
): boolean {
  if (isPrecious(item)) return false;
  switch (kind) {
    case 'materials':
      return isJunk(item);
    case 'junk':
      // Things that exist only to be sold: no quest of the game ever asks for them.
      return isJunk(item) && quest === null && needed.asked?.(item.id) !== true;
    case 'worse': {
      if (item.slot === null) return false;
      if (!isUsableClass(item, buyer)) return true;
      // Better at something and worse at something else is the player's choice.
      const { verdict } = compareWithWorn(item, worn(item), buyer);
      return verdict !== 'better' && verdict !== 'mixed';
    }
    case 'draughts':
      return item.type === 'consumable';
  }
}

export const lineOf = (thing: SaleThing, qty: number): SaleLine => ({
  ...thing,
  qty,
  total: thing.item.sellPrice * qty,
});

export const saleValue = (lines: readonly Pick<SaleLine, 'total'>[]): number =>
  lines.reduce((sum, line) => sum + line.total, 0);

/** The one request of the list; the total like the server counts it. Null = nothing to sell. */
export function saleRequest(
  lines: readonly SaleLine[],
): { lines: ShopSellLine[]; total: number } | null {
  const total = sellTotal(lines.map(({ item, qty }) => ({ unit: item.sellPrice, qty })));
  if (lines.length === 0 || total === null) return null;
  return { lines: lines.map(({ entry, qty }) => ({ instanceId: entry.instanceId, qty })), total };
}

/** Places of the row „Máš na sobě“. */
export const WORN_ORDER: readonly EquipSlotName[] = [
  'right_hand',
  'left_hand',
  'head',
  'chest',
  'hands',
  'legs',
  'feet',
];
