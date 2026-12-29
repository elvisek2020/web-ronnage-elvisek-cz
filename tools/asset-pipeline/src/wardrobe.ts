/**
 * `pnpm assets:wardrobe` (M6.5, docs/assets.md): the generator in tools/wardrobe (plain JavaScript) →
 * GLB and WebP files under apps/client/public/game/wear/, plus the recipes (`recipes/wardrobe.yaml`),
 * the manifest, the evidence (sha256 of every used painting) and the credits. Local only: needs the
 * CC0 archives in `<assets>/vendor` and the project's paintings in `<assets>/pilot`. Deterministic, a
 * second run changes nothing.
 */
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { type AssetFile, type AssetKind, AssetManifestSchema } from '@ronnage/content-schema';
import { parse, stringify } from 'yaml';
import { openSource } from './archive';
import { existingEntry, formatYaml, ownArchives, packEntry } from './build';
import type { IconPaths } from './icons';
import { evidenceWith, manifestYaml, parseEvidence, renderCredits, sha256 } from './manifest';
import {
  CREDITS_FILE,
  LICENSES_DIR,
  MANIFEST_FILE,
  PUBLIC_DIR,
  RECIPES_DIR,
  REPO_ROOT,
} from './paths';
import {
  type AssetRecipe,
  loadGeneratedRecipes,
  type PackRecipe,
  PacksFileSchema,
  recipeSources,
  splitSource,
} from './recipes';

export const WARDROBE_PACK = 'ronnage_wardrobe';
export const WEAPONS_PACK = 'ronnage_weapons';
const OUTFITS_PACK = 'quaternius_outfits_fantasy';
const BODIES_PACK = 'quaternius_base_characters';
/** The painted sheets the item icons were cut from, relative to the `assets` folder. */
export const PAINTINGS_DIR = 'pilot/icons-2026-12-22/raw';

/** Unpacked parts: where they lie in the archives and which files are taken. */
const PARTS = {
  outfits: {
    pack: OUTFITS_PACK,
    dir: 'Modular Character Outfits - Fantasy[Standard]/Exports/glTF (Godot-Unreal)/Modular Parts/',
    take: /\.(?:gltf|bin)$|_BaseColor\.png$/,
  },
  base: {
    pack: BODIES_PACK,
    dir: 'Universal Base Characters[Standard]/Base Characters/Godot - UE/',
    take: /^Superhero[^/]*\.(?:gltf|bin)$/,
  },
} as const;
const HAIR_DIR =
  'Universal Base Characters[Standard]/Hairstyles/Rigged to Head Bone/glTF (Godot -Unreal)/';

/** One file of the generator (tools/wardrobe/index.js). */
export interface WardrobeOutput {
  /** Asset id. */
  readonly id: string;
  /** Path under `game/wear/`. */
  readonly file: string;
  readonly kind: Extract<AssetKind, 'model' | 'texture'>;
  readonly bytes: Uint8Array;
  /** `parts:outfits/…`, `parts:base/…`, `hair:<model>` (CC0 packs) or `paintings:<sheet>`. */
  readonly reads: readonly string[];
}
interface Generator {
  buildWardrobe(
    where: { game: string; parts: string; paintings: string },
    log?: (line: string) => void,
  ): Promise<WardrobeOutput[]>;
}

/** Largest file of a folder of `game/wear/` (B). */
const MAX_BYTES: Readonly<Record<string, number>> = {
  warden: 350_000,
  mage: 350_000,
  folk: 350_000,
  hair: 130_000,
  // T2: the one of the sea watch has planks, a rope and a porthole of its own.
  shields: 42_000,
  weapons: 50_000,
  staffs: 50_000,
  '': 600_000,
};
const NOTES = {
  set: 'own models with parts of quaternius_outfits_fantasy and quaternius_base_characters (CC0), both bodies in one file',
  atlas:
    'cloth and leather of the parts taken from quaternius_outfits_fantasy (CC0) in own colours, the rest own work',
  hair: 'haircut cut and pressed for hoods and caps, drawn with the texture of the haircut it comes from',
} as const;

/** Pack of a file: weapons, staffs and three of the shields have their own atlases; hair stays CC0. */
export function wardrobePack(file: string): string {
  if (file.startsWith('hair/')) return BODIES_PACK;
  if (/^(?:weapons|staffs)[./]|^shields\/(?:stoneshell|ninth_voice|sea_watch)\.glb$/.test(file)) {
    return WEAPONS_PACK;
  }
  return WARDROBE_PACK;
}

/** Manifest source of something the generator read. */
function sourceOf(read: string): string {
  const [kind = '', name = ''] = read.split(/:(.*)/s);
  if (kind === 'paintings') return `${basename(dirname(PAINTINGS_DIR))}/raw/${name}.png`;
  if (kind === 'hair') return `${HAIR_DIR}${name}.gltf`;
  const [folder, file] = name.split('/');
  const parts = folder === 'outfits' || folder === 'base' ? PARTS[folder] : undefined;
  if (kind !== 'parts' || !parts || !file) throw new Error(`wardrobe: unknown source ${read}`);
  return `${parts.pack}:${parts.dir}${file}`;
}

