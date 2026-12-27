/**
 * R2.1 (docs/milestones/R2.md §2): attacks that announce themselves on the ground. A skill with `ground` puts a shape on the
 * ground that never moves again; when its time is over, everybody of the other side inside is hit. Everything here
 * is optional, the content format stays 13.
 */
import { z } from 'zod';
import { NonNegative, Positive, PositiveInt } from './common';

const Radius = Positive.max(20);
/** R2.4: a ring round a safe place has to reach over a whole arena. */
const RingRadius = Positive.max(40);
/** Opening of a cone (degrees), symmetric around the view of its owner. */
const Opening = z.number().min(10).max(180);

export const CircleShapeSchema = z.strictObject({ kind: z.literal('circle'), r: Radius });
export const ConeShapeSchema = z.strictObject({
  kind: z.literal('cone'),
  r: Radius,
  deg: Opening,
});

/**
 * Metres, seen from the origin of the mark: `circle` around it, `cone` and `line` (from the origin forward, `w` across)
 * along the view of the owner, `ring` between `inner` and `r`. V1 `flood` = everything within `r`, but for the crusts that lie there
 * (`strikesAt` of @ronnage/shared). The same on the wire (`GroundMarkShape` of @ronnage/protocol, a test of content-build compares them).
 */
export const MarkShapeSchema = z
  .discriminatedUnion('kind', [
    CircleShapeSchema,
    ConeShapeSchema,
    z.strictObject({ kind: z.literal('line'), len: Positive.max(40), w: Positive.max(10) }),
    z.strictObject({ kind: z.literal('ring'), inner: Positive, r: RingRadius }),
    z.strictObject({ kind: z.literal('flood'), r: RingRadius }),
  ])
  .superRefine((shape, ctx) => {
    if (shape.kind === 'ring' && shape.inner >= shape.r) {
      ctx.addIssue({ code: 'custom', path: ['inner'], message: 'must be smaller than r' });
    }
  });
export type MarkShape = z.output<typeof MarkShapeSchema>;

/**
 * V1 (ADR 0096): „Kam to udeří, tam je pak bezpečno.“ The blow leaves one round crust where it was aimed (`crustSpotOf` of
 * @ronnage/shared): nothing burns on it, and it carries whoever stands there through a flood.
 */
export const GroundHardensSchema = z.strictObject({
  /** Radius of the crust (m). */
  r: Positive.max(6),
  /** It crumbles by itself after this long (s), never during a flood. */
  s: Positive.max(120),
  /** So many lie at the same time, the oldest crumbles for the next one. Clods do not count. */
  most: PositiveInt.max(8),
});
export type GroundHardens = z.output<typeof GroundHardensSchema>;

/** V1: what a flood does once it has struck, until it falls. Its numbers are its own, not those of the ground of the map. */
export const FloodGlowSchema = z
  .strictObject({
    /** Id of `balance.hazards.grounds`: only its words and its look. */
    hazard: z.string().min(1),
    /** Share of the maximum health a second (0..1). */
    hp_pct_per_s: Positive.max(0.2),
    /** How long it stays (s). */
    s: Positive.max(20),
    /** One crust carries so much of it and melts (s). Shorter than `s` = one has to hop to a second one. */
    carries_s: Positive.max(20),
  })
  .refine(({ carries_s, s }) => s <= 2 * carries_s, {
    path: ['s'],
    error: 'at most twice carries_s: nobody is promised a third crust',
  });
export type FloodGlow = z.output<typeof FloodGlowSchema>;

