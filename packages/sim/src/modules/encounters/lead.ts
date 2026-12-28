/**
 * What the creature of a private fight does (R2.4, docs/modules/encounters.md): it has no brain of `ai`, this system leads it by the
 * phases of the content. It strikes plainly whenever it does nothing else.
 */
import type {
  Encounter,
  EncounterPhase,
  EncounterSpecial,
  SkillGround,
} from '@ronnage/content-schema';
import { clodPlaces, type Crust, needsHop, wayToCrust } from '@ronnage/shared';
import { createRng, type EntityId, type Rng, type SimContext, type SystemDef } from '../../core';
import { autoAttackTargetOf, startAutoAttack } from '../combat';
import { isStaggered } from '../effects';
import { crustsOf } from '../hazards';
import { hasLooseMarks } from '../marks';
import { castingOf, SKILLS_ERRORS, strikeFrom, useSkill, type UseSkillOptions } from '../skills';
import { isWalkable, navGridFor, Position } from '../spatial';
import { removeMob } from '../spawn';
import { Dead, Faction, Health, holdRegen, joinFaction } from '../vitals';
import { endRun } from './api';
import { EncounterRun } from './components';
import { landDrops } from './drops';
import { beginHush, listen } from './hush';
import { encounterOf, writeRun } from './state';
import { ENCOUNTERS_SYSTEMS } from './types';

/** Places tried for the middle of a ring before it is left out this time. */
const NEAR_TRIES = 24;
/** V1: directions tried for the clods of a flood before it is left out this time. */
const CLOD_TRIES = 8;

const msOf = (seconds: number): number => Math.round(seconds * 1000);

/** Somebody outside of the arena has left the fight. */
export function isOutside(encounter: Encounter, { x, z }: { x: number; z: number }): boolean {
  const { center, radius } = encounter.arena;
  return Math.hypot(x - center.x, z - center.z) > radius;
}

/**
 * From the beginning of a move to the next one: `every_s`, in a hurry with a shorter pause between them. What announces a blow
 * never gets shorter.
 */
function intervalMs(
  { content }: SimContext,
  { every_s }: EncounterPhase,
  skills: readonly string[],
  gapMs: number,
  factor: number,
): number {
  const castsMs = skills.reduce((sum, id) => sum + msOf(content.skills[id]?.cast_time_s ?? 0), 0);
  const busyMs = castsMs + gapMs * (skills.length - 1);
  return busyMs + Math.max(0, msOf(every_s) - busyMs) * factor;
}

/** A stream of its own for this creature and tick, so nothing else changes its rolls. */
const ownRng = ({ rng, clock }: SimContext, mob: EntityId): Rng =>
  createRng(((rng.seed >>> 0) ^ Math.imul(clock.tick, 0x9e3779b1) ^ mob) >>> 0);

/**
 * V1: the clods that fall when a flood is announced: none, one or two (`clodPlaces`), again and again with another direction tried first.
 * Only crusts he can walk to count, and a clod lies on open ground with all of it in the arena.
 */
function* clodsFor(
  ctx: SimContext,
  mob: EntityId,
  encounter: Encounter,
  { glow }: SkillGround,
  from: { x: number; z: number },
): Generator<readonly Crust[]> {
  const rules = ctx.content.balance.marks?.crusts;
  if (!glow || !rules) return;
  const { center, radius } = encounter.arena;
  const { clods } = rules;
  const grid = navGridFor(ctx.content, encounter.zone);
  const walkable = (x: number, z: number) => isWalkable(grid, x, z);
  const isReached = (crust: Crust, maxM: number) =>
    wayToCrust([crust], from, { walkable, maxM }) !== null;
  const crusts = crustsOf(ctx.world, mob).filter((crust) => isReached(crust, 2 * radius));
  const isFree = (x: number, z: number) =>
    Math.hypot(x - center.x, z - center.z) <= radius - clods.r && walkable(x, z);
  const rng = ownRng(ctx, mob);
  for (let i = 0; i < CLOD_TRIES; i++) {
    const options = { hop: needsHop(glow), isFree, turn: rng.next() };
    const fallen = clodPlaces(from, crusts, clods, options);
    yield fallen;
    // Another direction changes nothing.
    if (fallen.length === 0) return;
  }
}

/**
 * Free places for the safe middle of a ring: whoever sees it has to go there (`inner` to `near_m` from the character), and the
 * whole of it lies in the arena, or it would lead out of the fight.
 */
