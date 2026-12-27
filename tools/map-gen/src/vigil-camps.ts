/**
 * P2 (docs/milestones/T2.md §7.2): the three camps of the Bdělí on Dlouhá kosa, the pattern of ./ash-camps. They keep awake and cold: the
 * wood in the middle was never lit. Two pairs each, north and south of it, more than a call apart; the camps lie far enough from one
 * another that whoever comes to one pair from outside does not stand in the next camp (sim-runner vigil.test.ts).
 *
 * Dressed with the shoals (./tide), as the last props of the map: no older one changes its number.
 */
import { ASH_PAIR_RADIUS_M, campProps, GOODS, tent, type AshCamp } from './ash-camps';
import type { Point } from './layout';
import type { PropSpec } from './prop-spec';
import { build } from './place-building';
import type { SouthCtx } from './south-canvas';

export const VIGIL_PAIR_RADIUS_M = ASH_PAIR_RADIUS_M;

export const VIGIL_CAMPS: readonly AshCamp[] = [
  {
    id: 'north',
    fire: { x: 88, z: 1748 },
    reach: 15,
    pairs: [
      { x: 88, z: 1741.5 },
      { x: 88, z: 1754.5 },
    ],
    tents: [tent(99, 1744), tent(98, 1753)],
    goods: [
      { x: 88, z: 1748, style: 'firewood', turn: 20 },
      { x: 94.5, z: 1748.5, style: 'sacks', turn: 80 },
    ],
    breaks: [],
  },
  {
    id: 'middle',
    fire: { x: 92, z: 1800 },
    reach: 15,
    pairs: [
      { x: 92, z: 1793.5 },
      { x: 92, z: 1806.5 },
    ],
    tents: [tent(103, 1798), tent(81.5, 1801)],
    goods: [
      { x: 92, z: 1800, style: 'firewood', turn: 100 },
      { x: 99, z: 1801.5, style: 'barrels', turn: 0 },
    ],
    breaks: [],
  },
  {
    id: 'south',
    fire: { x: 98, z: 1852 },
    reach: 15,
    pairs: [
      { x: 98, z: 1845.5 },
      { x: 98, z: 1858.5 },
    ],
    tents: [tent(109, 1849), tent(108, 1857.5)],
    goods: [
      { x: 98, z: 1852, style: 'firewood', turn: 60 },
      { x: 105, z: 1853, style: 'sacks', turn: 170 },
    ],
    breaks: [],
  },
];

/** Closes what stands there and adds the props. Throws where a tent would stand on closed ground. */
export function dressVigilCamps(ctx: SouthCtx): void {
  const { canvas, props } = ctx;
  for (const camp of VIGIL_CAMPS) {
    for (const area of camp.tents)
      canvas.forRect(area, (index, x, z) => {
        if (canvas.blocked[index])
          throw new Error(`map-gen: camp ${camp.id}: (${x}, ${z}) is closed`);
        build(ctx, index);
      });
    for (const { x, z, style, turn } of camp.goods) {
      const { radius, along } = GOODS[style];
      const angle = (turn * Math.PI) / 180;
      for (const m of along) {
        const at: Point = { x: x + m * Math.cos(angle), z: z + m * Math.sin(angle) };
        canvas.forCircle(at.x, at.z, radius, (index) => build(ctx, index));
      }
    }
    props.push(...(campProps(camp) satisfies PropSpec[]));
  }
}
