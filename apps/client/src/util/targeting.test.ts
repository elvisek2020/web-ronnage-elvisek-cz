import { describe, expect, it } from 'vitest';
import {
  NAMEPLATE_MAX_DISTANCE_M,
  TAB_RANGE_M,
  isClick,
  nameplateVisible,
  nextTabTarget,
  pickEntity,
  pickHit,
  preferLootHit,
  preferObjectHit,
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

describe('pickHit / preferLootHit (M5 §10.6)', () => {
  const origin = { x: 0, y: 0.6, z: 0 };
  const ray = { x: 1, y: 0, z: 0 };
  const drop: PickCandidate = { id: 30, x: 15, y: 0, z: 0, radius: 0.35, height: 0.5 };
  const alive = () => false;

  it('pickHit reports the distance along the ray', () => {
    const hit = pickHit(origin, ray, [boar, wolf]);
    expect(hit?.id).toBe(7);
    expect(hit?.t).toBeCloseTo(10, 5);
    expect(pickHit(origin, ray, [])).toBeNull();
  });

  it('a drop behind a living creature loses, a nearer one wins', () => {
    const entity = pickHit(origin, ray, [wolf]);
    expect(preferLootHit(entity, pickHit(origin, ray, [drop]), alive)).toBe(7);
    const near = { ...drop, x: 5 };
    expect(preferLootHit(entity, pickHit(origin, ray, [near]), alive)).toBe(30);
  });

  it('a drop wins over a corpse in front of it and when nothing else was hit', () => {
    const corpse = pickHit(origin, ray, [wolf]);
    expect(preferLootHit(corpse, pickHit(origin, ray, [drop]), (id) => id === 7)).toBe(30);
    expect(preferLootHit(null, pickHit(origin, ray, [drop]), alive)).toBe(30);
    expect(preferLootHit(corpse, null, alive)).toBe(7);
    expect(preferLootHit(null, null, alive)).toBeNull();
  });

  it('a quest object yields to a living creature and a drop beside it, never to a corpse', () => {
    const object = { id: -500, t: 9 };
    const mob = pickHit(origin, ray, [wolf]);
    const mine = pickHit(origin, ray, [{ ...drop, x: 10.5 }]);
    const dead = (id: number) => id === 7;
    const nobody = () => false;
    expect(preferObjectHit(object, null, null, alive, nobody)).toBe(-500);
    expect(preferObjectHit(object, mob, null, alive, nobody)).toBe(7);
    expect(preferObjectHit(object, null, mine, alive, nobody)).toBe(30);
    expect(preferObjectHit(object, mob, null, dead, nobody)).toBe(-500);
    expect(preferObjectHit({ ...object, t: 12 }, mob, null, dead, nobody)).toBe(-500);
    // Clearly in front of whatever stands far behind it.
    expect(preferObjectHit({ ...object, t: 4 }, mob, null, alive, nobody)).toBe(-500);
    expect(preferObjectHit(null, mob, mine, dead, nobody)).toBe(30);
    expect(preferObjectHit(null, null, null, alive, nobody)).toBeNull();
    // Players crowd around an object: the nearer one of the two counts.
    expect(preferObjectHit(object, mob, null, alive, dead)).toBe(-500);
    expect(preferObjectHit({ ...object, t: 11 }, mob, null, alive, dead)).toBe(7);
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
