/**
 * M6.3 waterfall of the coast (Stříbrný pád; docs/modules/client-render-world.md, "Pobřeží"). The
 * sheets of `waterfalls.ts` start at a straight edge; this fall has a source: a stream comes down the
 * notch of the ridge, bends over the lip and falls on a free parabola in three strands of different
 * width and depth over a thin veil on the wet rock. All in one mesh. At the foot: a pool of churning
 * water with foam rings running outwards and three soft mists. Everything is laid on the terrain
 * (`heightAt`), so a changed map keeps its water in the notch. Geometry is pure (tested).
 */
import type { MapProp } from '@ronnage/content-schema';
import { BufferGeometry, Float32BufferAttribute } from 'three';
import { propSize, type HeightAt } from '../props';

export const GRAVITY = 9.8;
/** Speed of the stream and of the water leaving the lip (m/s). */
export const STREAM_MPS = 2.6;
/** The stream is drawn at most this far behind the lip (m), in steps of this length. */
export const STREAM_LENGTH_M = 15;
const STREAM_STEP_M = 0.75;
/** M6.4: ground steeper than this is a face, no bed: the water springs up at its foot (rise per metre, over 1.5 m). */
export const STREAM_MAX_SLOPE = 0.5;
/** Largest step aside of the course per `STREAM_STEP_M` (m). */
const MAX_TURN_M = 0.42;
/** The spring always lies at least this far behind the lip (m). */
const STREAM_MIN_M = 6;
const FALL_STEPS = 18;
export const FALL_COLUMNS = 6;
const COLUMNS = FALL_COLUMNS;
/** A stream steeper than this is torn into white water, wholly from the second number on (rise per metre). */
const RAPID: readonly [number, number] = [0.5, 1];
/** So far below a rapid the water is white (m). */
const CLEARS_M = 9;
/** The tongue the stream of a mountain hangs over its edge: rows, seconds. */
const TONGUE_STEPS = 4;
const TONGUE_S = 0.7;
/** Depth of the stream in its notch (m). */
const STREAM_DEPTH_M = 0.55;

/** One strand: middle and half width (shares of the fall width) at the lip and at the foot. */
interface Strand {
  readonly lip: readonly [middle: number, half: number];
  readonly foot: readonly [middle: number, half: number];
  /** Extra leap away from the rock (m at the foot). */
  readonly leap: number;
  /** 0 = the thin veil on the rock, 1 = a full strand. */
  readonly body: number;
}

export const FALL_STRANDS: readonly Strand[] = [
  { lip: [0, 0.3], foot: [0.02, 0.5], leap: -0.5, body: 0 },
  { lip: [-0.13, 0.15], foot: [-0.27, 0.22], leap: 0.1, body: 1 },
  { lip: [0.12, 0.11], foot: [0.12, 0.17], leap: 0.7, body: 1 },
  { lip: [0.24, 0.06], foot: [0.4, 0.11], leap: 0.3, body: 0.75 },
];

export interface CoastFallPlan {
  /** Middle of the lip and of the foot (m, world). */
  readonly lip: readonly [number, number, number];
  readonly foot: readonly [number, number, number];
  /** Points of the stream from its spring to the lip. */
  readonly stream: readonly (readonly [number, number, number])[];
  readonly width: number;
  readonly dirX: number;
  readonly dirZ: number;
  /** Share of its full width the stream has where it begins: a spring is narrow, the water of a fall above it is not. */
  readonly begins?: number;
  /** A long stream between even banks instead of a short one that swells and narrows. */
  readonly even?: boolean;
}

/** Half the width of the stream (m): `share` of its way to the lip, `metres` from where it begins. */
export function streamHalf(
  { width, begins = 0.42, even }: Pick<CoastFallPlan, 'width' | 'begins' | 'even'>,
  share: number,
  metres: number,
): number {
  const sway = even ? 0.95 + 0.07 * Math.sin(metres * 0.6) : 0.86 + 0.2 * Math.sin(metres * 1.4);
  return width * 0.3 * (begins + (1 - begins) * share * share) * sway;
}

