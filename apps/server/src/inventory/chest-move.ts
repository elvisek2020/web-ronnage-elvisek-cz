/**
 * M6.5 (ADR 0083): what both InventoryService implementations do the same with a mutation, with and without a chest.
 * The rules themselves are `applyInventoryOps` and `applyChestOps` of @ronnage/shared.
 */
import {
  applyChestOps,
  applyInventoryOps,
  type ChestSideState,
  type ChestSnapshot,
  type InventorySnapshot,
  type LedgerEntry,
} from '@ronnage/shared';
import type { InventoryMutationInput, InventoryRules, LedgerReason } from './types';

/** The reasons of chest transactions: only they have rows with a chest, and each adds up to zero. */
export const CHEST_REASONS = [
  'chest_put',
  'chest_take',
  'chest_move',
] as const satisfies readonly LedgerReason[];

/**
 * A chest reason goes with a chest and nothing else does: `inventory verify` finds chest transactions by their reason,
 * and a claim (loot, quest) brings something new, which a chest never may. Null = all right.
 */
export function chestInputError(input: InventoryMutationInput): string | null {
  const reason = (CHEST_REASONS as readonly LedgerReason[]).includes(input.reason);
  if (reason !== (input.chest !== undefined)) return `reason ${input.reason} and chest do not fit`;
  if (input.chest && (input.lootKey !== undefined || input.quest)) return 'a claim with a chest';
  return null;
}

/**
 * V3 (ADR 0097): the reason `temper` goes with a step of a buckle and nothing else does, and the step is paid in the same mutation. Otherwise the ledger
 * could not say what somebody paid for. Null = all right.
 */
export function buckleInputError({ reason, buckle, ops }: InventoryMutationInput): string | null {
  if ((reason === 'temper') !== (buckle !== undefined))
    return `reason ${reason} and buckle do not fit`;
  const isPaid = ops.some((op) => op.op === 'currency' && op.delta < 0);
  return buckle && !isPaid ? 'a step of a buckle without its price' : null;
}

export type MutationOutcome =
  | {
      ok: true;
      bag: ChestSideState;
      /** Null without a chest. */
      chest: ChestSideState | null;
      ledger: LedgerEntry[];
      created: Array<{ opIndex: number; instanceId: string }>;
    }
  | { ok: false; opIndex: number; detail: string };

/**
 * What a mutation does to the bag, or to bag and chest together. The places come from the kind of the chest; an own
 * chest never holds money.
 */
export function applyMutation(
  bag: InventorySnapshot,
  chest: ChestSnapshot | null,
  ops: InventoryMutationInput['ops'],
  rules: InventoryRules,
  newInstanceId: () => string,
): MutationOutcome {
  const options = {
    bagSlots: rules.bagSlots,
    maxStackOf: (itemId: string) => rules.maxStackOf(itemId),
    // Not handed on as it is: `randomUUID` would take the index of the step for its options.
    newInstanceId: () => newInstanceId(),
  };
  if (!chest) {
    const result = applyInventoryOps(bag, ops, options);
    if (!result.ok) return result;
    const { snapshot, ledger, created } = result;
    return { ok: true, bag: snapshot, chest: null, ledger, created };
  }
  const chestSlots = rules.chestPlaces?.[chest.kind] ?? 0;
  const result = applyChestOps(bag, chest, ops, { ...options, chestSlots });
  if (result.ok && chest.kind === 'own' && result.chest.currency !== 0) {
    return { ok: false, opIndex: 0, detail: 'money in an own chest' };
  }
  return result;
}
