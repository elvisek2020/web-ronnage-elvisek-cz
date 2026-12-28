import { join, resolve } from 'node:path';
import {
  AppearanceCatalogSchema,
  AssetManifestSchema,
  ClassSchema,
  type AppearanceCatalog,
  type AssetManifest,
  type CharacterClass,
} from '@ronnage/content-schema';
import { PROTOCOL_LIMITS } from '@ronnage/protocol';
import { beforeAll, describe, expect, it } from 'vitest';
import { checkAppearance, longestEncodedAppearance, type AppearanceCheckInput } from './appearance';
import type { Loaded } from './loaded';
import { loadYamlFile, type YamlFile } from './yaml-file';

const REAL_CONTENT = resolve(import.meta.dirname, '../../../content');

async function load(file: string): Promise<YamlFile> {
  const result = await loadYamlFile(join(REAL_CONTENT, file), file);
  if (!result.ok) throw new Error(JSON.stringify(result.issues));
  return result.yaml;
}

let catalogSource: YamlFile;
let manifest: AssetManifest;
const classSources = new Map<string, YamlFile>();

beforeAll(async () => {
  catalogSource = await load('appearance.yaml');
  manifest = AssetManifestSchema.parse((await load('assets.yaml')).data);
  for (const name of ['warden', 'rune_mage']) {
    classSources.set(`class.${name}`, await load(`classes/${name}.yaml`));
  }
});

/** Fresh, deep-copied input from the real content; `edit` mutates it before the check. */
function input(
  edit: (draft: {
    catalog: AppearanceCatalog;
    classes: Map<string, CharacterClass>;
    assets: AssetManifest | undefined;
  }) => void = () => {},
): AppearanceCheckInput {
  const catalog = AppearanceCatalogSchema.parse(structuredClone(catalogSource.data));
  const classes = new Map(
    [...classSources].map(([id, source]) => [id, ClassSchema.parse(structuredClone(source.data))]),
  );
  const draft = {
    catalog,
    classes,
    assets: structuredClone(manifest) as AssetManifest | undefined,
  };
  edit(draft);
  return {
    appearance: { value: draft.catalog, source: catalogSource },
    classes: new Map(
      [...draft.classes].map(([id, value]): [string, Loaded<CharacterClass>] => [
        id,
        { value, source: classSources.get(id) ?? catalogSource },
      ]),
    ),
    assets: draft.assets,
  };
}

const messages = (value: AppearanceCheckInput) => checkAppearance(value).map((i) => i.message);