/** Where the water runs: the bottom of the notch behind the prop and the pool before it. Pure. */
export function planCoastFall(prop: MapProp, heightAt: HeightAt, poolY: number): CoastFallPlan {
  const { width, height } = propSize(prop);
  const dirX = Math.sin(prop.rot);
  const dirZ = Math.cos(prop.rot);
  const acrossX = dirZ;
  const acrossZ = -dirX;
  const point = (back: number, across: number): [number, number] => [
    prop.x - dirX * back + acrossX * across,
    prop.z - dirZ * back + acrossZ * across,
  ];
  // The lip: the first ground behind the prop that is nearly as high as the fall.
  let lipBack = 0.5;
  while (lipBack < 9 && heightAt(...point(lipBack, 0)) < poolY + height - 1.2) lipBack += 0.25;
  // … and on to the edge itself, where the steep face ends.
  while (
    lipBack < 9 &&
    heightAt(...point(lipBack + 0.25, 0)) - heightAt(...point(lipBack, 0)) > 0.3
  )
    lipBack += 0.25;
  const bed: { back: number; across: number }[] = [];
  let middle = 0;
  for (let k = 0; k * STREAM_STEP_M <= STREAM_LENGTH_M; k++) {
    const back = lipBack + k * STREAM_STEP_M;
    // The lowest ground near the last point: the stream follows the bend of its notch.
    let best = middle;
    let low = Infinity;
    for (let across = middle - 1.5; across <= middle + 1.5; across += 0.25) {
      const y = heightAt(...point(back, across)) + 0.04 * Math.abs(across - middle);
      if (y < low) [low, best] = [y, across];
    }
    middle += (best - middle) * 0.7;
    const here = heightAt(...point(back, middle));
    if (k * STREAM_STEP_M >= STREAM_MIN_M) {
      // The lowest way on, not the straight one: the notch may bend.
      const next = [-1, -0.5, 0, 0.5, 1].map((o) => heightAt(...point(back + 1.5, middle + o)));
      const rise = Math.min(...next) - here;
      if (rise > 1.5 * STREAM_MAX_SLOPE) break;
    }
    bed.push({ back, across: middle });
  }
  // Water bends in curves: the course is the mean of its neighbours, three times over.
  for (let pass = 0; pass < 3; pass++) {
    const old = bed.map(({ across }) => across);
    for (let k = 1; k + 1 < bed.length; k++)
      bed[k]!.across = (old[k - 1]! + 2 * old[k]! + old[k + 1]!) / 4;
  }
  // The spring lies in the line of the last metres, and nowhere the water runs sideways: the sheet is as wide as the fall.
  for (let k = 1; k < bed.length; k++) {
    const last = bed[k - 1]!.across;
    const turn = bed[k]!.across - last;
    bed[k]!.across = last + Math.min(Math.max(turn, -MAX_TURN_M), MAX_TURN_M);
  }
  const stream: [number, number, number][] = [];
  let top = -Infinity;
  for (const { back, across } of bed) {
    const [x, z] = point(back, across);
    top = Math.max(top, heightAt(x, z) + STREAM_DEPTH_M);
    stream.push([x, top, z]);
  }
  stream.reverse();
  const lip = stream.at(-1) as [number, number, number];
  const time = Math.sqrt((2 * Math.max(lip[1] - poolY, 0.5)) / GRAVITY);
  const reach = STREAM_MPS * time;
  return {
    lip,
    foot: [lip[0] + dirX * reach, poolY, lip[2] + dirZ * reach],
    stream,
    width,
    dirX,
    dirZ,
  };
}

/** M6.4: the cleft the stream springs from: a block on each side of it and one behind, drawn by `fall-rocks.ts`. Pure. */
export function springRocks(plan: CoastFallPlan): MapProp[] {
  const { stream, dirX, dirZ } = plan;
  const [x, , z] = stream[0]!;
  return (
    [
      [-1.7, 0.1, 1.1],
      [1.6, 0.4, 0.9],
      [0.15, 1.5, 1.3],
    ] as const
  ).map(([across, back, scale], k) => ({
    model: 'rock_large',
    x: x + dirZ * across - dirX * back,
    z: z - dirX * across - dirZ * back,
    rot: k * 1.7,
    scale,
  }));
}

export interface CoastFallArrays {
  readonly positions: Float32Array;
  /** Metres across from the middle of the strand, its half width there, seconds since the source. */
  readonly run: Float32Array;
  /** Share of the drop (−1 … 0 on the stream, 0 lip … 1 foot), body, seed of the strand. */
  readonly info: Float32Array;
  readonly normals: Float32Array;
  readonly index: Uint32Array;
}