/** `ground` of a skill. Its warning is `cast_time_s`; an own mark without a cast is a trap (`arm_s`). */
export const SkillGroundSchema = z
  .strictObject({
    shape: MarkShapeSchema,
    /**
     * Where its origin lies when the cast begins: at the caster, or where the target stands. R2.4 `near`: on free ground at
     * most `near_m` from the target; only for the ring of an encounter, whose middle is then the one safe place.
     */
    at: z.enum(['self', 'target', 'near']),
    near_m: Positive.max(20).optional(),
    /** Burning ground it leaves behind: an id of `balance.hazards.grounds`, for `s` seconds. */
    leaves: z.strictObject({ hazard: z.string().min(1), s: Positive.max(30) }).optional(),
    /** Trap: harmless this long (s), then the first enemy that enters sets it off for all inside. */
    arm_s: Positive.max(10).optional(),
    /** Trap: how long it waits once it is armed (s). */
    wait_s: Positive.max(60).optional(),
    /** R2.2: strikes this many times, first when the cast ends, then again every `every_s`; it stays where it lies. */
    pulses: PositiveInt.min(2).max(10).optional(),
    every_s: z.number().min(0.5).max(5).optional(),
    /**
     * R2.2: at most so many with every strike, and only who fights already or was the target of the cast, like a blow with an
     * `area`. Absent = everybody inside.
     */
    max_targets: PositiveInt.max(10).optional(),
    /**
     * R3: a light for its own people, it strikes nobody: with every pulse each `on: target` effect lands on the caster and its people inside,
     * the nearest `max_targets` first. Only of a player.
     */
    friends: z.literal(true).optional(),
    /** V1: a crust stays where it struck. Only a mark of an encounter that strikes once. */
    hardens: GroundHardensSchema.optional(),
    /** V1: belongs to the shape `flood`, and only to it. Only in an encounter. */
    glow: FloodGlowSchema.optional(),
  })
  .superRefine((ground, ctx) => {
    if (ground.at === 'target' && ground.shape.kind !== 'circle') {
      ctx.addIssue({
        code: 'custom',
        path: ['at'],
        message: `a ${ground.shape.kind} begins at the caster (at: self)`,
      });
    }
    if ((ground.at === 'near') !== (ground.near_m !== undefined)) {
      ctx.addIssue({ code: 'custom', path: ['near_m'], message: 'belongs to at: near' });
    }
    if (ground.at === 'near' && ground.shape.kind !== 'ring') {
      ctx.addIssue({ code: 'custom', path: ['at'], message: 'near is the middle of a ring' });
    }
    if ((ground.arm_s === undefined) !== (ground.wait_s === undefined)) {
      ctx.addIssue({ code: 'custom', path: ['arm_s'], message: 'a trap needs arm_s and wait_s' });
    }
    if ((ground.pulses === undefined) !== (ground.every_s === undefined)) {
      ctx.addIssue({ code: 'custom', path: ['pulses'], message: 'needs both pulses and every_s' });
    }
    if (ground.pulses !== undefined && (ground.arm_s !== undefined || ground.leaves)) {
      ctx.addIssue({
        code: 'custom',
        path: ['pulses'],
        message: 'neither a trap nor burning ground strikes again',
      });
    }
    if (ground.friends && (ground.at !== 'self' || ground.pulses === undefined)) {
      ctx.addIssue({
        code: 'custom',
        path: ['friends'],
        message: 'lies at the caster (at: self) and needs pulses',
      });
    }
    const isFlood = ground.shape.kind === 'flood';
    if (isFlood !== (ground.glow !== undefined)) {
      ctx.addIssue({ code: 'custom', path: ['glow'], message: 'belongs to the shape flood' });
    }
    const isPlain =
      ground.arm_s === undefined && ground.pulses === undefined && ground.leaves === undefined;
    if (isFlood && !(isPlain && ground.max_targets === undefined)) {
      ctx.addIssue({
        code: 'custom',
        path: ['shape'],
        message: 'a flood strikes everybody once and leaves only its own glow',
      });
    }
    if (ground.hardens && (!isPlain || ground.friends || isFlood || ground.shape.kind === 'ring')) {
      ctx.addIssue({
        code: 'custom',
        path: ['hardens'],
        message: 'a circle, a cone or a line that strikes once and leaves nothing that burns',
      });
    }
  });
export type SkillGround = z.output<typeof SkillGroundSchema>;

/**
 * V1 (ADR 0096) `balance.marks.crusts`: what is true of every crust, whoever struck it. Needed by a content with `hardens` or a flood.
 */
export const CrustRulesSchema = z.strictObject({
  /** Struck again nearer than this to its middle a crust breaks, and the new one lies there instead (m). */
  breaks_m: Positive.max(6),
  /**
   * Nobody is left without: when a flood is announced and no crust is near enough, clods fall and are crusts until it is over, at most
   * two (`clodPlaces` of @ronnage/shared).
   */
  clods: z.strictObject({
    /** Radius (m). */
    r: Positive.max(6),
    /** One falls when the edge of the nearest crust lies farther than this from the feet (m). */
    near_m: Positive.max(12),
    /** Before a flood that outlasts one crust: another one, when there is more glow than this between the nearest two (m). */
    hop_m: NonNegative.max(6),
  }),
});
export type CrustRules = z.output<typeof CrustRulesSchema>;

/**
 * `balance.marks`: how long a warning has to be, so that whoever sees it can leave: network + tick + reaction + reserve +
 * the longest way out at walking speed (a fight locks running), never less than `min_warn_s`.
 */
export const MarkRulesSchema = z.strictObject({
  /** The judged shape is this much smaller than the drawn one (m): what touches the edge does not hit. */
  grace_m: NonNegative.max(1),
  network_ms: NonNegative.max(1000),
  tick_ms: NonNegative.max(1000),
  reaction_ms: NonNegative.max(2000),
  reserve_ms: NonNegative.max(1000),
  /** Shortest warning (s) of all, and of ordinary creatures (`rank: normal` without `leash_reset`). */
  min_warn_s: Positive.max(5),
  min_warn_plain_s: Positive.max(5),
  /** How far the server looks for a free way out before a creature may lay a mark (m). */
  max_way_out_m: Positive.max(20),
  crusts: CrustRulesSchema.optional(),
});
export type MarkRules = z.output<typeof MarkRulesSchema>;
