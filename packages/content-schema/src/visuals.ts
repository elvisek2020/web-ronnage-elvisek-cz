/**
 * Client render mapping (M4.3, docs/milestones/M4.3.md §5.3): which shipped assets draw what.
 * `content/visuals/characters.yaml` (character animations, gear sockets, creatures, figure rules)
 * and `content/visuals/world.yaml` (terrain layers, water, props and structures), since M4.3.1
 * `content/visuals/environment.yaml` (lights, sky, fog colour, terrain/water detail, ground cover)
 * → `ContentBundle.visuals`. Only the client reads it (baked into the build like the i18n catalog);
 * the server ignores it. Presentation numbers live here, not in balance.yaml (they never affect
 * game rules). Every asset/clip reference is checked by content-build against `assets.yaml`.
 */
import { z } from 'zod';
import { AppearanceId, AssetId } from './appearance';
import { ClassId, HexColor, NonNegative, Positive, Probability, SkillId, Vec2 } from './common';
import { AtmosphereSchema } from './atmosphere';
import { GROUND_TYPES, PROP_MODELS } from './maps';
import { NPC_IDLES, NpcLookSchema } from './npcs';
import { MOB_MODELS } from './schemas';
import { EffectsVisualsSchema } from './effects';
import { FigureVisualsSchema } from './figure';
import { WardrobeSchema } from './wardrobe';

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

/**
 * M6: optional clips of NPCs. A missing one falls back to `idle` (loops) or plays nothing
 * (gestures): `npc_talk`, `npc_fold_arms` and `npc_lantern` are loops, `npc_interact` and `npc_yes`
 * one-shots.
 */
export const NPC_CLIPS = [
  'npc_talk',
  'npc_fold_arms',
  'npc_lantern',
  'npc_interact',
  'npc_yes',
] as const;
export type NpcClip = (typeof NPC_CLIPS)[number];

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

/**
 * M6.5: a piece on a cord stands upright whatever the hand does: turned by `yaw_deg` about the figure's own up
 * axis, its lower end `out_deg` away from the body. `rotation_deg` of the mount is then only its rest pose.
 */
export const GearHangSchema = z.strictObject({
  yaw_deg: z.number().min(-180).max(180),
  out_deg: z.number().min(-45).max(45),
});
export type GearHang = z.output<typeof GearHangSchema>;

