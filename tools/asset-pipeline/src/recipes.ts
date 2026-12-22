/**
 * Recipe format (tools/asset-pipeline/recipes/*.yaml): which pack files become which shipped file
 * and how (docs/assets.md). `packs.yaml` describes the downloaded packs, `assets.yaml` the shipped
 * files keyed by their asset id (a contract: appearance, classes and visuals reference them).
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  ASSET_KINDS,
  ASSET_LICENSES,
  ASSET_LOAD_GROUPS,
  AssetId,
  AssetPackId,
  MESH_ROLES,
  ShippedAssetPath,
} from '@ronnage/content-schema';
import { parse } from 'yaml';
import { z } from 'zod';

const Hex = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const Vec3 = z.tuple([z.number(), z.number(), z.number()]);
const Regex = z.string().min(1);

export const PackRecipeSchema = z.strictObject({
  title: z.string().min(1),
  author: z.string().min(1),
  url: z.url(),
  license: z.enum(ASSET_LICENSES),
  license_quote: z.string().min(1).max(300),
  downloaded: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  /** Evidence file stem in assets/vendor/_evidence/ (and content/licenses/). */
  evidence: z.string().regex(/^[a-z0-9]+(?:[-_.][a-z0-9]+)*$/),
  /** Archive or folder relative to assets/vendor/. */
  vendor: z.string().min(1),
});
export type PackRecipe = z.output<typeof PackRecipeSchema>;

/** Texture handling inside a model: longest edge, optional greyscale for tinting. */
const TextureOptions = z.strictObject({
  px: z.number().int().min(16).max(2048),
  quality: z.number().int().min(1).max(100).default(82),
  desaturate: z.boolean().default(false),
  /** With desaturate: mean luminance (0–255) after rescaling. */
  target_mean: z.number().min(1).max(255).optional(),
  lossless: z.boolean().default(false),
  /** Seamless tile: wrap-around resize (terrain and masonry textures, M4.3.1). */
  tileable: z.boolean().default(false),
  /** Colour grade: saturation factor (1 = unchanged). */
  saturation: z.number().min(0).max(2).optional(),
  /** Colour grade: mean colour of the result (sRGB hex). */
  mean_color: Hex.optional(),
});
export type TextureRecipe = z.output<typeof TextureOptions>;

/** Per axis: keep the source origin, or put it at the bounding box min/centre/max or a fraction. */
const OriginAxis = z.union([z.enum(['keep', 'min', 'center', 'max']), z.number().min(0).max(1)]);

const RoleRule = z.strictObject({ match: Regex, role: z.enum(MESH_ROLES) });

const BodyProcess = z.strictObject({
  type: z.literal('body'),
  source: z.string().min(1),
  /** Lighter skin variant replacing the body texture before neutralising it. */
  skin_texture: z.string().min(1),
  /** Body triangles touching a vertex dominated by these joints are kept (head and neck). */
  keep_joints: z.array(z.string().min(1)).min(1),
  skin: TextureOptions,
  eyes: TextureOptions,
  /** Eyebrows: texture dropped, this grey multiplies the hair tint. */
  eyebrow_grey: z.number().min(0).max(1),
  simplify: z.number().min(0.05).max(1).optional(),
});

const Range = z.tuple([z.number(), z.number()]);

/** M4.3.1 outfit tint mask (src/tint-mask.ts): HSV ranges of cloth texels. */
const TintMaskOptions = z.strictObject({
  cloth: z
    .array(
      z.strictObject({
        hue: Range,
        sat: Range.default([0, 1]),
        val: Range.default([0, 1]),
        /** Texels of this rule lifted so their mean luminance (0–255) becomes this (hue kept). */
        lift_mean: z.number().min(1).max(255).optional(),
        /** Only triangles whose bind-pose centroid height (m) lies in this range. */
        y: Range.optional(),
      }),
    )
    .min(1),
});

