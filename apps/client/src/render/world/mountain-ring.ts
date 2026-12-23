/**
 * M6.2 mountain ring (docs/milestones/M6.2.md §10.4, bible §3): procedural mountains around the
 * zone from its edge out to 384 m beyond it (−384…1408 m for the 1024 m world), no data, ONE draw
 * call. Snowy peaks rise to the north and west behind Lipovec, a lower ridge to the east, misty
 * rolling hills to the south. The inner edge starts a few metres inside the zone at the height
 * field's rim height, so the world rim (a blocked bank of 30–60 m) runs straight into it. Backdrop
 * waterfalls (props outside the zone) get a cliff behind them.
 *
 * Heights are a deterministic ridged value noise (integer hash, no `Math.random`), so every load
 * draws the same skyline. The material reuses the far-terrain look: rock on steep faces, alpine
 * grass low down, snow above the snow line.
 */
import type { MapProp } from '@ronnage/content-schema';
import {
  BufferGeometry,
  Color,
  ConeGeometry,
  Float32BufferAttribute,
  Mesh,
  MeshLambertMaterial,
  Uint32BufferAttribute,
  type IUniform,
  type Texture,
} from 'three';
import type { AtmosphereUniforms } from '../atmosphere';
import { hash01, valueNoise } from './ground-palette';
import {
  ATMOSPHERE_UNIFORMS_GLSL,
  WORLD_NOISE_GLSL,
  bindAtmosphereUniforms,
  glslFloat,
  glslVec3,
  shadeLiftGlsl,
} from './shader-chunks';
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

