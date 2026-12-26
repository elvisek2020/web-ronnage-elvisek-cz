import type { SkillCatalog } from '@ronnage/content-schema';
import { expect, it } from 'vitest';
import { TEST_SKILL_CATALOG } from '../skills/catalog';
import { RoundTrip } from './round-trip';
import { Shield } from './shield';

it('a shield holds until it is used up, over or dropped', () => {
  const shield = new Shield();
  expect(shield.at(0)).toMatchObject({ points: 0, remainingMs: 0, skillId: null });
  shield.set({ shield: 40, remainingMs: 8000 }, 1000);
  expect(shield.at(3000)).toMatchObject({ points: 40, remainingMs: 6000 });
  expect(shield.at(9000).points).toBe(0);
  shield.set({ shield: 0, remainingMs: 0 }, 3000);
  expect(shield.at(3000).points).toBe(0);
  shield.set({ shield: 40, remainingMs: 8000 }, 1000);
  shield.clear();
  expect(shield.at(1000).points).toBe(0);
});

it('the skill of a shield is the one of the class that lasts as long, and a new one is news once', () => {
  const like = TEST_SKILL_CATALOG.skills['skill.heavy_blow']!;
  const gives = (id: string, durationS: number) => ({
    ...like,
    id,
    effects: [{ kind: 'shield', power: 20, scaling: 1, stat: 'pdef', durationS } as const],
  });
  const catalog: SkillCatalog = {
    ...TEST_SKILL_CATALOG,
    skills: { 'skill.long': gives('skill.long', 10), 'skill.short': gives('skill.short', 4) },
    classes: { 'class.a': ['skill.long', 'skill.short'] },
  };
  const shield = new Shield(catalog, { own: () => catalog.classes['class.a']!, friends: [] });
  expect(shield.set({ shield: 40, remainingMs: 10_000 }, 0)).toBe(true);
  expect(shield.at(0)).toMatchObject({ skillId: 'skill.long', totalMs: 10_000 });
  // Worn down: the same one.
  expect(shield.set({ shield: 12, remainingMs: 3000 }, 7000)).toBe(false);
  expect(shield.at(7000).skillId).toBe('skill.long');
  expect(shield.set({ shield: 30, remainingMs: 4000 }, 8000)).toBe(true);
  expect(shield.at(8000).skillId).toBe('skill.short');
  // Told again after `self`.
  shield.clear();
  expect(shield.set({ shield: 30, remainingMs: 2000 }, 10_000)).toBe(false);
});

it('the round trip: the middle of the last five, held in 0-300 ms, asked for seldom', () => {
  const answers: ((ms: number) => void)[] = [];
  const line = new RoundTrip((answer) => void answers.push(answer));
  // Nothing is known yet.
  expect(line.ms).toBe(100);
  let now = 0;
  const say = (ms: number) => {
    line.update((now += 500));
    answers.at(-1)!(ms);
  };
  for (const ms of [40, 900, 50]) say(ms);
  expect(line.ms).toBe(50);
  for (const ms of [400, 420, 440, 460, 480]) say(ms);
  expect(line.ms).toBe(300);
  const asked = answers.length;
  line.update((now += 1000));
  expect(answers).toHaveLength(asked);
  line.update((now += 4000));
  expect(answers).toHaveLength(asked + 1);
  answers.at(-1)!(Number.NaN);
  expect(line.ms).toBe(300);
  line.reset();
  expect(line.ms).toBe(100);
});

it('R3: the shield of a changed button, and one that a friend gives', () => {
  const like = TEST_SKILL_CATALOG.skills['skill.heavy_blow']!;
  const gives = (id: string, durationS: number) => ({
    ...like,
    id,
    effects: [{ kind: 'shield', power: 20, scaling: 1, stat: 'pdef', durationS } as const],
  });
  const catalog: SkillCatalog = {
    ...TEST_SKILL_CATALOG,
    skills: {
      'skill.stance': gives('skill.stance', 6),
      'skill.brace': gives('skill.brace', 3),
      'skill.lent': gives('skill.lent', 8),
      'skill.light': gives('skill.light', 2.3),
    },
  };
  let own = ['skill.stance'];
  const shield = new Shield(catalog, { own: () => own, friends: ['skill.lent', 'skill.light'] });
  expect(shield.set({ shield: 40, remainingMs: 6000 }, 0)).toBe(true);
  expect(shield.at(0).skillId).toBe('skill.stance');
  shield.clear();
  // The own ones would have begun long ago, the one of the friend begins now.
  expect(shield.set({ shield: 90, remainingMs: 8000 }, 10_000)).toBe(true);
  expect(shield.at(10_000)).toMatchObject({ skillId: 'skill.lent', totalMs: 8000 });
  shield.clear();
  expect(shield.set({ shield: 20, remainingMs: 2300 }, 20_000)).toBe(true);
  expect(shield.at(20_000).skillId).toBe('skill.light');
  shield.clear();
  own = ['skill.brace'];
  expect(shield.set({ shield: 200, remainingMs: 3000 }, 30_000)).toBe(true);
  expect(shield.at(30_000).skillId).toBe('skill.brace');
});
