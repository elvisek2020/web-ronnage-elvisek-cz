/**
 * R2.4 (docs/milestones/R2.md, part "R2.4"): going through a portal of the zone. Additive in v11. The answers are those of a waystone
 * (travel.ts): `travel_state` with `portal: true` and the id of the portal in `to`, or `travel_rejected`.
 */
import { z } from 'zod';
import { TRAVEL_LIMITS } from './travel';

/**
 * C->S `portal_use {portalId, seq?}`: go through the portal the character stands at (its `use_radius_m`; the client walks there
 * first). Alive, standing, out of a fight, and the gate is open for it. `seq` as in `waystone_travel`: whatever the
 * player does later cancels the channel. There is no cooldown.
 */
export const PortalUseSchema = z.strictObject({
  portalId: z
    .string()
    .min(1)
    .max(TRAVEL_LIMITS.maxWaystoneIdLength)
    .regex(/^[a-z0-9]+(?:_[a-z0-9]+)*$/),
  seq: z.number().int().nonnegative().max(0xffff_ffff).optional(),
});
export type PortalUseMessage = z.output<typeof PortalUseSchema>;

/** One-spread maps for client-messages.ts. */
export const PORTAL_CLIENT_MESSAGE_SCHEMAS = { portal_use: PortalUseSchema } as const;
export const PORTAL_CLIENT_MESSAGE_RATE_LIMITS = {
  portal_use: 1,
} as const satisfies Record<keyof typeof PORTAL_CLIENT_MESSAGE_SCHEMAS, number>;
