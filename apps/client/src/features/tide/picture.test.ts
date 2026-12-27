import { describe, expect, it } from 'vitest';
import { TEST_TIDE_GUIDE, TEST_TIDE_ZONE } from '../../tide/tide-fixture';
import { TideWorld } from '../../tide/tide-now';
import { wadeWordOf } from './picture';

describe('what a new level changes in the water (P2)', () => {
  /** 20 walks, 21 and 22 run slower, from 23 on nothing holds one back. */
  const step = (level: number) => (level >= 23 ? null : ({ 21: 6, 22: 7.2 }[level] ?? 5));
  it.each([
    [19, 20, null],
    [20, 21, 'ui.shoals.step'],
    [21, 22, 'ui.shoals.step'],
    [22, 23, 'ui.shoals.step_none'],
    [20, 23, 'ui.shoals.step_none'],
    [23, 24, null],
    [23, 22, null],
  ])('from %i to %i: %s', (before, now, word) => expect(wadeWordOf(before, now, step)).toBe(word));
});

describe('a warning that begins sooner (P5)', () => {
  it('holds while it is asked for, and moves nothing but the warning', () => {
    let seconds = 660;
    const tide = new TideWorld(TEST_TIDE_GUIDE, () => seconds * 1000);
    tide.enter(TEST_TIDE_ZONE);
    expect([tide.warningMs, tide.now()?.warning]).toEqual([60_000, false]);
    tide.warnSooner(60_000);
    expect([tide.warningMs, tide.now()?.warning]).toEqual([120_000, true]);
    expect(tide.now()).toMatchObject({ phase: 'ebb', leftMs: 90_000 });
    seconds = 600;
    expect(tide.now()?.warning).toBe(false);
    seconds = 800;
    expect(tide.now()).toMatchObject({ phase: 'rising', warning: false });
    tide.warnSooner(0);
    seconds = 660;
    expect(tide.now()?.warning).toBe(false);
  });
});
