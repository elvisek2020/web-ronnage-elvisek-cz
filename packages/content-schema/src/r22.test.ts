/** R2.2 (docs/milestones/R2.md §11): what the schema lets a skill and a creature say since then, tried on what the lanes will write. */
import { describe, expect, it } from 'vitest';
import { mobPeopleOf } from './mob-people';
import { MobSchema, type Mob } from './schemas';
import { skillCatalogOf } from './skill-catalog';
import { SkillSchema, type Skill } from './skills';
import {
  voiceAssetId,
  voiceCallOf,
  voiceCatalogOf,
  voiceLineOf,
  voiceTextKey,
} from './voice-catalog';

const physical = { kind: 'damage', school: 'physical' };
const magic = { kind: 'damage', school: 'magic' };

/** The six skills of the classes and those of the Popeláři with something new (§11, §12). */
const SKILLS = {
  charge: {
    level_required: 16,
    range_m: 12,
    effects: [
      { kind: 'dash', min_m: 4, stop_m: 1.6, speed_mps: 18 },
      { ...physical, power: 12, scaling: 0.8 },
    ],
  },
  finisher: {
    level_required: 18,
    range_m: 2.5,
    only_if: { hp_below: 0.35, or_staggered: true },
    effects: [{ ...physical, power: 26, scaling: 1.7 }],
  },
  oath: {
    level_required: 20,
    target: 'self',
    range_m: 0,
    effects: [
      {
        kind: 'buff',
        modifiers: [{ stat: 'patk', factor: 1.25 }],
        duration_s: 15,
        area: { kind: 'circle', r: 12, max_targets: 8 },
      },
      {
        kind: 'hot',
        power: 8,
        scaling: 0.3,
        ticks: 6,
        interval_s: 2,
        area: { kind: 'circle', r: 12, max_targets: 8 },
      },
    ],
  },
  chain: {
    level_required: 16,
    cast_time_s: 1.5,
    range_m: 18,
    effects: [{ ...magic, power: 18, scaling: 1.05, jump: { range_m: 8, shares: [0.7, 0.5] } }],
  },
  step: {
    level_required: 18,
    target: 'self',
    range_m: 0,
    effects: [
      { kind: 'cleanse', what: ['root'] },
      { kind: 'blink', distance_m: 8 },
    ],
  },
  choir: {
    level_required: 20,
    cast_time_s: 2,
    range_m: 18,
    ground: {
      shape: { kind: 'circle', r: 5 },
      at: 'target',
      pulses: 4,
      every_s: 1.5,
      max_targets: 6,
    },
    effects: [{ ...magic, power: 16, scaling: 0.8 }],
  },
  bell: {
    cast_time_s: 3,
    range_m: 20,
    interruptible: true,
    effects: [
      {
        kind: 'buff',
        on: 'self',
        modifiers: [{ stat: 'patk', factor: 1.2 }],
        duration_s: 10,
        area: { kind: 'circle', r: 10, max_targets: 7 },
      },
    ],
  },
} as const;

const skillOf = (icon: keyof typeof SKILLS, patch: object = {}) => ({
  id: `skill.test_${icon}`,
  name_key: 'skill.test.name',
  desc_key: 'skill.test.desc',
  icon,
  level_required: 1,
  mp_cost: 0,
  cooldown_s: 8,
  cast_time_s: 0,
  target: 'enemy',
  ...SKILLS[icon],
  ...patch,
});
/** "" = accepted, else the paths that were refused. */
const refused = (icon: keyof typeof SKILLS, patch: object = {}) =>
  SkillSchema.safeParse(skillOf(icon, patch))
    .error?.issues.map(({ path }) => path.join('.'))
    .join(' ') ?? '';

