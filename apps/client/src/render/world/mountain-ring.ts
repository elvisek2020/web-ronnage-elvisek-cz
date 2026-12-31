/**
 * M6.2 mountain ring (docs/milestones/M6.2.md §10.4, bible §3): procedural mountains around the
 * zone from its edge out to 384 m beyond it (−384…1408 m for the 1024 m world), no data, one
 * material in a few frustum-culled chunks. Snowy peaks rise to the north and west behind Lipovec, a lower ridge to the east, misty
 * rolling hills to the south. The inner edge starts a few metres inside the zone at the height
 * field's rim height, so the world rim (a blocked bank of 30–60 m) runs straight into it. Backdrop
 * waterfalls (props outside the zone) get a cliff behind them.
 *
 * Heights are a deterministic ridged value noise (integer hash, no `Math.random`), so every load
 * draws the same skyline. The material reuses the far-terrain look: rock on steep faces, alpine
 * grass low down, snow above the snow line.
 *
 * M6.3 (docs/milestones/M6.3.md §3.4): a zone deeper than wide keeps the columns of its northern
 * square exactly (`ringColumns`), so the skyline of the old world does not move; new columns follow
 * the southern extension. `openings` (runs of open sea along the southern edge, from `sea.ts`
 * `zoneOpenings`) sink the ring under the sea (`seaPull`): the mountains beside a bay run out into it
 * as rugged capes. Without openings the arrays of a square zone are identical to M6.2.
 */
import type { MapProp } from '@ronnage/content-schema';
import {
  Box3,
  BufferGeometry,
  Color,
  ConeGeometry,
  Float32BufferAttribute,
  Mesh,
  MeshLambertMaterial,
  Sphere,
  Uint32BufferAttribute,
  Vector3,
  type IUniform,
  type Texture,
} from 'three';
import type { AtmosphereUniforms } from '../atmosphere';
import { fallCorridor } from './cliff-fall';
import { hash01, valueNoise } from './ground-palette';
import {
  ATMOSPHERE_UNIFORMS_GLSL,
  GROUND_NOISE_GLSL,
  bindAtmosphereUniforms,
  bindNoise,
  glslFloat,
  glslVec3,
  shadeLiftGlsl,
} from './shader-chunks';
import { REGION_FIELD_GLSL } from './region-ground';
import type { SeaOpening, SeaSides } from './sea-field';
import { fadeIntoSky } from './south-look';
import { LAND_ORDER } from './terrain-tiles';
import { SNOW_LINE_M } from './terrain-world-material';

/** Width of the ring beyond the zone edge (m). */
export const RING_WIDTH_M = 384;
/** The ring starts this far inside the zone (hidden under the terrain), against cracks (m). */
const RING_OVERLAP_M = 10;
/** Round 2: 960 (was 720) so the terraces of the massif read at vista distances. */
const ANGULAR_SEGMENTS = 960;
/** Metres per repeat of the ring's triplanar rock texture (matches the in-zone cliffs). */
const RING_ROCK_TILE_M = 9.6;
/** Metres per repeat of the ring's alpine grass texture. */
const RING_GRASS_TILE_M = 8;
/**
 * Radial distances of the vertex rings (m beyond the edge), dense near the zone. Round 1: ≤ 10 m
 * apart everywhere (was up to 30 m), close to the ~10 m angular spacing, so the ridged summits are
 * sampled finely enough and steep faces no longer show long radial fins ("dripping" streaks).
 * Round 2: 7 m up to 230 m (the terraced massif), 9 m beyond.
 */
const RADIAL_STEPS = [
  -RING_OVERLAP_M,
  0,
  5,
  11,
  18,
  26,
  ...Array.from({ length: 29 }, (_, i) => 32 + i * 7),
  ...Array.from({ length: 18 }, (_, i) => 235 + i * 9),
  RING_WIDTH_M,
];
/** Round 2 terraces of the massif: ledge height (m), mix at full weight, slope range. */
export const RING_TERRACE_M = 13;
/**
 * Round 3: 0.3 (was 0.6) with ±30 % jittered step heights per angular sector (no layered cake).
 * Round 4: 0.15 (halved again: the far massif showed horizontal terrace stripes).
 */
const RING_TERRACE_MIX = 0.15;
/** Round 4: share of the flat triangle normal on the ring's rock faces. */
const RING_FACET_MIX = 0.5;
/** Round 4: height (m) of the chipped crags on the upper massif (`ringHeight`). */
const RING_CRAG_M = 14;
const RING_TERRACE_JITTER = 0.3;
const RING_TERRACE_SLOPE: readonly [number, number] = [0.55, 1.0];
/**
 * Round 2 foothills behind the start town: within `CALM_RADIUS_M` (edge point to town centre) the
 * high peaks step back by up to `CALM_SETBACK_M` behind a band of rolling, forested hills.
 */
const CALM_RADIUS_M: readonly [number, number] = [430, 200];
const CALM_SETBACK_M = 110;
/** M6.3: ring height inside an opening (m) and the width of its shoulders (m). */
export const OPENING_Y_M = -8;
const OPENING_SHOULDER_M = 90;
/** M6.3: the bay widens by this many metres per metre out, on each side. */
const OPENING_WIDEN = 0.6;
/** M6.3: capes reach this far beyond the southern edge (mean, ± noise) and fall over this width (m). */
const CAPE_REACH_M = 150;
const CAPE_REACH_NOISE_M = 70;
const CAPE_FALL_M = 55;
/** M6.3: height of the sea at the capes for their foam line (m; colour only, the map keeps it at −1). */
const SEA_LAP_Y_M = -1;
/** M6.3: spacing of the ring columns along the southern extension of a deep zone (m). */
const SOUTH_COLUMN_M = 8;
/** P1: beside a sea that is open to its sides the mountains sink between these distances south of `SeaSides.fromZ` (m), along a ragged line. */
const SIDE_SINK_M: readonly [number, number] = [2, 90];
const SIDE_RAGGED_M = 70;
/** M6.3: ring triangles wholly below this height (m) lie under the sea and are not drawn. */
const SUNK_Y_M = -5;
/** M6.3: the ring is drawn in this many angular chunks (frustum culling; they share the vertices). */
const RING_CHUNKS = 8;
const FOREST_CHUNKS = 6;
const smooth01 = (a: number, b: number, x: number) => {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};

/** Ridged fbm 0–1: sharp crests where the noise crosses its middle. */
export function ridged(x: number, z: number, octaves = 5): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let px = x;
  let pz = z;
  for (let i = 0; i < octaves; i++) {
    const n = 1 - Math.abs(valueNoise(px, pz, 40 + i) * 2 - 1);
    sum += n * n * amp;
    norm += amp;
    const nx = px * 1.7 + pz * 1.1;
    pz = -px * 1.1 + pz * 1.7 + 3.1;
    px = nx + 1.9;
    amp *= 0.5;
  }
  return sum / norm;
}

