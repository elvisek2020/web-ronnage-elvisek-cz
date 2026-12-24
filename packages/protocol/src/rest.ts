/**
 * M4.8 (ADR 0025, docs/milestones/M4.8.md §3): sitting down to rest. Kept in its own file like
 * steer.ts; the lists in client-messages.ts / server-messages.ts only reference these exports at
 * their end.
 *
 * FINAL CONTRACT (designer). Shapes are frozen; changes go through the integrator.
 */
import { z } from 'zod';

/**
 * C->S `sit {sit}` (M4.8): `true` = sit down to rest, `false` = stand up. Idempotent (sitting down
 * while seated or standing up while standing is a no-op). The server refuses sitting down while
 * the character is dead or in combat (`sit_rejected`); standing up is never refused. An own
 * `attack` / skill use on a target in reach, a hit taken and death stand the character up on the
 * server without this message. M4.9 (ADR 0025 addendum, docs/milestones/M4.9.md §3): own movement
 * no longer stands it up: while seated, `move_to`, a new `steer` direction, an attack that would
 * need an approach path and a loot pickup out of reach are refused (see
 * `SIT_STAND_FIRST_I18N_KEY`); the player stands up first (`sit {sit: false}`).
 */
export const SitMessageSchema = z.strictObject({ sit: z.boolean() });
export type SitMessage = z.output<typeof SitMessageSchema>;

/**
 * M4.9 (docs/milestones/M4.9.md §3, no protocol bump): `i18nKey` of a movement intent refused
 * because the own character sits ("Nejdřív vstaň."). It travels in EXISTING messages with EXISTING
 * reasons, so a v9 client of the night release still parses them:
 * - `move_rejected {reason: 'immobile'}` for `move_to` and a new `steer` intent;
 * - `combat_rejected {action: 'attack', reason: 'out_of_range'}` for an attack whose target is
 *   out of reach (it would need an approach path);
 * - `loot_rejected {reason: 'out_of_range'}` for a pickup out of `pickup_range_m` (approach path).
 * The refused intent never stands the character up. Clients show their own text with the bound
 * `sit` key (`ui.rest.stand_first`).
 */
export const SIT_STAND_FIRST_I18N_KEY = 'error.sit_stand_first';

/** Per-client rate limit of `sit` (key presses / HUD button clicks). */
export const SIT_RATE_LIMIT = 2;

/**
 * Why the seated state changed (only in a `sit_state` sent because of a change; absent in the
 * state sent after spawn, takeover and reconnection):
 * - `command`: the player's own `sit` (down or up);
 * - `action`: the character started an attack or used a skill, which stood it up (M4.8 also:
 *   own movement; since M4.9 movement is refused while seated, `SIT_STAND_FIRST_I18N_KEY`);
 * - `attacked`: a swing hit or missed the seated character, or it took damage;
 * - `died`: the character died while seated.
 */
export const SIT_CHANGE_REASONS = ['command', 'action', 'attacked', 'died'] as const;
export type SitChangeReason = (typeof SIT_CHANGE_REASONS)[number];

/**
 * S->C `sit_state` (owner only, M4.8): the seated state of the own character. Sent after spawn,
 * takeover and reconnection (without `reason`) and after every step in which it changed (diff, like
 * `run_state`). Other players see the posture in `PlayerStateView.sitting`.
 */
export interface SitStateMessage {
  /** The character sits (regenerates `regenFactor` times faster). */
  sitting: boolean;
  /**
   * HP/MP regeneration multiplier while seated (`balance.regen.sit_factor`, e.g. 3). Sent in every
   * message so the client never hard-codes it (M4.9: no longer shown in the HUD; kept for v9
   * compatibility).
   */
  regenFactor: number;
  /** Why it changed; absent in the initial state. */
  reason?: SitChangeReason;
}

/**
 * Why a `sit {sit: true}` was refused (the character keeps standing):
 * - `invalid`: malformed payload or no controllable character;
 * - `dead`: the own character is dead;
 * - `in_combat`: the character dealt or took a hit (also a miss) less than
 *   `balance.regen.out_of_combat_s` ago (8 s; the same window that stops regeneration), or less than
 *   `balance.regen.fight_over_s` (1.5 s) when nothing alive fights on.
 */
export const SIT_REJECT_REASONS = {
  invalid: { i18nKey: 'error.invalid_message' },
  dead: { i18nKey: 'error.sit_dead' },
  in_combat: { i18nKey: 'error.sit_in_combat' },
} as const satisfies Record<string, { i18nKey: string }>;
export type SitRejectReason = keyof typeof SIT_REJECT_REASONS;

/** S->C `sit_rejected` (owner only, M4.8): a `sit {sit: true}` of this client was refused. */
export interface SitRejectedMessage {
  reason: SitRejectReason;
  i18nKey: string;
}