/** How a weapon/shield asset sits on its socket bone (local to the bone, metres/degrees). */
export const GearMountSchema = z.strictObject({
  socket: z.enum(GEAR_SOCKETS),
  position: Vec3.default([0, 0, 0]),
  rotation_deg: Vec3.default([0, 0, 0]),
  scale: Positive.default(1),
  /** M6.5: the atlas a model without a picture of its own is drawn with (alpha = surface, as for armour). */
  texture: AssetId.optional(),
  /** M6.5: the piece hangs on a cord. */
  hang: GearHangSchema.optional(),
  /** M6.5: what differs in the hand of another body (option id of the appearance slot `body`). */
  by_body: z
    .record(
      AppearanceId,
      z.strictObject({
        position: Vec3.optional(),
        rotation_deg: Vec3.optional(),
        hang: GearHangSchema.optional(),
      }),
    )
    .optional(),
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

/** A direction in the space of the model: x = to its left, y = up, z = ahead. The length does not matter. */
const Aim = z
  .tuple([z.number().min(-1).max(1), z.number().min(-1).max(1), z.number().min(-1).max(1)])
  .refine((aim) => aim.some((part) => part !== 0), 'a direction must point somewhere');

/** An arm of a seated figure: where the wrist comes to rest and how. */
export const SeatedArmSchema = z.strictObject({
  /** The wrist against the knee of its side (m). */
  wrist: z.tuple([z.number().min(-1).max(1), z.number().min(-1).max(1), z.number().min(-1).max(1)]),
  /** Where the elbow points. */
  elbow: Aim,
  /** Where the fingers point and what the palm faces. */
  fingers: Aim,
  palm: Aim,
  /** Where the long side of a weapon or staff in this hand points; the wrist turns for it. */
  held: Aim.optional(),
});
export type SeatedArm = z.output<typeof SeatedArmSchema>;

/**
 * How somebody sits on the ground, in directions of the limbs, so it fits both bodies (kolo 2 of 26. 12.: „ať má třeba
 * sedne přes kolena“). The client turns the bones of the shared skeleton to them (`figures/sit-pose.ts`).
 */
export const SitPoseSchema = z.strictObject({
  /** Height of the hip joints above the ground (m): the seat rests on it. */
  hip_m: z.number().min(0.05).max(1),
  /** The head comes down by this much (m): nameplate, picking, the figure of quality `low`. */
  drop_m: z.number().min(0).max(1.5),
  /** The pelvis leans (deg; positive = forward) and the spine takes this much of it back. */
  lean_deg: z.number().min(-45).max(45).default(0),
  back_deg: z.number().min(-45).max(45).default(0),
  legs: z.strictObject({
    thigh_l: Aim,
    calf_l: Aim,
    foot_l: Aim,
    thigh_r: Aim,
    calf_r: Aim,
    foot_r: Aim,
  }),
  /** Absent = the arms stay with the running clip. */
  arms: z.strictObject({ l: SeatedArmSchema, r: SeatedArmSchema }).optional(),
});
export type SitPose = z.output<typeof SitPoseSchema>;

/** `cross_legged` and `kneeling` = resting; `stretched` = legs out ahead (M4.8), for whoever sits on something that moves. */
export const SIT_POSES = ['cross_legged', 'kneeling', 'stretched'] as const;
export type SitPoseName = (typeof SIT_POSES)[number];

export const SittingSchema = z.strictObject({
  /** Sitting down and getting up (s). */
  down_s: z.number().min(0).max(2),
  up_s: z.number().min(0).max(2),
  /** Breath of somebody at rest: turn of the chest (deg) and length (s). */
  breath_deg: z.number().min(0).max(10),
  breath_s: z.number().min(1).max(20),
  /** On a slope the seat leans with the ground up to this much (deg), the back stays nearly upright. */
  slope_max_deg: z.number().min(0).max(45),
  poses: z.record(z.enum(SIT_POSES), SitPoseSchema),
  /** How a class rests; the others `cross_legged`. */
  classes: z.record(ClassId, z.enum(SIT_POSES)).default({}),
});
export type Sitting = z.output<typeof SittingSchema>;

const Turn = z.tuple([
  z.number().min(-1).max(1),
  z.number().min(-1).max(1),
  z.number().min(-1).max(1),
  z.number().min(-1).max(1),
]);

/** M6.5: the right arm of a figure that shows its weapon: local rotation (x, y, z, w) of three bones. */
export const ReadyPoseSchema = z.strictObject({ upperarm_r: Turn, lowerarm_r: Turn, hand_r: Turn });
export type ReadyPose = z.output<typeof ReadyPoseSchema>;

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
  /**
   * M4.5: ground speed at which the `run` loop plays at time scale 1 (m/s). Faster figures play
   * it proportionally faster (running at 7 m/s with 5 here = 1.4x), clamped by the client.
   * Absent = always time scale 1 (pre-M4.5).
   */
  run_clip_speed_mps: Positive.optional(),
  /**
   * M4.3.1 (docs/milestones/M4.3.1.md §6.3): how strongly the `outfit_color` tint replaces the
   * cloth colour (0 = untinted texture, 1 = full tint). Applied only where the outfit mesh's
   * `_TINT_MASK` vertex attribute is 1 (whole outfit without the attribute). Absent = the M4.3
   * plain multiply.
   */
  outfit_tint_strength: Probability.optional(),
  /** How somebody sits on the ground (no animation set has it). Absent = nobody shows it, the figure stands. */
  sitting: SittingSchema.optional(),
  /** Not read any more: whoever is shown to the player has a stance of its own (client, `figures/stances.ts`). Stays for the format. */
  ready_pose: z.record(z.string(), ReadyPoseSchema).optional(),
});
export type FigureRules = z.output<typeof FigureRulesSchema>;