/** Ring geometry arrays (positions, normals, index). Pure. */
export function buildRingArrays(
  width: number,
  depth: number,
  rimHeightAt: (x: number, z: number) => number,
  backdrop: readonly MapProp[] = [],
  calmPoints: readonly { x: number; z: number }[] = [],
): {
  positions: Float32Array;
  normals: Float32Array;
  index: Uint32Array;
  /** Height above the local rim per vertex (round 2: alpine grass, ring forest). */
  aboveRim: Float32Array;
  /** Calm weight per angular segment (round 2). */
  calm: Float32Array;
} {
  const cx = width / 2;
  const cz = depth / 2;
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
  const count = ANGULAR_SEGMENTS * radial;
  const positions = new Float32Array(count * 3);
  const aboveRim = new Float32Array(count);
  /** Vertices shaped by a backdrop cliff (never terraced: the falling sheet stays clear). */
  const shaped = new Uint8Array(count);
  const rims = new Float32Array(ANGULAR_SEGMENTS);
  const calms = new Float32Array(ANGULAR_SEGMENTS);
  for (let a = 0; a < ANGULAR_SEGMENTS; a++) {
    const angle = (a / ANGULAR_SEGMENTS) * Math.PI * 2;
    const dx = Math.sin(angle);
    const dz = -Math.cos(angle);
    // Ray from the centre to the zone rectangle's edge.
    const tx = Math.abs(dx) > 1e-9 ? cx / Math.abs(dx) : Number.POSITIVE_INFINITY;
    const tz = Math.abs(dz) > 1e-9 ? cz / Math.abs(dz) : Number.POSITIVE_INFINITY;
    const t = Math.min(tx, tz);
    const ex = cx + dx * t;
    const ez = cz + dz * t;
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
      let y = ringHeight(x, z, d, rim, dx, dz, calm);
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
  for (let a = 0; a < ANGULAR_SEGMENTS; a++) {
    const a0 = (a + ANGULAR_SEGMENTS - 1) % ANGULAR_SEGMENTS;
    const a1 = (a + 1) % ANGULAR_SEGMENTS;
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
      const ang = (a / ANGULAR_SEGMENTS) * Math.PI * 2;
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
  for (let a = 0; a < ANGULAR_SEGMENTS; a++) {
    for (let r = 0; r < radial; r++) {
      const v = a * radial + r;
      aboveRim[v] = (positions[v * 3 + 1] as number) - (rims[a] as number);
    }
  }
  const index = new Uint32Array(ANGULAR_SEGMENTS * (radial - 1) * 6);
  let k = 0;
  for (let a = 0; a < ANGULAR_SEGMENTS; a++) {
    const a1 = (a + 1) % ANGULAR_SEGMENTS;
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
  return { positions, normals, index, aboveRim, calm: calms };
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
    'vec3 ringColor = mix(ringRock, ringGrass, ringGreen);',
    // Round 2 forest canopy: low, gentle ring faces read as dense conifer forest from afar
    // (crown dots and dark gaps), with the 3D clumps of `buildRingForest` on top.
    'float ringStand = smoothstep(0.3, 0.5, wNoise(ringP.xz / 60.0 + 3.7));',
    'float ringForest = smoothstep(0.55, 0.7, ringN.y + (ringNoise - 0.5) * 0.16) * (1.0 - smoothstep(70.0, 105.0, vRingAbove + ringNoise * 24.0)) * ringStand;',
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
}): { positions: Float32Array; normals: Float32Array; colors: Float32Array } | null {
  const cone = new ConeGeometry(1, 1, FOREST_SIDES, 1, true).toNonIndexed();
  const source = cone.getAttribute('position');
  const corners = source.count;
  const radial = RADIAL_STEPS.length;
  const picks: number[] = [];
  const count = arrays.aboveRim.length;
  for (let v = 0; v < count; v++) {
    const r = v % radial;
    const d = RADIAL_STEPS[r] as number;
    if (d < 4 || d > FOREST_MAX_D_M) continue;
    const above = arrays.aboveRim[v] as number;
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
      if (hashInt(v * 3 + k, 94) < chance * (calm ? 1 : FOREST_ELSEWHERE)) picks.push(v * 4 + k);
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
    const jx = (hashInt(pick, 95) - 0.5) * 6;
    const jz = (hashInt(pick, 96) - 0.5) * 6;
    const x = (arrays.positions[v * 3] as number) + jx;
    const z = (arrays.positions[v * 3 + 2] as number) + jz;
    const y = (arrays.positions[v * 3 + 1] as number) - 2;
    const height = 6 + hashInt(pick, 97) * 5;
    const radius = height * (0.27 + hashInt(pick, 98) * 0.08);
    tint.copy(dark).lerp(light, hashInt(pick, 99) * 0.8);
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
  return { positions, normals, colors };
}

/** The ring mesh (one draw call) with its slope / height shaded material. */
export function createMountainRing(
  width: number,
  depth: number,
  rimHeightAt: (x: number, z: number) => number,
  backdrop: readonly MapProp[],
  uniforms: AtmosphereUniforms,
  calmPoints: readonly { x: number; z: number }[] = [],
): Mesh {
  const arrays = buildRingArrays(width, depth, rimHeightAt, backdrop, calmPoints);
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(arrays.positions, 3));
  geometry.setAttribute('normal', new Float32BufferAttribute(arrays.normals, 3));
  geometry.setAttribute('ringAbove', new Float32BufferAttribute(arrays.aboveRim, 1));
  geometry.setIndex(new Uint32BufferAttribute(arrays.index, 1));
  geometry.computeBoundingSphere();
  const material = new MeshLambertMaterial({ color: 0xffffff });
  material.name = 'terrain:ring';
  const textures: RingTextureUniforms = {
    uRingRock: { value: null },
    uRingGrass: { value: null },
    uRingMeans: { value: [0.2, 0.2] },
  };
  material.customProgramCacheKey = () =>
    textures.uRingRock.value ? 'mountain-ring:textured' : 'mountain-ring';
  material.onBeforeCompile = (shader) => {
    bindAtmosphereUniforms(shader, uniforms);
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
          WORLD_NOISE_GLSL,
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
  };
  const mesh = new Mesh(geometry, material);
  mesh.name = 'terrain:mountain_ring';
  mesh.receiveShadow = true;
  mesh.userData.ringTextures = textures;
  const forest = buildRingForest(arrays);
  if (forest) {
    const forestGeometry = new BufferGeometry();
    forestGeometry.setAttribute('position', new Float32BufferAttribute(forest.positions, 3));
    forestGeometry.setAttribute('normal', new Float32BufferAttribute(forest.normals, 3));
    forestGeometry.setAttribute('color', new Float32BufferAttribute(forest.colors, 3));
    forestGeometry.computeBoundingSphere();
    const forestMaterial = new MeshLambertMaterial({ vertexColors: true });
    forestMaterial.name = 'terrain:ring_forest';
    const forestMesh = new Mesh(forestGeometry, forestMaterial);
    forestMesh.name = 'terrain:ring_forest';
    forestMesh.receiveShadow = true;
    mesh.add(forestMesh);
  }
  return mesh;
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
