/**
 * `pnpm assets:build` (docs/milestones/M4.3.md §4.2): vendor packs + recipes → shipped files,
 * content/assets.yaml, content/licenses/*.txt and CREDITS.md. Local only (needs assets/vendor).
 */
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, relative, resolve, sep } from 'node:path';
import {
  type AssetFile,
  type AssetManifest,
  AssetManifestSchema,
  type AssetPack,
} from '@ronnage/content-schema';
import { parse } from 'yaml';
import { openSource, type PackSource } from './archive';
import { wearPiecesOf } from './gltf-io';
import { manifestYaml, parseEvidence, renderCredits, sha256 } from './manifest';
import {
  CREDITS_FILE,
  EVIDENCE_DIR,
  LICENSES_DIR,
  MANIFEST_FILE,
  PUBLIC_DIR,
  RECIPES_DIR,
  REPO_ROOT,
  VENDOR_DIR,
} from './paths';
import {
  processAnimations,
  processAssembly,
  processAssemblyGltf,
  processBody,
  processCopy,
  processCreature,
  processFarTree,
  processFont,
  processPaint,
  processPart,
  type ProcessResult,
  type SourceResolver,
  processStatic,
  processTexture,
} from './processors';
import {
  type AssetRecipe,
  loadRecipes,
  type PackRecipe,
  recipeSources,
  splitSource,
} from './recipes';
import { processSound } from './sounds';

export interface BuildOptions {
  /** Only recipes whose id matches (all when absent). */
  readonly only?: readonly string[];
  /**
   * Scratch dir for extracted archive data (outside the repo). The current recipes read archive
   * entries straight into memory, so nothing is written there; the path is still validated.
   */
  readonly scratchDir: string;
}

export interface BuildReport {
  readonly written: readonly { file: string; bytes: number }[];
  readonly totalBytes: number;
  readonly firstEntryBytes: number;
}

async function runRecipe(
  source: PackSource | undefined,
  recipe: AssetRecipe,
  resolve: SourceResolver,
): Promise<ProcessResult> {
  const p = recipe.process;
  if (p.type === 'existing') {
    return { bytes: new Uint8Array(await readFile(join(PUBLIC_DIR, recipe.file))) };
  }
  if (!source) throw new Error(`no vendor source for ${recipe.file}`);
  switch (p.type) {
    case 'body':
      return processBody(source, p);
    case 'part':
      return processPart(source, p, resolve);
    case 'paint':
      return processPaint(source, p);
    case 'animations':
      return processAnimations(source, p);
    case 'static':
      return processStatic(source, p);
    case 'creature':
      return processCreature(source, p);
    case 'assembly':
      return processAssembly(source, p);
    case 'assembly_gltf':
      return processAssemblyGltf(source, p);
    case 'texture':
      return processTexture(source, p);
    case 'font':
      return processFont(source, p);
    case 'copy':
      return processCopy(source, p);
    case 'sound':
      return processSound(p, recipe.pack, resolve);
    case 'far_tree':
      return processFarTree(source, p);
    case 'planned':
      throw new Error(`${recipe.file}: planned recipes produce no file`);
  }
}

/** sha256 of the vendor archive (zip packs) or of each used loose file, checked against the evidence. */
async function packArchives(
  packId: string,
  pack: PackRecipe,
  usedSources: ReadonlySet<string>,
): Promise<AssetPack['archives']> {
  const evidence = parseEvidence(
    await readFile(
      join(pack.own === true ? LICENSES_DIR : EVIDENCE_DIR, `${pack.evidence}.txt`),
      'utf8',
    ),
  );
  if (pack.own === true) {
    const archives = ownArchives(packId, evidence, usedSources);
    if (pack.recordings !== undefined) {
      const folder = join(VENDOR_DIR, pack.recordings);
      for (const { file, sha256: known } of archives) {
        if (sha256(await readFile(join(folder, file))) !== known)
          throw new Error(`${packId}: ${file} is not the recording of the evidence`);
      }
    }
    return archives;
  }
  if (pack.vendor === undefined) throw new Error(`${packId}: no vendor folder`);
  const vendor = join(VENDOR_DIR, pack.vendor);
  const out = new Map<string, string>();
  const record = (hash: string, label: string): void => {
    const entry = evidence.find((e) => e.sha256 === hash);
    if (!entry) throw new Error(`${packId}: sha256 of ${label} is not in the evidence (${hash})`);
    out.set(entry.file, entry.sha256);
  };
  if (pack.vendor.toLowerCase().endsWith('.zip')) {
    record(sha256(await readFile(vendor)), pack.vendor);
  } else {
    for (const path of [...usedSources].sort()) {
      record(sha256(await readFile(join(vendor, path))), `${pack.vendor}/${path}`);
    }
    for (const entry of evidence) {
      if (/(^|\/)(license|ofl)[^/]*\.txt$/i.test(entry.file)) out.set(entry.file, entry.sha256);
    }
  }
  return [...out]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([file, hash]) => ({ file, sha256: hash }));
}

