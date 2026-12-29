/**
 * When is a fight over? The one place that decides it (docs/modules/vitals.md, „Konec boje“): regeneration, sitting down,
 * talking, travelling, the combat-logout linger (`isInCombat`) and the run lock (`isFightOver`, module `locomotion`).
 */
import type { EntityId, SimContext, World } from '../../core';
import { CombatClock, Dead, Faction, Foes, Health } from './components';

type FightContext = Pick<SimContext, 'world' | 'clock' | 'content'>;

/** True while something `vitals` does not know about keeps `entity` in a fight. Pure and cheap: runs every tick. */
export type FightSource = (world: World, entity: EntityId) => boolean;

const sources = new WeakMap<World, FightSource[]>();

/**
 * Adds a reason why a fight goes on. Modules above `vitals` call it from their own `subscribe`: `combat` (attacks from
 * either side), `skills` (casts and walks to a target), `effects` (damage over time).
 */
export function registerFightSource(world: World, source: FightSource): void {
  const list = sources.get(world);
  if (list) list.push(source);
  else sources.set(world, [source]);
}

const isPlayer = (world: World, entity: EntityId): boolean =>
  world.get(entity, Faction)?.id === 'player';

/**
 * Records that the entity just took part in a fight (a miss counts too). A player also remembers `foe`, the other side of
 * the blow, for as long as the blow counts (`regen.out_of_combat_s`).
 */
export function markInCombat(ctx: SimContext, entity: EntityId, foe: EntityId | null = null): void {
  const { world, clock, content } = ctx;
  if (!world.exists(entity) || !world.has(entity, Health)) return;
  const now = clock.nowMs;
  world.add(entity, CombatClock, { lastMs: now });
  if (foe === null || foe === entity || !world.exists(foe)) return;
  if (!isPlayer(world, entity) || isPlayer(world, foe)) return;
  const windowMs = content.balance.regen.out_of_combat_s * 1000;
  const others = (world.get(entity, Foes)?.list ?? []).filter(
    (f) => f.entity !== foe && now - f.atMs < windowMs,
  );
  world.add(entity, Foes, { list: [...others, { entity: foe, atMs: now }] });
}

/**
 * A creature the player recently exchanged blows with is alive and still wounded, whatever it does now (it strikes, runs
 * scared, walks home, fights a friend): nobody may heal beside it sooner than it can itself.
 */
function hasWoundedFoe({ world, clock, content }: FightContext, entity: EntityId): boolean {
  const windowMs = content.balance.regen.out_of_combat_s * 1000;
  return (world.get(entity, Foes)?.list ?? []).some((foe) => {
    if (clock.nowMs - foe.atMs >= windowMs) return false;
    if (!world.exists(foe.entity) || world.has(foe.entity, Dead)) return false;
    const health = world.get(foe.entity, Health);
    return health !== undefined && health.hp < health.maxHp;
  });
}

/** P6: did the player exchange blows with `foe` within `balance.regen.out_of_combat_s`? Also of one that has just fallen. */
export const hasFought = (
  { world, clock, content }: FightContext,
  player: EntityId,
  foe: EntityId,
): boolean =>
  (world.get(player, Foes)?.list ?? []).some(
    ({ entity, atMs }) =>
      entity === foe && clock.nowMs - atMs < content.balance.regen.out_of_combat_s * 1000,
  );

/** K1: every creature the player exchanged blows with within `balance.regen.out_of_combat_s` and that is still there, also one that has just fallen. */
export const foesOf = ({ world, clock, content }: FightContext, player: EntityId): EntityId[] =>
  (world.get(player, Foes)?.list ?? []).flatMap(({ entity, atMs }) =>
    world.exists(entity) && clock.nowMs - atMs < content.balance.regen.out_of_combat_s * 1000
      ? [entity]
      : [],
  );

/** True while something attacks the entity or it attacks something, by blows, casts or poison (any side, any distance). */
export function isFoughtOver(world: World, entity: EntityId): boolean {
  return (sources.get(world) ?? []).some((goesOn) => goesOn(world, entity));
}

/**
 * True when the fight of a PLAYER ended early: `balance.regen.fight_over_s` passed since the last blow (dealt or taken, a miss
 * counts) and nothing alive fights on. Always false for creatures and in content without `fight_over_s`.
 */
export function isFightOver(ctx: FightContext, entity: EntityId): boolean {
  const { world, clock, content } = ctx;
  const overS = content.balance.regen.fight_over_s;
  if (overS === undefined || !world.exists(entity) || !isPlayer(world, entity)) return false;
  const lastMs = world.get(entity, CombatClock)?.lastMs;
  if (lastMs === undefined || clock.nowMs - lastMs < overS * 1000) return false;
  if (hasWoundedFoe(ctx, entity)) return false;
  return !isFoughtOver(world, entity);
}

/**
 * True when the entity dealt or took a hit (CombatClock) less than `balance.regen.out_of_combat_s` ago and its fight is not
 * over sooner (`isFightOver`). It does not regenerate yet; the server uses it for the combat-logout linger.
 */
export function isInCombat(ctx: FightContext, entity: EntityId): boolean {
  const { world, clock, content } = ctx;
  if (!world.exists(entity)) return false;
  const lastMs = world.get(entity, CombatClock)?.lastMs;
  if (lastMs === undefined) return false;
  if (clock.nowMs - lastMs >= content.balance.regen.out_of_combat_s * 1000) return false;
  return !isFightOver(ctx, entity);
}