/** Stream and strands of one fall. Pure. */
export function buildCoastFall(plan: CoastFallPlan): CoastFallArrays {
  const { lip, foot, stream, width, dirX, dirZ } = plan;
  const positions: number[] = [];
  const run: number[] = [];
  const info: number[] = [];
  const normals: number[] = [];
  const index: number[] = [];
  const acrossX = dirZ;
  const acrossZ = -dirX;
  const row = (
    x: number,
    y: number,
    z: number,
    half: number,
    seconds: number,
    drop: number,
    strand: Strand,
    seed: number,
    lean: number,
    first: boolean,
  ) => {
    const base = positions.length / 3;
    for (let i = 0; i <= COLUMNS; i++) {
      const u = (i / COLUMNS) * 2 - 1;
      // A strand is round in front, the stream sags to its banks.
      // … from the lip on: there it hangs together with the stream.
      const bulge = drop > 0 ? (1 - u * u) * 0.35 * strand.body * Math.min(drop * 14, 1) : 0;
      positions.push(
        x + acrossX * u * half + dirX * bulge,
        y + (drop <= 0 ? 0.08 * (1 - u * u) : 0),
        z + acrossZ * u * half + dirZ * bulge,
      );
      run.push(u * half, half, seconds);
      info.push(drop, strand.body, seed);
      const bend = u * 0.9;
      const out = Math.sin(lean);
      normals.push(
        (dirX * Math.cos(bend) + acrossX * Math.sin(bend)) * out,
        Math.cos(lean) + 0.12,
        (dirZ * Math.cos(bend) + acrossZ * Math.sin(bend)) * out,
      );
      if (first || i === COLUMNS) continue;
      const a = base - (COLUMNS + 1) + i;
      const b = a + COLUMNS + 1;
      index.push(a, b, b + 1, a, b + 1, a + 1);
    }
  };
  // The stream: narrow at its source, as wide as the strands together at the lip.
  const lengths = [0];
  for (let k = 1; k < stream.length; k++) {
    const [a, b] = [stream[k - 1]!, stream[k]!];
    lengths.push(lengths[k - 1]! + Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]));
  }
  const whole = lengths.at(-1)!;
  // How torn the water is: at once in a rapid, and only little by little clear again after it.
  const steep = stream.map((_, k) => {
    const [a, b] = [stream[Math.max(k - 1, 0)]!, stream[Math.min(k + 1, stream.length - 1)]!];
    const slope = (a[1] - b[1]) / Math.max(Math.hypot(b[0] - a[0], b[2] - a[2]), 0.1);
    return Math.min(Math.max((slope - RAPID[0]) / (RAPID[1] - RAPID[0]), 0), 1);
  });
  /** Seconds from the source to every point. */
  const clock = lengths.map((metres) => metres / STREAM_MPS);
  if (plan.even)
    for (let k = 1; k < stream.length; k++) {
      const step = lengths[k]! - lengths[k - 1]!;
      steep[k] = Math.max(steep[k]!, steep[k - 1]! - step / CLEARS_M);
      // Down a rapid it is as fast as the head of the fall, so its threads are as long.
      clock[k] = clock[k - 1]! + step / (STREAM_MPS * (1 + 1.6 * steep[k]!));
    }
  const full: Strand = { lip: [0, 0.3], foot: [0, 0.3], leap: 0, body: 1 };
  stream.forEach(([x, y, z], k) => {
    const share = lengths[k]! / whole;
    // Round where it springs up, never a point.
    const out = Math.min(lengths[k]! / 1.1, 1);
    const round = 0.35 + 0.65 * Math.sqrt(1 - (1 - out) ** 2);
    const half = streamHalf(plan, share, lengths[k]!) * round;
    // The shader knows white water by how near the lip it is.
    const drop = (share - 1) * (1 - steep[k]!);
    row(x, y, z, half, clock[k]!, drop, full, 9, 0.35, k === 0);
  });
  // The stream of a mountain hangs over the edge in a tongue, so nobody sees where its sheet ends and the strands begin.
  if (plan.even)
    for (let j = 1; j <= TONGUE_STEPS; j++) {
      const t = (j / TONGUE_STEPS) * TONGUE_S;
      const [out, half] = [STREAM_MPS * t, streamHalf(plan, 1, whole)];
      const first = run.length;
      // Before the bow of the strands.
      const before = 0.45 * Math.min(j / 2, 1);
      row(
        lip[0] + dirX * (out + before),
        lip[1] - (GRAVITY / 2) * t * t + 0.03,
        lip[2] + dirZ * (out + before),
        half,
        clock.at(-1)! + t,
        1e-4 + 0.02 * (j / TONGUE_STEPS),
        full,
        9,
        Math.atan2(GRAVITY * t, STREAM_MPS),
        false,
      );
      // It frays away from its sides.
      for (let v = first + 1; v < run.length; v += 3)
        run[v] = half * (1 - 1.25 * (j / TONGUE_STEPS));
    }
  // The strands: a free fall from the lip, each with its own leap.
  const time = Math.sqrt((2 * (lip[1] - foot[1])) / GRAVITY);
  FALL_STRANDS.forEach((strand, s) => {
    for (let j = 0; j <= FALL_STEPS; j++) {
      // Even steps of the drop, closer at the lip where the water bends.
      const t = time * Math.sqrt((j / FALL_STEPS) ** 1.35);
      const drop = (t / time) ** 2;
      const across =
        width * (strand.lip[0] + (strand.foot[0] - strand.lip[0]) * (t / time)) +
        0.16 * Math.sin(drop * 7 + s * 2.3) * drop;
      const half = width * (strand.lip[1] + (strand.foot[1] - strand.lip[1]) * (t / time) ** 1.4);
      const out = STREAM_MPS * t + strand.leap * drop;
      row(
        lip[0] + dirX * out + acrossX * across,
        lip[1] - (lip[1] - foot[1]) * drop - (j === FALL_STEPS ? 0.25 : 0),
        lip[2] + dirZ * out + acrossZ * across,
        half,
        clock.at(-1)! + t,
        Math.max(drop, 1e-4),
        strand,
        s,
        Math.atan2(GRAVITY * t, STREAM_MPS),
        j === 0,
      );
    }
  });
  return {
    positions: Float32Array.from(positions),
    run: Float32Array.from(run),
    info: Float32Array.from(info),
    normals: Float32Array.from(normals),
    index: Uint32Array.from(index),
  };
}

