/** @internal R2.2 (docs/milestones/R2.md §11.1): the caster is suddenly somewhere else (`blink`). */
import type { EntityId, SimContext } from '../../core';
import { AutoAttack, autoAttackTargetOf, stopAutoAttack, Target } from '../combat';
import { Immobile, MovePath, Steer, straightReach, teleport } from '../movement';
import { InZone, navGridFor, Position } from '../spatial';
import { isEnemyOf } from './area';
import { StepAside } from './components';
import { dangersAround } from './step-aside';

/** Straight away from its selected living enemy, without one where it looks. */
function headingOf(ctx: SimContext, caster: EntityId): number {
  const { world } = ctx;
  const own = world.require(caster, Position);
  const selected = world.get(caster, Target)?.entity;
  if (selected === undefined || !isEnemyOf(ctx, caster, selected)) return own.heading;
  const { x, z } = world.require(selected, Position);
  return x === own.x && z === own.z ? own.heading : Math.atan2(own.x - x, own.z - z);
}

/**
 * Ends before the first closed cell of the line, never behind a wall; with one right behind it the caster stays where it is. A
 * step of its own like any other: it ends the walk and the auto-attack, and out of a mark on the ground it is a step aside, after
 * which the attack goes on by itself (step-aside.ts). Keys held down lead on from where it ends.
 */
export function blink(ctx: SimContext, caster: EntityId, skillId: string, distanceM: number): void {
  const { world, bus, content } = ctx;
  const own = world.get(caster, Position);
  const zoneId = world.get(caster, InZone)?.zoneId;
  if (!own || zoneId === undefined || world.has(caster, Immobile)) return;
  const from = { x: own.x, z: own.z };
  const heading = headingOf(ctx, caster);
  const end = straightReach(navGridFor(content, zoneId), from, {
    x: from.x + distanceM * Math.sin(heading),
    z: from.z + distanceM * Math.cos(heading),
  });
  if (end.x === from.x && end.z === from.z) return;
  const step = world.get(caster, StepAside);
  const attacked = autoAttackTargetOf(world, caster) ?? step?.target;
  const marks = [
    ...(step?.marks ?? []).filter((mark) => world.exists(mark)),
    ...dangersAround(ctx, caster),
  ];
  // The client follows a path only under its newest number.
  const seq = Math.max(
    step?.seq ?? 0,
    world.get(caster, AutoAttack)?.seq ?? 0,
    world.get(caster, MovePath)?.seq ?? 0,
    world.get(caster, Steer)?.seq ?? 0,
  );
  stopAutoAttack(ctx, caster, 'command');
  const to = teleport(ctx, caster, end.x, end.z, 'blink');
  if (!to) return;
  // `teleport` has made it forget everything; how far it ran away counts from where it stands now.
  if (attacked !== undefined && marks.length > 0) {
    world.add(caster, StepAside, { target: attacked, marks: [...new Set(marks)], seq, from: to });
  }
  bus.emit('skills.blinked', { entity: caster, skillId, from, to });
}
