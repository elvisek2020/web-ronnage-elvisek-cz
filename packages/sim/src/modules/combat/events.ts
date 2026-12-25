import type { EntityId } from '../../core';
import type { AutoAttackStopReason } from './types';

declare module '../../core/events' {
  interface SimEvents {
    /** An auto-attack started, or switched to another target (no `stopped` in between). */
    'combat.auto_attack_started': { entity: EntityId; target: EntityId };
    /** An auto-attack ended. */
    'combat.auto_attack_stopped': {
      entity: EntityId;
      target: EntityId;
      reason: AutoAttackStopReason;
      /**
       * M4.13 (ADR 0046): `target_lost` because no way of at most `max_chase_path_m` leads to the
       * living target (another walkable region, a detour). Not on the wire; `ai` reads it.
       */
      unreachable?: true;
    };
    /**
     * M7: the actor cleared its selection with `combat.target {entityId: null}` (Esc, takeover
     * `clearCombatIntent`, combat-logout linger). Emitted after the Target removal and the
     * `stopAutoAttack`, also when nothing was selected. `skills` drops the auto-attack resume of a
     * running cast on it (the server never fights on for a client that cleared its intent).
     */
    'combat.target_cleared': { entity: EntityId };
    /**
     * M4.16: the actor selected `target` with `combat.target` (also the one it already had). `skills`
     * ends a walk into the range of another target on it.
     */
    'combat.target_selected': { entity: EntityId; target: EntityId };
    /**
     * One swing was resolved (emitted BEFORE `applyDamage`, so `vitals.damaged` / `vitals.died`
     * follow it). `killed` = this hit takes the target to 0 HP.
     */
    'combat.attack_resolved': {
      src: EntityId;
      dst: EntityId;
      dmg: number;
      crit: boolean;
      miss: boolean;
      killed: boolean;
      /** R2.1: what the shield of `dst` takes on top of `dmg`. */
      absorbed?: number;
    };
  }
}
