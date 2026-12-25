/**
 * What a move with a chest does, as steps for `applyChestOps` (ADR 0083). Pure: no world, no event. A move fits whole or not at
 * all. A whole stack keeps its instance id wherever something of it is left; only a part of a stack becomes a new one.
 */
import { EQUIP_SLOTS, RARITIES, type Item, type ItemType } from '@ronnage/content-schema';
import {
  bagSlotKey,
  chestSlotKey,
  compareSlotKeys,
  isBagSlotKey,
  isChestSlotKey,
  isEquipSlotKey,
  type ChestOp,
  type ChestSideState,
  type InventoryItem,
  type SlotKey,
} from '@ronnage/shared';
import { CHEST_ERRORS, type ChestError, type ChestTransferPayload } from './types';

export type ChestPlan =
  { ok: true; ops: ChestOp[] } | { ok: false; reason: ChestError; missing?: number };

export interface ChestPlanRules {
  bagSlots: number;
  chestSlots: number;
  maxStackOf: (itemId: string) => number;
}

type CreateOp = Extract<ChestOp, { op: 'create' }>;
/** A stack while the move is planned; `made` = a new one, its step grows with it. */
type Stack = InventoryItem & { made?: CreateOp };

const no = (reason: ChestError, missing?: number): ChestPlan => ({
  ok: false,
  reason,
  ...(missing !== undefined && { missing }),
});

/** The side things come to, as it is after the steps so far. */
class Shelf {
  private readonly stacks: Stack[];
  private readonly taken: Set<SlotKey>;
  private next = 0;
  /** Places that would be needed above the size. */
  missing = 0;

  constructor(
    items: readonly InventoryItem[],
    private readonly keyAt: (index: number) => SlotKey,
    private readonly size: number,
  ) {
    // Things above the size (fewer places after an update) can only be taken out: nobody's partner.
    const inside = new Set(Array.from({ length: size }, (_, index) => keyAt(index)));
    this.stacks = items
      .filter(({ slot }) => inside.has(slot))
      .sort((a, b) => compareSlotKeys(a.slot, b.slot))
      .map((item) => ({ ...item }));
    this.taken = new Set(this.stacks.map(({ slot }) => slot));
  }

  /** Stacks of the item in the order they are filled: by place, then what this move brought. */
  stacksOf(itemId: string): Stack[] {
    return this.stacks.filter((stack) => stack.itemId === itemId);
  }

  /** The first free place; one above the size counts as missing. */
  freePlace(): SlotKey {
    while (this.next < this.size && this.taken.has(this.keyAt(this.next))) this.next++;
    if (this.next < this.size) return this.keyAt(this.next++);
    return this.keyAt(this.size + this.missing++);
  }

  put(stack: Stack): void {
    this.stacks.push(stack);
  }
}

/**
 * `chest.put` and `chest.take`. `mayPut` = the character may put into this chest: a take that trades places with something of the
 * bag puts, too. Everything is found first, then the money, then the room.
 */
export function planTransfer(
  action: 'put' | 'take',
  bag: ChestSideState,
  chest: ChestSideState,
  { lines, gold }: Pick<ChestTransferPayload, 'lines' | 'gold'>,
  rules: ChestPlanRules,
  mayPut: boolean,
): ChestPlan {
  const [from, to] = action === 'put' ? [bag, chest] : [chest, bag];
  const held = new Map(from.items.map((item) => [item.instanceId, item]));
  const found: Array<{ item: InventoryItem; qty: number; to?: string }> = [];
  for (const { instanceId, ...line } of lines) {
    const item = held.get(instanceId);
    if (!item) return no(CHEST_ERRORS.not_found);
    if (isEquipSlotKey(item.slot)) return no(CHEST_ERRORS.equipped);
    if (line.qty > item.qty) return no(CHEST_ERRORS.not_found);
    found.push({ item, ...line });
  }
  if (gold !== undefined && gold > from.currency) {
    return no(CHEST_ERRORS.not_enough_gold, gold - from.currency);
  }
  const ops: ChestOp[] = [];
  const full = action === 'put' ? CHEST_ERRORS.chest_full : CHEST_ERRORS.bag_full;
  const [first] = found;
  if (first?.to !== undefined) {
    const valid =
      action === 'put'
        ? isChestSlotKey(first.to, rules.chestSlots)
        : isBagSlotKey(first.to, rules.bagSlots);
    if (!valid) return no(CHEST_ERRORS.invalid);
    const placed = placeAt(to.items, first.item, first.qty, first.to, rules, full);
    if (!placed.ok) return placed;
    if (!mayPut && placed.ops[0]?.op === 'swap') return no(CHEST_ERRORS.level_too_low);
    ops.push(...placed.ops);
  } else {
    const shelf =
      action === 'put'
        ? new Shelf(to.items, chestSlotKey, rules.chestSlots)
        : new Shelf(to.items, bagSlotKey, rules.bagSlots);
    for (const { item, qty } of found) ops.push(...store(shelf, item, qty, rules));
    if (shelf.missing > 0) return no(full, shelf.missing);
  }
  if (gold !== undefined) {
    const sign = action === 'put' ? 1 : -1;
    ops.push(
      { op: 'currency', delta: -sign * gold },
      { op: 'currency', delta: sign * gold, purse: 'chest' },
    );
  }
  return { ok: true, ops };
}