/**
 * Peak height scale (m) by compass direction of the outward normal: north and west the high snowy
 * peaks, east a medium ridge, south low misty hills. `nx`, `nz` = unit outward direction.
 */
export function ringAmplitude(nx: number, nz: number): number {
  const north = Math.max(-nz, 0);
  const west = Math.max(-nx, 0);
  const east = Math.max(nx, 0);
  const south = Math.max(nz, 0);
  return 70 + 210 * Math.max(north, west * 0.9) + 100 * east - 25 * south * (1 - east);
}

/**
 * Height (m) of the ring at a point `d` metres beyond the zone edge (rim height `rim`): rolling
 * foothills right at the edge (no wall), the massif rising over ~260 m with sharp ridged summits
 * and a second, finer ridge layer, a gentle fall-off at the far edge.
 */
export function ringHeight(
  x: number,
  z: number,
  d: number,
  rim: number,
  nx: number,
  nz: number,
  calm = 0,
): number {
  if (d <= 0) return rim - 1.5 + d * 0.05;
  const amplitude = ringAmplitude(nx, nz);
  // Round 2: behind the start town the massif steps back behind a band of foothills.
  const setback = calm * CALM_SETBACK_M;
  const rise = Math.min(Math.max(d - setback, 0) / 260, 1);
  const ramp = rise * rise * (3 - 2 * rise);
  const fall = 1 - 0.25 * Math.max((d - 320) / 64, 0);
  const ridges = ridged(x / 260, z / 260);
  const peaks = ridges * ridges * 1.25;
  const detail = ridged(x / 85 + 9, z / 85 - 4, 3);
  const foothill =
    (valueNoise(x / 45, z / 45, 77) * 14 + valueNoise(x / 17, z / 17, 78) * 4) *
    Math.min(d / 25, 1);
  const band =
    calm *
    (26 + 34 * valueNoise(x / 70, z / 70, 79) + 10 * valueNoise(x / 23, z / 23, 80)) *
    smooth01(0, 80, d);
  // Round 4: chipped crags on the upper massif (ridged ~28 m noise, scaled by the ramp and the
  // peaks), so far silhouettes break into blocky teeth instead of smooth clay ridges.
  const crag = ridged(x / 28 - 3, z / 28 + 6, 2) * ramp * (0.35 + peaks) * RING_CRAG_M;
  return (
    rim + foothill + band + ramp * fall * amplitude * (0.22 + 0.9 * peaks + 0.18 * detail) + crag
  );
}

/** A backdrop waterfall the ring raises a cliff for (`waterfall` props outside the zone). */
interface Cliff {
  x: number;
  z: number;
  top: number;
  radius: number;
  /** Direction the water falls towards (into the zone). */
  fx: number;
  fz: number;
  halfWidth: number;
  /** Length of the notch from the fall to the zone edge (m). */
  reach: number;
  rim: number;
}

/** One radial column of the ring: its point on the zone edge and the direction it runs out in. */
interface RingColumn {
  readonly ex: number;
  readonly ez: number;
  readonly dx: number;
  readonly dz: number;
  /** Compass angle (radians) for noise that must close around the ring. */
  readonly angle: number;
  /** Stable number of the column: the M6.2 rays keep theirs (the ring forest hashes it). */
  readonly id: number;
  /** Share of the ring distance that counts for the height (oblique columns, M6.3). */
  readonly reach: number;
}

/**
 * Columns of the ring in clockwise order (closed). A zone up to square: `ANGULAR_SEGMENTS` rays from
 * its centre (M6.2). M6.3: a deeper zone keeps the rays of its northern `width` × `width` square bit
 * for bit and walks along the rest of the edge from the square's south-east to its south-west corner;
 * the directions turn steadily from one diagonal to the other, so columns never cross. Pure.
 */
export function ringColumns(width: number, depth: number): RingColumn[] {
  const square = depth > width ? width : depth;
  const cx = width / 2;
  const cz = square / 2;
  const ray = (a: number): RingColumn => {
    const angle = (a / ANGULAR_SEGMENTS) * Math.PI * 2;
    const dx = Math.sin(angle);
    const dz = -Math.cos(angle);
    // Ray from the centre to the rectangle's edge.
    const tx = Math.abs(dx) > 1e-9 ? cx / Math.abs(dx) : Number.POSITIVE_INFINITY;
    const tz = Math.abs(dz) > 1e-9 ? cz / Math.abs(dz) : Number.POSITIVE_INFINITY;
    const t = Math.min(tx, tz);
    return { ex: cx + dx * t, ez: cz + dz * t, dx, dz, angle, id: a, reach: 1 };
  };
  const columns: RingColumn[] = [];
  if (depth <= width) {
    for (let a = 0; a < ANGULAR_SEGMENTS; a++) columns.push(ray(a));
    return columns;
  }
  const southEast = (ANGULAR_SEGMENTS * 3) / 8;
  const southWest = (ANGULAR_SEGMENTS * 5) / 8;
  for (let a = 0; a <= southEast; a++) columns.push(ray(a));
  const side = depth - width;
  const length = 2 * side + width;
  const count = Math.max(8, Math.round(length / SOUTH_COLUMN_M));
  for (let k = 1; k < count; k++) {
    const s = (k / count) * length;
    const id = ANGULAR_SEGMENTS + k;
    const angle = Math.PI * (0.75 + 0.5 * (k / count));
    const dx = Math.sin(angle);
    const dz = -Math.cos(angle);
    if (s >= side && s <= side + width) {
      columns.push({ ex: width - (s - side), ez: depth, dx, dz, angle, id, reach: 1 });
      continue;
    }
    const east = s < side;
    const along = east ? s : length - s;
    columns.push({
      ex: east ? width : 0,
      ez: width + along,
      dx,
      dz,
      angle,
      id,
      // The columns leave the side edge at a slant: their height follows the distance from the edge.
      reach: 1 + (Math.abs(dx) - 1) * smooth01(0, 160, along) * smooth01(0, 160, side - along),
    });
  }
  for (let a = southWest; a < ANGULAR_SEGMENTS; a++) columns.push(ray(a));
  return columns;
}

/**
 * M6.3: how far the sea takes the ring at a world point south of the zone (0 = mountain, 1 = sea bed):
 * fully inside an opening, which widens outwards like a bay, and beyond the ragged ends of the capes.
 * P1: with `sides` the ring also sinks beside the zone, and south of it there is nothing but sea.
 * Pure.
 */
