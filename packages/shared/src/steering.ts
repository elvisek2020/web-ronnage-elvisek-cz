/**
 * M4.6 (ADR 0022, docs/milestones/M4.6.md §5): deterministic keyboard steering shared by the
 * server simulation (`movement.steer`) and the client prediction (`SteerPredictor`). Both sides
 * run exactly this code on exactly the same inputs, so a replayed step lands on the same position
 * bit for bit:
 *
 * - positions are integers in steering units of 1/1024 m (`STEER_UNITS_PER_M`); a zone of at most
 *   2048 m spans 2^21 units, far inside the safe integer range;
 * - directions come from a 16-bit angle through `steerDirection`, an integer table computed with
 *   + − × ÷ only (never `Math.sin`/`Math.cos`, whose last bits differ between JS engines);
 * - `stepWithCollision` moves axis by axis in sub-steps of at most half a cell and clamps at blocked
 *   cells, which is exact sliding along the grid's axis-aligned walls.
 *
 * FINAL CONTRACT (designer): constants and signatures; `steerDirection` and `stepWithCollision`
 * implemented by writer W1 (sim). Every function here is normative.
 */
import { decodeBlockedRuns } from '@ronnage/content-schema';

/** Steering units per metre (positions are integers in these units while steering). */
export const STEER_UNITS_PER_M = 1024;
/** 16-bit steering angle: 0..65535 maps to 0..2π (same as protocol `STEER_ANGLE_STEPS`). */
export const STEER_ANGLE_STEPS = 65_536;
/** `steerDirection` components are integers scaled by this (|d| = 16384 ± 4). */
export const STEER_DIR_SCALE = 16_384;

/**
 * Walkability grid seen by steering: structurally the sim's `NavGrid` (spatial module) and the
 * client's collision grid from the `virtual:ronnage-zone-collision` build module. Cell (col, row)
 * covers x in [col·cellSize, (col+1)·cellSize), index = row·cols + col, 1 = blocked. Everything
 * outside the grid counts as blocked. `cellSize · STEER_UNITS_PER_M` must be an even integer
 * (0.5 m → 512 units).
 */
export interface CollisionGrid {
  readonly cols: number;
  readonly rows: number;
  /** Metres per cell (0.5 for every compiled map, `MAP_CELL_SIZE_M`). */
  readonly cellSize: number;
  /** One byte per cell, 1 = blocked. Never mutated. */
  readonly blocked: Uint8Array;
}

/** Result of one steering step, in steering units. */
export interface SteerStepResult {
  x: number;
  z: number;
  /** The x component was cut short by a blocked cell or the zone edge (sliding along z). */
  blockedX: boolean;
  /** The z component was cut short (sliding along x). */
  blockedZ: boolean;
}

/** Metres -> steering units (`Math.round(m · 1024)`). Used once when steering starts. */
export function toSteerUnits(metres: number): number {
  return Math.round(metres * STEER_UNITS_PER_M);
}

/** Steering units -> metres (exact: a dyadic double). */
export function fromSteerUnits(units: number): number {
  return units / STEER_UNITS_PER_M;
}

/**
 * World heading in radians of a steering angle (three.js convention as `Position.heading`:
 * 0 faces +Z, π/2 faces +X). One constant multiplication, identical on every engine.
 */
export function headingOfSteerAngle(angle: number): number {
  return angle * (Math.PI / 32_768);
}

/**
 * Nearest steering angle of a heading in radians (any value; wrapped into 0..65535). Client-side
 * only (input → message), so it may use floating point freely: the angle it returns is what both
 * sides then use.
 */
export function steerAngleOfHeading(heading: number): number {
  if (!Number.isFinite(heading)) return 0;
  const turn = Math.PI * 2;
  const wrapped = heading - turn * Math.floor(heading / turn);
  return Math.round((wrapped / turn) * STEER_ANGLE_STEPS) % STEER_ANGLE_STEPS;
}

/**
 * Length of one steering step in units for a speed (m/s) and a tick length (ms):
 * `Math.round((speedMps · tickMs · 1024) / 1000)`, evaluated in exactly this order. The speed must be
 * the server's double (`player_speed_mps × SpeedFactor`, client: `playerSpeedMps × runFactor`).
 */
