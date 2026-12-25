/**
 * M6.5 (ADR 0085): `bundle.walks`, the routes of people compiled by content-build
 * (`tools/content-build/src/maps/walk-routes.ts`). Written by hand is `zone.npcs[].route` (npcs.ts). Hours are already
 * milliseconds here, so neither the sim nor shared code reads `visuals`. What it means: `walks.ts` of @ronnage/shared.
 */
import { z } from 'zod';
import { NonNegativeInt, PositiveInt } from './common';

export const WalkStopSchema = z.strictObject({
  id: z.string().min(1),
  x: z.number(),
  z: z.number(),
  /** Radians, 0 = +Z, a quarter turn = +X. */
  heading: z.number(),
});
export type WalkStop = z.output<typeof WalkStopSchema>;

export const WalkLegSchema = z.strictObject({
  /** Time in the cycle; the arrival may lie behind its end. */
  depart_ms: NonNegativeInt,
  arrive_ms: PositiveInt,
  /** Stops. */
  from: z.string().min(1),
  to: z.string().min(1),
  /** `[x, z]` from stop to stop, metres, straight between the points. */
  path: z.array(z.tuple([z.number(), z.number()])).min(2),
});
export type WalkLeg = z.output<typeof WalkLegSchema>;

export const WalkPlanSchema = z
  .strictObject({
    /** One game day; the cycle began at the epoch (time 0). */
    cycle_ms: PositiveInt,
    /** `balance.npc.walk.min_stay_s`. */
    min_stay_ms: NonNegativeInt,
    stops: z.array(WalkStopSchema).min(1),
    /** In order of departure; each one begins at the stop where the one before it ended. */
    legs: z.array(WalkLegSchema).min(1),
  })
  .superRefine(({ cycle_ms, stops, legs }, ctx) => {
    legs.forEach((leg, i) => {
      const at = (message: string) => ctx.addIssue({ code: 'custom', path: ['legs', i], message });
      const next = legs[(i + 1) % legs.length] as WalkLeg;
      const nextDeparture = next.depart_ms + (i + 1 === legs.length ? cycle_ms : 0);
      const [from, to] = [leg.from, leg.to].map((id) => stops.find((stop) => stop.id === id));
      const isAt = (stop: WalkStop, point: readonly number[] | undefined) =>
        point?.[0] === stop.x && point[1] === stop.z;
      if (!from || !to) at('unknown stop');
      else if (!isAt(from, leg.path[0]) || !isAt(to, leg.path.at(-1)))
        at('the path must begin and end at its stops');
      if (leg.to !== next.from) at('the next leg must begin where this one ends');
      if (leg.depart_ms >= cycle_ms) at('departs after the end of the cycle');
      if (leg.arrive_ms <= leg.depart_ms || leg.arrive_ms > nextDeparture)
        at('must arrive after its own departure and before the next one');
    });
  });
export type WalkPlan = z.output<typeof WalkPlanSchema>;
