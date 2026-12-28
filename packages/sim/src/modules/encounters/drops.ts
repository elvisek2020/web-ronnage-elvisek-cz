/**
 * HN (ADR 0103): „Proběhni pod lustrem a zatáhni.“ Things on ropes over the arena. One works at a rope as at every other thing (`quest_use`, the channel is
 * `quests`), here is which ropes there are, what a pull does and where the thing falls.
 */
import type { Encounter } from '@ronnage/content-schema';
import type { EntityId, SimContext } from '../../core';
import { Target } from '../combat';
import { applySkill, attackOnceClear } from '../skills';
import { Position } from '../spatial';
import { EncounterRun } from './components';
import { openSkin } from './skin';
import { encounterOf, mobOf, tell, writeRun } from './state';
import type { RopeAnswer } from './types';

const msOf = (seconds: number): number => Math.round(seconds * 1000);

/** Whether an id names a rope of some encounter, whoever may pull it. */
export function isRope({ content }: Pick<SimContext, 'content'>, objectId: string): boolean {
  return Object.values(content.encounters ?? {}).some(({ drops }) =>
    drops?.places.some(({ id }) => id === objectId),
  );
}

/** The rope `objectId` of the fight the character is in, null = none of his. */
function ownRope(ctx: SimContext, entity: EntityId, objectId: string) {
  const { world } = ctx;
  const mob = mobOf(world, entity);
  if (mob === null) return null;
  const run = world.require(mob, EncounterRun);
  const drops = encounterOf(ctx, run.encounterId)?.drops;
  const point = drops?.places.findIndex(({ id }) => id === objectId) ?? -1;
  const place = drops?.places[point];
  const drop = run.drops[point];
  return drops && place && drop ? { mob, run, drops, place, drop, point } : null;
}

/** What a pull at this rope would do now. Asks nothing else about the character: that belongs to the channel. */
export function ropeToPull(ctx: SimContext, entity: EntityId, objectId: string): RopeAnswer {
  const { world, clock } = ctx;
  const own = ownRope(ctx, entity, objectId);
  const now = clock.nowMs;
  if (!own || now < own.run.preludeEndsMs || own.run.awaySinceMs !== null) return 'not_needed';
  const { drop, drops, place, point, run } = own;
  const { x, z } = world.require(entity, Position);
  if (Math.hypot(place.rope.x - x, place.rope.z - z) > drops.use_radius_m) return 'too_far';
  if (now < run.slipsUntilMs) return 'slipped';
  if (now < drop.readyAtMs) return 'still_down';
  return { point, useMs: msOf(drops.pull_s) };
}

/** He begins to pull: `seq` is the number of this very intent, a client follows only a path under its newest one, and the attack goes on afterwards (`fightOn`). */
export function beginPull({ world }: SimContext, entity: EntityId, seq: number): void {
  const mob = mobOf(world, entity);
  if (mob !== null) writeRun(world, mob, { seq });
}

/** He has pulled: it falls, and he fights on (`fightOn`). False = there is nothing to pull any more. */
export function pullRope(ctx: SimContext, entity: EntityId, objectId: string): boolean {
  const { world, clock } = ctx;
  if (typeof ropeToPull(ctx, entity, objectId) === 'string') return false;
  const { drops, mob, point, run } = ownRope(ctx, entity, objectId)!;
  const now = clock.nowMs;
  const drop = {
    readyAtMs: now + msOf(drops.again_s),
    downAtMs: now + msOf(drops.fall_s),
  };
  writeRun(world, mob, { drops: run.drops.map((old, i) => (i === point ? drop : old)) });
  tell(ctx, mob, 'pulled');
  fightOn(ctx, entity);
  return true;
}

/**
 * The attack on his creature goes on when he still has it selected: the walk to the rope and the pull had ended it. Never by a walk into a mark that still fills
 * up: then it waits like after every step aside.
 */
export function fightOn(ctx: SimContext, entity: EntityId): void {
  const { world } = ctx;
  const mob = mobOf(world, entity);
  if (mob === null || world.get(entity, Target)?.entity !== mob) return;
  attackOnceClear(ctx, entity, mob, world.require(mob, EncounterRun).seq);
}

/** @internal What is down now falls on whoever stands under it: the creature, nobody else. */
export function landDrops(ctx: SimContext, mob: EntityId, { drops }: Encounter): void {
  const { world, clock, content } = ctx;
  if (!drops) return;
  for (const [i, { at }] of drops.places.entries()) {
    // One before it may have ended the fight.
    const run = world.get(mob, EncounterRun);
    const drop = run?.drops[i];
    if (!run || run.result !== null) return;
    if (!drop || drop.downAtMs === null || clock.nowMs < drop.downAtMs) continue;
    writeRun(world, mob, {
      drops: run.drops.map((old, j) => (i === j ? { ...old, downAtMs: null } : old)),
    });
    const { x, z } = world.require(mob, Position);
    if (Math.hypot(at.x - x, at.z - z) > drops.r) {
      tell(ctx, mob, 'missed');
      continue;
    }
    openSkin(ctx, mob, drops.skill, 'hit');
    const skill = content.skills[drops.skill];
    if (skill) applySkill(ctx, run.fighter, skill, mob, [mob]);
  }
}

/** @internal A mark has hit the character: the ropes slip from his hands. */
export function slipRopes(ctx: SimContext, mob: EntityId): void {
  const { world, clock } = ctx;
  const { encounterId, slipsUntilMs } = world.require(mob, EncounterRun);
  const slipsMs = msOf(encounterOf(ctx, encounterId)?.drops?.slips_s ?? 0);
  // Two marks of one moment are one.
  if (slipsMs === 0 || slipsUntilMs === clock.nowMs + slipsMs) return;
  writeRun(world, mob, { slipsUntilMs: clock.nowMs + slipsMs });
  tell(ctx, mob, 'slipped');
}