export function steerStepUnits(speedMps: number, tickMs: number): number {
  if (!(speedMps > 0) || !(tickMs > 0)) return 0;
  return Math.round((speedMps * tickMs * STEER_UNITS_PER_M) / 1000);
}

/** Cell edge in steering units (512 for 0.5 m cells); throws for a grid steering cannot use. */
export function cellUnitsOf(grid: CollisionGrid): number {
  const units = grid.cellSize * STEER_UNITS_PER_M;
  if (!Number.isInteger(units) || units < 2 || units % 2 !== 0) {
    throw new Error(`steering needs cellSize * ${STEER_UNITS_PER_M} to be an even integer`);
  }
  return units;
}

/** True when the unit position lies on a walkable cell inside the grid. */
export function isUnitWalkable(grid: CollisionGrid, x: number, z: number): boolean {
  const cell = cellUnitsOf(grid);
  if (x < 0 || z < 0) return false;
  const col = Math.floor(x / cell);
  const row = Math.floor(z / cell);
  if (col >= grid.cols || row >= grid.rows) return false;
  return grid.blocked[row * grid.cols + col] === 0;
}

/** Radians per steering angle unit (2π / 65536), one IEEE constant on every engine. */
const RADIANS_PER_ANGLE_UNIT = Math.PI / 32_768;
/** Angle units per octant (π/4). */
const OCTANT_UNITS = 8_192;

/** Negation without producing -0 (keeps `toEqual`/`Object.is` comparisons and hashes simple). */
function neg(value: number): number {
  return value === 0 ? 0 : -value;
}

/**
 * Integer direction of a steering angle: `{dx, dz}` ≈ (sin, cos)(angle) · 16384, rounded
 * (`Math.round`). Normative algorithm (docs/milestones/M4.6.md §4.5): octant reduction with integer
 * operations, then Taylor polynomials of sin/cos on [0, π/4] evaluated in Horner form with
 * + − × ÷ only. Exact at the 8 compass angles (0, 8192, ...: one component 0 or ±16384, diagonals
 * ±11585). Deterministic across JS engines (IEEE 754 doubles round every basic operation
 * correctly and JS never fuses multiply-add). The angle is reduced modulo 65536 (an integer is
 * expected; a fraction is truncated, a non-finite value counts as 0).
 */
export function steerDirection(angle: number): { dx: number; dz: number } {
  const a = (Number.isFinite(angle) ? Math.trunc(angle) : 0) & 0xffff;
  const octant = a >> 13;
  const rest = a & (OCTANT_UNITS - 1);
  const r = (octant & 1) === 1 ? OCTANT_UNITS - rest : rest;
  const theta = r * RADIANS_PER_ANGLE_UNIT;
  const t = theta * theta;
  // sin θ = θ − θ³/3! + θ⁵/5! − θ⁷/7! + θ⁹/9!, cos θ = 1 − θ²/2! + θ⁴/4! − θ⁶/6! + θ⁸/8! (Horner)
  const sin = theta * (1 - (t / 6) * (1 - (t / 20) * (1 - (t / 42) * (1 - t / 72))));
  const cos = 1 - (t / 2) * (1 - (t / 12) * (1 - (t / 30) * (1 - t / 56)));
  const s = Math.round(sin * STEER_DIR_SCALE);
  const c = Math.round(cos * STEER_DIR_SCALE);
  switch (octant) {
    case 0:
      return { dx: s, dz: c };
    case 1:
      return { dx: c, dz: s };
    case 2:
      return { dx: c, dz: neg(s) };
    case 3:
      return { dx: s, dz: neg(c) };
    case 4:
      return { dx: neg(s), dz: neg(c) };
    case 5:
      return { dx: neg(c), dz: neg(s) };
    case 6:
      return { dx: neg(c), dz: s };
    default:
      return { dx: neg(s), dz: c };
  }
}

/** Walkability of a unit position with a known cell edge (outside the grid = blocked). */
function walkableUnits(grid: CollisionGrid, cell: number, x: number, z: number): boolean {
  if (x < 0 || z < 0) return false;
  const col = Math.floor(x / cell);
  const row = Math.floor(z / cell);
  if (col >= grid.cols || row >= grid.rows) return false;
  return grid.blocked[row * grid.cols + col] === 0;
}

