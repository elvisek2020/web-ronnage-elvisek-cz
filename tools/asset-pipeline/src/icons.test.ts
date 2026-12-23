/**
 * M4.15 painted icons (docs/milestones/M4.15.md §8): id mapping and the round trip of
 * `pnpm assets:icons` in a temp tree, checked by the same `assets:check` CI runs.
 */
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { AssetManifestSchema } from '@ronnage/content-schema';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { checkAssets } from './check';
import {
  ICON_MAX_BYTES,
  ICON_PACK,
  type IconPaths,
  iconTarget,
  importIcons,
  PORTRAIT_MAX_BYTES,
  PORTRAIT_PACK,
} from './icons';
import { rgbaToPng, toRgba } from './image';
import { MANIFEST_FILE, RECIPES_DIR } from './paths';
import { loadRecipes } from './recipes';

describe('iconTarget', () => {
  it('maps item, skill and extra files to asset ids and paths', () => {
    expect(iconTarget('oak_cudgel.png', 'item')).toEqual({
      id: 'asset.icon_item_oak_cudgel',
      file: 'game/icons/item/oak_cudgel.webp',
    });
    expect(iconTarget('_gold.png', 'item')).toEqual({
      id: 'asset.icon_ui_gold',
      file: 'game/icons/ui/gold.webp',
    });
    expect(iconTarget('_attack_melee.png', 'skill').id).toBe('asset.icon_skill_attack_melee');
    expect(() => iconTarget('Oak Cudgel.png', 'item')).toThrow(/snake_case/);
    expect(() => iconTarget('../x.png', 'item')).toThrow(/snake_case/);
    // M6
    expect(iconTarget('smith_radim.png', 'portrait')).toEqual({
      id: 'asset.portrait_smith_radim',
      file: 'game/portraits/smith_radim.webp',
    });
    expect(() => iconTarget('_smith.png', 'portrait')).toThrow(/name of its NPC/);
  });
});

