import type { World } from '../../core';
import type { SimBuybackEntry } from './types';

/** Buy-back list of one character, newest first. */
export interface BuybackList {
  entries: SimBuybackEntry[];
  /** `clock.nowMs` when the character left the zone, null while it is there. */
  leftAtMs: number | null;
}

/**
 * Module-private memory of one simulation (M6.md §9.2): lists by character id, not on the entity, so
 * a commit that arrives after the character left still counts. Never saved.
 */
export interface ShopState {
  buyback: Map<string, BuybackList>;
}

const states = new WeakMap<World, ShopState>();

/** The world's shop memory, created on first use. */
export function shopStateOf(world: World): ShopState {
  let state = states.get(world);
  if (!state) {
    state = { buyback: new Map() };
    states.set(world, state);
  }
  return state;
}

/** The character's list; a new one starts with `leftAtMs` (null = the character is in the zone). */
export function listFor(
  state: ShopState,
  characterId: string,
  leftAtMs: number | null,
): BuybackList {
  let list = state.buyback.get(characterId);
  if (!list) {
    list = { entries: [], leftAtMs };
    state.buyback.set(characterId, list);
  }
  return list;
}

/** Whether the character left more than `keepS` seconds (`balance.shop.buyback_keep_s`) ago. */
export function isExpired(list: BuybackList, nowMs: number, keepS: number): boolean {
  return list.leftAtMs !== null && nowMs - list.leftAtMs > keepS * 1000;
}