/**
 * R2.2 (docs/milestones/R2.md §14.3): what a creature that is a person plays beyond the clips of the players. Every clip is optional: a
 * missing one, or a file that does not load, leaves the clip of its class.
 */
export const PeopleVisualsSchema = z.strictObject({
  /** Gear asset in the right hand → its blow, for what a player's swing does not fit. */
  attacks: z.record(AssetId, ClipRefSchema).default({}),
  /** It goes into this pose while it casts and stays there. */
  cast: ClipRefSchema.optional(),
  /** `cast` = another pose for this skill, `strike` = the moment it works, instead of the plain blow. */
  skills: z
    .record(
      SkillId,
      z.strictObject({ cast: ClipRefSchema.optional(), strike: ClipRefSchema.optional() }),
    )
    .default({}),
  /** `defeat: flee`: tears the scarf off, runs a few steps and is gone in smoke. Shorter than `balance.spawn.corpse_s`. */
  flight: z.strictObject({
    tear: ClipRefSchema.optional(),
    /** A loop. */
    run: ClipRefSchema.optional(),
    /** Stands and tears for this long (s), the scarf flies off at `scarf_s`. */
    tear_s: NonNegative,
    scarf_s: NonNegative,
    run_s: Positive,
    speed_mps: Positive,
    /** The smoke bursts so long before the end of the run (s), and the figure fades in it for that long. */
    smoke_s: NonNegative,
    /** The scarf that was left lies this long, `fade_s` of it fading (s). */
    scarf_lies_s: Positive,
    fade_s: Positive,
  }),
  /**
   * R2.4 `defeat: fade`: somebody made of a fire. Embers glow in him, he comes out of the fire from the feet up, and beaten he kneels
   * down and goes out the same way. `kneel_s` + `out_s` shorter than `balance.spawn.corpse_s`.
   */
  fade: z
    .strictObject({
      /** The pose he goes down into and stays in; absent = he only goes out. */
      kneel: ClipRefSchema.optional(),
      /** So long on his knees before he begins to go out (s), and how long that takes. */
      kneel_s: NonNegative,
      out_s: Positive,
      /** Comes out of the fire in this time (s). */
      rise_s: Positive,
      /** The veins in his clothes when the fight begins and at its end, and the hem where he burns away. */
      vein: HexColor,
      vein_late: HexColor,
      hem: HexColor,
    })
    .optional(),
});
export type PeopleVisuals = z.output<typeof PeopleVisualsSchema>;

export const CharacterVisualsSchema = z.strictObject({
  /** Logical clip -> clip in an `animations` asset (all on the shared humanoid skeleton). */
  animations: z.strictObject({
    ...(Object.fromEntries(CHARACTER_CLIPS.map((clip) => [clip, ClipRefSchema])) as Record<
      CharacterClip,
      typeof ClipRefSchema
    >),
    ...(Object.fromEntries(NPC_CLIPS.map((clip) => [clip, ClipRefSchema.optional()])) as Record<
      NpcClip,
      z.ZodOptional<typeof ClipRefSchema>
    >),
  }),
  /** Gear asset id (class weapon/offhand) -> mount. */
  gear: z.record(AssetId, GearMountSchema),
  /** Every `MOB_MODELS` id needs an entry (content-build). */
  creatures: z.partialRecord(z.enum(MOB_MODELS), CreatureVisualSchema),
  rules: FigureRulesSchema,
  /**
   * M4.3.1 (§6.2): per-class replacements of logical clips (e.g. a shield idle for the warden, a
   * staff idle for the rune mage). Class id -> clip -> clip ref; checked like `animations`.
   */
  animation_overrides: z
    .record(ClassId, z.partialRecord(z.enum(CHARACTER_CLIPS), ClipRefSchema))
    .optional(),
  /** R2.2: absent = creatures that are people have the clips of their class, and nobody flees. */
  people: PeopleVisualsSchema.optional(),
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
 *
 * M4.3.1 (docs/milestones/M4.3.1.md §5): `wall`/`gate` with `textures` (`wall`, `cap`, gate also
 * `roof`) are drawn as textured procedural masonry (+ `battlements`) instead of repeating
 * `variants`; `well` has `variants` (assembled well) + `decor` (bucket); house `decor` may list a
 * 4th entry (wall lantern beside the door), gate `decor` = [portcullis, banner], stall `decor` may
 * list produce crates/barrels after [barrel, crate]; trees may have `far_variants`.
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
  /**
   * M4.3.1 (§5.2): simplified far versions of `variants` (same length and order, `kind: model`).
   * Instances farther than the quality preset's `treeLodDistanceM` from the camera draw these.
   */
  far_variants: z.array(AssetId).min(1).optional(),
  /**
   * M4.3.1 (§5.3): crenellations on top of a textured `wall`/`gate` (merlon width, height and
   * gap along the wall, metres).
   */
  battlements: z
    .strictObject({ merlon_m: Positive, height_m: Positive, gap_m: Positive })
    .optional(),
});
export type PropVisual = z.output<typeof PropVisualSchema>;

