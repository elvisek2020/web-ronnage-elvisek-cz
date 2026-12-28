import type { MetaResponse } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import {
  appearanceGroups,
  appearanceRows,
  appearanceRulesFromMeta,
  chipColumns,
  completeSelection,
  defaultSelection,
  offeredOptions,
  randomSelection,
  sameSelection,
  selectOption,
  type AppearanceSlotRow,
} from './appearance-model';

/** A catalog shaped like `/api/meta` (content/appearance.yaml subset plus a class-only option). */
const META: Pick<MetaResponse, 'appearance' | 'classes'> = {
  classes: [
    {
      id: 'class.warden',
      nameKey: 'class.warden.name',
      descriptionKey: 'class.warden.description',
      color: '#b5532f',
      appearanceDefaults: { body: 'sturdy', skin: 'fair', hair: 'short', outfit_color: 'natural' },
    },
    {
      id: 'class.rune_mage',
      nameKey: 'class.rune_mage.name',
      descriptionKey: 'class.rune_mage.description',
      color: '#3f6fb5',
      appearanceDefaults: { body: 'slender', skin: 'olive', hair: 'long', outfit_color: 'sky' },
    },
  ],
  appearance: {
    slots: [
      {
        id: 'body',
        kind: 'body',
        nameKey: 'ui.appearance.slot.body',
        options: [
          { id: 'sturdy', nameKey: 'appearance.body.sturdy' },
          { id: 'slender', nameKey: 'appearance.body.slender' },
        ],
      },
      {
        id: 'skin',
        kind: 'tint',
        nameKey: 'ui.appearance.slot.skin',
        options: [
          { id: 'pale', nameKey: 'appearance.skin.pale', color: '#f2d6c4' },
          { id: 'fair', nameKey: 'appearance.skin.fair', color: '#e8bfa0' },
          { id: 'olive', nameKey: 'appearance.skin.olive', color: '#c19a6b' },
        ],
      },
      {
        id: 'hair',
        kind: 'part',
        nameKey: 'ui.appearance.slot.hair',
        options: [
          { id: 'none', nameKey: 'appearance.hair.none' },
          { id: 'short', nameKey: 'appearance.hair.short' },
          { id: 'long', nameKey: 'appearance.hair.long' },
          { id: 'crest', nameKey: 'appearance.hair.crest', classes: ['class.warden'] },
        ],
      },
      {
        id: 'outfit_color',
        kind: 'tint',
        nameKey: 'ui.appearance.slot.outfit_color',
        options: [
          { id: 'natural', nameKey: 'appearance.outfit_color.natural', color: '#ffffff' },
          { id: 'sky', nameKey: 'appearance.outfit_color.sky', color: '#7fa7d6' },
        ],
      },
    ],
  },
};
const WARDEN = 'class.warden';
const MAGE = 'class.rune_mage';
const hairSlot = META.appearance.slots[2]!;

describe('appearance rules from meta', () => {
  it('takes the slots, class limits and defaults from the meta response', () => {
    const rules = appearanceRulesFromMeta(META);
    expect(rules.slots.map((slot) => slot.id)).toEqual(['body', 'skin', 'hair', 'outfit_color']);
    expect(rules.slots[2]?.options.find((o) => o.id === 'crest')?.classes).toEqual([WARDEN]);
    expect(rules.defaults[MAGE]).toEqual(META.classes[1]?.appearanceDefaults);
  });

  it('filters options by class', () => {
    expect(offeredOptions(hairSlot, WARDEN).map((o) => o.id)).toContain('crest');
    expect(offeredOptions(hairSlot, MAGE).map((o) => o.id)).not.toContain('crest');
  });
});

describe('selections', () => {
  it('starts with the first person of the class, the class defaults where the catalog has not got theirs', () => {
    // This catalog knows neither the parting nor wine.
    expect(defaultSelection(META, WARDEN)).toEqual({
      body: 'sturdy',
      skin: 'fair',
      hair: 'short',
      outfit_color: 'natural',
    });
    expect(defaultSelection(META, MAGE)).toEqual({
      body: 'slender',
      skin: 'fair',
      hair: 'long',
      outfit_color: 'sky',
    });
    // A class without people of its own starts with its defaults, the other body with its own person.
    const other = { ...META, classes: [{ ...META.classes[1]!, id: 'class.other' }] };
    expect(defaultSelection(other, 'class.other').skin).toBe('olive');
    expect(defaultSelection(META, WARDEN, 'slender')).toMatchObject({
      body: 'slender',
      skin: 'olive',
    });
  });

  it('changes one slot only to an option the class may pick', () => {
    const start = defaultSelection(META, WARDEN);
    const crest = selectOption(META, WARDEN, start, 'hair', 'crest');
    expect(crest).toEqual({ ...start, hair: 'crest' });
    expect(start.hair).toBe('short');
    expect(selectOption(META, MAGE, defaultSelection(META, MAGE), 'hair', 'crest').hair).toBe(
      'long',
    );
    expect(selectOption(META, WARDEN, start, 'hair', 'unknown')).toEqual(start);
    expect(selectOption(META, WARDEN, start, 'tail', 'long')).toEqual(start);
  });

  it('completes partial or foreign selections with the class defaults', () => {
    const warden = { ...defaultSelection(META, WARDEN), hair: 'crest', skin: 'pale' };
    // A class change keeps nothing the new class may not have.
    expect(completeSelection(META, MAGE, warden)).toEqual({
      body: 'sturdy',
      skin: 'pale',
      hair: 'long',
      outfit_color: 'natural',
    });
    expect(completeSelection(META, MAGE, {})).toEqual(META.classes[1]!.appearanceDefaults);
  });

  it('draws only what the class may have (Náhodně)', () => {
    for (let seed = 0; seed < 50; seed++) {
      let n = seed;
      const look = randomSelection(META, MAGE, () => (n++ * 0.137) % 1);
      expect(look.hair).not.toBe('crest');
      expect(completeSelection(META, MAGE, look)).toEqual(look);
    }
    // A broken random source never yields an invalid choice.
    for (const broken of [Number.NaN, 1, -3]) {
      const look = randomSelection(META, WARDEN, () => broken);
      expect(completeSelection(META, WARDEN, look)).toEqual(look);
    }
  });

  it('compares selections slot by slot', () => {
    const a = defaultSelection(META, WARDEN);
    expect(sameSelection(META, a, { ...a })).toBe(true);
    expect(sameSelection(META, a, { ...a, skin: 'pale' })).toBe(false);
  });
});

