/**
 * M4.15 (protocol v10, ADDITIVE – no bump; docs/milestones/M4.15.md §6): the staff test mode („Super
 * režim“) of „Správa hry“ and `/gm super`. Three independent switches of the OWN character: faster
 * movement, unlimited health and mana, one-hit kills of mobs. Everything is decided by the server:
 * the role is re-read from the DB on every command, the `gm_audit` row is written before the effect
 * and the state ends when the character leaves the zone or the account loses its staff role.
 *
 * Variants, reject reasons and success keys are spread at the END of the GM lists in chat.ts; the
 * S->C message is merged at the END of `ServerMessages`. This file imports nothing from chat.ts.
 *
 * FINAL CONTRACT (designer). Shapes are frozen; changes go through the integrator.
 */
import { z } from 'zod';

/**
 * `super_mode {speed?, health?, oneHit?}` (gm and admin, own character only): each present field sets
 * that switch, an absent one keeps its value; at least one field. → `super_state`, then
 * `gm_result ok` with the resulting state as params.
 */
export const SUPER_MODE_GM_COMMAND_SCHEMAS = [
  z.strictObject({
    cmd: z.literal('super_mode'),
    speed: z.boolean().optional(),
    health: z.boolean().optional(),
    oneHit: z.boolean().optional(),
  }),
] as const;

export const SUPER_MODE_GM_COMMAND_NAMES = ['super_mode'] as const;
export type SuperModeGmCommandName = (typeof SUPER_MODE_GM_COMMAND_NAMES)[number];

/**
 * - `super_nothing`     – no switch given (`super_mode` without a field);
 * - `super_unavailable` – the character is not (or no longer) in the zone.
 */
export const SUPER_MODE_GM_REJECT_REASONS = {
  super_nothing: { i18nKey: 'ui.gm.help_super' },
  super_unavailable: { i18nKey: 'ui.gm.result.super_unavailable' },
} as const satisfies Record<string, { i18nKey: string }>;

/** Params `{speed, health, oneHit}`, each `on` | `off` (ICU select). */
export const SUPER_MODE_GM_SUCCESS_KEYS = {
  super_mode: 'ui.gm.result.super_changed',
} as const satisfies Record<SuperModeGmCommandName, string>;

/**
 * S->C `super_state` (owner only): the whole state after `self` (staff accounts, also when all is
 * off) and after every change, in the same server step as the change. `speedFactor` is the exact
 * double the sim multiplies in as the source `gm` (1 while `speed` is off): the client predicts with
 * `composeSpeedMps(playerSpeedMps, {effects, gm: speedFactor, locomotion})` of @ronnage/shared.
 */
export interface SuperStateMessage {
  speed: boolean;
  health: boolean;
  oneHit: boolean;
  speedFactor: number;
}

/** Everything off (the client's state before the first `super_state` and in every new room). */
export const SUPER_STATE_OFF: Readonly<SuperStateMessage> = {
  speed: false,
  health: false,
  oneHit: false,
  speedFactor: 1,
};

/** S->C messages of the super mode, merged at the END of `ServerMessages`. */
export interface SuperModeServerMessages {
  super_state: SuperStateMessage;
}
