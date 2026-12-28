/**
 * D2 (ADR 0100, docs/modules/loot.md „Pomocník“): somebody who fetches drops for a player. The automatic pickup then has a second middle: same claim, same
 * transaction, same memory. The helper owns nothing at any moment, and only what is the player's own already is fetched, never what lies there for everybody.
 */
import type { EntityId, SimContext, World } from '../../core';
import { planGrant } from '../inventory';
import { InZone, Position } from '../spatial';
import { Loot } from './components';
import { resolvePicker } from './pickup';
import { lootStateOf } from './state';

/** Who fetches for this player in this tick, null = nobody. */
export type HelperOf = (player: EntityId) => EntityId | null;

/** So near a helper has to come to a drop (m). */
export const HELPER_REACH_M = 1;

const helpers = new WeakMap<World, HelperOf>();

/** Called by the module of the helpers from its own `subscribe`. One per world, the last one counts. */
export function registerHelper(world: World, helperOf: HelperOf): void {
  helpers.set(world, helperOf);
}

/** @internal Where the helper of a player stands. */
export function helperAt(
  world: World,
  player: EntityId,
  zoneId: string,
): { helper: EntityId; x: number; z: number } | null {
  const helper = helpers.get(world)?.(player) ?? null;
  if (helper === null || !world.exists(helper) || world.get(helper, InZone)?.zoneId !== zoneId) {
    return null;
  }
  const position = world.get(helper, Position);
  return position ? { helper, x: position.x, z: position.z } : null;
}

/** @internal A drop only this character may take now. */
export const isOwnProtected = (loot: Loot, characterId: string, nowMs: number): boolean =>
  loot.ownerCharacterId === characterId && nowMs < loot.protectUntilMs;

/**
 * What a helper may fetch for `player`, ascending by entity: the player's own protected drops within `withinM` of the player that the automatic pickup does not
 * reach by itself, that fit into the bag and that did not fail before.
 */
export function dropsToFetch(
  ctx: SimContext,
  player: EntityId,
  withinM: number,
): { entity: EntityId; x: number; z: number }[] {
  const { world, content, clock } = ctx;
  const picker = resolvePicker(ctx, player);
  if (typeof picker === 'string') return [];
  const failed = lootStateOf(world).autoFailed.get(player);
  const ownReachM = content.balance.loot.auto_pickup_radius_m;
  return world.query(Loot, Position, InZone).flatMap((entity) => {
    const loot = world.require(entity, Loot);
    if (!isOwnProtected(loot, picker.characterId, clock.nowMs)) return [];
    if (loot.claimMutationId !== null || failed?.has(entity)) return [];
    if (world.require(entity, InZone).zoneId !== picker.zoneId) return [];
    const { x, z } = world.require(entity, Position);
    const metres = Math.hypot(x - picker.x, z - picker.z);
    if (metres <= ownReachM || metres > withinM) return [];
    const fits = planGrant(ctx, player, [{ itemId: loot.itemId, qty: loot.qty }]) !== null;
    return fits ? [{ entity, x, z }] : [];
  });
}
