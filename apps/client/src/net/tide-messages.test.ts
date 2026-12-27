import { expect, it } from 'vitest';
import { toFindFound, toFinds, toTideCarry } from './tide-messages';

it('tide_carry: four seconds and a direction, or nobody takes the character', () => {
  const carry = { remainingMs: 4000, dir: -1.5 };
  expect(toTideCarry({ carry })).toEqual({ carry });
  expect(toTideCarry({ carry: null })).toEqual({ carry: null });
  for (const bad of [null, 1, {}, { carry: {} }, { carry: { ...carry, dir: Number.NaN } }])
    expect(toTideCarry(bad)).toBeNull();
  expect(toTideCarry({ carry: { ...carry, remainingMs: -1 } })).toBeNull();
});

it('finds: what the character has and where the one of today lies', () => {
  expect(toFinds({ found: ['tin_gull'], place: 3 })).toEqual({ found: ['tin_gull'], place: 3 });
  expect(toFinds({ found: [], place: null })).toEqual({ found: [], place: null });
  for (const bad of [null, {}, { found: [1], place: 0 }, { found: [] }, { found: [], place: -1 }])
    expect(toFinds(bad)).toBeNull();
  expect(toFindFound({ id: 'tin_gull' })).toEqual({ id: 'tin_gull' });
  expect(toFindFound({ id: '' })).toBeNull();
  expect(toFindFound(null)).toBeNull();
});
