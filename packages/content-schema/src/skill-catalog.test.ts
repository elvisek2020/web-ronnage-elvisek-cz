import { describe, expect, it } from 'vitest';
import { skillCatalogOf, type SkillCatalogSource } from './skill-catalog';
import { SkillSchema, type Skill } from './skills';

const parse = (raw: object): Skill =>
  SkillSchema.parse({
    name_key: 'skill.x.name',
    desc_key: 'skill.x.desc',
    level_required: 1,
    mp_cost: 0,
    cooldown_s: 0,
    cast_time_s: 0,
    ...raw,
  });

const strike = parse({
  id: 'skill.b_strike',
  name_key: 'skill.b_strike.name',
  desc_key: 'skill.b_strike.desc',
  icon: 'strike',
  level_required: 1,
  mp_cost: 6,
  cooldown_s: 6,
  range_m: 2.5,
  target: 'enemy',
  effects: [
    { kind: 'damage', school: 'physical', power: 14, scaling: 1.2 },
    {
      kind: 'debuff',
      modifiers: [{ stat: 'move_speed', factor: 0.6 }],
      duration_s: 5,
    },
    { kind: 'dot', school: 'magic', power: 3, scaling: 0.2, ticks: 3, interval_s: 1 },
    { kind: 'buff', on: 'self', modifiers: [{ stat: 'pdef', factor: 1.1 }], duration_s: 4 },
  ],
});

const shout = parse({
  id: 'skill.a_shout',
  icon: 'shout',
  vfx: 'guard',
  level_required: 3,
  mp_cost: 10,
  cooldown_s: 18,
  range_m: 0,
  target: 'self',
  effects: [
    { kind: 'taunt', radius_m: 8, max_targets: 4 },
    { kind: 'hot', power: 6, scaling: 0.35, ticks: 5, interval_s: 2 },
  ],
});

const mend = parse({
  id: 'skill.c_mend',
  icon: 'mending',
  vfx: 'nature',
  cast_time_s: 1,
  range_m: 18,
  target: 'ally',
  effects: [{ kind: 'heal', power: 10, scaling: 0.5 }],
});

const web = parse({
  id: 'skill.d_web',
  icon: 'web',
  range_m: 8,
  target: 'enemy',
  effects: [{ kind: 'debuff', root: true, duration_s: 2.5 }],
});

const source: SkillCatalogSource = {
  // Insertion order deliberately unsorted.
  skills: { [web.id]: web, [strike.id]: strike, [mend.id]: mend, [shout.id]: shout },
  classes: {
    'class.z_mage': { skills: ['skill.c_mend'] },
    'class.a_fighter': { skills: ['skill.b_strike', 'skill.a_shout'] },
    'class.m_empty': { skills: [] },
  },
  balance: { skills: { gcd_s: 1, hotbar_slots: 5 } },
};

