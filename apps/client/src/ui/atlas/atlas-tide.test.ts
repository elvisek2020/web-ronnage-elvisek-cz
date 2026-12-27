import { describe, expect, it } from 'vitest';
import { boatWays, gullyArrows } from './atlas-tide';

describe('the tide on the atlas (P1)', () => {
  it('arrows run the way of the flood, round a bend and clear of both ends', () => {
    const line = [
      [0, 0],
      [50, 0],
      [50, 50],
    ] as const;
    const arrows = gullyArrows([{ id: 'bend', halfM: 4, line }] as never);
    expect(arrows).toHaveLength(3);
    expect(arrows.map(({ x, z }) => [x, z])).toEqual([
      [12, 0],
      [42, 0],
      [50, 22],
    ]);
    expect(arrows.map(({ angle }) => angle)).toEqual([0, 0, Math.PI / 2]);
    expect(
      gullyArrows([
        {
          id: 'short',
          halfM: 4,
          line: [
            [0, 0],
            [20, 0],
          ],
        },
      ] as never),
    ).toEqual([]);
  });

  it('a boat there and back is one way, an arch is none', () => {
    const out = { id: 'out', label: '', x: 0, z: 0, boatTo: { x: 100, z: 6 } };
    const home = { id: 'home', label: '', x: 100, z: 0, boatTo: { x: 0, z: 6 } };
    const arch = { id: 'arch', label: '', x: 40, z: 40 };
    expect(boatWays([out, arch, home])).toEqual([{ from: { x: 0, z: 0 }, to: { x: 100, z: 0 } }]);
    expect(boatWays([out])).toEqual([{ from: { x: 0, z: 0 }, to: { x: 100, z: 6 } }]);
    expect(boatWays([arch])).toEqual([]);
  });
});