export function seaPull(
  x: number,
  z: number,
  depth: number,
  openings: readonly SeaOpening[],
  sides: SeaSides | null = null,
): number {
  if (openings.length === 0) return 0;
  if (sides && z >= depth - 1e-6) return 1;
  if (sides) {
    const ragged = (valueNoise(x / 60, z / 90, 612) - 0.5) * SIDE_RAGGED_M;
    return smooth01(sides.fromZ + SIDE_SINK_M[0], sides.fromZ + SIDE_SINK_M[1], z + ragged);
  }
  if (z < depth - 1e-6) return 0;
  const out = z - depth;
  let inside = Number.NEGATIVE_INFINITY;
  for (const { from, to } of openings) {
    inside = Math.max(inside, Math.min(x - from, to - x) + out * OPENING_WIDEN);
  }
  const ragged =
    (valueNoise(x / 95, z / 260, 610) - 0.5) * 2 * CAPE_REACH_NOISE_M +
    (valueNoise(x / 26, z / 60, 611) - 0.5) * 30;
  const reach = Math.max(CAPE_REACH_M + ragged, 40);
  return Math.max(
    smooth01(-OPENING_SHOULDER_M, 0, inside + ragged * 0.25),
    smooth01(reach - CAPE_FALL_M, reach, out),
    smooth01(0, 30, inside),
  );
}

