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
  icon: 'cudgel',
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
    // M5
    expect(item.rarity).toBe('common');
    expect(item.req_level).toBe(1);
  });

  it('M5: bounds stats, weapon slots and equipment-only fields', () => {
    expect(issuePaths(ItemSchema.safeParse({ ...weapon, stats: {} }))).toEqual(['stats']);
    expect(issuePaths(ItemSchema.safeParse({ ...weapon, stats: { atk_speed: 1 } }))).toContain(
      'stats',
    );
    expect(issuePaths(ItemSchema.safeParse({ ...weapon, slot: 'head' }))).toEqual(['slot']);
    expect(issuePaths(ItemSchema.safeParse({ ...weapon, icon: 'ring' }))).toEqual(['icon']);
    const hide = {
      id: 'item.boar_hide',
      name_key: 'item.boar_hide.name',
      type: 'material',
      icon: 'hide',
      price: 8,
      stackable: true,
    };
    expect(ItemSchema.safeParse(hide).success).toBe(true);
    expect(issuePaths(ItemSchema.safeParse({ ...hide, classes: ['class.warden'] }))).toEqual([
      'classes',
    ]);
    expect(issuePaths(ItemSchema.safeParse({ ...hide, visual: 'asset.staff' }))).toEqual([
      'visual',
    ]);
    // M6.5: a family of clothes only for what the body wears.
    expect(issuePaths(ItemSchema.safeParse({ ...hide, look: 'guild' }))).toEqual(['look']);
    const worn = { ...hide, type: 'armor', stackable: false, look: 'guild' };
    expect(issuePaths(ItemSchema.safeParse({ ...worn, slot: 'left_hand' }))).toEqual(['look']);
    expect(ItemSchema.safeParse({ ...worn, slot: 'chest' }).success).toBe(true);
    expect(ItemSchema.safeParse({ ...worn, slot: 'chest', look: 'Guild' }).success).toBe(false);
  });

  it('enforces type-specific fields', () => {
    expect(issuePaths(ItemSchema.safeParse({ ...weapon, slot: undefined }))).toEqual(['slot']);
    expect(issuePaths(ItemSchema.safeParse({ ...weapon, stackable: true }))).toEqual(['stackable']);
    const potion = {
      ...weapon,
      type: 'consumable',
      slot: undefined,
      stats: undefined,
      icon: 'potion_red',
    };
    // Without `use`: only the candle of the old lamp, content-build knows which one that is (r3.test.ts).
    expect(ItemSchema.safeParse(potion).success).toBe(true);
    const use = { kind: 'restore_hp', amount: 50 };
    expect(ItemSchema.safeParse({ ...potion, use }).success).toBe(true);
    expect(issuePaths(ItemSchema.safeParse({ ...potion, type: 'material', use }))).toEqual(['use']);
  });
});

describe('SkillSchema (M7)', () => {
  const skill = {
    id: 'skill.heavy_blow',
    name_key: 'skill.heavy_blow.name',
    desc_key: 'skill.heavy_blow.desc',
    icon: 'strike',
    level_required: 1,
    mp_cost: 6,
    cooldown_s: 6,
    cast_time_s: 0,
    range_m: 2.5,
    target: 'enemy',
    effects: [{ kind: 'damage', school: 'physical', power: 14, scaling: 1.2 }],
  };

  it('accepts a flat skill and fills defaults (vfx, effect on)', () => {
    const parsed = SkillSchema.parse(skill);
    expect(parsed.vfx).toBe('physical');
    expect(parsed.effects[0]?.on).toBe('target');
  });

  it('rejects the pre-M7 shape (classes/levels/effect)', () => {
    const old = { id: skill.id, name_key: skill.name_key, classes: ['class.warden'], levels: [] };
    expect(SkillSchema.safeParse(old).success).toBe(false);
  });

  it('checks target, range and effect recipients', () => {
    expect(issuePaths(SkillSchema.safeParse({ ...skill, target: 'self' }))).toEqual([
      'range_m',
      'effects.0.kind',
    ]);
    expect(issuePaths(SkillSchema.safeParse({ ...skill, range_m: 0 }))).toEqual(['range_m']);
    const heal = { kind: 'heal', power: 5, scaling: 0.5 };
    expect(issuePaths(SkillSchema.safeParse({ ...skill, effects: [heal] }))).toEqual([
      'effects.0.kind',
    ]);
    const selfDamage = { ...skill.effects[0], on: 'self' };
    expect(issuePaths(SkillSchema.safeParse({ ...skill, effects: [selfDamage] }))).toEqual([
      'effects.0.on',
    ]);
  });

  it('bounds modifier factors per stat and needs modifiers or root on a debuff', () => {
    const debuff = (extra: object) => ({
      ...skill,
      effects: [{ kind: 'debuff', duration_s: 5, ...extra }],
    });
    expect(SkillSchema.safeParse(debuff({ root: true })).success).toBe(true);
    expect(issuePaths(SkillSchema.safeParse(debuff({})))).toEqual(['effects.0.modifiers']);
    const slow = { stat: 'move_speed', factor: 0.5 };
    expect(SkillSchema.safeParse(debuff({ modifiers: [slow] })).success).toBe(true);
    const lowRegen = { stat: 'regen', factor: 0.5 };
    expect(issuePaths(SkillSchema.safeParse(debuff({ modifiers: [lowRegen] })))).toEqual([
      'effects.0.modifiers.0.factor',
    ]);
    const neutral = { stat: 'patk', factor: 1 };
    expect(issuePaths(SkillSchema.safeParse(debuff({ modifiers: [neutral] })))).toEqual([
      'effects.0.modifiers.0.factor',
    ]);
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
      npcs: [{ npc: 'npc.vesna', x: 1, z: -1, face: { x: 1, z: 1 } }],
    };
    expect(issuePaths(ZoneSchema.safeParse(outside))).toEqual(['spawn_point', 'npcs.0']);
  });
});

describe('I18nCatalogSchema', () => {
  it('rejects invalid keys and empty texts', () => {
    expect(I18nCatalogSchema.safeParse({ 'app.title': 'RonnAge' }).success).toBe(true);
    expect(I18nCatalogSchema.safeParse({ Title: 'x' }).success).toBe(false);
    expect(I18nCatalogSchema.safeParse({ 'app.title': '' }).success).toBe(false);
  });
});
