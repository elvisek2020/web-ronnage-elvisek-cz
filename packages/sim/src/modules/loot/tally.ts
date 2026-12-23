import type { EntityId, World } from '../../core';
import { DamageTally } from './components';

/**
 * M4.13 (ADR 0046): the HP of a mob rose from `from` to `to` (regeneration, a reset, a heal). Every
 * claim in its `DamageTally` shrinks by the healed share of the missing HP, so the tally stays the
 * damage that is still there: whoever wounded a mob and left loses the drop to the player who really
 * killed it. No-op when the HP did not rise or nothing was missing.
 */
export function forgetHealed(
  world: World,
  entity: EntityId,
  from: number,
  to: number,
  maxHp: number,
): void {
  if (to <= from || from >= maxHp) return;
  const tally = world.get(entity, DamageTally);
  if (!tally) return;
  if (to >= maxHp) {
    world.remove(entity, DamageTally);
    return;
  }
  const left = (maxHp - to) / (maxHp - from);
  world.add(entity, DamageTally, {
    byCharacter: Object.fromEntries(
      Object.entries(tally.byCharacter).map(([id, claim]) => [
        id,
        { ...claim, damage: claim.damage * left },
      ]),
    ),
  });
}

/**
 * M6 (M6.md §9.4): the damage of each character in the mob's tally divided by the sum, ascending by
 * character id (plain code unit order, so it never depends on a locale). Empty without a tally.
 */
export function killSharesOf(
  world: World,
  mob: EntityId,
): Array<{ characterId: string; share: number }> {
  const claims = Object.entries(world.get(mob, DamageTally)?.byCharacter ?? {});
  const total = claims.reduce((sum, [, claim]) => sum + claim.damage, 0);
  if (!(total > 0)) return [];
  return claims
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([characterId, claim]) => ({ characterId, share: claim.damage / total }));
}
