/**
 * M4.17 (protocol v11, ADDITIVE – no bump; docs/milestones/M4.17.md §M4, ADR 0062): staff travel from the
 * atlas. `gm` and `admin` jump with the OWN character to any waystone, also an undiscovered one, from
 * anywhere: no channel, no cooldown, no fight rule. The server decides alone: role from the DB on every
 * command, `gm_audit` row before the effect. Ordinary players keep `waystone_travel` (travel.ts).
 *
 * Variants, reject reasons and success keys are spread at the END of the GM lists in chat.ts. This file
 * imports nothing from chat.ts.
 *
 * FINAL CONTRACT (designer). Shapes are frozen; changes go through the integrator.
 */
import { z } from 'zod';
import { TRAVEL_LIMITS } from './travel';

const SNAKE_ID = /^[a-z0-9]+(?:_[a-z0-9]+)*$/;

/**
 * `travel {zoneId, waystone}`: the server answers with the ordinary teleport of the own entity and
 * `gm_result ok {name}`. `zoneId` is the zone of the stone; today only the zone of the room exists.
 */
export const GM_TRAVEL_COMMAND_SCHEMAS = [
  z.strictObject({
    cmd: z.literal('travel'),
    zoneId: z
      .string()
      .max(64)
      .regex(/^zone\.[a-z0-9]+(?:_[a-z0-9]+)*$/),
    waystone: z.string().min(1).max(TRAVEL_LIMITS.maxWaystoneIdLength).regex(SNAKE_ID),
  }),
] as const;

export const GM_TRAVEL_COMMAND_NAMES = ['travel'] as const;
export type GmTravelCommandName = (typeof GM_TRAVEL_COMMAND_NAMES)[number];

/**
 * - `travel_unknown`     – no such stone in that zone, or a zone this room does not run;
 * - `travel_dead`        – the own character lies dead (revive first);
 * - `travel_unavailable` – the character is not (or no longer) in the zone, or no landing spot.
 */
export const GM_TRAVEL_REJECT_REASONS = {
  travel_unknown: { i18nKey: 'error.travel_unknown' },
  travel_dead: { i18nKey: 'error.travel_dead' },
  travel_unavailable: { i18nKey: 'ui.gm.result.travel_unavailable' },
} as const satisfies Record<string, { i18nKey: string }>;

/** Param `name` = i18n key of the stone (`waystone.<id>.name`), translated by the client. */
export const GM_TRAVEL_SUCCESS_KEYS = {
  travel: 'ui.gm.result.travelled',
} as const satisfies Record<GmTravelCommandName, string>;
