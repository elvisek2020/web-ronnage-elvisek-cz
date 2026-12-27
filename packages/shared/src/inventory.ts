/**
 * M5 inventory core (docs/milestones/M5.md §4.1, ADR 0027). Pure and shared by the sim module
 * `inventory` (planning, applying a committed mutation), the server's InventoryService
 * implementations (memory and Drizzle: the same `applyInventoryOps` decides what a transaction
 * writes) and tools (sim-runner invariants, CLI). No I/O, no randomness: new instance ids come from
 * the caller (`ApplyOptions.newInstanceId`).
 *
 * Slot keys: `bag:<n>` (0 <= n < bag size, no leading zeros), `equip:<slot>` (`EQUIP_SLOTS`) and, since
 * M6.5 (ADR 0083), `chest:<n>` of a chest. A chest key is valid only for a caller that names
 * `ApplyOptions.chestSlots` (`applyChestOps` of chest.ts), so everything else keeps to one inventory.
 * The same strings are the DB column `item_instance.slot` and the wire format (@ronnage/protocol).
 */
import {
  EQUIP_SLOTS,
  type EquipSlot,
  type GearSet,
  type Item,
  type ItemStats,
} from '@ronnage/content-schema';
import { buckleBonusOf, type BuckleSteps, type OwnBuckles } from './buckles';
import { setBonusOf } from './gear-sets';

/** A slot key string (`bag:3`, `equip:right_hand`, `chest:7`); validate with `parseSlotKey`. */
export type SlotKey = string;

export type ParsedSlot =
  | { kind: 'bag'; index: number }
  | { kind: 'equip'; slot: EquipSlot }
  | { kind: 'chest'; index: number };

const NUMBERED_RE = /^(bag|chest):(0|[1-9][0-9]*)$/;
const EQUIP_PREFIX = 'equip:';
const CHEST_PREFIX = 'chest:';

export function bagSlotKey(index: number): SlotKey {
  return `bag:${index}`;
}

export function equipSlotKey(slot: EquipSlot): SlotKey {
  return `${EQUIP_PREFIX}${slot}`;
}

/** Parses a slot key; null when malformed (the size of the bag or chest is not checked here). */
export function parseSlotKey(key: string): ParsedSlot | null {
  const numbered = NUMBERED_RE.exec(key);
  if (numbered) {
    const index = Number(numbered[2]);
    if (!Number.isSafeInteger(index)) return null;
    return { kind: numbered[1] === 'bag' ? 'bag' : 'chest', index };
  }
  if (key.startsWith(EQUIP_PREFIX)) {
    const slot = key.slice(EQUIP_PREFIX.length);
    return (EQUIP_SLOTS as readonly string[]).includes(slot)
      ? { kind: 'equip', slot: slot as EquipSlot }
      : null;
  }
  return null;
}

/** True for a well-formed bag key below `bagSlots`. */
export function isBagSlotKey(key: string, bagSlots: number): boolean {
  const parsed = parseSlotKey(key);
  return parsed?.kind === 'bag' && parsed.index < bagSlots;
}

/** True for a well-formed chest key below `chestSlots`. */
export function isChestSlotKey(key: string, chestSlots: number): boolean {
  const parsed = parseSlotKey(key);
  return parsed?.kind === 'chest' && parsed.index < chestSlots;
}

/** Whose place a (well-formed) slot key is. */
export function ownerOfSlot(key: SlotKey): LedgerOwner {
  return key.startsWith(CHEST_PREFIX) ? 'chest' : 'character';
}

export function isEquipSlotKey(key: string): boolean {
  return parseSlotKey(key)?.kind === 'equip';
}

/** One occupied place (bag or paper doll). */
export interface InventoryItem {
  slot: SlotKey;
  /** UUID of the `item_instance` row. */
  instanceId: string;
  /** Content id (`item.oak_cudgel`). */
  itemId: string;
  /** 1..maxStack. */
  qty: number;
}

