/**
 * The sea beyond the edge of the zone (docs/modules/client-world-map.md „Moře kolem listu“). The map used to draw its
 * last row out over the margin, which made stripes wherever that row was not all the same. Now the same painter goes on:
 * depth, ripples, ink of the shore and blotches of the paper (`waterPigment`, `paperWash`) at every point around the
 * zone, along a coast that carries on from the one in the zone (`outerCoast`), for a zone of any depth.
 *
 * It is painted once, in pieces: the strips around the sheet, where the blotches of the sheet run out, the coast on both
 * sides until it repeats itself, and one tile of open sea for everything farther out. They overlap and agree in every
 * pixel, so whoever draws them (`atlas-sea-draw.ts`) need not care about seams. Pure (no DOM).
 */
import { decodeGroundRuns, type ZoneScene } from '@ronnage/content-schema';
import {
  type OpenSea,
  OUTER_SEA_RUN_M,
  outerCoast,
  openSeaOf,
  PARCHMENT,
  SEA_PERIOD_M,
} from './atlas-closed';
import { ATLAS_FOG, hex, INK } from './atlas-palette';
import {
  atlasPxPerM,
  BLOTCH_CELLS_M,
  BLOTCH_SALTS,
  boxBlur,
  chamferDistance,
  GRAIN_SALT,
  hash2,
  paperWash,
  sampleField,
  SHORE_BAND_M,
  SHORE_BLUR_CELLS,
  valueNoise,
  waterPigment,
} from './atlas-paint';

/** Over this width the blotches of the sheet go over to the ones that repeat (m). */
const BLEND_M = 96;
/** The pieces reach under each other and under the sheet by this much (m). */
export const SEA_OVERLAP_M = 4;
/** Deep water begins this far from the shore, with some air (m): below it nothing knows of the coast any more. */
const DEEP_M = 44;
/** Air above the northernmost point of a coast (m). */
const AIR_M = 6;
/** How far the coast inside the zone may turn from one metre to the next: a creek is no coast (m). */
const COAST_STEP_M = 6;
const OPEN_WATER = hex('#4d8fb0');

/** Where the sea begins in the south: z of the shore at any x, inside the zone and out. */
export interface SeaShore extends OpenSea {
  readonly widthM: number;
  readonly depthM: number;
  /** z of the coast (m). */
  readonly coastAt: (x: number) => number;
}

export function seaShoreOf(scene: ZoneScene): SeaShore | null {
  const sea = openSeaOf(scene);
  if (!sea) return null;
  const { cols, rows, cell_size_m: cellM, palette, runs } = scene.ground;
  const cells = decodeGroundRuns(runs, cols * rows);
  const water = palette.indexOf('water');
  const { width_m: widthM, depth_m: depthM } = scene;
  const first = Math.round(sea.from / cellM);
  const end = Math.round(sea.to / cellM);
  // Followed from both ends towards the middle: only the ends are asked for closely.
  const line = new Float32Array(cols).fill(rows);
  const step = Math.max(1, Math.round(COAST_STEP_M / cellM));
  const follow = (from: number, to: number, by: 1 | -1, shore: number) => {
    let row = rows - Math.round(shore / cellM);
    for (let col = from; col !== to; col += by) {
      const wet = (r: number) => r >= rows || cells[r * cols + col] === water;
      const before = row;
      row = Math.min(rows, before + step);
      while (row > Math.max(0, before - step) && wet(row - 1)) row--;
      if (row === before + step) while (row < rows && !wet(row)) row++;
      line[col] = row;
    }
  };
  const middle = Math.floor((first + end) / 2);
  follow(first, middle, 1, sea.shore.from);
  follow(end - 1, middle - 1, -1, sea.shore.to);
  return {
    ...sea,
    widthM,
    depthM,
    coastAt(x) {
      if (x < sea.from) return depthM - outerCoast(sea.from - x, -1, sea.shore.from);
      if (x >= sea.to) return depthM - outerCoast(x - sea.to, 1, sea.shore.to);
      return (line[Math.min(cols - 1, Math.floor(x / cellM))] as number) * cellM;
    },
  };
}

/** A painted piece: RGBA, `x`, `z` = its north-western corner (m). */
export interface SeaPiece {
  /** `strip` = beside the sheet, `coast` = repeats every `SEA_PERIOD_M` outwards, `open` = in every direction. */
  readonly kind: 'strip' | 'coast' | 'open';
  readonly side: -1 | 0 | 1;
  readonly x: number;
  readonly z: number;
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray<ArrayBuffer>;
}

