/**
 * M6.3 town kit (docs/modules/client-town.md): ivy. Two sheets of leaves a few centimetres apart; the
 * shader (`vine` in `town-material.ts`) cuts the leaves, the stems and the ragged outline out of them. The
 * sheets are split around doors, windows and signs, so nothing ever grows over them. Frame of the wall.
 */
import type { Hash, Opening } from './kit-parts';
import { paint, shade } from './kit-parts';
import type { KitWriter, V2 } from './kit-writer';
import { LEAF } from './town-palette';

export interface IvyPatch {
  readonly x0: number;
  readonly x1: number;
  /** The whole plant grows from the ground to here (m). */
  readonly top: number;
}

/** Air between the leaves and a frame (m). */
const CLEAR_M = 0.16;
/** The two sheets: distance from the wall (m) and the parameter of the shader. */
const SHEETS = [
  [0.06, 0],
  [0.14, 0.3],
] as const;

/** The rectangle `area` without the openings: at most a few rectangles, left to right. Pure. */
export function ivyPieces(area: Opening, avoid: readonly Opening[]): Opening[] {
  const holes = avoid
    .map((o) => ({
      x0: o.x0 - CLEAR_M,
      x1: o.x1 + CLEAR_M,
      y0: o.y0 - CLEAR_M,
      y1: o.y1 + CLEAR_M,
    }))
    .filter((o) => o.x1 > area.x0 && o.x0 < area.x1 && o.y1 > area.y0 && o.y0 < area.y1);
  const cuts = [area.x0, area.x1, ...holes.flatMap((o) => [o.x0, o.x1])]
    .filter((x) => x >= area.x0 && x <= area.x1)
    .sort((a, b) => a - b);
  const out: Opening[] = [];
  for (let i = 0; i + 1 < cuts.length; i++) {
    const [x0, x1] = [cuts[i] as number, cuts[i + 1] as number];
    if (x1 - x0 < 0.05) continue;
    const mid = (x0 + x1) / 2;
    let y = area.y0;
    const blocks = holes.filter((o) => o.x0 < mid && o.x1 > mid).sort((a, b) => a.y0 - b.y0);
    for (const { y0, y1 } of blocks) {
      if (y0 - y > 0.05) out.push({ x0, x1, y0: y, y1: y0 });
      y = Math.max(y, y1);
    }
    if (area.y1 - y > 0.05) out.push({ x0, x1, y0: y, y1: area.y1 });
  }
  return out;
}

/** The part of a plant between the heights `y0` and `y1` (one call per storey). */
export function ivy(
  w: KitWriter,
  plant: IvyPatch,
  y0: number,
  y1: number,
  avoid: readonly Opening[],
  hash: Hash,
): void {
  const { x0, x1, top } = plant;
  const uv = (x: number, y: number): V2 => [(x - x0) / (x1 - x0), y / top];
  const draw = () => {
    for (const piece of ivyPieces({ x0, x1, y0, y1: Math.min(y1, top) }, avoid)) {
      for (const [z, param] of SHEETS) {
        w.quad(
          [piece.x0, piece.y0, z],
          [piece.x1, piece.y0, z],
          [piece.x1, piece.y1, z],
          [piece.x0, piece.y1, z],
          paint('plaster', shade(LEAF, 0.9 + 0.2 * hash(60)), 'vine', param),
          [0.75, 0.75, 1, 1],
          [
            uv(piece.x0, piece.y0),
            uv(piece.x1, piece.y0),
            uv(piece.x1, piece.y1),
            uv(piece.x0, piece.y1),
          ],
        );
      }
    }
  };
  w.detail(() => w.fadesWhole(draw));
}