export function coastFallGeometry(arrays: CoastFallArrays): BufferGeometry {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(arrays.positions, 3));
  geometry.setAttribute('fallRun', new Float32BufferAttribute(arrays.run, 3));
  geometry.setAttribute('fallInfo', new Float32BufferAttribute(arrays.info, 3));
  geometry.setAttribute('fallNormal', new Float32BufferAttribute(arrays.normals, 3));
  geometry.setIndex([...arrays.index]);
  geometry.computeBoundingSphere();
  return geometry;
}

export const COAST_FALL_VERTEX = /* glsl */ `
#include <common>
#include <fog_pars_vertex>
attribute vec3 fallRun;
attribute vec3 fallInfo;
attribute vec3 fallNormal;
varying vec3 vFallRun;
varying vec3 vFallInfo;
varying vec3 vFallNormal;
varying vec3 vFallWorld;
void main() {
  vFallRun = fallRun;
  vFallInfo = fallInfo;
  vFallNormal = fallNormal;
  vec4 world = modelMatrix * vec4( position, 1.0 );
  vFallWorld = world.xyz;
  vec4 mvPosition = viewMatrix * world;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}
`;

/**
 * Threads of white water over a dark blue-green body. The pattern lives in seconds since the source
 * (`vFallRun.z`), so it moves with the real speed of the water and stretches as it falls.
 */