const PartProcess = z.strictObject({
  type: z.literal('part'),
  source: z.string().min(1),
  /** Default role of every mesh node. */
  role: z.enum(MESH_ROLES),
  /** Node-name regex → role overrides (first match wins). */
  roles: z.array(RoleRule).default([]),
  /** Node-name regexes of meshes to drop. */
  exclude: z.array(Regex).default([]),
  texture: TextureOptions,
  simplify: z.number().min(0.05).max(1).optional(),
  /** Max error of `simplify` (fraction of the model extent). */
  simplify_error: z.number().positive().max(0.2).default(0.002),
  /** Merge skinned meshes per material and role (one draw call per material). */
  merge: z.boolean().default(true),
  /** `_TINT_MASK` vertex attribute on the `outfit` meshes (cloth = 1). */
  tint_mask: TintMaskOptions.optional(),
  /**
   * Meshes of the part with role `skin` lose their texture and get this sRGB grey (0–255), the
   * mean of the neutralised body skin, so the skin tint matches the head.
   */
  skin_grey: z.number().int().min(0).max(255).default(222),
  /**
   * Bare skin the part leaves visible, cut from the base body (e.g. hands under short sleeves);
   * kept with its own skin (the body's inverse bind matrices) on the part's joints, role `skin`.
   */
  body_skin: z
    .strictObject({
      /** Pack of the body (another pack than the part's). */
      pack: AssetPackId,
      source: z.string().min(1),
      skin_texture: z.string().min(1),
      keep_joints: z.array(z.string().min(1)).min(1),
      /** Keep only triangles whose vertices all lie at or above this height (bind pose, m). */
      min_y: z.number().optional(),
      /** Move the piece inwards along its normals (m) so tight clothing stays on top. */
      inset_m: z.number().min(0).max(0.05).default(0),
      skin: TextureOptions,
    })
    .optional(),
});

const AnimationsProcess = z.strictObject({
  type: z.literal('animations'),
  source: z.string().min(1),
  clips: z.array(z.string().min(1)).min(1),
  /**
   * Joints whose rest rotation differs between the animation skeleton and the character bodies:
   * their channels are kept even when they only hold the rest pose (the mixer would otherwise
   * fall back to the body's different rest rotation).
   */
  keep_rest_channels: z.array(z.string().min(1)).default([]),
  /** Joints whose translation tracks are kept (others use the body's rest pose). */
  translation_joints: z.array(z.string().min(1)).default(['root', 'pelvis']),
  /** Resample tolerance (gltf-transform). */
  tolerance: z.number().positive().default(0.0005),
});

const OriginSchema = z.strictObject({ x: OriginAxis, y: OriginAxis, z: OriginAxis });

