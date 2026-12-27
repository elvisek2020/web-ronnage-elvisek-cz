import { join, resolve } from 'node:path';
import {
  type AssetManifest,
  AssetManifestSchema,
  AppearanceCatalogSchema,
  type CharacterClass,
  CharacterVisualsSchema,
  ClassSchema,
  type Item,
  ItemSchema,
  type Wardrobe,
  WardrobeSchema,
} from '@ronnage/content-schema';
import { readdir } from 'node:fs/promises';
import { beforeAll, describe, expect, it } from 'vitest';
import { bodyOptions } from './assets';
import { checkWardrobe, startBytes, type WardrobeCheckInput } from './wardrobe';
import { loadYamlFile, type YamlFile } from './yaml-file';

const REAL_CONTENT = resolve(import.meta.dirname, '../../../content');

async function load(file: string): Promise<YamlFile> {
  const result = await loadYamlFile(join(REAL_CONTENT, file), file);
  if (!result.ok) throw new Error(JSON.stringify(result.issues));
  return result.yaml;
}

interface Draft {
  wardrobe: Wardrobe;
  items: Map<string, Item>;
  classes: Map<string, CharacterClass>;
  manifest: AssetManifest;
}

describe('checkWardrobe', () => {
  const sources = new Map<string, YamlFile>();
  let real: Draft;
  let rest: Pick<WardrobeCheckInput, 'bodies' | 'gear'>;

  beforeAll(async () => {
    const all = async <T>(dir: string, parse: (data: unknown) => T) => {
      const out = new Map<string, T>();
      for (const name of await readdir(join(REAL_CONTENT, dir))) {
        const source = await load(`${dir}/${name}`);
        const value = parse(source.data);
        const { id } = value as { id: string };
        sources.set(id, source);
        out.set(id, value);
      }
      return out;
    };
    sources.set('wardrobe', await load('visuals/wardrobe.yaml'));
    sources.set('assets', await load('assets.yaml'));
    real = {
      wardrobe: WardrobeSchema.parse(sources.get('wardrobe')!.data),
      manifest: AssetManifestSchema.parse(sources.get('assets')!.data),
      items: await all('items', (data) => ItemSchema.parse(data)),
      classes: await all('classes', (data) => ClassSchema.parse(data)),
    };
    const appearance = AppearanceCatalogSchema.parse((await load('appearance.yaml')).data);
    const characters = CharacterVisualsSchema.parse((await load('visuals/characters.yaml')).data);
    rest = { bodies: bodyOptions(appearance), gear: characters.gear };
  });

  const loaded = <T>(value: T, id: string) => ({ value, source: sources.get(id)! });
  const input = (edit: (draft: Draft) => void = () => undefined): WardrobeCheckInput => {
    const draft = structuredClone(real);
    edit(draft);
    return {
      ...rest,
      wardrobe: loaded(draft.wardrobe, 'wardrobe'),
      assets: loaded(draft.manifest, 'assets'),
      items: new Map([...draft.items].map(([id, item]) => [id, loaded(item, id)])),
      classes: new Map([...draft.classes].map(([id, cls]) => [id, loaded(cls, id)])),
    };
  };
  const messages = (edit: (draft: Draft) => void) =>
    checkWardrobe(input(edit)).map(({ file, path, message }) => `${file} ${path}: ${message}`);

  it('accepts the shipped content: 75 pieces of armour, 49 models in 53 things in the hands', () => {
    expect(checkWardrobe(input())).toEqual([]);
    const items = [...real.items.values()];
    expect(items.filter(({ look }) => look !== undefined)).toHaveLength(68 + 7);
    const held = items.filter(({ visual }) => visual !== undefined);
    expect(new Set(held.map(({ visual }) => visual)).size).toBe(49);
    // P2: the same model in another colour (`dye`) is another thing.
    expect(held).toHaveLength(45 + 8);
  });

  it('wants a family for every piece of armour and a file with its slot for both bodies', () => {
    expect(messages(({ items }) => void delete items.get('item.guild_helm')!.look)).toEqual([
      'items/guild_helm.yaml look: armour needs the family it is drawn as',
    ]);
    expect(messages(({ items }) => void (items.get('item.guild_helm')!.look = 'toga'))).toEqual([
      'items/guild_helm.yaml look: no class has the family "toga"',
    ]);
    // Ring mail is a shirt only.
    expect(messages(({ items }) => void (items.get('item.guild_helm')!.look = 'ringmail'))).toEqual(
      [
        'items/guild_helm.yaml look: asset.wear_warden_ringmail (class.warden) has nothing for head of the body slender, sturdy',
      ].map((text) => text.replace('slender, sturdy', [...rest.bodies!].join(', '))),
    );
    expect(
      messages(({ manifest }) => {
        manifest.files['asset.wear_mage_guild']!.pieces!.feet = ['sturdy'];
      }),
    ).toEqual([
      'items/guild_boots.yaml look: asset.wear_mage_guild (class.rune_mage) has nothing for feet of the body slender',
    ]);
  });

  it('wants a model of its own for everything held in a hand', () => {
    expect(
      messages(({ items }) => {
        delete items.get('item.glade_focus')!.visual;
        items.get('item.guild_mace')!.visual = 'asset.weapon_glade_mace';
      }),
    ).toEqual([
      'items/glade_focus.yaml visual: a thing held in the hand needs a model',
      'items/guild_mace.yaml visual: asset.weapon_glade_mace is already the model of item.glade_mace',
    ]);
  });

  it('asks nothing of the things only a class without a wardrobe can use', () => {
    expect(
      messages(({ items }) => {
        const crook = structuredClone(items.get('item.oak_cudgel')!);
        delete crook.visual;
        items.set('item.oak_cudgel', { ...crook, classes: ['class.test_ranger'] });
      }),
    ).toEqual([]);
  });

  it('checks the sets of a class: simple clothes, files, colours of low, foreign things', () => {
    const found = messages(({ wardrobe, manifest }) => {
      const warden = wardrobe.classes['class.warden']!;
      warden.atlas = 'asset.wear_warden_plain';
      warden.families.guild!.asset = 'asset.nothing';
      delete warden.families.glade!.low.cloth;
      delete warden.families.ridge!.low.head;
      delete manifest.files['asset.wear_warden_plain']!.pieces!.hands;
      delete wardrobe.classes['class.rune_mage']!.families.plain;
      wardrobe.classes['class.bard'] = structuredClone(warden);
      wardrobe.drawn_by['item.moon_helm'] = 'class.warden';
      wardrobe.drawn_by['item.linen_hood'] = 'class.moon';
    }).join('\n');
    for (const text of [
      'classes.class.warden.atlas: asset.wear_warden_plain is no texture of assets.yaml',
      'classes.class.warden.families.guild.asset: asset.nothing is no model of assets.yaml',
      'classes.class.warden.families.glade.low: cloth and trim',
      'classes.class.warden.families.ridge.low: the family has something for the head',
      'classes.class.warden.families.plain: nothing for hands of the body sturdy',
      'classes.class.rune_mage.families: the simple clothes "plain" are missing',
      'classes.class.bard: unknown class "class.bard"',
      'unknown item "item.moon_helm"',
      'class.moon has no family "plain"',
    ]) {
      expect(found).toContain(text);
    }
  });

  it('counts the start clothes and weapons of the dearest class into the first entry', () => {
    const at = input();
    const bytes = Object.fromEntries(
      [...at.classes].map(([id, cls]) => [id, startBytes(at, id, cls.value)]),
    );
    const files = real.manifest.files;
    const cut = files['asset.hair_buns_cap']!.bytes;
    const sum = (...ids: (keyof typeof files)[]) =>
      ids.reduce((total, id) => total + files[id]!.bytes, cut);
    expect(bytes).toEqual({
      'class.warden': sum(
        'asset.wear_warden_plain',
        'asset.tex_wear_warden',
        'asset.shield_buckler',
        'asset.weapon_oak_cudgel',
        'asset.tex_wear_weapons',
      ),
      'class.rune_mage': sum(
        'asset.wear_mage_plain',
        'asset.tex_wear_mage',
        'asset.apprentice_staff',
        'asset.tex_wear_staffs',
      ),
    });
    const groups = Object.values(files)
      .filter(({ group }) => group === 'lobby' || group === 'world')
      .reduce((total, file) => total + file.bytes, 0);
    const need = groups + bytes['class.warden']!;
    const withBudget = (budget: number) =>
      messages(({ manifest }) => void (manifest.budget.first_entry_bytes = budget));
    expect(withBudget(need)).toEqual([]);
    expect(withBudget(need - 1)).toEqual([
      `assets.yaml budget.first_entry_bytes: lobby + world groups ${groups} B with the start clothes and weapons of class.warden ${bytes['class.warden']} B, budget ${need - 1} B`,
    ]);
  });
});