describe('checkAppearance (M4.3 §5.4)', () => {
  it('accepts the real catalog and classes', () => {
    expect(checkAppearance(input())).toEqual([]);
  });

  it('keeps the real catalog within the wire limits', () => {
    const { appearance } = input();
    expect(appearance.value.slots.length).toBeLessThanOrEqual(PROTOCOL_LIMITS.maxAppearanceSlots);
    expect(longestEncodedAppearance(appearance.value).length).toBeLessThanOrEqual(
      PROTOCOL_LIMITS.maxAppearanceLength,
    );
  });

  it('requires exactly one body slot, first', () => {
    expect(
      messages(
        input(({ catalog }) => {
          catalog.slots.reverse();
        }),
      ),
    ).toContain('the "body" slot must be the first slot');
    expect(
      messages(
        input(({ catalog }) => {
          const body = catalog.slots[0];
          if (body) catalog.slots.push({ ...body, id: 'body_two' });
          catalog.options.body_two = catalog.options.body ?? [];
        }),
      ),
    ).toContain('exactly one slot of kind "body" is required (found 2)');
  });

  it('reports duplicate slots, slots without options and options of unknown slots', () => {
    const result = messages(
      input(({ catalog }) => {
        const skin = catalog.slots[1];
        if (skin) catalog.slots.push({ ...skin });
        delete catalog.options.beard;
        catalog.options.tattoo = catalog.options.hair ?? [];
      }),
    );
    expect(result).toContain('duplicate slot id "skin"');
    expect(result).toContain('slot "beard" has no options');
    expect(result).toContain('options for unknown slot "tattoo"');
  });

  it('reports duplicate options and fields that do not match the slot kind', () => {
    const issues = checkAppearance(
      input(({ catalog }) => {
        const skin = catalog.options.skin ?? [];
        const first = skin[0];
        if (first) skin.push({ ...first });
        const body = catalog.options.body?.[0];
        if (body) {
          delete body.model;
          body.color = '#ffffff';
        }
        const hair = catalog.options.hair?.[0];
        if (hair) hair.color = '#000000';
        const tint = catalog.options.hair_color?.[0];
        if (tint) {
          delete tint.color;
          tint.parts = ['asset.hair_long'];
        }
      }),
    );
    const result = issues.map((issue) => issue.message);
    expect(result).toContain('duplicate option id "pale" in slot "skin"');
    expect(result).toContain('a body option needs a "model"');
    expect(result).toContain('a body option has no "color"');
    expect(result).toContain('a part option has no "color"');
    expect(result).toContain('a tint option needs a "color"');
    expect(result).toContain('a tint option has no "parts"/"parts_by_body"');
    // Issues point at the source file and a line.
    const missingModel = issues.find((issue) => issue.message === 'a body option needs a "model"');
    expect(missingModel).toMatchObject({ file: 'appearance.yaml', path: 'options.body.0' });
    expect(missingModel?.line).toBeGreaterThan(0);
  });

  it('checks parts_by_body and outfit keys against the body options', () => {
    const result = messages(
      input(({ catalog }) => {
        const short = catalog.options.hair?.find((option) => option.id === 'short');
        if (short?.parts_by_body) short.parts_by_body.giant = ['asset.hair_long'];
        const ranger = catalog.outfits.ranger;
        if (ranger) delete ranger.parts_by_body.slender;
        const beard = catalog.options.beard?.find((option) => option.id === 'full');
        if (beard) beard.bodies = ['dwarf'];
      }),
    );
    expect(result).toContain('"giant" is not an option of the body slot');
    expect(result).toContain('"dwarf" is not an option of the body slot');
    expect(result).toContain('outfit "ranger" has no parts for body "slender"');
  });

  it('does not require outfit parts for a deprecated body', () => {
    expect(
      messages(
        input(({ catalog }) => {
          const slender = catalog.options.body?.find((option) => option.id === 'slender');
          if (slender) slender.deprecated = true;
          for (const outfit of Object.values(catalog.outfits)) delete outfit.parts_by_body.slender;
        }),
      ).filter((message) => message.includes('has no parts for body')),
    ).toEqual([]);
  });

  it('checks asset references (existence and kind) and skips them without a manifest', () => {
    const broken = input(({ catalog, classes, assets }) => {
      const long = catalog.options.hair?.find((option) => option.id === 'long');
      if (long) long.parts = ['asset.hair_missing'];
      const warden = classes.get('class.warden');
      if (warden) warden.appearance.offhand = 'asset.nothing_here';
      if (assets) {
        const staff = assets.files['asset.apprentice_staff'];
        if (staff) staff.kind = 'texture';
      }
    });
    const result = messages(broken);
    expect(result).toContain('unknown asset "asset.hair_missing" (not in assets.yaml)');
    expect(result).toContain('unknown asset "asset.nothing_here" (not in assets.yaml)');
    expect(result).toContain(
      'asset "asset.apprentice_staff" must be of kind "model", not "texture"',
    );
    const offhand = checkAppearance(broken).find((issue) => issue.message.includes('nothing_here'));
    expect(offhand).toMatchObject({ file: 'classes/warden.yaml', path: 'appearance.offhand' });

    const noManifest = input(({ catalog }) => {
      const long = catalog.options.hair?.find((option) => option.id === 'long');
      if (long) long.parts = ['asset.hair_missing'];
    });
    expect(checkAppearance({ ...noManifest, assets: undefined })).toEqual([]);
  });

  it('reports unknown option classes and unknown class outfits', () => {
    const result = messages(
      input(({ catalog, classes }) => {
        const buns = catalog.options.hair?.find((option) => option.id === 'buns');
        if (buns) buns.classes = ['class.bard'];
        const mage = classes.get('class.rune_mage');
        if (mage) mage.appearance.outfit = 'robe';
      }),
    );
    expect(result).toContain('unknown class "class.bard"');
    expect(result).toContain('unknown outfit "robe" (not in appearance.yaml outfits)');
  });

  it('requires class defaults for every slot with an offered option', () => {
    const result = messages(
      input(({ catalog, classes }) => {
        const warden = classes.get('class.warden');
        if (warden) {
          delete warden.appearance.defaults.beard;
          warden.appearance.defaults.skin = 'green';
          warden.appearance.defaults.cape = 'red';
        }
        const mage = classes.get('class.rune_mage');
        if (mage) mage.appearance.defaults.hair = 'buns';
        const buns = catalog.options.hair?.find((option) => option.id === 'buns');
        if (buns) buns.classes = ['class.warden'];
        const natural = catalog.options.outfit_color?.find(({ id }) => id === 'natural');
        if (natural) natural.deprecated = true;
      }),
    );
    expect(result).toContain('default for slot "beard" is missing');
    expect(result).toContain('unknown option "green" of slot "skin"');
    expect(result).toContain('unknown slot "cape"');
    expect(result).toContain(
      'option "buns" of slot "hair" is not allowed for class "class.rune_mage"',
    );
    expect(result).toContain('option "natural" of slot "outfit_color" is deprecated');
  });

  it('reports a class without any offered option in a slot', () => {
    const result = messages(
      input(({ catalog }) => {
        for (const option of catalog.options.beard ?? []) option.classes = ['class.warden'];
      }),
    );
    expect(result).toContain('class "class.rune_mage" has no offered option in slot "beard"');
  });

  it('enforces the encoded length and slot count limits of the protocol', () => {
    const tooLong = input(({ catalog, classes }) => {
      // 12 slots × ("slot_xx" + "=" + 32-char option) + separators > 400.
      for (let index = catalog.slots.length; index < PROTOCOL_LIMITS.maxAppearanceSlots; index++) {
        const id = `extra_${index}`;
        catalog.slots.push({ id, kind: 'part', name_key: 'ui.appearance.slot.hair' });
        catalog.options[id] = [
          { id: 'x'.repeat(32), name_key: 'appearance.hair.none', deprecated: false },
        ];
        for (const value of classes.values()) value.appearance.defaults[id] = 'x'.repeat(32);
      }
      for (const slot of catalog.slots) {
        const options = catalog.options[slot.id] ?? [];
        const first = options[0];
        if (first && slot.kind !== 'body') options.push({ ...first, id: 'y'.repeat(32) });
      }
    });
    const encoded = longestEncodedAppearance(tooLong.appearance.value);
    expect(encoded.length).toBeGreaterThan(PROTOCOL_LIMITS.maxAppearanceLength);
    expect(messages(tooLong)).toContain(
      `the longest encoded appearance has ${encoded.length} characters, the protocol allows ${PROTOCOL_LIMITS.maxAppearanceLength}`,
    );

    const tooMany = input(({ catalog }) => {
      // The schema caps slots at 12; the check still guards a catalog built past it.
      for (let index = 0; index <= PROTOCOL_LIMITS.maxAppearanceSlots; index++) {
        catalog.slots.push({ id: `s${index}`, kind: 'part', name_key: 'ui.appearance.slot.hair' });
        catalog.options[`s${index}`] = [
          { id: 'a', name_key: 'appearance.hair.none', deprecated: false },
        ];
      }
    });
    expect(messages(tooMany).some((message) => message.startsWith('at most 12 slots'))).toBe(true);
  });
});
