/**
 * M4.19 (ADR 0064, docs/milestones/M4.19.md §5): `content/bots.yaml` becomes the OPTIONAL bundle part
 * `bots` (no `CONTENT_FORMAT_VERSION` bump, like `events`). Without it the feature is off, whatever the
 * environment says. The server reads `timezone`, `roster` and `load`, the service `apps/bots` reads
 * `life` and `load.gather_radius_m`; the sim and the client read nothing.
 *
 * How a bot uses the numbers of `life`: docs/modules/bots.md, „Služba“.
 */
import { z } from 'zod';

const Metres = z.number().gt(0).max(500);
const Seconds = z.number().gt(0).max(3600);
const Share = z.number().min(0).max(1);

/** Random length of an activity (s). */
const SecondsRange = z
  .strictObject({ min: Seconds, max: Seconds })
  .refine((range) => range.min <= range.max, { error: 'min must not be above max' });

/** Relative frequency of what a bot does next. */
const Weights = z.strictObject({
  hunt: z.number().min(0),
  walk: z.number().min(0),
  rest: z.number().min(0),
  talk: z.number().min(0),
  shop: z.number().min(0),
  quest: z.number().min(0),
  home: z.number().min(0),
});

export const BotsLifeSchema = z
  .strictObject({
    /** What the panel offers before anybody changed it. */
    defaults: z.strictObject({
      count: z.number().int().min(1).max(50),
      /** Whole hours in `timezone`. */
      hours: z.strictObject({
        from: z.number().int().min(0).max(23),
        to: z.number().int().min(1).max(24),
      }),
    }),
    /** Pause between two joins or leaves of a changing plan, so that nobody sees a crowd appear. */
    arrival_s: SecondsRange,
    activities: Weights,
    hunt_s: SecondsRange,
    rest_s: SecondsRange,
    /** Pause between two actions („looking around“). */
    pause_s: SecondsRange,
    /** From one creature to the next: who hunts for hours does not hurry, and levels grow slowly. */
    kill_pause_s: SecondsRange,
    /** Creatures from `level − below` to `level + above`. */
    prey: z.strictObject({ below: z.number().int().min(0), above: z.number().int().min(0) }),
    /**
     * Where creatures up to `level` live at most `hunters` bots hunt at a time, whatever their own level: it is the
     * land of people who start, and all bots start there too, together after „Začít znovu“. Without it: no limit.
     */
    beginners: z
      .strictObject({
        level: z.number().int().min(1).max(20),
        hunters: z.number().int().min(1).max(50),
      })
      .optional(),
    /** Share of the way done by running. */
    run_share: Share,
    /** Real players come first. */
    yield: z.strictObject({
      /** Never attacks a creature this near to a real player. */
      creature_m: Metres,
      /** A real player fighting this near: the bot moves away … */
      fight_m: Metres,
      /** … at least this far, and does not come back for `away_s`. */
      retreat_m: Metres,
      away_s: Seconds,
    }),
    /** At most `max` characters (players and bots) within `radius_m` of where a bot wants to stay. */
    crowd: z.strictObject({ radius_m: Metres, max: z.number().int().min(1).max(20) }),
    /** Never sits down this near to a person, a waystone or a thing of a quest: players click there. */
    clear_m: Metres,
    /** Below this share of health it drinks a draught in a fight and sits down after it … */
    rest_below_hp: Share,
    /** … until it has this much again. */
    rested_hp: Share,
    /** How long it listens to a person. */
    talk_s: SecondsRange,
    /** Lying there before it returns to life. */
    death_pause_s: SecondsRange,
    /** How far it looks for a creature (below `balance.combat.max_target_distance_m`). */
    sight_m: Metres,
    /** A hunting ground is left alone when no more than this many free creatures are in sight. */
    leave_creatures: z.number().int().min(0).max(20),
    /** The longest way it sets out on (straight line). */
    trip_m: z.number().gt(0).max(2000),
  })
  .refine((life) => life.rest_below_hp < life.rested_hp, {
    error: 'must be below rested_hp',
    path: ['rest_below_hp'],
  })
  .refine((life) => life.yield.fight_m < life.yield.retreat_m, {
    error: 'must be below retreat_m, or the bot never gets out of the way',
    path: ['yield', 'fight_m'],
  });
export type BotsLife = z.output<typeof BotsLifeSchema>;

export const BotsLoadStepRuleSchema = z.strictObject({
  place: z.enum(['none', 'gathered', 'spread']),
  /** Share of the chosen number of bots (rounded up). */
  bots: Share,
  /** Share of the chosen time. */
  time: z.number().gt(0).max(1),
});

export const BotsLoadSchema = z
  .strictObject({
    steps: z.array(BotsLoadStepRuleSchema).min(2).max(8),
    /** Start of every step that is not measured: joining, getting there. */
    settle_s: z.number().int().min(0).max(60),
    /** Gathered bots stay this near to the chosen character: inside its view (32 m cells). */
    gather_radius_m: z.number().min(5).max(30),
    /** The server ends the test itself when one limit is passed all the time for `for_s`. */
    guard: z.strictObject({
      /** p99 of the ticks of the last `for_s` (ms); a tick may take 100 ms at 10 Hz. */
      tick_p99_ms: z.number().min(10).max(1000),
      /** p99 of the event loop delay (ms). */
      loop_p99_ms: z.number().min(10).max(2000),
      for_s: z.number().int().min(3).max(60),
    }),
  })
  .refine((load) => Math.abs(load.steps.reduce((sum, step) => sum + step.time, 0) - 1) < 1e-6, {
    error: 'the time of all steps must make 1',
    path: ['steps'],
  })
  .refine((load) => load.steps.every((step) => (step.place === 'none') === (step.bots === 0)), {
    error: 'a step without bots is `none` and no other',
    path: ['steps'],
  });
export type BotsLoad = z.output<typeof BotsLoadSchema>;

export const BotsContentSchema = z.strictObject({
  /** IANA name; `hours` of the life are in it. */
  timezone: z.string().min(1),
  roster: z.strictObject({
    /** Looks of the bots, and names after `names`, follow from it: only NEW bots are different after a change. */
    seed: z.string().min(1).max(32),
    /**
     * Written names, the one of slot n in place n, the ones after the last slot are spare. A bot with
     * another name gets one of them at the next start of the server. content-build checks them like
     * names of players (`checkBotNames`). Optional: without it every name comes from the seed.
     */
    names: z.array(z.string().min(1).max(32)).min(1).max(200).optional(),
  }),
  life: BotsLifeSchema,
  load: BotsLoadSchema,
});
export type BotsContent = z.output<typeof BotsContentSchema>;
