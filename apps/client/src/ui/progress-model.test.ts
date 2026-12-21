import type { StatsMessage } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import { levelIncreased, statsPanelModel, xpBarModel } from './progress-model';

const STATS: StatsMessage = {
  level: 2,
  attributes: { str: 12, dex: 11, con: 13, int: 8, wis: 9, will: 10 },
  maxHp: 159,
  maxMp: 47,
  patk: 23,
  pdef: 18,
  matk: 7,
  mdef: 11,
  atkSpeed: 1.08,
  critChance: 0.112,
  attackRange: 1.8,
};

describe('xpBarModel', () => {
  it('fills by xp / xpToNext with a floored percent label', () => {
    expect(xpBarModel({ level: 1, xp: 25, xpToNext: 100, sp: 0 })).toEqual({
      fillPct: 25,
      labelKey: 'ui.progress.xp_bar',
      labelParams: { xp: 25, max: 100, pct: 0.25 },
      atCap: false,
    });
    const almost = xpBarModel({ level: 1, xp: 999, xpToNext: 1000, sp: 0 });
    expect(almost.labelParams?.pct).toBe(0.99);
    expect(almost.fillPct).toBeCloseTo(99.9);
  });

  it('clamps overfull progress', () => {
    expect(xpBarModel({ level: 1, xp: 250, xpToNext: 100, sp: 0 }).fillPct).toBe(100);
  });

  it('shows a full bar and the cap text at the level cap', () => {
    expect(xpBarModel({ level: 20, xp: 0, xpToNext: 0, sp: 9 })).toEqual({
      fillPct: 100,
      labelKey: 'ui.progress.xp_max_level',
      atCap: true,
    });
  });
});

describe('statsPanelModel', () => {
  it('lists level and SP, six attributes and the combat stats', () => {
    const sections = statsPanelModel(STATS, { level: 2, xp: 5, xpToNext: 528, sp: 7 });
    expect(sections.map((s) => s.titleKey)).toEqual([
      null,
      'ui.stats.section_attributes',
      'ui.stats.section_combat',
    ]);
    expect(sections[0]?.rows).toEqual([
      { labelKey: 'ui.stats.level', value: 2 },
      { labelKey: 'ui.stats.sp', value: 7 },
    ]);
    expect(sections[1]?.rows.map((r) => [r.labelKey, r.shortKey, r.value])).toEqual([
      ['ui.stats.attr.str', 'ui.stats.attr_short.str', 12],
      ['ui.stats.attr.dex', 'ui.stats.attr_short.dex', 11],
      ['ui.stats.attr.con', 'ui.stats.attr_short.con', 13],
      ['ui.stats.attr.int', 'ui.stats.attr_short.int', 8],
      ['ui.stats.attr.wis', 'ui.stats.attr_short.wis', 9],
      ['ui.stats.attr.will', 'ui.stats.attr_short.will', 10],
    ]);
    const combat = sections[2]?.rows ?? [];
    expect(combat).toHaveLength(9);
    expect(combat[0]).toEqual({ labelKey: 'ui.stats.max_hp', value: 159 });
    expect(combat.find((r) => r.labelKey === 'ui.stats.crit')?.value).toEqual({
      key: 'ui.stats.crit_value',
      params: { value: 0.112 },
    });
  });

  it('works with only one of the messages', () => {
    expect(statsPanelModel(null, null)).toEqual([{ titleKey: null, rows: [] }]);
    expect(statsPanelModel(null, { level: 3, xp: 0, xpToNext: 10, sp: 1 })).toEqual([
      {
        titleKey: null,
        rows: [
          { labelKey: 'ui.stats.level', value: 3 },
          { labelKey: 'ui.stats.sp', value: 1 },
        ],
      },
    ]);
    const onlyStats = statsPanelModel(STATS, null);
    expect(onlyStats[0]?.rows).toEqual([{ labelKey: 'ui.stats.level', value: 2 }]);
    expect(onlyStats).toHaveLength(3);
  });

  it('prefers the progress level over a stale stats level', () => {
    const sections = statsPanelModel(STATS, { level: 3, xp: 0, xpToNext: 10, sp: 0 });
    expect(sections[0]?.rows[0]?.value).toBe(3);
  });
});

describe('levelIncreased', () => {
  it('detects only an increase of a known level', () => {
    expect(levelIncreased(1, 2)).toBe(true);
    expect(levelIncreased(1, 5)).toBe(true);
    expect(levelIncreased(2, 2)).toBe(false);
    expect(levelIncreased(3, 2)).toBe(false);
    expect(levelIncreased(undefined, 4)).toBe(false);
    expect(levelIncreased(0, 4)).toBe(false);
  });
});