function* placesNear(
  ctx: SimContext,
  mob: EntityId,
  encounter: Encounter,
  { shape, near_m = 0 }: SkillGround,
  around: { x: number; z: number },
): Generator<{ x: number; z: number }> {
  const inner = shape.kind === 'ring' ? shape.inner : 0;
  const grid = navGridFor(ctx.content, encounter.zone);
  const rng = ownRng(ctx, mob);
  const { center, radius } = encounter.arena;
  for (let i = 0; i < NEAR_TRIES; i++) {
    const angle = rng.float(0, 2 * Math.PI);
    const m = rng.float(Math.min(inner, near_m), near_m);
    const at = { x: around.x + m * Math.sin(angle), z: around.z + m * Math.cos(angle) };
    if (Math.hypot(at.x - center.x, at.z - center.z) > radius - inner) continue;
    if (isWalkable(grid, at.x, at.z)) yield at;
  }
}

/** `used`; `skip` = nobody could leave the mark, so he strikes plainly instead; `wait` = not in this tick. */
function use(
  ctx: SimContext,
  mob: EntityId,
  encounter: Encounter,
  fighter: EntityId,
  skillId: string,
): 'used' | 'skip' | 'wait' {
  const { world, content } = ctx;
  const { ground } = content.skills[skillId] ?? {};
  const cast = (chosen: Pick<UseSkillOptions, 'near' | 'clods'> = {}) => {
    const result = useSkill(ctx, mob, skillId, { targetId: fighter, led: true, ...chosen });
    if (result.ok) return 'used';
    return result.reason === SKILLS_ERRORS.no_way_out ? 'skip' : 'wait';
  };
  const places = function* () {
    const at = world.require(fighter, Position);
    if (ground?.at === 'near') {
      for (const near of placesNear(ctx, mob, encounter, ground, at)) yield { near };
    } else if (ground?.glow) {
      for (const clods of clodsFor(ctx, mob, encounter, ground, at)) yield { clods };
    } else yield {};
  };
  for (const chosen of places()) {
    const answer = cast(chosen);
    if (answer !== 'skip') return answer;
  }
  return 'skip';
}

/** The next phase for as long as the health says so: one blow may end more than one. */
function enterPhases(ctx: SimContext, mob: EntityId, encounter: Encounter): void {
  const { world, bus, clock } = ctx;
  const { hp, maxHp } = world.require(mob, Health);
  const run = world.require(mob, EncounterRun);
  let { phase } = run;
  while (phase < encounter.phases.length - 1 && hp / maxHp <= encounter.phases[phase]!.until_hp) {
    phase += 1;
  }
  if (phase === run.phase) return;
  const { every_s, special } = encounter.phases[phase]!;
  const now = clock.nowMs;
  writeRun(world, mob, {
    phase,
    move: 0,
    // Its rhythm counts from the last blow, so a new phase never doubles one.
    moveAtMs: run.movedMs === null ? run.moveAtMs : run.movedMs + msOf(every_s),
    specialAtMs: special ? now + msOf(special.first_s) : Infinity,
  });
  const { fighter, encounterId } = run;
  bus.emit('encounters.changed', { entity: fighter, mob, encounterId, phase: phase + 1 });
}

/** The next skill of the move that is going on. */
function goOn(ctx: SimContext, mob: EntityId, encounter: Encounter): void {
  const { world, content, clock } = ctx;
  const { turn, fighter } = world.require(mob, EncounterRun);
  const skillId = turn?.skills[turn.next];
  if (!turn || skillId === undefined || clock.nowMs < turn.atMs) return;
  const answer = use(ctx, mob, encounter, fighter, skillId);
  if (answer === 'wait') return;
  const next = turn.next + 1;
  const castMs = answer === 'used' ? msOf(content.skills[skillId]?.cast_time_s ?? 0) : 0;
  const atMs = clock.nowMs + castMs + turn.gapMs;
  writeRun(world, mob, { turn: next < turn.skills.length ? { ...turn, next, atMs } : null });
}

/** The something bigger of a phase. False = not in this tick. */
function useSpecial(
  ctx: SimContext,
  mob: EntityId,
  encounter: Encounter,
  fighter: EntityId,
  { from, hush, skill }: EncounterSpecial,
): boolean {
  if (hush) {
    beginHush(ctx, mob, hush);
    return true;
  }
  if (skill === undefined) return true;
  if (!from) return use(ctx, mob, encounter, fighter, skill) !== 'wait';
  // Refused = somebody could not leave them, so they are left out this time like every other mark.
  strikeFrom(ctx, mob, skill, from);
  return true;
}

