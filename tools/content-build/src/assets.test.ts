import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  type AssetKind,
  type AssetManifest,
  AssetManifestSchema,
  CharacterVisualsSchema,
  type Visuals,
  WorldVisualsSchema,
} from '@ronnage/content-schema';
import { afterEach, describe, expect, it } from 'vitest';
import { checkAssetManifest, checkVisuals } from './assets';
import type { Loaded } from './loaded';
import { loadYamlFile } from './yaml-file';

const REAL_CONTENT = resolve(import.meta.dirname, '../../../content');
const SHA_A = 'a'.repeat(64);
const SHA_B = 'b'.repeat(64);

const tempDirs: string[] = [];
afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function tempContent(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'ronnage-assets-'));
  tempDirs.push(dir);
  await mkdir(join(dir, 'licenses'), { recursive: true });
  return dir;
}

/** A Loaded<T> without a real file (lines unknown). */
function loaded<T>(value: T, file: string): Loaded<T> {
  return { value, source: { file, data: value, lineOf: () => undefined } };
}

function manifest(overrides: Partial<AssetManifest> = {}): AssetManifest {
  return AssetManifestSchema.parse({
    budget: { total_bytes: 1000, first_entry_bytes: 500 },
    packs: {
      demo_pack: {
        title: 'Demo',
        author: 'Someone',
        url: 'https://example.org/demo',
        license: 'CC0-1.0',
        license_quote: 'CC0',
        downloaded: '2026-12-21',
        evidence: 'licenses/demo.txt',
        archives: [{ file: 'demo.zip', sha256: SHA_A }],
      },
    },
    files: {
      'asset.model_a': {
        file: 'game/a.glb',
        kind: 'model',
        pack: 'demo_pack',
        sources: ['a.gltf'],
        sha256: SHA_A,
        bytes: 100,
        max_bytes: 200,
        group: 'lobby',
        clips: ['Idle', 'Walk'],
      },
      'asset.tex_a': {
        file: 'game/a.webp',
        kind: 'texture',
        pack: 'demo_pack',
        sources: ['a.png'],
        sha256: SHA_B,
        bytes: 50,
        max_bytes: 200,
        group: 'lazy',
      },
    },
    ...overrides,
  });
}

async function check(m: AssetManifest, evidence = `sha256: ${SHA_A}  demo.zip\n`) {
  const dir = await tempContent();
  await writeFile(join(dir, 'licenses/demo.txt'), evidence);
  return checkAssetManifest({ contentDir: dir, assets: loaded(m, 'assets.yaml') });
}

describe('checkAssetManifest', () => {
  it('accepts a consistent manifest', async () => {
    expect(await check(manifest())).toEqual([]);
  });

  it('accepts the committed manifest', async () => {
    const yaml = await loadYamlFile(join(REAL_CONTENT, 'assets.yaml'), 'assets.yaml');
    if (!yaml.ok) throw new Error('assets.yaml does not parse');
    const value = AssetManifestSchema.parse(yaml.yaml.data);
    const issues = await checkAssetManifest({
      contentDir: REAL_CONTENT,
      assets: { value, source: yaml.yaml },
    });
    expect(issues).toEqual([]);
  });

  it('reports an unknown pack', async () => {
    const m = manifest();
    m.files['asset.model_a']!.pack = 'missing_pack';
    const issues = await check(m);
    expect(issues.map((i) => i.message)).toEqual(['unknown pack missing_pack']);
    expect(issues[0]?.path).toBe('files.asset.model_a.pack');
  });

  it('reports a duplicate file path', async () => {
    const m = manifest();
    m.files['asset.tex_a']!.file = 'game/a.glb';
    expect((await check(m)).map((i) => i.message)).toEqual([
      'file game/a.glb is also used by asset.model_a',
    ]);
  });

  it('reports missing evidence and an unrecorded archive sha256', async () => {
    const missing = manifest();
    missing.packs.demo_pack!.evidence = 'licenses/nope.txt';
    expect((await check(missing)).map((i) => i.message)).toEqual([
      'evidence file licenses/nope.txt does not exist',
    ]);
    expect((await check(manifest(), 'no hashes here\n')).map((i) => i.message)).toEqual([
      'sha256 of demo.zip is not recorded in licenses/demo.txt',
    ]);
  });

  it('rejects licences outside ASSET_LICENSES (schema) and clips on textures', async () => {
    const raw = JSON.parse(JSON.stringify(manifest())) as {
      packs: Record<string, { license: string }>;
    };
    raw.packs.demo_pack!.license = 'CC-BY-4.0';
    expect(AssetManifestSchema.safeParse(raw).success).toBe(false);

    const m = manifest();
    m.files['asset.tex_a']!.clips = ['Idle'];
    expect((await check(m)).map((i) => i.message)).toEqual([
      'clips are only allowed on model/animations',
    ]);
  });

  it('reports files over max_bytes and sums over budget', async () => {
    const m = manifest();
    m.files['asset.model_a']!.bytes = 300;
    m.budget.total_bytes = 320;
    m.budget.first_entry_bytes = 250;
    expect((await check(m)).map((i) => i.message)).toEqual([
      '300 B exceeds max_bytes 200',
      'shipped files total 350 B, budget 320 B',
      'lobby + world groups total 300 B, budget 250 B',
    ]);
  });
});

