/**
 * M6.5 E2E scenario `chest` (docs/modules/chest.md, ADR 0083): the constants and pure helpers of `chest-scenario.ts`. The
 * numbers mirror content/ (chest.test.ts compares them).
 */
import { randomBytes, randomInt } from 'node:crypto';
import type { ChestDeltaMessage, ChestSide, InventoryItemView } from '@ronnage/protocol';
import { parseCliJson } from './chat';
import type { E2ePlayer } from './config';

export const CHEST_CONTENT = {
  /** Keeps the chests of Lipovec, 22 m from the spawn: the character has to walk. */
  keeper: { id: 'npc.innkeeper_hedvika', x: 66, z: 118.5 },
  /** `balance.chest`. */
  slots: 48,
  sharedPutLevel: 5,
  pelt: 'item.wolf_pelt',
  hide: 'item.doe_hide',
  currency: 'currency.gold',
} as const;

/** Limits (ms unless noted). */
export const CHEST_LIMITS = {
  walk: 15_000,
  /** A move: transaction, `inventory_delta`, `chest_delta`. */
  move: 6_000,
  /** The moves share 2 messages per second (burst 6): wait this long before each one, except for the race. */
  pace: 600,
  /** GM gifts (pieces, zlaťáky). */
  pelts: 10,
  hides: 5,
  gold: 100,
} as const;

/** A fresh warden on the reserved `.test` domain; its second character gets `secondName`. */
export function freshChestPlayer(random: (n: number) => number = randomInt): {
  player: E2ePlayer;
  secondName: string;
} {
  const letters = 'abcdefghijklmnopqrstuvwxyz';
  let suffix = '';
  for (let i = 0; i < 8; i++) suffix += letters[random(letters.length)];
  return {
    player: {
      label: 'A',
      email: `e2e-chest-${randomBytes(6).toString('hex')}@ronnage.test`,
      characterName: `Truhla${suffix}`,
      classId: 'class.warden',
    },
    secondName: `Druha${suffix}`,
  };
}

/** One chest after the next change; a description of the problem when its revision does not follow. Pure. */
export function applyChestDelta(side: ChestSide, delta: ChestDeltaMessage): ChestSide | string {
  if (delta.revision !== side.revision + 1) {
    return `chest_delta r${delta.revision} after r${side.revision}`;
  }
  const bySlot = new Map(side.items.map((item) => [item.slot, item]));
  for (const slot of delta.removed) bySlot.delete(slot);
  for (const item of delta.upserted) bySlot.set(item.slot, item);
  return {
    ...side,
    revision: delta.revision,
    currency: delta.currency ?? side.currency,
    items: [...bySlot.values()],
  };
}

export const piecesOf = (items: readonly InventoryItemView[], itemId: string): number =>
  items.reduce((sum, item) => sum + (item.itemId === itemId ? item.qty : 0), 0);

/** `inventory ledger <character> --json`: what the moves of the chests say. Pure. */
export function chestLedger(
  stdout: string,
  npcId: string,
): { reasons: string[]; foreign: number; unbalanced: string[] } {
  const document = parseCliJson(stdout);
  if (!Array.isArray(document)) throw new Error('inventory ledger --json: expected an array');
  const reasons = new Set<string>();
  const sums = new Map<string, number>();
  let foreign = 0;
  for (const row of document as unknown[]) {
    const { reason, txId, itemId, qtyDelta, currencyDelta, sourceRef } = (row ?? {}) as Record<
      string,
      unknown
    >;
    if (typeof reason !== 'string' || !reason.startsWith('chest_')) continue;
    reasons.add(reason);
    if (sourceRef !== npcId) foreign += 1;
    // Whatever left one side came to the other in the same transaction.
    for (const [what, by] of [
      [itemId, qtyDelta],
      ['money', currencyDelta],
    ] as const) {
      const key = `${String(txId)} ${String(what)}`;
      sums.set(key, (sums.get(key) ?? 0) + (typeof by === 'number' ? by : 0));
    }
  }
  const unbalanced = [...sums].filter(([, sum]) => sum !== 0).map(([key]) => key);
  return { reasons: [...reasons].sort(), foreign, unbalanced };
}
