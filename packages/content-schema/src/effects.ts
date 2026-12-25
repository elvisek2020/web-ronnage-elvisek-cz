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
  /** `out` = away from the middle, `in` = gathers into it, `front` = to where the look faces. */
  way: z.enum(['out', 'in', 'front']).default('out'),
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
  hit: Id.optional(),
  heal: Id.optional(),
  /** Every tick of poison or healing. */
  tick: Id.optional(),
  /** The effect begins on its bearer, and while it lasts. */
  gain: Id.optional(),
  aura: Id.optional(),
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
] as const;
export type FxMoment = (typeof FX_MOMENTS)[number];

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
  palettes: z.record(Id, FxPaletteSchema),
  looks: z.record(Id, FxLookSchema),
  families: z.record(z.enum(SKILL_VFX), FxSkillSchema),
  skills: z.record(SkillId, FxSkillSchema).default({}),
  moments: z.record(z.enum(FX_MOMENTS), Id),
});
export type EffectsVisuals = z.output<typeof EffectsVisualsSchema>;
