/**
 * Players on the atlas of staff (protocol v11, ADDITIVE – no bump; ADR 0062 addendum): while a `gm` or
 * `admin` has the atlas open, the server sends every character of the zone. Ordinary players get nothing
 * like it: a map of all players would be a tool for stalking.
 *
 * Variants, reject reasons and success keys are spread beside those of bots.ts into the GM lists of chat.ts,
 * the S->C message at the END of `ServerMessages`. This file imports nothing from chat.ts.
 */
import { z } from 'zod';

export const STAFF_MAP_LIMITS = {
  /** Most entries of one `gm_map`; real players come first. */
  maxEntries: 250,
} as const;

/** How often watching staff gets `gm_map`. */
export const STAFF_MAP_INTERVAL_MS = 2000;

/**
 * `map_watch {on}` (gm, admin): `gm_map` now and then every `STAFF_MAP_INTERVAL_MS` until `on: false`, a new
 * connection or the loss of the role. Quiet. Every opening writes one audit row, `on: false` none: it shows
 * nothing.
 */
export const STAFF_MAP_GM_COMMAND_SCHEMAS = [
  z.strictObject({ cmd: z.literal('map_watch'), on: z.boolean() }),
] as const;

export const STAFF_MAP_GM_COMMAND_NAMES = ['map_watch'] as const;
export type StaffMapGmCommandName = (typeof STAFF_MAP_GM_COMMAND_NAMES)[number];

/** Read-only: the chat does not echo it (`isQuietCommand`). */
export const STAFF_MAP_QUIET_GM_COMMANDS: readonly StaffMapGmCommandName[] = ['map_watch'];

/** `map_unavailable` – the own character is not (or no longer) in the zone. */
export const STAFF_MAP_GM_REJECT_REASONS = {
  map_unavailable: { i18nKey: 'ui.gm.result.map_unavailable' },
} as const satisfies Record<string, { i18nKey: string }>;

export const STAFF_MAP_GM_SUCCESS_KEYS = {
  map_watch: 'ui.gm.result.map_watch',
} as const satisfies Record<StaffMapGmCommandName, string>;

// --- S->C ------------------------------------------------------------------------------------

/** One character in the world, also one that lingers after a fight or waits for its connection. */
export interface GmMapEntry {
  /** Entity id, the same as in `state.players`. */
  id: number;
  name: string;
  level: number;
  /** Whole metres. */
  x: number;
  z: number;
  dead?: true;
  /** A bot of the server. */
  bot?: true;
}

/** S->C `gm_map` (watching staff only): everybody in the zone but the receiver. Never an account or e-mail. */
export interface GmMapMessage {
  zoneId: string;
  /** At most `STAFF_MAP_LIMITS.maxEntries`. */
  entries: GmMapEntry[];
}

/** Merged at the END of `ServerMessages`. */
export interface StaffMapServerMessages {
  gm_map: GmMapMessage;
}
