import type { EntityId } from '../../core';

/** Command types of the combat module (client intents: `actor` = the player's entity). */
export const COMBAT_COMMANDS = {
  target: 'combat.target',
  attack: 'combat.attack',
} as const;

/** Payload of `combat.target` = the validated `target` message (`null` clears). */
export interface TargetPayload {
  entityId: EntityId | null;
}

/** Payload of `combat.attack` = the validated `attack` message. */
export interface AttackPayload {
  entityId: EntityId;
  seq?: number;
}

/**
 * `CommandResult.reason` codes of combat commands and `startAutoAttack` (check order: M3.md §5.4).
 * The server maps them to `COMBAT_REJECT_REASONS` (`invalid_actor`/`invalid_payload` -> `invalid`).
 */
export const COMBAT_ERRORS = {
  invalid_actor: 'invalid_actor',
  invalid_payload: 'invalid_payload',
  /** The actor is dead. */
  dead: 'dead',
  /** No such entity, not targetable (no Health/Position/InZone) or in another zone. */
  not_found: 'not_found',
  /** Farther than `balance.combat.max_target_distance_m`. */
  out_of_range: 'out_of_range',
  /** Same faction (players, oneself) or no Faction. */
  not_attackable: 'not_attackable',
  /** It will be attackable in a moment (`Rising`): the server reports `not_attackable` with `NOT_RISEN_I18N_KEY`. */
  not_risen: 'not_risen',
  /** The target is dead. */
  target_dead: 'target_dead',
  /**
   * M4.9 (docs/milestones/M4.9.md §4.3): the attacker is held in place (`isMoveHeld`: seated) and
   * the target is out of reach (`effectiveCombatStats.attackRange + balance.combat.range_tolerance_m`),
   * so the attack would need an approach path. Checked in `startAutoAttack` after `checkTarget`;
   * nothing changes (no AutoAttack, no Target change, no events, the character stays seated).
   * The server reports it as protocol `out_of_range` with `i18nKey` `error.sit_stand_first`.
   */
  held: 'held',
} as const;
export type CombatError = (typeof COMBAT_ERRORS)[keyof typeof COMBAT_ERRORS];

/** Why an auto-attack ended (same values as protocol `AUTO_ATTACK_STOP_REASONS`). */
export type AutoAttackStopReason =
  'command' | 'target_died' | 'target_lost' | 'attacker_died' | 'leash';

/** Profiler section of the combat system (optional timing, like `movement.path_search`). */
export const COMBAT_SECTION = 'combat.update';
