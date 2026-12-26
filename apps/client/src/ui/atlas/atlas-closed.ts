/**
 * M6.3: the closed mountain slices beside the southern coast on the world atlas. Relief shading drew
 * them as crumpled grey paper; they take the parchment and the inked peaks of the map border instead
 * (`atlas-paint.ts` fades the painting out, `atlas.ts` draws the glyphs). Closed = bare rock south of the
 * old square of the zone, well away from everything else. Pure (tested).
 */
import { decodeGroundRuns, type ZoneScene } from '@ronnage/content-schema';

/** Colour of the parchment around the sheet (`atlas.ts` fills the margins with it). */
export const PARCHMENT: readonly [number, number, number] = [205, 185, 143];
/** Edge of a mask cell (m). */
const CELL_M = 8;
/** The painting fades into the parchment between these distances from open land (m). */
const FADE_M: readonly [number, number] = [14, 46];

/** Shorter runs of water at the southern edge are a river, not the sea (m). */
const SEA_MIN_M = 64;

/**
 * Where the sea leaves the sheet in the south (m along x), null without one: no peaks are drawn out there,
 * the world has none either (`zoneOpenings` of the 3D sea).
 */
export interface OpenSea {
  readonly from: number;
  readonly to: number;
  /** M6.4: how far north of the southern edge the water reaches at both ends (m): the shore goes on from there. */
  readonly shore: { readonly from: number; readonly to: number };
}

export function openSeaOf(scene: ZoneScene): OpenSea | null {
  const { cols, rows, cell_size_m: cellM, palette, runs } = scene.ground;
  const water = palette.indexOf('water');
  if (water < 0) return null;
  const cells = decodeGroundRuns(runs, cols * rows);
  const last = cells.slice((rows - 1) * cols);
  let best: { from: number; to: number } | null = null;
  let start = -1;
  for (let col = 0; col <= cols; col++) {
    const wet = col < cols && last[col] === water;
    if (wet && start < 0) start = col;
    if (wet || start < 0) continue;
    const run = { from: start * cellM, to: col * cellM };
    if (run.to - run.from >= Math.max(SEA_MIN_M, best ? best.to - best.from : 0)) best = run;
    start = -1;
  }
  if (!best) return null;
  const reach = (x: number): number => {
    const col = Math.min(cols - 1, Math.max(0, Math.round(x / cellM)));
    let row = rows;
    while (row > 0 && cells[(row - 1) * cols + col] === water) row--;
    return (rows - row) * cellM;
  };
  return { ...best, shore: { from: reach(best.from), to: reach(best.to - cellM) } };
}

/** Share of parchment (0–1) at a world point; null for a map without closed slices. */
export function closedLandOf(scene: ZoneScene): ((x: number, z: number) => number) | null {
  const { cols, rows, cell_size_m: cellM, palette, runs } = scene.ground;
  const rock = palette.indexOf('rock');
  const south = scene.width_m;
  if (rock < 0 || scene.depth_m <= south) return null;
  const cells = decodeGroundRuns(runs, cols * rows);
  const per = Math.max(1, Math.round(CELL_M / cellM));
  const mc = Math.ceil(cols / per);
  const mr = Math.ceil(rows / per);
  const distance = new Float32Array(mc * mr);
  let any = false;
  for (let r = 0; r < mr; r++) {
    for (let c = 0; c < mc; c++) {
      let bare = (r + 0.5) * per * cellM > south;
      for (let k = 0; bare && k < 9; k++) {
        const col = Math.min(cols - 1, Math.floor((c + (0.5 + (k % 3)) / 3) * per));
        const row = Math.min(rows - 1, Math.floor((r + (0.5 + Math.floor(k / 3)) / 3) * per));
        bare = cells[row * cols + col] === rock;
      }
      distance[r * mc + c] = bare ? 1e6 : 0;
      any ||= bare;
    }
  }
  if (!any) return null;
  // Chamfer distance (m) to everything that is not bare rock.
  const relax = (i: number, c: number, r: number, dc: number, dr: number) => {
    const [nc, nr] = [c + dc, r + dr];
    if (nc < 0 || nr < 0 || nc >= mc || nr >= mr) return;
    const next = (distance[nr * mc + nc] as number) + CELL_M * Math.hypot(dc, dr);
    if (next < (distance[i] as number)) distance[i] = next;
  };
  for (let r = 0; r < mr; r++) {
    for (let c = 0; c < mc; c++) {
      for (const [dc, dr] of [
        [-1, 0],
        [0, -1],
        [-1, -1],
        [1, -1],
      ] as const) {
        relax(r * mc + c, c, r, dc, dr);
      }
    }
  }
  for (let r = mr - 1; r >= 0; r--) {
    for (let c = mc - 1; c >= 0; c--) {
      for (const [dc, dr] of [
        [1, 0],
        [0, 1],
        [1, 1],
        [-1, 1],
      ] as const) {
        relax(r * mc + c, c, r, dc, dr);
      }
    }
  }
  const at = (c: number, r: number) =>
    distance[Math.min(Math.max(r, 0), mr - 1) * mc + Math.min(Math.max(c, 0), mc - 1)] as number;
  return (x, z) => {
    if (z <= south) return 0;
    const fx = x / CELL_M - 0.5;
    const fz = z / CELL_M - 0.5;
    const c = Math.floor(fx);
    const r = Math.floor(fz);
    const [tx, tz] = [fx - c, fz - r];
    const top = at(c, r) * (1 - tx) + at(c + 1, r) * tx;
    const low = at(c, r + 1) * (1 - tx) + at(c + 1, r + 1) * tx;
    const d = top * (1 - tz) + low * tz;
    const t = Math.min(Math.max((d - FADE_M[0]) / (FADE_M[1] - FADE_M[0]), 0), 1);
    return t * t * (3 - 2 * t);
  };
}