describe('skills', () => {
  it.each(Object.keys(SKILLS) as (keyof typeof SKILLS)[])(
    '%s can be written as designed',
    (icon) => {
      expect(refused(icon)).toBe('');
    },
  );

  it('a run is no use from its own range, a condition needs somebody to look at', () => {
    expect(refused('charge', { range_m: 4 })).toBe('effects.0.min_m');
    expect(refused('finisher', { only_if: { or_staggered: true } })).toBe('only_if.hp_below');
    expect(refused('finisher', { only_if: { hp_below: 1 } })).toBe('only_if.hp_below');
    expect(refused('oath', { only_if: { hp_below: 0.3 } })).toBe('only_if');
  });

  it('help for the people around begins at the caster', () => {
    const { effects } = SKILLS.oath;
    // At somebody else it would be two different circles.
    expect(refused('oath', { target: 'ally', range_m: 9 })).toBe('effects.0.area effects.1.area');
    expect(
      refused('oath', { target: 'ally', range_m: 9, effects: [{ ...effects[0], on: 'self' }] }),
    ).toBe('');
    const cone = { ...effects[0], area: { kind: 'cone', r: 5, deg: 90, max_targets: 3 } };
    expect(refused('oath', { effects: [cone] })).not.toBe('');
  });

  it('a jump begins at the target, a blink is for the caster alone', () => {
    const [spark] = SKILLS.chain.effects;
    expect(refused('chain', { target: 'self', range_m: 0 })).toBe('effects.0.jump effects.0.kind');
    expect(refused('chain', { ground: SKILLS.choir.ground })).toBe('effects.0.jump');
    expect(refused('chain', { effects: [{ ...spark, jump: { range_m: 8, shares: [] } }] })).toBe(
      'effects.0.jump.shares',
    );
    expect(refused('step', { target: 'enemy', range_m: 8 })).toBe('effects.1.kind effects.0.kind');
  });

  it('a mark that strikes again says how often and when, and is no trap', () => {
    const { ground } = SKILLS.choir;
    const { every_s: _every, ...once } = ground;
    expect(refused('choir', { ground: once })).toBe('ground.pulses');
    expect(refused('choir', { ground: { ...ground, leaves: { hazard: 'ember', s: 3 } } })).toBe(
      'ground.pulses',
    );
    const trap = { ...ground, arm_s: 1, wait_s: 9 };
    expect(refused('choir', { ground: trap, cast_time_s: 0 })).toBe('ground.pulses');
  });

  it('reach the client with everything a tooltip and a button need', () => {
    const skills = Object.fromEntries(
      (Object.keys(SKILLS) as (keyof typeof SKILLS)[]).map((icon): [string, Skill] => [
        icon,
        SkillSchema.parse(skillOf(icon)),
      ]),
    );
    const catalog = skillCatalogOf({
      skills,
      classes: {},
      balance: { skills: { gcd_s: 1, hotbar_slots: 20 } },
    }).skills;
    expect(catalog.finisher?.onlyIf).toEqual({ hpBelow: 0.35, orStaggered: true });
    expect(catalog.charge).not.toHaveProperty('onlyIf');
    expect(catalog.charge?.effects[0]).toEqual({ kind: 'dash', minM: 4 });
    expect(catalog.oath?.effects).toEqual([
      expect.objectContaining({ kind: 'buff', area: { kind: 'circle', r: 12, max_targets: 8 } }),
      expect.objectContaining({ kind: 'hot', area: { kind: 'circle', r: 12, max_targets: 8 } }),
    ]);
    expect(catalog.chain?.effects[0]).toMatchObject({ jump: { range_m: 8, shares: [0.7, 0.5] } });
    expect(catalog.step?.effects[1]).toEqual({ kind: 'blink', distanceM: 8 });
    expect(catalog.choir?.ground).toEqual(SKILLS.choir.ground);
  });
});

const person = {
  class: 'class.warden',
  body: 'sturdy',
  hair: 'long',
  hair_color: 'black',
  skin_color: '#8d8078',
  worn: { chest: 'item.ashen_armor' },
};
const mob = (patch: object = {}, ai: object = {}) => ({
  id: 'mob.test_stoker',
  name_key: 'mob.test_stoker.name',
  level: 17,
  appearance: { model: 'person', color: '#4a4440', person },
  stats: {
    hp: 775,
    mp: 0,
    patk: 46,
    pdef: 44,
    matk: 46,
    mdef: 35,
    atk_speed: 0.7,
    move_speed: 5,
    attack_range: 2,
  },
  ai: { type: 'aggressive', aggro_range: 8, leash_range: 30, ...ai },
  xp: 1,
  sp: 1,
  respawn_s: 35,
  ...patch,
});
const parsed = (raw: object): Mob => MobSchema.parse(raw);
const wrong = (raw: object) =>
  MobSchema.safeParse(raw).error?.issues.map(({ path }) => path.join('.')) ?? [];

