import {
  fromSteerUnits,
  headingOfSteerAngle,
  isUnitWalkable,
  STEER_UNITS_PER_M,
  steerStepUnits,
  stepWithCollision,
  toSteerUnits,
  type CollisionGrid,
} from '@ronnage/shared';
import type { SystemDef } from '../../core';
import { InZone, navGridFor, Position } from '../spatial';
import { endRoute, endSteering, extendRoute, factoredSpeed } from './api';
import { Immobile, MoveHold, MovePath, Steer } from './components';

/**
 * A waypoint closer than the remaining step budget plus this tolerance counts as reached, so
 * float rounding never adds an extra tick with a microscopic step (overshoot <= 1e-9 m).
 */
const REACH_EPSILON_M = 1e-9;

/**
 * Walks every entity with a MovePath along its waypoints by `speed * tickMs / 1000` per tick,
 * updates Position (x, z, heading = atan2(dx, dz)) and emits `movement.stopped` on arrival
 * (M2.md §5.3). Position and MovePath are written as new objects, never mutated in place.
 */
export const advanceSystem: SystemDef = {
  id: 'movement.advance',
  phase: 'update',
  order: 0,
  run(ctx) {
    const { world, bus, tickMs } = ctx;
    for (const entity of world.query(MovePath, Position)) {
      const path = world.require(entity, MovePath);
      const start = world.require(entity, Position);
      let { x, z, heading } = start;
      let budget = (path.speed * tickMs) / 1000;
      const { waypoints } = path;
      let next = 0;
      while (budget > 0 && next < waypoints.length) {
        const target = waypoints[next] as { x: number; z: number };
        const dx = target.x - x;
        const dz = target.z - z;
        const d = Math.sqrt(dx * dx + dz * dz);
        if (d <= budget + REACH_EPSILON_M) {
          x = target.x;
          z = target.z;
          budget -= d;
          if (d > 0) heading = Math.atan2(dx, dz);
          next += 1;
        } else {
          x += (dx / d) * budget;
          z += (dz / d) * budget;
          heading = Math.atan2(dx, dz);
          budget = 0;
        }
      }
      world.add(entity, Position, { x, z, heading });

      if (next >= waypoints.length) {
        // Defensive (M4.15): `movement.route` ends a route it cannot continue before the last step.
        endRoute(ctx, entity, 'interrupted');
        world.remove(entity, MovePath);
        bus.emit('movement.stopped', { entity, reason: 'arrived', x, z, heading });
      } else if (next > 0) {
        world.add(entity, MovePath, { ...path, waypoints: waypoints.slice(next) });
      }
    }
  },
};

/**
 * Steering units of a metre position (M4.6). `toSteerUnits` rounds to the nearest unit and is the
 * identity once the entity has steered. A path position within half a unit below a cell edge
 * would round into the next cell; when that cell is blocked but the true position is walkable,
 * the floor/ceil neighbour on the walkable side is used instead, so steering never starts inside
 * a wall.
 */
function startUnits(grid: CollisionGrid, x: number, z: number): { x: number; z: number } {
  const ux = toSteerUnits(x);
  const uz = toSteerUnits(z);
  if (isUnitWalkable(grid, ux, uz)) return { x: ux, z: uz };
  const xs = [Math.floor(x * STEER_UNITS_PER_M), Math.ceil(x * STEER_UNITS_PER_M)];
  const zs = [Math.floor(z * STEER_UNITS_PER_M), Math.ceil(z * STEER_UNITS_PER_M)];
  for (const cx of xs) {
    for (const cz of zs) {
      if (isUnitWalkable(grid, cx, cz)) return { x: cx, z: cz };
    }
  }
  return { x: ux, z: uz };
}

/**
 * M4.6 `movement.steer` (update, order 1 = after `movement.advance`; ADR 0022,
 * docs/milestones/M4.6.md §4.3): for every entity with an ACTIVE `Steer` (ascending id): end it
 * when the entity is `Immobile` (`immobile`), when no heartbeat came for
 * `balance.movement.steer_timeout_s` (`expired`, no step), when a path exists (`superseded`,
 * defensive) or (M4.9, defensive: `rest.sit` stops steering before it holds) when the entity has
 * `MoveHold` (`superseded`); otherwise move it one step of `speed · tickMs` (speed = base x `SpeedFactor`, read
 * every tick) with the shared `stepWithCollision` on the zone's navigation grid. Position becomes
 * an exact multiple of 1/1024 m, heading = the steering angle. No A*, no search credit.
 */
export const steerSystem: SystemDef = {
  id: 'movement.steer',
  phase: 'update',
  order: 1,
  run(ctx) {
    const { world, clock, content, tickMs } = ctx;
    const timeoutMs = content.balance.movement.steer_timeout_s * 1000;
    for (const entity of world.query(Steer, Position, InZone)) {
      const steer = world.require(entity, Steer);
      if (!steer.active) continue;
      if (world.has(entity, Immobile)) {
        endSteering(ctx, entity, 'immobile');
        continue;
      }
      if (clock.nowMs - steer.heardAtMs > timeoutMs) {
        endSteering(ctx, entity, 'expired');
        continue;
      }
      if (world.has(entity, MovePath) || world.has(entity, MoveHold)) {
        endSteering(ctx, entity, 'superseded');
        continue;
      }
      const { zoneId } = world.require(entity, InZone);
      if (!Object.hasOwn(content.zones, zoneId) || steer.angle === null) continue;
      const grid = navGridFor(content, zoneId);
      const position = world.require(entity, Position);
      const speed = factoredSpeed(ctx, entity);
      const from = startUnits(grid, position.x, position.z);
      const r = stepWithCollision(grid, from.x, from.z, steer.angle, steerStepUnits(speed, tickMs));
      const x = fromSteerUnits(r.x);
      const z = fromSteerUnits(r.z);
      world.add(entity, Position, { x, z, heading: headingOfSteerAngle(steer.angle) });
      world.add(entity, Steer, {
        ...steer,
        steps: steer.steps + 1,
        moved: r.x !== from.x || r.z !== from.z,
        speed,
        tick: clock.tick,
      });
    }
  },
};

/**
 * M4.15 `movement.route` (update, order 2 = after `movement.advance` and `movement.steer`; ADR
 * 0048): plans the next leg of every long walk that is about to run out of waypoints
 * (`extendRoute`), entities in ascending id. When the search budget of the tick is used up, the
 * remaining ones wait for the next tick.
 */
export const routeSystem: SystemDef = {
  id: 'movement.route',
  phase: 'update',
  order: 2,
  run(ctx) {
    for (const entity of ctx.world.query(MovePath, Position, InZone)) extendRoute(ctx, entity);
  },
};