/**
 * One steering step (docs/milestones/M4.6.md §4.5, normative):
 *
 * 1. `{dx, dz} = steerDirection(angle)`; total displacement `tx = Math.trunc(dx · stepUnits /
 *    16384)`, `tz` likewise.
 * 2. `n = max(1, ceil(max(|tx|, |tz|) / (cellUnits / 2)))` sub-steps; sub-step i (1..n) moves
 *    `trunc(tx·i/n) − trunc(tx·(i−1)/n)` (z likewise), so the parts add up to tx exactly.
 * 3. Per sub-step, x first: if the new x lies on a blocked cell (or outside the grid), x is clamped
 *    to the last unit inside its current cell in the direction of motion (`(col+1)·cell − 1`
 *    moving +, `col·cell` moving −) and `blockedX` is set; then z the same way from the updated x.
 * 4. A start on a blocked cell (never happens in play) moves straight to the full target if that is
 *    walkable, else not at all.
 *
 * Never enters a blocked cell, never cuts a blocked corner (both axes are checked separately),
 * |displacement| ≤ stepUnits · (1 + 1/4096). Pure; no allocation besides the result. `x`, `z` and
 * `stepUnits` must be integers (steering units); a step of 0 or less does not move.
 */
export function stepWithCollision(
  grid: CollisionGrid,
  x: number,
  z: number,
  angle: number,
  stepUnits: number,
): SteerStepResult {
  const cell = cellUnitsOf(grid);
  if (!(stepUnits > 0)) return { x, z, blockedX: false, blockedZ: false };
  const { dx, dz } = steerDirection(angle);
  const tx = Math.trunc((dx * stepUnits) / STEER_DIR_SCALE) + 0;
  const tz = Math.trunc((dz * stepUnits) / STEER_DIR_SCALE) + 0;

  if (!walkableUnits(grid, cell, x, z)) {
    const nx = x + tx;
    const nz = z + tz;
    if (walkableUnits(grid, cell, nx, nz))
      return { x: nx, z: nz, blockedX: false, blockedZ: false };
    return { x, z, blockedX: tx !== 0, blockedZ: tz !== 0 };
  }

  const half = cell / 2;
  const n = Math.max(1, Math.ceil(Math.max(Math.abs(tx), Math.abs(tz)) / half));
  let cx = x;
  let cz = z;
  let blockedX = false;
  let blockedZ = false;
  for (let i = 1; i <= n; i++) {
    const px = Math.trunc((tx * i) / n) - Math.trunc((tx * (i - 1)) / n);
    const pz = Math.trunc((tz * i) / n) - Math.trunc((tz * (i - 1)) / n);
    if (px !== 0) {
      const nx = cx + px;
      if (walkableUnits(grid, cell, nx, cz)) {
        cx = nx;
      } else {
        const col = Math.floor(cx / cell);
        cx = px > 0 ? (col + 1) * cell - 1 : col * cell;
        blockedX = true;
      }
    }
    if (pz !== 0) {
      const nz = cz + pz;
      if (walkableUnits(grid, cell, cx, nz)) {
        cz = nz;
      } else {
        const row = Math.floor(cz / cell);
        cz = pz > 0 ? (row + 1) * cell - 1 : row * cell;
        blockedZ = true;
      }
    }
  }
  return { x: cx, z: cz, blockedX, blockedZ };
}

/**
 * Collision grid of a compiled map from its RLE runs (`ZoneMap.nav.blocked_runs`, the shape of
 * the `virtual:ronnage-zone-collision` module). Final.
 */
export function collisionGridFromRuns(
  cols: number,
  rows: number,
  cellSize: number,
  blockedRuns: readonly number[],
): CollisionGrid {
  return { cols, rows, cellSize, blocked: decodeBlockedRuns(blockedRuns, cols * rows) };
}

/**
 * Fully walkable grid of a zone without a map (`width` × `depth` metres; the last column/row may
 * be partial, like the sim's open zones). Final.
 */
export function openCollisionGrid(width: number, depth: number, cellSize = 0.5): CollisionGrid {
  const cols = Math.max(1, Math.ceil(width / cellSize));
  const rows = Math.max(1, Math.ceil(depth / cellSize));
  return { cols, rows, cellSize, blocked: new Uint8Array(cols * rows) };
}
