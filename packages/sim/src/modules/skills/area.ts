/**
 * @internal Whom a skill reaches beside its target. R2.1: a blow around the caster (`damage.area`) and where the caster looks;
 * R2.2: a blow that jumps on (`damage.jump`), the people around the caster (`area` of a buff or a hot).
 */
import type { DamageArea, DamageJump, FriendlyArea, Skill } from '@ronnage/content-schema';
import { insideMark, type PlacedMark } from '@ronnage/shared';
import type { EntityId, SimContext } from '../../core';
import { mayMeet } from '../aoi';
import { Target } from '../combat';
import { isBot, Player } from '../presence';
import { InZone, Position } from '../spatial';
import { isSameBand, mobTemplateOf } from '../spawn';
import { Faction, Health, isAlive, isFoughtOver, isInCombat, mayHelp } from '../vitals';
import { distanceXZ } from './math';

/** A living enemy of the caster in its zone; R2.4: never a private one of somebody else. */
export function isEnemyOf({ world }: SimContext, caster: EntityId, entity: EntityId): boolean {
  const faction = world.exists(entity) ? world.get(entity, Faction)?.id : undefined;
  return (
    faction !== undefined &&
    faction !== world.get(caster, Faction)?.id &&
    world.has(entity, Position) &&
    world.get(entity, InZone)?.zoneId === world.get(caster, InZone)?.zoneId &&
    isAlive(world, entity) &&
    mayMeet(world, caster, entity)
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

/**
 * R2.2: the way of a blow that jumps: the target, then the nearest enemy within `range_m` of the last one that fights already,
 * nobody twice, one for every share. Looked up before the first roll, so a kill on the way does not change it.
 */
export function jumpChain(
  ctx: SimContext,
  caster: EntityId,
  target: EntityId,
  { range_m, shares }: DamageJump,
): { entity: EntityId; share: number }[] {
  const { world } = ctx;
  const chain = [{ entity: target, share: 1 }];
  if (!world.exists(target) || !world.has(target, Position)) return chain;
  const others = world.query(Position, Health);
  let last = world.require(target, Position);
  for (const share of shares) {
    let next: { entity: EntityId; at: Position; m: number } | null = null;
    for (const entity of others) {
      const at = world.require(entity, Position);
      const m = distanceXZ(last, at);
      // Ascending by id, so of two just as near the lower one stays. The cheapest question first.
      if (m > range_m || (next && m >= next.m)) continue;
      if (chain.some((one) => one.entity === entity)) continue;
      if (isEnemyOf(ctx, caster, entity) && isFoughtOver(world, entity)) next = { entity, at, m };
    }
    if (!next) break;
    chain.push({ entity: next.entity, share });
    last = next.at;
  }
  return chain;
}

/**
 * R2.2: whom a buff or a hot with an `area` helps: the caster, then the nearest `max_targets` of its people within `r`,
 * ascending: of a player other living characters (R3: bots of the server last), of a creature its band.
 */
export function friendsInArea(
  { world, content }: SimContext,
  caster: EntityId,
  { r, max_targets }: FriendlyArea,
): EntityId[] {
  const at = world.require(caster, Position);
  const zoneId = world.get(caster, InZone)?.zoneId;
  const own = mobTemplateOf(world, content, caster);
  const isFriend = (entity: EntityId): boolean => {
    if (!own) return world.has(entity, Player);
    const other = mobTemplateOf(world, content, entity);
    return other !== undefined && isSameBand(own, other);
  };
  const friends = world
    .query(Position, Health)
    .map((entity) => ({ entity, m: distanceXZ(at, world.require(entity, Position)) }))
    .filter(
      ({ entity, m }) =>
        m <= r &&
        entity !== caster &&
        world.get(entity, InZone)?.zoneId === zoneId &&
        isAlive(world, entity) &&
        isFriend(entity) &&
        mayMeet(world, caster, entity) &&
        mayHelp(world, caster, entity),
    )
    .sort(
      (a, b) =>
        Number(isBot(world, a.entity)) - Number(isBot(world, b.entity)) ||
        a.m - b.m ||
        a.entity - b.entity,
    )
    .slice(0, max_targets)
    .map(({ entity }) => entity);
  return [caster, ...friends.sort((a, b) => a - b)];
}

/**
 * R3 (`ally: weakest`): among living characters in a fight within `rangeM`, the caster too, the one with the smallest share of health (of two
 * alike the caster, then the lower id). Never a bot of the server; nobody fights = the caster.
 */
export function weakestFriend(ctx: SimContext, caster: EntityId, rangeM: number): EntityId {
  const { world } = ctx;
  const at = world.require(caster, Position);
  const zoneId = world.get(caster, InZone)?.zoneId;
  const share = (entity: EntityId) => {
    const { hp, maxHp } = world.require(entity, Health);
    return hp / maxHp;
  };
  const [weakest = caster] = world
    .query(Player, Position, Health)
    .filter(
      (entity) =>
        distanceXZ(at, world.require(entity, Position)) <= rangeM &&
        world.get(entity, InZone)?.zoneId === zoneId &&
        isAlive(world, entity) &&
        !isBot(world, entity) &&
        isInCombat(ctx, entity) &&
        mayMeet(world, caster, entity) &&
        mayHelp(world, caster, entity),
    )
    .sort((a, b) => share(a) - share(b) || Number(b === caster) - Number(a === caster) || a - b);
  return weakest;
}