/**
 * M6.3 (docs/milestones/M6.3.md §7): how the camera wakes at a waystone after a trip, a respawn or the
 * entry into the game there. Once and without a movement; from then on the player steers it.
 */
export const ArrivalViewSchema = z.strictObject({
  /** Direction the camera looks: 0 = south, 90 = east, 180 = north, 270 = west (as `vista.yaw_deg`). */
  look_deg: z.number().min(0).max(360),
  /** Angle above the horizon. */
  tilt_deg: z.number().min(10).max(60),
  distance_m: z.number().min(10).max(40),
  /** Everybody who appears this near to the stone gets the view (ring of the trips, respawn point). */
  radius_m: Positive,
});
export type ArrivalView = z.output<typeof ArrivalViewSchema>;

/**
 * M6.3: a townsman without a name: stands at a stall or talks to a neighbour. Only a picture of the
 * client, never in the state: no plate, no click, no dialogue (those are `content/npcs`).
 */
export const TownsfolkSchema = z.strictObject({
  id: z.string().regex(/^[a-z0-9]+(?:_[a-z0-9]+)*$/, 'must be snake_case'),
  x: z.number(),
  z: z.number(),
  /** Point the person looks at. */
  face: Vec2,
  look: NpcLookSchema,
  idle: z.enum(NPC_IDLES).default('stand'),
  /** Another townsman this one talks to: they take turns. */
  talks_to: z.string().optional(),
});
export type Townsfolk = z.output<typeof TownsfolkSchema>;

/** The volcano around Popelný kotel (client only, docs/modules/client-render-world.md „Sopka“). */
export const VolcanoVisualsSchema = z.strictObject({
  /** Colours of the closed face: rock, burnt patches under the crest, old lava. */
  rock: z.strictObject({ basalt: HexColor, scoria: HexColor, stream: HexColor }),
  /** Fire that shows through the rock where nobody can stand. */
  vein: z.strictObject({ color: HexColor, glow: NonNegative }),
  /** One breath of the sleeping mountain: veins, glow and smoke swell and sink together (s). */
  breath_s: Positive,
  smoke: z.strictObject({
    /** Clouds in the column, and how many of them on „Nízká“ and with „Šetřit baterii“. */
    puffs: z.int().min(4).max(64),
    puffs_cheap: z.int().min(4).max(64),
    /** Height of the column over the crest, and how far a strong wind bends its top (m). */
    height_m: Positive,
    lean_m: NonNegative,
    /** A cloud takes so long to the top (s). */
    rise_s: Positive,
    /** Width of a cloud at the bottom and at the top (m). */
    size_m: z.tuple([Positive, Positive]),
    opacity: z.number().min(0).max(1),
    /** Its colour against the haze of the hour, and the light from below: by day and by night. */
    color: HexColor,
    lit: HexColor,
    lit_day: NonNegative,
    lit_night: NonNegative,
  }),
  /** Light over the mouth, seen from afar: size (m), strength by day and by night. */
  glow: z.strictObject({ color: HexColor, size_m: Positive, day: NonNegative, night: NonNegative }),
  /** Flakes of ash around the camera, up to this far from the middle (m). */
  ash: z.strictObject({ flakes: z.int().min(0).max(600), radius_m: Positive }),
});
export type VolcanoVisuals = z.output<typeof VolcanoVisualsSchema>;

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
  /** M6.3, optional: waystone id -> view after an arrival there; absent = the view stays. */
  arrivals: z.record(z.string(), ArrivalViewSchema).optional(),
  /** M6.3, optional: people without names, only drawn (`render/townsfolk.ts` says whom a preset shows). */
  townsfolk: z.array(TownsfolkSchema).max(16).optional(),
  /** Optional: absent = the crater without a mountain of its own colours, smoke and falling ash. */
  volcano: VolcanoVisualsSchema.optional(),
});
export type WorldVisuals = z.output<typeof WorldVisualsSchema>;