describe('a creature that is a person', () => {
  it('has a person exactly when its model says so', () => {
    expect(wrong(mob())).toEqual([]);
    const wolf = { model: 'wolf', color: '#4a4440' };
    expect(wrong(mob({ appearance: wolf }))).toEqual([]);
    expect(wrong(mob({ appearance: { ...wolf, person } }))).toEqual(['appearance.person']);
    expect(wrong(mob({ appearance: { model: 'person', color: '#4a4440' } }))).toEqual([
      'appearance.person',
    ]);
  });

  it('falls unless it is said to flee, and is found by its template', () => {
    const calls = {
      fight: [{ text_key: 'mob_call.a.call1' }],
      flee: { text_key: 'mob_call.a.flee' },
    };
    const flees = { ...person, defeat: 'flee', scarf: '#6f6a66', calls };
    const look = { model: 'person', color: '#4a4440' };
    const people = mobPeopleOf({
      'mob.b': parsed(mob({ appearance: { ...look, person: flees } })),
      'mob.a': parsed(mob()),
      'mob.wolf': parsed(mob({ appearance: { model: 'wolf', color: '#4a4440' } })),
    });
    expect(Object.keys(people)).toEqual(['mob.a', 'mob.b']);
    expect(people['mob.a']).toEqual({ ...person, defeat: 'fall' });
    expect(people['mob.b']).toEqual(flees);
  });

  it('belongs to a band, stays near its place and takes its time between two skills', () => {
    const own = { pack_call: { radius_m: 8, band: 'ash_people' }, wander_m: 1.5, skill_gap_s: 6 };
    expect(parsed(mob({}, own)).ai).toMatchObject(own);
    expect(wrong(mob({}, { wander_m: 0 }))).toEqual([]);
    expect(wrong(mob({}, { wander_m: 21, skill_gap_s: 0 }))).toEqual([
      'ai.wander_m',
      'ai.skill_gap_s',
    ]);
    expect(wrong(mob({}, { pack_call: { radius_m: 8, band: 'Ash people' } }))).toEqual([
      'ai.pack_call.band',
    ]);
  });
});

describe('shouts', () => {
  const CALL = 'mob_call.ash_raider_f.call1';
  const rules = {
    repeat_s: 60,
    max_wait_ms: 400,
    fade_ms: 250,
    volume: 1,
    duck: { music: 0.5, ambient: 0.7, in_ms: 150, out_ms: 600 },
    keep_clips: 12,
  };
  const calls = { radius_m: 20, chance: 0.5, gap_s: 12, show_s: 2.5 };

  it('have a key, a text and a clip of their own', () => {
    expect(voiceCallOf(CALL)).toEqual({ voice: 'ash_raider_f', call: 'call1' });
    expect(voiceCallOf('mob_call.ash_raider_f.first')).toBeNull();
    expect(voiceLineOf(CALL)).toBeNull();
    expect(voiceAssetId(CALL)).toBe('asset.voice_ash_raider_f_call1');
    expect(voiceTextKey('ash_raider_f.call1')).toBe(CALL);
    expect(voiceTextKey('ash_master.flee')).toBe('mob_call.ash_master.flee');
    expect(voiceTextKey('hermit_ignac.quest')).toBe('npc_text.hermit_ignac.quest');
    expect(voiceAssetId('npc_text.hermit_ignac.quest')).toBe('asset.voice_hermit_ignac_quest');
  });

  it('reach the client beside the greetings, with or without clips', () => {
    const lines = { [CALL]: 'Do ohně s tím!' };
    const files = { 'asset.voice_ash_raider_f_call1': { file: 'audio/voices/a.m4a' } };
    expect(voiceCatalogOf({ voices: { rules, calls, lines }, assets: { files } })).toEqual({
      rules,
      people: {},
      calls: { rules: calls, clips: { [CALL]: 'voices/a.m4a' } },
    });
    expect(voiceCatalogOf({ voices: { rules, calls, lines: {} } })?.calls?.clips).toEqual({});
    expect(voiceCatalogOf({ voices: { rules, lines: {} } })).toBeNull();
  });
});
