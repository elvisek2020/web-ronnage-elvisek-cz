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
  origin: OriginSchema.default({ x: 'keep', y: 'keep', z: 'keep' }),
  role: z.enum(MESH_ROLES).optional(),
  texture: TextureOptions.optional(),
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
});

const CreatureProcess = z.strictObject({
  type: z.literal('creature'),
  source: z.string().min(1),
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

export const ProcessSchema = z.discriminatedUnion('type', [
  BodyProcess,
  PartProcess,
  AnimationsProcess,
  StaticProcess,
  CreatureProcess,
  AssemblyProcess,
  TextureProcess,
  ExistingProcess,
  FontProcess,
  CopyProcess,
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
    case 'existing':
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
