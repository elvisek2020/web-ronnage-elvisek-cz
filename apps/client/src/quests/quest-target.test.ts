import { describe, expect, it } from 'vitest';
import { entry, logOf, spell, testStore } from './quest-fixture';
import { directionTo, distanceText, isHere, metresTo, shownMetres } from './quest-target';

const at = (x: number, z: number) => ({ x, z });

describe('where a quest goes on (M6.1)', () => {
  const open = (stage: number, counts = {}, points = {}) => {
    const { store } = testStore();
    store.applyLog(logOf({ active: [entry('quest.wolves', { stage, counts, points })] }));
    return store;
  };

  it('points at the first open goal, then at the person who takes the quest', () => {
    const visit = open(0).targetOf('quest.wolves', at(0, 0));
    expect(visit).toMatchObject({
      x: 70,
      z: 30,
      area: { shape: 'rect' },
      label: 'area.test.meadow',
    });
    const kill = open(1).targetOf('quest.wolves', at(0, 0));
    expect(kill).toMatchObject({ x: 80, z: 40, area: { shape: 'circle', radius: 10 } });
    const done = open(1, { b: 3, c: 2 }).targetOf('quest.wolves', at(0, 0));
    expect(done).toMatchObject({ x: 38, z: 20, area: null, label: 'npc.guard.name', ready: true });
  });

  it('takes the nearest point of an object that is not used yet', () => {
    const store = open(1, { b: 3, c: 1 }, { c: [1] });
    expect(store.targetOf('quest.wolves', at(72, 10))).toMatchObject({ x: 60, z: 10 });
    expect(store.targetOf('quest.wolves', at(84, 10))).toMatchObject({ x: 90, z: 10 });
  });

  it('has none for goals without a place and for quests that do not run', () => {
    const { store } = testStore();
    store.applyLog(logOf({ active: [entry('quest.caps')] }));
    expect(store.targetOf('quest.caps', at(0, 0))).toBeNull();
    expect(store.targetOf('quest.hello', at(0, 0))).toBeNull();
  });

  it('measures to the edge of an area', () => {
    const circle = { ...at(80, 40), area: { shape: 'circle', radius: 10 } } as const;
    expect(metresTo(circle, at(80, 60))).toBe(10);
    expect(metresTo(circle, at(82, 41))).toBe(0);
    const rect = { shape: 'rect', x: 40, z: 0, width: 60, depth: 60 } as const;
    expect(metresTo({ ...at(70, 30), area: rect }, at(30, 30))).toBe(10);
    expect([3.4, 104, 107.6].map(shownMetres)).toEqual([3, 105, 110]);
  });

  it('says „jsi na místě“ exactly where the maps stop pointing', () => {
    expect([0, 3.4, 3.6, 126].map(isHere)).toEqual([true, true, false, false]);
    expect([3.4, 3.6, 126].map((metres) => distanceText(metres, spell))).toEqual([
      'ui.quests.here',
      'ui.quests.distance(4)',
      'ui.quests.distance(125)',
    ]);
  });

  it('names eight directions, north is −z', () => {
    const from = at(0, 0);
    const names = [
      [0, -9],
      [9, -9],
      [9, 0],
      [9, 9],
      [0, 9],
      [-9, 9],
      [-9, 0],
      [-9, -9],
    ].map(([x = 0, z = 0]) => directionTo(at(x, z), from));
    expect(names).toEqual([
      'north',
      'north_east',
      'east',
      'south_east',
      'south',
      'south_west',
      'west',
      'north_west',
    ]);
  });
});
