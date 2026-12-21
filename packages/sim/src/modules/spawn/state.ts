import type { EntityId, World } from '../../core';

/** Where a slot's mobs appear: a map `mob_area` rectangle or a zone circle (M3.md §5.5). */
export type SpawnArea =
  | { kind: 'rect'; x: number; z: number; width: number; depth: number }
  | { kind: 'circle'; x: number; z: number; radius: number };

/** A dead mob lying on the ground until `removeAtMs`. */
export interface Corpse {
  entity: EntityId;
  removeAtMs: number;
}

/** One spawn slot = one mob of a zone spawn entry (`count` slots per entry). */
export interface Slot {
  /** Running index over all slots of the simulation (= `Mob.slot`). */
  index: number;
  zoneId: string;
  mobId: string;
  area: SpawnArea;
  /** Living (or not yet dead) mob of the slot; null while dead / waiting. */
  entity: EntityId | null;
  /** When the next mob of the slot spawns (null = not scheduled). */
  respawnAtMs: number | null;
  /** Corpses of the slot's previous mobs, oldest first (normally at most one). */
  corpses: Corpse[];
}

/** Module-private spawn bookkeeping of one simulation (never shared between worlds). */
export interface SpawnState {
  zones: Set<string>;
  slots: Slot[];
}

const states = new WeakMap<World, SpawnState>();

/** The world's spawn state, created on first use. */
export function spawnStateOf(world: World): SpawnState {
  let state = states.get(world);
  if (!state) {
    state = { zones: new Set(), slots: [] };
    states.set(world, state);
  }
  return state;
}
