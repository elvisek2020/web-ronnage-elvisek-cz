/**
 * M4.16 (ADR 0056, docs/milestones/M4.16.md §A.4): the explored fog of the map as it is stored
 * (`apps/client/src/ui/nav/fog.ts`: 8 m cells, bit `row * cols + col`, LSB first, base64) and the merge
 * of two devices: a cell is explored when either has it. The server merges with it on every write, the
 * client before it writes the answer back. Pure and tolerant: a broken zone counts as not there.
 */

/** One zone: columns, rows, base64 of the bit set. */
export interface FogZoneData {
  c: number;
  r: number;
  b: string;
}
/** `data` of the settings section `fog`, format 1. */
export interface FogData {
  zones: Record<string, FogZoneData>;
}

/** Largest grid edge (a zone of 8 km). */
export const FOG_MAX_EDGE = 1024;
/** Most zones of one character that are kept. */
export const FOG_MAX_ZONES = 32;

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function toBase64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const left = bytes.length - i;
    const word = ((bytes[i] ?? 0) << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out += ALPHABET.charAt(word >> 18) + ALPHABET.charAt((word >> 12) & 63);
    out += left > 1 ? ALPHABET.charAt((word >> 6) & 63) : '=';
    out += left > 2 ? ALPHABET.charAt(word & 63) : '=';
  }
  return out;
}

function fromBase64(text: string, length: number): Uint8Array | null {
  if (text.length !== Math.ceil(length / 3) * 4) return null;
  const digits = text.replace(/=+$/, '');
  if (digits.length !== Math.ceil((length * 4) / 3)) return null;
  const bytes = new Uint8Array(length);
  let word = 0;
  let bits = 0;
  let at = 0;
  for (const char of digits) {
    const value = ALPHABET.indexOf(char);
    if (value < 0) return null;
    word = (word << 6) | value;
    bits += 6;
    if (bits < 8) continue;
    bits -= 8;
    bytes[at++] = (word >> bits) & 255;
    word &= (1 << bits) - 1;
  }
  return bytes;
}

const isEdge = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= FOG_MAX_EDGE;

interface Grid {
  c: number;
  r: number;
  bits: Uint8Array;
}

function gridOf(value: unknown): Grid | null {
  if (typeof value !== 'object' || value === null) return null;
  const { c, r, b } = value as Partial<Record<string, unknown>>;
  if (!isEdge(c) || !isEdge(r) || typeof b !== 'string') return null;
  const bits = fromBase64(b, Math.ceil((c * r) / 8));
  return bits && { c, r, bits };
}

/** Both grids in one as large as needed; cell (column, row) stays the same cell (a zone only grows). */
function union(a: Grid, b: Grid): Grid {
  const c = Math.max(a.c, b.c);
  const r = Math.max(a.r, b.r);
  const bits = new Uint8Array(Math.ceil((c * r) / 8));
  for (const grid of [a, b]) {
    if (grid.c === c) {
      // Same width: the rows lie at the same bits.
      grid.bits.forEach((byte, i) => {
        bits[i] = (bits[i] ?? 0) | byte;
      });
      continue;
    }
    for (let row = 0; row < grid.r; row++) {
      for (let col = 0; col < grid.c; col++) {
        const from = row * grid.c + col;
        if (((grid.bits[from >> 3] ?? 0) & (1 << (from & 7))) === 0) continue;
        const to = row * c + col;
        bits[to >> 3] = (bits[to >> 3] ?? 0) | (1 << (to & 7));
      }
    }
  }
  return { c, r, bits };
}

/** Everything explored in `a` or in `b`; zones in the order of their ids. Never throws. */
export function mergeFogData(a: unknown, b: unknown): FogData {
  const grids = new Map<string, Grid>();
  for (const data of [a, b]) {
    const zones = (data as Partial<FogData> | null | undefined)?.zones;
    if (typeof zones !== 'object' || zones === null) continue;
    for (const [zoneId, value] of Object.entries(zones)) {
      const grid = gridOf(value);
      if (!grid) continue;
      const known = grids.get(zoneId);
      if (!known && grids.size >= FOG_MAX_ZONES) continue;
      grids.set(zoneId, known ? union(known, grid) : grid);
    }
  }
  const merged = [...grids].sort(([x], [y]) => (x < y ? -1 : 1));
  return {
    zones: Object.fromEntries(
      merged.map(([id, { c, r, bits }]) => [id, { c, r, b: toBase64(bits) }]),
    ),
  };
}
