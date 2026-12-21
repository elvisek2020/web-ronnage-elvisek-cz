import { describe, expect, it } from 'vitest';
import { TEST_WORLD_GUIDE } from '../world-guide';
import { mobConBand, resolveTargetOf, targetOfLine, type TargetLookup } from './target-model';

const t = (key: string) => `t:${key}`;
const lookup: TargetLookup = {
  selfId: 7,
  playerName: (id) => (id === 8 ? 'Bora' : undefined),
  mobNameKey: (id) => (id === 20 ? 'mob.wolf.name' : undefined),
};

describe('resolveTargetOf', () => {
  it('is null when the mob attacks nobody', () => {
    expect(resolveTargetOf(0, lookup, t)).toBeNull();
    expect(resolveTargetOf(-3, lookup, t)).toBeNull();
    expect(resolveTargetOf(Number.NaN, lookup, t)).toBeNull();
  });

  it('recognises the own character', () => {
    expect(resolveTargetOf(7, lookup, t)).toEqual({ kind: 'self' });
  });

  it('names a visible player or mob', () => {
    expect(resolveTargetOf(8, lookup, t)).toEqual({ kind: 'named', name: 'Bora' });
    expect(resolveTargetOf(20, lookup, t)).toEqual({ kind: 'named', name: 't:mob.wolf.name' });
  });

  it('is unknown for an entity outside the area of interest', () => {
    expect(resolveTargetOf(99, lookup, t)).toEqual({ kind: 'unknown' });
    expect(resolveTargetOf(7, { ...lookup, selfId: null }, t)).toEqual({ kind: 'unknown' });
  });
});

describe('targetOfLine', () => {
  it('picks the text for each case', () => {
    expect(targetOfLine(null)).toBeNull();
    expect(targetOfLine({ kind: 'self' })).toEqual({ key: 'ui.target.of_target_self' });
    expect(targetOfLine({ kind: 'named', name: 'Bora' })).toEqual({
      key: 'ui.target.of_target',
      params: { name: 'Bora' },
    });
    expect(targetOfLine({ kind: 'unknown' })).toEqual({ key: 'ui.target.of_target_unknown' });
  });
});

describe('mobConBand', () => {
  it('uses the guide bands and stays neutral without them', () => {
    const bands = TEST_WORLD_GUIDE.conBands;
    expect(mobConBand(5, 0, bands)).toBe('trivial');
    expect(mobConBand(5, 3, bands)).toBe('easy');
    expect(mobConBand(5, 6, bands)).toBe('even');
    expect(mobConBand(5, 8, bands)).toBe('hard');
    expect(mobConBand(5, 9, bands)).toBe('deadly');
    expect(mobConBand(1, 20, null)).toBe('even');
  });
});
