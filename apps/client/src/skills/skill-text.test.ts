import type { SkillCatalogEntry } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import type { MessageParams } from '../i18n/translator';
import { TEST_SKILL_CATALOG } from './catalog';
import {
  effectLines,
  modifierValueText,
  modifiersText,
  scalingPct,
  skillStatsLines,
  skillTooltipLines,
} from './skill-text';

/** Stub translator: `key{a=1,b=2}`. */
const t = (key: string, params?: MessageParams) =>
  params
    ? `${key}{${Object.entries(params)
        .map(([k, v]) => `${k}=${v}`)
        .join(',')}}`
    : key;

const skill = (id: string) => {
  const entry = TEST_SKILL_CATALOG.skills[id];
  if (!entry) throw new Error(id);
  return entry;
};

describe('skill texts', () => {
  it('formats modifiers as signed percentages with a Czech space', () => {
    expect(modifierValueText(1.35)).toBe('+35\u00a0%');
    expect(modifierValueText(0.6)).toBe('\u221240\u00a0%');
    expect(modifierValueText(1)).toBe('0\u00a0%');
    expect(scalingPct(1.2)).toBe(120);
    expect(
      modifiersText(
        [
          { stat: 'pdef', factor: 1.35 },
          { stat: 'zzz', factor: 0.5 },
        ],
        t,
      ),
    ).toBe(
      'ui.skills.mod_entry{stat=ui.skills.stat_pdef,value=+35\u00a0%}, ui.skills.mod_entry{stat=zzz,value=\u221250\u00a0%}',
    );
  });

  it('describes every effect kind', () => {
    expect(effectLines({ kind: 'damage', school: 'magic', power: 16, scaling: 1 }, t)).toEqual([
      'ui.skills.effect_damage_magic{power=16,scaling=100}',
    ]);
    expect(effectLines({ kind: 'heal', power: 10, scaling: 0.5 }, t)).toEqual([
      'ui.skills.effect_heal{power=10,scaling=50}',
    ]);
    expect(
      effectLines(
        {
          kind: 'debuff',
          on: 'target',
          modifiers: [{ stat: 'move_speed', factor: 0.5 }],
          root: true,
          durationS: 6,
        },
        t,
      ),
    ).toHaveLength(2);
    expect(
      effectLines({ kind: 'debuff', on: 'target', modifiers: [], root: true, durationS: 2.5 }, t),
    ).toEqual(['ui.skills.effect_root{seconds=2.5}']);
    expect(
      effectLines({ kind: 'hot', school: null, power: 9, scaling: 0.2, ticks: 5, intervalS: 2 }, t),
    ).toEqual(['ui.skills.effect_hot{ticks=5,interval=2}']);
    expect(effectLines({ kind: 'taunt', radiusM: 8, maxTargets: 4 }, t)).toEqual([
      'ui.skills.effect_taunt{count=4,meters=8}',
    ]);
  });

  it('R2.1: a line for each of the new kinds', () => {
    const line = (effect: Parameters<typeof effectLines>[0]) => effectLines(effect, t);
    expect(line({ kind: 'interrupt', staggerS: 2 })).toEqual([
      'ui.skillbar.effect_interrupt{seconds=2}',
    ]);
    expect(line({ kind: 'shield', power: 20, scaling: 0.6, stat: 'pdef', durationS: 8 })).toEqual([
      'ui.skillbar.effect_shield{seconds=8,power=20,scaling=60,stat=pdef}',
    ]);
    expect(line({ kind: 'cleanse', what: ['root', 'slow'], immuneS: 4 })).toEqual([
      'ui.skillbar.effect_cleanse{what=both,kept=yes,seconds=4}',
    ]);
    expect(line({ kind: 'cleanse', what: ['slow'], immuneS: 0 })).toEqual([
      'ui.skillbar.effect_cleanse{what=slow,kept=no,seconds=0}',
    ]);
    expect(line({ kind: 'dash', minM: 4 })).toEqual(['ui.skillbar.effect_dash{meters=4}']);
    const area = { kind: 'cone', r: 3.5, deg: 140, max_targets: 4 } as const;
    expect(line({ kind: 'damage', school: 'physical', power: 14, scaling: 0.9, area })).toEqual([
      'ui.skills.effect_damage_physical{power=14,scaling=90}',
      'ui.skillbar.area{shape=cone,meters=3.5,count=4}',
    ]);
  });

  it('R2.2: whom it reaches beside its target, when it strikes again, and when it works at all', () => {
    const line = (effect: Parameters<typeof effectLines>[0]) => effectLines(effect, t);
    expect(line({ kind: 'blink', distanceM: 8 })).toEqual(['ui.skillbar.effect_blink{meters=8}']);
    const spark = { kind: 'damage', school: 'magic', power: 18, scaling: 1.05 } as const;
    expect(line({ ...spark, jump: { range_m: 8, shares: [0.7, 0.5] } })[1]).toBe(
      'ui.skillbar.jump{count=2,meters=8,shares=70\u00a0%, 50\u00a0%}',
    );
    const area = { kind: 'circle', r: 12, max_targets: 8 } as const;
    const around = 'ui.skillbar.people_around{count=8,meters=12}';
    const buff = { kind: 'buff', on: 'target', root: false, durationS: 15, area } as const;
    expect(line({ ...buff, modifiers: [{ stat: 'patk', factor: 1.25 }] }).at(-1)).toBe(around);
    const hot = { kind: 'hot', school: null, power: 8, scaling: 0.3, ticks: 6 } as const;
    expect(line({ ...hot, intervalS: 2, area }).at(-1)).toBe(around);

    const plain = skill('skill.spark_rune');
    const finisher = { ...plain, onlyIf: { hpBelow: 0.35, orStaggered: true } };
    expect(skillTooltipLines(finisher, t)[4]).toBe('ui.skillbar.only_if{percent=35,staggered=yes}');
    const ground = {
      shape: { kind: 'circle', r: 5 },
      at: 'target',
      pulses: 4,
      every_s: 1.5,
    } as const;
    expect(skillTooltipLines({ ...plain, ground }, t)[5]).toBe(
      'ui.skillbar.pulses{count=4,seconds=1.5,limited=no,targets=0}',
    );
    const few = { ...ground, max_targets: 6 };
    expect(skillTooltipLines({ ...plain, ground: few }, t)[5]).toBe(
      'ui.skillbar.pulses{count=4,seconds=1.5,limited=yes,targets=6}',
    );
  });

  it('R2.1: a blow around the caster and a trap are not „Na sebe“, a cast that can be broken says so', () => {
    const self = skill('skill.iron_skin');
    const area = { kind: 'circle', r: 5, max_targets: 4 } as const;
    const damage = { kind: 'damage', school: 'physical', power: 1, scaling: 1 } as const;
    const target = (patch: object) => skillStatsLines({ ...self, ...patch }, t).at(-1);
    expect(target({ effects: [{ ...damage, area }] })).toBe(
      'ui.skillbar.target_area{shape=circle}',
    );
    const trap = {
      ...self,
      interruptible: true as const,
      ground: { shape: { kind: 'circle', r: 2.5 }, at: 'self', arm_s: 1, wait_s: 20 } as const,
      effects: [damage],
    };
    expect(target(trap)).toBe('ui.skillbar.target_ground');
    expect(skillTooltipLines(trap, t).slice(4)).toEqual([
      'ui.skillbar.trap{meters=2.5,arm=1,wait=20}',
      'ui.skills.effect_damage_physical{power=1,scaling=100}',
      'ui.skillbar.interruptible',
    ]);
    const mark = {
      ...trap,
      ground: { shape: { kind: 'line', len: 14, w: 3 }, at: 'self' } as const,
    };
    expect(skillTooltipLines(mark, t)[4]).toBe(
      'ui.skillbar.ground{shape=line,meters=14,width=3,inner=0}',
    );
  });

  it('says what only the skills of a branch do (R3)', () => {
    const lines = (effect: Parameters<typeof effectLines>[0]) => effectLines(effect, t).slice(1);
    const area = { kind: 'circle', r: 5, max_targets: 10 } as const;
    const damage = { kind: 'damage', school: 'magic', power: 1, scaling: 1 } as const;
    expect(lines({ ...damage, perRune: { within_s: 8, share: 0.35, max: 3 } })).toEqual([
      'ui.answers.effect_rune{seconds=8,percent=35,max=3}',
    ]);
    expect(lines({ ...damage, perAbsorbed: { within_s: 6, cap: 160 } })).toEqual([
      'ui.answers.effect_absorbed{seconds=6,cap=160}',
    ]);
    const shield = { kind: 'shield', power: 1, scaling: 1, stat: 'pdef', durationS: 3 } as const;
    expect(lines({ ...shield, area, holdsStaggerS: 1.5 })).toEqual([
      'ui.skillbar.people_around{count=10,meters=5}',
      'ui.answers.effect_holds{seconds=1.5}',
    ]);
    const dot = { kind: 'dot', school: 'physical', power: 1, scaling: 1 } as const;
    const onEndReady = ['skill.charge', 'skill.finisher'];
    expect(lines({ ...dot, ticks: 6, intervalS: 1.5, onEndReady })).toEqual([
      'ui.answers.effect_wound{skills=skill.charge.name, skill.finisher.name}',
    ]);
    expect(effectLines({ kind: 'ready', skills: ['skill.brace'], ifTurned: 3 }, t)).toEqual([
      'ui.answers.effect_ready{skills=skill.brace.name,turned=3}',
    ]);
    expect(effectLines({ kind: 'exposed', takes: 1.3, durationS: 8 }, t)).toEqual([
      'ui.answers.effect_exposed{seconds=8,percent=30}',
    ]);
    expect(effectLines({ kind: 'mana', power: 2 }, t)).toEqual(['ui.answers.effect_mana{power=2}']);

    const light: SkillCatalogEntry = {
      ...skill('skill.iron_skin'),
      ground: { shape: { kind: 'circle', r: 5 }, at: 'self', pulses: 6, every_s: 2, friends: true },
    };
    expect(skillTooltipLines(light, t).slice(4, 6)).toEqual([
      'ui.answers.light{meters=5}',
      'ui.answers.light_pulses{count=6,seconds=2,limited=no,targets=0}',
    ]);
    expect(skillStatsLines({ ...skill('skill.ward_rune'), ally: 'weakest' }, t).at(-1)).toBe(
      'ui.answers.target_weakest',
    );
  });

  it('numbers line: no range for self skills, instant vs cast time', () => {
    expect(skillStatsLines(skill('skill.iron_skin'), t)).toEqual([
      'ui.skills.mp_cost{mp=8}',
      'ui.skills.cooldown{seconds=20}',
      'ui.skills.instant',
      'ui.skills.target_self',
    ]);
    expect(skillStatsLines(skill('skill.spark_rune'), t)).toEqual([
      'ui.skills.mp_cost{mp=8}',
      'ui.skills.cooldown{seconds=2}',
      'ui.skills.cast_time{seconds=1.5}',
      'ui.skills.range{meters=18}',
      'ui.skills.target_enemy',
    ]);
  });

  it('tooltip: name, level, numbers, description, effects', () => {
    const lines = skillTooltipLines(skill('skill.heavy_blow'), t);
    expect(lines[0]).toBe('skill.heavy_blow.name');
    expect(lines[1]).toBe('ui.skills.level_required{level=1}');
    expect(lines[3]).toBe('skill.heavy_blow.desc');
    expect(lines.at(-1)).toBe('ui.skills.effect_damage_physical{power=14,scaling=120}');
  });
});
