import type { AppearanceCatalog, ClassAppearance } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import {
  appearanceRulesOf,
  appearanceSlotOrder,
  defaultAppearance,
  resolveAppearance,
  validateAppearance,
  type AppearanceRules,
} from './appearance';

/** Test-only catalog (the real one lives in content/appearance.yaml). */
const catalog: AppearanceCatalog = {
  slots: [
    { id: 'body', kind: 'body', name_key: 'ui.appearance.slot.body' },
    { id: 'skin', kind: 'tint', target: 'skin', name_key: 'ui.appearance.slot.skin' },
    { id: 'hair', kind: 'part', name_key: 'ui.appearance.slot.hair' },
    { id: 'cloak', kind: 'tint', target: 'outfit', name_key: 'ui.appearance.slot.outfit_color' },
  ],
  options: {
    body: [
      { id: 'sturdy', name_key: 'a.b.s', deprecated: false, model: 'asset.body_sturdy' },
      { id: 'slender', name_key: 'a.b.l', deprecated: false, model: 'asset.body_slender' },
    ],
    skin: [
      { id: 'old', name_key: 'a.s.o', deprecated: true, color: '#000000' },
      { id: 'fair', name_key: 'a.s.f', deprecated: false, color: '#eeccaa' },
      { id: 'tan', name_key: 'a.s.t', deprecated: false, color: '#aa7755' },
    ],
    hair: [
      { id: 'none', name_key: 'a.h.n', deprecated: false },
      { id: 'long', name_key: 'a.h.l', deprecated: false, parts: ['asset.hair_long'] },
      {
        id: 'crest',
        name_key: 'a.h.c',
        deprecated: false,
        classes: ['class.warden'],
        parts: ['asset.hair_crest'],
      },
    ],
    cloak: [
      {
        id: 'mage_only',
        name_key: 'a.c.m',
        deprecated: false,
        classes: ['class.mage'],
        color: '#0000ff',
      },
      { id: 'grey', name_key: 'a.c.g', deprecated: false, color: '#888888' },
    ],
  },
  outfits: { plain: { parts_by_body: { sturdy: ['asset.o_s'], slender: ['asset.o_l'] } } },
};

const look = (defaults: Record<string, string>): { appearance: ClassAppearance } => ({
  appearance: { color: '#123456', outfit: 'plain', attack_anim: 'melee', defaults },
});

const rules: AppearanceRules = appearanceRulesOf({
  appearance: catalog,
  classes: {
    'class.warden': look({ body: 'sturdy', skin: 'fair', hair: 'crest', cloak: 'grey' }),
    'class.mage': look({ body: 'slender', skin: 'tan', hair: 'long', cloak: 'mage_only' }),
    // Broken defaults (content-build reports them): fall back to the first offered option.
    'class.odd': look({ skin: 'old', hair: 'crest', cloak: 'nope' }),
  },
});

describe('appearanceRulesOf / appearanceSlotOrder', () => {
  it('keeps the catalog order and class limits', () => {
    expect(appearanceSlotOrder(rules)).toEqual(['body', 'skin', 'hair', 'cloak']);
    expect(rules.slots[2]?.options.map((option) => option.id)).toEqual(['none', 'long', 'crest']);
    expect(rules.slots[2]?.options[2]?.classes).toEqual(['class.warden']);
    expect(rules.slots[1]?.options[0]?.deprecated).toBe(true);
    expect(rules.defaults['class.mage']).toEqual({
      body: 'slender',
      skin: 'tan',
      hair: 'long',
      cloak: 'mage_only',
    });
  });

  it('gives a slot without options an empty list', () => {
    const sparse = appearanceRulesOf({
      appearance: { ...catalog, options: { body: catalog.options.body ?? [] } },
      classes: {},
    });
    expect(sparse.slots.map((slot) => slot.options.length)).toEqual([2, 0, 0, 0]);
    expect(defaultAppearance(sparse, 'class.warden')).toEqual({ body: 'sturdy' });
  });
});

