/**
 * R2.3 chains of events (docs/milestones/R2.md, part "R2.3", docs/modules/events.md): `events.chains[]` of content/events.yaml.
 * A chain is a graph of steps: how one ends decides which comes next, an aftermath or just the pause. A new chain is YAML; a
 * new KIND of step needs code (`douse`, `hunt`, `defend`).
 *
 * The schemas check one chain (its graph included: every step can be reached and every way ends); references, ground and
 * numbers against other files are checked by content-build (`checkChains`, tools/content-build/src/event-chains.ts).
 */
import { z } from 'zod';
import { I18nKey, MobId, NonNegativeInt, Positive, PositiveInt, Vec2, ZoneId } from './common';
import {
  ContributionSchema,
  EventId,
  InvasionRewardSchema,
  InvasionWaveMobSchema,
  InvasionWaveSchema,
} from './event-parts';
import { TideMomentSchema, TidePhaseSchema } from './tide';

/** Bounds shared with the wire (`EVENT_LIMITS` of @ronnage/protocol, a content-build test keeps both in step). */
export const CHAIN_LIMITS = {
  /** Ids of steps, aftermaths and objects. */
  maxIdLength: 32,
  maxSteps: 8,
  maxAftermaths: 4,
  /** Points of an object, e.g. fires. */
  maxPoints: 8,
  /** Creatures of a chain alive at once: they stand outside the places `MAX_ZONE_MOBS` counts (docs/milestones/R2.md). */
  maxAlive: 12,
} as const;

const PartId = z
  .string()
  .max(CHAIN_LIMITS.maxIdLength)
  .regex(/^[a-z0-9]+(?:_[a-z0-9]+)*$/, 'must be snake_case');

const Circle = z.strictObject({ center: Vec2, radius: Positive });
const Mobs = z.array(InvasionWaveMobSchema).min(1).max(4);

/** How an object of a step looks (client). */
export const EVENT_OBJECT_MODELS = ['foreign_fire', 'tide_lamp'] as const;
export type EventObjectModel = (typeof EVENT_OBJECT_MODELS)[number];

/** Something to use in the world that belongs to a step: the message is `quest_use`, no quest is needed. */
export const EventObjectSchema = z.strictObject({
  /** Unique among the objects of all chains AND of the quests. */
  id: PartId,
  model: z.enum(EVENT_OBJECT_MODELS),
  points: z.array(Vec2).min(1).max(CHAIN_LIMITS.maxPoints),
  /** Length of the channel (s); a hit or a step breaks it. */
  use_s: Positive,
  use_radius_m: Positive,
});
export type EventObject = z.output<typeof EventObjectSchema>;

/** What follows a step: another step, or the rest (with an aftermath or without). */
export const ChainNextSchema = z
  .strictObject({ step: PartId.optional(), aftermath: PartId.optional() })
  .refine(({ step, aftermath }) => step === undefined || aftermath === undefined, {
    error: 'either a step or an aftermath',
  });
export type ChainNext = z.output<typeof ChainNextSchema>;

const stepBase = {
  name_key: I18nKey,
  /** What the zone hears when the step is announced. */
  notice_key: I18nKey,
  /** Where it happens: drawn on maps, and characters are counted within `scale.radius_m` of its middle. */
  place: Circle,
  announce_s: NonNegativeInt,
  /** Time limit from the end of the announcement; running out = failure. */
  duration_s: PositiveInt,
  /**
   * P5: the sea ends the step, at this moment of the tide: a `defend` is won then (its last wave comes again and again until it), a `hunt` lost.
   * `duration_s` stays the limit for a clock that jumped. Never on a `douse` (content-build).
   */
  until: TideMomentSchema.optional(),
  on_success: ChainNextSchema,
  on_failure: ChainNextSchema,
  /** Paid after a success in full, after a failure by `failure_share`. */
  reward: InvasionRewardSchema,
};

