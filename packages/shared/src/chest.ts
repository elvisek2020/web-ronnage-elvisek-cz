/**
 * M6.5 (ADR 0083, docs/milestones/M6.5.md §3.2): chests, the part every side shares. `applyChestOps` decides what one
 * move between a bag and a chest does; the sim plans with it and applies a committed move with it, both repositories of
 * the server write what it says. The types were frozen in step F0.
 */
import {
  applyInventoryOps,
  isEquipSlotKey,
  ownerOfSlot,
  snapshotTotals,
  type ApplyOptions,
  type InventoryItem,
  type InventoryOp,
  type LedgerEntry,
  type LedgerOwner,
  type SlotKey,
} from './inventory';

/** `own` = of one character, `shared` = of all characters of an account. */
export type ChestKind = 'own' | 'shared';

/** Place `index` (from 0) of a chest, the same string in the database, the sim and on the wire. */
export function chestSlotKey(index: number): SlotKey {
  return `chest:${index}`;
}

/** One chest: a row of `item_chest` and the things in it. */
export interface ChestSnapshot {
  /** `item_chest.id`; the same chest for every character of the account when it is the shared one. */
  chestId: string;
  kind: ChestKind;
  /** +1 with every committed change, also one that only puts things in order. */
  revision: number;
  /** Always 0 in an own chest. */
  currency: number;
  /** Slots `chest:<n>`. */
  items: InventoryItem[];
}

/** A ledger row that says whose side it belongs to. */
export interface ChestLedgerEntry extends LedgerEntry {
  owner: LedgerOwner;
}

/** Steps on bag and chest together; `purse: 'chest'` = the money of the chest. */
export type ChestOp = InventoryOp;

export interface ChestApplyOptions extends ApplyOptions {
  /** Places of this chest (`balance.chest`). */
  chestSlots: number;
}

/** What one side of a move is worked on: the bag with the paper doll, or the chest. */
export type ChestSideState = Pick<ChestSnapshot, 'revision' | 'currency' | 'items'>;

export type ApplyChestResult =
  | {
      ok: true;
      bag: ChestSideState;
      chest: ChestSideState;
      ledger: ChestLedgerEntry[];
      /** Instance ids made by `create` ops (split stacks). */
      created: Array<{ opIndex: number; instanceId: string }>;
    }
  /** `not_zero_sum`: the steps would make or destroy something. */
  | { ok: false; reason: 'invalid_state' | 'not_zero_sum'; opIndex: number; detail: string };

/**
 * One move between a bag and ONE chest: joins both, runs `applyInventoryOps`, refuses everything that is not zero-sum per
 * item and in money, and splits the result. Both revisions grow by one.
 */
export type ApplyChestOps = (
  bag: ChestSideState,
  chest: ChestSideState,
  ops: readonly ChestOp[],
  options: ChestApplyOptions,
) => ApplyChestResult;

/**
 * The guard of the chests: whatever a planner does wrong, a move cannot make or destroy anything, because the pieces of
 * every item and the money of both sides together must be the same before and after. A `create` is allowed only for
 * things that stack (the part of a split stack): anything else has to MOVE, so a sword keeps its instance id. The paper
 * doll stays exactly as it was.
 */
export const applyChestOps: ApplyChestOps = (bag, chest, ops, options) => {
  const wrong = [
    ...bag.items.filter((item) => ownerOfSlot(item.slot) !== 'character'),
    ...chest.items.filter((item) => ownerOfSlot(item.slot) !== 'chest'),
  ];
  if (wrong.length > 0) {
    return {
      ok: false,
      reason: 'invalid_state',
      opIndex: 0,
      detail: `${wrong[0]?.slot} on the wrong side`,
    };
  }
  const remade = ops.findIndex((op) => op.op === 'create' && options.maxStackOf(op.itemId) <= 1);
  if (remade >= 0) {
    return {
      ok: false,
      reason: 'invalid_state',
      opIndex: remade,
      detail: 'only a stack can be split',
    };
  }
  const joined = {
    revision: bag.revision,
    currency: bag.currency,
    items: [...bag.items, ...chest.items],
  };
  const result = applyInventoryOps(joined, ops, { ...options, chestCurrency: chest.currency });
  if (!result.ok) return result;
  const { snapshot, chestCurrency = chest.currency } = result;
  if (wornIn(snapshot.items) !== wornIn(bag.items)) {
    return {
      ok: false,
      reason: 'invalid_state',
      opIndex: ops.length,
      detail: 'the paper doll changed',
    };
  }

  const before = snapshotTotals(joined).items;
  const after = snapshotTotals(snapshot).items;
  for (const itemId of new Set([...before.keys(), ...after.keys()])) {
    const change = (after.get(itemId) ?? 0) - (before.get(itemId) ?? 0);
    if (change !== 0) return notZeroSum(ops, `${itemId} ${change}`);
  }
  const money = snapshot.currency - bag.currency + (chestCurrency - chest.currency);
  if (money !== 0) return notZeroSum(ops, `money ${money}`);

  const sideOf = (owner: LedgerOwner) =>
    snapshot.items.filter((item) => ownerOfSlot(item.slot) === owner);
  return {
    ok: true,
    bag: { ...snapshot, items: sideOf('character') },
    chest: { revision: chest.revision + 1, currency: chestCurrency, items: sideOf('chest') },
    ledger: result.ledger.map((entry) => ({ ...entry, owner: entry.owner ?? 'character' })),
    created: result.created,
  };
};

/** What is worn, to compare: whoever changes clothes does it without a chest, in no number of steps with one. */
function wornIn(items: readonly InventoryItem[]): string {
  const worn = items.filter((item) => isEquipSlotKey(item.slot));
  return JSON.stringify(worn.map(({ slot, instanceId, qty }) => [slot, instanceId, qty]).sort());
}

/** Only the whole says it, so the index is the one after the last step. */
function notZeroSum(ops: readonly ChestOp[], detail: string): ApplyChestResult {
  return { ok: false, reason: 'not_zero_sum', opIndex: ops.length, detail };
}

/** The rows of one side, for sums (`ledgerTotals`). */
export function ledgerOfOwner<T extends Pick<LedgerEntry, 'owner'>>(
  entries: readonly T[],
  owner: LedgerOwner,
): T[] {
  return entries.filter((entry) => (entry.owner ?? 'character') === owner);
}
