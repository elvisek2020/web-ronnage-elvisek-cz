import { CASTLE } from '@ronnage/shared';
import { describe, expect, it } from 'vitest';
import { bakeRoomLight } from './castle-light';
import { paint } from './kit-parts';
import { KitWriter } from './kit-writer';

const HEARTH = { room: 'hall', x: 10, y: 1.2, z: -23, power: 1.5 } as const;
const WINDOW = { room: 'hall', x: 6, y: 5, z: -10.4, nx: 0, nz: -1, area: 4 } as const;

/** Light on a slab of the floor at (x, z) round the middle of the court: [fire, day] of its first corner. */
function onFloor(x: number, z: number, y: number = CASTLE.room): [number, number] {
  const w = new KitWriter();
  w.begin({ id: 1, x: CASTLE.x, y: CASTLE.court, z: CASTLE.z, rot: 0 });
  w.quad(
    [x, y, z],
    [x + 0.1, y, z],
    [x + 0.1, y, z - 0.1],
    [x, y, z - 0.1],
    paint('stone', 0xffffff),
  );
  const light = bakeRoomLight(w, [HEARTH], [WINDOW]);
  expect(light).toHaveLength(8);
  // Stored as square roots.
  return [light[0]! ** 2, light[1]! ** 2];
}

describe('the light baked into the rooms (H1)', () => {
  it('is warm by the hearth and pale under the window', () => {
    const [near, far] = [onFloor(10, -21), onFloor(4, -13)];
    expect(near[0]).toBeGreaterThan(far[0] * 3);
    expect(far[1]).toBeGreaterThan(near[1]);
  });

  it('stays in its room: neither the kitchen nor the court has any of it', () => {
    const kitchen = onFloor(20, -21);
    expect(kitchen[0]).toBeLessThan(onFloor(16, -21)[0] / 1.4);
    expect(kitchen[0], 'a little, so the shader knows it is under a roof').toBeGreaterThan(0);
    expect(onFloor(0, 5, 0)).toEqual([0, 0]);
  });
});
