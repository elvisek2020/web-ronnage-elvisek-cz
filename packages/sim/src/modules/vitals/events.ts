import type { EntityId } from '../../core';

declare module '../../core/events' {
  interface SimEvents {
    /** `applyDamage` lowered HP (amount > 0). Emitted before `vitals.died` of the same hit. */
    'vitals.damaged': {
      entity: EntityId;
      /** Attacker, null for environmental damage. */
      source: EntityId | null;
      amount: number;
      hp: number;
      maxHp: number;
      /** M4.18: the ground did it: no fight, `source` null. */
      hazard?: string;
    };
    /** HP reached 0: `Dead` added, movement stopped and `Immobile` set. */
    'vitals.died': {
      entity: EntityId;
      killer: EntityId | null;
      x: number;
      z: number;
      /** M4.18: the ground killed it. */
      hazard?: string;
    };
    /**
     * M7: `applyHeal` raised HP (amount > 0, after clamping at maxHp). Not emitted for heals that
     * restored nothing.
     */
    'vitals.healed': {
      entity: EntityId;
      source: EntityId | null;
      amount: number;
      hp: number;
      maxHp: number;
    };
    /** `vitals.respawn`: alive again at the zone spawn point with full HP/MP. */
    'vitals.respawned': {
      entity: EntityId;
      x: number;
      z: number;
      heading: number;
    };
  }
}
