/**
 * R2.1 (docs/milestones/R2.md §2): whoever steps out of a mark on the ground does not have to start the fight again. An own walk
 * ends the auto-attack; when it began inside a mark of the other side, the target is remembered and the attack goes on by itself.
 * V1: in a flood every step is one aside, from crust to crust too, and the attack waits on a crust until the glow has fallen or its target
 * is in reach from there.
 */
import type { EntityId, EventBus, SimContext, SystemDef, World } from '../../core';
import { isInReach, registerApproachHold, startAutoAttack } from '../combat';
import { floodsAround, GroundMark, isOnIsland, marksAgainst, marksAround } from '../marks';
import { MovePath, Steer } from '../movement';
import { Player } from '../presence';
import { Position } from '../spatial';
import { Casting, SkillApproach, StepAside } from './components';
import { distanceXZ } from './math';
import { SKILLS_MODULE_ID } from './types';

const forget = (world: World, entity: EntityId): void => {
  if (world.exists(entity)) world.remove(entity, StepAside);
};

/** An own `move_to` or keys held down; not a walk to a fight, to loot or to somebody. */
function isOnOwnWay(world: World, entity: EntityId): boolean {
  const path = world.get(entity, MovePath);
  if (path) return path.by === undefined;
  return world.get(entity, Steer)?.active === true;
}

/** @internal What makes a step of `entity` one aside: the marks drawn for it, and a flood, also when it stands on a crust. */
export const dangersAround = (ctx: SimContext, entity: EntityId): EntityId[] => [
  ...new Set([...marksAround(ctx, entity), ...floodsAround(ctx, entity)]),
];

/** Remembers `target` when `entity` stands in a mark somebody drew for it. */
function remember(ctx: SimContext, entity: EntityId, target: EntityId): void {
  const { world } = ctx;
  const marks = dangersAround(ctx, entity);
  if (marks.length === 0) return;
  const { x, z } = world.require(entity, Position);
  const seq = world.get(entity, MovePath)?.seq ?? world.get(entity, Steer)?.seq ?? 0;
  world.add(entity, StepAside, { target, marks, seq, from: { x, z } });
}

/**
 * HN: an attack that something else than a click begins again (a rope was pulled): at once when nothing threatens or the target is in reach from here, else it
 * waits like after a step aside until every mark that fills up now is over. Nobody walks into one by himself.
 */
export function attackOnceClear(
  ctx: SimContext,
  entity: EntityId,
  target: EntityId,
  seq: number,
): void {
  const { world } = ctx;
  const marks = marksAgainst(ctx, entity);
  if (marks.length === 0 || isInReach(ctx, entity, target)) {
    // Refused (dead, gone) = it stays off.
    startAutoAttack(ctx, entity, target, { seq });
    return;
  }
  const { x, z } = world.require(entity, Position);
  world.add(entity, StepAside, { target, marks, seq, from: { x, z } });
}

/**
 * Has to be subscribed before the rule that an own walk breaks the cast: the attack the cast would go back to is remembered
 * too. Every other own intent forgets the target; skills do not, they never ended an attack.
 */
