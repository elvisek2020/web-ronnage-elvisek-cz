/**
 * P1 (docs/milestones/T1.md §7.4, 1): the sheet of water over the shoals as numbers. One vertex every `SHEET_STEP_M` with the height of the ground and
 * the share of the rise that arrives there; the shader makes the level out of them, so the tide itself is one uniform. Pure (tested).
 */
import type { OpenGully, TideGround } from '@ronnage/shared';

export const SHEET_STEP_M = 4;
/** … and this from afar: from the town and the hills behind it nobody sees the difference (a quarter of the triangles). */
export const FAR_SHEET_STEP_M = 8;
/**
 * A piece of the net whose four corners lie so far from one plane (m) is cut `parts` times finer: two triangles make a straight
 * waterline with a corner out of ground that is bent (the bay beside the pier of Brodec). Only between `levels`, where water can end.
 */
export const BENT = { fromM: 0.6, parts: 4, levels: [-1.05, -0.2] } as const;
/** Lower than this the ordinary sea is drawn alone … */
export const SHEET_DEEP_M = -2.4;
/** Ground under this keeps water at low water too (a hand under the lowest sea): what is joined by it to the open sea is no pool. */
export const SHEET_WET_M = -1.05;
/** … and wholly above this no water and no film ever comes. */
export const SHEET_DRY_M = 0.1;
/** The current of a gully reaches this far from its middle (m); its speed there and the drift everywhere else (units of `waterFlow`). */
export const CURRENT = { reachM: 14, flow: 1.4, drift: 0.12 } as const;

/** Mean height of the ground around every sample of a net, over 16 m at a step of 4 m. */
export const groundAround = (height: Float32Array, cols: number, rows: number): Float32Array =>
  blurred(blurred(height, cols, rows), cols, rows);

export interface SheetArrays {
  /** x, ground, z. */
  readonly positions: Float32Array;
  /**
   * Height of the ground (m), rise 0–1, 1 = it belongs to a pool the sea does not reach at low water, and nobody else draws it, and the
   * height of the ground around (m): the colour of the water follows that one, or a gully that ends at a ridge is cut off along a ruler.
   */
  readonly tide: Float32Array;
  /** Direction of the flood × speed, 0 (the layout of `WATER_ATTRIBUTES.flow`). */
  readonly flows: Float32Array;
  readonly index: Uint32Array;
}

/** Mean of a vertex and its eight neighbours. */
function blurred(from: Float32Array, cols: number, rows: number): Float32Array {
  return from.map((_, v) => {
    const [col, row] = [v % cols, Math.floor(v / cols)];
    let [sum, count] = [0, 0];
    for (let r = Math.max(0, row - 1); r <= Math.min(rows - 1, row + 1); r++) {
      for (let c = Math.max(0, col - 1); c <= Math.min(cols - 1, col + 1); c++) {
        sum += from[r * cols + c]!;
        count++;
      }
    }
    return sum / count;
  });
}

