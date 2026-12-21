import { describe, expect, it } from 'vitest';
import {
  NAMEPLATE_MAX_DISTANCE_M,
  TAB_RANGE_M,
  isClick,
  nameplateVisible,
  nextTabTarget,
  pickEntity,
  type PickCandidate,
  type TabCandidate,
} from './targeting';

const wolf: PickCandidate = { id: 7, x: 10, y: 0, z: 0, radius: 0.6, height: 1.2 };
const boar: PickCandidate = { id: 8, x: 20, y: 0, z: 0, radius: 0.6, height: 1 };

describe('pickEntity', () => {
  it('hits the nearest entity along the ray', () => {
    const origin = { x: 0, y: 0.6, z: 0 };
    expect(pickEntity(origin, { x: 1, y: 0, z: 0 }, [boar, wolf])).toBe(7);
  });

  it('uses generous hit volumes but misses far off the ray', () => {
    const origin = { x: 0, y: 0.6, z: 0 };
    // 0.7 m beside the wolf's centre still hits (radius 0.6 * 1.35).
    expect(pickEntity(origin, { x: 10, y: 0, z: 0.7 }, [wolf])).toBe(7);
    expect(pickEntity(origin, { x: 10, y: 0, z: 3 }, [wolf])).toBeNull();
  });

  it('ignores entities behind the ray origin and degenerate rays', () => {
    expect(pickEntity({ x: 15, y: 0.6, z: 0 }, { x: 1, y: 0, z: 0 }, [wolf])).toBeNull();
    expect(pickEntity({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, [wolf])).toBeNull();
  });

  it('accounts for the ground height under the entity', () => {
    const high = { ...wolf, y: 5 };
    expect(pickEntity({ x: 0, y: 0.6, z: 0 }, { x: 1, y: 0, z: 0 }, [high])).toBeNull();
    expect(pickEntity({ x: 0, y: 5.6, z: 0 }, { x: 1, y: 0, z: 0 }, [high])).toBe(7);
  });
});

describe('nextTabTarget', () => {
  const self = { x: 0, z: 0 };
  const mobs: TabCandidate[] = [
    { id: 3, x: 10, z: 0, dead: false },
    { id: 1, x: 5, z: 0, dead: false },
    { id: 2, x: 0, z: 7, dead: false },
    { id: 4, x: 2, z: 0, dead: true },
    { id: 5, x: TAB_RANGE_M + 1, z: 0, dead: false },
  ];

  it('picks the nearest alive mob first', () => {
    expect(nextTabTarget(mobs, self, null)).toBe(1);
  });

  it('cycles by distance and wraps around, skipping dead and far mobs', () => {
    expect(nextTabTarget(mobs, self, 1)).toBe(2);
    expect(nextTabTarget(mobs, self, 2)).toBe(3);
    expect(nextTabTarget(mobs, self, 3)).toBe(1);
  });

  it('restarts from the nearest when the current target is not a candidate', () => {
    expect(nextTabTarget(mobs, self, 4)).toBe(1);
    expect(nextTabTarget(mobs, self, 99)).toBe(1);
  });

  it('returns null without candidates', () => {
    expect(nextTabTarget([], self, null)).toBeNull();
    expect(nextTabTarget([{ id: 1, x: 1, z: 1, dead: true }], self, null)).toBeNull();
  });

  it('breaks distance ties by id', () => {
    const tied = [
      { id: 9, x: 3, z: 0, dead: false },
      { id: 6, x: -3, z: 0, dead: false },
    ];
    expect(nextTabTarget(tied, self, null)).toBe(6);
    expect(nextTabTarget(tied, self, 6)).toBe(9);
  });
});

describe('nameplateVisible / isClick', () => {
  it('hides nameplates beyond the distance limit', () => {
    expect(nameplateVisible(0)).toBe(true);
    expect(nameplateVisible(NAMEPLATE_MAX_DISTANCE_M)).toBe(true);
    expect(nameplateVisible(NAMEPLATE_MAX_DISTANCE_M + 0.1)).toBe(false);
    expect(nameplateVisible(Number.NaN)).toBe(false);
  });

  it('treats short pointer travel as a click', () => {
    expect(isClick(0)).toBe(true);
    expect(isClick(4.9)).toBe(true);
    expect(isClick(5)).toBe(false);
  });
});