function visuals(): { characters: Visuals['characters']; world: Visuals['world'] } {
  const anim = { asset: 'asset.anim', clip: 'Idle' };
  return {
    characters: CharacterVisualsSchema.parse({
      animations: {
        idle: anim,
        walk: anim,
        run: anim,
        attack_melee: anim,
        attack_cast: anim,
        hit: anim,
        death: anim,
      },
      gear: { 'asset.gear': { socket: 'hand_r' } },
      creatures: {
        wolf: {
          asset: 'asset.wolf',
          height_m: 1,
          radius_m: 0.5,
          clips: { idle: 'Idle', walk: 'Walk', attack: 'Attack', death: 'Death' },
        },
        boar: {},
        spider: {},
        beetle: {},
        critter: {},
      },
      rules: {
        run_speed_mps: 3,
        idle_speed_mps: 0.2,
        crossfade_s: 0.2,
        attack_max_speedup: 2,
        character_height_m: 1.8,
      },
    }),
    world: WorldVisualsSchema.parse({
      terrain: {
        tile_m: 6,
        layers: Object.fromEntries(
          ['grass', 'forest', 'dirt', 'cobble', 'water', 'rock', 'bridge', 'ford'].map((g) => [
            g,
            'asset.tex',
          ]),
        ),
        outer: 'asset.tex',
      },
      water: { texture: 'asset.tex', flow_mps: 0.1, color: '#5f8fa8', opacity: 0.8 },
      props: {
        tree_oak: { variants: ['asset.tree'] },
        wall: { variants: ['asset.tree'], fit: 'stretch', segment_length_m: 2 },
        house: { textures: { wall: 'asset.tex' }, decor: ['asset.tree'] },
      },
    }),
  };
}

function visualAssets(): AssetManifest {
  const base = manifest().files['asset.model_a']!;
  const file = (path: string, kind: AssetKind, clips?: string[]) => ({
    ...base,
    file: path,
    kind,
    ...(clips ? { clips } : { clips: undefined }),
  });
  return manifest({
    files: {
      'asset.anim': file('game/anim.glb', 'animations', ['Idle']),
      'asset.gear': file('game/gear.glb', 'model'),
      'asset.wolf': file('game/wolf.glb', 'model', ['Idle', 'Walk', 'Attack', 'Death']),
      'asset.tex': file('game/tex.webp', 'texture'),
      'asset.tree': file('game/tree.glb', 'model'),
    },
  });
}

function runVisuals(v: ReturnType<typeof visuals>, assets: AssetManifest | null = visualAssets()) {
  return checkVisuals({
    characters: loaded(v.characters, 'visuals/characters.yaml'),
    world: loaded(v.world, 'visuals/world.yaml'),
    assets: assets ?? undefined,
  });
}

describe('checkVisuals', () => {
  it('accepts consistent visuals', () => {
    expect(runVisuals(visuals())).toEqual([]);
  });

  it('skips asset references when assets.yaml failed to load', () => {
    const v = visuals();
    v.characters.animations.idle.asset = 'asset.unknown';
    expect(runVisuals(v, null)).toEqual([]);
  });

  it('reports unknown assets, wrong kinds and unknown clips', () => {
    const v = visuals();
    v.characters.animations.idle = { asset: 'asset.unknown', clip: 'Idle' };
    v.characters.animations.walk = { asset: 'asset.tex', clip: 'Idle' };
    v.characters.animations.run = { asset: 'asset.anim', clip: 'Sprint' };
    v.world.terrain.outer = 'asset.tree';
    v.world.props.tree_oak = { variants: ['asset.tex'], fit: 'height' };
    expect(runVisuals(v).map((i) => `${i.file} ${i.path}: ${i.message}`)).toEqual([
      'visuals/characters.yaml animations.idle.asset: unknown asset asset.unknown',
      'visuals/characters.yaml animations.walk.asset: asset asset.tex is a texture, expected animations',
      'visuals/characters.yaml animations.run.clip: clip Sprint is not in asset.anim',
      'visuals/world.yaml terrain.outer: asset asset.tree is a model, expected texture',
      'visuals/world.yaml props.tree_oak.variants.0: asset asset.tex is a texture, expected model',
    ]);
  });

  it('reports missing creature entries and incomplete GLB creatures', () => {
    const v = visuals();
    delete v.characters.creatures.boar;
    v.characters.creatures.wolf = {
      asset: 'asset.wolf',
      yaw_deg: 0,
      tint: false,
      clips: { idle: 'Idle', walk: 'Trot' },
    };
    expect(runVisuals(v).map((i) => i.message)).toEqual([
      'a creature with an asset needs height_m',
      'a creature with an asset needs radius_m',
      'a creature with an asset needs the clip attack',
      'a creature with an asset needs the clip death',
      'clip Trot is not in asset.wolf',
      'missing creature entry boar',
    ]);
  });

  it('reports a missing terrain layer and a wall without segment length', () => {
    const v = visuals();
    delete v.world.terrain.layers.ford;
    v.world.props.wall = { variants: ['asset.tree'], fit: 'stretch' };
    expect(runVisuals(v).map((i) => i.message)).toEqual([
      'missing terrain layer ford',
      'wall needs segment_length_m',
    ]);
  });
});
