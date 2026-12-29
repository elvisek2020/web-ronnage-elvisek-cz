/**
 * M6.5 visible armour: the round trip of `pnpm assets:wardrobe` in a temp tree, and the shipped files
 * under game/wear/: the approved shape byte for byte, joints, triangle ranges, sizes, hair under cloth.
 */
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { AssetManifestSchema, OWN_WORK_NC_LICENSE } from '@ronnage/content-schema';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { checkAssets } from './check';
import { parseGlb } from './gltf-io';
import type { IconPaths } from './icons';
import { sha256 } from './manifest';
import { MANIFEST_FILE, PUBLIC_DIR, RECIPES_DIR, REPO_ROOT } from './paths';
import { loadRecipes } from './recipes';
import { WARDROBE_PACK, wardrobePack, type WardrobeOutput, writeWardrobe } from './wardrobe';

const WEAR = join(PUBLIC_DIR, 'game/wear');
const bytesOf = (file: string): Uint8Array => new Uint8Array(readFileSync(join(WEAR, file)));

describe('writeWardrobe', () => {
  let root: string;
  let paths: IconPaths;
  const output = (file: string, size = 10, reads = ['paintings:guild']): WardrobeOutput => ({
    id: `asset.${file.replace(/\.\w+$/, '').replaceAll('/', '_')}`,
    file,
    kind: 'texture',
    bytes: new Uint8Array(size).fill(file.length),
    reads,
  });
  const sheets = [
    { file: 'icons-2026-12-22/raw/guild.png', sha256: 'a'.repeat(64) },
    { file: 'icons-2026-12-22/raw/weapons.png', sha256: 'b'.repeat(64) },
  ];
  const snapshot = async (): Promise<Record<string, string>> => {
    const out: Record<string, string> = {};
    for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
      const file = join(entry.parentPath, entry.name);
      if (entry.isFile()) out[file.slice(root.length)] = sha256(await readFile(file));
    }
    return out;
  };

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'ronnage-wardrobe-'));
    paths = {
      recipesDir: join(root, 'recipes'),
      publicDir: join(root, 'apps/client/public'),
      licensesDir: join(root, 'content/licenses'),
      manifestFile: join(root, 'content/assets.yaml'),
      creditsFile: join(root, 'apps/client/public/CREDITS.md'),
    };
    for (const dir of [paths.recipesDir, paths.publicDir, paths.licensesDir]) {
      await mkdir(dir, { recursive: true });
    }
    await writeFile(
      join(paths.recipesDir, 'packs.yaml'),
      ['wardrobe', 'weapons']
        .map(
          (name) =>
            `ronnage_${name}:\n  title: ${name}\n  author: RonnAge\n  url: https://example.org/\n  license: LicenseRef-RonnAge-NC\n  license_quote: own work\n  downloaded: '2026-12-24'\n  evidence: ${name}\n  own: true\n`,
        )
        .join(''),
    );
    for (const name of ['wardrobe', 'weapons']) {
      await writeFile(join(paths.licensesDir, `${name}.txt`), 'Statement: own work.\n');
    }
    await writeFile(
      paths.manifestFile,
      'budget: { total_bytes: 100000, first_entry_bytes: 10 }\npacks: {}\nfiles: {}\n',
    );
  });
  afterEach(() => rm(root, { recursive: true, force: true }));

  it('writes files, recipes, manifest, evidence and credits; a second run changes nothing', async () => {
    const outputs = [
      output('warden.webp', 40),
      output('shields/guild.webp'),
      output('weapons.webp', 20, ['paintings:weapons']),
    ];
    const report = await writeWardrobe({ outputs, sheets }, { paths });
    expect(report.totalBytes).toBe(70);
    // Group `wear` is not the first entry (10 B here).
    expect(await checkAssets({ repoRoot: root })).toEqual([]);

    const manifest = AssetManifestSchema.parse(parse(await readFile(paths.manifestFile, 'utf8')));
    expect(manifest.files['asset.warden']).toMatchObject({ group: 'wear', pack: WARDROBE_PACK });
    expect(manifest.packs[WARDROBE_PACK]).toMatchObject({
      own: true,
      license: OWN_WORK_NC_LICENSE,
      archives: [sheets[0]],
    });
    expect(await readFile(join(paths.licensesDir, 'weapons.txt'), 'utf8')).toBe(
      `Statement: own work.\n\nsha256: ${'b'.repeat(64)}  icons-2026-12-22/raw/weapons.png\n`,
    );
    const first = await snapshot();
    await writeWardrobe({ outputs, sheets }, { paths });
    expect(await snapshot()).toEqual(first);
  });

  it('replaces only what `only` names and drops files the generator no longer makes', async () => {
    const outputs = [
      output('warden.webp'),
      output('shields/guild.webp'),
      output('weapons.webp', 9, ['paintings:weapons']),
    ];
    await writeWardrobe({ outputs, sheets }, { paths });
    const changed = outputs.map((o) => ({ ...o, bytes: new Uint8Array(12).fill(1) }));
    await writeWardrobe({ outputs: changed, sheets }, { paths, only: ['asset.warden'] });
    const wear = join(paths.publicDir, 'game/wear');
    expect((await readFile(join(wear, 'warden.webp'))).length).toBe(12);
    expect((await readFile(join(wear, 'shields/guild.webp'))).length).toBe(10);
    expect(await checkAssets({ repoRoot: root })).toEqual([]);
    await expect(
      writeWardrobe({ outputs, sheets }, { paths, only: ['asset.nothing'] }),
    ).rejects.toThrow(/unknown wardrobe ids/);

    await writeWardrobe(
      { outputs: outputs.filter(({ file }) => !file.startsWith('shields/')), sheets },
      { paths },
    );
    expect(existsSync(join(wear, 'shields/guild.webp'))).toBe(false);
    expect(await checkAssets({ repoRoot: root })).toEqual([]);
  });

  it('writes nothing when a file is too large', async () => {
    const before = await snapshot();
    const outputs = [output('warden.webp'), output('shields/guild.webp', 50_000)];
    await expect(writeWardrobe({ outputs, sheets }, { paths })).rejects.toThrow(/exceeds 42000 B/);
    expect(await snapshot()).toEqual(before);
  });

  it('keeps hair free and everything painted in the packs for non-commercial use', () => {
    expect(wardrobePack('hair/long_cap.glb')).toBe('quaternius_base_characters');
    expect(wardrobePack('staffs/guild_staff.glb')).toBe('ronnage_weapons');
    expect(wardrobePack('weapons.webp')).toBe('ronnage_weapons');
    expect(wardrobePack('shields/stoneshell.glb')).toBe('ronnage_weapons');
    expect(wardrobePack('shields/guild.glb')).toBe(WARDROBE_PACK);
    expect(wardrobePack('mage/plain.glb')).toBe(WARDROBE_PACK);
  });
});