export const coastFallFragment = (noise: string): string => /* glsl */ `
#include <common>
#include <fog_pars_fragment>
uniform float uFallTime;
uniform vec3 uFallLight;
uniform vec3 uFallSun;
#ifdef FALL_OF_MOUNTAINS
uniform vec2 uFallWay;
#endif
varying vec3 vFallRun;
varying vec3 vFallInfo;
varying vec3 vFallNormal;
varying vec3 vFallWorld;
${noise}
void main() {
  float drop = vFallInfo.x;
  float body = vFallInfo.y;
  float seed = vFallInfo.z * 17.0;
  float falling = smoothstep(-0.12, 0.1, drop);
  float across = vFallRun.x + seed;
  float phase = vFallRun.z - uFallTime * 0.8;
  float px = max(fwidth(vFallRun.x), 1e-4);
  // Threads: 45, 16 and 7 cm wide; the finest fade out before they alias.
  float broad = fNoise(vec2(across / 0.62, phase * 2.1));
  float mid = fNoise(vec2(across / 0.23 + 3.0, phase * 3.6 + 4.0));
#ifdef FALL_OF_MOUNTAINS
  // Seen along the rock all threads lie in a few pixels: one even white instead of a row of dots.
  broad = mix(broad, 0.5, smoothstep(0.2, 0.55, px));
  mid = mix(mid, 0.5, smoothstep(0.09, 0.22, px));
#endif
  float fine = mix(fNoise(vec2(across / 0.085 + 9.0, phase * 5.5)), 0.5, smoothstep(0.02, 0.06, px));
  float threads = broad * 0.42 + mid * 0.36 + fine * 0.22;
  float bright = mix(0.53, 0.44, smoothstep(0.0, 0.9, drop)) + (1.0 - body) * 0.06;
  float white = smoothstep(bright, bright + 0.1, threads);
  // Pulses: the water comes in gushes.
  white *= 0.72 + 0.4 * fNoise(vec2(seed, phase * 1.3));
  // Where it bends over the lip it is still clear and dark, then it tears.
  white *= mix(0.62, 1.0, smoothstep(0.0, 0.16, drop)) * mix(0.55, 1.0, falling);
  float foot = smoothstep(0.93, 1.0, drop);
  white = clamp(white + foot * 0.5 * fNoise(vec2(across / 0.5, uFallTime * 3.0)), 0.0, 1.0);
  vec3 deep = mix(vec3(0.05, 0.13, 0.15), vec3(0.1, 0.2, 0.25), falling);
  // 'low' maps no tones: so much water would be black there.
#if defined( FALL_OF_MOUNTAINS ) && !( defined( USE_FOG ) && defined( FOG_EXP2 ) )
  deep = mix(vec3(0.16, 0.34, 0.4), vec3(0.3, 0.48, 0.56), falling);
#endif
  vec3 water = mix(deep, vec3(0.9, 0.95, 0.98), white);
  // Hollow between the threads.
  water *= 0.72 + 0.4 * smoothstep(0.25, 0.7, mid * 0.5 + broad * 0.5);
  vec3 n = normalize(vFallNormal);
  vec3 viewDir = normalize(cameraPosition - vFallWorld);
  float lambert = 0.62 + 0.48 * max(dot(n, uFallSun), 0.0);
  float fresnel = pow(1.0 - abs(dot(n, viewDir)), 3.0);
  water = water * lambert + vec3(0.42, 0.55, 0.62) * fresnel * 0.22 * (1.0 - white);
  // The edge frays into threads, the more the longer it falls.
  float edgeM = vFallRun.y - abs(vFallRun.x);
  float fray = (0.1 + 0.55 * max(drop, 0.0)) * vFallRun.y;
  float torn = fNoise(vec2(across / 0.3, phase * 1.7 + 8.0)) * 0.6 + fNoise(vec2(across / 0.11, phase * 3.0)) * 0.4;
#ifdef FALL_OF_MOUNTAINS
  torn = mix(torn, 0.5, smoothstep(0.1, 0.25, px));
  // No single thread far beside the others: it would look like a wire.
  torn = 0.3 + 0.55 * torn;
#endif
  // A shallow brook (body < 1 on a stream) runs out into its banks.
  float shallow = (1.0 - body) * (1.0 - falling);
  float alpha = smoothstep(0.0, 0.16 + 1.6 * shallow, edgeM - fray * torn * (1.0 + 4.0 * shallow));
  float solid = mix(mix(0.42, 0.9, white), mix(0.8, 0.98, white), body);
  // The veil lets the wet rock through.
  solid *= mix(smoothstep(0.32, 0.6, threads + 0.25 * drop), 1.0, body);
  alpha *= mix(0.94 * body, solid, falling);
  alpha *= 1.0 - 0.75 * smoothstep(0.985, 1.0, drop);
#ifdef FALL_OF_MOUNTAINS
  // One may stand at its foot with the camera behind it: then it is a thin veil, or nobody would see oneself.
  alpha *= mix(1.0, mix(0.1, 1.0, smoothstep(-0.55, -0.2, dot(viewDir.xz, uFallWay))), step(0.0, drop));
#endif
  gl_FragColor = vec4(water * uFallLight, alpha);
  #include <fog_fragment>
}
`;

/** Radius of the churning water around the foot (m) for a fall of this width. */
export const coastPoolRadius = (width: number): number => Math.max(width * 1.02, 5);

