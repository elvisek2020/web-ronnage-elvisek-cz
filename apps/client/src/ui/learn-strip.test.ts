/** R3, P6: the card at the top of the skill book. */
import { afterEach, beforeEach, expect, it } from 'vitest';
import { TEST_BRANCH_GUIDE, withDeeper } from '../answers/answers-fixture';
import { lessonOf } from '../answers/learn';
import { spell } from '../quests/quest-fixture';
import { TEST_SKILL_CATALOG } from '../skills/catalog';
import { byClass, type FakeElement, find, findAll, installFakeDocument } from './admin/test-dom';
import { createLearnStrip } from './learn-strip';

const GUIDE = { ...TEST_BRANCH_GUIDE, question: { quest: 'quest.q', candle: 'item.candle' } };
const like = TEST_SKILL_CATALOG.skills['skill.heavy_blow']!;
const catalog = {
  ...TEST_SKILL_CATALOG,
  skills: Object.fromEntries(
    ['skill.brace', 'skill.come_here', 'skill.give_back'].map((id) => [id, { ...like, id }]),
  ),
};
beforeEach(() => installFakeDocument());
afterEach(() => void delete (globalThis as { document?: unknown }).document);

function show(open: number, rank: number, points: number, level: number) {
  const guide = withDeeper(GUIDE, open);
  const strip = createLearnStrip({ t: spell, catalog, own: () => null });
  strip.show(lessonOf(guide, 'class.warden', { answer: 'stay', rank }, points, level));
  const root = strip.element as unknown as FakeElement;
  return {
    lozenges: findAll(root, byClass('learn-strip__steps')).map((steps) =>
      steps.children.map((step) => step.className === 'is-learned'),
    ),
    titles: findAll(root, byClass('learn-strip__button')).map((tile) => tile.getAttribute('title')),
    note: find(root, byClass('learn-strip__note')).textContent,
  };
}

it('asleep there is no lozenge and no word of a rule', () => {
  const now = show(3, 5, 200_000, 23);
  expect(now.lozenges).toEqual([]);
  expect(now.titles.join()).not.toContain('rank_');
  expect(now.note).toBe('ui.branch.learn.no_more');
});

it('open every tile has two, the button and its rule, and the rule is in the tooltip', () => {
  const now = show(6, 4, 10_000, 21);
  expect(now.lozenges).toEqual([
    [true, true],
    [true, false],
    [true, false],
  ]);
  expect(now.titles[0]).toContain('branch.wall.rank_4.name: branch.wall.rank_4.desc');
  expect(now.note).toBe(
    'ui.branch.learn.from_level(22) · ui.branch.learn.where_deeper ui.branch.learn.cost(45000,10000)',
  );
  expect(show(6, 1, 0, 23).note).toContain('ui.branch.learn.where ui.branch.learn.cost(25000,0)');
  expect(show(6, 6, 0, 23).note).toBe('ui.branch.learn.all');
});
