import type { TidePoint } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import {
  CHAIN_LINK,
  chainLinksOf,
  flowHeading,
  nearestGully,
  nearestOnLine,
  openGullies,
  smoothLine,
} from './tide-lines';

const CHAIN: TidePoint[] = [
  [258, 1444],
  [270, 1484],
  [296, 1540],
  [334, 1590],
  [376, 1632],
  [404, 1668],
  [402, 1718],
  [384, 1768],
  [356, 1816],
  [326, 1866],
  [304, 1903],
];
const TAIL: TidePoint[] = [
  [315, 1931],
  [341, 1937],
];
const lengthOf = (line: readonly TidePoint[]) =>
  line.slice(1).reduce((sum, [x, z], i) => sum + Math.hypot(x - line[i]![0], z - line[i]![1]), 0);

describe('smoothLine', () => {
  it('goes through every point and ends at both ends', () => {
    const line = smoothLine(CHAIN);
    expect(line).toHaveLength(8 * 10 + 1);
    CHAIN.forEach((point, i) => expect(line[i * 8]).toEqual(point));
  });

  it('two points are a straight line, one or none stays as it is', () => {
    for (const [x, z] of smoothLine([
      [0, 0],
      [8, 4],
    ]))
      expect(z).toBeCloseTo(x / 2);
    expect(smoothLine([[3, 4]])).toEqual([[3, 4]]);
    expect(smoothLine([])).toEqual([]);
  });
});

describe('gullies', () => {
  const gullies = openGullies([
    {
      id: 'south',
      half_m: 5,
      line: [
        [0, 0],
        [0, 40],
      ],
    },
    {
      id: 'east',
      half_m: 6,
      line: [
        [20, 0],
        [60, 0],
      ],
    },
  ]);

  it('finds the nearest one and the way it runs', () => {
    expect(nearestGully(gullies, 3, 20)).toMatchObject({
      gully: { id: 'south' },
      distance: 3,
      heading: 0,
    });
    const east = nearestGully(gullies, 50, -2)!;
    expect(east).toMatchObject({ gully: { id: 'east', halfM: 6 }, distance: 2 });
    expect(east.heading).toBeCloseTo(Math.PI / 2);
    expect(east.piece).toBeGreaterThanOrEqual(5);
    expect(nearestGully([], 0, 0)).toBeNull();
    expect(nearestOnLine([[1, 1]], 0, 0)).toBeNull();
  });

  it('the ebb runs the other way, always as an angle in (-π, π]', () => {
    for (const heading of [0, 1, -1, Math.PI, -3]) {
      expect(flowHeading({ heading }, 1)).toBe(heading);
      const out = flowHeading({ heading }, -1);
      expect(Math.cos(out - heading)).toBeCloseTo(-1);
      expect(out).toBeGreaterThan(-Math.PI - 1e-12);
      expect(out).toBeLessThanOrEqual(Math.PI);
    }
  });
});

describe('the chain', () => {
  const links = chainLinksOf({ line: CHAIN, tail: TAIL });
  const main = links.filter(({ z }) => z < 1910);

  it('is half a kilometre of links 3.2 m apart', () => {
    expect(lengthOf(smoothLine(CHAIN))).toBeCloseTo(532.7, 0);
    expect(main).toHaveLength(167);
    main.slice(1).forEach(({ x, z }, i) => {
      const step = Math.hypot(x - main[i]!.x, z - main[i]!.z);
      expect(step).toBeGreaterThan(CHAIN_LINK.stepM - 0.1);
      expect(step).toBeLessThanOrEqual(CHAIN_LINK.stepM + 1e-9);
    });
    expect(links[0]).toMatchObject({ x: 258, z: 1444, pose: 'stands' });
  });

  it('every second link stands and every third of those has fallen, so a gap of 9 m comes again and again', () => {
    expect(main.slice(0, 12).map(({ pose }) => pose)).toEqual([
      ...['stands', 'lies', 'stands', 'lies', 'fallen', 'lies'],
      ...['stands', 'lies', 'stands', 'lies', 'fallen', 'lies'],
    ]);
    const solid = main.flatMap(({ pose }, i) => (pose === 'stands' ? [i] : []));
    const gaps = solid
      .slice(1)
      .map((i, k) => (i - solid[k]!) * CHAIN_LINK.stepM - 2 * CHAIN_LINK.solidHalfM);
    expect(Math.max(...gaps)).toBeCloseTo(9.3);
    expect(Math.min(...gaps)).toBeCloseTo(2.9);
  });

  it('behind the pool they all lie: there one fights', () => {
    const end = links.slice(main.length);
    expect(end.length).toBeGreaterThan(7);
    expect(end.every(({ pose }) => pose === 'lies')).toBe(true);
    expect(chainLinksOf({ line: CHAIN })).toEqual(main);
  });
});