export function subscribeStepAside(bus: EventBus, ctx: SimContext): void {
  const { world } = ctx;
  registerApproachHold(world, (at, walker) => world.has(walker, Player) && isOnIsland(at, walker));

  // `combat` ended the attack because of the walk that has just begun.
  bus.on('combat.auto_attack_stopped', ({ entity, target, reason }) => {
    if (reason === 'command' && isOnOwnWay(world, entity)) remember(ctx, entity, target);
  });

  const onWalk = ({ entity, seq }: { entity: EntityId; seq: number }): void => {
    const step = world.get(entity, StepAside);
    const resumeAttack = world.get(entity, Casting)?.resumeAttack ?? null;
    if (resumeAttack !== null && isOnOwnWay(world, entity)) {
      remember(ctx, entity, resumeAttack);
    } else if (step && isOnOwnWay(world, entity)) {
      // As long as the mark is there, every step belongs to leaving it; afterwards a new one is a new wish.
      const marks = [
        ...step.marks.filter((mark) => world.exists(mark)),
        ...dangersAround(ctx, entity),
      ];
      if (marks.length === 0) forget(world, entity);
      else world.add(entity, StepAside, { ...step, marks: [...new Set(marks)], seq });
    } else if (step && world.get(entity, MovePath)?.by !== SKILLS_MODULE_ID) {
      forget(world, entity);
    }
  };
  bus.on('movement.started', onWalk);
  bus.on('movement.steer_intent', onWalk);
  const onSkill = ({ entity, seq }: { entity: EntityId; seq: number }): void => {
    const step = world.get(entity, StepAside);
    if (step && seq > step.seq) world.add(entity, StepAside, { ...step, seq });
  };
  bus.on('skills.used', onSkill);
  // The keys were not let go, their messages stopped coming: nobody asked to stand and fight.
  bus.on('movement.steer_ended', ({ entity, reason }) => {
    if (reason === 'expired') forget(world, entity);
  });

  const drop = ({ entity }: { entity: EntityId }): void => {
    forget(world, entity);
  };
  const dropOther = ({ entity, target }: { entity: EntityId; target: EntityId }): void => {
    if (world.get(entity, StepAside)?.target !== target) forget(world, entity);
  };
  bus.on('combat.auto_attack_started', drop);
  bus.on('combat.target_cleared', drop);
  bus.on('combat.target_selected', dropOther);
  bus.on('skills.approach_started', dropOther);
  bus.on('movement.stop_requested', drop);
  bus.on('movement.teleported', drop);
  bus.on('gm.teleported', drop);
  bus.on('vitals.died', drop);
  bus.on('travel.started', drop);
  bus.on('quests.use_started', drop);
  bus.on('rest.sit_changed', ({ entity, sitting }) => {
    if (sitting) forget(world, entity);
  });
  bus.on('npc.dialogue', ({ entity, first }) => {
    if (first) forget(world, entity);
  });
  bus.on('npc.chest_opened', ({ entity, first }) => {
    if (first) forget(world, entity);
  });
}

/** One tick of somebody who stepped aside. */
function goOn(ctx: SimContext, entity: EntityId): void {
  const { world, content } = ctx;
  const { target, marks, seq, from } = world.require(entity, StepAside);
  const isBusy = world.has(entity, Casting) || world.has(entity, SkillApproach);
  if (isBusy || world.has(entity, MovePath) || world.get(entity, Steer)?.active === true) return;
  if (marks.some((mark) => world.has(mark, GroundMark))) {
    // It still fills: only a blow from here, never a walk back in.
    if (marksAround(ctx, entity).length > 0 || !isInReach(ctx, entity, target)) return;
  } else if (!isOnIsland(ctx, entity)) {
    const wentM = distanceXZ(from, world.require(entity, Position));
    if (wentM > (content.balance.marks?.max_way_out_m ?? 0)) {
      forget(world, entity); // ran away
      return;
    }
  }
  // Accepted or not (dead, gone), it is no longer waiting.
  world.remove(entity, StepAside);
  // The client follows only a path under its newest number, and letting go of a key has one too.
  startAutoAttack(ctx, entity, target, { seq: Math.max(seq, world.get(entity, Steer)?.seq ?? 0) });
}

/**
 * `skills.step_aside` (update, order 17 = after the marks of the tick have landed): whoever stands again goes on attacking, at
 * once when the target is in reach from here, else when the mark is over.
 */
export const stepAsideSystem: SystemDef = {
  id: 'skills.step_aside',
  phase: 'update',
  order: 17,
  run(ctx) {
    for (const entity of ctx.world.query(StepAside)) goOn(ctx, entity);
  },
};