export interface SeaPainter {
  readonly shore: SeaShore;
  readonly pxPerM: number;
  /** South of it a picture of the open sea may lie: no coast reaches there (z, m). */
  readonly openFrom: number;
  readonly pieces: readonly SeaPiece[];
  readonly done: boolean;
  /** Paints up to `rows` more rows; true when all pieces are complete. */
  step(rows: number): boolean;
}

/** Null for a zone no sea leaves in the south. */
export function createSeaPainter(scene: ZoneScene, pxPerM?: number): SeaPainter | null {
  const shore = seaShoreOf(scene);
  if (!shore) return null;
  const { widthM, depthM, coastAt } = shore;
  const k = pxPerM ?? atlasPxPerM(widthM, depthM);
  const { cols, rows, cell_size_m: cellM, palette, runs } = scene.ground;
  const cells = decodeGroundRuns(runs, cols * rows);
  const water = palette.indexOf('water');
  /** Pixels until the sea repeats itself. */
  const period = Math.round(SEA_PERIOD_M * k);

  const range = (from: number, to: number) => {
    let [low, high] = [Infinity, -Infinity];
    for (let x = from; x <= to; x += 2) {
      const z = coastAt(x);
      [low, high] = [Math.min(low, z), Math.max(high, z)];
    }
    return { low, high };
  };
  const reach = OUTER_SEA_RUN_M + SEA_PERIOD_M;
  const [westCoast, eastCoast] = [range(-reach, 0), range(widthM, widthM + reach)];
  const openFrom = Math.max(westCoast.high, eastCoast.high) + DEEP_M;

  // Whole pixels, so every piece asks the same places.
  const snap = (metres: number) => Math.round(metres * k) / k;
  const piece = (
    kind: SeaPiece['kind'],
    side: SeaPiece['side'],
    x0: number,
    z0: number,
    x1: number,
    z1: number,
  ): SeaPiece => {
    const [x, z] = [snap(x0), snap(z0)];
    const [width, height] = [Math.round((x1 - x) * k), Math.round((z1 - z) * k)];
    return { kind, side, x, z, width, height, data: new Uint8ClampedArray(width * height * 4) };
  };
  const over = SEA_OVERLAP_M;
  const foot = depthM + BLEND_M;
  const pieces = [
    piece('open', 0, 0, 0, (period + over * k) / k, (period + over * k) / k),
    piece('coast', -1, -reach - over, westCoast.low - AIR_M, over, openFrom + over),
    piece('coast', 1, widthM - over, eastCoast.low - AIR_M, widthM + reach + over, openFrom + over),
    // Beside a sea that is deep inside the zone already, down to its last row.
    ...(foot > openFrom
      ? [
          piece('strip', -1, -BLEND_M, openFrom, over, foot),
          piece('strip', 1, widthM - over, openFrom, widthM + BLEND_M, foot),
        ]
      : []),
    piece('strip', 0, -BLEND_M, depthM - over, widthM + BLEND_M, foot),
  ];

  const isLand = (x: number, z: number): boolean => {
    if (x >= 0 && x < widthM && z >= 0 && z < depthM) {
      const cell = Math.floor(z / cellM) * cols + Math.floor(x / cellM);
      return cells[cell] !== water;
    }
    return z < coastAt(x);
  };

  /** Distances around a piece, in cells of 1 m; null = deep water everywhere. */
  const fieldOf = ({ kind, x, z, width, height }: SeaPiece) => {
    if (kind === 'open') return null;
    const [ox, oz] = [Math.floor(x) - DEEP_M, Math.floor(z) - DEEP_M];
    const fc = Math.ceil(width / k) + 2 * DEEP_M + 1;
    const fr = Math.ceil(height / k) + 2 * DEEP_M + 1;
    const land = new Uint8Array(fc * fr);
    for (let r = 0; r < fr; r++) {
      for (let c = 0; c < fc; c++) land[r * fc + c] = isLand(ox + c + 0.5, oz + r + 0.5) ? 1 : 0;
    }
    const wet = land.map((v) => 1 - v);
    const waterDist = chamferDistance(land, fc, fr, 1, 40);
    const landDist = chamferDistance(wet, fc, fr, 1, 8);
    const signed = waterDist.map((d, i) => d - (landDist[i] as number));
    boxBlur(signed, fc, fr, SHORE_BLUR_CELLS);
    return { ox, oz, fc, fr, waterDist, landDist, signed };
  };

  const [wide, fine] = BLOTCH_CELLS_M;
  const wrapped = (px: number, py: number, cellsAcross: number, salt: number): number => {
    // The lattice repeats after `cellsAcross` cells: the noise of a torus.
    const [u, v] = [(px / period) * cellsAcross, (py / period) * cellsAcross];
    const [i, j] = [Math.floor(u), Math.floor(v)];
    const [fu, fv] = [u - i, v - j];
    const at = (a: number, b: number) =>
      hash2(mod(i + a, cellsAcross), mod(j + b, cellsAcross), salt);
    const [su, sv] = [fu * fu * (3 - 2 * fu), fv * fv * (3 - 2 * fv)];
    const top = at(0, 0) + (at(1, 0) - at(0, 0)) * su;
    const low = at(0, 1) + (at(1, 1) - at(0, 1)) * su;
    return top + (low - top) * sv;
  };
  const [wideCells, fineCells] = [Math.round(SEA_PERIOD_M / wide), Math.round(SEA_PERIOD_M / fine)];

  const out = new Float32Array(3);
  let index = 0;
  let row = 0;
  let field: ReturnType<typeof fieldOf> = null;

  const paintRow = (target: SeaPiece, py: number) => {
    const { width, data } = target;
    const [left, top] = [Math.round(target.x * k), Math.round(target.z * k)];
    const z = (top + py + 0.5) / k;
    for (let px = 0; px < width; px++) {
      const x = (left + px + 0.5) / k;
      const at = (py * width + px) * 4;
      let dist = 40;
      if (field) {
        const [fx, fz] = [x - field.ox, z - field.oz];
        const { fc, fr } = field;
        const cell = Math.floor(fz) * fc + Math.floor(fx);
        const near =
          (field.waterDist[cell] as number) <= SHORE_BAND_M &&
          (field.landDist[cell] as number) <= SHORE_BAND_M;
        dist = near
          ? sampleField(field.signed, fc, fr, 1, fx, fz)
          : (field.landDist[cell] as number) > 0
            ? -(field.landDist[cell] as number)
            : sampleField(field.waterDist, fc, fr, 1, fx, fz);
        if (dist <= 0) {
          // Land nobody walks on is bare paper; the ink of the shore belongs to the drawing.
          const a = Math.max(0, 1 + dist / 1.6) * 0.34;
          data.set(INK, at);
          data[at + 3] = a * 255;
          continue;
        }
      }
      waterPigment(out, dist, ...OPEN_WATER);
      const [gx, gy] = [left + px, top + py];
      const far = Math.hypot(Math.max(0, -x, x - widthM), Math.max(0, z - depthM));
      const own = target.kind === 'open' ? 1 : smooth(far / BLEND_M);
      let blotch = 0;
      for (const [cellsAcross, cellSize, salt, strength] of [
        [wideCells, wide, BLOTCH_SALTS[0], 0.16],
        [fineCells, fine, BLOTCH_SALTS[1], 0.08],
      ] as const) {
        const here = own < 1 ? valueNoise(x / cellSize, z / cellSize, salt) : 0;
        const there = own > 0 ? wrapped(gx + 0.5, gy + 0.5, cellsAcross, salt) : 0;
        blotch += (here * (1 - own) + there * own - 0.5) * strength;
      }
      const grain = hash2(mod(gx, period), mod(gy, period), GRAIN_SALT);
      paperWash(data, at, out[0] as number, out[1] as number, out[2] as number, blotch, grain);
    }
  };

  return {
    shore,
    pxPerM: k,
    openFrom,
    pieces,
    get done() {
      return index >= pieces.length;
    },
    step(count) {
      for (let left = Math.max(1, Math.floor(count)); left > 0 && index < pieces.length; left--) {
        const target = pieces[index] as SeaPiece;
        if (row === 0) field = fieldOf(target);
        paintRow(target, row);
        if (++row < target.height) continue;
        row = 0;
        index += 1;
        field = null;
      }
      return index >= pieces.length;
    },
  };
}