/** M4.15: source files of an own pack; they are not in the repo, the evidence holds their sha256. */
export function ownArchives(
  packId: string,
  evidence: readonly { file: string; sha256: string }[],
  usedSources: ReadonlySet<string>,
): AssetPack['archives'] {
  return [...usedSources].sort().map((file) => {
    const entry = evidence.find((e) => e.file === file);
    if (!entry) throw new Error(`${packId}: ${file} is not in the evidence`);
    return { file, sha256: entry.sha256 };
  });
}

/** Manifest entry of a used pack. */
export function packEntry(pack: PackRecipe, archives: AssetPack['archives']): AssetPack {
  return {
    title: pack.title,
    author: pack.author,
    url: pack.url,
    license: pack.license,
    license_quote: pack.license_quote,
    downloaded: pack.downloaded,
    archives,
    evidence: `licenses/${pack.evidence}.txt`,
    ...(pack.own === true ? { own: true as const } : {}),
  };
}

/** Manifest entry of an `existing` recipe: the same one a full `pnpm assets:build` writes. */
export function existingEntry(recipe: AssetRecipe, bytes: Uint8Array): AssetFile {
  return {
    file: recipe.file,
    kind: recipe.kind,
    pack: recipe.pack,
    sources: recipeSources(recipe.process),
    max_bytes: recipe.max_bytes,
    group: recipe.group,
    ...(recipe.notes ? { notes: recipe.notes } : {}),
    ...piecesOf(recipe, bytes),
    sha256: sha256(bytes),
    bytes: bytes.byteLength,
  };
}

function piecesOf({ kind }: AssetRecipe, bytes: Uint8Array): Pick<AssetFile, 'pieces'> {
  const pieces = kind === 'model' ? wearPiecesOf(bytes) : undefined;
  return pieces ? { pieces } : {};
}

async function readPreviousManifest(): Promise<AssetManifest | undefined> {
  try {
    return AssetManifestSchema.parse(parse(await readFile(MANIFEST_FILE, 'utf8')));
  } catch {
    return undefined;
  }
}

export async function formatYaml(text: string, file: string): Promise<string> {
  const require = createRequire(join(REPO_ROOT, 'package.json'));
  type Prettier = {
    format(source: string, options: Record<string, unknown>): Promise<string>;
    resolveConfig(file: string): Promise<Record<string, unknown> | null>;
  };
  const module = (await import(require.resolve('prettier'))) as Prettier & { default?: Prettier };
  const prettier = module.default ?? module;
  const config = (await prettier.resolveConfig(file)) ?? {};
  return prettier.format(text, { ...config, filepath: file });
}

async function listRelative(dir: string): Promise<string[]> {
  try {
    const entries = await readdir(dir, { withFileTypes: true, recursive: true });
    return entries
      .filter((entry) => entry.isFile())
      .map((entry) => relative(dir, join(entry.parentPath, entry.name)).split(sep).join('/'))
      .sort();
  } catch {
    return [];
  }
}

