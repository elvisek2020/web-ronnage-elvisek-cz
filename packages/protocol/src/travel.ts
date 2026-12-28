/**
 * M6.2 "Větší svět" (ADR 0040, docs/milestones/M6.2.md §5): waystone discovery and fast travel.
 * Kept in its own file like rest.ts / steer.ts; the lists in client-messages.ts and
 * server-messages.ts only reference these exports at their very end (one spread each), so the
 * parallel milestones M4.9 and M4.10 merge cleanly.
 *
 * Additive only: one new C->S message and four S->C messages, no join option or state change, so
 * PROTOCOL_VERSION is NOT bumped by M6.2 (an older client ignores the new S->C messages; the v10
 * bump belongs to M4.10 and carries these additions).
 *
 * FINAL CONTRACT (designer). Shapes are frozen; changes go through the integrator.
 */
import { z } from 'zod';

/**
 * Wire limits of the travel messages. They equal content-schema `WORLD_LIMITS` (the sim's command
 * schemas use those; content-build tests keep both in step, protocol does not import content).
 */
export const TRAVEL_LIMITS = {
  /** Longest waystone / landmark id (content `WorldRefId`, snake_case). */
  maxWaystoneIdLength: 32,
  /**
   * Most ids in one `discoveries` list: content-build (`checkDiscoveryLimits`) keeps the waystones
   * and the discoverable areas of every zone at or below it.
   */
  maxDiscoveries: 256,
} as const;

const WorldRef = z
  .string()
  .min(1)
  .max(TRAVEL_LIMITS.maxWaystoneIdLength)
  .regex(/^[a-z0-9]+(?:_[a-z0-9]+)*$/);

/**
 * C->S `waystone_travel {to, seq?}`: start channelling a jump to the discovered waystone `to`.
 * The character must stand within `balance.world.waystone_use_radius_m` of a discovered stone,
 * be alive, out of combat and standing (not seated: stand up first, consistent with M4.9). An
 * accepted request stops the current path and steering and answers with `travel_state` (channel
 * started); a refused one with `travel_rejected`. `seq` comes from the movement intent counter
 * (like `attack`): it orders the request against `move_to` / `steer` / `stop`, which cancel it.
 */
export const WaystoneTravelSchema = z.strictObject({
  to: WorldRef,
  seq: z.number().int().nonnegative().max(0xffff_ffff).optional(),
});
export type WaystoneTravelMessage = z.output<typeof WaystoneTravelSchema>;

/** Per-client rate limit of `waystone_travel` (one click on the atlas or the travel panel). */
export const WAYSTONE_TRAVEL_RATE_LIMIT = 1;

/** One-spread maps for client-messages.ts (keep at the END of both lists). */
export const TRAVEL_CLIENT_MESSAGE_SCHEMAS = { waystone_travel: WaystoneTravelSchema } as const;
export const TRAVEL_CLIENT_MESSAGE_RATE_LIMITS = {
  waystone_travel: WAYSTONE_TRAVEL_RATE_LIMIT,
} as const;

/** Kinds of discoveries (DB `character_discovery.kind`). */
export const DISCOVERY_KINDS = ['waystone', 'landmark'] as const;
export type DiscoveryKind = (typeof DISCOVERY_KINDS)[number];

/**
 * S->C `discoveries` (owner only): every waystone and landmark area the character knows,
 * including `known_by_default` stones. Sent after every `self` (spawn, takeover, reconnection);
 * increments come as `discovery_found`. Ids are sorted ascending.
 */
export interface DiscoveriesMessage {
  waystones: string[];
  landmarks: string[];
}

/**
 * S->C `discovery_found` (owner only): the character discovered a waystone (walked within
 * `waystone_discover_radius_m`) or a landmark area (`discover` / `vista`) for the first time.
 * `xp` = experience granted for it (0 for stones and plain vistas); the XP itself also arrives as
 * the usual `xp_gain` / `progress`. Sent once per id and character (persisted before sending).
 */
export interface DiscoveryFoundMessage {
  kind: DiscoveryKind;
  id: string;
  xp: number;
}