/** Inventory of one character (DB rows or the sim's in-memory view). */
export interface InventorySnapshot {
  /** `character.inventory_version`: +1 per committed mutation. */
  revision: number;
  /** Currency balance (>= 0, safe integer). */
  currency: number;
  /** Occupied places in any order; slots and instance ids unique. */
  items: InventoryItem[];
  /**
   * V3 (ADR 0097): steps of the buckles, stored and changed under the same revision; absent = none. `applyInventoryOps` never touches them, so its result
   * does not name them: whoever stores a result keeps the ones it had.
   */
  buckles?: BuckleSteps | undefined;
}

/**
 * One step of an inventory mutation. Applied in order; each step sees the result of the previous
 * ones. Every step yields one or two ledger entries.
 * - `create`: a new instance (id from `newInstanceId(opIndex)`) of `qty` in the EMPTY `slot`.
 * - `add`: grow an existing stack by `qty` (<= maxStackOf(item)).
 * - `remove`: shrink a stack by `qty`; reaching 0 deletes the instance.
 * - `move`: instance at `from` to the EMPTY `to`.
 * - `swap`: instance `a.instanceId` at `a.slot` and `b.instanceId` at `b.slot` trade places.
 * - `currency`: add `delta` (negative = spend); the balance must stay >= 0. `purse: 'chest'` (M6.5) = the
 *   money of the chest instead of the character's; only with `ApplyOptions.chestCurrency`.
 */
export type InventoryOp =
  | { op: 'create'; itemId: string; qty: number; slot: SlotKey }
  | { op: 'add'; instanceId: string; qty: number }
  | { op: 'remove'; instanceId: string; qty: number }
  | { op: 'move'; instanceId: string; from: SlotKey; to: SlotKey }
  | {
      op: 'swap';
      a: { instanceId: string; slot: SlotKey };
      b: { instanceId: string; slot: SlotKey };
    }
  | { op: 'currency'; delta: number; purse?: 'chest' };

export const LEDGER_OPS = ['create', 'delete', 'qty', 'move', 'currency'] as const;
export type LedgerOp = (typeof LEDGER_OPS)[number];

/** M6.5: whose side of a move a ledger row belongs to. */
export type LedgerOwner = 'character' | 'chest';

/**
 * One ledger row (DB `item_ledger`, without tx id, reason and timestamps, which the service adds).
 * Item rows: `qtyDelta` > 0 created/added, < 0 removed/deleted, 0 for moves. Currency rows:
 * `currencyDelta`, item fields null. M6.5: a move between a character and a chest is TWO rows of op
 * `move`, `-qty` of the side it left and `+qty` of the side it came to, so that the sums of each side
 * stay equal to what it holds.
 */
export interface LedgerEntry {
  /** M6.5: present only when a chest takes part (`ApplyOptions.chestSlots`); absent = the character. */
  owner?: LedgerOwner;
  op: LedgerOp;
  instanceId: string | null;
  itemId: string | null;
  qtyDelta: number;
  currencyDelta: number;
  fromSlot: SlotKey | null;
  toSlot: SlotKey | null;
}

/**
 * Whether a ledger entry is stored (ADR 0027, review security-1): a pure rearrangement inside the
 * bag (`move` between two `bag:*` places, also each half of a bag swap) or inside a chest (M6.5) moves
 * nothing between owners and changes no quantity, so it is not written to the append-only `item_ledger` (ledger
 * sums are unchanged; the new places are still written in the same transaction). Equip / unequip
 * moves, creations, quantity changes and currency are always stored.
 */
export function isLedgerRecorded(entry: Pick<LedgerEntry, 'op' | 'fromSlot' | 'toSlot'>): boolean {
  if (entry.op !== 'move') return true;
  const inside = (prefix: string): boolean =>
    entry.fromSlot?.startsWith(prefix) === true && entry.toSlot?.startsWith(prefix) === true;
  return !inside('bag:') && !inside(CHEST_PREFIX);
}

/** The ledger entries of a mutation that are stored (`isLedgerRecorded`). */
export function recordedLedgerEntries(entries: readonly LedgerEntry[]): LedgerEntry[] {
  return entries.filter(isLedgerRecorded);
}

