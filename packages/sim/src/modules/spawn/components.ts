import { defineComponent } from '../../core';

/** A mob entity (M3). Never persisted. Owned by `spawn`; others read it. */
export interface Mob {
  /** Content id, e.g. `mob.grey_wolf`. */
  templateId: string;
  /** Index of the spawn slot that owns the mob (deterministic order, M3.md §5.5). */
  slot: number;
  /** Spawn point = home of the mob (ai wanders around it and returns to it). */
  homeX: number;
  homeZ: number;
  /** PV1: its own level, when it is not the one of its template (`mobLevelOf`). */
  level?: number;
}
export const Mob = defineComponent<Mob>('spawn.mob');
