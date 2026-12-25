/**
 * M6 E2E scenario `shop` (docs/milestones/M6.md §15, ADR 0049, ADR 0050): the constants and pure
 * helpers of `shop-scenario.ts`. The numbers mirror content/ (shop.test.ts compares them).
 */
import { randomBytes, randomInt } from 'node:crypto';
import type { NpcDialogueMessage, ShopOpenMessage } from '@ronnage/protocol';
import { parseCliJson } from './chat';
import type { E2ePlayer } from './config';

/** Content the scenario relies on (checked against the YAML by shop.test.ts). */
export const SHOP_CONTENT = {
  spawn: { x: 60, z: 140 },
  /** Potions, 23 m from the spawn: the character has to walk. */
  vesna: { id: 'npc.herbalist_vesna', shop: 'shop.lipovec_potions', x: 54.5, z: 118 },
  /** Weapons, 37 m from Vesna (`approach_max_m` 40); the spawn is 21 m away, beyond `leaveRangeM`. */
  radim: { id: 'npc.smith_radim', shop: 'shop.lipovec_weapons', x: 43.5, z: 153 },
  /** In another settlement, far beyond `approach_max_m`. */
  jarmil: { id: 'npc.woodcutter_jarmil', x: 465, z: 123 },
  leaveRangeM: 6,
  draught: { id: 'item.healing_draught', price: 40 },
  /** Level 3 weapon of the warden: a fresh character may buy it, not wear it. */
  club: { id: 'item.iron_studded_club', price: 140, reqLevel: 3, sells: 28 },
  pelt: { id: 'item.wolf_pelt', sells: 6 },
  /**
   * M4.18: things of four kinds for one big sale (`have` pieces, `sell` of them go); the club of the kit takes a
   * place of its own per piece.
   */
  bulk: [
    { id: 'item.oak_cudgel', have: 10, sell: 10, sells: 6, single: true },
    { id: 'item.doe_hide', have: 20, sell: 12, sells: 10 },
    { id: 'item.boar_hide', have: 5, sell: 5, sells: 8 },
    { id: 'item.herb_tea', have: 3, sell: 3, sells: 6 },
    { id: 'item.mana_tonic', have: 4, sell: 1, sells: 11 },
  ],
  /** balance.shop.buyback_slots */
  buybackSlots: 10,
  /** Starter weapon, worn from the first second. */
  wornSlot: 'equip:right_hand',
  currency: 'currency.gold',
} as const;

/** Limits (ms unless noted). */
export const SHOP_LIMITS = {
  /** GM gifts. */
  gold: 500,
  pelts: 3,
  /** Walk of at most ~40 m plus the dialogue. */
  walk: 15_000,
  /** A trade: transaction and `inventory_delta`. */
  trade: 6_000,
  /**
   * Trades and bag commands share 2 messages per second (burst 6): wait this long before each one,
   * except for the deliberate double click.
   */
  pace: 600,
} as const;

/** A fresh warden on the reserved `.test` domain ("Kupec" + 8 letters). */
export function freshShopPlayer(random: (n: number) => number = randomInt): E2ePlayer {
  const letters = 'abcdefghijklmnopqrstuvwxyz';
  let suffix = '';
  for (let i = 0; i < 8; i++) suffix += letters[random(letters.length)];
  return {
    label: 'K',
    email: `e2e-shop-${randomBytes(6).toString('hex')}@ronnage.test`,
    characterName: `Kupec${suffix}`,
    classId: 'class.warden',
  };
}

/** Problem with a dialogue: the node, a `shop` option in the first row and an `end` option. Pure. */
export function dialogueProblem(
  message: NpcDialogueMessage,
  npcId: string,
  node: string,
): string | null {
  if (message.npcId !== npcId) return `npc_dialogue of ${message.npcId}, expected ${npcId}`;
  if (message.node !== node) return `node ${message.node}, expected ${node}`;
  if (message.options[0]?.kind !== 'shop') return 'the first option is not the shop';
  if (!message.options.some((option) => option.kind === 'end')) return 'no way to say goodbye';
  return null;
}

/** Price of `itemId` in an open shop, undefined when it is not for sale. */
export function offerPrice(shop: ShopOpenMessage, itemId: string): number | undefined {
  return shop.offers.find((offer) => offer.itemId === itemId)?.price;
}

/**
 * Money per reason of the trades in `inventory ledger <character> --json`, and the reasons whose
 * rows name another source than one of `npcIds`. Pure.
 */
export function tradeLedger(
  stdout: string,
  npcIds: readonly string[],
): { money: Record<string, number>; foreign: string[] } {
  const document = parseCliJson(stdout);
  if (!Array.isArray(document)) throw new Error('inventory ledger --json: expected an array');
  const money: Record<string, number> = {};
  const foreign = new Set<string>();
  for (const row of document as unknown[]) {
    const { reason, currencyDelta, sourceRef } = (row ?? {}) as Record<string, unknown>;
    if (typeof reason !== 'string' || !reason.startsWith('shop_')) continue;
    money[reason] = (money[reason] ?? 0) + (typeof currencyDelta === 'number' ? currencyDelta : 0);
    if (typeof sourceRef !== 'string' || !npcIds.includes(sourceRef)) foreign.add(reason);
  }
  return { money, foreign: [...foreign].sort() };
}
