/** D1: the own bond on the minimap, the compass and the atlas. */
import { describe, expect, it } from 'vitest';
import { nameBox } from '../atlas/atlas-friends';
import { compassModel } from './compass-model';
import type { FriendPlace } from './friend-draw';
import { circleMarks, type MarkEntity } from './marks';

const view = { centerX: 0, centerZ: 0, bearing: 0, radiusM: 50, radiusPx: 90 };
const options = { selfLevel: 5, conBands: null, targetId: null, town: null };
const friend = (over: Partial<FriendPlace> = {}): FriendPlace => ({
  key: 'member:2',
  color: '#ff9ccb',
  sign: 'M',
  label: 'Miki',
  x: 20,
  z: 0,
  entity: 8,
  faded: false,
  ...over,
});
const player = (over: Partial<MarkEntity> = {}): MarkEntity => ({
  ...{ id: 8, kind: 'player', x: 25, z: 0, dead: false, level: 5, aggressive: false },
  ...over,
});

describe('friends on the maps', () => {
  it('in sight he is drawn once, where the state has him, and under the target', () => {
    const wolf = player({ id: 9, kind: 'mob', x: 3 });
    const marks = circleMarks(view, [player(), wolf], {
      ...options,
      targetId: 9,
      friends: [friend()],
    });
    expect(marks.map(({ key }) => key)).toEqual(['member:2', 'mob:9']);
    expect(marks[0]).toMatchObject({ shape: 'friend', sx: 45, clamped: false, sign: 'M' });
    expect(marks[0]).not.toHaveProperty('toward');
  });

  it('far away he stands on the rim and points towards the real place', () => {
    const [mark] = circleMarks(view, [], { ...options, friends: [friend({ x: 0, z: 500 })] });
    expect(mark).toMatchObject({ clamped: true, sx: 0 });
    expect(mark?.sy).toBeLessThan(90);
    expect(mark?.toward).toBeCloseTo(Math.PI / 2);
  });

  it('without a bond no mark is different', () => {
    const entities = [player(), player({ id: 9, kind: 'mob' })];
    expect(circleMarks(view, entities, { ...options, friends: [] })).toEqual(
      circleMarks(view, entities, options),
    );
  });

  it('on the compass his distance gives way to the goal of a quest', () => {
    const { markers } = compassModel(0, { x: 0, z: 0 }, [
      { id: 'friend:member:2', x: 1, z: -100 },
      { id: 'quest', x: 0, z: -100 },
      { id: 'town', x: 2, z: -100 },
    ]);
    expect(markers.map(({ showDistance }) => showDistance)).toEqual([false, true, false]);
  });

  it('two names on the atlas do not lie over each other, none leaves the map', () => {
    const frame = { width: 400, height: 300 };
    const first = nameBox({ sx: 100, sy: 100 }, 60, frame, []);
    expect(first.y).toBeGreaterThan(100);
    expect(nameBox({ sx: 110, sy: 104 }, 60, frame, [first]).y).toBeLessThan(104);
    expect(nameBox({ sx: 100, sy: 290 }, 60, frame, []).y).toBeLessThan(290);
    expect(nameBox({ sx: 5, sy: 100 }, 60, frame, []).x).toBe(37);
  });
});
