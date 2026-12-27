/**
 * R2.4 (docs/milestones/R2.md, part "R2.4"): `zone.portals`, ways inside a zone from one place to another that no feet can walk.
 * A portal has one direction; the way back is another one. Module `travel` leads through it with the channel of the
 * waystones, without their cooldown. The schema checks one portal, content-build the ground and that nobody gets stuck.
 */
import { z } from 'zod';
import { I18nKey, Positive, QuestId, Vec2 } from './common';
import { WorldRefId } from './world';

export const PORTAL_LIMITS = {
  /** Portals of one zone (ids of the client in `render/pick-ids.ts`). */
  maxPerZone: 8,
} as const;

/** P1 (docs/milestones/T1.md): what a portal looks like. The engine is the same. */
export const PORTAL_LOOKS = ['arch', 'boat'] as const;

export const PortalSchema = z.strictObject({
  /** snake_case, unique among the portals and the waystones of the zone: both are the `to` of a `travel_state`. */
  id: WorldRefId,
  /** `portal.<id>.name`. */
  name_key: I18nKey,
  /** Where one goes through: the middle of the arch, the map has a `ruin_arch` there. P1: with `look: boat` the place on the pier. */
  at: Vec2,
  /** P1: what it is for the eye; absent = an arch. A `boat` lies at the pier beside it, there is no glow and no veil. */
  look: z.enum(PORTAL_LOOKS).optional(),
  /** Whoever stands within this distance of `at` may go through (m). */
  use_radius_m: Positive.max(10),
  /** Where the character stands afterwards: walkable. */
  arrive: Vec2,
  /** Length of the channel (s); broken by the same things as at a waystone. */
  channel_s: Positive.max(10),
  /** Shut until the character has taken this quest, open while it runs and for ever after it. Absent = always open. */
  requires: z.strictObject({ quest: QuestId }).optional(),
});
export type Portal = z.output<typeof PortalSchema>;

/** The parts of a zone the ways through it begin with. */
interface PortalZone {
  readonly spawn_point: Vec2;
  readonly portals?: readonly Portal[] | undefined;
}

/** Where portals of the zone lead to. */
export const portalArrivalsOf = ({ portals }: Pick<PortalZone, 'portals'>): Vec2[] =>
  (portals ?? []).map(({ arrive }) => arrive);

/**
 * Where a character can begin to walk: the spawn point and the arrivals of the portals. The **one** list for everybody who
 * asks „does anybody ever get there?“ (map generator, content-build, nets of the sim-runner). Who asks „is there a way on
 * foot?“ (walkers of the scenarios, bots, people, creatures, waystones) begins at the spawn point alone.
 */
export const floodStartsOf = (zone: PortalZone): Vec2[] => [
  zone.spawn_point,
  ...portalArrivalsOf(zone),
];
