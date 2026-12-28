/** R3: „Given a wall of rank 1 and so many points, then the next button, its price and what is missing; the notice comes once.“ */
import { describe, expect, it } from 'vitest';
import { TEST_BRANCH_GUIDE, withDeeper } from './answers-fixture';
import { becameEnough, isAffordable, knowsAll, lessonOf, nextRuleOf, wordsOf } from './learn';

const GUIDE = {
  ...TEST_BRANCH_GUIDE,
  question: { quest: 'quest.two_shadows', candle: 'item.candle' },
};
const lesson = (rank: number, points: number | null, answer: 'stay' | null = 'stay') =>
  lessonOf(GUIDE, 'class.warden', { answer, rank }, points);

describe('the three buttons of the own answer', () => {
  it('one price at a time, and how much is missing', () => {
    expect(lesson(1, 20_000)).toMatchObject({
      nameKey: 'branch.wall.name',
      points: 20_000,
      buttons: [
        { rank: 1, form: 'skill.brace', state: 'learned', sp: null },
        { rank: 2, form: 'skill.come_here', state: 'next', sp: 25_000 },
        { rank: 3, form: 'skill.give_back', state: 'later', sp: 50_000 },
      ],
      deeper: [],
      next: { rank: 2, form: 'skill.come_here', sp: 25_000, missing: 5000, fromLevel: null },
    });
    expect(lesson(2, 60_000)!.next).toMatchObject({ rank: 3, sp: 50_000, missing: 0 });
    expect(lesson(2, null)!.next!.missing).toBe(0);
    expect(lesson(3, 60_000)!.next).toBeNull();
  });

  it('nothing without an own answer, and nothing in R3.1', () => {
    expect(lesson(0, 0, null)).toBeNull();
    expect(lessonOf(GUIDE, 'class.warden', null, 0)).toBeNull();
    expect(lessonOf(TEST_BRANCH_GUIDE, 'class.warden', { answer: 'stay', rank: 1 }, 0)).toBeNull();
  });

  it('can be paid only with points that are known', () => {
    expect([lesson(1, 24_999), lesson(1, null), lesson(3, 90_000), null].map(isAffordable)).toEqual(
      [false, false, false, false],
    );
    expect(isAffordable(lesson(1, 25_000))).toBe(true);
  });

  it('the points become enough once: not for whoever comes with them, nor right after a button', () => {
    expect(becameEnough(lesson(1, 24_000), lesson(1, 25_000))).toBe(true);
    expect(becameEnough(lesson(1, 25_000), lesson(1, 26_000))).toBe(false);
    expect(becameEnough(null, lesson(1, 90_000))).toBe(false);
    expect(becameEnough(lesson(1, null), lesson(1, 90_000))).toBe(false);
    // `progress` with the points gone comes before `branch_state` with the button.
    expect(becameEnough(lesson(1, 90_000), lesson(1, 65_000))).toBe(false);
    expect(becameEnough(lesson(1, 65_000), lesson(2, 65_000))).toBe(false);
    expect(becameEnough(lesson(2, 60_000), null)).toBe(false);
  });
});

describe('P6: the rules behind the buttons', () => {
  const deeper = (open: number, rank: number, points: number | null, level: number | null) =>
    lessonOf(withDeeper(GUIDE, open), 'class.warden', { answer: 'stay', rank }, points, level)!;

  it('asleep nothing is different, whatever somebody has bought before', () => {
    for (const rank of [1, 2, 3])
      expect(deeper(3, rank, 200_000, 23)).toEqual(lesson(rank, 200_000));
    const waits = deeper(3, 5, 200_000, 23);
    expect([waits.next, waits.deeper]).toEqual([null, []]);
    expect(waits.buttons.map(({ state }) => state)).toEqual(['learned', 'learned', 'learned']);
    expect(isAffordable(waits)).toBe(false);
  });

  it('open they stand behind the buttons, the next one says what is missing', () => {
    const now = deeper(5, 4, 40_000, 21);
    expect(now.deeper).toMatchObject([
      { rank: 4, form: 'skill.brace', nameKey: 'branch.wall.rank_4.name', state: 'learned' },
      { rank: 5, form: 'skill.come_here', level: 22, sp: 45_000, state: 'next' },
    ]);
    expect(now.next).toEqual({
      ...{ rank: 5, form: 'skill.come_here', sp: 45_000 },
      ...{ missing: 5000, fromLevel: 22 },
    });
    expect(deeper(5, 5, 90_000, 23).next).toBeNull();
    expect(deeper(6, 1, 90_000, 23).deeper.map(({ state }) => state)).toEqual([
      'later',
      'later',
      'later',
    ]);
  });

  it('a button or a rule comes next, a level that is missing is said of each, and „everything“ means every rule', () => {
    const now = deeper(6, 4, 90_000, 21);
    expect(now.deeper.map(({ fromLevel }) => fromLevel)).toEqual([null, 22, 23]);
    expect(nextRuleOf(now)?.nameKey).toBe('branch.wall.rank_5.name');
    expect(wordsOf(nextRuleOf(now)!)).toEqual({
      name_key: 'branch.wall.rank_5.name',
      desc_key: 'branch.wall.rank_5.desc',
      rule: { kind: 'one_rune_is_enough' },
    });
    expect(nextRuleOf(deeper(6, 2, 90_000, 23))).toBeNull();
    const all = [
      deeper(6, 6, 0, 23),
      deeper(4, 4, 0, 23),
      deeper(3, 3, 0, 23),
      deeper(3, 6, 0, 23),
    ];
    expect(all.map(knowsAll)).toEqual([true, false, false, false]);
  });

  it('the points alone are not enough, and the level can be the last thing missing', () => {
    const [low, high] = [deeper(6, 3, 30_000, 20), deeper(6, 3, 30_000, 21)];
    expect([low, high].map(isAffordable)).toEqual([false, true]);
    // The level is not known yet.
    expect(isAffordable(deeper(6, 3, 30_000, null))).toBe(false);
    expect(becameEnough(low, high)).toBe(true);
    expect(becameEnough(high, high)).toBe(false);
    expect(becameEnough(deeper(6, 3, 10, 20), low)).toBe(false);
  });
});