/** Cells of the paper over the sea beyond the zone (m) and how far out they go; beyond, all is bare parchment. */
export const OUTER_FOG_CELL_M = 16;
const OUTER_FOG_M = 384;
/** From a shore somebody knows the water is seen this far (m), then it runs out over the same way again. */
const SEEN_FROM_SHORE_M = 150;
/** Unseen water runs out into the parchment over this way (m), as the land of the sheet does. */
const OUTER_FOG_FADE_M = 48;

export interface OuterFog {
  readonly x: number;
  readonly z: number;
  readonly cols: number;
  readonly rows: number;
  readonly data: Uint8ClampedArray<ArrayBuffer>;
  /** False = all of the shore is known, nothing to draw. */
  readonly hides: boolean;
}

/**
 * How much of the sea beyond the zone is known: where somebody on the water would see more known edge than unknown one
 * (by the angle it fills), so a known stretch of the coast opens a round bay before it as wide as itself and nothing
 * runs out in stripes. While some of the shore is unknown, the far water is too; who knows all of it sees the sea to
 * the frame. `paper` = share of paper (0–255) of the cells of `grid`. Pure.
 */
export function outerFog(
  shore: SeaShore,
  paper: Uint8Array,
  grid: { readonly cols: number; readonly rows: number; readonly cellM: number },
): OuterFog {
  const { widthM, depthM, coastAt } = shore;
  const cell = OUTER_FOG_CELL_M;
  /** x, z, share of paper, which way the edge faces (−1 west, 1 east, 0 south). */
  const edge: number[] = [];
  const ask = (x: number, z: number, side: -1 | 0 | 1) => {
    const c = Math.min(grid.cols - 1, Math.floor(x / grid.cellM));
    const r = Math.min(grid.rows - 1, Math.floor(z / grid.cellM));
    edge.push(x, z, (paper[r * grid.cols + c] as number) / 255, side);
  };
  const step = grid.cellM;
  const [west, east] = [coastAt(0), coastAt(widthM - 1)];
  for (let z = west + step / 2; z < depthM; z += step) ask(0, z, -1);
  for (let z = east + step / 2; z < depthM; z += step) ask(widthM - 0.01, z, 1);
  for (let x = shore.from + step / 2; x < shore.to; x += step) ask(x, depthM - 0.01, 0);
  let hides = false;
  for (let i = 2; i < edge.length; i += 4) hides ||= (edge[i] as number) > 0;

  const x = -OUTER_FOG_M;
  // North of every coast beside the sheet.
  const z = Math.floor((depthM - Math.max(shore.shore.from, shore.shore.to) - 160) / cell) * cell;
  const cols = Math.ceil((widthM + 2 * OUTER_FOG_M) / cell);
  const rows = Math.ceil((depthM + OUTER_FOG_M - z) / cell);
  const data = new Uint8ClampedArray(hides ? cols * rows * 4 : 0);
  if (!hides) return { x, z, cols, rows, data, hides };
  // Beyond its end the coast goes on as a mirror of itself: known for as long as it is known up to the end, then not.
  const runOf = (side: -1 | 1, corner: number): number => {
    let run = 0;
    const count = edge.length / 4;
    const follow = (which: number, k: number): boolean => {
      if (edge[k * 4 + 3] !== which) return true;
      if ((edge[k * 4 + 2] as number) >= 0.5) return false;
      run += step;
      return true;
    };
    for (let k = 0; k < count; k++) if (!follow(side, k)) return run;
    // Along the south only from where the sea begins there.
    if (corner !== (side < 0 ? 0 : widthM)) return run;
    for (let k = 0; k < count; k++) if (!follow(0, side < 0 ? k : count - 1 - k)) return run;
    return run;
  };
  const ends = [
    [-1, west, runOf(-1, shore.from)],
    [1, east, runOf(1, shore.to)],
  ] as const;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      let [px, pz] = [x + (c + 0.5) * cell, z + (r + 0.5) * cell];
      // A cell under the sheet is as its nearest edge: the picture is drawn soft and reaches there.
      const inside = Math.min(px, widthM - px, depthM - pz);
      if (inside >= 0) {
        if (inside === depthM - pz) pz = depthM + cell / 2;
        else px = inside === px ? -cell / 2 : widthM + cell / 2;
      }
      const facing = (side: number) => (side === 0 ? pz - depthM : side < 0 ? -px : px - widthM);
      let [sum, angles, nearest, known] = [0, 0, Infinity, Infinity];
      for (const [side, z0, run] of ends) {
        const away = facing(side);
        if (away <= 0) continue;
        sum += Math.atan2(away, pz - z0 + run);
        angles += Math.atan2(away, pz - z0);
      }
      for (let i = 0; i < edge.length; i += 4) {
        const d2 = ((edge[i] as number) - px) ** 2 + ((edge[i + 1] as number) - pz) ** 2 + 1;
        nearest = Math.min(nearest, d2);
        if ((edge[i + 2] as number) < 0.5) known = Math.min(known, d2);
        const angle = (Math.max(0, facing(edge[i + 3] as number)) * step) / d2;
        sum += (edge[i + 2] as number) * angle;
        angles += angle;
      }
      // Rather water or paper than a haze of both: what lies between is a soft edge.
      const near = smooth((sum / angles - 0.35) / 0.3);
      const share = Math.max(near, smooth(Math.sqrt(known) / SEEN_FROM_SHORE_M - 1));
      const out = smooth(Math.sqrt(nearest) / OUTER_FOG_FADE_M);
      const at = (r * cols + c) * 4;
      for (let i = 0; i < 3; i++) {
        data[at + i] = (ATLAS_FOG[i] as number) * (1 - out) + (PARCHMENT[i] as number) * out;
      }
      data[at + 3] = 255 * share * (ATLAS_FOG[3] + (1 - ATLAS_FOG[3]) * out);
    }
  }
  return { x, z, cols, rows, data, hides };
}

