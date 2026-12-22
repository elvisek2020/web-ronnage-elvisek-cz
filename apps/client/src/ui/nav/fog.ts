/**
 * Explored-area fog v1 of the zone map (docs/milestones/M4.5.md §7.4): a bitset of 8 m cells,
 * revealed in a radius of 40 m around the own character on every nav tick. Stored per character
 * and zone in localStorage as `{"c": cols, "r": rows, "b": base64(bitset)}`; broken data or a
 * different grid size starts empty. Client-only convenience: it hides nothing the client does not
 * already have (the whole map is in the build) – server-side fog is deferred (M6.3).
 *
 * M6.2 (docs/milestones/M6.2.md §3.1, §12.3): the zone grew from 256 m to 1024 m with the old
 * valley at offset 0, so a stored 32 × 32 grid becomes a 128 × 128 one under the SAME key: the
 * old cell (c, r) is the new cell (c, r) (`migrateFogGrid`, applied by `NavModel.setZone`).
 */

export const FOG_CELL_M = 8;
export const FOG_REVEAL_RADIUS_M = 40;

export interface FogGrid {
  readonly cols: number;
  readonly rows: number;
  readonly cellM: number;
  /** Bit `row * cols + col` = revealed (LSB first in each byte). */
  readonly bits: Uint8Array;
}

function byteLength(cols: number, rows: number): number {
  return Math.ceil((cols * rows) / 8);
}

/** Grid size for a zone of `width × depth` metres. */
export function fogSize(
  width: number,
  depth: number,
  cellM = FOG_CELL_M,
): { cols: number; rows: number } {
  const safe = (value: number) => (Number.isFinite(value) && value > 0 ? value : cellM);
  return {
    cols: Math.max(1, Math.ceil(safe(width) / cellM)),
    rows: Math.max(1, Math.ceil(safe(depth) / cellM)),
  };
}

export function createFog(width: number, depth: number, cellM = FOG_CELL_M): FogGrid {
  const { cols, rows } = fogSize(width, depth, cellM);
  return { cols, rows, cellM, bits: new Uint8Array(byteLength(cols, rows)) };
}

export function isRevealed(fog: FogGrid, col: number, row: number): boolean {
  if (col < 0 || row < 0 || col >= fog.cols || row >= fog.rows) return false;
  const index = row * fog.cols + col;
  return ((fog.bits[index >> 3] as number) & (1 << (index & 7))) !== 0;
}

function setRevealed(fog: FogGrid, col: number, row: number): boolean {
  const index = row * fog.cols + col;
  const byte = index >> 3;
  const mask = 1 << (index & 7);
  const value = fog.bits[byte] as number;
  if (value & mask) return false;
  fog.bits[byte] = value | mask;
  return true;
}

/**
 * Reveals every cell whose centre lies within `radiusM` of (x, z). Returns how many cells were
 * newly revealed (0 = nothing to save).
 */
export function revealAround(fog: FogGrid, x: number, z: number, radiusM: number): number {
  if (!Number.isFinite(x) || !Number.isFinite(z) || !(radiusM >= 0)) return 0;
  const { cellM } = fog;
  const minCol = Math.max(0, Math.floor((x - radiusM) / cellM));
  const maxCol = Math.min(fog.cols - 1, Math.floor((x + radiusM) / cellM));
  const minRow = Math.max(0, Math.floor((z - radiusM) / cellM));
  const maxRow = Math.min(fog.rows - 1, Math.floor((z + radiusM) / cellM));
  const r2 = radiusM * radiusM;
  let revealed = 0;
  for (let row = minRow; row <= maxRow; row++) {
    const cz = (row + 0.5) * cellM - z;
    for (let col = minCol; col <= maxCol; col++) {
      const cx = (col + 0.5) * cellM - x;
      if (cx * cx + cz * cz <= r2 && setRevealed(fog, col, row)) revealed++;
    }
  }
  return revealed;
}

