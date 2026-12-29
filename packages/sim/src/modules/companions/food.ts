/**
 * K1 (ADR 0104): he gives his friend something to eat while a creature is at him, a bun or, when it gets bad, a loaf. `applyHeal` without a source: no merit, no hand in the
 * kill and nobody's heal, so everybody else only sees the health of a player go up, as after a draught. Whether, what and how much says `helpNow` of @ronnage/shared; in a fight
 * of one's own, an invasion or a chain he only watches (`walk.watches`), and his friend is told so.
 */
import { helpNow, type HelpAgainst } from '@ronnage/shared';
import type { EntityId, SimContext } from '../../core';
import { AutoAttack } from '../combat';
import { encounterStateOf } from '../encounters';
import { isEventMob } from '../events';
import { burningOn } from '../hazards';
import { hasLineOfSight } from '../movement';
import { Private } from '../presence';
import { InZone, navGridFor, Position } from '../spatial';
import { isStrongMob, Mob, mobTemplateOf } from '../spawn';
import { applyHeal, foesOf, Health, isAlive, isInCombat, mayHelp } from '../vitals';
import { metresBetween } from './follow';
import { tell, type CompanionsState, type Walk } from './state';

/** So long after a throw his hand is free for the next one: two things never fly at once. */
const HAND_MS = 1_000;

/** @internal He has thrown something. */
export const busyHand = (walk: Walk, nowMs: number): void => void (walk.handAtMs = nowMs + HAND_MS);

/** Is that a fight nobody helps in? Also right after its last creature fell: the next ones are on their way. */
function isWatched(ctx: SimContext, friend: EntityId): boolean {
  const { world } = ctx;
  return (
    encounterStateOf(ctx, friend) !== null ||
    foesOf(ctx, friend).some((foe) => world.has(foe, Private) || isEventMob(world, foe))
  );
}

/** He notices such a fight, and its end: his friend hears of both, or the missing bun would look like a fault. */
export function watchFight(ctx: SimContext, state: CompanionsState, walk: Walk): void {
  if (!state.rules.food) return;
  const watches = isWatched(ctx, walk.friend) || (walk.watches && isInCombat(ctx, walk.friend));
  if (watches === walk.watches) return;
  walk.watches = watches;
  tell(ctx, walk);
}

/** The worst of what his friend has exchanged blows with a moment ago, or of what is at him now. */
function againstWhom(ctx: SimContext, friend: EntityId): HelpAgainst {
  const { world, content } = ctx;
  const attackers = world
    .query(AutoAttack, Mob)
    .filter((mob) => world.get(mob, AutoAttack)?.target === friend);
  if (attackers.some((mob) => world.has(mob, Private) || isEventMob(world, mob))) return 'watched';
  const foes = [...attackers, ...foesOf(ctx, friend)].filter((foe) => isAlive(world, foe));
  const isStrong = (foe: EntityId): boolean => {
    const template = mobTemplateOf(world, content, foe);
    return template !== undefined && isStrongMob(template);
  };
  return foes.length === 0 ? 'nobody' : foes.some(isStrong) ? 'strong' : 'ordinary';
}

function reaches(ctx: SimContext, entity: EntityId, friend: EntityId, rangeM: number): boolean {
  const { world, content } = ctx;
  const [own, friendAt] = [world.require(entity, Position), world.require(friend, Position)];
  const grid = navGridFor(content, world.require(entity, InZone).zoneId);
  return metresBetween(own, friendAt) <= rangeM && hasLineOfSight(grid, own, friendAt);
}

export function giveFood(
  ctx: SimContext,
  state: CompanionsState,
  walk: Walk,
  entity: EntityId,
): void {
  const { world, bus, clock } = ctx;
  const { rules, companion, given } = state;
  const { friend, characterId } = walk;
  const { food } = rules;
  const health = world.get(friend, Health);
  // The cheap questions first: most of the time nobody is hurt.
  if (!food || !health || !isAlive(world, friend) || walk.watches) return;
  if (health.hp >= health.maxHp * food.bun.below_hp || clock.nowMs < walk.handAtMs) return;
  if (!mayHelp(world, entity, friend) || !reaches(ctx, entity, friend, food.range_m)) return;
  const help = helpNow(food, {
    nowMs: clock.nowMs,
    health: health.hp / health.maxHp,
    deedAtMs: walk.deedAtMs,
    against: againstWhom(ctx, friend),
    burns: burningOn(world, friend) !== null,
    last: given.get(characterId),
    helpers: [companion.id],
  });
  if (!help) return;
  const amount = applyHeal(ctx, friend, health.maxHp * help.heals, null);
  if (amount <= 0) return;
  given.set(characterId, help.given);
  busyHand(walk, clock.nowMs);
  bus.emit('companions.food', { owner: friend, entity, kind: help.kind, amount });
}