/** Put out every point of the object; P5 `lights`: they went out, light them again. The rules are the same, the words and the look turn round. */
export const DouseStepSchema = z.strictObject({
  ...stepBase,
  kind: z.literal('douse'),
  lights: z.literal(true).optional(),
  object: EventObjectSchema,
  /** At each point, within `radius` of it. */
  guards: z.strictObject({ mobs: Mobs, radius: Positive }),
  /** Once, when `after` points are out, at the first one that still burns. */
  relief: z.strictObject({ after: PositiveInt, mobs: Mobs }).optional(),
});
/** The target falls. */
export const HuntStepSchema = z.strictObject({
  ...stepBase,
  kind: z.literal('hunt'),
  /** Always exactly one, however many fight. */
  target: MobId,
  companions: z.array(InvasionWaveMobSchema).max(4).default([]),
  spawn: Circle,
});
/** Waves march to a point and all of them fall, before they take it. */
export const DefendStepSchema = z.strictObject({
  ...stepBase,
  kind: z.literal('defend'),
  target: Vec2,
  spawn: Circle,
  waves: z.array(InvasionWaveSchema).min(1).max(8),
  wave_gap_s: NonNegativeInt,
  wave_interval_s: PositiveInt,
  /** Lost when this many stood within `radius_m` of the target for `hold_s` without a break. */
  breach: z.strictObject({ mobs: PositiveInt, radius_m: Positive, hold_s: Positive }),
});
export const ChainStepSchema = z.discriminatedUnion('kind', [
  DouseStepSchema,
  HuntStepSchema,
  DefendStepSchema,
]);
export type ChainStep = z.output<typeof ChainStepSchema>;
export type ChainStepKind = ChainStep['kind'];

/** How the land looks and sounds afterwards (client). */
export const AFTERMATH_LOOKS = ['calm', 'smoke', 'lit', 'fog'] as const;
export type AftermathLook = (typeof AFTERMATH_LOOKS)[number];

/** What stays for a while when a chain is over. It never takes anything from a player: no closed shop, no higher price. */
export const AftermathSchema = z.strictObject({
  name_key: I18nKey,
  /** What the zone hears when it begins. */
  notice_key: I18nKey,
  duration_s: PositiveInt,
  look: z.enum(AFTERMATH_LOOKS),
  /** Where it can be seen. */
  places: z.array(Circle).min(1).max(4),
  /** P5: the sea announces itself this much sooner while it lasts (s). Only the client: its light, its bell and its line. */
  warning_more_s: PositiveInt.max(300).optional(),
  /** Of the creatures of a band (`ai.pack_call.band`) only every `keep_every`-th comes back while it lasts. */
  respawn: z
    .strictObject({ band: z.string().min(1).max(32), keep_every: z.number().int().min(2).max(10) })
    .optional(),
  /** More creatures than usual; whoever falls does not come back, the rest leaves at the end. */
  patrols: z
    .array(z.strictObject({ mobs: Mobs, spawn: Circle }))
    .min(1)
    .max(6)
    .optional(),
});
export type Aftermath = z.output<typeof AftermathSchema>;