export function wardrobeRecipe(output: WardrobeOutput): AssetRecipe {
  const folder = output.file.includes('/') ? dirname(output.file) : '';
  const maxBytes = MAX_BYTES[folder];
  if (maxBytes === undefined) throw new Error(`${output.id}: unknown folder ${folder}`);
  // Whoever reads the manifest must see where parts of the CC0 packs are inside of own work.
  const withParts = output.reads.some((read) => read.startsWith('parts:'));
  const own = !withParts ? '' : output.kind === 'texture' ? NOTES.atlas : NOTES.set;
  const notes = folder === 'hair' ? NOTES.hair : own;
  return {
    file: `game/wear/${output.file}`,
    kind: output.kind,
    pack: wardrobePack(output.file),
    // Clothes no player has go with the other things of the land, as the old outfits do.
    group: folder === 'folk' ? 'region' : 'wear',
    max_bytes: maxBytes,
    ...(notes ? { notes } : {}),
    process: { type: 'existing', sources: output.reads.map(sourceOf) },
  };
}

export interface GenerateOptions {
  /** Folder with `vendor/` and `pilot/` (default `<repo>/assets`). */
  readonly assetsDir: string;
  /** Archives are unpacked only here, outside of the repository. */
  readonly scratchDir: string;
  readonly log?: (line: string) => void;
}

/** Unpacks the needed parts, runs the generator. `sheets`: sha256 of every painting that was used. */
export async function generateWardrobe(
  options: GenerateOptions,
): Promise<{ outputs: WardrobeOutput[]; sheets: { file: string; sha256: string }[] }> {
  const scratch = resolve(options.scratchDir, 'wardrobe-parts');
  if (scratch.startsWith(REPO_ROOT + sep)) {
    throw new Error(`scratch dir must be outside the repo: ${scratch}`);
  }
  const packs = PacksFileSchema.parse(
    parse(await readFile(join(RECIPES_DIR, 'packs.yaml'), 'utf8')),
  );
  await rm(scratch, { recursive: true, force: true });
  for (const [folder, part] of Object.entries(PARTS)) {
    await unpack(packs[part.pack], part, join(scratch, folder), options.assetsDir);
  }
  const paintings = join(options.assetsDir, PAINTINGS_DIR);
  // Plain JavaScript without types (docs/assets.md): loaded by path, like prettier in `formatYaml`.
  const generator = (await import(
    pathToFileURL(join(REPO_ROOT, 'tools/wardrobe/index.js')).href
  )) as Generator;
  const outputs = await generator.buildWardrobe(
    { game: join(PUBLIC_DIR, 'game'), parts: scratch, paintings },
    options.log,
  );
  const used = [...new Set(outputs.flatMap(({ reads }) => reads))]
    .filter((read) => read.startsWith('paintings:'))
    .sort();
  const sheets = [];
  for (const read of used) {
    const file = sourceOf(read);
    sheets.push({ file, sha256: sha256(await readFile(join(paintings, basename(file)))) });
  }
  return { outputs, sheets };
}

/** Files of one folder of a downloaded archive, flat into `target`; the archive must match its evidence. */
async function unpack(
  pack: PackRecipe | undefined,
  part: (typeof PARTS)[keyof typeof PARTS],
  target: string,
  assetsDir: string,
): Promise<void> {
  if (pack?.vendor === undefined) throw new Error(`packs.yaml: ${part.pack} has no vendor file`);
  const archive = join(assetsDir, 'vendor', pack.vendor);
  const evidence = await readFile(join(LICENSES_DIR, `${pack.evidence}.txt`), 'utf8');
  if (!evidence.includes(sha256(await readFile(archive)))) {
    throw new Error(`${part.pack}: the archive differs from content/licenses/${pack.evidence}.txt`);
  }
  await mkdir(target, { recursive: true });
  const source = await openSource(archive);
  try {
    for (const entry of await source.list()) {
      const name = entry.slice(part.dir.length);
      if (!entry.startsWith(part.dir) || name.includes('/') || !part.take.test(name)) continue;
      await writeFile(join(target, name), await source.read(entry));
    }
  } finally {
    source.close();
  }
}

const REPO_PATHS: IconPaths = {
  recipesDir: RECIPES_DIR,
  publicDir: PUBLIC_DIR,
  licensesDir: LICENSES_DIR,
  manifestFile: MANIFEST_FILE,
  creditsFile: CREDITS_FILE,
};
const RECIPES_HEADER = `# Visible armour, weapons, staffs and hair for hoods and caps (M6.5, docs/assets.md).
# GENERATED by \`pnpm assets:wardrobe\` (tools/wardrobe) – do not edit by hand.
# The paintings are not in the repo; content/licenses/ holds their sha256.
`;