interface Extras {
  role?: string;
  slot?: string;
  body?: string;
  mirror?: [number, number];
  omit?: number[];
  dye?: number[];
  bare?: number[];
  laid?: number[];
  hair?: string;
  beard?: boolean;
  cover?: number;
}
interface Json {
  nodes: { name: string; mesh?: number; skin?: number; extras?: Extras }[];
  skins?: { joints: number[] }[];
  meshes: {
    primitives: {
      indices: number;
      attributes: Record<string, number>;
      targets?: { POSITION: number }[];
    }[];
  }[];
  accessors: {
    count: number;
    bufferView: number;
    byteOffset?: number;
    componentType: number;
    type: string;
  }[];
  bufferViews: { byteOffset?: number; byteStride?: number }[];
}
interface Piece {
  name: string;
  extras: Extras;
  joints: string[];
  indices: number[];
  /** Joint numbers with a weight, per vertex. */
  readonly used: (vertex: number) => number[];
}

/** Mesh nodes of a GLB with their index and joints (uint16 indices, uint8 joints and weights). */
function piecesOf(file: string): { pieces: Piece[]; bin: Uint8Array } {
  const bytes = bytesOf(file);
  const json = parseGlb(bytes).json as Json;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const bin = bytes.subarray(28 + view.getUint32(12, true));
  const read = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  const at = (accessor: number, item: number, size: number): number => {
    const a = json.accessors[accessor]!;
    const v = json.bufferViews[a.bufferView]!;
    return (v.byteOffset ?? 0) + (a.byteOffset ?? 0) + item * (v.byteStride ?? size);
  };
  const pieces = json.nodes.flatMap((node): Piece[] => {
    if (node.mesh === undefined) return [];
    const prim = json.meshes[node.mesh]!.primitives[0]!;
    const { JOINTS_0: joints, WEIGHTS_0: weights } = prim.attributes;
    return [
      {
        name: `${file}#${node.name}`,
        extras: node.extras ?? {},
        joints: (json.skins?.[node.skin ?? -1]?.joints ?? []).map((j) => json.nodes[j]!.name),
        indices: Array.from({ length: json.accessors[prim.indices]!.count }, (_, i) =>
          read.getUint16(at(prim.indices, i, 2), true),
        ),
        used: (vertex) =>
          joints === undefined || weights === undefined
            ? []
            : [0, 1, 2, 3]
                .filter((k) => read.getUint8(at(weights, vertex, 4) + k) > 0)
                .map((k) => read.getUint8(at(joints, vertex, 4) + k)),
      },
    ];
  });
  return { pieces, bin };
}
/** Everything the corners of all triangles say, no matter which corners share a vertex. */
function cornersOf(file: string): Uint8Array {
  const json = parseGlb(bytesOf(file)).json as Json;
  const { bin } = piecesOf(file);
  const reader = (accessor: number): ((item: number) => Uint8Array) => {
    const a = json.accessors[accessor]!;
    const v = json.bufferViews[a.bufferView]!;
    const parts = a.type === 'SCALAR' ? 1 : Number(a.type.slice(3));
    // Bytes (5120, 5121) or two of them (5122, 5123).
    const size = parts * (a.componentType >= 5122 ? 2 : 1);
    const start = (v.byteOffset ?? 0) + (a.byteOffset ?? 0);
    return (item) => bin.subarray(start + item * (v.byteStride ?? size)).subarray(0, size);
  };
  const out: Uint8Array[] = [];
  for (const { primitives } of json.meshes) {
    const { indices, attributes, targets } = primitives[0]!;
    const index = reader(indices);
    const all = ['POSITION', 'NORMAL', 'TEXCOORD_0', 'JOINTS_0', 'WEIGHTS_0', 'COLOR_0']
      .map((name) => attributes[name]!)
      .concat(targets![0]!.POSITION)
      .map(reader);
    for (let i = 0; i < json.accessors[indices]!.count; i += 1) {
      const [low = 0, high = 0] = index(i);
      for (const read of all) out.push(read(low + high * 256));
    }
  }
  return Buffer.concat(out);
}
const pairsOf = (ranges: readonly number[] = []): [number, number][] =>
  ranges.flatMap((from, i) => (i % 2 === 0 ? [[from, ranges[i + 1]!] as [number, number]] : []));