const StaticProcess = z.strictObject({
  type: z.literal('static'),
  source: z.string().min(1),
  /** OBJ only: companion .mtl for colours. */
  mtl: z.string().min(1).optional(),
  /** Uniform scale applied first (e.g. 0.01 for centimetre FBX). */
  scale: z.number().positive().default(1),
  rotate_deg: Vec3.default([0, 0, 0]),
  /** Scale uniformly so the bounding box height becomes this (m). */
  height_m: z.number().positive().optional(),
  /** Scale uniformly so the longest edge becomes this (m). */
  length_m: z.number().positive().optional(),
  /** Scale uniformly so the X extent becomes this (m), e.g. a portcullis 1 m wide. */
  width_m: z.number().positive().optional(),
  origin: OriginSchema.default({ x: 'keep', y: 'keep', z: 'keep' }),
  role: z.enum(MESH_ROLES).optional(),
  texture: TextureOptions.optional(),
  /**
   * M6.2: colour grade per material on top of `texture` (first matching rule wins), e.g. the red
   * autumn leaves of a tree regraded to green while its bark stays as it is.
   */
  texture_materials: z
    .array(
      z.strictObject({
        match: Regex,
        saturation: z.number().min(0).max(2).optional(),
        mean_color: Hex.optional(),
      }),
    )
    .default([]),
  colors: z.record(z.string(), Hex).default({}),
  keep_colors: z.boolean().default(true),
  /** Drop primitives using these material names (e.g. window glass). */
  drop_materials: z.array(z.string().min(1)).default([]),
  simplify: z.number().min(0.05).max(1).optional(),
  /** Max error of `simplify` (fraction of the model extent). */
  simplify_error: z.number().positive().max(0.2).default(0.002),
  /** Flat-shaded simplification ratio (see optimize `flatSimplify`). */
  flat_simplify: z.number().min(0.05).max(1).optional(),
  /** Max error of the flat simplification (fraction of the model extent). */
  flat_error: z.number().positive().max(0.2).default(0.01),
  /** Untextured colours → vertex colours, one material (one draw call). */
  vertex_colors: z.boolean().default(false),
  /** Opaque textured colours sampled at the vertex UVs → vertex colours, texture dropped. */
  bake_texture: z.boolean().default(false),
  /** With bake_texture: how strongly the source vertex colours darken the result (0–1). */
  vertex_shade: z.number().min(0).max(1).default(0),
  /** With bake_texture: regrade the baked colours so their mean becomes this sRGB colour. */
  bake_color: Hex.optional(),
  /** Crop the used texture areas and pack them into one texture (one material). */
  atlas: z.boolean().default(false),
  /** Alpha-mask cutoff of masked materials (M4.3.1 ground cover: 0.5). */
  alpha_cutoff: z.number().min(0).max(1).optional(),
  /** Hard cap on triangles per primitive (simplify, then drop the smallest pieces). */
  max_triangles: z.number().int().min(4).optional(),
  /**
   * Extra simplification of primitives whose material name matches (M4.3.1: tree bark carries
   * two thirds of a near tree's triangles; the alpha-tested leaf cards stay untouched).
   */
  simplify_materials: z
    .array(
      z.strictObject({
        match: Regex,
        ratio: z.number().min(0.02).max(1),
        error: z.number().positive().max(0.2).default(0.01),
      }),
    )
    .default([]),
  /**
   * Single-sided material with every triangle duplicated in reverse winding (counted in
   * max_triangles): grass whose normals all point up stays lit from both sides (a double-sided
   * material would flip the normal of back faces and render them black).
   */
  two_sided: z.boolean().default(false),
});

const AxisName = z.enum(['x', 'y', 'z']);

/** M4.3.1 kitbash options of `creature` (src/creature-extras.ts); coordinates in mesh space. */
const ShellOptions = z.strictObject({
  center: Vec3,
  radii: Vec3,
  up: AxisName.default('z'),
  forward: AxisName.default('y'),
  segments: z.number().int().min(6).max(32).default(14),
  rings: z.number().int().min(2).max(12).default(5),
  ridge: z.number().min(0).max(1).default(0.12),
  color: Hex,
  seam_darken: z.number().min(0).max(1).default(0.35),
  /** Front and back joint; weights blend linearly between the forward coordinates `blend`. */
  joints: z.tuple([z.string().min(1), z.string().min(1)]),
  blend: z.tuple([z.number(), z.number()]),
});

const ConeOptions = z.strictObject({
  base: Vec3,
  tip: Vec3,
  radius: z.number().positive(),
  sides: z.number().int().min(3).max(12).default(5),
  color: Hex,
  /** Joint name, or `auto` = the joint dominating the nearest mesh vertex. */
  joint: z.string().min(1).default('auto'),
  /**
   * Move base and tip along mesh +Z so the base sits `snap_depth` below the highest mesh vertex
   * within `snap_radius` (x/y) of the base – spines on a back of unknown height.
   */
  snap: z.boolean().default(false),
  snap_radius: z.number().positive().default(0.4),
  snap_depth: z.number().min(0).default(0.08),
});

