import type { SpawnPhase } from '@ronnage/content-schema';
import type { EntityId, World } from '../../core';

/** M5.1: `Mob.slot` of a mob outside the spawn slots (`spawnMobAt`, a rare mob in its lair): never respawned. */
export const LOOSE_SLOT = -1;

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
  /** M4.18: index of the slot's entry in `zone.spawns`. */
  spawnIndex: number;
  /** Base template of the slot (`ZoneSpawn.mob`). */
  mobId: string;
  /**
   * M5 (M5.md §4.5): named rare template that replaces `mobId` with probability `chance` on each
   * (re)spawn of the slot (`ZoneSpawn.rare`); null = never. With a `lair` it lives there, outside the slot.
   */
  rare: { mobId: string; chance: number; lair: SpawnArea | null } | null;
  /** M4.18: template the next mob of the slot has for sure (`callRare`), absent = the usual choice. */
  nextMobId?: string;
  /** Template of the slot's current (or last spawned) mob; null before its first spawn. */
  templateId: string | null;
  area: SpawnArea;
  /** Living (or not yet dead) mob of the slot; null while dead / waiting. */
  entity: EntityId | null;
  /** When the next mob of the slot spawns (null = not scheduled). */
  respawnAtMs: number | null;
  /** Corpses of the slot's previous mobs, oldest first (normally at most one). */
  corpses: Corpse[];
  /**
   * P3 (`ZoneSpawn.phase`): the slot follows the tide (phases.ts), its `respawnAtMs` only counts the next try on ground without a free place. Null = by
   * `respawn_s`.
   */
  phase: SpawnPhase | null;
  /** The last tide the slot has brought somebody with; null = none yet. Only ever grows. */
  broughtTide: number | null;
}

/** Module-private spawn bookkeeping of one simulation (never shared between worlds). */
export interface SpawnState {
  zones: Set<string>;
  slots: Slot[];
  /**
   * M5.1: corpses of slot-less mobs (`LOOSE_SLOT`), oldest first; `spawn.respawn`
   * removes them after `balance.spawn.corpse_s` like slot corpses (no respawn).
   */
  looseCorpses: Corpse[];
  /** R2.3 `holdRespawns`: these slots bring nobody until they are let go. */
  heldSlots: ReadonlySet<number>;
}

const states = new WeakMap<World, SpawnState>();

/** The world's spawn state, created on first use. */
export function spawnStateOf(world: World): SpawnState {
  let state = states.get(world);
  if (!state) {
    state = { zones: new Set(), slots: [], looseCorpses: [], heldSlots: new Set() };
    states.set(world, state);
  }
  return state;
}

/** M4.18: a called mob of this template is on its way (`callRare`), it does not live yet. */
export function isRareComing(world: World, zoneId: string, templateId: string): boolean {
  return spawnStateOf(world).slots.some(
    (slot) => slot.nextMobId === templateId && slot.zoneId === zoneId,
  );
}