const inside = (ranges: readonly [number, number][], i: number): boolean =>
  ranges.some(([from, count]) => i >= from && i < from + count);
/** Triangles that are really drawn: without those of the other body, mirrored ones twice. */
function drawn({ extras, indices }: Piece): number {
  const omit = pairsOf(extras.omit);
  const mirror = pairsOf(extras.mirror);
  let count = 0;
  for (let i = 0; i < indices.length; i += 3) {
    if (!inside(omit, i)) count += inside(mirror, i) ? 2 : 1;
  }
  return count;
}

const approved = JSON.parse(
  readFileSync(join(REPO_ROOT, 'tools/wardrobe/approved.json'), 'utf8'),
) as Record<'buffers' | 'corners' | 'files', Record<string, string>>;
const SETS = Object.keys({ ...approved.buffers, ...approved.corners });
const BODIES = ['sturdy', 'slender'] as const;

/** Clothes only people of the land wear: no player, no approval by hash. */
const FOLK = ['folk/workday.glb'];

describe('shipped wardrobe', () => {
  it('has the shape and the paint the owner approved', () => {
    expect(SETS).toHaveLength(22);
    for (const [file, hash] of Object.entries(approved.buffers)) {
      expect(sha256(piecesOf(file).bin), file).toBe(hash);
    }
    // Here dyed and undyed cloth got vertices of their own; every corner is as it was.
    for (const [file, hash] of Object.entries(approved.corners)) {
      expect(sha256(cornersOf(file)), file).toBe(hash);
    }
    for (const [file, hash] of Object.entries(approved.files)) {
      expect(sha256(bytesOf(file)), file).toBe(hash);
    }
  });

  it('has recipes, manifest and files that agree, all but the clothes of the land in the group wear', async () => {
    const { recipes } = await loadRecipes(RECIPES_DIR);
    const manifest = AssetManifestSchema.parse(parse(await readFile(MANIFEST_FILE, 'utf8')));
    const made = Object.entries(manifest.files).filter(([, { file }]) =>
      file.startsWith('game/wear/'),
    );
    const wear = made.filter(([, { group }]) => group === 'wear');
    expect(made.filter((one) => !wear.includes(one)).map(([id]) => id)).toEqual([
      'asset.wear_folk_workday',
    ]);
    const onDisk = (await readdir(WEAR, { recursive: true })).filter((f) => /\.\w+$/.test(f));
    expect(made.map(([, { file }]) => file).sort()).toEqual(
      onDisk.map((file) => `game/wear/${file}`).sort(),
    );
    const byId = new Map(Object.entries(recipes.assets));
    for (const [id, file] of made) {
      expect(byId.get(id), id).toMatchObject({
        file: file.file,
        group: file.group,
      });
      // Parts of a CC0 pack inside of own work are named.
      const foreign = manifest.packs[file.pack]?.own
        ? file.sources.flatMap((source) => /^(\w+):/.exec(source)?.[1] ?? [])
        : [];
      for (const pack of new Set(foreign)) {
        expect(file.notes, `${id}: notes name ${pack}`).toContain(pack);
      }
    }
    // Visible armour may cost 8.5 MB in all (docs/assets.md): the first clothes have painted cells of their own, seams and gold thread, 51 kB.
    expect(wear.reduce((sum, [, { bytes }]) => sum + bytes, 0)).toBeLessThanOrEqual(8_500_000);
  });

  it('uses known joints and has the other side of every mirrored one', () => {
    const body = parseGlb(
      new Uint8Array(readFileSync(join(PUBLIC_DIR, 'game/characters/body_sturdy.glb'))),
    ).json as Json;
    const known = new Set(body.skins![0]!.joints.map((j) => body.nodes[j]!.name));
    for (const file of [...SETS, ...FOLK]) {
      for (const { name, joints, extras, indices, used } of piecesOf(file).pieces) {
        expect(joints.length, name).toBeGreaterThan(0);
        for (const joint of joints) expect(known.has(joint), `${name}: ${joint}`).toBe(true);
        for (const [from, count] of pairsOf(extras.mirror)) {
          const touched = new Set(indices.slice(from, from + count).flatMap(used));
          for (const j of touched) {
            const other = joints[j]!.replace(/_([lr])$/, (_, s) => (s === 'l' ? '_r' : '_l'));
            expect(joints, `${name}: ${other}`).toContain(other);
          }
        }
      }
    }
  });

  it('marks triangle ranges inside of the index and stays within the triangle limits', () => {
    for (const file of [...SETS, ...FOLK]) {
      const { pieces } = piecesOf(file);
      for (const { name, extras, indices } of pieces) {
        expect(['armour', 'skin'], name).toContain(extras.role);
        for (const ranges of [extras.mirror, extras.omit, extras.dye, extras.bare, extras.laid]) {
          let last = 0;
          for (const [from, count] of pairsOf(ranges)) {
            expect(from % 3 === 0 && count % 3 === 0 && count > 0, name).toBe(true);
            expect(from, name).toBeGreaterThanOrEqual(last);
            last = from + count;
            expect(last, name).toBeLessThanOrEqual(indices.length);
          }
        }
        // The mirrored half is the end of the index.
        const [mirror] = pairsOf(extras.mirror);
        if (mirror) expect(mirror[0] + mirror[1], name).toBe(indices.length);
      }
      for (const body of BODIES) {
        const sum = pieces.reduce((n, p) => n + (p.extras.body === body ? drawn(p) : 0), 0);
        expect(sum, `${file} ${body}`).toBeGreaterThan(0);
        expect(sum, `${file} ${body}`).toBeLessThanOrEqual(8_500);
      }
    }
    for (const file of Object.keys(approved.files).filter((name) => name.endsWith('.glb'))) {
      const { pieces } = piecesOf(file);
      expect(pieces, file).toHaveLength(1);
      expect(pieces[0]!.extras.role, file).toBe('gear');
      expect(drawn(pieces[0]!), file).toBeLessThanOrEqual(1_500);
    }
  });

  it('says what a piece changes on its neighbours, the same for both bodies', () => {
    const ruleOf = ({ extras: { slot, role, hair, beard, cover } }: Piece): unknown => ({
      slot,
      role,
      hair,
      beard,
      cover,
    });
    for (const file of [...SETS, ...FOLK]) {
      const { pieces } = piecesOf(file);
      const [sturdy, slender] = BODIES.map((body) =>
        pieces.filter(({ extras }) => extras.body === body).map(ruleOf),
      );
      expect(slender, file).toEqual(sturdy);
      for (const { name, extras } of pieces) {
        if (extras.slot === 'head') expect(['none', 'hood', 'cap'], name).toContain(extras.hair);
        else expect(extras.hair, name).toBeUndefined();
      }
    }
    const heads = Object.fromEntries(
      SETS.flatMap((file) => {
        const head = piecesOf(file).pieces.find(({ extras }) => extras.slot === 'head');
        const { hair, beard } = head?.extras ?? {};
        return head ? [[file, `${hair}${beard === false ? ', no beard' : ''}`]] : [];
      }),
    );
    expect(heads).toMatchObject({
      'warden/plain.glb': 'cap',
      'warden/hide.glb': 'hood',
      'warden/glade.glb': 'hood',
      'warden/guild.glb': 'none',
      'warden/highland.glb': 'none, no beard',
      'mage/plain.glb': 'hood',
      'mage/beacon.glb': 'hood',
      // R2.4: the open helmet of the keeper leaves the face and its beard free.
      'warden/keeper.glb': 'none',
      'mage/keeper.glb': 'hood',
    });
    // Only long robes hide the legs.
    const covers = SETS.filter((file) =>
      piecesOf(file).pieces.some(({ extras }) => extras.cover !== undefined),
    );
    expect(covers.sort()).toEqual(
      ['ashen', 'beacon', 'glade', 'highland', 'keeper', 'lakeside', 'ridge'].map(
        (f) => `mage/${f}.glb`,
      ),
    );
  });

  it('dyes shirt, hood and trousers of the simple clothes only, with vertices of their own', () => {
    const dyed: string[] = [];
    for (const file of SETS) {
      for (const { extras, indices } of piecesOf(file).pieces) {
        if (!extras.dye) continue;
        if (extras.body === 'sturdy') dyed.push(`${file} ${extras.slot}`);
        const ranges = pairsOf(extras.dye);
        const [cloth, rest] = [new Set<number>(), new Set<number>()];
        indices.forEach((vertex, i) => (inside(ranges, i) ? cloth : rest).add(vertex));
        expect([...cloth].filter((vertex) => rest.has(vertex))).toEqual([]);
      }
    }
    expect(dyed.sort()).toEqual([
      'mage/plain.glb chest',
      'mage/plain.glb head',
      'mage/plain.glb legs',
      'warden/plain.glb chest',
      'warden/plain.glb legs',
    ]);
  });

  it('keeps every haircut under every hood and cap', async () => {
    interface Fit {
      restOf(body: string): Promise<Map<string, unknown>>;
      headCloth(bytes: Uint8Array, body: string, rest: unknown): Promise<unknown[] | null>;
      hairPoints(bytes: Uint8Array, rest: unknown): Promise<unknown[]>;
      middleOf(rest: unknown): unknown;
      outsideOf(cloth: unknown, middle: unknown): (point: unknown) => number;
    }
    const load = (file: string): Promise<unknown> =>
      import(/* @vite-ignore */ pathToFileURL(join(REPO_ROOT, 'tools/wardrobe', file)).href);
    const { folders } = (await load('lib/env.js')) as { folders: { game: string } };
    folders.game = join(PUBLIC_DIR, 'game');
    const fit = (await load('hair/fit.js')) as Fit;
    const styles = { sturdy: ['short_sturdy'], slender: ['short_slender'] };
    let looked = 0;
    for (const body of BODIES) {
      const rest = await fit.restOf(body);
      const cuts = new Map<string, unknown[]>();
      for (const kind of ['hood', 'cap']) {
        for (const style of [...styles[body], 'parted', 'long', 'buns']) {
          const file = `hair/${style}_${kind}.glb`;
          cuts.set(file, await fit.hairPoints(bytesOf(file), rest));
        }
      }
      for (const set of SETS) {
        const head = piecesOf(set).pieces.find(({ extras }) => extras.slot === 'head');
        const kind = head?.extras.hair;
        if (kind !== 'hood' && kind !== 'cap') continue;
        const cloth = await fit.headCloth(bytesOf(set), body, rest);
        const outside = fit.outsideOf(cloth, fit.middleOf(rest));
        for (const [file, points] of cuts) {
          if (!file.endsWith(`_${kind}.glb`)) continue;
          looked += 1;
          const worst = Math.max(...points.map(outside));
          expect(worst, `${set} ${body} ${file}`).toBeLessThanOrEqual(0.001);
        }
      }
    }
    // Twelve hoods and one cap, four haircuts a body.
    expect(looked).toBe(13 * 4 * 2);
  });
});