describe('skillCatalogOf', () => {
  it('copies the global cooldown and the hotbar size', () => {
    const catalog = skillCatalogOf(source);
    expect(catalog.gcdS).toBe(1);
    expect(catalog.hotbarSlots).toBe(5);
  });

  it('sorts skills and classes by id and keeps every skill (mob-only included)', () => {
    const catalog = skillCatalogOf(source);
    expect(Object.keys(catalog.skills)).toEqual([
      'skill.a_shout',
      'skill.b_strike',
      'skill.c_mend',
      'skill.d_web',
    ]);
    expect(Object.keys(catalog.classes)).toEqual([
      'class.a_fighter',
      'class.m_empty',
      'class.z_mage',
    ]);
  });

  it('keeps each class list in skill book order (not sorted) as a copy', () => {
    const catalog = skillCatalogOf(source);
    expect(catalog.classes['class.a_fighter']).toEqual(['skill.b_strike', 'skill.a_shout']);
    expect(catalog.classes['class.m_empty']).toEqual([]);
    catalog.classes['class.a_fighter']?.push('skill.x');
    expect(source.classes['class.a_fighter']?.skills).toHaveLength(2);
  });

  it('maps the skill fields to camelCase presentation data', () => {
    expect(skillCatalogOf(source).skills['skill.c_mend']).toEqual({
      id: 'skill.c_mend',
      nameKey: 'skill.x.name',
      descKey: 'skill.x.desc',
      icon: 'mending',
      vfx: 'nature',
      levelRequired: 1,
      mpCost: 0,
      cooldownS: 0,
      castTimeS: 1,
      rangeM: 18,
      target: 'ally',
      effects: [{ kind: 'heal', power: 10, scaling: 0.5 }],
    });
    // vfx default from the schema
    expect(skillCatalogOf(source).skills['skill.b_strike']?.vfx).toBe('physical');
  });

  it('summarises every effect kind with numbers only', () => {
    const { skills } = skillCatalogOf(source);
    expect(skills['skill.b_strike']?.effects).toEqual([
      { kind: 'damage', school: 'physical', power: 14, scaling: 1.2 },
      {
        kind: 'debuff',
        on: 'target',
        modifiers: [{ stat: 'move_speed', factor: 0.6 }],
        root: false,
        durationS: 5,
      },
      { kind: 'dot', school: 'magic', power: 3, scaling: 0.2, ticks: 3, intervalS: 1 },
      {
        kind: 'buff',
        on: 'self',
        modifiers: [{ stat: 'pdef', factor: 1.1 }],
        root: false,
        durationS: 4,
      },
    ]);
    expect(skills['skill.a_shout']?.effects).toEqual([
      { kind: 'taunt', radiusM: 8, maxTargets: 4 },
      { kind: 'hot', school: null, power: 6, scaling: 0.35, ticks: 5, intervalS: 2 },
    ]);
    expect(skills['skill.d_web']?.effects).toEqual([
      { kind: 'debuff', on: 'target', modifiers: [], root: true, durationS: 2.5 },
    ]);
  });

  it('is deterministic and JSON-serialisable (baked into the client build)', () => {
    const a = JSON.stringify(skillCatalogOf(source));
    const reordered: SkillCatalogSource = {
      ...source,
      skills: Object.fromEntries(Object.entries(source.skills).reverse()),
      classes: Object.fromEntries(Object.entries(source.classes).reverse()),
    };
    expect(JSON.stringify(skillCatalogOf(reordered))).toBe(a);
    expect(JSON.parse(a)).toEqual(skillCatalogOf(source));
  });

  it('handles an empty bundle', () => {
    expect(
      skillCatalogOf({
        skills: {},
        classes: {},
        balance: { skills: { gcd_s: 0, hotbar_slots: 2 } },
      }),
    ).toEqual({ gcdS: 0, hotbarSlots: 2, skills: {}, classes: {} });
  });
});

describe('what a touch screen and the words of a blow need', () => {
  type Mobs = NonNullable<SkillCatalogSource['mobs']>;
  const mob = (level: number, pdef: number, more: object = {}) =>
    ({ level, rank: 'normal', ai: {}, stats: { pdef, mdef: pdef / 2 }, ...more }) as Mobs[string];
  const base = { skills: {}, classes: {}, balance: { skills: { gcd_s: 1, hotbar_slots: 10 } } };

  it('the wishes of the places are there only when a class has some', () => {
    const { thumb } = skillCatalogOf({
      ...base,
      classes: { 'class.a': { skills: [], thumb: [['skill.x']] }, 'class.b': { skills: [] } },
    });
    expect(thumb).toEqual({ 'class.a': [['skill.x']] });
    expect(skillCatalogOf(base)).not.toHaveProperty('thumb');
  });

  it('the ordinary creature of a level: the median of those that live around it, no strong one', () => {
    const { foes } = skillCatalogOf({
      ...base,
      mobs: {
        'mob.a': mob(1, 10),
        'mob.b': mob(2, 40),
        'mob.c': mob(2, 20),
        'mob.rare': mob(2, 500, { rank: 'rare' }),
        'mob.elite': mob(2, 500, { ai: { leash_reset: true } }),
        'mob.elsewhere': mob(2, 500),
        'mob.far': mob(6, 60),
      },
      zones: {
        'zone.x': {
          spawns: ['a', 'b', 'c', 'rare', 'elite', 'far'].map((name) => ({ mob: `mob.${name}` })),
        },
      } as unknown as NonNullable<SkillCatalogSource['zones']>,
    });
    // Level 4 lies two levels from all of them.
    expect(foes).toEqual([
      [20, 10],
      [20, 10],
      [30, 15],
      [40, 20],
      [60, 30],
      [60, 30],
    ]);
    expect(skillCatalogOf(base)).not.toHaveProperty('foes');
  });
});