const SynthOptions = z.strictObject({
  body: z.string().min(1),
  head: z.string().min(1).optional(),
  legs: z
    .array(z.strictObject({ joint: z.string().min(1), phase: z.number().min(0).max(1) }))
    .min(1),
  /** IK-target joint → joint it should move with (FK). */
  followers: z.record(z.string(), z.string()).default({}),
  walk: z
    .strictObject({
      name: z.string().min(1),
      duration_s: z.number().positive().default(1),
      keys: z.number().int().min(4).max(64).default(16),
      swing_deg: z.number().min(0).max(80).default(25),
      bob_m: z.number().min(0).max(0.5).default(0.02),
      nod_deg: z.number().min(0).max(45).default(4),
    })
    .optional(),
  death: z
    .strictObject({
      name: z.string().min(1),
      duration_s: z.number().positive().default(1.2),
      keys: z.number().int().min(4).max(64).default(12),
      roll_deg: z.number().min(-180).max(180).default(90),
      sink_m: z.number().min(0).max(2).default(0.15),
      relax_deg: z.number().min(0).max(80).default(20),
    })
    .optional(),
});

const CreatureProcess = z.strictObject({
  type: z.literal('creature'),
  source: z.string().min(1),
  /** Clip renames applied right after loading (`clips` lists the new names). */
  rename_clips: z.array(z.strictObject({ from: Regex, to: z.string() })).default([]),
  /** Triangles with a vertex dominated by one of these joints are removed (limbs). */
  drop_joints: z.array(z.string().min(1)).default([]),
  shell: ShellOptions.optional(),
  cones: z.array(ConeOptions).default([]),
  /** Synthetic Walk/Death clips on existing bones (names may then appear in `clips`). */
  synthesize: SynthOptions.optional(),
  clips: z.array(z.string().min(1)).min(1),
  /** Scale so the bind-pose height becomes this (m). */
  height_m: z.number().positive(),
  /** Untextured colours → vertex colours, one material (one draw call). */
  vertex_colors: z.boolean().default(false),
  /** Role of every mesh node (assets:check requires a role on skinned meshes). */
  role: z.enum(MESH_ROLES).default('skin'),
  /** FBX sources: uniform pre-scale (centimetres → metres). */
  scale: z.number().positive().default(1),
  colors: z.record(z.string(), Hex).default({}),
  texture: TextureOptions.optional(),
  simplify: z.number().min(0.05).max(1).optional(),
  tolerance: z.number().positive().default(0.0005),
});

const AssemblyProcess = z.strictObject({
  type: z.literal('assembly'),
  /** Uniform scale of every piece (FBX centimetres → metres). */
  unit_scale: z.number().positive(),
  pieces: z
    .array(
      z.strictObject({
        source: z.string().min(1),
        position: Vec3.default([0, 0, 0]),
        rotation_deg: Vec3.default([0, 0, 0]),
        scale: z.number().positive().default(1),
      }),
    )
    .min(1),
  /** Scale the assembly so its larger footprint edge becomes this (m). */
  footprint_m: z.number().positive(),
  colors: z.record(z.string(), Hex).default({}),
  /** Flat-shaded simplification ratio (see optimize `flatSimplify`). */
  flat_simplify: z.number().min(0.05).max(1).optional(),
  /** Max error of the flat simplification (fraction of the model extent). */
  flat_error: z.number().positive().max(0.2).default(0.01),
  /** Untextured colours → vertex colours, one material (one draw call). */
  vertex_colors: z.boolean().default(false),
});

const Placement = z.strictObject({
  source: z.string().min(1),
  position: Vec3.default([0, 0, 0]),
  rotation_deg: Vec3.default([0, 0, 0]),
  scale: z.union([z.number().positive(), Vec3]).default(1),
});

/**
 * M4.3.1: several glTF pieces of one pack placed into one static, textured model (town well).
 * Textures are cropped and packed into one atlas (one material).
 */