export interface ApplyOptions {
  /** `balance.inventory.slots`. */
  bagSlots: number;
  /** 1 for equipment, `balance.inventory.max_stack` for stackables (unknown ids: 1). */
  maxStackOf(itemId: string): number;
  /** Id of the instance a `create` op at `opIndex` makes (server: UUID, tests: deterministic). */
  newInstanceId(opIndex: number): string;
  /**
   * M6.5: places of the chest that takes part (`chest.ts applyChestOps`, nobody else). Absent = no
   * chest: every chest key and `purse: 'chest'` is refused.
   */
  chestSlots?: number;
  /** M6.5: the money of that chest before the steps. */
  chestCurrency?: number;
}

export type ApplyResult =
  | {
      ok: true;
      /** New snapshot, `revision + 1`, items sorted by slot key. */
      snapshot: InventorySnapshot;
      ledger: LedgerEntry[];
      /** Instance ids made by `create` ops. */
      created: Array<{ opIndex: number; instanceId: string }>;
      /** M6.5: the money of the chest afterwards, present with `ApplyOptions.chestCurrency`. */
      chestCurrency?: number;
    }
  | { ok: false; reason: 'invalid_state'; opIndex: number; detail: string };

const isQty = (value: number): boolean => Number.isSafeInteger(value) && value > 0;

/** Stable order of items for snapshots (bag by index, equip slots in `EQUIP_SLOTS` order, chest by index). */
export function compareSlotKeys(a: SlotKey, b: SlotKey): number {
  const pa = parseSlotKey(a);
  const pb = parseSlotKey(b);
  const rank = (p: ParsedSlot | null): number => {
    if (p === null) return 1e9;
    if (p.kind === 'equip') return 1e6 + EQUIP_SLOTS.indexOf(p.slot);
    return p.kind === 'bag' ? p.index : 2e6 + p.index;
  };
  return rank(pa) - rank(pb) || (a < b ? -1 : a > b ? 1 : 0);
}

/**
 * Applies `ops` to `snapshot` (unchanged) and returns the new state with its ledger entries, or the
 * first invalid step. Structural rules only (slot formats, bag size, empty targets, ownership of
 * instances, stack limits, currency >= 0); content rules (class, level, slot of the item) belong to
 * the planner (sim). The memory and Drizzle repositories call it inside their transaction, the sim
 * calls it when a mutation commits; all three therefore agree on every outcome.
 */
