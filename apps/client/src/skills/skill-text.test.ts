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