/** Null where the tide reaches nothing. `width` and `depth` = the zone (m). */
export function buildSheet(
  ground: Pick<TideGround, 'heightAt' | 'riseAt'>,
  gullies: readonly OpenGully[],
  width: number,
  depth: number,
  stepM = SHEET_STEP_M,
): SheetArrays | null {
  const cols = Math.floor(width / stepM) + 1;
  const rows = Math.floor(depth / stepM) + 1;
  const count = cols * rows;
  const rise = new Float32Array(count);
  const height = new Float32Array(count);
  for (let v = 0; v < count; v++) {
    const x = (v % cols) * stepM;
    const z = Math.floor(v / cols) * stepM;
    rise[v] = ground.riseAt(x, z);
    height[v] = ground.heightAt(x, z);
  }
  const corners = (v: number): readonly number[] => [v, v + 1, v + cols, v + cols + 1];
  const pools = poolsOf(rise, height, cols, rows);
  const around = groundAround(height, cols, rows);
  const pieces: number[] = [];
  for (let row = 0; row + 1 < rows; row++) {
    for (let col = 0; col + 1 < cols; col++) {
      const four = corners(row * cols + col);
      if (!four.some((v) => rise[v]! > 0)) continue;
      if (four.every((v) => height[v]! > SHEET_DRY_M)) continue;
      if (four.every((v) => height[v]! < SHEET_DEEP_M) && !four.some((v) => pools[v])) continue;
      pieces.push(row * cols + col);
    }
  }
  if (pieces.length === 0) return null;
  const currents = currentsOf(gullies, cols, rows, stepM);
  const positions: number[] = [];
  const tide: number[] = [];
  const flows: number[] = [];
  const index: number[] = [];
  const { parts } = BENT;
  const made = new Map<number, number>();
  /** The vertex so many parts (0 to `parts`) into the piece that begins at `v`. */
  const vertex = (v: number, i: number, k: number): number => {
    const key = (Math.floor(v / cols) * parts + k) * cols * parts + (v % cols) * parts + i;
    const known = made.get(key);
    if (known !== undefined) return known;
    const [u, w] = [i / parts, k / parts];
    const whole = i % parts === 0 && k % parts === 0 ? v + u + w * cols : null;
    const mix = (of: (corner: number) => number): number => {
      if (whole !== null) return of(whole);
      const [a, b, c, d] = corners(v).map(of) as [number, number, number, number];
      return (a * (1 - u) + b * u) * (1 - w) + (c * (1 - u) + d * u) * w;
    };
    const groundM = mix((at) => height[at]!);
    positions.push(((v % cols) + u) * stepM, groundM, (Math.floor(v / cols) + w) * stepM);
    tide.push(
      groundM,
      mix((at) => rise[at]!),
      mix((at) => pools[at]!),
      mix((at) => around[at]!),
    );
    flows.push(
      mix((at) => currents[at * 2]!),
      mix((at) => currents[at * 2 + 1]!),
      0,
    );
    made.set(key, made.size);
    return made.size - 1;
  };
  const quad = (v: number, i: number, k: number, size: number): void => {
    const [a, b] = [vertex(v, i, k), vertex(v, i + size, k)];
    const [c, d] = [vertex(v, i, k + size), vertex(v, i + size, k + size)];
    const [ha, hb, hc, hd] = [a, b, c, d].map((at) => positions[at * 3 + 1]!) as [
      ...[number, number, number, number],
    ];
    // Cut along the higher diagonal: the other one sags under ground that is bent, which then lies bare as a pale shard.
    if (hb + hc >= ha + hd) index.push(a, c, b, b, c, d);
    else index.push(a, c, d, a, d, b);
  };
  const bent = stepM === SHEET_STEP_M ? bentOf(rise, height, cols, rows) : null;
  for (const v of pieces) {
    if (bent?.[v]) {
      for (let k = 0; k < parts; k++) for (let i = 0; i < parts; i++) quad(v, i, k, 1);
      continue;
    }
    // Beside a finer piece: a fan that takes every vertex of the shared side, or the sea looks through a gap.
    const [north, west] = [bent?.[v - cols] ?? 0, bent?.[v - 1] ?? 0];
    const [south, east] = [bent?.[v + cols] ?? 0, bent?.[v + 1] ?? 0];
    if (!north && !west && !south && !east) {
      quad(v, 0, 0, parts);
      continue;
    }
    const ring: number[] = [];
    const side = (isFine: number, at: (part: number) => number): void => {
      for (let part = 0; part < parts; part += isFine ? 1 : parts) ring.push(at(part));
    };
    side(west, (part) => vertex(v, 0, part));
    side(south, (part) => vertex(v, part, parts));
    side(east, (part) => vertex(v, parts, parts - part));
    side(north, (part) => vertex(v, parts - part, 0));
    const middle = vertex(v, parts / 2, parts / 2);
    ring.forEach((from, n) => index.push(middle, from, ring[(n + 1) % ring.length]!));
  }
  return {
    positions: Float32Array.from(positions),
    tide: Float32Array.from(tide),
    flows: Float32Array.from(flows),
    index: Uint32Array.from(index),
  };
}

/** 1 per piece (by its first corner) that is cut finer. */
function bentOf(rise: Float32Array, height: Float32Array, cols: number, rows: number): Uint8Array {
  const out = new Uint8Array(rise.length);
  for (let row = 0; row + 1 < rows; row++) {
    for (let col = 0; col + 1 < cols; col++) {
      const four = [0, 1, cols, cols + 1].map((next) => row * cols + col + next);
      const [a, b, c, d] = four.map((v) => height[v]!) as [number, number, number, number];
      if (Math.abs(a + d - b - c) < BENT.fromM || four.every((v) => rise[v] === 0)) continue;
      if (Math.max(a, b, c, d) < BENT.levels[0] || Math.min(a, b, c, d) > BENT.levels[1]) continue;
      out[row * cols + col] = 1;
    }
  }
  return out;
}