/** Ring geometry arrays (positions, normals, index). Pure. */
export function buildRingArrays(
  width: number,
  depth: number,
  rimHeightAt: (x: number, z: number) => number,
  backdrop: readonly MapProp[] = [],
  calmPoints: readonly { x: number; z: number }[] = [],
  openings: readonly SeaOpening[] = [],
  sides: SeaSides | null = null,
): {
  positions: Float32Array;
  normals: Float32Array;
  index: Uint32Array;
  /** Height above the local rim per vertex (round 2: alpine grass, ring forest). */
  aboveRim: Float32Array;
  /** Calm weight per angular segment (round 2). */
  calm: Float32Array;
  /** M6.3: stable number per angular segment (`RingColumn.id`). */
  columnIds: Uint16Array;
} {
  const columns = ringColumns(width, depth);
  const segments = columns.length;
  const cliffs: Cliff[] = backdrop
    .filter((prop) => prop.model === 'waterfall')
    .map((prop) => {
      const height = (prop.height ?? 30) * prop.scale;
      const foot = rimHeightAt(
        Math.min(Math.max(prop.x, 0), width),
        Math.min(Math.max(prop.z, 0), depth),
      );
      const edgeX = Math.min(Math.max(prop.x, 0), width);
      const edgeZ = Math.min(Math.max(prop.z, 0), depth);
      return {
        x: prop.x,
        z: prop.z,
        top: foot + height + 3,
        radius: Math.max((prop.width ?? 12) * prop.scale, 10) * 4,
        fx: Math.sin(prop.rot),
        fz: Math.cos(prop.rot),
        halfWidth: ((prop.width ?? 12) * prop.scale) / 2,
        reach: Math.hypot(prop.x - edgeX, prop.z - edgeZ) + 16,
        rim: foot,
      };
    });
  const radial = RADIAL_STEPS.length;
  const count = segments * radial;
  const positions = new Float32Array(count * 3);
  const aboveRim = new Float32Array(count);
  /** Vertices shaped by a backdrop cliff (never terraced: the falling sheet stays clear). */
  const shaped = new Uint8Array(count);
  const rims = new Float32Array(segments);
  const calms = new Float32Array(segments);
  for (let a = 0; a < segments; a++) {
    const { ex, ez, dx, dz, reach: slant } = columns[a] as RingColumn;
    // Outward normal of the edge that was hit (corners blend through the ray direction).
    const rim = rimHeightAt(Math.min(Math.max(ex, 0), width), Math.min(Math.max(ez, 0), depth));
    rims[a] = rim;
    let calm = 0;
    for (const point of calmPoints) {
      calm = Math.max(
        calm,
        smooth01(CALM_RADIUS_M[0], CALM_RADIUS_M[1], Math.hypot(ex - point.x, ez - point.z)),
      );
    }
    calms[a] = calm;
    for (let r = 0; r < radial; r++) {
      const d = RADIAL_STEPS[r] as number;
      const x = ex + dx * d;
      const z = ez + dz * d;
      let y = ringHeight(x, z, d * slant, rim, dx, dz, calm);
      // Under the land it starts from: where the rim is thin, it is far lower here than at the edge.
      if (d < 0) y = Math.min(y, rimHeightAt(x, z) - 1.5);
      const natural = y;
      for (const cliff of cliffs) {
        if (d <= 0) continue;
        const rx = x - cliff.x;
        const rz = z - cliff.z;
        const front = rx * cliff.fx + rz * cliff.fz;
        const side = rx * cliff.fz - rz * cliff.fx;
        if (front > 0.2) {
          // In front of the fall: a notch down to the water, so the stream reaches the zone.
          const open = Math.abs(side) - cliff.halfWidth * 0.8;
          if (front < cliff.reach && open < cliff.halfWidth * 2) {
            y = Math.min(y, cliff.rim - 0.4 + Math.max(open, 0) * 1.4);
          }
          continue;
        }
        // Behind it: the mountain shoulder the water pours from; only its front is a cliff, the
        // sides and the back fall away gently into the ring.
        const distance = Math.hypot(side * 0.8, Math.max(-front, 0) * 0.35);
        const reach = cliff.radius * 2.5;
        if (distance >= reach) continue;
        const t = 1 - distance / reach;
        const k = t * t * (3 - 2 * t);
        // The cliff face stands a few metres behind the lip, so the falling sheet is never buried.
        const lip = Math.min(Math.max((-front - 2) / 8, 0), 1);
        y = Math.max(y, rim + (cliff.top - rim) * Math.min(1, k * 1.25) * lip);
      }
      const sea = d > 0 ? seaPull(x, z, depth, openings, sides) : 0;
      if (sea > 0) y += (OPENING_Y_M - y) * sea;
      const v = a * radial + r;
      if (y !== natural) shaped[v] = 1;
      positions[v * 3] = x;
      positions[v * 3 + 1] = y;
      positions[v * 3 + 2] = z;
    }
  }
  // Round 2: terraces on the steep massif (slope from the vertex grid), ledges tilted by noise.
  const raw = new Float32Array(count);
  for (let v = 0; v < count; v++) raw[v] = positions[v * 3 + 1] as number;
  for (let a = 0; a < segments; a++) {
    const a0 = (a + segments - 1) % segments;
    const a1 = (a + 1) % segments;
    for (let r = 2; r < radial; r++) {
      const v = a * radial + r;
      const r0 = r - 1;
      const r1 = Math.min(r + 1, radial - 1);
      const dist = (p: number, q: number) =>
        Math.hypot(
          (positions[p * 3] as number) - (positions[q * 3] as number),
          (positions[p * 3 + 2] as number) - (positions[q * 3 + 2] as number),
        ) || 1;
      const vr0 = a * radial + r0;
      const vr1 = a * radial + r1;
      const va0 = a0 * radial + r;
      const va1 = a1 * radial + r;
      const gr = ((raw[vr1] as number) - (raw[vr0] as number)) / dist(vr1, vr0);
      const ga = ((raw[va1] as number) - (raw[va0] as number)) / dist(va1, va0);
      // The forested foothills behind the start town stay smooth (no striped shelves).
      const d = RADIAL_STEPS[r] as number;
      const w =
        smooth01(RING_TERRACE_SLOPE[0], RING_TERRACE_SLOPE[1], Math.hypot(gr, ga)) *
        (1 - (calms[a] as number) * (1 - smooth01(130, 210, d)));
      if (w <= 0 || shaped[v] || shaped[va0] || shaped[va1] || shaped[vr0] || shaped[vr1]) continue;
      const x = positions[v * 3] as number;
      const z = positions[v * 3 + 2] as number;
      const h = raw[v] as number;
      // Periodic in the angle (no seam where the ring closes).
      const ang = (columns[a] as RingColumn).angle;
      const step =
        RING_TERRACE_M *
        (1 +
          (valueNoise(8 + Math.cos(ang) * 8, 8 + Math.sin(ang) * 8, 92) - 0.5) *
            2 *
            RING_TERRACE_JITTER);
      const offset = (valueNoise(x / 90, z / 90, 91) - 0.5) * step;
      const q = (h + offset) / step;
      const floor = Math.floor(q);
      const t = (floor + smooth01(0.35, 0.65, q - floor)) * step - offset;
      positions[v * 3 + 1] = h + (t - h) * RING_TERRACE_MIX * w;
    }
  }
  for (let a = 0; a < segments; a++) {
    for (let r = 0; r < radial; r++) {
      const v = a * radial + r;
      aboveRim[v] = (positions[v * 3 + 1] as number) - (rims[a] as number);
    }
  }
  const index = new Uint32Array(segments * (radial - 1) * 6);
  let k = 0;
  for (let a = 0; a < segments; a++) {
    const a1 = (a + 1) % segments;
    for (let r = 0; r < radial - 1; r++) {
      const i00 = a * radial + r;
      const i01 = a * radial + r + 1;
      const i10 = a1 * radial + r;
      const i11 = a1 * radial + r + 1;
      // Angle grows clockwise seen from above (north → east): wind for +Y normals.
      index.set([i00, i11, i01, i00, i10, i11], k);
      k += 6;
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setIndex(new Uint32BufferAttribute(index, 1));
  geometry.computeVertexNormals();
  const normals = (geometry.getAttribute('normal').array as Float32Array).slice();
  geometry.dispose();
  const columnIds = Uint16Array.from(columns, (column) => column.id);
  return { positions, normals, index, aboveRim, calm: calms, columnIds };
}

/**
 * Round 2: ring strata (m), snow line of the ring (m; the in-zone line is lower). Round 4: 20 (was
 * 11): half as many bands, the vertical fractures carry the structure.
 */
const RING_STRATA_M = 20;
// Round 3: + 60 (was + 30): snow caps the summits only, the grey rock palette shows below them
// (the far ring no longer reads as bleached paper cut-outs).
const RING_SNOW_LINE_M = SNOW_LINE_M + 60;
/** Round 2 canopy colours of the ring forest (linear, like the 3D clumps). */
const CANOPY_DARK = ((c) => [c.r, c.g, c.b] as const)(new Color(0x16301c));
const CANOPY_LIGHT = ((c) => [c.r, c.g, c.b] as const)(new Color(0x3b6234));
/** Round 2 ring forest: sides of a conifer clump, reach beyond the edge, tree line, density. */
const FOREST_SIDES = 5;
const FOREST_MAX_D_M = 260;
const FOREST_TOP_M = 85;
const FOREST_NORMAL_Y = 0.72;
const FOREST_DENSITY = 1;
/** Share of the forest clumps away from the start town (the canopy shader carries the rest). */
const FOREST_ELSEWHERE = 0.3;
/** Trees per eligible ring vertex (a clump), jittered over its cell. */
const FOREST_PER_VERTEX = 2;
const hashInt = (v: number, salt: number) => hash01(v, v >> 7, salt);
const ALPINE = new Color(0x5f7a48);
const SNOW = new Color(0xe6edf3);
const LUMA = 'vec3(0.2126, 0.7152, 0.0722)';

/** A loaded terrain layer the ring samples (texture, mean luminance of its image). */
export interface RingLayer {
  readonly texture: Texture;
  readonly mean: number;
}

/** Uniforms of the ring's texture layers (stored on the mesh for `setRingTextures`). */
interface RingTextureUniforms {
  uRingRock: IUniform<Texture | null>;
  uRingGrass: IUniform<Texture | null>;
  /** x = rock mean luminance, y = grass mean luminance. */
  uRingMeans: IUniform<[number, number]>;
}

/**
 * Ring fragment colour (replaces `#include <color_fragment>`, exported for tests). Round 1: true
 * triplanar mapping (weights |N|^4, faces whose weight is tiny are skipped) for the rock texture
 * and the noise, so steep faces never smear into vertical streaks; warped faint strata; grass
 * ledges where the face levels out; snow above the snow line. `RING_TEXTURED` adds the terrain's
 * rock and grass textures.
 */
export function ringColorCode(): string {
  return [
    '#include <color_fragment>',
    'vec3 ringN = normalize(vRingNormal);',
    'vec3 ringW = pow(abs(ringN), vec3(4.0));',
    'ringW /= dot(ringW, vec3(1.0));',
    'vec3 ringP = vRingWorld;',
    // Round 2: metres per pixel (derivatives before any branch) and the camera distance.
    'float ringPx = max(length(fwidth(ringP)), 0.01);',
    // Round 4: flat triangle normal (chunky facets on the rock faces, like the in-zone cliffs).
    'vec3 ringFacetN = normalize(cross(dFdx(ringP), dFdy(ringP)));',
    'ringFacetN *= dot(ringFacetN, ringN) < 0.0 ? -1.0 : 1.0;',
    'float ringDist = length(ringP - cameraPosition);',
    // Triplanar value noise (13 m) plus a broad xz variation.
    'float ringTri = 0.0;',
    'if (ringW.x > 0.03) ringTri += ringW.x * wNoise(ringP.zy / 13.0);',
    'if (ringW.y > 0.03) ringTri += ringW.y * wNoise(ringP.xz / 13.0);',
    'if (ringW.z > 0.03) ringTri += ringW.z * wNoise(ringP.xy / 13.0);',
    'ringTri /= max(dot(ringW, vec3(greaterThan(ringW, vec3(0.03)))), 0.001);',
    'float ringNoise = ringTri * 0.6 + wNoise(ringP.xz / 47.0) * 0.4;',
    // Round 2: strata bands, partings and chipped facets (shared with the in-zone cliffs).
    'vec3 ringFormBump;',
    `float ringForm = wRockForm(ringP, ringN, ${glslFloat(RING_STRATA_M)}, ringPx, ringFormBump);`,
    // Round 3: the shared rock palette (sandstone low, grey high) and vertical fractures.
    'vec3 ringRock = wRockPalette(ringP, wNoise(ringP.xz / 70.0)) * ringForm * (0.86 + 0.24 * ringNoise);',
    'ringRock *= mix(vec3(1.03, 1.0, 0.96), vec3(0.94, 0.96, 1.0), wNoise(ringP.xz / 90.0 + ringP.y / 60.0));',
    'ringRock *= 1.0 - 0.7 * wCrevice(ringP, ringN, ringPx) * smoothstep(0.85, 0.45, ringN.y);',
    // M6.4: limestone beside the salt flats, basalt behind the cliffs, like the rock inside the zone.
    '#ifdef RING_SEA',
    'ringRock = wRegionRock(ringRock, ringP, ringN, ringPx);',
    '#endif',
    `vec3 ringGrass = ${glslVec3(ALPINE.r, ALPINE.g, ALPINE.b)} * (0.82 + 0.3 * ringNoise);`,
    '#ifdef RING_TEXTURED',
    `vec3 ringRp = ringP / ${glslFloat(RING_ROCK_TILE_M)};`,
    'vec3 ringDx = dFdx(ringRp);',
    'vec3 ringDy = dFdy(ringRp);',
    'float ringGrain = 0.0;',
    'float ringWs = 0.0;',
    `if (ringW.x > 0.03) { ringGrain += ringW.x * dot(textureGrad(uRingRock, ringRp.zy, ringDx.zy, ringDy.zy).rgb, ${LUMA}); ringWs += ringW.x; }`,
    `if (ringW.y > 0.03) { ringGrain += ringW.y * dot(textureGrad(uRingRock, ringRp.xz, ringDx.xz, ringDy.xz).rgb, ${LUMA}); ringWs += ringW.y; }`,
    `if (ringW.z > 0.03) { ringGrain += ringW.z * dot(textureGrad(uRingRock, ringRp.xy, ringDx.xy, ringDy.xy).rgb, ${LUMA}); ringWs += ringW.z; }`,
    'ringGrain = ringGrain / max(ringWs, 0.001) / max(uRingMeans.x, 0.01);',
    'ringRock *= mix(1.0, ringGrain, 0.45);',
    `vec2 ringGp = ringP.xz / ${glslFloat(RING_GRASS_TILE_M)};`,
    `float ringGrassGrain = dot(textureGrad(uRingGrass, ringGp, dFdx(ringGp), dFdy(ringGp)).rgb, ${LUMA}) / max(uRingMeans.y, 0.01);`,
    'ringGrass *= mix(1.0, ringGrassGrain, 0.6);',
    '#endif',
    'vec3 ringBentN = normalize(ringN + ringFormBump * 0.5);',
    // Grass on ledges and the lower slopes, rock where the faces steepen. Round 2: by height
    // above the local rim (45–120 m), so rock and forest show behind the town.
    'float ringGreen = smoothstep(0.7, 0.84, ringBentN.y + (ringNoise - 0.5) * 0.12) * (1.0 - smoothstep(45.0, 120.0, vRingAbove + ringNoise * 25.0));',
    // Forest floor under the ring forest: darker, cooler green.
    'ringGrass = mix(ringGrass * vec3(0.62, 0.74, 0.62), ringGrass, smoothstep(55.0, 95.0, vRingAbove));',
    // M6.4: beside the coast the high meadows are the dry grass of the wind and the salt, no alpine green.
    '#ifdef RING_SEA',
    'vec2 ringSide = wRegion(ringP);',
    'ringGrass = mix(ringGrass, dot(ringGrass, vec3(0.2126, 0.7152, 0.0722)) * vec3(1.18, 1.0, 0.62), 0.75 * (ringSide.x + ringSide.y));',
    '#endif',
    'vec3 ringColor = mix(ringRock, ringGrass, ringGreen);',
    // Round 2 forest canopy: low, gentle ring faces read as dense conifer forest from afar
    // (crown dots and dark gaps), with the 3D clumps of `buildRingForest` on top.
    'float ringStand = smoothstep(0.3, 0.5, wNoise(ringP.xz / 60.0 + 3.7));',
    'float ringForest = smoothstep(0.55, 0.7, ringN.y + (ringNoise - 0.5) * 0.16) * (1.0 - smoothstep(70.0, 105.0, vRingAbove + ringNoise * 24.0)) * ringStand;',
    // M6.4: on the bare capes a ledge of forest was a green smear.
    '#ifdef RING_SEA',
    'ringForest *= 1.0 - ringSide.x - ringSide.y;',
    '#endif',
    'float ringCrowns = wNoise(ringP.xz / 3.4) * 0.6 + wNoise(ringP.xz / 1.6 + 9.0) * 0.4;',
    `vec3 ringCanopy = mix(${glslVec3(...CANOPY_DARK)}, ${glslVec3(...CANOPY_LIGHT)}, smoothstep(0.35, 0.8, ringCrowns)) * (0.85 + 0.3 * wNoise(ringP.xz / 23.0));`,
    'ringColor = mix(ringColor, ringCanopy, ringForest);',
    // Round 2 snow caps: broad drifts (40 m noise); above the cap line every face but the
    // near-vertical ones is white, below it only gentle faces; dimmer far away (never brighter
    // than the haze).
    'float ringDrift = wNoise(ringP.xz / 40.0) * 0.65 + wNoise(ringP.xz / 15.0 + 7.0) * 0.35;',
    `float ringSnowLine = ${glslFloat(RING_SNOW_LINE_M)} + (ringDrift - 0.5) * 50.0;`,
    'float ringHigh = smoothstep(ringSnowLine - 8.0, ringSnowLine + 8.0, ringP.y);',
    'float ringCap = smoothstep(ringSnowLine + 25.0, ringSnowLine + 50.0, ringP.y) * smoothstep(0.05, 0.22, ringBentN.y);',
    'float ringGate = smoothstep(0.42, 0.62, ringBentN.y + 0.15 * (ringDrift - 0.5));',
    'float ringSnow = ringHigh * max(ringCap, ringGate);',
    `vec3 ringSnowColor = ${glslVec3(SNOW.r, SNOW.g, SNOW.b)} * (0.92 + 0.1 * ringDrift) * mix(1.0, 0.8, smoothstep(600.0, 1300.0, ringDist));`,
    'ringColor = mix(ringColor, ringSnowColor, ringSnow);',
    // M6.3: capes in the sea: bare rock near the water, a dark wet band and pale salt streaks above it.
    '#ifdef RING_SEA',
    'float ringCoast = smoothstep(RING_SEA - 140.0, RING_SEA - 40.0, ringP.z);',
    'if (ringCoast > 0.0) {',
    '  float ringTide = ringP.y + (ringNoise - 0.5) * 4.0;',
    '  vec3 ringShore = mix(ringRock, ringColor, smoothstep(4.0, 14.0, ringTide));',
    '  ringShore *= mix(0.42, 1.0, smoothstep(0.2, 2.6, ringTide));',
    // A broken white line where the waves lap at the rock.
    `  ringShore = mix(ringShore, vec3(0.8, 0.86, 0.86), 0.85 * (1.0 - smoothstep(0.1, 0.9, ringP.y - ${glslFloat(SEA_LAP_Y_M)} + (wNoise(ringP.xz / 2.7) - 0.5) * 1.1)));`,
    '  ringShore = mix(ringShore, vec3(0.62, 0.6, 0.55), 0.18 * smoothstep(2.4, 3.2, ringTide) * (1.0 - smoothstep(3.6, 7.0, ringTide)));',
    '  ringColor = mix(ringColor, ringShore, ringCoast);',
    '}',
    '#endif',
    'ringBumpW = ringFormBump * 0.55 * (1.0 - max(ringGreen, ringForest)) * (1.0 - 0.6 * ringSnow);',
    `ringBumpW += (ringFacetN - ringN) * ${glslFloat(RING_FACET_MIX)} * (1.0 - max(ringGreen, ringForest)) * (1.0 - 0.5 * ringSnow);`,
    'diffuseColor.rgb *= ringColor;',
  ].join('\n');
}

/** Round 2 ring forest: conifer clumps on gentle ring faces low above the rim (one mesh). */
export function buildRingForest(arrays: {
  positions: Float32Array;
  normals: Float32Array;
  aboveRim: Float32Array;
  /** Calm weight per angular segment (foothills behind the start town). */
  calm?: Float32Array;
  /** Stable segment numbers (default: the order), so new columns never move an old tree. */
  columnIds?: Uint16Array;
  /** Where no tree stands: the ways of the falls. */
  isBare?: (x: number, z: number) => boolean;
}): { positions: Float32Array; normals: Float32Array; colors: Float32Array } | null {
  const cone = new ConeGeometry(1, 1, FOREST_SIDES, 1, true).toNonIndexed();
  const source = cone.getAttribute('position');
  const corners = source.count;
  const radial = RADIAL_STEPS.length;
  const picks: number[] = [];
  const keyOf = (v: number) => {
    const column = Math.floor(v / radial);
    return (arrays.columnIds?.[column] ?? column) * radial + (v % radial);
  };
  const count = arrays.aboveRim.length;
  for (let v = 0; v < count; v++) {
    const r = v % radial;
    const d = RADIAL_STEPS[r] as number;
    if (d < 4 || d > FOREST_MAX_D_M) continue;
    const above = arrays.aboveRim[v] as number;
    if ((arrays.positions[v * 3 + 1] as number) < 0) continue; // M6.3: under the sea
    const ny = arrays.normals[v * 3 + 1] as number;
    if (above > FOREST_TOP_M || ny < FOREST_NORMAL_Y) continue;
    const x = arrays.positions[v * 3] as number;
    const z = arrays.positions[v * 3 + 2] as number;
    // Patchy stands: noise-driven density, thinning towards the tree line.
    const patch = valueNoise(x / 60, z / 60, 93);
    const chance =
      FOREST_DENSITY *
      smooth01(0.22, 0.5, patch) *
      (1 - smooth01(FOREST_TOP_M - 30, FOREST_TOP_M, above));
    // Two trees per vertex behind the start town, one elsewhere (triangle budget).
    const calm = (arrays.calm?.[Math.floor(v / radial)] ?? 0) > 0.3;
    const perVertex = calm ? FOREST_PER_VERTEX : 1;
    for (let k = 0; k < perVertex; k++) {
      if (hashInt(keyOf(v) * 3 + k, 94) < chance * (calm ? 1 : FOREST_ELSEWHERE))
        picks.push(v * 4 + k);
    }
  }
  if (picks.length === 0) return null;
  const positions = new Float32Array(picks.length * corners * 3);
  const normals = new Float32Array(picks.length * corners * 3);
  const colors = new Float32Array(picks.length * corners * 3);
  const dark = new Color(0x1f3d26);
  const light = new Color(0x3f6a3a);
  const tint = new Color();
  let o = 0;
  for (const pick of picks) {
    const v = pick >> 2;
    const key = keyOf(v) * 4 + (pick & 3);
    const jx = (hashInt(key, 95) - 0.5) * 6;
    const jz = (hashInt(key, 96) - 0.5) * 6;
    const x = (arrays.positions[v * 3] as number) + jx;
    const z = (arrays.positions[v * 3 + 2] as number) + jz;
    if (arrays.isBare?.(x, z)) continue;
    const y = (arrays.positions[v * 3 + 1] as number) - 2;
    const height = 6 + hashInt(key, 97) * 5;
    const radius = height * (0.27 + hashInt(key, 98) * 0.08);
    tint.copy(dark).lerp(light, hashInt(key, 99) * 0.8);
    for (let i = 0; i < corners; i++) {
      const cx = source.getX(i);
      const cy = source.getY(i) + 0.5;
      const cz = source.getZ(i);
      const px = x + cx * radius;
      const py = y + 2 + cy * height;
      const pz = z + cz * radius;
      positions[o * 3] = px;
      positions[o * 3 + 1] = py;
      positions[o * 3 + 2] = pz;
      // Soft clump normals: from a centre low in the crown (never flat facets).
      const nx = cx * radius;
      const ny = (cy - 0.15) * height * 0.6;
      const nz = cz * radius;
      const length = Math.hypot(nx, ny, nz) || 1;
      normals[o * 3] = nx / length;
      normals[o * 3 + 1] = ny / length;
      normals[o * 3 + 2] = nz / length;
      const shade = 0.72 + 0.4 * cy;
      colors[o * 3] = tint.r * shade;
      colors[o * 3 + 1] = tint.g * shade;
      colors[o * 3 + 2] = tint.b * shade;
      o++;
    }
  }
  cone.dispose();
  // Fewer than picked where a tree would have stood in a fall.
  const kept = o * 3;
  return {
    positions: positions.slice(0, kept),
    normals: normals.slice(0, kept),
    colors: colors.slice(0, kept),
  };
}

/**
 * M6.3: the ring index cut into `chunks` runs of columns (frustum culling: a view into a town draws
 * only the mountains in front of it), without the triangles wholly under the sea. Pure.
 */
export function ringChunkIndices(
  arrays: { readonly positions: Float32Array; readonly index: Uint32Array },
  chunks = RING_CHUNKS,
): Uint32Array[] {
  const { positions, index } = arrays;
  const perColumn = (RADIAL_STEPS.length - 1) * 6;
  const columns = index.length / perColumn;
  const out: Uint32Array[] = [];
  for (let c = 0; c < chunks; c++) {
    const start = Math.floor((c * columns) / chunks) * perColumn;
    const end = Math.floor(((c + 1) * columns) / chunks) * perColumn;
    const chunk = new Uint32Array(end - start);
    let n = 0;
    for (let i = start; i < end; i += 3) {
      const a = index[i] as number;
      const b = index[i + 1] as number;
      const d = index[i + 2] as number;
      const top = Math.max(
        positions[a * 3 + 1] as number,
        positions[b * 3 + 1] as number,
        positions[d * 3 + 1] as number,
      );
      if (top < SUNK_Y_M) continue;
      chunk[n] = a;
      chunk[n + 1] = b;
      chunk[n + 2] = d;
      n += 3;
    }
    if (n > 0) out.push(chunk.slice(0, n));
  }
  return out;
}

/** Bounding sphere of an indexed part of shared positions (three would take every vertex). */
function chunkSphere(positions: Float32Array, index: Uint32Array): Sphere {
  const box = new Box3();
  const point = new Vector3();
  for (const v of index) {
    box.expandByPoint(
      point.set(positions[v * 3] as number, positions[v * 3 + 1] as number, positions[v * 3 + 2]),
    );
  }
  return box.getBoundingSphere(new Sphere());
}

/** The ring mesh (chunks of one material) with its slope / height shaded material. */
export function createMountainRing(
  width: number,
  depth: number,
  rimHeightAt: (x: number, z: number) => number,
  backdrop: readonly MapProp[],
  uniforms: AtmosphereUniforms,
  calmPoints: readonly { x: number; z: number }[] = [],
  openings: readonly SeaOpening[] = [],
  sides: SeaSides | null = null,
): Mesh {
  const arrays = buildRingArrays(width, depth, rimHeightAt, backdrop, calmPoints, openings, sides);
  const attributes = {
    position: new Float32BufferAttribute(arrays.positions, 3),
    normal: new Float32BufferAttribute(arrays.normals, 3),
    ringAbove: new Float32BufferAttribute(arrays.aboveRim, 1),
  };
  const chunks = ringChunkIndices(arrays).map((index) => {
    const geometry = new BufferGeometry();
    for (const [name, attribute] of Object.entries(attributes)) {
      geometry.setAttribute(name, attribute);
    }
    geometry.setIndex(new Uint32BufferAttribute(index, 1));
    geometry.boundingSphere = chunkSphere(arrays.positions, index);
    return geometry;
  });
  const material = new MeshLambertMaterial({ color: 0xffffff });
  material.name = 'terrain:ring';
  const textures: RingTextureUniforms = {
    uRingRock: { value: null },
    uRingGrass: { value: null },
    uRingMeans: { value: [0.2, 0.2] },
  };
  material.customProgramCacheKey = () =>
    `mountain-ring${textures.uRingRock.value ? ':textured' : ''}${openings.length > 0 ? ':sea' : ''}`;
  material.onBeforeCompile = (shader) => {
    bindAtmosphereUniforms(shader, uniforms);
    bindNoise(shader);
    Object.assign(shader.uniforms, textures);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute float ringAbove;\nvarying vec3 vRingWorld;\nvarying vec3 vRingNormal;\nvarying float vRingAbove;',
      )
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvRingWorld = position;\nvRingNormal = normal;\nvRingAbove = ringAbove;',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        [
          '#include <common>',
          'varying vec3 vRingWorld;',
          'varying vec3 vRingNormal;',
          'varying float vRingAbove;',
          'uniform sampler2D uRingRock;',
          'uniform sampler2D uRingGrass;',
          'uniform vec2 uRingMeans;',
          ATMOSPHERE_UNIFORMS_GLSL,
          GROUND_NOISE_GLSL,
          openings.length > 0 ? REGION_FIELD_GLSL : '',
        ].join('\n'),
      )
      // Round 1: no fog cap: the ring takes the same distance/height-ordered fog as the terrain.
      .replace('#include <color_fragment>', `vec3 ringBumpW = vec3(0.0);\n${ringColorCode()}`)
      // Round 2: strata and facets bend the shading normal (view space).
      .replace(
        '#include <normal_fragment_maps>',
        '#include <normal_fragment_maps>\nnormal = normalize(normal + (viewMatrix * vec4(ringBumpW, 0.0)).xyz);',
      )
      // M4.14: the shaded faces take the same lift as the terrain in front of them.
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>\n${RING_SHADE.ambient}`,
      )
      .replace('#include <fog_fragment>', RING_SHADE.fog);
    // M6.3: seen from the coast the far peaks fade into the sky behind them.
    fadeIntoSky(shader, uniforms);
  };
  // `RING_SEA` = z of the southern zone edge, or where the sea opens to the sides: only the capes there get the look of a coast.
  if (openings.length > 0)
    material.defines = { RING_SEA: glslFloat(sides ? sides.fromZ + SIDE_SINK_M[1] : depth) };
  // The first chunk is the ring's root, the others are its children (one material for all).
  const mesh = new Mesh(chunks[0] ?? new BufferGeometry(), material);
  mesh.name = 'terrain:mountain_ring';
  mesh.receiveShadow = true;
  mesh.renderOrder = LAND_ORDER.ring;
  for (const geometry of chunks.slice(1)) {
    const part = new Mesh(geometry, material);
    part.name = 'terrain:mountain_ring';
    part.receiveShadow = true;
    part.renderOrder = LAND_ORDER.ring;
    mesh.add(part);
  }
  mesh.userData.ringTextures = textures;
  const forest = buildRingForest({ ...arrays, isBare: fallCorridor(backdrop) });
  if (forest) {
    const forestMaterial = new MeshLambertMaterial({ vertexColors: true });
    forestMaterial.name = 'terrain:ring_forest';
    forestMaterial.customProgramCacheKey = () => 'mountain-ring:forest';
    forestMaterial.onBeforeCompile = (shader) => fadeIntoSky(shader, uniforms);
    // M6.3: chunks like the ring's (the trees come in column order).
    // One triangle per side (3 vertices of 3 floats).
    const corners = FOREST_SIDES * 9;
    const trees = forest.positions.length / corners;
    for (let c = 0; c < FOREST_CHUNKS; c++) {
      const from = Math.floor((c * trees) / FOREST_CHUNKS) * corners;
      const to = Math.floor(((c + 1) * trees) / FOREST_CHUNKS) * corners;
      if (to <= from) continue;
      const geometry = new BufferGeometry();
      for (const [name, values] of Object.entries(forest)) {
        geometry.setAttribute(
          name.slice(0, -1),
          new Float32BufferAttribute(values.slice(from, to), 3),
        );
      }
      geometry.computeBoundingSphere();
      const forestMesh = new Mesh(geometry, forestMaterial);
      forestMesh.name = 'terrain:ring_forest';
      forestMesh.receiveShadow = true;
      forestMesh.renderOrder = LAND_ORDER.far;
      mesh.add(forestMesh);
    }
  }
  return mesh;
}

/** The rock of a fall reaches at most this far from it (m). */
const FALL_LAND_M = 80;
/** Edge of a square of `ringLandAt` (m). */
const LAND_SQUARE_M = 8;

/**
 * Height of the drawn mountains around the zone near some points: the highest triangle over (x, z), NaN where there is none or farther than
 * `reach` from all of them. The falls behind the zone lay their rock on it (`cliff-fall.ts`).
 */
export function ringLandAt(
  parts: readonly { readonly positions: ArrayLike<number>; readonly index: ArrayLike<number> }[],
  near: readonly { readonly x: number; readonly z: number }[],
  reach: number,
): (x: number, z: number) => number {
  const squares = new Map<number, number[][]>();
  const squareOf = (i: number, j: number) => (i + 4096) * 8192 + j + 4096;
  const cell = (v: number) => Math.floor(v / LAND_SQUARE_M);
  for (const { positions, index } of parts)
    for (let k = 0; k < index.length; k += 3) {
      const [ax, az] = [positions[index[k]! * 3]!, positions[index[k]! * 3 + 2]!];
      if (!near.some(({ x, z }) => Math.abs(ax - x) < reach && Math.abs(az - z) < reach)) continue;
      const corners = [0, 1, 2].flatMap((i) =>
        [0, 1, 2].map((axis) => positions[index[k + i]! * 3 + axis]!),
      );
      const [, , , bx, , bz, cx, , cz] = corners as [
        ...[number, number, number, number, number, number, number, number, number],
      ];
      for (let i = cell(Math.min(ax, bx, cx)); i <= cell(Math.max(ax, bx, cx)); i++)
        for (let j = cell(Math.min(az, bz, cz)); j <= cell(Math.max(az, bz, cz)); j++) {
          const list = squares.get(squareOf(i, j));
          if (list) list.push(corners);
          else squares.set(squareOf(i, j), [corners]);
        }
    }
  return (x, z) => {
    let top = Number.NaN;
    for (const [ax, ay, az, bx, by, bz, cx, cy, cz] of squares.get(squareOf(cell(x), cell(z))) ??
      []) {
      const area = (bz! - cz!) * (ax! - cx!) + (cx! - bx!) * (az! - cz!);
      if (area === 0) continue;
      const u = ((bz! - cz!) * (x - cx!) + (cx! - bx!) * (z - cz!)) / area;
      const v = ((cz! - az!) * (x - cx!) + (ax! - cx!) * (z - cz!)) / area;
      if (u < -1e-6 || v < -1e-6 || u + v > 1 + 1e-6) continue;
      const y = u * ay! + v * by! + (1 - u - v) * cy!;
      if (!(y <= top)) top = y;
    }
    return top;
  };
}

/** The triangles of a ring mesh for `ringLandAt`. */
const ringParts = (
  ring: Mesh,
): { readonly positions: ArrayLike<number>; readonly index: ArrayLike<number> }[] =>
  [ring, ...ring.children]
    .filter((part): part is Mesh => part.name === 'terrain:mountain_ring')
    .map(({ geometry }) => ({
      positions: geometry.getAttribute('position').array,
      index: geometry.getIndex()!.array,
    }));

/** The drawn land of the zone and, near the falls behind it (`backdrop`), of the mountains around it. */
export function landWithMountains(
  { groundAt }: { readonly groundAt: (x: number, z: number) => number },
  ring: Mesh,
  backdrop: readonly MapProp[],
  width: number,
  depth: number,
): (x: number, z: number) => number {
  const falls = backdrop.filter((prop) => prop.model === 'waterfall');
  const ringAt = ringLandAt(ringParts(ring), falls, FALL_LAND_M);
  return (x, z) => {
    if (x >= 0 && z >= 0 && x <= width && z <= depth) return groundAt(x, z);
    const y = ringAt(x, z);
    return Number.isNaN(y)
      ? groundAt(Math.min(Math.max(x, 0), width), Math.min(Math.max(z, 0), depth))
      : y;
  };
}

const RING_SHADE = shadeLiftGlsl('vRingWorld', 'vRingNormal');

/** Frees the ring and its forest (geometry and materials) and detaches it. */
export function disposeMountainRing(ring: Mesh): void {
  ring.traverse((object) => {
    if (object instanceof Mesh) {
      const mesh = object as Mesh<BufferGeometry, MeshLambertMaterial>;
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
  });
  ring.removeFromParent();
}

/**
 * Hands the terrain's rock and grass layers to the ring (once they are loaded; medium/high):
 * near ring faces and in-zone cliffs then share one rock texture. Recompiles the ring once.
 */
export function setRingTextures(ring: Mesh, rock: RingLayer | null, grass: RingLayer | null): void {
  const textures = ring.userData.ringTextures as RingTextureUniforms | undefined;
  const material = ring.material as MeshLambertMaterial;
  if (!textures || !rock || !grass) return;
  textures.uRingRock.value = rock.texture;
  textures.uRingGrass.value = grass.texture;
  textures.uRingMeans.value = [rock.mean, grass.mean];
  material.defines = { ...material.defines, RING_TEXTURED: '' };
  material.needsUpdate = true;
}
