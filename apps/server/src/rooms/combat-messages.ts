import {
  COMBAT_REJECT_REASONS,
  type AutoAttackMessage,
  type CombatEventMessage,
  type CombatRejectedMessage,
  type CombatRejectReason,
  NOT_RISEN_I18N_KEY,
  SIT_STAND_FIRST_I18N_KEY,
} from '@ronnage/protocol';
import {
  COMBAT_COMMANDS,
  COMBAT_ERRORS,
  type EntityId,
  mayMeet,
  type SimEvents,
  visibleTo,
  VITALS_COMMANDS,
  type World,
} from '@ronnage/sim';

/**
 * Translation between combat/vitals sim results and the owner-only protocol messages
 * `combat_rejected` and `auto_attack`, plus the `combat_events` entries (M3.md §3.2, §6). Pure; the
 * room decides who receives them.
 */

/** Sim command type -> `combat_rejected.action` for the intents whose failures are reported. */
export const COMBAT_INTENT_ACTIONS: ReadonlyMap<string, CombatRejectedMessage['action']> = new Map([
  [COMBAT_COMMANDS.target, 'target'],
  [COMBAT_COMMANDS.attack, 'attack'],
  [VITALS_COMMANDS.respawn, 'respawn'],
] as const);

/** Protocol reasons that equal the sim's `COMBAT_ERRORS` / `VITALS_ERRORS` code of the same name. */
const PASS_THROUGH: ReadonlySet<string> = new Set<CombatRejectReason>([
  'not_found',
  'out_of_range',
  'not_attackable',
  'target_dead',
  'dead',
  'not_dead',
]);

/**
 * Sim `CommandResult.reason` -> protocol reason. `invalid_actor`, `invalid_payload` and anything
 * unknown (e.g. a module that is not implemented yet) become `invalid`.
 */
export function combatRejectReasonOf(reason: string): CombatRejectReason {
  if (reason === COMBAT_ERRORS.held) return 'out_of_range';
  if (reason === COMBAT_ERRORS.not_risen) return 'not_attackable';
  return PASS_THROUGH.has(reason) ? (reason as CombatRejectReason) : 'invalid';
}

/**
 * M4.9 (docs/milestones/M4.9.md §3, §6.1): a seated attacker's target is out of reach, so the
 * attack would need an approach path (`COMBAT_ERRORS.held`). Reported as the existing reason
 * `out_of_range` with `i18nKey` `SIT_STAND_FIRST_I18N_KEY` (no protocol bump).
 */
export function isStandFirstCombatRefusal(simReason: string): boolean {
  return simReason === COMBAT_ERRORS.held;
}

/** Sim reasons with words of their own instead of those of the protocol reason. */
const OWN_WORDS: Readonly<Record<string, string>> = {
  [COMBAT_ERRORS.held]: SIT_STAND_FIRST_I18N_KEY,
  [COMBAT_ERRORS.not_risen]: NOT_RISEN_I18N_KEY,
};

export function combatRejectedMessage(
  action: CombatRejectedMessage['action'],
  simReason: string,
): CombatRejectedMessage {
  const reason = combatRejectReasonOf(simReason);
  const words = Object.hasOwn(OWN_WORDS, simReason) ? OWN_WORDS[simReason] : undefined;
  const i18nKey = words ?? COMBAT_REJECT_REASONS[reason].i18nKey;
  return { action, reason, i18nKey };
}

/** `combat.auto_attack_started` -> `auto_attack {target}`. */
export function autoAttackStartedMessage(
  event: SimEvents['combat.auto_attack_started'],
): AutoAttackMessage {
  return { target: event.target };
}

/** `combat.auto_attack_stopped` -> `auto_attack {target: null, reason}`. */
export function autoAttackStoppedMessage(
  event: SimEvents['combat.auto_attack_stopped'],
): AutoAttackMessage {
  return { target: null, reason: event.reason };
}

/** `combat.attack_resolved` -> one `combat_events` entry (auto-attacks carry no `skill`). */
export function combatEventOf(event: SimEvents['combat.attack_resolved']): CombatEventMessage {
  const { src, dst, dmg, crit, miss, killed, absorbed } = event;
  return { src, dst, dmg, crit, miss, killed, ...(absorbed ? { absorbed } : {}) };
}

/**
 * Whether a list of `visibleTo` has the entity. The list is ascending, so it is halved: a set of it for every client in every tick
 * costs more than all the questions together.
 */
export function isInSight(visible: readonly EntityId[], entity: EntityId): boolean {
  let from = 0;
  let to = visible.length;
  while (from < to) {
    const middle = (from + to) >> 1;
    if ((visible[middle] as EntityId) < entity) from = middle + 1;
    else to = middle;
  }
  return visible[from] === entity;
}

/**
 * The events a character hears of: one of both sides is in its sight, and R2.4: neither is a private creature of somebody else, or
 * it would show through its victim. A creature that is gone after a fight of its own stays until the next step for this question.
 */
export function eventsSeenBy(
  world: World,
  viewer: EntityId,
  events: readonly CombatEventMessage[],
): CombatEventMessage[] {
  const visible = visibleTo(world, viewer);
  return events.filter(
    ({ src, dst }) =>
      (isInSight(visible, src) || isInSight(visible, dst)) &&
      mayMeet(world, viewer, src) &&
      mayMeet(world, viewer, dst),
  );
}

/** Metric label of a resolved swing: `miss`, `crit` or `hit`. */
export function combatEventKind(
  event: SimEvents['combat.attack_resolved'],
): 'hit' | 'crit' | 'miss' {
  if (event.miss) return 'miss';
  return event.crit ? 'crit' : 'hit';
}
