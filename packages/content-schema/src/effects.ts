/**
 * Looks of the actions (docs/modules/client-effects.md): `content/visuals/effects.yaml` → `ContentBundle.visuals.effects`.
 * A look is a short list of layers (marks on the ground, motes, ribbons, a flash of light); skills, blows and moments
 * name the looks they play. Client only, the server never reads it: nothing here is a rule of the game.
 */
import { z } from 'zod';
import { HexColor, SkillId } from './common';
import { SKILL_VFX } from './skills';

const Id = z.string().regex(/^[a-z][a-z0-9_]*(\.[a-z0-9_]+)?$/);
const Metres = z.number().min(0).max(60);
const Seconds = z.number().min(0).max(12);
/** From–to: a random value between both, or the value at birth and at the end. */
const Range = z.tuple([z.number(), z.number()]);
const Lifetime = z.tuple([z.number().positive().max(12), z.number().positive().max(12)]);

/** Drawings of the ground shader (`render/fx/marks.ts`). */
export const FX_MARKS = [
  'flash',
  'runes',
  'plates',
  'wave',
  'cracks',
  'frost',
  'web',
  'swirl',
] as const;
/** Drawings of the mote shader (`render/fx/motes.ts`). */
export const FX_MOTES = [
  'glow',
  'spark',
  'rune',
  'smoke',
  'chip',
  'leaf',
  'glint',
  'shell',
  /** K1: a bun or a loaf. */
  'bread',
] as const;
/** Shapes of the ribbon shader (`render/fx/ribbons.ts`). */
export const FX_RIBBONS = ['slash', 'bolt', 'helix', 'pillar'] as const;

const Layer = {
  /** `light` = the bright colour of the palette, `deep` = its saturated one, `matter` = dust and stone (lit by the day). */
  tint: z.enum(['light', 'deep', 'matter']).default('light'),
  strength: z.number().positive().max(6).default(1),
  /** How much it covers what is behind it: 0 = pure light, which bright grass swallows; 1 = paint. */
  solid: z.number().min(0).max(1).default(0.35),
  delay_s: Seconds.default(0),
  /** Not on `low`. */
  rich: z.boolean().default(false),
  /** In a look that lasts (a cast, a channel, an effect): again after this time. */
  every_s: z.number().min(0.03).max(12).optional(),
};

export const FxMarkLayerSchema = z.strictObject({
  as: z.literal('mark'),
  draw: z.enum(FX_MARKS),
  ...Layer,
  radius_m: Metres,
  /** Stays this long, `out_s` of it fading. In a look that lasts a layer with `hold` stays as long as it. */
  life_s: Seconds.default(1),
  out_s: Seconds.default(0.4),
  /** Writes itself in this time; `cast` = in the time of the cast. */
  write_s: z.union([Seconds, z.literal('cast')]).default(0),
  hold: z.boolean().default(false),
  spin_dps: z.number().min(-720).max(720).default(0),
});

export const FxMotesLayerSchema = z.strictObject({
  as: z.literal('motes'),
  draw: z.enum(FX_MOTES),
  ...Layer,
  count: z.int().min(1).max(64),
  /**
   * `out` = away from the middle, `in` = gathers into it, `front` = to where the look faces, `along` = born all along a line
   * in front of it (`spread_m` = from and to), `across` = thrown to the other body of a look that flies, in the bow `gravity` makes of it (K1).
   */
  way: z.enum(['out', 'in', 'front', 'along', 'across']).default('out'),
  /** `along`: this far to both sides (m), and how fast it runs down the line (m/s, 0 = everywhere at once). */
  aside_m: Metres.default(0),
  along_mps: z.number().min(0).max(200).default(0),
  /** Where the middle is: the ground, the body, over the head, the hand. */
  from: z.enum(['ground', 'body', 'head', 'hand']).default('body'),
  /** Born this far from the middle. */
  spread_m: Range.default([0, 0.2]),
  speed_mps: Range.default([0, 0]),
  up_mps: Range.default([0, 0]),
  gravity: z.number().min(-20).max(30).default(0),
  drag: z.number().min(0).max(20).default(0),
  /** Turns round the middle (degrees a second). */
  swirl_dps: z.number().min(-1080).max(1080).default(0),
  size_m: z.tuple([z.number().min(0).max(6), z.number().min(0).max(6)]),
  life_s: Lifetime,
  /** Goes along with the body. */
  follow: z.boolean().default(false),
});