export const EventChainSchema = z
  .strictObject({
    id: EventId,
    name_key: I18nKey,
    zone: ZoneId,
    /** The first step. */
    start: PartId,
    /**
     * It starts by itself when somebody of `min_level` (no bot) has been in this area for `stay_s` and the pause is over.
     * Absent = only by a command (a drill for the staff and the tests); a restart then ends it.
     */
    presence: z.strictObject({ area: PartId, stay_s: NonNegativeInt }).optional(),
    /**
     * P5: by itself it starts only between these seconds of this phase of the tide; whoever is there earlier or later waits for the next one. A
     * command starts it whenever it likes. After a restart its first step waits for the window as well, the later ones for nothing.
     */
    start_tide: z
      .strictObject({ phase: TidePhaseSchema, from_s: NonNegativeInt, to_s: PositiveInt })
      .refine(({ from_s, to_s }) => from_s < to_s, { error: 'to_s must be after from_s' })
      .optional(),
    /** Below this level nobody takes part: no start, no part in the size, no points, no fire to put out. */
    min_level: PositiveInt,
    /**
     * P5 (T2): from this level on a friend may help: use the things of a step, earn points and his own reward, and see where it happens. He
     * neither starts the chain nor makes a step bigger. Absent = `min_level`.
     */
    helpers_from: PositiveInt.optional(),
    /** From the end of the last step to the next start (s). */
    pause_s: PositiveInt,
    /** Whoever takes a contract or quest for this event shortens what is left of the pause to this (s), once a day each. */
    contract_pause_s: PositiveInt,
    /** After a restart the step begins again with this announcement; older than `max_age_s` the chain rests instead. */
    resume: z.strictObject({ announce_s: NonNegativeInt, max_age_s: PositiveInt }),
    /** `success` / `failure` stays on the banner this long, then the next step is announced. */
    result_s: PositiveInt,
    max_alive: z.number().int().min(1).max(CHAIN_LIMITS.maxAlive),
    /** Creatures of a group = ceil(count × (1 + per_fighter × (n − 1))), n = characters around, 1 to `max_fighters`. */
    scale: z.strictObject({
      per_fighter: z.number().min(0).max(1),
      max_fighters: z.number().int().min(1).max(20),
      radius_m: Positive,
    }),
    contribution: ContributionSchema.extend({
      /** Points for putting out one point; content-build: at least `reward.threshold_cap`, so one fire is a full part. */
      object_points: PositiveInt,
    }),
    /** Part of the reward a lost step pays (also of the chance of an item). */
    failure_share: z.number().min(0).max(1),
    steps: z.record(PartId, ChainStepSchema),
    aftermaths: z.record(PartId, AftermathSchema).default({}),
  })
  .superRefine((chain, ctx) => {
    const { steps, aftermaths, start } = chain;
    const issue = (path: PropertyKey[], message: string) =>
      ctx.addIssue({ code: 'custom', path, message });
    if (chain.helpers_from !== undefined && chain.helpers_from >= chain.min_level)
      issue(['helpers_from'], 'must be below min_level');
    const ids = Object.keys(steps);
    if (ids.length > CHAIN_LIMITS.maxSteps)
      issue(['steps'], `at most ${CHAIN_LIMITS.maxSteps} steps`);
    if (Object.keys(aftermaths).length > CHAIN_LIMITS.maxAftermaths)
      issue(['aftermaths'], `at most ${CHAIN_LIMITS.maxAftermaths} aftermaths`);
    if (!Object.hasOwn(steps, start)) return issue(['start'], `unknown step "${start}"`);

    const used = new Set<string>();
    let broken = false;
    for (const id of ids) {
      for (const way of ['on_success', 'on_failure'] as const) {
        const { step, aftermath } = steps[id]?.[way] ?? {};
        if (step !== undefined && !Object.hasOwn(steps, step)) {
          broken = true;
          issue(['steps', id, way, 'step'], `unknown step "${step}"`);
        }
        if (aftermath === undefined) continue;
        used.add(aftermath);
        if (!Object.hasOwn(aftermaths, aftermath))
          issue(['steps', id, way, 'aftermath'], `unknown aftermath "${aftermath}"`);
      }
    }
    for (const id of Object.keys(aftermaths)) {
      if (!used.has(id)) issue(['aftermaths', id], 'no step leads to it');
    }
    if (broken) return;

    // Every step can be reached, and no way leads in a circle: a chain always comes to its rest.
    const reached = new Set<string>();
    const visit = (id: string, way: readonly string[]): void => {
      if (way.includes(id)) return issue(['steps', id], `leads back to itself: ${way.join(' → ')}`);
      reached.add(id);
      const { on_success: won, on_failure: lost } = steps[id] ?? {};
      for (const next of new Set([won?.step, lost?.step])) {
        if (next !== undefined) visit(next, [...way, id]);
      }
    };
    visit(start, []);
    for (const id of ids) if (!reached.has(id)) issue(['steps', id], 'no way leads to it');
  });
export type EventChain = z.output<typeof EventChainSchema>;

type Chains = { readonly chains?: readonly EventChain[] | undefined } | undefined;

/** The chain with that id, undefined for an unknown one. */
export function chainOf(events: Chains, eventId: string): EventChain | undefined {
  return events?.chains?.find(({ id }) => id === eventId);
}

/** The chain with a step this object belongs to, undefined for an object of a quest or an unknown one. */
export function chainOfObject(events: Chains, objectId: string): EventChain | undefined {
  return events?.chains?.find(({ steps }) =>
    Object.values(steps).some((step) => step.kind === 'douse' && step.object.id === objectId),
  );
}
