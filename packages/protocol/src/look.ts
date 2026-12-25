/**
 * M6.5 (ADR 0084): how others see the own clothes (`worn.ts` has the clothes themselves). Additive in v11.
 *
 * FROZEN CONTRACT (step F0), registered since R7: the server feature `worn` owns it and forgets it for now.
 */
import { z } from 'zod';

/**
 * C->S `set_look`: the wish of the settings (`interface.hideHead`). With `hideHead` the head of `PlayerState.worn` is empty
 * for everybody. Sent after every `self` and on a change; the server does not store it (like `set_auto_loot`).
 */
export const SetLookSchema = z.strictObject({ hideHead: z.boolean() });
export type SetLookMessage = z.output<typeof SetLookSchema>;

/** One-spread maps for client-messages.ts. */
export const LOOK_CLIENT_MESSAGE_SCHEMAS = { set_look: SetLookSchema } as const;
export const LOOK_CLIENT_MESSAGE_RATE_LIMITS = {
  set_look: 2,
} as const satisfies Record<keyof typeof LOOK_CLIENT_MESSAGE_SCHEMAS, number>;