/** What he does now when he is free: the rest of a move, something bigger, the next move, a plain blow. */
function act(ctx: SimContext, mob: EntityId, encounter: Encounter): void {
  const { world, clock } = ctx;
  const run = world.require(mob, EncounterRun);
  if (castingOf(world, mob) || isStaggered(world, mob) || run.silence) return;
  const now = clock.nowMs;
  const phase = encounter.phases[run.phase]!;
  const { special, moves } = phase;
  if (hasLooseMarks(world, mob)) {
    // HN: while something comes out of the walls he only walks and strikes.
  } else if (run.turn) {
    goOn(ctx, mob, encounter);
  } else if (special && now >= run.specialAtMs) {
    if (useSpecial(ctx, mob, encounter, run.fighter, special)) {
      writeRun(world, mob, { specialAtMs: now + msOf(special.every_s) });
    }
  } else if (now >= run.moveAtMs) {
    const { skills, gap_s } = moves[run.move % moves.length]!;
    const gapMs = msOf(gap_s);
    const factor = run.hurried ? (encounter.hurry?.factor ?? 1) : 1;
    writeRun(world, mob, {
      move: run.move + 1,
      movedMs: now,
      moveAtMs: now + intervalMs(ctx, phase, skills, gapMs, factor),
      turn: { skills, next: 0, atMs: now, gapMs },
    });
    goOn(ctx, mob, encounter);
  }
  // PV1: a silence that has just begun ended his attack.
  if (world.require(mob, EncounterRun).silence) return;
  if (!castingOf(world, mob) && autoAttackTargetOf(world, mob) !== run.fighter) {
    startAutoAttack(ctx, mob, run.fighter);
  }
}

/** One tick of one fight. */
function lead(ctx: SimContext, mob: EntityId): void {
  const { world, bus, clock, tickMs } = ctx;
  const run = world.require(mob, EncounterRun);
  if (run.result !== null) {
    // An end by a command comes before this system in the same tick. The corpse of a beaten one belongs to `spawn`.
    if (run.endedMs !== clock.nowMs && !world.has(mob, Dead)) removeMob(ctx, mob);
    return;
  }
  const { fighter, encounterId } = run;
  const encounter = encounterOf(ctx, encounterId);
  const position = world.exists(fighter) ? world.get(fighter, Position) : undefined;
  if (!encounter || !position) return endRun(ctx, mob, 'cancelled');
  const now = clock.nowMs;
  if (isOutside(encounter, position)) return endRun(ctx, mob, 'left');
  if (now - run.startedMs >= encounter.limit_s * 1000) return endRun(ctx, mob, 'time');
  if (run.awaySinceMs !== null && now - run.awaySinceMs >= encounter.absent_s * 1000) {
    return endRun(ctx, mob, 'cancelled');
  }
  // Nobody gets his health back by walking round the other, or by pulling the plug.
  for (const one of [mob, fighter]) holdRegen(ctx, one, 2 * tickMs);
  if (run.awaySinceMs !== null || now < run.preludeEndsMs) return;
  if (!world.has(mob, Faction)) joinFaction(world, mob, 'monster');
  enterPhases(ctx, mob, encounter);
  const { hurry } = encounter;
  if (hurry && !run.hurried && now - run.startedMs >= hurry.after_s * 1000) {
    writeRun(world, mob, { hurried: true });
    const { phase } = world.require(mob, EncounterRun);
    bus.emit('encounters.changed', { entity: fighter, mob, encounterId, phase: phase + 1 });
  }
  // HN, PV1: a thing that falls, or the end of a silence, may end the fight.
  landDrops(ctx, mob, encounter);
  if (world.require(mob, EncounterRun).result !== null) return;
  listen(ctx, mob, encounter);
  if (world.require(mob, EncounterRun).result !== null) return;
  act(ctx, mob, encounter);
}

/** `encounters.lead`: every private fight, ascending by its creature. */
export const leadSystem: SystemDef = {
  ...ENCOUNTERS_SYSTEMS.lead,
  run(ctx) {
    for (const mob of ctx.world.query(EncounterRun)) lead(ctx, mob);
  },
};
