import type { SkillCatalogEntry, SkillCatalogEffect } from '@ronnage/content-schema';
import { afterEach, describe, expect, it } from 'vitest';
import { setOwnStep } from '../party/own-body';
import { resultLines, skillResults, type OwnNumbers, type ResultRules } from './skill-results';

const RULES = {
  combat: {
    defense_constant: 50,
    damage_variance: 0.15,
    crit_chance: 0.08,
    crit_multiplier: 1.75,
    min_damage: 1,
  },
  skills: { miss_chance: 0.03, magic_crit_chance: 0.05, heal_variance: 0.1 },
} as unknown as ResultRules;
const OWN: OwnNumbers = { level: 2, patk: 50, pdef: 40, matk: 100, mdef: 40 };
const FOES: [number, number][] = [
  [0, 0],
  [50, 0],
];
const skill = (effects: SkillCatalogEffect[], more: Partial<SkillCatalogEntry> = {}) =>
  ({ effects, ...more }) as SkillCatalogEntry;
const damage = { kind: 'damage', school: 'physical', power: 20, scaling: 1 } as const;
const hot = { kind: 'hot', school: null, power: 5, scaling: 0.1, ticks: 4, intervalS: 2 } as const;
const of = (entry: SkillCatalogEntry, own = OWN, foes: typeof FOES | undefined = FOES) =>
  skillResults(entry, own, foes, RULES);

describe('what a skill does in the own hands', () => {
  afterEach(() => setOwnStep(null));

  it('a blow is reckoned against an ordinary creature of the own level', () => {
    // (20 + 50) × 50 / (50 + 50)
    expect(of(skill([damage]))).toEqual([{ kind: 'damage', amount: 35, times: 1, seconds: 0 }]);
    expect(of(skill([damage]), { ...OWN, level: 1 })[0]?.amount).toBe(70);
    // Over the highest creature the highest one counts; in step with a friend the body of the own character fights his creatures.
    expect(of(skill([damage]), { ...OWN, level: 9 })[0]?.amount).toBe(35);
    setOwnStep({ body: 1, name: 'Miki' });
    expect(of(skill([damage]))[0]?.amount).toBe(70);
  });

  it('a mark that strikes again says how often, a wound and healing say all of it', () => {
    const pulses = { ground: { pulses: 4 } } as Partial<SkillCatalogEntry>;
    expect(of(skill([damage], pulses))[0]).toMatchObject({ amount: 35, times: 4 });
    const dot = {
      kind: 'dot',
      school: 'physical',
      power: 10,
      scaling: 0,
      ticks: 6,
      intervalS: 1.5,
    } as const;
    expect(of(skill([dot]))).toEqual([{ kind: 'wound', amount: 30, times: 1, seconds: 9 }]);
    const heal = { kind: 'heal', power: 10, scaling: 0.5 } as const;
    expect(of(skill([heal, hot]))).toEqual([{ kind: 'heal', amount: 120, times: 1, seconds: 8 }]);
  });

  it('a shield is what it takes; what only slows or calls has no number', () => {
    const shield = { kind: 'shield', power: 8, scaling: 0.5, stat: 'pdef', durationS: 8 } as const;
    expect(of(skill([shield]))).toEqual([{ kind: 'shield', amount: 28, times: 1, seconds: 0 }]);
    expect(of(skill([{ kind: 'taunt', radiusM: 8, maxTargets: 4 }]))).toEqual([]);
  });

  it('says nothing it cannot know: no creatures, no own numbers, no rules', () => {
    expect(of(skill([damage]), OWN, [])).toEqual([]);
    const t = (key: string, params?: object) => `${key} ${JSON.stringify(params)}`;
    const catalog = { gcdS: 1, hotbarSlots: 10, skills: {}, classes: {}, foes: FOES };
    expect(resultLines(skill([damage]), null, catalog, t, RULES)).toEqual([]);
    expect(resultLines(skill([damage]), OWN, catalog, t, null)).toEqual([]);
    expect(resultLines(skill([damage]), OWN, catalog, t, RULES)).toEqual([
      'ui.skill_result.damage {"amount":35,"times":1,"seconds":0}',
    ]);
  });
});