export function applyInventoryOps(
  snapshot: InventorySnapshot,
  ops: readonly InventoryOp[],
  options: ApplyOptions,
): ApplyResult {
  const bySlot = new Map<SlotKey, InventoryItem>();
  const byId = new Map<string, InventoryItem>();
  for (const item of snapshot.items) {
    const copy = { ...item };
    bySlot.set(copy.slot, copy);
    byId.set(copy.instanceId, copy);
  }
  let currency = snapshot.currency;
  let chestCurrency = options.chestCurrency;
  const { chestSlots } = options;
  const ledger: LedgerEntry[] = [];
  const created: Array<{ opIndex: number; instanceId: string }> = [];
  const fail = (opIndex: number, detail: string): ApplyResult => ({
    ok: false,
    reason: 'invalid_state',
    opIndex,
    detail,
  });
  const validSlot = (key: SlotKey): boolean =>
    isBagSlotKey(key, options.bagSlots) ||
    isEquipSlotKey(key) ||
    (chestSlots !== undefined && isChestSlotKey(key, chestSlots));
  /** `owner` is written only when a chest takes part: all other ledgers stay as they always were. */
  const entry = (
    owner: LedgerOwner,
    partial: Partial<LedgerEntry> & Pick<LedgerEntry, 'op'>,
  ): LedgerEntry => ({
    ...(chestSlots === undefined ? {} : { owner }),
    instanceId: null,
    itemId: null,
    qtyDelta: 0,
    currencyDelta: 0,
    fromSlot: null,
    toSlot: null,
    ...partial,
  });
  /** Between a character and a chest two rows (what one side loses the other gains), otherwise one. */
  const pushMove = (item: InventoryItem, from: SlotKey, to: SlotKey): void => {
    const { instanceId, itemId, qty } = item;
    const row = { op: 'move', instanceId, itemId, fromSlot: from, toSlot: to } as const;
    const [left, right] = [ownerOfSlot(from), ownerOfSlot(to)];
    if (left === right) ledger.push(entry(left, row));
    else
      ledger.push(entry(left, { ...row, qtyDelta: -qty }), entry(right, { ...row, qtyDelta: qty }));
  };
  /** M6.5: a place above the size of the chest (fewer places after an update) can only be emptied. */
  const outOfReach = (slot: SlotKey): boolean => ownerOfSlot(slot) === 'chest' && !validSlot(slot);
  /** M6.5: a chest takes from the bag and gives into it, never from or onto the paper doll. */
  const crossesPaperDoll = (from: SlotKey, to: SlotKey): boolean =>
    ownerOfSlot(from) !== ownerOfSlot(to) && (isEquipSlotKey(from) || isEquipSlotKey(to));

  if (ops.length === 0) return fail(0, 'empty mutation');
  for (let i = 0; i < ops.length; i++) {
    const op = ops[i] as InventoryOp;
    switch (op.op) {
      case 'create': {
        if (!validSlot(op.slot)) return fail(i, `bad slot ${op.slot}`);
        if (bySlot.has(op.slot)) return fail(i, `slot ${op.slot} occupied`);
        if (op.itemId.length === 0) return fail(i, 'empty item id');
        if (!isQty(op.qty) || op.qty > options.maxStackOf(op.itemId)) {
          return fail(i, `bad qty ${op.qty}`);
        }
        const instanceId = options.newInstanceId(i);
        if (instanceId.length === 0 || byId.has(instanceId)) {
          return fail(i, `instance id ${instanceId} not unique`);
        }
        const item: InventoryItem = { slot: op.slot, instanceId, itemId: op.itemId, qty: op.qty };
        bySlot.set(item.slot, item);
        byId.set(instanceId, item);
        created.push({ opIndex: i, instanceId });
        ledger.push(
          entry(ownerOfSlot(op.slot), {
            op: 'create',
            instanceId,
            itemId: op.itemId,
            qtyDelta: op.qty,
            toSlot: op.slot,
          }),
        );
        break;
      }
      case 'add': {
        const item = byId.get(op.instanceId);
        if (!item) return fail(i, `unknown instance ${op.instanceId}`);
        if (outOfReach(item.slot)) return fail(i, `bad slot ${item.slot}`);
        if (!isQty(op.qty) || item.qty + op.qty > options.maxStackOf(item.itemId)) {
          return fail(i, `bad qty ${op.qty}`);
        }
        item.qty += op.qty;
        ledger.push(
          entry(ownerOfSlot(item.slot), {
            op: 'qty',
            instanceId: item.instanceId,
            itemId: item.itemId,
            qtyDelta: op.qty,
          }),
        );
        break;
      }
      case 'remove': {
        const item = byId.get(op.instanceId);
        if (!item) return fail(i, `unknown instance ${op.instanceId}`);
        if (!isQty(op.qty) || op.qty > item.qty) return fail(i, `bad qty ${op.qty}`);
        item.qty -= op.qty;
        const deleted = item.qty === 0;
        if (deleted) {
          bySlot.delete(item.slot);
          byId.delete(item.instanceId);
        }
        ledger.push(
          entry(ownerOfSlot(item.slot), {
            op: deleted ? 'delete' : 'qty',
            instanceId: item.instanceId,
            itemId: item.itemId,
            qtyDelta: -op.qty,
            fromSlot: deleted ? item.slot : null,
          }),
        );
        break;
      }
      case 'move': {
        const item = byId.get(op.instanceId);
        if (!item || item.slot !== op.from) return fail(i, `instance not at ${op.from}`);
        if (!validSlot(op.to)) return fail(i, `bad slot ${op.to}`);
        if (op.to === op.from) return fail(i, 'move to the same slot');
        if (bySlot.has(op.to)) return fail(i, `slot ${op.to} occupied`);
        if (crossesPaperDoll(op.from, op.to)) return fail(i, 'worn items never meet a chest');
        bySlot.delete(op.from);
        item.slot = op.to;
        bySlot.set(op.to, item);
        pushMove(item, op.from, op.to);
        break;
      }
      case 'swap': {
        const a = byId.get(op.a.instanceId);
        const b = byId.get(op.b.instanceId);
        if (!a || a.slot !== op.a.slot) return fail(i, `instance a not at ${op.a.slot}`);
        if (!b || b.slot !== op.b.slot) return fail(i, `instance b not at ${op.b.slot}`);
        if (a === b) return fail(i, 'swap with itself');
        for (const slot of [a.slot, b.slot]) {
          if (outOfReach(slot)) return fail(i, `bad slot ${slot}`);
        }
        if (crossesPaperDoll(a.slot, b.slot)) return fail(i, 'worn items never meet a chest');
        a.slot = op.b.slot;
        b.slot = op.a.slot;
        bySlot.set(a.slot, a);
        bySlot.set(b.slot, b);
        pushMove(a, op.a.slot, op.b.slot);
        pushMove(b, op.b.slot, op.a.slot);
        break;
      }
      case 'currency': {
        if (!Number.isSafeInteger(op.delta) || op.delta === 0) {
          return fail(i, `bad delta ${op.delta}`);
        }
        const balance = op.purse === 'chest' ? chestCurrency : currency;
        if (balance === undefined) return fail(i, 'no chest');
        const next = balance + op.delta;
        if (next < 0 || !Number.isSafeInteger(next)) return fail(i, 'currency out of range');
        if (op.purse === 'chest') chestCurrency = next;
        else currency = next;
        ledger.push(entry(op.purse ?? 'character', { op: 'currency', currencyDelta: op.delta }));
        break;
      }
    }
  }
  const items = [...bySlot.values()].sort((x, y) => compareSlotKeys(x.slot, y.slot));
  return {
    ok: true,
    snapshot: { revision: snapshot.revision + 1, currency, items },
    ledger,
    created,
    ...(chestCurrency === undefined ? {} : { chestCurrency }),
  };
}