export const FxRibbonLayerSchema = z.strictObject({
  as: z.literal('ribbon'),
  draw: z.enum(FX_RIBBONS),
  ...Layer,
  radius_m: Metres.default(1),
  width_m: Metres.default(0.3),
  height_m: Metres.default(1),
  sweep_deg: z.number().min(-1440).max(1440).default(120),
  tilt_deg: z.number().min(-90).max(90).default(0),
  /** Side by side (claws) or around (a braid). */
  count: z.int().min(1).max(4).default(1),
  life_s: Seconds.default(0.3),
  hold: z.boolean().default(false),
  out_s: Seconds.default(0.3),
  /** Goes along with the body. */
  follow: z.boolean().default(false),
});

/** A real light, borrowed from the lamps of the night (`render/atmosphere/night-lights.ts`), never on `low`. */
export const FxLightLayerSchema = z.strictObject({
  as: z.literal('light'),
  tint: z.enum(['light', 'deep']).default('deep'),
  intensity: z.number().positive().max(60),
  height_m: Metres.default(1),
  life_s: z.number().positive().max(6),
  delay_s: Seconds.default(0),
});

export const FxLayerSchema = z.discriminatedUnion('as', [
  FxMarkLayerSchema,
  FxMotesLayerSchema,
  FxRibbonLayerSchema,
  FxLightLayerSchema,
]);
export type FxLayer = z.output<typeof FxLayerSchema>;
export type FxMarkLayer = z.output<typeof FxMarkLayerSchema>;
export type FxMotesLayer = z.output<typeof FxMotesLayerSchema>;
export type FxRibbonLayer = z.output<typeof FxRibbonLayerSchema>;

export const FxPaletteSchema = z.strictObject({
  light: HexColor,
  deep: HexColor,
  matter: HexColor,
});

export const FxLookSchema = z.strictObject({
  palette: Id,
  layers: z.array(FxLayerSchema).min(1).max(8),
});
export type FxLook = z.output<typeof FxLookSchema>;

/** What a skill plays; every part is optional, a missing one comes from the family (`vfx`) of the skill. */
export const FxSkillSchema = z.strictObject({
  /** Lasts while it is cast. */
  cast: Id.optional(),
  /** At the one who uses it, the moment it works. */
  release: Id.optional(),
  /** On the way to the target. */
  fly: Id.optional(),
  /** R2.2: from the one it hit to the next one (`damage.jump`), in the order of the blows. */
  hop: Id.optional(),
  hit: Id.optional(),
  heal: Id.optional(),
  /** Every tick of poison or healing. */
  tick: Id.optional(),
  /**
   * The effect begins on its bearer, and while it lasts. A wound or a slowness begins with the blow that made it (`hit`); R2.2: one whose
   * skill strikes nobody names a `gain` of its own.
   */
  gain: Id.optional(),
  aura: Id.optional(),
  /**
   * R2.1: at the place of its mark on the ground (faces along it), the moment it strikes: a warning is over, a trap snaps. R2.2: a cast of
   * a creature without a mark that nobody broke: at the caster.
   */
  land: Id.optional(),
});
export type FxSkill = z.output<typeof FxSkillSchema>;

/** Moments the client plays by name; the file has to give a look to each. */
export const FX_MOMENTS = [
  'strike',
  'claws',
  'bolt',
  'bolt_hit',
  'hit',
  'crit',
  'rooted',
  'burn',
  'using',
  'level_up',
  'quest_done',
  'quest_done_second',
  'quest_accepted',
  'quest_step',
  'quest_count',
  'travel',
  'travel_stone',
  'arrive',
  'awaken',
  'drop',
  'pickup',
  'picked',
  'chest_open',
  'mob_death',
  'player_death',
  'revive',
  'raider_comes',
  'absorbed',
  'foe_bolt',
  'foe_bolt_hit',
  'smoke_out',
  'blink_out',
  'blink_in',
  /** R2.4: somebody rises out of a fire, burns higher in his next phase, and is gone: one spark is left. */
  'flame_rise',
  'flame_phase',
  'flame_out',
] as const;
export type FxNamedMoment = (typeof FX_MOMENTS)[number];
/** What plays at a place: a moment by name, or a skill whose mark strikes there (its `land`). */
export type FxMoment = FxNamedMoment | `skill.${string}`;

const FxGroundColors = z.strictObject({
  /** The area, and its edge and the front of the filling. */
  fill: HexColor,
  edge: HexColor,
});

/**
 * R2.1 (docs/milestones/R2.md §6): marks on the ground: announced attacks, traps, burning patches. Shape and time come from the
 * server, only their look is here; it is the same on every quality.
 */
