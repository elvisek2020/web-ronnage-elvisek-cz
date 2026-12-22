import type { EntityId, World } from '../../core';
import { AutoLoot, Loot } from './components';

/** The drop component of a loot entity, undefined otherwise. */
export function lootOf(world: World, entity: EntityId): Loot | undefined {
  return world.exists(entity) ? world.get(entity, Loot) : undefined;
}

/** Number of drops on the ground (metrics, invariants). */
export function lootCount(world: World): number {
  return world.query(Loot).length;
}

/**
 * Whether `characterId` may pick the drop up at `nowMs`: no owner, the owner itself, or the
 * protection is over (ADR 0028). Ignores range and claims.
 */
export function mayPickUp(loot: Loot, characterId: string, nowMs: number): boolean {
  return (
    loot.ownerCharacterId === null ||
    loot.ownerCharacterId === characterId ||
    nowMs >= loot.protectUntilMs
  );
}

/**
 * M4.10: whether the player picks up automatically (no `AutoLoot` component = on, ADR 0035 §2).
 * False for entities that do not exist.
 */
export function autoLootEnabled(world: World, entity: EntityId): boolean {
  if (!world.exists(entity)) return false;
  return world.get(entity, AutoLoot)?.on ?? true;
}
