/**
 * R2.4 (docs/milestones/R2.md §27.2, design §9.2): the top of Černá Hláska. The rock was drawn since M6.2 and nobody was ever up
 * there; now its plateau is even and open, and only the portal leads there (`PORTAL_ARRIVALS` of ./flood-starts). In the middle
 * stands the fire bowl of the keepers, in the north the tower, in the south the arch back down.
 *
 * Three steps of the generator ask here: the heights (`levelWatchTop`), the painter of the mountains (`isWatchFloor`) and,
 * before the scatter, `placeWatchTop`. Nothing farther than `reachM` from the middle changes. The tower and the two walls keep
 * their places in the list of props (./world), everything new comes at its very end.
 */
import type { Canvas } from './canvas';
import { GROUND_INDEX, lerp, smoothstep } from './canvas';
import { rect, type Point, type Rect } from './layout';
import type { PropSpec } from './prop-spec';
import { hashInts, valueNoise } from './random';
import { facingDeg } from './south-canvas';
import { BLACK_WATCH } from './world-layout';

const { x: X, z: Z } = BLACK_WATCH;

export const WATCH_TOP = {
  /** Samples this near the middle lie at one height; the crags of the old rim begin over the next `blendM`. */
  flatM: 21,
  blendM: 4,
  /** Open floor; between it and the edge the slope rule decides (./world `applySlopeRule`). */
  openM: 18,
  /** No height and no cell farther away than this changes. */
  reachM: 25,
  tower: { x: X, z: Z - 14 },
  /** The fire bowl of the keepers, `object` of `encounter.kept_flame`. */
  bowl: { x: X, z: Z + 3 },
  /** Way back down, portal `hlaska_down`. One walks through it to the south. */
  arch: { x: X, z: Z + 18.5 },
  /** R3: the old lamp of the trial „Dva stíny“, `object` of both shadows: far enough inside their arena that one step back loses nothing. */
  lamp: { x: X - 12.5, z: Z + 0.5 },
  piers: [rect(X - 3, Z + 17.5, X - 2, Z + 19.5), rect(X + 2, Z + 17.5, X + 3, Z + 19.5)],
} as const;

/** Height of the rock at `r` metres from its middle: `craggy` as it was, `flat` where one walks. */
export function levelWatchTop(r: number, craggy: number, flat: number): number {
  const { flatM, blendM } = WATCH_TOP;
  if (r <= flatM) return flat;
  return r >= flatM + blendM ? craggy : lerp(flat, craggy, smoothstep((r - flatM) / blendM));
}

/** True on the open floor of the top. */
export const isWatchFloor = (x: number, z: number): boolean =>
  Math.hypot(x - X, z - Z) < WATCH_TOP.openM;

/** The two broken walls of the old watch, moved from the middle of the floor to its rim. */
export const WATCH_WALLS: readonly PropSpec[] = [
  { model: 'ruin_wall', x: 731, z: 592, rotationDeg: 70, width: 7, depth: 1.4, height: 3.2 },
  { model: 'ruin_wall', x: 762.5, z: 592, rotationDeg: 110, width: 6, depth: 1.4, height: 2.4 },
];
export const WATCH_TOWER: PropSpec = {
  model: 'fortress_tower',
  ...WATCH_TOP.tower,
  scale: 1.35,
  rotationDeg: 12,
};
/** Edge of the tower at scale 1 (m), as the client draws it. */
const TOWER_M = 6;
const COLUMN_RADIUS_M = 0.7;
const BOWL_RADIUS_M = 0.8;
const STONE_RADIUS_M = 0.5;
/** The foot of the lamp, 2 × 2 cells: elsewhere a lamp is a thin pole one walks through, here people gather around it. */
const LAMP_RADIUS_M = 0.5;
/** Width × depth of the goods (m), as `SOLID_FOOTPRINTS` of ./south-solid has them; the test compares the cells. */
const GOODS: Partial<Record<PropSpec['model'], readonly [number, number]>> = {
  clutter: [2.4, 0.9],
  bench: [1.8, 0.7],
};

const column = (x: number, z: number, scale: number): PropSpec => ({
  model: 'ruin_column',
  x,
  z,
  rotationDeg: Math.round(x * 29 + z * 7) % 360,
  scale,
});
const stone = (x: number, z: number, scale: number): PropSpec => ({
  model: 'rock_small',
  x,
  z,
  rotationDeg: Math.round(x * 53 + z * 11) % 360,
  scale,
});

