/**
 * M6.3 art review, round 3 (docs/milestones/M6.3.md §16): what the best address in town needs: paving up to
 * the plinths of every house on the square, the arbour of the inn instead of sheds, the notice boards, and
 * the big stacks that make the quay a working harbour. These goods are as big as a wagon or bigger, so they
 * block the way; the walk along the houses of the quay (z 1391–1393) and the drain at its edge stay open.
 */
import type { PropStyle } from '@ronnage/content-schema';
import { GROUND_INDEX } from './canvas';
import { rect, type Rect } from './layout';
import { facingDeg, round2, type SouthCtx } from './south-canvas';

/** Paving between the square and the houses that look at it, and the yard of the inn. */
export const SQUARE_APRONS: readonly Rect[] = [
  rect(524, 1282, 558, 1290),
  rect(524, 1326, 543.5, 1334.5),
  rect(496.5, 1323, 508, 1331),
];

/** Clutter styles that block their cells (every other clutter is visual only). */
export const BLOCKING_GOODS: ReadonlySet<PropStyle> = new Set<PropStyle>([
  'inn_table',
  'notice_board',
  'barrel_stack',
  'timber_stack',
]);

type Goods = readonly [
  style: PropStyle,
  x: number,
  z: number,
  facing: 'n' | 's' | 'e' | 'w',
  width: number,
  depth: number,
  height: number,
];

const GOODS: readonly Goods[] = [
  // The garden of the inn.
  ['inn_table', 547, 1285.3, 's', 3.4, 2.3, 2.6],
  ['inn_table', 552.2, 1285.3, 's', 3.4, 2.3, 2.6],
  // News of the town: on the main street behind the north gate and beside the harbour office.
  ['notice_board', 516.2, 1271, 'e', 2.3, 0.6, 2.5],
  ['notice_board', 524.9, 1389.4, 's', 2.1, 0.6, 2.5],
  // Freight between the crane and the doors of Sklad I and II.
  ['barrel_stack', 460.4, 1396.6, 's', 4.4, 1.6, 1.8],
  ['barrel_stack', 480.4, 1394.6, 's', 4.4, 1.6, 1.8],
  ['timber_stack', 454.6, 1396.4, 's', 4.2, 2, 1.2],
  // The boat builder's timber and the freight of Sklad III.
  ['timber_stack', 553, 1395.4, 's', 4.4, 2, 1.2],
  ['barrel_stack', 580, 1394.4, 'n', 4.4, 1.6, 1.8],
  ['timber_stack', 590, 1394.6, 's', 4.2, 2, 1.2],
];

const FACING = {
  n: facingDeg(0, -1),
  s: facingDeg(0, 1),
  e: facingDeg(1, 0),
  w: facingDeg(-1, 0),
} as const;

/** Before anything else is placed in the town: ground first, then the blocking goods. */
export function layGoods(ctx: SouthCtx): void {
  const { canvas, built } = ctx;
  for (const apron of SQUARE_APRONS) {
    canvas.forRect(apron, (index) => {
      if (!built[index]) canvas.ground[index] = GROUND_INDEX.cobble;
    });
  }
  for (const [style, x, z, facing, width, depth, height] of GOODS) {
    const along = facing === 'n' || facing === 's';
    const [hx, hz] = along ? [width / 2, depth / 2] : [depth / 2, width / 2];
    const area = rect(x - hx, z - hz, x + hx, z + hz);
    if (!ctx.isFreeRect(area, 0)) continue;
    canvas.paint(area, null, 1);
    ctx.props.push({
      model: 'clutter',
      style,
      x: round2(x),
      z: round2(z),
      ...(FACING[facing] ? { rotationDeg: FACING[facing] } : {}),
      width,
      depth,
      height,
    });
  }
}