export const FxGroundSchema = z.strictObject({
  /** Hits players. */
  enemy: FxGroundColors,
  /** Laid by a player whose class nobody knows; else the fill is the colour of the class. */
  player: FxGroundColors,
  /** Burning ground that hurts players: `crust` = the dark between the glow. */
  patch: FxGroundColors.extend({ crust: HexColor }),
  /** The safe place inside a ring that hits players. */
  safe: FxGroundColors,
  /** A class whose colour is this near to the one of the enemies (degrees of hue) lays its marks in `player`. */
  apart_deg: z.number().min(0).max(180),
  /** How much the ground is covered (0-1): where it is not filled yet, where it is, at the edge. */
  open: z.number().min(0).max(1),
  filled: z.number().min(0).max(1),
  edge: z.number().min(0).max(1),
  edge_m: z.number().positive().max(1),
  /** One dark and one bright stripe together (m), and how fast they move outwards. */
  stripe_m: z.number().positive().max(5),
  stripe_mps: z.number().min(0).max(5),
  /** A trap that is not armed yet, against 1 (0-1); one that is breathes this often (s). */
  unarmed: z.number().min(0).max(1),
  pulse_s: z.number().positive().max(10),
  /** Comes and goes in this time (s). */
  fade_s: z.number().min(0).max(1),
  /** What has struck glows for this long (s), what was broken falls apart in this time. Neither has an edge: it is over. */
  after_s: z.number().min(0).max(3),
  broken_s: z.number().min(0).max(3),
  /** The edge beats this often (s) while the own character stands inside, and is this wide then (m). */
  danger_s: z.number().min(0.35).max(3),
  danger_m: z.number().positive().max(2),
  /** Width of the band that shows the safe place (m). */
  safe_m: z.number().min(0).max(3),
  /** R2.4: the column of light over the one safe place of a fight of its own: how high (m) and how strong (0-1). Absent = none. */
  safe_column: z.strictObject({ height_m: Metres, strength: z.number().min(0).max(2) }).optional(),
  /** Light of its colours in the night, against 1 by day: the exposure of the night brightens everything (0-1). */
  night: z.number().min(0).max(1),
  /** The mark lies on the ground at points this far apart (m), and so high over it. */
  net_m: z.number().min(0.25).max(2),
  lift_m: z.number().min(0).max(0.5),
});
export type FxGround = z.output<typeof FxGroundSchema>;

export const EffectsVisualsSchema = z.strictObject({
  /** Places in the three pools: what plays beyond them takes the place of the oldest. */
  pool: z.strictObject({
    motes: z.int().min(64).max(4096),
    marks: z.int().min(8).max(128),
    ribbons: z.int().min(8).max(128),
  }),
  /** Share of the motes on `low` and with reduced motion. */
  few_motes: z.number().min(0).max(1),
  /** Of a flying look: never longer than `max_s`, the numbers do not wait for it. */
  flight: z.strictObject({
    speed_mps: z.number().positive(),
    max_s: z.number().positive().max(0.5),
    /** A blow at hand lands so long after its swing began (s). */
    contact_s: z.number().min(0).max(0.5),
  }),
  /** Without it marks on the ground are not drawn. */
  ground: FxGroundSchema.optional(),
  /** R2.1: signs of a fight that are no light: without it none of them is shown. */
  signs: z
    .strictObject({
      /** Who casts nearer than this has the bar of the cast under the name (m). */
      cast_plate_m: Metres,
      /** The word „Uhni!“ comes this often for one character, afterwards only the edge of the mark beats. */
      dodge_words: z.int().min(0).max(50),
    })
    .optional(),
  palettes: z.record(Id, FxPaletteSchema),
  looks: z.record(Id, FxLookSchema),
  families: z.record(z.enum(SKILL_VFX), FxSkillSchema),
  skills: z.record(SkillId, FxSkillSchema).default({}),
  moments: z.record(z.enum(FX_MOMENTS), Id),
  /** D2: what the companion throws, on its way and where it lands; absent = it is not seen. */
  pebble: z.strictObject({ fly: Id, hit: Id }).optional(),
  /** K1: something to eat for his friend, and how it looks when it is caught. */
  food: z
    .strictObject({
      bun: z.strictObject({ fly: Id, hit: Id }),
      loaf: z.strictObject({ fly: Id, hit: Id }),
    })
    .optional(),
});
export type EffectsVisuals = z.output<typeof EffectsVisualsSchema>;
