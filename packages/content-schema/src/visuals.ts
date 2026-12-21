/**
 * Client render mapping (M4.3, docs/milestones/M4.3.md §5.3): which shipped assets draw what.
 * `content/visuals/characters.yaml` (character animations, gear sockets, creatures, figure rules)
 * and `content/visuals/world.yaml` (terrain layers, water, props and structures) →
 * `ContentBundle.visuals`. Only the client reads it (baked into the build like the i18n catalog);
 * the server ignores it. Presentation numbers live here, not in balance.yaml (they never affect
 * game rules). Every asset/clip reference is checked by content-build against `assets.yaml`.
 */
import { z } from 'zod';
import { AssetId } from './appearance';
import { HexColor, NonNegative, Positive } from './common';
import { GROUND_TYPES, PROP_MODELS } from './maps';
import { MOB_MODELS } from './schemas';

/**
 * Logical clips of a player character. `attack_melee`/`attack_cast` follow the class
 * `appearance.attack_anim`; `idle_combat` is optional (falls back to `idle`).
 */
export const CHARACTER_CLIPS = [
  'idle',
  'walk',
  'run',
  'attack_melee',
  'attack_cast',
  'hit',
  'death',
] as const;
export type CharacterClip = (typeof CHARACTER_CLIPS)[number];

/** Logical clips of a creature (`run` falls back to `walk`, `hit` to none). */
export const CREATURE_CLIPS = ['idle', 'walk', 'run', 'attack', 'hit', 'death'] as const;
export type CreatureClip = (typeof CREATURE_CLIPS)[number];

/** Bones gear can hang from (bone names of the shared Quaternius humanoid skeleton). */
export const GEAR_SOCKETS = ['hand_r', 'hand_l', 'spine_03', 'Head'] as const;
export type GearSocket = (typeof GEAR_SOCKETS)[number];

const Vec3 = z.tuple([z.number(), z.number(), z.number()]);

/** A clip inside an `animations` (or creature `model`) asset. */
export const ClipRefSchema = z.strictObject({ asset: AssetId, clip: z.string().min(1) });
export type ClipRef = z.output<typeof ClipRefSchema>;

/** How a weapon/shield asset sits on its socket bone (local to the bone, metres/degrees). */
export const GearMountSchema = z.strictObject({
  socket: z.enum(GEAR_SOCKETS),
  position: Vec3.default([0, 0, 0]),
  rotation_deg: Vec3.default([0, 0, 0]),
  scale: Positive.default(1),
});
export type GearMount = z.output<typeof GearMountSchema>;

/**
 * A creature model for one `MOB_MODELS` id. Without `asset` the procedural model of the client
 * draws the creature (also the fallback while loading and on load errors).
 */
export const CreatureVisualSchema = z.strictObject({
  asset: AssetId.optional(),
  /**
   * With `asset` (required then, content-build): height of the model at mob scale 1 (m); the GLB
   * is scaled to it and nameplate and picking use it. Procedural models keep their own size.
   */
  height_m: Positive.optional(),
  /** With `asset` (required then): picking / selection ring radius at mob scale 1 (m). */
  radius_m: Positive.optional(),
  /** Extra rotation so the model faces +Z (degrees around +Y). */
  yaw_deg: z.number().default(0),
  /** Multiply the mob's content colour into the GLB materials (procedural models always tint). */
  tint: z.boolean().default(false),
  /** Logical clip -> clip name inside `asset` (required: idle, walk, attack, death). */
  clips: z.partialRecord(z.enum(CREATURE_CLIPS), z.string().min(1)).optional(),
});
export type CreatureVisual = z.output<typeof CreatureVisualSchema>;

/** Presentation tuning of animated figures (players and creatures). */
export const FigureRulesSchema = z.strictObject({
  /** Interpolated ground speed above which `walk` turns into `run` (m/s). */
  run_speed_mps: Positive,
  /** Below this ground speed a figure counts as standing (m/s). */
  idle_speed_mps: NonNegative,
  /** Crossfade between base loops and back from one-shots (s). */
  crossfade_s: NonNegative,
  /** An attack clip is sped up to fit 1 / attack speed, at most by this factor. */
  attack_max_speedup: z.number().min(1),
  /** Height of the character model's head top (m): nameplate, picking, preview framing. */
  character_height_m: Positive,
});
export type FigureRules = z.output<typeof FigureRulesSchema>;

export const CharacterVisualsSchema = z.strictObject({
  /** Logical clip -> clip in an `animations` asset (all on the shared humanoid skeleton). */
  animations: z.strictObject(
    Object.fromEntries(CHARACTER_CLIPS.map((clip) => [clip, ClipRefSchema])) as Record<
      CharacterClip,
      typeof ClipRefSchema
    >,
  ),
  /** Gear asset id (class weapon/offhand) -> mount. */
  gear: z.record(AssetId, GearMountSchema),
  /** Every `MOB_MODELS` id needs an entry (content-build). */
  creatures: z.partialRecord(z.enum(MOB_MODELS), CreatureVisualSchema),
  rules: FigureRulesSchema,
});
export type CharacterVisuals = z.output<typeof CharacterVisualsSchema>;

/**
 * How a map prop model is drawn from assets (docs/milestones/M4.3.md §8.3). Every prop picks one
 * of `variants` by a deterministic hash of its index and scales it by `fit` to the prop size.
 * `house` and `bridge` stay procedural boxes sized from the map, skinned with `textures` (keys
 * `wall`, `timber`, `roof`, `base`, `planks`); `wall` repeats its variant every
 * `segment_length_m` along the prop; `decor` models are placed deterministically on or around the
 * prop (house: door, windows, chimney; stall: barrels, crates). Models without an entry keep their
 * procedural look (also the fallback while loading, on load errors and on the `low` preset).
 */
export const PropVisualSchema = z.strictObject({
  variants: z.array(AssetId).min(1).optional(),
  textures: z.record(z.string().regex(/^[a-z]+$/), AssetId).optional(),
  decor: z.array(AssetId).min(1).optional(),
  /** `height`: uniform scale to the prop height; `footprint`: uniform to fit width/depth; `stretch`: per axis. */
  fit: z.enum(['height', 'footprint', 'stretch']).default('height'),
  /** `wall` only: length of one repeated segment along the prop (m). */
  segment_length_m: Positive.optional(),
  /** Colour multiplied into the asset materials (recolour Kenney stone to the town palette). */
  tint: HexColor.optional(),
});
export type PropVisual = z.output<typeof PropVisualSchema>;

export const WorldVisualsSchema = z.strictObject({
  terrain: z.strictObject({
    /** World metres per texture repeat (world-space UVs). */
    tile_m: Positive,
    /** Ground type -> texture (every `GROUND_TYPES` entry, content-build checks). */
    layers: z.partialRecord(z.enum(GROUND_TYPES), AssetId),
    /** Texture of the meadow beyond the zone edge. */
    outer: AssetId,
  }),
  water: z.strictObject({
    texture: AssetId,
    /** Texture scroll speed on presets with animated water (m/s). */
    flow_mps: NonNegative,
    /** Surface colour mixed over the texture. */
    color: HexColor,
    opacity: z.number().min(0).max(1),
  }),
  props: z.partialRecord(z.enum(PROP_MODELS), PropVisualSchema),
});
export type WorldVisuals = z.output<typeof WorldVisualsSchema>;

export const VisualsSchema = z.strictObject({
  characters: CharacterVisualsSchema,
  world: WorldVisualsSchema,
});
export type Visuals = z.output<typeof VisualsSchema>;