/** Waves keep this far from every shore (m) and about this far from each other (px, up to twice of it). */
const WAVE_SHORE_M = 26;
const WAVE_GAP_PX = 62;
const WAVE_CELL_M = 4;

/**
 * The places of the waves over open water of a box: tied to the world, so they move with the map, about as far apart
 * on the screen at every zoom (their grid doubles). `inZone` = those over the sheet,
 * else the ones beyond it. Pure.
 */
export function seaWaves(scene: ZoneScene, shore: SeaShore) {
  const { widthM, depthM } = shore;
  const { cols, rows, cell_size_m: cellM, palette, runs } = scene.ground;
  const cells = decodeGroundRuns(runs, cols * rows);
  const water = palette.indexOf('water');
  const [wc, wr] = [Math.ceil(widthM / WAVE_CELL_M), Math.ceil(depthM / WAVE_CELL_M)];
  const land = new Uint8Array(wc * wr);
  for (let row = 0; row < rows; row++) {
    const r = Math.min(wr - 1, Math.floor((row * cellM) / WAVE_CELL_M));
    for (let col = 0; col < cols; col++) {
      if (cells[row * cols + col] === water) continue;
      land[r * wc + Math.min(wc - 1, Math.floor((col * cellM) / WAVE_CELL_M))] = 1;
    }
  }
  const away = chamferDistance(land, wc, wr, WAVE_CELL_M, WAVE_SHORE_M + WAVE_CELL_M);
  // Only what the open sea reaches: no waves on a lake.
  const open = new Uint8Array(wc * wr);
  const queue: number[] = [];
  const reach = (c: number, r: number) => {
    const i = r * wc + c;
    if (c < 0 || r < 0 || c >= wc || r >= wr || open[i] || (away[i] as number) < WAVE_SHORE_M)
      return;
    open[i] = 1;
    queue.push(i);
  };
  for (let c = 0; c < wc; c++) reach(c, wr - 1);
  while (queue.length > 0) {
    const i = queue.pop() as number;
    const [c, r] = [i % wc, Math.floor(i / wc)];
    reach(c + 1, r);
    reach(c - 1, r);
    reach(c, r + 1);
    reach(c, r - 1);
  }

  return (
    box: { readonly x0: number; readonly z0: number; readonly x1: number; readonly z1: number },
    pxPerM: number,
    inZone: boolean,
    put: (x: number, z: number) => void,
  ): void => {
    const step = 2 ** Math.ceil(Math.log2(WAVE_GAP_PX / pxPerM));
    const stepZ = step / 2;
    for (let j = Math.floor(box.z0 / stepZ) - 1; j * stepZ < box.z1; j++) {
      for (let i = Math.floor(box.x0 / step) - 1; i * step < box.x1; i++) {
        if (hash2(i, j, 71) < 0.45) continue;
        const x = (i + hash2(i, j, 72)) * step;
        const z = (j + 0.5 + (hash2(i, j, 73) - 0.5) * 0.4) * stepZ;
        const inside = x >= 0 && x < widthM && z < depthM;
        if (inside !== inZone) continue;
        const wet = inside
          ? open[Math.floor(z / WAVE_CELL_M) * wc + Math.floor(x / WAVE_CELL_M)] === 1
          : z > shore.coastAt(x) + WAVE_SHORE_M;
        if (wet) put(x, z);
      }
    }
  };
}

function smooth(value: number): number {
  const t = Math.min(1, Math.max(0, value));
  return t * t * (3 - 2 * t);
}

function mod(value: number, by: number): number {
  return ((value % by) + by) % by;
}