export interface WardrobeReport {
  readonly written: readonly { id: string; file: string; bytes: number }[];
  /** Bytes of the group `wear` after the run. */
  readonly totalBytes: number;
}

/** Writes files, recipes, manifest, evidence and credits. `only` = these asset ids, everything else keeps its file. */
export async function writeWardrobe(
  { outputs, sheets }: Awaited<ReturnType<typeof generateWardrobe>>,
  { paths = REPO_PATHS, only }: { paths?: IconPaths; only?: readonly string[] } = {},
): Promise<WardrobeReport> {
  const unknown = only?.filter((id) => !outputs.some((output) => output.id === id)) ?? [];
  if (unknown.length > 0) throw new Error(`unknown wardrobe ids: ${unknown.join(', ')}`);
  const packs = PacksFileSchema.parse(
    parse(await readFile(join(paths.recipesDir, 'packs.yaml'), 'utf8')),
  );
  const previous = AssetManifestSchema.parse(parse(await readFile(paths.manifestFile, 'utf8')));
  const old = await loadGeneratedRecipes(paths.recipesDir, 'wardrobe.yaml');

  const recipes: Record<string, AssetRecipe> = {};
  const files: Record<string, AssetFile> = Object.fromEntries(
    Object.entries(previous.files).filter(([id]) => !(id in old)),
  );
  const fresh: WardrobeOutput[] = [];
  let totalBytes = 0;
  // Everything is checked before the first write, so a bad file leaves the tree as it was.
  for (const output of outputs) {
    if (output.id in files) throw new Error(`${output.id} exists outside of the wardrobe`);
    const recipe = wardrobeRecipe(output);
    if (output.bytes.byteLength > recipe.max_bytes) {
      throw new Error(`${output.id}: ${output.bytes.byteLength} B exceeds ${recipe.max_bytes} B`);
    }
    const replace = only === undefined || only.includes(output.id);
    if (replace) fresh.push(output);
    const bytes = replace
      ? output.bytes
      : new Uint8Array(await readFile(join(paths.publicDir, recipe.file)));
    recipes[output.id] = recipe;
    files[output.id] = existingEntry(recipe, bytes);
    if (recipe.group === 'wear') totalBytes += bytes.byteLength;
  }

  const manifestPacks = { ...previous.packs };
  const evidences: [string, string][] = [];
  for (const packId of [WARDROBE_PACK, WEAPONS_PACK]) {
    const pack = packs[packId];
    if (pack?.own !== true) throw new Error(`packs.yaml: ${packId} with own: true is missing`);
    const used = new Set(
      Object.values(recipes)
        .filter((recipe) => recipe.pack === packId)
        .flatMap((recipe) => recipeSources(recipe.process))
        .map((source) => splitSource(source, packId))
        .filter((source) => source.pack === packId)
        .map(({ path }) => path),
    );
    const file = join(paths.licensesDir, `${pack.evidence}.txt`);
    const text = await readFile(file, 'utf8');
    const archives = ownArchives(packId, [...sheets, ...parseEvidence(text)], used);
    evidences.push([file, evidenceWith(text, archives)]);
    manifestPacks[packId] = packEntry(pack, archives);
  }
  // Titles and licences of the project's other packs follow packs.yaml, too.
  for (const [packId, entry] of Object.entries(previous.packs)) {
    const pack = packs[packId];
    if (pack?.own === true && !(packId === WARDROBE_PACK || packId === WEAPONS_PACK)) {
      manifestPacks[packId] = packEntry(pack, entry.archives);
    }
  }
  const manifest = AssetManifestSchema.parse({ ...previous, packs: manifestPacks, files });

  for (const { file, bytes } of fresh) {
    const target = join(paths.publicDir, 'game/wear', file);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, bytes);
  }
  for (const [id, recipe] of Object.entries(old)) {
    if (!(id in recipes)) await rm(join(paths.publicDir, recipe.file), { force: true });
  }
  const recipesFile = join(paths.recipesDir, 'wardrobe.yaml');
  const recipesText = `${RECIPES_HEADER}\n${stringify({ assets: recipes }, { lineWidth: 0 })}`;
  await writeFile(recipesFile, await formatYaml(recipesText, recipesFile));
  for (const [file, text] of evidences) await writeFile(file, text);
  await writeFile(paths.manifestFile, await formatYaml(manifestYaml(manifest), paths.manifestFile));
  await writeFile(paths.creditsFile, renderCredits(manifest));
  return {
    written: fresh.map(({ id, file, bytes }) => ({ id, file, bytes: bytes.byteLength })),
    totalBytes,
  };
}

/** `--check`: ids whose committed file is not what the generator makes today. */
export async function staleWardrobe(outputs: readonly WardrobeOutput[]): Promise<string[]> {
  const stale: string[] = [];
  for (const { id, file, bytes } of outputs) {
    const shipped = await readFile(join(PUBLIC_DIR, 'game/wear', file)).catch(() => undefined);
    if (!shipped || sha256(shipped) !== sha256(bytes)) stale.push(id);
  }
  return stale;
}
