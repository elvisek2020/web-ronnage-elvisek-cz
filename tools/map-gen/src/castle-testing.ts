/**
 * H1 (docs/milestones/H1.md §5): the land as it was before the castle Strážov. Whoever holds the map to an older release asks here and so
 * proves that the castle changed nothing else: its own cells are undone (`GeneratedMap.bare`), and the trees that went with it stand again.
 */
import { CASTLE_BRIDGE, CASTLE_SOLIDS, CASTLE_WARD_SOLIDS } from '@ronnage/shared';
import type { ScatterInstance } from '@ronnage/shared';
import type { Canvas } from './canvas';
import type { GeneratedMap } from './index';
import { putGlenBack } from './ribbon-testing';
import { scatterFootprint } from './world';

/** `[x, z]` of a trunk, `[x, z, radius]` of a rock. */
type Rooted = readonly [x: number, z: number, radiusM?: number];
/** Went with the clearings of the castle and its way up, or because a herd lives there now. */
const GONE: readonly Rooted[] = [
  [886.863, 443.005],
  [882.718, 454.662],
  [894.846, 453.108],
  [889.601, 458.099],
  [895.201, 462.894],
  [935.002, 477.44],
  [950.323, 478.423],
  [890.446, 480.917],
  [885.667, 486.83],
  [889.78, 486.706],
  [889.824, 494.963],
  [894.154, 501.609],
  [921.442, 483.144],
  [897.86, 487.121],
  [901.704, 486.465],
  [910.211, 491.13],
  [913.191, 489.388],
  [919.031, 490.024],
  [921.825, 489.18],
  [925.341, 488.93],
  [908.753, 493.493],
  [910.123, 498.318, 0.734],
  [901.16, 500.857],
  [934.115, 480.955],
  [974.261, 481.856, 1.457],
  [893.076, 513.773],
  [891.245, 534.409],
  [889.106, 538.597],
  [893.129, 538.49],
  [877.909, 554.208, 0.435],
  [892.756, 555.091, 1.388],
  [890.064, 570.928, 1.52],
  [907.196, 566.952, 1.277],
  [952.938, 574.812, 1.664],
  [982.936, 570.967, 1.471],
  [989.092, 569.644],
  [1002.382, 544.837, 1.323],
  [1001.749, 557.042],
  [1006.05, 566.521],
  [997.096, 569.245],
  [997.146, 574.232],
  [1005.116, 574.889],
  [861.753, 585.056, 1.433],
  [865.877, 581.659, 1.589],
  [880.792, 589.8, 1.667],
  [926.265, 579.247],
  [909.578, 581.289],
  [910.775, 598.16],
  [918.699, 597.469],
  [926.927, 602.364],
  [930.522, 577.439, 1.401],
  [941.296, 581.251],
  [945.885, 581.67],
  [934.756, 594.794],
  [954.987, 593.305],
  [934.03, 598.062],
  [934.461, 605.285],
  [938.162, 606.235],
  [977.166, 578.534],
  [987.103, 589.741],
  [985.002, 592.793],
  [990.265, 594.454],
  [986.679, 597.57],
  [973.77, 601.993],
  [989.366, 602.335],
  [967.219, 605.054],
  [988.768, 605.693],
  [1005.156, 577.159],
  [994.089, 594.349],
  [921.531, 638.307],
  [989.17, 612.818],
  [973.632, 616.862],
  [974.647, 625.046],
  [985.419, 626.964],
  [974.62, 635.24],
  [982.905, 640.98],
];

const cellsOf = (canvas: Canvas, [x, z, radiusM]: Rooted): number[] =>
  scatterFootprint(canvas, {
    ...{ x, z, blocks: radiusM === undefined ? 'trunk' : 'round', radiusM: radiusM ?? 0 },
  } as ScatterInstance);

type Finished = Pick<GeneratedMap, 'canvas' | 'north' | 'bare'>;

/** Both canvases of the finished map without the castle and with the old pool of Bílá stužka (./ribbon-testing): cells of release 20261228.1200. */
export function beforeCastle({ canvas, north, bare }: Finished): { canvas: Canvas; north: Canvas } {
  const [blocked, ground] = [bare.blocked.slice(), bare.ground.slice()];
  putGlenBack(canvas, { ground, blocked });
  for (const tree of GONE) for (const index of cellsOf(canvas, tree)) blocked[index] = 1;
  const without = (own: Canvas): Canvas =>
    Object.assign(Object.create(own) as Canvas, {
      blocked: blocked.slice(0, own.blocked.length),
      ground: ground.slice(0, own.ground.length),
    });
  return { canvas: without(canvas), north: without(north) };
}

/** Marks the masonry the client draws upon the plan, the parapets of the bridge included (its test compares walls and cells), grown by the edge of a cell like every other thing. */
export function addCastleMasonry(canvas: Canvas, stands: Uint8Array): void {
  const edge = 0.85;
  const { x, z, width, depth } = CASTLE_BRIDGE;
  const bridge = { x0: x, z0: z, x1: x + width, z1: z + depth };
  for (const { x0, z0, x1, z1 } of [...CASTLE_SOLIDS, ...CASTLE_WARD_SOLIDS, bridge])
    canvas.forRect(
      { x0: x0 - edge, z0: z0 - edge, x1: x1 + edge, z1: z1 + edge },
      (index) => (stands[index] = 1),
    );
}