export async function buildAssets(options: BuildOptions): Promise<BuildReport> {
  const scratch = resolve(options.scratchDir);
  if (scratch === REPO_ROOT || scratch.startsWith(REPO_ROOT + sep)) {
    throw new Error(`scratch dir must be outside the repo: ${scratch}`);
  }
  const { packs, recipes } = await loadRecipes(RECIPES_DIR);
  const previous = await readPreviousManifest();
  const only = options.only ? new Set(options.only) : undefined;
  if (only) {
    const unknown = [...only].filter((id) => !(id in recipes.assets));
    if (unknown.length > 0) throw new Error(`unknown recipe ids: ${unknown.join(', ')}`);
  }

  const sources = new Map<string, PackSource>();
  const resolveSource = async (packId: string): Promise<PackSource> => {
    const pack = packs[packId];
    if (!pack) throw new Error(`unknown pack ${packId}`);
    let source = sources.get(packId);
    if (!source) {
      const folder = pack.vendor ?? pack.recordings;
      if (folder === undefined) throw new Error(`${packId}: no vendor folder`);
      source = await openSource(join(VENDOR_DIR, folder));
      sources.set(packId, source);
    }
    return source;
  };
  const files: Record<string, AssetFile> = {};
  const previousFiles: Record<string, AssetFile> = previous?.files ?? {};
  const written: { file: string; bytes: number }[] = [];
  try {
    for (const [id, recipe] of Object.entries(recipes.assets)) {
      const base = {
        file: recipe.file,
        kind: recipe.kind,
        pack: recipe.pack,
        sources: recipeSources(recipe.process),
        max_bytes: recipe.max_bytes,
        group: recipe.group,
        ...(recipe.notes ? { notes: recipe.notes } : {}),
      };
      if (recipe.process.type === 'planned') {
        files[id] = plannedEntry(base, recipe.process.clips);
        continue;
      }
      if (only && !only.has(id)) {
        const old = previousFiles[id];
        if (!old) throw new Error(`${id}: not built yet, run a full assets:build`);
        files[id] = {
          ...base,
          sha256: old.sha256,
          bytes: old.bytes,
          ...clipsOf(old.clips),
          ...(old.pieces ? { pieces: old.pieces } : {}),
        };
        continue;
      }
      const pack = packs[recipe.pack];
      if (!pack) throw new Error(`${id}: unknown pack ${recipe.pack}`);
      const source =
        recipe.process.type === 'existing' ? undefined : await resolveSource(recipe.pack);
      const started = Date.now();
      const result = await runRecipe(source, recipe, resolveSource);
      const target = join(PUBLIC_DIR, recipe.file);
      await mkdir(dirname(target), { recursive: true });
      if (recipe.process.type !== 'existing') await writeFile(target, result.bytes);
      files[id] = {
        ...base,
        sha256: sha256(result.bytes),
        bytes: result.bytes.byteLength,
        ...clipsOf(result.clips),
        ...piecesOf(recipe, result.bytes),
      };
      written.push({ file: recipe.file, bytes: result.bytes.byteLength });
      const over = result.bytes.byteLength > recipe.max_bytes ? '  OVER BUDGET' : '';
      process.stdout.write(
        `${id.padEnd(32)} ${String(result.bytes.byteLength).padStart(9)} B  ${Date.now() - started} ms${over}\n`,
      );
    }
  } finally {
    for (const source of sources.values()) source.close();
  }

  // Packs actually used, with archive hashes verified against the evidence.
  const usedByPack = new Map<string, Set<string>>();
  for (const recipe of Object.values(recipes.assets)) {
    // Planned placeholders ship nothing: their pack (maybe not downloaded yet) is not recorded.
    if (recipe.process.type === 'planned') continue;
    for (const entry of recipeSources(recipe.process)) {
      const { pack, path } = splitSource(entry, recipe.pack);
      const set = usedByPack.get(pack) ?? new Set<string>();
      set.add(path);
      usedByPack.set(pack, set);
    }
  }
  const manifestPacks: Record<string, AssetPack> = {};
  for (const packId of [...usedByPack.keys()].sort()) {
    const pack = packs[packId];
    if (!pack) continue;
    const used = usedByPack.get(packId) ?? new Set<string>();
    manifestPacks[packId] = packEntry(pack, await packArchives(packId, pack, used));
  }

  const manifest = AssetManifestSchema.parse({
    budget: recipes.budget,
    packs: manifestPacks,
    files,
  });

  // Evidence copies of the used packs only.
  await mkdir(LICENSES_DIR, { recursive: true });
  const keepLicenses = new Set<string>();
  for (const pack of Object.values(manifestPacks)) {
    const name = pack.evidence.replace(/^licenses\//, '');
    keepLicenses.add(name);
    // The evidence of the project's own work lives only in content/licenses/ (M4.15).
    if (pack.own === true) continue;
    const text = await readFile(join(EVIDENCE_DIR, name), 'utf8');
    await writeFile(join(LICENSES_DIR, name), text);
  }
  for (const name of await listRelative(LICENSES_DIR)) {
    if (!keepLicenses.has(name)) await rm(join(LICENSES_DIR, name));
  }

  // Remove stale generated files (full builds only; audio is never generated).
  if (!only) {
    const shipped = new Set(Object.values(files).map((file) => file.file));
    for (const dir of ['game', 'fonts']) {
      for (const rel of await listRelative(join(PUBLIC_DIR, dir))) {
        const path = `${dir}/${rel}`;
        if (!shipped.has(path) && !path.endsWith('.md')) await rm(join(PUBLIC_DIR, path));
      }
    }
  }

  await writeFile(MANIFEST_FILE, await formatYaml(manifestYaml(manifest), MANIFEST_FILE));
  await writeFile(CREDITS_FILE, renderCredits(manifest));

  let totalBytes = 0;
  let firstEntryBytes = 0;
  for (const file of Object.values(manifest.files)) {
    if (file.planned === true) continue;
    totalBytes += file.bytes;
    if (file.group === 'lobby' || file.group === 'world') firstEntryBytes += file.bytes;
  }
  return { written, totalBytes, firstEntryBytes };
}

/** sha256 of a planned entry (no file yet). */
export const PLANNED_SHA256 = '0'.repeat(64);

/** Manifest entry of a `planned` recipe: no file, 0 bytes, zero sha256 (M4.3.1 §3.2). */
export function plannedEntry(
  base: Omit<AssetFile, 'sha256' | 'bytes' | 'clips' | 'planned'>,
  clips: readonly string[] | undefined,
): AssetFile {
  return {
    ...base,
    sha256: PLANNED_SHA256,
    bytes: 0,
    ...clipsOf(clips ? [...clips].sort() : undefined),
    planned: true,
  };
}

function clipsOf(clips: readonly string[] | undefined): { clips?: string[] } {
  return clips && clips.length > 0 ? { clips: [...clips] } : {};
}

/** Regenerate CREDITS.md from the committed manifest (`pnpm assets:credits`). */
export async function writeCredits(): Promise<void> {
  const manifest = AssetManifestSchema.parse(parse(await readFile(MANIFEST_FILE, 'utf8')));
  await writeFile(CREDITS_FILE, renderCredits(manifest));
}
