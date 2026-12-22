/**
 * M4.10 (protocol v10, docs/milestones/M4.10.md §3.1, ADR 0035): the automatic loot pickup
 * preference. Kept in its own file (appended to the message maps with one spread) so parallel
 * milestones that edit client-messages.ts merge cleanly.
 *
 * FINAL CONTRACT (designer). Shapes are frozen; changes go through the integrator.
 */
import { z } from 'zod';

/**
 * C->S messages of M4.10. Spread at the END of `CLIENT_MESSAGE_SCHEMAS` (client-messages.ts).
 *
 * `set_auto_loot {on}`: the character's automatic loot pickup preference (client setting
 * „Automaticky sbírat kořist“, default on). The client sends it after every `self` (spawn,
 * takeover, reconnection) and whenever the setting changes, like `set_run`. The server maps it 1:1
 * to the sim command `loot.set_auto {on}`; a character that never sent it picks up automatically
 * (sim default on). Idempotent, never answered (the client knows its own setting). Not stored in
 * the database (the client is the source of truth, ADR 0035 §2).
 */
export const AUTO_LOOT_CLIENT_MESSAGE_SCHEMAS = {
  set_auto_loot: z.strictObject({ on: z.boolean() }),
} as const;

/** Rate limits (messages/s per client) of the M4.10 messages, spread into `CLIENT_MESSAGE_RATE_LIMITS`. */
export const AUTO_LOOT_CLIENT_MESSAGE_RATE_LIMITS = {
  /** Toggle in the settings + one after every `self`. */
  set_auto_loot: 2,
} as const satisfies Record<keyof typeof AUTO_LOOT_CLIENT_MESSAGE_SCHEMAS, number>;

export type SetAutoLootPayload = z.output<typeof AUTO_LOOT_CLIENT_MESSAGE_SCHEMAS.set_auto_loot>;
