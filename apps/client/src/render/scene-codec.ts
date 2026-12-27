/**
 * M6.2 (docs/milestones/M6.2.md §10.1): compact encoding of the zone scene and collision virtual
 * modules. At 1024 × 1536 m the run arrays of the ground (1024 × 1536 cells), biome and collision
 * (2048 × 3072 cells) grids would be megabytes of JSON numbers; here every run array travels as base64 of unsigned
 * LEB128 varints (one byte for runs below 128) and is decoded back into the plain `ZoneScene`
 * shape on first use, so every consumer (terrain, atlas, photo mode) stays unchanged.
 *
 * Used by vite.config.ts at build time (encoding, Node) and by `zone-scenes.ts` /
 * `zone-collision.ts` in the browser (decoding). Pure: no Node or DOM APIs, only type imports.
 */
import type { BiomeGrid, GroundGrid, TideGrid, ZoneScene } from '@ronnage/content-schema';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const LOOKUP = (() => {
  const table = new Int16Array(128).fill(-1);
  for (let i = 0; i < ALPHABET.length; i++) table[ALPHABET.charCodeAt(i)] = i;
  return table;
})();

/** Unsigned LEB128 of non-negative integers (throws on anything else). */
export function encodeVarints(values: readonly number[]): Uint8Array {
  const out: number[] = [];
  for (const value of values) {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new RangeError(`varint value must be a non-negative safe integer, got ${value}`);
    }
    let rest = value;
    while (rest >= 0x80) {
      out.push((rest % 0x80) | 0x80);
      rest = Math.floor(rest / 0x80);
    }
    out.push(rest);
  }
  return Uint8Array.from(out);
}

/** Inverse of `encodeVarints`. Throws on a truncated value. */
export function decodeVarints(bytes: Uint8Array): number[] {
  const out: number[] = [];
  let value = 0;
  let scale = 1;
  let open = false;
  for (let i = 0; i < bytes.length; i++) {
    const byte = bytes[i] as number;
    value += (byte & 0x7f) * scale;
    if (byte & 0x80) {
      scale *= 0x80;
      open = true;
    } else {
      out.push(value);
      value = 0;
      scale = 1;
      open = false;
    }
  }
  if (open) throw new RangeError('truncated varint');
  return out;
}

/** Standard base64 with padding (pure JS; identical in Node and browsers). */
export function bytesToBase64(bytes: Uint8Array): string {
  let out = '';
  let i = 0;
  for (; i + 2 < bytes.length; i += 3) {
    const n =
      ((bytes[i] as number) << 16) | ((bytes[i + 1] as number) << 8) | (bytes[i + 2] as number);
    out +=
      ALPHABET[(n >> 18) & 63]! +
      ALPHABET[(n >> 12) & 63]! +
      ALPHABET[(n >> 6) & 63]! +
      ALPHABET[n & 63]!;
  }
  const rest = bytes.length - i;
  if (rest === 1) {
    const n = (bytes[i] as number) << 16;
    out += `${ALPHABET[(n >> 18) & 63]!}${ALPHABET[(n >> 12) & 63]!}==`;
  } else if (rest === 2) {
    const n = ((bytes[i] as number) << 16) | ((bytes[i + 1] as number) << 8);
    out += `${ALPHABET[(n >> 18) & 63]!}${ALPHABET[(n >> 12) & 63]!}${ALPHABET[(n >> 6) & 63]!}=`;
  }
  return out;
}

/** Inverse of `bytesToBase64`. Throws on characters outside the alphabet. */
export function base64ToBytes(data: string): Uint8Array {
  let end = data.length;
  while (end > 0 && data.charCodeAt(end - 1) === 61 /* = */) end--;
  const out = new Uint8Array(Math.floor((end * 3) / 4));
  let buffer = 0;
  let bits = 0;
  let index = 0;
  for (let i = 0; i < end; i++) {
    const code = data.charCodeAt(i);
    const value = code < 128 ? (LOOKUP[code] as number) : -1;
    if (value < 0) throw new RangeError(`invalid base64 character at ${i}`);
    buffer = ((buffer << 6) | value) & 0xffffff;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[index++] = (buffer >> bits) & 0xff;
    }
  }
  return out;
}

/** Run array → base64 varints. */
export function packRuns(runs: readonly number[]): string {
  return bytesToBase64(encodeVarints(runs));
}

/** base64 varints → run array. */
export function unpackRuns(packed: string): number[] {
  return decodeVarints(base64ToBytes(packed));
}

type PackedGrid<T extends { runs: number[] }> = Omit<T, 'runs'> & { runs: string };

/** A `ZoneScene` with its run arrays packed (shape of one `virtual:ronnage-zone-scenes` entry). */
export type PackedZoneScene = Omit<ZoneScene, 'ground' | 'biome' | 'tide'> & {
  ground: PackedGrid<GroundGrid>;
  biome?: PackedGrid<BiomeGrid>;
  /** P1: the layer of the tide, both of its run arrays packed. */
  tide?: PackedGrid<Omit<TideGrid, 'rise'>> & { rise: PackedGrid<TideGrid['rise']> };
};

/** One `virtual:ronnage-zone-collision` entry: the zone's nav grid with packed blocked runs. */
export interface PackedZoneCollision {
  /** Map id the grid belongs to (`map.<name>`), so the world scene can find it by its scene. */
  mapId: string;
  cols: number;
  rows: number;
  cellSize: number;
  /** base64 varints of `NavGridData.blocked_runs`. */
  blockedRuns: string;
}

const packGrid = <T extends { runs: number[] }>(grid: T) => ({
  ...grid,
  runs: packRuns(grid.runs),
});
const unpackGrid = <T extends { runs: string }>(grid: T) => ({
  ...grid,
  runs: unpackRuns(grid.runs),
});

export function packZoneScene(scene: ZoneScene): PackedZoneScene {
  const { ground, biome, tide, ...rest } = scene;
  return {
    ...rest,
    ground: packGrid(ground),
    ...(biome ? { biome: packGrid(biome) } : {}),
    ...(tide ? { tide: { ...packGrid(tide), rise: packGrid(tide.rise) } } : {}),
  };
}

export function unpackZoneScene(packed: PackedZoneScene): ZoneScene {
  const { ground, biome, tide, ...rest } = packed;
  return {
    ...rest,
    ground: unpackGrid(ground),
    ...(biome ? { biome: unpackGrid(biome) } : {}),
    ...(tide ? { tide: { ...unpackGrid(tide), rise: unpackGrid(tide.rise) } } : {}),
  };
}
