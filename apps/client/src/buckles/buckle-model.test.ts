import { describe, expect, it } from 'vitest';
import { buckleObstacle, buckleSum, leadingPlace, placeOf, stepName } from './buckle-model';
import { testBuckles } from './buckles-fixture';

const RULES = testBuckles();
const CLASS = 'class.trace';
const lines = (stats: readonly { stat: string; value: { params?: object } }[]) =>
  stats.map(({ stat, value }) => `${stat} ${String(Object.values(value.params ?? {})[0])}`);

describe('what the window says about a buckle (V3)', () => {
  it('the step now, what the next one adds and its one price', () => {
    const { step, next } = placeOf(RULES, CLASS, { right_hand: 2 }, 'right_hand');
    expect([step, next?.step, next?.gold, next?.grains]).toEqual([2, 3, 300, 2]);
    expect(lines(next!.adds)).toEqual(['patk +3', 'max_hp +2']);
    expect(placeOf(RULES, CLASS, {}, 'head')).toMatchObject({ step: 0, next: { step: 1 } });
    expect(placeOf(RULES, CLASS, { head: 3 }, 'head')).toMatchObject({ step: 3, next: null });
  });

  it('a class the content forgot has prices and no numbers', () => {
    expect(placeOf(RULES, 'class.other', {}, 'head').next?.adds).toEqual([]);
    expect(buckleSum(RULES, 'class.other', { head: 3 })).toEqual([]);
  });

  it('sums all places, or the steps of one', () => {
    const steps = { right_hand: 3, head: 2 };
    expect(lines(buckleSum(RULES, CLASS, steps))).toEqual(['patk +7', 'pdef +2', 'max_hp +6']);
    expect(lines(buckleSum(RULES, CLASS, steps, 'head'))).toEqual(['pdef +2', 'max_hp +4']);
    expect(buckleSum(RULES, CLASS, steps, 'feet')).toEqual([]);
    expect(buckleSum(RULES, CLASS, {})).toEqual([]);
  });

  it('begins at the least tempered place, the weapon before the others', () => {
    expect(leadingPlace(RULES, {})).toBe('right_hand');
    expect(leadingPlace(RULES, { right_hand: 1 })).toBe('left_hand');
    const whole = { right_hand: 3, left_hand: 3, head: 3, chest: 2, legs: 3, hands: 3, feet: 3 };
    expect(leadingPlace(RULES, whole)).toBe('chest');
    expect(leadingPlace(RULES, { ...whole, chest: 3 })).toBe('right_hand');
  });

  it('why not, in the words and the order of the server', () => {
    const next = { gold: 60, grains: 2 };
    const why = (gold: number, grains: number, level = 5) =>
      buckleObstacle(RULES, next, { gold, grains, level });
    expect(why(60, 2)).toBeNull();
    expect(why(0, 0, 4)).toEqual({ i18nKey: 'error.buckles.level_too_low', params: { level: 5 } });
    expect(why(50, 0)).toEqual({
      ...{ i18nKey: 'error.buckles.not_enough_gold', params: { missing: 10 } },
    });
    expect(why(60, 1)).toEqual({
      ...{ i18nKey: 'error.buckles.not_enough_grains', params: { missing: 1 } },
    });
  });

  it('steps have Roman numbers', () => {
    expect([0, 1, 3, 9].map(stepName)).toEqual(['', 'I', 'III', 'IX']);
  });
});