describe('defaultAppearance', () => {
  it('returns the class defaults in catalog order', () => {
    const warden = defaultAppearance(rules, 'class.warden');
    expect(warden).toEqual({ body: 'sturdy', skin: 'fair', hair: 'crest', cloak: 'grey' });
    expect(Object.keys(warden)).toEqual(['body', 'skin', 'hair', 'cloak']);
  });

  it('replaces deprecated, disallowed or unknown defaults by the first offered option', () => {
    expect(defaultAppearance(rules, 'class.odd')).toEqual({
      body: 'sturdy',
      skin: 'fair',
      hair: 'none',
      cloak: 'grey',
    });
  });

  it('works for a class without defaults', () => {
    expect(defaultAppearance(rules, 'unknown_class')).toEqual({
      body: 'sturdy',
      skin: 'fair',
      hair: 'none',
      cloak: 'grey',
    });
  });
});

describe('validateAppearance', () => {
  it('fills every slot with the class default when nothing is requested', () => {
    expect(validateAppearance(undefined, rules, 'class.mage')).toEqual({
      ok: true,
      appearance: { body: 'slender', skin: 'tan', hair: 'long', cloak: 'mage_only' },
    });
    expect(validateAppearance({}, rules, 'class.warden')).toEqual({
      ok: true,
      appearance: defaultAppearance(rules, 'class.warden'),
    });
  });

  it('keeps explicit valid choices and fills the rest, in catalog order', () => {
    const result = validateAppearance({ cloak: 'grey', body: 'slender' }, rules, 'class.mage');
    expect(result).toEqual({
      ok: true,
      appearance: { body: 'slender', skin: 'tan', hair: 'long', cloak: 'grey' },
    });
    if (result.ok)
      expect(Object.keys(result.appearance)).toEqual(['body', 'skin', 'hair', 'cloak']);
  });

  it('rejects an unknown slot with its id', () => {
    expect(validateAppearance({ wings: 'big' }, rules, 'class.warden')).toEqual({
      ok: false,
      slot: 'wings',
    });
  });

  it('rejects unknown, deprecated and class-disallowed options with the slot id', () => {
    expect(validateAppearance({ skin: 'green' }, rules, 'class.warden')).toEqual({
      ok: false,
      slot: 'skin',
    });
    expect(validateAppearance({ skin: 'old' }, rules, 'class.warden')).toEqual({
      ok: false,
      slot: 'skin',
    });
    expect(validateAppearance({ hair: 'crest' }, rules, 'class.mage')).toEqual({
      ok: false,
      slot: 'hair',
    });
    expect(validateAppearance({ hair: 'crest' }, rules, 'class.warden').ok).toBe(true);
  });

  it('ignores inherited properties and rejects prototype-like keys', () => {
    const inherited = Object.create({ skin: 'green' }) as Record<string, string>;
    expect(validateAppearance(inherited, rules, 'class.warden')).toEqual({
      ok: true,
      appearance: defaultAppearance(rules, 'class.warden'),
    });
    expect(validateAppearance({ constructor: 'x' }, rules, 'class.warden')).toEqual({
      ok: false,
      slot: 'constructor',
    });
  });

  it('rejects a non-object request without throwing', () => {
    expect(validateAppearance('body=sturdy' as never, rules, 'class.warden')).toEqual({
      ok: false,
    });
    expect(validateAppearance(null as never, rules, 'class.warden')).toEqual({ ok: false });
  });
});

describe('resolveAppearance', () => {
  it('resolves an empty stored value (pre-M4.3 row) to the class defaults', () => {
    expect(resolveAppearance({}, rules, 'class.mage')).toEqual(
      defaultAppearance(rules, 'class.mage'),
    );
    expect(resolveAppearance(undefined, rules, 'class.mage')).toEqual(
      defaultAppearance(rules, 'class.mage'),
    );
  });

  it('keeps valid and deprecated options, drops unknown slots, falls back per slot', () => {
    expect(
      resolveAppearance(
        { body: 'slender', skin: 'old', hair: 'crest', cloak: 42, wings: 'big' },
        rules,
        'class.mage',
      ),
    ).toEqual({ body: 'slender', skin: 'old', hair: 'long', cloak: 'mage_only' });
  });

  it('returns slots in catalog order', () => {
    const resolved = resolveAppearance({ cloak: 'grey', hair: 'none' }, rules, 'class.warden');
    expect(Object.keys(resolved)).toEqual(['body', 'skin', 'hair', 'cloak']);
  });

  it('ignores inherited properties', () => {
    const inherited = Object.create({ skin: 'tan' }) as Record<string, unknown>;
    expect(resolveAppearance(inherited, rules, 'class.warden').skin).toBe('fair');
  });

  it('is idempotent and a validated selection resolves to itself', () => {
    const validated = validateAppearance({ skin: 'tan', hair: 'none' }, rules, 'class.warden');
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;
    const resolved = resolveAppearance(validated.appearance, rules, 'class.warden');
    expect(resolved).toEqual(validated.appearance);
    expect(resolveAppearance(resolved, rules, 'class.warden')).toEqual(resolved);
  });
});

