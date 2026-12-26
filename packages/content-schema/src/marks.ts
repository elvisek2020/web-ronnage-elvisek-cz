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
 * along the view of the owner, `ring` between `inner` and `r`. The same on the wire (`GroundMarkShape` of
 * @ronnage/protocol, a test of content-build compares them).
 */
export const MarkShapeSchema = z
  .discriminatedUnion('kind', [
    CircleShapeSchema,
    ConeShapeSchema,
    z.strictObject({ kind: z.literal('line'), len: Positive.max(40), w: Positive.max(10) }),
    z.strictObject({ kind: z.literal('ring'), inner: Positive, r: RingRadius }),
  ])
  .superRefine((shape, ctx) => {
    if (shape.kind === 'ring' && shape.inner >= shape.r) {
      ctx.addIssue({ code: 'custom', path: ['inner'], message: 'must be smaller than r' });
    }
  });
export type MarkShape = z.output<typeof MarkShapeSchema>;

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
  });
export type SkillGround = z.output<typeof SkillGroundSchema>;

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
});
export type MarkRules = z.output<typeof MarkRulesSchema>;
