import type { EntityId } from '../../core';

declare module '../../core/events' {
  interface SimEvents {
    /** A mob entity was created with all its components (Mob, Position, InZone, Health, ...). */
    'spawn.mob_spawned': {
      entity: EntityId;
      templateId: string;
      slot: number;
      x: number;
      z: number;
      heading: number;
    };
    /**
     * A mob died (from `vitals.died`). Carries the killer and the template rewards for M4 (XP/SP
     * are not applied in M3).
     */
    'spawn.mob_killed': {
      entity: EntityId;
      templateId: string;
      killer: EntityId | null;
      x: number;
      z: number;
      xp: number;
      sp: number;
    };
    /** The corpse is removed: emitted right BEFORE `world.destroyEntity` (then `entity.destroyed`). */
    'spawn.mob_removed': { entity: EntityId; templateId: string };
  }
}