/** Fills stacks of the same item, then takes the first free place. */
function store(shelf: Shelf, item: InventoryItem, qty: number, rules: ChestPlanRules): ChestOp[] {
  const { instanceId, itemId, slot } = item;
  const max = rules.maxStackOf(itemId);
  const ops: ChestOp[] = [];
  let rest = qty;
  for (const stack of max > 1 ? shelf.stacksOf(itemId) : []) {
    const n = Math.min(rest, max - stack.qty);
    if (n <= 0) continue;
    stack.qty += n;
    rest -= n;
    if (stack.made) stack.made.qty += n;
    else ops.push({ op: 'add', instanceId: stack.instanceId, qty: n });
  }
  if (rest === 0) return [...ops, { op: 'remove', instanceId, qty }];
  const to = shelf.freePlace();
  if (qty === item.qty) {
    if (rest < qty) ops.push({ op: 'remove', instanceId, qty: qty - rest });
    ops.push({ op: 'move', instanceId, from: slot, to });
    shelf.put({ ...item, slot: to, qty: rest });
  } else {
    const made: CreateOp = { op: 'create', itemId, qty: rest, slot: to };
    ops.push(made, { op: 'remove', instanceId, qty });
    shelf.put({ slot: to, instanceId: '', itemId, qty: rest, made });
  }
  return ops;
}

/**
 * One stack to a place somebody pointed at: a free one takes it, the same stackable thing as much as it has room for (the rest
 * stays), anything else trades places, which only whole stacks can.
 */
function placeAt(
  there: readonly InventoryItem[],
  item: InventoryItem,
  qty: number,
  to: SlotKey,
  rules: ChestPlanRules,
  full: ChestError,
): ChestPlan {
  const { instanceId, itemId, slot } = item;
  const target = there.find((other) => other.slot === to);
  if (!target) {
    return {
      ok: true,
      ops:
        qty === item.qty
          ? [{ op: 'move', instanceId, from: slot, to }]
          : [
              { op: 'create', itemId, qty, slot: to },
              { op: 'remove', instanceId, qty },
            ],
    };
  }
  const max = rules.maxStackOf(itemId);
  if (target.itemId === itemId && max > 1) {
    const n = Math.min(qty, max - target.qty);
    if (n <= 0) return no(full, 1);
    return {
      ok: true,
      ops: [
        { op: 'add', instanceId: target.instanceId, qty: n },
        { op: 'remove', instanceId, qty: n },
      ],
    };
  }
  if (qty !== item.qty) return no(CHEST_ERRORS.invalid);
  // Nothing may be put on a place above the size of the chest, also not in exchange.
  if (slot.startsWith('chest:') && !isChestSlotKey(slot, rules.chestSlots)) {
    return no(CHEST_ERRORS.chest_full, 1);
  }
  return {
    ok: true,
    ops: [{ op: 'swap', a: { instanceId, slot }, b: { instanceId: target.instanceId, slot: to } }],
  };
}

/** `chest.move`: inside one chest; `qty` below the stack = a part of it. */
export function planMoveInside(
  chest: ChestSideState,
  { from, to, qty }: { from: string; to: string; qty?: number },
  rules: ChestPlanRules,
): ChestPlan {
  const item = chest.items.find(({ slot }) => slot === from);
  if (!item || (qty ?? 1) > item.qty) return no(CHEST_ERRORS.not_found);
  if (from === to || !isChestSlotKey(to, rules.chestSlots)) return no(CHEST_ERRORS.invalid);
  return placeAt(chest.items, item, qty ?? item.qty, to, rules, CHEST_ERRORS.chest_full);
}