/**
 * Deep places the tide reaches from all sides: a pool in the sand (Nádech) and the bay at the pier of Brodec, where the ordinary sea has a hole along the planks.
 * A hollow in the bed of the open sea is none. 1 per vertex, with the slope around it.
 */
function poolsOf(rise: Float32Array, height: Float32Array, cols: number, rows: number): Uint8Array {
  const pools = new Uint8Array(rise.length);
  const around = (v: number): number[] =>
    [-cols, 0, cols].flatMap((dz) => [-1, 0, 1].map((dx) => v + dz + dx));
  // What stays wet at low water and is joined to the open sea.
  const sea = new Uint8Array(rise.length);
  for (const { isOpen, patch } of patchesOf(rise, height, cols, rows, SHEET_WET_M))
    if (isOpen) for (const v of patch) sea[v] = 1;
  for (const { isOpen, patch } of patchesOf(rise, height, cols, rows, SHEET_DEEP_M)) {
    if (isOpen) continue;
    const atPier = patch.some((v) => around(v).some((next) => height[next]! > SHEET_DRY_M));
    if (patch.some((v) => sea[v] === 1) && !atPier) continue;
    for (const v of patch) for (const next of around(v)) pools[next] = 1;
  }
  return pools;
}

/** Joined vertices lower than `underM` that the tide reaches; open = they go on where it does not. */
function patchesOf(
  rise: Float32Array,
  height: Float32Array,
  cols: number,
  rows: number,
  underM: number,
): { readonly isOpen: boolean; readonly patch: readonly number[] }[] {
  const seen = new Uint8Array(rise.length);
  const patches: { isOpen: boolean; patch: number[] }[] = [];
  for (let start = 0; start < rise.length; start++) {
    if (seen[start] || !(height[start]! < underM) || rise[start] === 0) continue;
    const patch = [start];
    seen[start] = 1;
    let isOpen = false;
    for (let head = 0; head < patch.length; head++) {
      const v = patch[head]!;
      const col = v % cols;
      const row = Math.floor(v / cols);
      if (col === 0 || row === 0 || col === cols - 1 || row === rows - 1 || rise[v] === 0) {
        isOpen = true;
        continue;
      }
      for (const next of [v - 1, v + 1, v - cols, v + cols]) {
        if (seen[next] || !(height[next]! < underM)) continue;
        seen[next] = 1;
        patch.push(next);
      }
    }
    patches.push({ isOpen, patch });
  }
  return patches;
}

/** x and z of the flood per vertex: along the nearest gully within its reach, else a slow drift towards the south. */
function currentsOf(
  gullies: readonly OpenGully[],
  cols: number,
  rows: number,
  stepM: number,
): Float32Array {
  const out = new Float32Array(cols * rows * 2);
  const nearest = new Float32Array(cols * rows).fill(CURRENT.reachM);
  for (let i = 1; i < out.length; i += 2) out[i] = CURRENT.drift;
  const cell = (m: number, last: number) => Math.max(0, Math.min(last, Math.round(m / stepM)));
  for (const { line } of gullies) {
    for (let k = 1; k < line.length; k++) {
      const [ax, az] = line[k - 1]!;
      const [bx, bz] = line[k]!;
      const [dx, dz] = [bx - ax, bz - az];
      const length = Math.hypot(dx, dz) || 1;
      const reach = CURRENT.reachM;
      for (
        let row = cell(Math.min(az, bz) - reach, rows - 1);
        row <= cell(Math.max(az, bz) + reach, rows - 1);
        row++
      ) {
        for (
          let col = cell(Math.min(ax, bx) - reach, cols - 1);
          col <= cell(Math.max(ax, bx) + reach, cols - 1);
          col++
        ) {
          const [px, pz] = [col * stepM - ax, row * stepM - az];
          const t = Math.max(0, Math.min(1, (px * dx + pz * dz) / length ** 2));
          const v = row * cols + col;
          const away = Math.hypot(px - dx * t, pz - dz * t);
          if (away >= nearest[v]!) continue;
          nearest[v] = away;
          out[v * 2] = (dx / length) * CURRENT.flow;
          out[v * 2 + 1] = (dz / length) * CURRENT.flow;
        }
      }
    }
  }
  return out;
}
