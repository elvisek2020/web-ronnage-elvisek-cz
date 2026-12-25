/** @internal R2.1: a blow around the caster (`damage.area`): whom it reaches and where the caster looks. */
import type { DamageArea, Skill } from '@ronnage/content-schema';
import { insideMark, type PlacedMark } from '@ronnage/shared';
import type { EntityId, SimContext } from '../../core';
import { Target } from '../combat';
import { InZone, Position } from '../spatial';
import { Faction, Health, isAlive, isFoughtOver } from '../vitals';
import { distanceXZ } from './math';

/** A living enemy of the caster in its zone. */
function isEnemyOf({ world }: SimContext, caster: EntityId, entity: EntityId): boolean {
  const faction = world.exists(entity) ? world.get(entity, Faction)?.id : undefined;
  return (
    faction !== undefined &&
    faction !== world.get(caster, Faction)?.id &&
    world.has(entity, Position) &&
    world.get(entity, InZone)?.zoneId === world.get(caster, InZone)?.zoneId &&
    isAlive(world, entity)
  );
}

const areaOf = (skill: Skill): DamageArea | undefined =>
  skill.effects.flatMap((effect) => (effect.kind === 'damage' ? (effect.area ?? []) : []))[0];

/** Where the caster turns for such a blow: to its selected enemy when the blow reaches that far; null = it looks on. */
export function areaAim(ctx: SimContext, caster: EntityId, skill: Skill): Position | null {
  const { world } = ctx;
  const area = areaOf(skill);
  const selected = area && world.get(caster, Target)?.entity;
  if (selected === undefined || !isEnemyOf(ctx, caster, selected)) return null;
  const at = world.require(selected, Position);
  return distanceXZ(world.require(caster, Position), at) <= area!.r ? at : null;
}

/**
 * Whom the blow hits, ascending: only enemies that fight already (whoever they fight) and the selected one, so a sleeping
 * neighbour is not woken by accident. Of too many the selected one and the nearest.
 */
export function enemiesInArea(ctx: SimContext, caster: EntityId, area: DamageArea): EntityId[] {
  const { world } = ctx;
  const at = world.require(caster, Position);
  const { max_targets, ...shape } = area;
  const mark: PlacedMark = { shape, x: at.x, z: at.z, heading: at.heading };
  const selected = world.get(caster, Target)?.entity;
  const distance = (entity: EntityId) => distanceXZ(at, world.require(entity, Position));
  return world
    .query(Position, Health)
    .filter((entity) => {
      const { x, z } = world.require(entity, Position);
      // The cheapest question first: the zone has over a thousand creatures, hardly any of them near.
      return (
        Math.abs(x - at.x) <= area.r &&
        Math.abs(z - at.z) <= area.r &&
        insideMark(mark, x, z, 0) &&
        isEnemyOf(ctx, caster, entity) &&
        (entity === selected || isFoughtOver(world, entity))
      );
    })
    .sort(
      (a, b) =>
        Number(b === selected) - Number(a === selected) || distance(a) - distance(b) || a - b,
    )
    .slice(0, max_targets)
    .sort((a, b) => a - b);
}
