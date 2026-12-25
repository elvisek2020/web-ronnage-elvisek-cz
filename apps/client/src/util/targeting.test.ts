import { describe, expect, it } from 'vitest';
import {
  NAMEPLATE_MAX_DISTANCE_M,
  isClick,
  nameplateVisible,
  pickEntity,
  pickHit,
  preferLootHit,
  plateOverPerson,
  preferObjectHit,
  lastTakesClick,
  touchHit,
  type PickCandidate,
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

  it('a body with a reach of its own takes only clicks on it (M4.19)', () => {
    const person = { id: 9, x: 10, y: 0, z: 1, radius: 0.5, height: 1.8 };
    expect(pickHit(origin, ray, [person])?.id).toBe(9);
    expect(pickHit(origin, ray, [{ ...person, reachM: 0.7 }])).toBeNull();
    expect(pickHit(origin, ray, [{ ...person, z: 0.4, reachM: 0.7 }])?.id).toBe(9);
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

describe('lastTakesClick', () => {
  it('never takes a click from what lives, lies there or is asked for', () => {
    const totem = { id: -300, t: 10 };
    const entity = { id: 7, t: 12 };
    const yes = () => true;
    const no = () => false;
    // Nothing else is hit: the plates of the people come first, that is not decided here.
    expect(lastTakesClick(totem, null, null, no, no)).toBe(false);
    expect(lastTakesClick(null, 7, entity, yes, yes)).toBe(false);
    // A creature or a person behind it, a drop, a quest object.
    expect(lastTakesClick(totem, 7, entity, no, no)).toBe(false);
    expect(lastTakesClick(totem, 30, entity, no, no)).toBe(false);
    expect(lastTakesClick(totem, -500, null, no, no)).toBe(false);
    // A corpse, and a player who stands behind it.
    expect(lastTakesClick(totem, 7, { id: 7, t: 8 }, yes, no)).toBe(true);
    expect(lastTakesClick(totem, 7, entity, no, yes)).toBe(true);
    expect(lastTakesClick(totem, 7, { id: 7, t: 8 }, no, yes)).toBe(false);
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

describe('plateOverPerson', () => {
  const isPerson = (id: number) => id <= -1000;

  it('the plate of the chests wins over the keeper behind it, not over a creature or a player', () => {
    expect(plateOverPerson(-1003, isPerson, () => -104)).toBe(-104);
    expect(plateOverPerson(-1003, isPerson, () => null)).toBe(-1003);
    expect(plateOverPerson(7, isPerson, () => -104)).toBe(7);
    expect(plateOverPerson(null, isPerson, () => -104)).toBeNull();
  });
});

describe('touchHit (M6.7)', () => {
  /** Seen from above: 10 px per metre, nothing behind x = 0. */
  const project = ({ x, z }: { x: number; z: number }) => (x < 0 ? null : { x: x * 10, y: z * 10 });
  const at = (id: number, x: number, z = 0): PickCandidate => ({ ...wolf, id, x, z });

  it('takes the one whose middle is the nearest on the screen, wherever the camera stands', () => {
    expect(touchHit([at(1, 10), at(2, 14), at(3, 20)], { x: 130, y: 0 }, project)).toBe(2);
    expect(touchHit([], { x: 0, y: 0 }, project)).toBeNull();
  });

  it('nothing farther than the reach, nothing behind the camera', () => {
    const near = [at(1, 10), at(2, -1)];
    expect(touchHit(near, { x: 122, y: 0 }, project, 22)).toBe(1);
    expect(touchHit(near, { x: 123, y: 0 }, project, 22)).toBeNull();
    expect(touchHit([at(2, -1)], { x: 0, y: 0 }, project)).toBeNull();
  });

  it('aims at the middle of the body', () => {
    const middles: number[] = [];
    touchHit([{ ...wolf, y: 3, height: 2 }], { x: 0, y: 0 }, ({ y }) => {
      middles.push(y);
      return { x: 0, y: 0 };
    });
    expect(middles).toEqual([4]);
  });
});
