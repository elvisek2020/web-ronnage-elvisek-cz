/** R3: „Given a wall of rank 1 and so many points, then the next button, its price and what is missing; the notice comes once.“ */
import { describe, expect, it } from 'vitest';
import { TEST_BRANCH_GUIDE } from './answers-fixture';
import { becameEnough, isAffordable, lessonOf } from './learn';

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
      next: { rank: 2, form: 'skill.come_here', sp: 25_000, missing: 5000 },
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