/**
 * Pool of the coast fall (`vPoolUv.x` = share of the radius, `y` = how high the water boils): boiling white under the strands, broken
 * rings of foam that run outwards and thin, clear water between them.
 */
export const coastPoolFragment = (noise: string): string => /* glsl */ `
#include <common>
#include <fog_pars_fragment>
uniform float uFallTime;
uniform vec3 uFallLight;
varying vec2 vPoolUv;
varying vec3 vPoolWorld;
${noise}
void main() {
  float r = vPoolUv.x;
  vec2 p = vPoolWorld.xz;
  float wobble = fNoise(p / 1.7 + uFallTime * 0.12) - 0.5;
  float lace = fNoise(p / 0.42 + vec2(uFallTime * 0.5, -uFallTime * 0.3)) * 0.6
    + fNoise(p / 0.16 - vec2(uFallTime * 0.8, uFallTime * 0.6)) * 0.4;
  float boil = smoothstep(0.03, 0.34, vPoolUv.y + 0.22 * wobble + 0.3 * (lace - 0.5));
  float ringAt = r * 3.1 + 0.75 * wobble - uFallTime * 0.42;
  float ring = smoothstep(0.62, 0.97, 1.0 - abs(fract(ringAt) * 2.0 - 1.0) + 0.42 * (lace - 0.5));
  float torn = smoothstep(0.36, 0.62, fNoise(p / 0.9 + vec2(3.0, uFallTime * 0.2)));
  float foam = max(boil * (0.7 + 0.3 * lace), ring * torn * (1.0 - smoothstep(0.55, 1.0, r)) * 0.85);
  vec3 white = vec3(0.86, 0.92, 0.95) * (0.72 + 0.34 * lace);
  gl_FragColor = vec4(white * uFallLight, foam * 0.92 * (1.0 - smoothstep(0.88, 1.0, r)));
  #include <fog_fragment>
}
`;

const POOL_RINGS = 9;
const POOL_SEGMENTS = 28;
/** The boiling water under the strands stands up a little (m), wider than long. */
const BOIL_M = 0.55;

/** The pool as a disc that lies on the real water, which rises a little towards the rock. Pure. */
export function coastPoolGeometry(
  plan: CoastFallPlan,
  waterLevelAt: (x: number, z: number) => number,
): BufferGeometry {
  const [cx, cy, cz] = plan.foot;
  const radius = coastPoolRadius(plan.width);
  const positions: number[] = [];
  const uvs: number[] = [];
  const index: number[] = [];
  for (let j = 0; j <= POOL_RINGS; j++) {
    for (let i = 0; i < POOL_SEGMENTS; i++) {
      const a = (i / POOL_SEGMENTS) * Math.PI * 2;
      const r = (radius * j) / POOL_RINGS;
      const x = cx + Math.cos(a) * r;
      const z = cz + Math.sin(a) * r;
      const level = waterLevelAt(x, z);
      const across = ((x - cx) * plan.dirZ - (z - cz) * plan.dirX) / (plan.width * 0.52);
      const along = ((x - cx) * plan.dirX + (z - cz) * plan.dirZ) / (plan.width * 0.24);
      const lumps = 0.75 + 0.5 * Math.abs(Math.sin(x * 2.3 + z) * Math.cos(z * 1.9));
      const boil = BOIL_M * lumps * Math.exp(-(across ** 4) - along * along);
      positions.push(x, (Number.isFinite(level) ? Math.max(level, cy) : cy) + 0.1 + boil, z);
      uvs.push(j / POOL_RINGS, boil / BOIL_M);
      if (j === POOL_RINGS) continue;
      const k = j * POOL_SEGMENTS + i;
      const next = j * POOL_SEGMENTS + ((i + 1) % POOL_SEGMENTS);
      index.push(k, next, next + POOL_SEGMENTS, k, next + POOL_SEGMENTS, k + POOL_SEGMENTS);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geometry.setIndex(index);
  geometry.computeBoundingSphere();
  return geometry;
}

/** Soft mists at the foot: offset along the width and the flow (m), height, size (m), opacity. */
export const FALL_MISTS: ReadonlyArray<
  readonly [across: number, out: number, up: number, size: number, opacity: number]
> = [
  [-2.6, 1.2, 1.2, 6.5, 0.34],
  [2.3, 1.6, 1.5, 8, 0.28],
  [0.2, 0.9, 3.6, 11, 0.15],
];
