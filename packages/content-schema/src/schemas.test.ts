import { describe, expect, it } from 'vitest';
import {
  DropTableSchema,
  I18nCatalogSchema,
  I18nKey,
  ItemSchema,
  MobId,
  MobSchema,
  SkillSchema,
  ZoneSchema,
} from './index';

const weapon = {
  id: 'item.oak_cudgel',
  name_key: 'item.oak_cudgel.name',
  type: 'weapon',
  slot: 'right_hand',
  stats: { patk: 9 },
  price: 300,
  stackable: false,
};

const mob = {
  id: 'mob.thornback_boar',
  name_key: 'mob.thornback_boar.name',
  level: 3,
  appearance: { model: 'boar', color: '#6b4a2f', scale: 1 },
  stats: {
    hp: 120,
    mp: 0,
    patk: 14,
    pdef: 20,
    matk: 0,
    mdef: 12,
    atk_speed: 1.1,
    move_speed: 4,
    attack_range: 1.8,
  },
  ai: { type: 'aggressive', aggro_range: 6, leash_range: 20 },
  xp: 60,
  sp: 4,
  respawn_s: 30,
};

const issuePaths = (result: { success: boolean; error?: { issues: { path: PropertyKey[] }[] } }) =>
  result.error?.issues.map((issue) => issue.path.join('.')) ?? [];

describe('content ids', () => {
  it('requires <prefix>.<snake_case>', () => {
    expect(MobId.parse('mob.thornback_boar')).toBe('mob.thornback_boar');
    for (const bad of ['item.thornback_boar', 'mob.Thornback', 'mob.', 'mob.a__b', 'thornback']) {
      expect(MobId.safeParse(bad).success, bad).toBe(false);
    }
  });

  it('requires dotted snake_case i18n keys', () => {
    expect(I18nKey.safeParse('ui.players_online').success).toBe(true);
    expect(I18nKey.safeParse('title').success).toBe(false);
    expect(I18nKey.safeParse('ui.Title').success).toBe(false);
  });
});

describe('MobSchema', () => {
  it('accepts a valid mob', () => {
    expect(MobSchema.safeParse(mob).success).toBe(true);
  });

  it('rejects unknown keys and leash shorter than aggro range', () => {
    expect(issuePaths(MobSchema.safeParse({ ...mob, hp: 5 }))).toEqual(['']);
    const leash = MobSchema.safeParse({ ...mob, ai: { ...mob.ai, leash_range: 2 } });
    expect(issuePaths(leash)).toEqual(['ai.leash_range']);
  });
});

describe('ItemSchema', () => {
  it('applies defaults', () => {
    const item = ItemSchema.parse(weapon);
    expect(item.grade).toBe('none');
    expect(item.enchantable).toBe(false);
  });

  it('enforces type-specific fields', () => {
    expect(issuePaths(ItemSchema.safeParse({ ...weapon, slot: undefined }))).toEqual(['slot']);
    expect(issuePaths(ItemSchema.safeParse({ ...weapon, stackable: true }))).toEqual(['stackable']);
    const potion = { ...weapon, type: 'consumable', slot: undefined, stats: undefined };
    expect(issuePaths(ItemSchema.safeParse(potion))).toEqual(['use']);
    expect(
      ItemSchema.safeParse({ ...potion, use: { kind: 'restore_hp', amount: 50 } }).success,
    ).toBe(true);
  });
});

describe('SkillSchema', () => {
  const level = { req_char_level: 1, mp_cost: 8, cooldown_s: 5, cast_s: 0, range: 2.5, power: 20 };
  const skill = {
    id: 'skill.heavy_blow',
    name_key: 'skill.heavy_blow.name',
    classes: ['class.warden'],
    levels: [
      { level: 1, ...level },
      { level: 2, ...level, req_char_level: 4 },
    ],
    effect: { kind: 'physical_damage', scaling: 'patk' },
  };

  it('accepts consecutive levels', () => {
    expect(SkillSchema.safeParse(skill).success).toBe(true);
  });

  it('rejects gaps and decreasing level requirements', () => {
    const gap = {
      ...skill,
      levels: [
        { level: 1, ...level },
        { level: 3, ...level },
      ],
    };
    expect(issuePaths(SkillSchema.safeParse(gap))).toEqual(['levels.1.level']);
    const decreasing = {
      ...skill,
      levels: [
        { level: 1, ...level, req_char_level: 5 },
        { level: 2, ...level, req_char_level: 3 },
      ],
    };
    expect(issuePaths(SkillSchema.safeParse(decreasing))).toEqual(['levels.1.req_char_level']);
  });
});

describe('DropTableSchema', () => {
  it('rejects min > max in entries and currency', () => {
    const table = {
      id: 'drop.thornback_boar',
      currency: { min: 10, max: 5, chance: 0.5 },
      groups: [{ chance: 0.3, items: [{ item: 'item.boar_hide', min: 3, max: 1, weight: 1 }] }],
    };
    expect(issuePaths(DropTableSchema.safeParse(table)).sort()).toEqual([
      'currency.max',
      'groups.0.items.0.max',
    ]);
  });
});

describe('ZoneSchema', () => {
  const zone = {
    id: 'zone.greenhollow',
    name_key: 'zone.greenhollow.name',
    size: { width: 100, depth: 50 },
    spawn_point: { x: 50, z: 25 },
    spawns: [{ mob: 'mob.thornback_boar', count: 2, center: { x: 10, z: 10 }, radius: 5 }],
  };

  it('defaults npcs and accepts points inside the zone', () => {
    expect(ZoneSchema.parse(zone).npcs).toEqual([]);
  });

  it('rejects points outside the zone', () => {
    const outside = {
      ...zone,
      spawn_point: { x: 101, z: 0 },
      npcs: [{ name_key: 'npc.vesna.name', position: { x: 1, z: -1 } }],
    };
    expect(issuePaths(ZoneSchema.safeParse(outside))).toEqual(['spawn_point', 'npcs.0.position']);
  });
});

describe('I18nCatalogSchema', () => {
  it('rejects invalid keys and empty texts', () => {
    expect(I18nCatalogSchema.safeParse({ 'app.title': 'RonnAge' }).success).toBe(true);
    expect(I18nCatalogSchema.safeParse({ Title: 'x' }).success).toBe(false);
    expect(I18nCatalogSchema.safeParse({ 'app.title': '' }).success).toBe(false);
  });
});