const AssemblyGltfProcess = z.strictObject({
  type: z.literal('assembly_gltf'),
  pieces: z.array(Placement).default([]),
  /** Pieces repeated around a vertical axis (brick courses of a well). */
  rings: z
    .array(
      z.strictObject({
        /** Cycled per piece. */
        sources: z.array(z.string().min(1)).min(1),
        center: Vec3.default([0, 0, 0]),
        radius: z.number().positive(),
        count: z.number().int().min(1).max(64),
        courses: z.number().int().min(1).max(16).default(1),
        course_height: z.number().nonnegative().default(0),
        /** Odd courses turn by half a step. */
        stagger: z.boolean().default(true),
        scale: z.number().positive().default(1),
      }),
    )
    .default([]),
  /** Scale the assembly so its larger footprint edge becomes this (m); origin at the base centre. */
  footprint_m: z.number().positive(),
  texture: TextureOptions,
  simplify: z.number().min(0.05).max(1).optional(),
  simplify_error: z.number().positive().max(0.2).default(0.002),
});

const TextureProcess = z.strictObject({
  type: z.literal('texture'),
  source: z.string().min(1),
  image: TextureOptions,
});

/** A file that is already shipped (M4.4 audio): only recorded in the manifest. */
const ExistingProcess = z.strictObject({
  type: z.literal('existing'),
  sources: z.array(z.string().min(1)).min(1),
});

const FontProcess = z.strictObject({
  type: z.literal('font'),
  source: z.string().min(1),
  /** Variable font axes to pin or limit (e.g. `{ wght: 700 }` or `{ wght: { min, max } }`). */
  axes: z
    .record(z.string(), z.union([z.number(), z.strictObject({ min: z.number(), max: z.number() })]))
    .default({}),
});

const CopyProcess = z.strictObject({
  type: z.literal('copy'),
  source: z.string().min(1),
});

/** M4.3.1 far tree variant (src/far-tree.ts): crown blobs + clustered trunk, vertex colours. */
const FarTreeProcess = z.strictObject({
  type: z.literal('far_tree'),
  source: z.string().min(1),
  /** Material-name regex of the leaves (everything else is bark). */
  leaf_material: Regex.default('Lea(f|ves)'),
  /** Number of crown blobs (k-means clusters of the leaf vertices). */
  crowns: z.number().int().min(1).max(8).default(5),
  /** Icosphere subdivisions per blob (1 = 80 triangles). */
  detail: z.number().int().min(0).max(2).default(1),
  /** Blob radius = leaf standard deviation per axis × this. */
  radius_scale: z.number().positive().max(4).default(1.7),
  lumpiness: z.number().min(0).max(0.5).default(0.08),
  underside_darken: z.number().min(0).max(1).default(0.15),
  /** Sides of the tapered trunk tube (2 segments). */
  trunk_sides: z.number().int().min(3).max(12).default(6),
  /** Broadleaf ellipsoid blobs or conifer cone tiers. */
  shape: z.enum(['blobs', 'cones']).default('blobs'),
  /** Multiplier of the mean texel colours (linear). */
  leaf_tone: z.number().min(0.1).max(2).default(0.75),
  bark_tone: z.number().min(0.1).max(2).default(0.8),
  /**
   * M6.2 round 2: sRGB leaf / bark colour instead of the mean texel (the near variant regrades its
   * textures, e.g. pale birch bark, green leaves of the red autumn trees); the tone still applies.
   */
  leaf_color: Hex.optional(),
  bark_color: Hex.optional(),
  /**
   * M6.2 round 3 (the GLB leaf style at distance): sub-lobes per crown blob, smooth lobe noise of
   * the blob radius, lighter sunlit tops, and a star-shaped (jagged) rim of conifer tiers.
   */
  sub_lobes: z.number().int().min(0).max(4).default(0),
  lobe_noise: z.number().min(0).max(0.5).default(0),
  top_light: z.number().min(0).max(1).default(0),
  star: z.number().min(0.3).max(1).default(1),
});

/**
 * M4.3.1 placeholder (docs/milestones/M4.3.1.md §3.2, ADR 0017 §5): a not-yet-built file. The
 * build writes no file and emits a manifest entry with `planned: true`, 0 bytes and a zero sha256,
 * so content that already references the id keeps validating.
 */
