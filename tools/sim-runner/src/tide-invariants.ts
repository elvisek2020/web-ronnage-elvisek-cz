/** P1 (docs/milestones/T1.md §7.2): what must hold in every tick of a zone with a tide; nothing is looked at in the others. */
import type { ContentBundle } from '@ronnage/content-schema';
import {
  floodedKindAt,
  isBetweenPhases,
  STEER_UNITS_PER_M,
  wadeStepOf,
  type TideNow,
} from '@ronnage/shared';
import {
  InZone,
  isAlive,
  isBot,
  isInCombat,
  isRiding,
  isSitting,
  Level,
  Mob,
  MovePath,
  Player,
  Position,
  Run,
  runStateOf,
  spawnIndexOf,
  superModeOf,
  tideGroundFor,
  tideNowIn,
  type EntityId,
  type Simulation,
} from '@ronnage/sim';
import type { Invariant } from './index';

/** A step of the keys is a whole number of units and starts on one. */
const SLACK_M = 3 / STEER_UNITS_PER_M;

/**
 * `tide_valid`: a path with `ride` belongs to somebody who rides and who may (no bot, nobody dead, seated or in a fight), and whoever began the tick in
 * water that slows him went no farther than its step lets him, however he moves.
 */
function tideValid(content: ContentBundle): Invariant {
  let before = new Map<EntityId, { x: number; z: number }>();
  const { tide: rules, movement } = content.balance;
  return {
    id: 'tide_valid',
    check(sim: Simulation, report) {
      const { world, tickMs } = sim;
      if (!rules) return null;
      const seas = new Map<string, TideNow | null>();
      const jumped = new Set(
        report.events.flatMap((event) =>
          ['vitals.respawned', 'movement.teleported', 'gm.teleported'].includes(event.type)
            ? [(event.payload as { entity: EntityId }).entity]
            : // A dash of a skill has a speed of its own.
              event.type === 'skills.used'
              ? [event.payload.entity]
              : [],
        ),
      );
      const wrong: string[] = [];
      const now = new Map<EntityId, { x: number; z: number }>();
      for (const entity of world.query(Player, Position, InZone)) {
        const { zoneId } = world.require(entity, InZone);
        const ground = tideGroundFor(content, zoneId);
        if (!ground) continue;
        if (!seas.has(zoneId)) seas.set(zoneId, tideNowIn(sim, zoneId));
        const sea = seas.get(zoneId);
        const { x, z } = world.require(entity, Position);
        now.set(entity, { x, z });
        const path = world.get(entity, MovePath);
        if (path?.ride === true) {
          if (!isRiding(world, entity)) wrong.push(`#${entity} is carried and does not ride`);
          if (isBot(world, entity)) wrong.push(`bot #${entity} is carried`);
          if (!isAlive(world, entity) || isSitting(world, entity)) {
            wrong.push(`#${entity} rides dead or seated`);
          }
        }
        const from = before.get(entity);
        if (!sea || !from || jumped.has(entity) || path?.ride || path?.dash) continue;
        if (superModeOf(world, entity).speedFactor !== 1 || isRiding(world, entity)) continue;
        // `isInCombat` first: a run of a skill that ended in this tick belongs to a fight.
        if (isInCombat(sim, entity) || floodedKindAt(ground, sea, from.x, from.z) === 'none') {
          continue;
        }
        const walkMps = movement.player_speed_mps;
        const level = world.get(entity, Level)?.level ?? 1;
        const step = wadeStepOf(level, rules.step_mps, walkMps);
        const metres = Math.hypot(x - from.x, z - from.z);
        if (step !== null && metres > (step * tickMs) / 1000 + SLACK_M) {
          const run = JSON.stringify([
            runStateOf(world, sim.clock.nowMs, entity),
            world.get(entity, Run),
          ]);
          wrong.push(`#${entity} made ${metres.toFixed(3)} m in water of ${step} m/s ${run}`);
        }
      }
      before = now;
      return wrong.length === 0 ? null : wrong.slice(0, 5).join('; ');
    },
  };
}

/**
 * P3 `tide_visitors`: whoever comes with a phase of the tide is there only between its two phases or while it fights, and one slot never brings two in one
 * tide. A fight that ends in the middle of a tick may keep him until the next one.
 */
function tideVisitors(content: ContentBundle): Invariant {
  let late = new Set<EntityId>();
  /** By slot: the last one who came, and in which tide. */
  const came = new Map<number, { mob: EntityId; tide: number }>();
  return {
    id: 'tide_visitors',
    check(sim: Simulation) {
      const { world } = sim;
      const wrong: string[] = [];
      const now = new Set<EntityId>();
      for (const mob of world.query(Mob, InZone)) {
        const { slot } = world.require(mob, Mob);
        const index = spawnIndexOf(world, mob);
        const { zoneId } = world.require(mob, InZone);
        const phase = index === null ? undefined : content.zones[zoneId]?.spawns[index]?.phase;
        const sea = phase && tideNowIn(sim, zoneId);
        if (!phase || !sea) continue;
        const before = came.get(slot);
        if (before === undefined || mob > before.mob) {
          if (before?.tide === sea.tide) wrong.push(`#${mob} is the second one of this tide`);
          came.set(slot, { mob, tide: sea.tide });
        }
        if (!isAlive(world, mob) || isBetweenPhases(sea.phase, phase)) continue;
        if (isInCombat(sim, mob)) continue;
        now.add(mob);
        if (late.has(mob)) wrong.push(`#${mob} is still here at "${sea.phase}"`);
      }
      late = now;
      return wrong.length === 0 ? null : wrong.slice(0, 5).join('; ');
    },
  };
}

export const createTideInvariants = (content: ContentBundle): Invariant[] =>
  Object.values(content.zones).some(({ tide }) => tide)
    ? [tideValid(content), tideVisitors(content)]
    : [];