/** What came with R2.4, at the end of the list of all props. The rim holds it, so the marks of the guardian find free ground. */
export const watchTopProps = (): PropSpec[] => [
  { model: 'campfire', ...WATCH_TOP.bowl },
  { model: 'ruin_arch', ...WATCH_TOP.arch, rotationDeg: 0 },
  column(735.5, 616, 1.1),
  column(756.5, 616, 0.8),
  column(730.5, 604, 0.7),
  column(761.5, 604, 1.2),
  // Wood nobody carries any more, beside the tower, and the bench from which the keepers watched the lake.
  { model: 'clutter', style: 'firewood', x: 738.4, z: 588.8, rotationDeg: 285 },
  { model: 'bench', x: 730.2, z: 598.2, rotationDeg: facingDeg(-1, 0) },
  stone(733.4, 596.6, 1.1),
  stone(734.3, 587.6, 0.8),
  stone(760.4, 588.6, 1.2),
  stone(761.2, 596.8, 0.9),
  stone(758.4, 614.2, 0.7),
  // R3 (docs/milestones/R3.md §7.2), behind everything older.
  { model: 'lamp_post', ...WATCH_TOP.lamp },
];

/** Old paving around the bowl and from the arch past it to the tower: stones the wind sweeps free. */
const COURT_M = 6.5;
const COURT_WANDER_M = 3.5;
const PATH_HALF_M = 1.7;

interface Painted {
  canvas: Canvas;
  seed: number;
  /** Cells the slope rule may close, and those it leaves alone (./world). */
  mountain: Uint8Array;
  built: Uint8Array;
}

/** Cells of a rectangle `width` × `depth` turned around its middle. */
function turnedCells(canvas: Canvas, prop: PropSpec, width: number, depth: number): number[] {
  const turn = (-(prop.rotationDeg ?? 0) * Math.PI) / 180;
  const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
  const reach = Math.hypot(width, depth) / 2;
  const cells: number[] = [];
  canvas.forRect(
    rect(prop.x - reach, prop.z - reach, prop.x + reach, prop.z + reach),
    (index, x, z) => {
      const [dx, dz] = [x - prop.x, z - prop.z];
      if (Math.abs(dx * cos - dz * sin) > width / 2) return;
      if (Math.abs(dx * sin + dz * cos) <= depth / 2) cells.push(index);
    },
  );
  return cells;
}

/** Paves the court and closes what stands on the top. Before the scatter: nothing grows up there. */
export function placeWatchTop({ canvas, seed, mountain, built }: Painted): void {
  const { bowl, arch, tower, piers } = WATCH_TOP;
  const cobble = GROUND_INDEX.cobble;
  canvas.forCircle(X, Z, WATCH_TOP.openM, (index, x, z) => {
    const wander = COURT_WANDER_M * (valueNoise(hashInts(seed, 527), x, z, 4) - 0.5);
    const court = Math.hypot(x - bowl.x, z - bowl.z) + 2 * wander < COURT_M;
    const path = z > tower.z && z < arch.z + 1 && Math.abs(x - X) + 0.5 * wander < PATH_HALF_M;
    if (court || path) canvas.ground[index] = cobble;
  });
  const close = (index: number) => {
    canvas.blocked[index] = 1;
    mountain[index] = 0;
    built[index] = 1;
  };
  const towerM = TOWER_M * (WATCH_TOWER.scale ?? 1);
  turnedCells(canvas, WATCH_TOWER, towerM, towerM).forEach(close);
  for (const wall of WATCH_WALLS)
    turnedCells(canvas, wall, wall.width ?? 0, wall.depth ?? 0).forEach(close);
  for (const pier of piers as readonly Rect[]) canvas.forRect(pier, close);
  for (const prop of watchTopProps()) {
    const { model, x, z, scale = 1 } = prop;
    const round = (radius: number) => canvas.forCircle(x, z, radius, close);
    if (model === 'campfire') round(BOWL_RADIUS_M);
    else if (model === 'ruin_column') round(COLUMN_RADIUS_M * scale);
    else if (model === 'rock_small') round(STONE_RADIUS_M * scale);
    else if (model === 'lamp_post') round(LAMP_RADIUS_M);
    const goods = GOODS[model];
    if (goods) turnedCells(canvas, prop, ...goods).forEach(close);
  }
}

/** Where the portals end: up in front of the arch, down west of the sleeping one (`arrive` of `zone.portals`). */
export const WATCH_ARRIVALS: readonly Point[] = [
  { x: X, z: Z + 13 },
  { x: 703, z: 600 },
];