/** First empty bag place (`bag:0` upwards), or null when the bag is full. */
export function firstFreeBagSlot(
  items: readonly Pick<InventoryItem, 'slot'>[],
  bagSlots: number,
  taken: ReadonlySet<SlotKey> = new Set(),
): SlotKey | null {
  const used = new Set(items.map((item) => item.slot));
  for (let i = 0; i < bagSlots; i++) {
    const key = bagSlotKey(i);
    if (!used.has(key) && !taken.has(key)) return key;
  }
  return null;
}

/** Item and currency totals of a snapshot (invariant checks: ledger sum == inventory). */
export interface InventoryTotals {
  /** itemId -> total quantity. */
  items: Map<string, number>;
  currency: number;
}

export function snapshotTotals(
  snapshot: Pick<InventorySnapshot, 'items' | 'currency'>,
): InventoryTotals {
  const items = new Map<string, number>();
  for (const item of snapshot.items)
    items.set(item.itemId, (items.get(item.itemId) ?? 0) + item.qty);
  return { items, currency: snapshot.currency };
}

/**
 * Sum of ledger entries (from an empty inventory) per item and currency. The rows must be of ONE owner:
 * with a chest in the ledger filter by `owner` (rows of the service: by chest id) first.
 */
export function ledgerTotals(
  entries: Iterable<Pick<LedgerEntry, 'itemId' | 'qtyDelta' | 'currencyDelta'>>,
): InventoryTotals {
  const items = new Map<string, number>();
  let currency = 0;
  for (const entry of entries) {
    if (entry.itemId !== null && entry.qtyDelta !== 0) {
      const total = (items.get(entry.itemId) ?? 0) + entry.qtyDelta;
      if (total === 0) items.delete(entry.itemId);
      else items.set(entry.itemId, total);
    }
    currency += entry.currencyDelta;
  }
  return { items, currency };
}

/** True when two totals are equal (items with quantity 0 count as absent). */
export function totalsEqual(a: InventoryTotals, b: InventoryTotals): boolean {
  if (a.currency !== b.currency) return false;
  const keys = new Set([...a.items.keys(), ...b.items.keys()]);
  for (const key of keys) if ((a.items.get(key) ?? 0) !== (b.items.get(key) ?? 0)) return false;
  return true;
}

// --- Equipment bonuses ------------------------------------------------------------------------

