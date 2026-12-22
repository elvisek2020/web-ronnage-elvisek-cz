import { STEER_DIR_SCALE, steerDirection } from '@ronnage/shared';
import type { EntityId, World } from '../../core';
import { MoveHold, MovePath, SpeedFactor, Steer } from './components';
import type { SteerState } from './types';

/**
 * True while the entity walks along a path or (M4.6) steers and its last steering step changed
 * the position (`Steer.active && Steer.moved`; pressed against a wall = not moving). The server
 * projects it as `PlayerState.moving`.
 */
export function isMoving(world: World, entity: EntityId): boolean {
  if (world.has(entity, MovePath)) return true;
  const steer = world.get(entity, Steer);
  return steer !== undefined && steer.active && steer.moved;
}

/**
 * M4.6 (ADR 0022): steering state of `entity` (null without a `Steer`, e.g. never steered, mobs):
 * a copy of the component without the internal heartbeat time.
 */
export function steerStateOf(world: World, entity: EntityId): SteerState | null {
  if (!world.exists(entity)) return null;
  const steer = world.get(entity, Steer);
  if (!steer) return null;
  const state: SteerState = {
    seq: steer.seq,
    angle: steer.angle,
    active: steer.active,
    steps: steer.steps,
    moved: steer.moved,
    speed: steer.speed,
    tick: steer.tick,
  };
  if (steer.ended !== undefined) state.ended = steer.ended;
  return state;
}

/**
 * M4.6: velocity (m/s, x/z) of an entity that is steering and moved in its last step, else null:
 * `steerDirection(angle) / 16384 × speed` (the intended velocity; sliding along a wall still
 * reports the full vector). `combat` leads its chase with it (docs/milestones/M4.6.md §4.4).
 */
export function steerVelocityOf(world: World, entity: EntityId): { vx: number; vz: number } | null {
  if (!world.exists(entity)) return null;
  const steer = world.get(entity, Steer);
  if (!steer || !steer.active || !steer.moved || steer.angle === null) return null;
  const { dx, dz } = steerDirection(steer.angle);
  return {
    vx: (dx / STEER_DIR_SCALE) * steer.speed,
    vz: (dz / STEER_DIR_SCALE) * steer.speed,
  };
}

/** M4.5: the entity's walking speed multiplier (`SpeedFactor`), 1 when absent. */
export function speedFactorOf(world: World, entity: EntityId): number {
  return world.exists(entity) ? (world.get(entity, SpeedFactor)?.factor ?? 1) : 1;
}

/**
 * M4.9 (docs/milestones/M4.9.md §4.1): true while the entity has `MoveHold` (some module holds it
 * in place: seated). `combat` uses it to refuse an attack that would need an approach path.
 * FINAL (designer).
 */
export function isMoveHeld(world: World, entity: EntityId): boolean {
  return world.exists(entity) && world.has(entity, MoveHold);
}