describe('appearanceRows', () => {
  it('lists one row per slot with exactly one selected option', () => {
    const rows = appearanceRows(META, MAGE, { skin: 'pale' });
    expect(rows.map((row) => [row.id, row.swatches])).toEqual([
      ['body', false],
      ['skin', true],
      ['hair', false],
      ['outfit_color', true],
    ]);
    for (const row of rows) expect(row.options.filter((o) => o.selected)).toHaveLength(1);
    const skin = rows[1]!;
    expect(skin.options.find((o) => o.selected)?.id).toBe('pale');
    expect(skin.options[0]?.color).toBe('#f2d6c4');
    expect(rows[0]!.options[0]?.color).toBeNull();
    expect(rows[2]!.options.map((o) => o.id)).toEqual(['none', 'short', 'long']);
  });

  it('is empty without a catalog (older server)', () => {
    expect(appearanceRows({ ...META, appearance: { slots: [] } }, WARDEN, {})).toEqual([]);
    expect(defaultSelection({ ...META, appearance: { slots: [] } }, WARDEN)).toEqual({});
  });
});

describe('picker layout (M4.14)', () => {
  const row = (id: string): AppearanceSlotRow => ({
    id,
    kind: 'part',
    nameKey: `ui.appearance.slot.${id}`,
    swatches: false,
    options: [],
  });
  const ids = (rows: AppearanceSlotRow[][]) => rows.map((group) => group.map((slot) => slot.id));

  it('divides the slots into body, hair and clothing in catalog order', () => {
    const rows = ['body', 'skin', 'hair', 'hair_color', 'beard', 'outfit_color'].map(row);
    expect(ids(appearanceGroups(rows))).toEqual([
      ['body', 'skin'],
      ['hair', 'hair_color', 'beard'],
      ['outfit_color'],
    ]);
  });

  it('puts an unknown slot last and leaves out empty groups', () => {
    expect(ids(appearanceGroups(['cloak', 'body', 'outfit_color'].map(row)))).toEqual([
      ['body'],
      ['cloak', 'outfit_color'],
    ]);
    expect(appearanceGroups([])).toEqual([]);
  });

  it('loses no row of a real catalog', () => {
    const rows = appearanceRows(META, 'class.warden', {});
    expect(appearanceGroups(rows).flat()).toHaveLength(rows.length);
  });

  it('gives a pair two equal columns, more options three', () => {
    expect([1, 2, 3, 5].map(chipColumns)).toEqual([2, 2, 3, 3]);
  });
});

describe('the beard belongs to one of the bodies', () => {
  const beard: AppearanceSlotRow['id'] = 'beard';
  const meta: typeof META = {
    classes: META.classes.map((one) => ({
      ...one,
      appearanceDefaults: {
        ...one.appearanceDefaults,
        beard: one.id === WARDEN ? 'full' : 'none',
      },
    })),
    appearance: {
      slots: [
        ...META.appearance.slots,
        {
          id: beard,
          kind: 'part',
          nameKey: 'ui.appearance.slot.beard',
          options: [
            { id: 'none', nameKey: 'appearance.beard.none' },
            { id: 'full', nameKey: 'appearance.beard.full', bodies: ['sturdy'] },
          ],
        },
      ],
    },
  };
  const man = defaultSelection(meta, WARDEN);
  const rowIds = (selection: Record<string, string>) =>
    appearanceRows(meta, WARDEN, selection).map(({ id }) => id);

  it('a woman gets no beard and no row for it, a man has both choices', () => {
    expect(man.beard).toBe('full');
    expect(rowIds(man)).toContain(beard);
    const woman = selectOption(meta, WARDEN, man, 'body', 'slender');
    expect(woman).toEqual({ ...man, body: 'slender', beard: 'none' });
    expect(rowIds(woman)).not.toContain(beard);
    expect(selectOption(meta, WARDEN, woman, beard, 'full')).toEqual(woman);
    expect(appearanceRows(meta, WARDEN, woman)[0]?.options.map(({ id }) => id)).toEqual([
      'sturdy',
      'slender',
    ]);
  });

  it('chance never draws one either', () => {
    let seed = 7;
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    const drawn = Array.from({ length: 300 }, () => randomSelection(meta, WARDEN, random));
    const beards = (body: string) =>
      new Set(drawn.filter((look) => look.body === body).map((look) => look.beard));
    expect([...beards('slender')]).toEqual(['none']);
    expect([...beards('sturdy')].sort()).toEqual(['full', 'none']);
  });
});
