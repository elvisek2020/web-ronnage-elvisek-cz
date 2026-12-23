/**
 * M6.3 the lane along the walls of Kotvín (docs/milestones/M6.3.md §16): the space between the houses and
 * the wall is where the town keeps what has no other place: lean-tos against the stones, stacked wood,
 * carts, a few trees and kitchen plots. Everything stands at the wall; a way of `WAY_M` stays open in front
 * of it, the gates and the quay stay clear. Runs after the rest of the town is dressed.
 */
import { expand } from './canvas';
import { rect, type Rect } from './layout';
import { facingDeg, round2, type SouthCtx } from './south-canvas';
import { gardenBed, plantTree, roll } from './south-land';
import { QUAY_EDGE_Z, TOWN_GATES, TOWN_WALL_LINES, TOWN_WALL_THICKNESS_M } from './south-town';

/** Free way kept in front of everything that blocks (m). */
export const WAY_M = 4.4;
/** Nothing stands this near to a gate or to the quay (m). */
const GATE_CLEAR_M = 9;
const QUAY_CLEAR_M = 17;

type Kind = 'shed' | 'wood' | 'plot' | 'tree' | 'cart' | 'freight';
/** Order of the things along a wall: sheds and stacks in groups, green between them. */
const ROW: readonly Kind[] = [
  'shed',
  'wood',
  'tree',
  'plot',
  'plot',
  'cart',
  'shed',
  'freight',
  'wood',
  'tree',
  'plot',
  'freight',
];
/** Length along the wall and depth of each (m), then the gap after it. */
const SIZE: Readonly<Record<Kind, readonly [length: number, depth: number, gap: number]>> = {
  shed: [4.6, 2.5, 0.5],
  wood: [2.4, 1, 1.2],
  plot: [5, 1.5, 0.9],
  tree: [1.2, 1.2, 1.6],
  cart: [2.6, 1.6, 2.4],
  freight: [2.2, 1.4, 2],
};

export function dressRing(ctx: SouthCtx): void {
  let item = 0;
  for (const line of TOWN_WALL_LINES) {
    for (let k = 0; k + 1 < line.length; k++) {
      const a = line[k]!;
      const b = line[k + 1]!;
      const length = Math.hypot(b.x - a.x, b.z - a.z);
      const [ux, uz] = [(b.x - a.x) / length, (b.z - a.z) / length];
      // Inwards: towards the square.
      let [nx, nz] = [-uz, ux];
      if (nx * (520 - a.x) + nz * (1308 - a.z) < 0) [nx, nz] = [-nx, -nz];
      const straight = Math.abs(ux) < 0.01 || Math.abs(uz) < 0.01;
      const alongX = Math.abs(ux) > 0.5;
      for (let s = 6; s < length - 6;) {
        const kind = ROW[item % ROW.length]!;
        const r = (salt: number) => roll(ctx.seed, 'ring', item, salt);
        const [long, deep, gap] = SIZE[kind];
        const stretch = kind === 'shed' ? 0.8 + 0.4 * r(0) : 1;
        const run = long * stretch;
        const at = s + run / 2;
        s += run + gap + 3.4 * r(1) ** 2;
        item++;
        const off = TOWN_WALL_THICKNESS_M / 2 + 0.35 + deep / 2;
        const x = a.x + ux * at + nx * off;
        const z = a.z + uz * at + nz * off;
        if (z > QUAY_EDGE_Z - QUAY_CLEAR_M) continue;
        if (TOWN_GATES.some((g) => Math.hypot(g.at.x - x, g.at.z - z) < GATE_CLEAR_M)) continue;
        const [w, d] = alongX ? [run, deep] : [deep, run];
        const area = rect(x - w / 2, z - d / 2, x + w / 2, z + d / 2);
        const facing = facingDeg(nx, nz) + (straight ? 0 : 8 * (r(2) - 0.5));
        const blocks = kind === 'shed' || kind === 'plot' || kind === 'tree';
        if (!straight && blocks && kind !== 'tree') continue;
        if (blocks && !ctx.isFreeRect(way(area, nx, nz, straight), 0)) continue;
        // Lamps, benches and washing lines of the town stay where they are.
        const taken = expand(area, 0.7);
        if (
          ctx.props.some(
            (p) =>
              p.model !== 'town_wall' &&
              p.x > taken.x0 &&
              p.x < taken.x1 &&
              p.z > taken.z0 &&
              p.z < taken.z1,
          )
        )
          continue;
        const clutter = (style: 'firewood' | 'cargo' | 'barrels' | 'crates' | 'sacks') => {
          if (ctx.isFree(x, z, 0.6)) {
            ctx.props.push({
              model: 'clutter',
              style,
              x: round2(x),
              z: round2(z),
              rotationDeg: round2(facing),
            });
          }
        };
        if (kind === 'shed') {
          if (!ctx.isFreeRect(area, 0)) continue;
          ctx.canvas.paint(area, null, 1);
          ctx.canvas.forRect(area, (index) => {
            ctx.built[index] = 1;
          });
          ctx.props.push({
            model: 'shed',
            x: round2(x),
            z: round2(z),
            rotationDeg: facingDeg(nx, nz),
            width: round2(run),
            depth: deep,
            height: round2(2.5 + 0.4 * r(3)),
          });
        } else if (kind === 'plot') {
          gardenBed(
            ctx,
            round2(x),
            round2(z),
            round2(w),
            round2(d),
            r(3) < 0.6 ? 'cabbage' : 'flowers',
          );
        } else if (kind === 'tree') {
          plantTree(ctx, r(3) < 0.5 ? 'tree_oak' : 'tree_birch', x, z, 0.62 + 0.26 * r(4));
        } else if (kind === 'cart') {
          if (ctx.isFree(x, z, 0.8)) {
            ctx.props.push({
              model: 'wagon',
              ...(r(3) < 0.6 ? { style: 'handcart' as const } : {}),
              x: round2(x),
              z: round2(z),
              rotationDeg: round2(facing + 60 + 50 * r(4)),
            });
          }
        } else if (kind === 'wood') {
          clutter('firewood');
        } else {
          clutter((['barrels', 'cargo', 'crates', 'sacks'] as const)[Math.floor(4 * r(3))]!);
        }
      }
    }
  }
}

/** The footprint and the way before it. */
function way(area: Rect, nx: number, nz: number, straight: boolean): Rect {
  if (!straight) return area;
  return rect(
    area.x0 + Math.min(nx, 0) * WAY_M,
    area.z0 + Math.min(nz, 0) * WAY_M,
    area.x1 + Math.max(nx, 0) * WAY_M,
    area.z1 + Math.max(nz, 0) * WAY_M,
  );
}