/** Summed bonuses of the equipped items (`derivePlayerStats` adds them after attribute factors). */
export interface GearBonus {
  patk: number;
  pdef: number;
  matk: number;
  mdef: number;
  /** Percent added to the attack speed multiplier (+10 = 10 % faster). */
  atkSpeedPct: number;
  maxHp: number;
  maxMp: number;
}

export const ZERO_GEAR: Readonly<GearBonus> = Object.freeze({
  patk: 0,
  pdef: 0,
  matk: 0,
  mdef: 0,
  atkSpeedPct: 0,
  maxHp: 0,
  maxMp: 0,
});

/**
 * Sums the `stats` of the items in `equip:*` places (bag places are ignored, unknown item ids
 * count as nothing), what sets of them add (R2.4) and what the buckles of the character add (V3), also those of an empty place.
 * `sets` = the bundle part, undefined for a content without one; `buckles` = undefined where nobody can have any (gear alone is
 * compared). Nobody may forget one of them, so neither has a default.
 */
export function gearBonusOf(
  items: readonly Pick<InventoryItem, 'slot' | 'itemId'>[],
  catalog: Readonly<Record<string, Pick<Item, 'stats'>>>,
  sets: readonly GearSet[] | undefined,
  buckles: OwnBuckles | undefined,
): GearBonus {
  const bonus: GearBonus = { ...ZERO_GEAR };
  const add = (stats: ItemStats) => {
    bonus.patk += stats.patk ?? 0;
    bonus.pdef += stats.pdef ?? 0;
    bonus.matk += stats.matk ?? 0;
    bonus.mdef += stats.mdef ?? 0;
    bonus.atkSpeedPct += stats.atk_speed_pct ?? 0;
    bonus.maxHp += stats.max_hp ?? 0;
    bonus.maxMp += stats.max_mp ?? 0;
  };
  const worn = items.filter(
    ({ slot, itemId }) => isEquipSlotKey(slot) && Object.hasOwn(catalog, itemId),
  );
  for (const { itemId } of worn) {
    const stats = catalog[itemId]?.stats;
    if (stats) add(stats);
  }
  setBonusOf(
    worn.map(({ itemId }) => itemId),
    sets,
  ).forEach(add);
  if (buckles) buckleBonusOf(buckles).forEach(add);
  return bonus;
}

// --- Starter kit ------------------------------------------------------------------------------

/** Item fields the starter kit planner reads. */
export type StarterItem = Pick<
  Item,
  'id' | 'type' | 'slot' | 'classes' | 'req_level' | 'stackable'
>;

/**
 * Ops of a class's starter kit for an EMPTY inventory (ADR 0027 §starter kit), in list order:
 * equipment the class may wear at level 1 goes to its free paper-doll slot, everything else onto a
 * planned stack of the same item (stackables, up to `maxStack`) or the next free bag place. Unknown
 * ids and items that no longer fit are skipped (never an error: content may change).
 */
export function planStarterKit(
  startingItems: readonly string[],
  catalog: Readonly<Record<string, StarterItem>>,
  classId: string,
  rules: { bagSlots: number; maxStack: number },
): Array<Extract<InventoryOp, { op: 'create' }>> {
  const ops: Array<Extract<InventoryOp, { op: 'create' }>> = [];
  const taken = new Set<SlotKey>();
  for (const id of startingItems) {
    if (!Object.hasOwn(catalog, id)) continue;
    const item = catalog[id];
    if (!item) continue;
    const wearable =
      item.slot !== undefined &&
      item.req_level <= 1 &&
      (item.classes === undefined || item.classes.includes(classId as never));
    if (wearable && item.slot) {
      const key = equipSlotKey(item.slot);
      if (!taken.has(key)) {
        taken.add(key);
        ops.push({ op: 'create', itemId: id, qty: 1, slot: key });
        continue;
      }
    }
    if (item.stackable) {
      const stack = ops.find((op) => op.itemId === id && isBagSlotKey(op.slot, rules.bagSlots));
      if (stack && stack.qty < rules.maxStack) {
        stack.qty += 1;
        continue;
      }
    }
    const free = firstFreeBagSlot([], rules.bagSlots, taken);
    if (free === null) continue;
    taken.add(free);
    ops.push({ op: 'create', itemId: id, qty: 1, slot: free });
  }
  return ops;
}
