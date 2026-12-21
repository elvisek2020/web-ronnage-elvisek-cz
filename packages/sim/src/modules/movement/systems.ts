import type { SystemDef } from '../../core';
import { Position } from '../spatial';
import { MovePath } from './components';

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
  run({ world, bus, tickMs }) {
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
        world.remove(entity, MovePath);
        bus.emit('movement.stopped', { entity, reason: 'arrived', x, z, heading });
      } else if (next > 0) {
        world.add(entity, MovePath, { ...path, waypoints: waypoints.slice(next) });
      }
    }
  },
};