/**
 * Why a channel ended (`travel_state.reason` when `to` is null after a channel):
 * - `arrived`: the jump happened (the own position snaps to the target stone);
 * - `moved`: own `move_to`, `steer` or `stop`;
 * - `action`: own attack or skill use;
 * - `attacked`: the character was hit (also a miss, also by a skill), took damage or got a
 *   hostile debuff / damage over time from another entity;
 * - `died`: the character died;
 * - `sat`: the character sat down (`sit` is not refused while channelling: sitting down ends
 *   the channel, like moving does);
 * - `cancelled`: the server ended it (takeover, disconnect linger, GM teleport, maintenance).
 */
export const TRAVEL_END_REASONS = [
  'arrived',
  'moved',
  'action',
  'attacked',
  'died',
  'sat',
  'cancelled',
] as const;
export type TravelEndReason = (typeof TRAVEL_END_REASONS)[number];

/**
 * S->C `travel_state` (owner only): the own channel and cooldown. Sent after every `self`
 * (without `reason`), when a channel starts (`to` set, `castMs` = full channel time,
 * `remainingMs` = what is left), when it ends (`to` null + `reason`) and after an arrival
 * (`cooldownMs` = full cooldown). Times are relative to the moment the message was built.
 */
export interface TravelStateMessage {
  /** Target waystone id while channelling, else null. With `portal` the id of the portal that is used. */
  to: string | null;
  /** Full channel time (ms), 0 when not channelling. */
  castMs: number;
  /** Channel time left (ms), 0 when not channelling. */
  remainingMs: number;
  /** Travel cooldown left (ms), 0 = ready. */
  cooldownMs: number;
  /** R2.4: `to` is a portal (portals.ts); also on the message that ends its channel. */
  portal?: true;
  /** D1: a channel of „Sejít se“ (`party_meet`) to the stone `to`, which is told apart because it starts no cooldown of the stones. */
  meet?: true;
  reason?: TravelEndReason;
}

/**
 * Why a `waystone_travel` was refused (check order: docs/milestones/M6.2.md §6.3):
 * `invalid` (malformed or no controllable character), `unknown` (no such stone in the zone),
 * `not_discovered` (target unknown to the character), `not_at_waystone` (no discovered stone
 * within the use radius), `same` (target = the stone the character stands at), `dead`,
 * `sitting` (stand up first), `in_combat`, `cooldown`, `busy` (already channelling). R2.4, only for `portal_use`:
 * `not_at_portal` (farther than its `use_radius_m`), `locked` (the quest that opens it was not taken yet).
 */
export const TRAVEL_REJECT_REASONS = {
  invalid: { i18nKey: 'error.invalid_message' },
  unknown: { i18nKey: 'error.travel_unknown' },
  not_discovered: { i18nKey: 'error.travel_not_discovered' },
  not_at_waystone: { i18nKey: 'error.travel_not_at_waystone' },
  same: { i18nKey: 'error.travel_same' },
  dead: { i18nKey: 'error.travel_dead' },
  sitting: { i18nKey: 'error.travel_sitting' },
  in_combat: { i18nKey: 'error.travel_in_combat' },
  cooldown: { i18nKey: 'error.travel_cooldown' },
  busy: { i18nKey: 'error.travel_busy' },
  not_at_portal: { i18nKey: 'error.travel_not_at_portal' },
  locked: { i18nKey: 'error.travel_locked' },
} as const satisfies Record<string, { i18nKey: string }>;
export type TravelRejectReason = keyof typeof TRAVEL_REJECT_REASONS;

/** S->C `travel_rejected` (owner only). `params.seconds` with `cooldown` (ceil of what is left). */
export interface TravelRejectedMessage {
  reason: TravelRejectReason;
  i18nKey: string;
  params?: { seconds?: number };
  seq?: number;
}

/** S->C messages of this file; `ServerMessages` extends it at the END of server-messages.ts. */
export interface TravelServerMessages {
  discoveries: DiscoveriesMessage;
  discovery_found: DiscoveryFoundMessage;
  travel_state: TravelStateMessage;
  travel_rejected: TravelRejectedMessage;
}
