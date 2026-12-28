import type { EntityId } from '../../core';
import type { ShieldFrom } from './components';

declare module '../../core/events' {
  interface SimEvents {
    /**
     * `applyDamage`: a blow arrived. `amount` = HP lost, 0 when the shield took everything (R2.1); it ends sitting, talking
     * and travelling all the same. Emitted before `vitals.died` of the same hit.
     */
    'vitals.damaged': {
      entity: EntityId;
      /** Attacker, null for environmental damage. */
      source: EntityId | null;
      amount: number;
      hp: number;
      maxHp: number;
      /** M4.18: the ground did it: no fight, `source` null. */
      hazard?: string;
      /** R2.1: what the shield took on top of `amount`. */
      absorbed?: number;
      /** P6: whose shield it was (`Shield.from`), when it says so. */
      shield?: ShieldFrom;
      /** P6: no shield, the whole blow was swallowed (`swallowDamage`); `absorbed` says how much it was. */
      swallowed?: true;
    };
    /** P6: a blow took the last point of a shield with `from` before its time. After `vitals.damaged`, before `vitals.died`. */
    'vitals.shield_broken': {
      entity: EntityId;
      from: ShieldFrom;
      /** Who struck; null = the ground. */
      by: EntityId | null;
    };
    /** R2.1: a shield came, took a blow or is gone (`shieldOf` tells what is left). */
    'vitals.shield_changed': { entity: EntityId };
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