describe('importIcons', () => {
  let root: string;
  let paths: IconPaths;

  const icon = (size: number, shade: number, alpha: number, height = size) => {
    const data = new Uint8Array(size * height * 4);
    for (let i = 0; i < size * height; i += 1) {
      const inside = i % size > size / 4 && i % size < (size * 3) / 4;
      data.set([shade, 120, 60, inside ? 255 : alpha], i * 4);
    }
    return rgbaToPng(data, size, height);
  };
  const drop = async (folder: string, name: string, png: Uint8Array) => {
    await mkdir(join(root, folder), { recursive: true });
    await writeFile(join(root, folder, name), png);
  };
  const manifest = async () =>
    AssetManifestSchema.parse(parse(await readFile(paths.manifestFile, 'utf8')));

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'ronnage-icons-'));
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
      [
        [ICON_PACK, 'icons'],
        [PORTRAIT_PACK, 'portraits'],
      ]
        .map(
          ([pack, evidence]) =>
            `${pack}:\n  title: Icons\n  author: RonnAge\n  url: https://example.org/\n  license: CC0-1.0\n  license_quote: own work\n  downloaded: '2026-12-22'\n  evidence: ${evidence}\n  own: true\n`,
        )
        .join(''),
    );
    await writeFile(join(paths.licensesDir, 'portraits.txt'), 'Statement: own work.\n');
    await writeFile(join(paths.licensesDir, 'icons.txt'), 'Statement: own work.\n');
    await writeFile(
      paths.manifestFile,
      'budget: { total_bytes: 100000, first_entry_bytes: 1000 }\npacks: {}\nfiles: {}\n',
    );
  });
  afterEach(() => rm(root, { recursive: true, force: true }));

  it('writes files, manifest, evidence and credits that pass the asset check', async () => {
    await drop('items', 'oak_cudgel.png', await icon(256, 90, 0));
    await drop('items', '_gold.png', await icon(128, 200, 0));
    const report = await importIcons({ from: join(root, 'items'), kind: 'item', paths });
    expect(report.iconCount).toBe(2);
    expect(await checkAssets({ repoRoot: root })).toEqual([]);

    const { files, packs } = await manifest();
    expect(Object.keys(files)).toEqual(['asset.icon_item_oak_cudgel', 'asset.icon_ui_gold']);
    expect(files['asset.icon_item_oak_cudgel']).toMatchObject({
      group: 'lazy',
      kind: 'texture',
      sources: ['items/oak_cudgel.png'],
      max_bytes: ICON_MAX_BYTES,
    });
    expect(packs[ICON_PACK]?.own).toBe(true);
    // 128 px, transparency kept.
    const shipped = await readFile(join(paths.publicDir, 'game/icons/item/oak_cudgel.webp'));
    const pixels = await toRgba(new Uint8Array(shipped), 128);
    expect([pixels.width, pixels.height, pixels.data[3]]).toEqual([128, 128, 0]);

    const evidence = await readFile(join(paths.licensesDir, 'icons.txt'), 'utf8');
    expect(evidence.startsWith('Statement: own work.\n\nsha256: ')).toBe(true);
    const credits = await readFile(paths.creditsFile, 'utf8');
    expect(credits).toContain('Vlastní dílo projektu');
    expect(credits).toContain('`game/icons/item/` (počet obrázků: 1)');
  });

  it('adds a second folder, replaces an icon and changes nothing on a repeated run', async () => {
    await drop('items', 'oak_cudgel.png', await icon(128, 90, 0));
    await drop('items', 'wolf_pelt.png', await icon(128, 50, 0));
    await importIcons({ from: join(root, 'items'), kind: 'item', paths });
    const before = (await manifest()).files;
    await drop('items2', 'oak_cudgel.png', await icon(128, 220, 0));
    await drop('items2', 'road_bread.png', await icon(128, 180, 0));
    const again = { from: join(root, 'items2'), kind: 'item', paths } as const;
    expect((await importIcons(again)).iconCount).toBe(3);
    const text = await readFile(paths.manifestFile, 'utf8');
    const { files } = await manifest();
    expect(files['asset.icon_item_wolf_pelt']).toEqual(before['asset.icon_item_wolf_pelt']);
    expect(files['asset.icon_item_oak_cudgel']?.sources).toEqual(['items2/oak_cudgel.png']);
    const evidence = await readFile(join(paths.licensesDir, 'icons.txt'), 'utf8');
    expect(evidence).not.toContain('items/oak_cudgel.png');
    expect(await checkAssets({ repoRoot: root })).toEqual([]);

    await importIcons(again);
    expect(await readFile(paths.manifestFile, 'utf8')).toBe(text);
    expect(await readFile(join(paths.licensesDir, 'icons.txt'), 'utf8')).toBe(evidence);
  });

  it('takes portraits into their own pack and leaves the icons alone (M6)', async () => {
    await drop('items', 'oak_cudgel.png', await icon(128, 90, 0));
    await importIcons({ from: join(root, 'items'), kind: 'item', paths });
    await drop('portraits', 'smith_radim.png', await icon(480, 90, 255, 640));
    const from = join(root, 'portraits');
    const report = await importIcons({ from, kind: 'portrait', paths });
    expect(report.iconCount).toBe(1);
    const { files, packs } = await manifest();
    expect(Object.keys(files).sort()).toEqual([
      'asset.icon_item_oak_cudgel',
      'asset.portrait_smith_radim',
    ]);
    expect(files['asset.portrait_smith_radim']).toMatchObject({
      group: 'lazy',
      pack: PORTRAIT_PACK,
      max_bytes: PORTRAIT_MAX_BYTES,
    });
    expect(packs[ICON_PACK]?.archives).toHaveLength(1);
    expect(await checkAssets({ repoRoot: root })).toEqual([]);
    // An icon run keeps the portraits.
    await importIcons({ from: join(root, 'items'), kind: 'item', paths });
    expect(Object.keys((await manifest()).files)).toHaveLength(2);
    await drop('portraits', 'wide.png', await icon(640, 90, 255, 640));
    await expect(importIcons({ from, kind: 'portrait', paths })).rejects.toThrow(/wide\.png/);
  });

  it('refuses a wrong shape or name and leaves the tree as it was', async () => {
    await drop('bad', 'a_good_one.png', await icon(128, 90, 0));
    await drop('bad', 'small.png', await icon(64, 90, 0));
    await expect(importIcons({ from: join(root, 'bad'), kind: 'item', paths })).rejects.toThrow(
      /small\.png: 64 × 64 px/,
    );
    expect(await readdir(paths.publicDir)).toEqual([]);
    expect((await manifest()).files).toEqual({});
  });
});

describe('repo recipes', () => {
  it('hold every painted icon of the manifest, outside the first entry', async () => {
    const { recipes, packs } = await loadRecipes(RECIPES_DIR);
    expect(packs[ICON_PACK]?.own).toBe(true);
    const { files } = AssetManifestSchema.parse(parse(await readFile(MANIFEST_FILE, 'utf8')));
    const icons = Object.entries(files).filter(([, file]) => file.pack === ICON_PACK);
    const ids = icons.map(([id]) => id);
    expect(ids.length).toBeGreaterThanOrEqual(84);
    expect(ids).toEqual(Object.keys(recipes.assets).filter((id) => ids.includes(id)));
    for (const [id, file] of icons) {
      expect(file.group, id).toBe('lazy');
      expect(dirname(file.file), id).toMatch(/^game\/icons\/(item|skill|ui)$/);
    }
  });
});