// --- M4.3.1: environment (docs/milestones/M4.3.1.md §4) ------------------------------------------

/** Renderer tone mapping operator (three: ACESFilmic, AgX, Neutral, none). */
export const TONE_MAPPINGS = ['aces', 'agx', 'neutral', 'none'] as const;
export type ToneMappingName = (typeof TONE_MAPPINGS)[number];

/**
 * Colour pipeline and lights of the world and the lobby preview. Intensities are three.js
 * physically based units (the renderer keeps `useLegacyLights` off since r155).
 */
export const LightingSchema = z.strictObject({
  tone_mapping: z.enum(TONE_MAPPINGS),
  /** `renderer.toneMappingExposure`. */
  exposure: Positive,
  sun: z.strictObject({
    color: HexColor,
    intensity: NonNegative,
    /** Angle above the horizon (degrees) and compass direction it shines from (0 = north, 90 = east). */
    elevation_deg: z.number().min(5).max(90),
    azimuth_deg: z.number().min(0).max(360),
  }),
  hemisphere: z.strictObject({ sky: HexColor, ground: HexColor, intensity: NonNegative }),
  /** Flat fill light; 0 disables it. */
  ambient: z.strictObject({ color: HexColor, intensity: NonNegative }),
  shadow: z.strictObject({
    /** `shadow.bias` (depth, negative pulls shadows towards the light). */
    bias: z.number().min(-0.01).max(0.01),
    /** `shadow.normalBias` (world units along the normal). */
    normal_bias: z.number().min(0).max(0.5),
    /** PCF soft radius (only `PCFShadowMap`; `PCFSoftShadowMap` ignores it). */
    radius: z.number().min(0).max(8),
    /** Half extent of the sun's shadow frustum around the camera focus (m). */
    extent_m: Positive,
  }),
});
export type Lighting = z.output<typeof LightingSchema>;

/** Gradient sky dome (quality `skyDome`; the flat `horizon` colour otherwise). */
export const SkySchema = z.strictObject({
  zenith: HexColor,
  horizon: HexColor,
  /** Colour below the horizon (hidden by the ground and fog; avoids a black rim). */
  ground: HexColor,
  /** Exponent of the zenith → horizon gradient (higher = thinner horizon band). */
  exponent: Positive,
  /** Glow around the sun direction. */
  sun_glow: HexColor,
  /** Angular size of the glow (0–1, larger = wider). */
  sun_glow_size: Probability,
});
export type Sky = z.output<typeof SkySchema>;

/** Terrain look beyond M4.3's one-scale splat (quality `terrainDetail`). */
export const TerrainDetailSchema = z.strictObject({
  /** Metres per texture repeat per ground type (others use `world.terrain.tile_m`). */
  layer_tile_m: z.partialRecord(z.enum(GROUND_TYPES), Positive),
  /** Second, larger sampling scale mixed in against visible repetition (m per repeat). */
  macro_tile_m: Positive,
  /** Share of the macro sample (0 = off). */
  macro_strength: Probability,
  /** World size of the noise that breaks up ground-type borders (m). */
  blend_noise_m: Positive,
  /** Border sharpness: 1 = the soft 1-cell blend of M4.3, higher = crisper, noisy edges. */
  blend_sharpness: z.number().min(1).max(16),
  /** Share of the flat palette hue mixed into each texture (M4.3 constant 0.35). */
  palette_mix: Probability,
  /** Smooth vertex normals instead of faceted flat shading. */
  smooth_normals: z.boolean(),
});
export type TerrainDetail = z.output<typeof TerrainDetailSchema>;