export function revealedCount(fog: FogGrid): number {
  let count = 0;
  for (let i = 0; i < fog.cols * fog.rows; i++) {
    if (((fog.bits[i >> 3] as number) & (1 << (i & 7))) !== 0) count++;
  }
  return count;
}

export function clearFog(fog: FogGrid): void {
  fog.bits.fill(0);
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromBase64(text: string): Uint8Array | null {
  try {
    const binary = atob(text);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

/** The stored form `{"c":…,"r":…,"b":"…"}`. */
export function encodeFog(fog: FogGrid): string {
  return JSON.stringify({ c: fog.cols, r: fog.rows, b: toBase64(fog.bits) });
}

/** Largest stored grid edge accepted by `parseStoredFog` (a 1024 m zone has 128). */
export const MAX_FOG_GRID_EDGE = 1024;

/**
 * Parses a stored fog of ANY valid size (`{c, r, b}` with matching byte length and zero tail
 * bits); null when missing or broken. `decodeFog` and the M6.2 migration build on it.
 */
export function parseStoredFog(raw: string | null, cellM = FOG_CELL_M): FogGrid | null {
  if (raw === null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
  const { c, r, b } = parsed as Record<string, unknown>;
  const edge = (value: unknown): value is number =>
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= MAX_FOG_GRID_EDGE;
  if (!edge(c) || !edge(r) || typeof b !== 'string') return null;
  const bytes = fromBase64(b);
  if (!bytes || bytes.length !== byteLength(c, r)) return null;
  // Bits past the last cell must be zero (a hand-edited or foreign value is rejected).
  const total = c * r;
  const tailBits = total & 7;
  if (tailBits !== 0 && ((bytes[bytes.length - 1] as number) & ~((1 << tailBits) - 1)) !== 0) {
    return null;
  }
  return { cols: c, rows: r, cellM, bits: bytes };
}

/**
 * Parses a stored fog for a grid of `cols × rows`; null when missing, broken or of another size
 * (the caller then starts with an empty grid or migrates, see `migrateFogGrid`).
 */
export function decodeFog(
  raw: string | null,
  cols: number,
  rows: number,
  cellM = FOG_CELL_M,
): FogGrid | null {
  const fog = parseStoredFog(raw, cellM);
  return fog && fog.cols === cols && fog.rows === rows ? fog : null;
}

/**
 * M6.2 (§3.1): copies an explored grid into a grid of `cols × rows` with the same origin (the
 * NW corner): old cell (c, r) = new cell (c, r); cells outside the old grid stay unexplored, old
 * cells outside the new grid are dropped. Pure (the old grid is not changed).
 */
export function migrateFogGrid(old: FogGrid, cols: number, rows: number): FogGrid {
  const next: FogGrid = {
    cols,
    rows,
    cellM: old.cellM,
    bits: new Uint8Array(byteLength(cols, rows)),
  };
  const copyCols = Math.min(old.cols, cols);
  const copyRows = Math.min(old.rows, rows);
  for (let row = 0; row < copyRows; row++) {
    for (let col = 0; col < copyCols; col++) {
      if (isRevealed(old, col, row)) setRevealed(next, col, row);
    }
  }
  return next;
}

/**
 * The stored fog of a zone with a grid of `cols × rows`: the stored grid itself when the size
 * matches, a migrated copy when it was stored for another size (M6.2: 32 × 32 of the 256 m valley
 * → 128 × 128), null when nothing usable is stored. `migrated` = the caller should save it.
 */
export function loadFogGrid(
  raw: string | null,
  cols: number,
  rows: number,
  cellM = FOG_CELL_M,
): { fog: FogGrid; migrated: boolean } | null {
  const stored = parseStoredFog(raw, cellM);
  if (!stored) return null;
  if (stored.cols === cols && stored.rows === rows) return { fog: stored, migrated: false };
  return { fog: migrateFogGrid(stored, cols, rows), migrated: true };
}