/** How high the outer sea climbs beside the bay (m) and over which way from its shore. */
const OUTER_SEA_RISE_M = 78;
/** … and where the water of the sheet reaches far north itself (a sea of its own at the edge), this much on top. */
const OUTER_SEA_MORE_M = 52;
export const OUTER_SEA_RUN_M = 300;
/** The climb ends a little before, so what the shore does to the water (`atlas-sea.ts`) repeats itself too (m). */
const OUTER_SEA_CLIMB_M = 256;
/** From there on the coast repeats itself after this way (m), so one painted piece reaches to every frame. */
export const SEA_PERIOD_M = 448;

/**
 * M6.3: the coast beside the sheet: the sea does not end with the bay, it goes on round the capes to the frame
 * of the picture. How far north of the southern edge it reaches (m), `d` metres outwards from the shore of
 * the bay, where the water stands `shore` metres north of the edge (M6.4). Drawn only: nobody gets there. Pure.
 */
export function outerCoast(d: number, side: -1 | 1, shore = 0): number {
  if (d <= 0) return shore;
  const t = Math.min(d / OUTER_SEA_CLIMB_M, 1);
  const more = Math.max(OUTER_SEA_RISE_M - shore, OUTER_SEA_MORE_M);
  const rise = shore + more * t * t * (3 - 2 * t);
  const wave = (d * Math.PI * 2) / SEA_PERIOD_M;
  const wobble = 7 * Math.sin(wave * 3 + side) + 4 * Math.sin(wave * 8 + 2 * side);
  return Math.max(0, rise + wobble * Math.min(1, d / 60));
}

/** The middle of a name that stays on the sheet: `hw` = half its width, `inset` = air at the edges (px). Pure. */
export function insideSheet(
  sx: number,
  hw: number,
  sheet: { readonly x: number; readonly w: number },
  inset: number,
): number {
  const [low, high] = [sheet.x + inset + hw, sheet.x + sheet.w - inset - hw];
  return low > high ? sx : Math.min(Math.max(sx, low), high);
}

/** Room a peak needs around itself on the parchment (px). */
const PEAK_AIR_PX = 4;

/**
 * M6.3: does a peak of the map border fit whole on the parchment: beside the sheet, never half under it, and
 * not in a strip between sheet and frame that is too narrow for it. `sx`, `sy` = middle of its foot,
 * `size` = its height (px). At the outer frame of a wide margin it may run out of the picture, as before.
 */
export function peakFits(
  sx: number,
  sy: number,
  size: number,
  sheet: { readonly x: number; readonly y: number; readonly w: number; readonly h: number },
  vp: { readonly width: number; readonly height: number },
): boolean {
  // `drawPeak` is at most 0.82 of its height wide on each side.
  const half = size * 0.82 + PEAK_AIR_PX;
  const [left, right] = [sx - half, sx + half];
  const [top, foot] = [sy - size - PEAK_AIR_PX, sy + PEAK_AIR_PX];
  const beside = right <= sheet.x || left >= sheet.x + sheet.w;
  const over = foot <= sheet.y;
  const under = top >= sheet.y + sheet.h;
  if (!beside && !over && !under) return false;
  if (!beside && over && sheet.y < size + 2 * PEAK_AIR_PX) return false;
  if (!beside && under && vp.height - sheet.y - sheet.h < size + 2 * PEAK_AIR_PX) return false;
  if (!over && !under) {
    const room = right <= sheet.x ? sheet.x : vp.width - sheet.x - sheet.w;
    if (room < 2 * half) return false;
  }
  return true;
}
