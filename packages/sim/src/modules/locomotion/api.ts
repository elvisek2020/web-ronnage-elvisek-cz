import type { EntityId, World } from '../../core';
import { Run } from './components';
import type { RunState } from './types';

/**
 * M4.5: running state of `entity` at simulated time `nowMs`, null when it has no `Run` (mobs,
 * unknown entities). `locked` = lockedUntilMs > nowMs.
 */
export function runStateOf(world: World, nowMs: number, entity: EntityId): RunState | null {
  if (!world.exists(entity)) return null;
  const run = world.get(entity, Run);
  if (!run) return null;
  return { run: run.intent, locked: run.lockedUntilMs > nowMs, active: run.active };
}