/** Shader water (quality `waterDetail`; the M4.3 scrolling texture otherwise). */
export const WaterDetailSchema = z.strictObject({
  shallow_color: HexColor,
  deep_color: HexColor,
  /** Opacity at the shore and in the middle of the stream. */
  shallow_opacity: Probability,
  deep_opacity: Probability,
  foam_color: HexColor,
  /** Width of the foam line along the shore (m). */
  foam_width_m: NonNegative,
  /** Size of one ripple cell (m) and how strongly ripples bend the lighting (0–1). */
  ripple_m: Positive,
  ripple_strength: Probability,
  /** Ford: colour and opacity of the thin surface over the shallow bed. */
  ford_color: HexColor,
  ford_opacity: Probability,
});
export type WaterDetail = z.output<typeof WaterDetailSchema>;

/** One kind of instanced ground cover on a ground type (grass tufts, flowers, pebbles). */
export const GroundCoverLayerSchema = z.strictObject({
  asset: AssetId,
  /** Instances per square metre at quality `groundCoverDensity` 1. */
  per_m2: NonNegative,
  /** Uniform scale range of an instance. */
  scale: z.tuple([Positive, Positive]),
  /** Colour multiplied into the model (optional). */
  tint: HexColor.optional(),
});
export type GroundCoverLayer = z.output<typeof GroundCoverLayerSchema>;

export const GroundCoverSchema = z.strictObject({
  /** Size of a cover cell (m): instances are generated per cell around the camera focus. */
  cell_m: Positive,
  /** Keep this far from props that block movement and from paths (m). */
  clearance_m: NonNegative,
  /** Ground type -> cover kinds growing there. */
  layers: z.partialRecord(z.enum(GROUND_TYPES), z.array(GroundCoverLayerSchema).min(1)),
});
export type GroundCover = z.output<typeof GroundCoverSchema>;

/** `content/visuals/environment.yaml` (M4.3.1): light, sky, fog colour, terrain/water detail, cover. */
export const EnvironmentVisualsSchema = z.strictObject({
  lighting: LightingSchema,
  sky: SkySchema,
  /** Fog colour (should match the sky horizon); distances come from the quality preset. */
  fog: z.strictObject({ color: HexColor }),
  terrain_detail: TerrainDetailSchema,
  water_detail: WaterDetailSchema,
  ground_cover: GroundCoverSchema,
});
export type EnvironmentVisuals = z.output<typeof EnvironmentVisualsSchema>;

export const VisualsSchema = z.strictObject({
  characters: CharacterVisualsSchema,
  world: WorldVisualsSchema,
  /**
   * M4.3.1, optional so bundles and test fixtures without it stay valid: absent = the M4.3 look
   * (fixed lights in code, flat sky colour, one-scale terrain, scrolling water, no ground cover).
   */
  environment: EnvironmentVisualsSchema.optional(),
  /**
   * M6.2 (ADR 0041), optional like `environment`: day cycle, region moods, weather, height fog,
   * clouds and post-processing looks from content/visuals/atmosphere.yaml (atmosphere.ts).
   */
  atmosphere: AtmosphereSchema.optional(),
  /**
   * M6.5 (ADR 0084), optional like `environment`: the clothes of the players from content/visuals/wardrobe.yaml.
   * Absent, or without the class of a character = the outfit of its class.
   */
  wardrobe: WardrobeSchema.optional(),
  /** Looks of the actions from content/visuals/effects.yaml, optional like `environment`: absent = none is drawn. */
  effects: EffectsVisualsSchema.optional(),
  /** Build of the two bodies from content/visuals/figure.yaml, optional like `environment`: absent = as the files are. */
  figure: FigureVisualsSchema.optional(),
});
export type Visuals = z.output<typeof VisualsSchema>;