const TYPE_ORDER: readonly ItemType[] = ['weapon', 'armor', 'consumable', 'material'];

/** Weapons, armour from hand to foot, draughts, materials; the better and higher first, then by id. */
function compareItems(items: Readonly<Record<string, Item>>) {
  const keyOf = (itemId: string): readonly number[] => {
    const item = Object.hasOwn(items, itemId) ? items[itemId] : undefined;
    if (!item) return [TYPE_ORDER.length, 0, 0, 0];
    const place = item.type === 'armor' && item.slot ? EQUIP_SLOTS.indexOf(item.slot) : 0;
    return [TYPE_ORDER.indexOf(item.type), place, -RARITIES.indexOf(item.rarity), -item.req_level];
  };
  return (a: InventoryItem, b: InventoryItem): number => {
    const [ka, kb] = [keyOf(a.itemId), keyOf(b.itemId)];
    for (const [i, value] of ka.entries()) {
      const difference = value - (kb[i] ?? 0);
      if (difference !== 0) return difference;
    }
    if (a.itemId !== b.itemId) return a.itemId < b.itemId ? -1 : 1;
    return b.qty - a.qty || (a.instanceId < b.instanceId ? -1 : 1);
  };
}

/**
 * `chest.sort`: joins stacks, brings in what lies above the size while there is room, then puts everything in order from the
 * first place on. Empty = it is in order already; sorting twice does nothing the second time.
 */
export function planSort(
  chest: ChestSideState,
  items: Readonly<Record<string, Item>>,
  { chestSlots, maxStackOf }: ChestPlanRules,
): ChestOp[] {
  const ops: ChestOp[] = [];
  const inside = ({ slot }: InventoryItem): boolean => isChestSlotKey(slot, chestSlots);
  const compare = compareItems(items);
  let held = chest.items.map((item) => ({ ...item }));
  const at = new Map(held.map((item) => [item.slot, item]));

  /** The last stack of a thing fills the first one with room; a stack above the size comes last and only gives. */
  const join = (): void => {
    held.sort((a, b) => compareSlotKeys(a.slot, b.slot));
    for (const itemId of new Set(held.map((item) => item.itemId))) {
      const max = maxStackOf(itemId);
      if (max <= 1) continue;
      const stacks = held.filter((item) => item.itemId === itemId);
      for (let i = 0, j = stacks.length - 1; i < j;) {
        const [into, out] = [stacks[i], stacks[j]];
        if (!into || !out || !inside(into)) break;
        const n = Math.min(max - into.qty, out.qty);
        if (n <= 0) {
          i++;
          continue;
        }
        into.qty += n;
        out.qty -= n;
        ops.push(
          { op: 'add', instanceId: into.instanceId, qty: n },
          { op: 'remove', instanceId: out.instanceId, qty: n },
        );
        if (out.qty > 0) continue;
        at.delete(out.slot);
        j--;
      }
    }
    held = held.filter(({ qty }) => qty > 0);
  };
  const moveTo = (item: InventoryItem, to: SlotKey): void => {
    const other = at.get(to);
    const from = item.slot;
    const { instanceId } = item;
    if (other) {
      const b = { instanceId: other.instanceId, slot: to };
      ops.push({ op: 'swap', a: { instanceId, slot: from }, b });
      other.slot = from;
      at.set(from, other);
    } else {
      ops.push({ op: 'move', instanceId, from, to });
      at.delete(from);
    }
    item.slot = to;
    at.set(to, item);
  };

  join();
  for (;;) {
    const [above] = held.filter((item) => !inside(item)).sort(compare);
    const free = Array.from({ length: chestSlots }, (_, i) => chestSlotKey(i)).find(
      (slot) => !at.has(slot),
    );
    if (!above || free === undefined) break;
    moveTo(above, free);
    // It may be the first stack of its kind inside, so the others above can fill it now.
    join();
  }
  held
    .filter(inside)
    .sort(compare)
    .forEach((item, index) => {
      if (item.slot !== chestSlotKey(index)) moveTo(item, chestSlotKey(index));
    });
  return ops;
}