/** Deterministic PRNG (mulberry32) for the junk property test. */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function junk(random: () => number, depth = 0): unknown {
  const pick = Math.floor(random() * 10);
  const word = () =>
    [
      'body',
      'skin',
      'hair',
      'cloak',
      'sturdy',
      'fair',
      'old',
      'crest',
      '__proto__',
      'constructor',
      '',
      'x'.repeat(40),
    ][Math.floor(random() * 12)] ?? '';
  switch (pick) {
    case 0:
      return undefined;
    case 1:
      return null;
    case 2:
      return random() * 1000 - 500;
    case 3:
      return word();
    case 4:
      return random() < 0.5;
    case 5:
      return depth > 2 ? [] : [junk(random, depth + 1), junk(random, depth + 1)];
    default: {
      const value: Record<string, unknown> = {};
      const size = Math.floor(random() * 6);
      for (let index = 0; index < size; index++) {
        value[word()] = depth > 2 ? word() : junk(random, depth + 1);
      }
      return value;
    }
  }
}

describe('appearance rules on random junk (seeded)', () => {
  it('never throws and always returns a complete, valid selection', () => {
    const random = mulberry32(0x5eed_4a43);
    const classIds = ['class.warden', 'class.mage', 'class.odd', 'nobody'];
    for (let round = 0; round < 2000; round++) {
      const value = junk(random);
      const classId = classIds[round % classIds.length] ?? 'warden';
      const resolved = resolveAppearance(value, rules, classId);
      expect(Object.keys(resolved)).toEqual(appearanceSlotOrder(rules));
      for (const slot of rules.slots) {
        expect(slot.options.some((option) => option.id === resolved[slot.id])).toBe(true);
      }
      const validated = validateAppearance(value as Record<string, string>, rules, classId);
      if (validated.ok) {
        expect(resolveAppearance(validated.appearance, rules, classId)).toEqual(
          validated.appearance,
        );
      }
    }
  });
});

describe('what goes with one body only', () => {
  const bearded = appearanceRulesOf({
    appearance: {
      ...catalog,
      slots: [
        ...catalog.slots,
        { id: 'beard', kind: 'part', name_key: 'ui.appearance.slot.beard' },
      ],
      options: {
        ...catalog.options,
        beard: [
          { id: 'none', name_key: 'a.d.n', deprecated: false },
          { id: 'full', name_key: 'a.d.f', deprecated: false, bodies: ['sturdy'] },
        ],
      },
    },
    classes: { 'class.warden': look({ body: 'sturdy', beard: 'full' }) },
  });
  const beardOf = (body: string, beard?: string) => {
    const asked = { body, ...(beard === undefined ? {} : { beard }) };
    const made = validateAppearance(asked, bearded, 'class.warden');
    return [
      made.ok ? made.appearance.beard : 'refused',
      resolveAppearance(asked, bearded, 'class.warden').beard,
    ];
  };

  it('a woman has no beard: not by the default of the class, not by a stored or a sent choice', () => {
    expect(beardOf('slender')).toEqual(['none', 'none']);
    expect(beardOf('slender', 'full')).toEqual(['none', 'none']);
    expect(beardOf('sturdy')).toEqual(['full', 'full']);
    expect(beardOf('sturdy', 'full')).toEqual(['full', 'full']);
    expect(beardOf('sturdy', 'none')).toEqual(['none', 'none']);
  });

  it('an option nobody knows is still refused, whatever the body', () => {
    expect(validateAppearance({ body: 'slender', beard: 'x' }, bearded, 'class.warden').ok).toBe(
      false,
    );
  });
});
