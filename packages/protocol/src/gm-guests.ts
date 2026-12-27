/**
 * G1 (protocol v11, ADDITIVE; ADR 0098, docs/milestones/G1.md): the door for guests in „Správa hry“. Variants and success keys are spread
 * beside those of staff-map.ts into the GM lists of chat.ts, the S->C message at the END of `ServerMessages`. This file imports nothing from chat.ts.
 */
import { z } from 'zod';

/**
 * `guests {open?}` (gm, admin): without `open` it only reads, with it the door opens or closes for everybody who is not inside yet; those
 * inside play on. Both are audited and answered by `gm_guests` right before `gm_result ok`.
 */
export const GUESTS_GM_COMMAND_SCHEMAS = [
  z.strictObject({ cmd: z.literal('guests'), open: z.boolean().optional() }),
] as const;

export const GUESTS_GM_COMMAND_NAMES = ['guests'] as const;
export type GuestsGmCommandName = (typeof GUESTS_GM_COMMAND_NAMES)[number];

/** The chat does not echo it (`isQuietCommand` of the panel): the card shows the state, and `gm_result` cannot tell reading from a change. */
export const GUESTS_QUIET_GM_COMMANDS: readonly GuestsGmCommandName[] = ['guests'];

/** Params `{open: 'yes' | 'no'}`: the state afterwards. */
export const GUESTS_GM_SUCCESS_KEYS = {
  guests: 'ui.gm.result.guests',
} as const satisfies Record<GuestsGmCommandName, string>;

/** S->C `gm_guests` (asking staff only). Numbers only, never a name or an account. */
export interface GmGuestsMessage {
  /** The switch of the staff. */
  open: boolean;
  /** Guests standing in the world now. */
  present: number;
  /** GUESTS_MAX; 0 = this server has no guests, whatever `open` says. */
  max: number;
  /** New guests of the last 24 hours, and how many may come (GUESTS_PER_DAY). */
  today: number;
  perDay: number;
  /** Guests the database keeps. */
  kept: number;
}

/** Merged at the END of `ServerMessages`. */
export interface GuestsServerMessages {
  gm_guests: GmGuestsMessage;
}