const PlannedProcess = z.strictObject({
  type: z.literal('planned'),
  sources: z.array(z.string().min(1)).min(1),
  /** Clip names the finished file will carry (model assets with animations). */
  clips: z.array(z.string().min(1)).optional(),
});

export const ProcessSchema = z.discriminatedUnion('type', [
  BodyProcess,
  PartProcess,
  AnimationsProcess,
  StaticProcess,
  CreatureProcess,
  AssemblyProcess,
  AssemblyGltfProcess,
  TextureProcess,
  ExistingProcess,
  FontProcess,
  CopyProcess,
  FarTreeProcess,
  PlannedProcess,
]);
export type Process = z.output<typeof ProcessSchema>;
export type ProcessOf<T extends Process['type']> = Extract<Process, { type: T }>;

export const AssetRecipeSchema = z.strictObject({
  file: ShippedAssetPath,
  kind: z.enum(ASSET_KINDS),
  pack: AssetPackId,
  group: z.enum(ASSET_LOAD_GROUPS),
  max_bytes: z.number().int().positive(),
  notes: z.string().max(300).optional(),
  process: ProcessSchema,
});
export type AssetRecipe = z.output<typeof AssetRecipeSchema>;

export const RecipeFileSchema = z.strictObject({
  budget: z.strictObject({
    total_bytes: z.number().int().positive(),
    first_entry_bytes: z.number().int().positive(),
  }),
  assets: z.record(AssetId, AssetRecipeSchema),
});
export type RecipeFile = z.output<typeof RecipeFileSchema>;

export const PacksFileSchema = z.record(AssetPackId, PackRecipeSchema);

export async function loadRecipes(
  recipesDir: string,
): Promise<{ packs: Record<string, PackRecipe>; recipes: RecipeFile }> {
  const packs = PacksFileSchema.parse(
    parse(await readFile(join(recipesDir, 'packs.yaml'), 'utf8')),
  );
  const recipes = RecipeFileSchema.parse(
    parse(await readFile(join(recipesDir, 'assets.yaml'), 'utf8'), { merge: true }),
  );
  for (const [id, recipe] of Object.entries(recipes.assets)) {
    if (!(recipe.pack in packs)) throw new Error(`recipe ${id}: unknown pack ${recipe.pack}`);
    const extra = recipe.process.type === 'part' ? recipe.process.body_skin?.pack : undefined;
    if (extra !== undefined && !(extra in packs)) {
      throw new Error(`recipe ${id}: unknown pack ${extra}`);
    }
  }
  return { packs, recipes };
}

/**
 * Archive paths a recipe reads (the manifest `sources`). Paths in another pack than the recipe's
 * own are prefixed with `<pack id>:`.
 */
export function recipeSources(process: Process): string[] {
  switch (process.type) {
    case 'body':
      return [process.source, process.skin_texture];
    case 'part':
      return process.body_skin
        ? [
            process.source,
            `${process.body_skin.pack}:${process.body_skin.source}`,
            `${process.body_skin.pack}:${process.body_skin.skin_texture}`,
          ]
        : [process.source];
    case 'static':
      return process.mtl ? [process.source, process.mtl] : [process.source];
    case 'assembly':
      return [...new Set(process.pieces.map((piece) => piece.source))].sort();
    case 'assembly_gltf':
      return [
        ...new Set([
          ...process.pieces.map((piece) => piece.source),
          ...process.rings.flatMap((ring) => ring.sources),
        ]),
      ].sort();
    case 'existing':
    case 'planned':
      return [...process.sources];
    default:
      return [process.source];
  }
}

/** Split a manifest source into pack and path (`<pack>:<path>` or the recipe's own pack). */
export function splitSource(source: string, ownPack: string): { pack: string; path: string } {
  const match = /^([a-z0-9]+(?:_[a-z0-9]+)*):(.+)$/.exec(source);
  return match?.[1] && match[2]
    ? { pack: match[1], path: match[2] }
    : { pack: ownPack, path: source };
}
