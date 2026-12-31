/**
 * M6.3 (docs/milestones/M6.3.md §17.4, §17.5): nobody loses the own character, the target or an attacker
 * under a tree. Three rules, all only a pattern of discarded pixels (no sorting, no second pass); houses do the
 * same with `building-fade.ts`. How far a tree is gone is one number for all its thousands of corners: `treeGone` counts it here once
 * a frame for every near tree (`scatter-layer.ts`), only merged trees (quality `low`) still ask at every corner (`seeTreeShare`).
 *
 * - **a tree goes as a whole**: when its stem or crown reaches into the cone from the camera to one of the
 *   points to keep visible, or when it stands right in front of the camera, the crown keeps
 *   `SEE_THROUGH_KEEP` of its pixels. The stem is cut off level: a stump with its roots and the rings of the
 *   wood (`tree-stump.ts`) that still says what blocks the way. Its shadow draws in
 *   and never thins out: a thinned one lay on the ground like a net;
 * - **a boulder goes as a whole too** (`dissolveRock`): the same even screen over all of it, never a hole, because the
 *   models are hollow shells and a hole showed their inside;
 * - **a far-reaching branch** of a tree dissolves pixel by pixel inside the same cone, softly towards its edge;
 * - **what is low** (`SEE_LOW_M`: bushes, reeds, common stones) always stays as it is.
 */
import {
  MeshDepthMaterial,
  ShaderChunk,
  Vector3,
  Vector4,
  type BufferGeometry,
  type Material,
  type WebGLProgramParametersWithUniforms,
} from 'three';
import type { SharedUniform } from '../atmosphere/types';
import { PLANT_NEAR_PARS, dropFar, type PlantForm } from './plant-forms';
import { smoothingFactor } from '../smoothing';

/** Radius of the clear circle around the own character (m); it closes softly towards its edge. */
export const SEE_THROUGH_M = 9.5;
/** … around the target and the mobs that attack the character (m). */
export const SEE_OTHERS_M = 3.5;
/** The own character, then the target and attackers. */
export const SEE_POINTS = 5;
/** Height of the circle's centre above the feet (m). */
export const SEE_THROUGH_LIFT_M = 1;
/** Share of the pixels that stays, so the crown is still there. */
export const SEE_THROUGH_KEEP = 0.12;
/** Height of the stump of a merged tree, whose own size the shader does not know (m). */
export const SEE_STUMP_M = 0.7;
/** The game camera never goes farther than 40 m; a farther one looks at the land itself (m). */
const CAMERA_MAX_M = 46;
/** Rate (1/s) at which the circle of a new target opens and of a lost one closes. */
const OPEN_RATE = 9;

/** The tree as the test sees it: heights above its foot and how far it reaches sideways there (m). */
const TREE_REACH: ReadonlyArray<readonly [height: number, reach: number]> = [
  [0.8, 0.5],
  [2.8, 1.8],
  [5, 2.2],
];
/**
 * M4.17: a crown beside or behind the character whose boughs reach over it, seen from above: its outline (height and
 * reach, m) in a narrow cone of `BOUGH_CONE_M` around the figure, measured from the tips of the boughs.
 */
const BOUGHS: ReadonlyArray<readonly [height: number, reach: number]> = [
  [3.5, 2.6],
  [5.5, 3.2],
  [7.5, 2.8],
];
const BOUGH_CONE_M = 1.2;
/** Share of the pixels a boulder keeps when it gives way: it blocks the way, so it has to stay readable. */
export const SEE_ROCK_KEEP = 0.46;
/**
 * Nothing up to one and a half times the height of a figure ever gives way (decision of the owner, 24 December): it hides
 * too little to lose the way, and a bush or a stone that turned to a net looked broken (m).
 */
export const SEE_LOW_M = 2.7;
/** Height of a shipped stone as a share of its radius. */
const ROCK_HEIGHT = 1.35;
/** A figure reaches this far beside the point of its middle, and a boulder starts to give way that much earlier (m). */
const ROCK_ROOM_M: readonly [number, number] = [0.7, 1.2];
/** The middle of a boulder that covers a figure lies in front of it, seen from the camera (m past it, whole and gone). */
const ROCK_BEFORE_M: readonly [number, number] = [-0.3, 0.3];
/** In front of a point = nearer to the camera than it by this much, whole and beginning (m). */
const BEFORE_M: readonly [number, number] = [2.5, 1];

/** The way over which a tree goes: gone and whole at these places (m). */
interface Ramp {
  /** Nearer to the camera than the point to keep visible. */
  readonly before: readonly [gone: number, whole: number];
  /** Past the edge of the cone. */
  readonly cone: readonly [gone: number, whole: number];
  /** This near to the camera it goes, whatever it hides. */
  readonly near: readonly [gone: number, whole: number];
  /** A part this far behind its reach at the eye hides nothing: it stays, and so does its shadow. */
  readonly behind: readonly [gone: number, whole: number];
}
/** The crown and the stem on the picture. */
export const SEE_CROWN: Ramp = {
  before: [2.5, -1],
  cone: [-1, 1.5],
  near: [12, 16],
  behind: [0, 2],
};
/** Its shadow, which is much larger on the picture, needs longer: it begins sooner and ends later. */
export const SEE_SHADOW: Ramp = {
  before: [4, -2.5],
  cone: [-1.5, 3.5],
  near: [10.5, 18.5],
  behind: [-1.5, 2.8],
};
/**
 * Where nobody moves, both go over this short way: a tree at rest is whole or gone, seldom a net. `motion` (0–1, eased over `SETTLE_S`)
 * leads from here to the long ramps and back.
 */
export const SEE_REST: Ramp = {
  before: [2.5, 1],
  cone: [-1, 0],
  near: [12, 16],
  behind: [0, 2],
};
/** The shadow of a tree at rest is there or not: it goes between these shares of the tree. */
const REST_SHADOW: readonly [number, number] = [0.4, 0.6];
/** The ramps grow and settle over this time (s) … */
const SETTLE_S = 0.9;
/** … once the character or the camera goes faster than this (m/s). A longer way in one frame is a journey (m). */
const MOVING_MPS = 0.5;
const JOURNEY_M = 12;

/** One point to keep visible besides the own character. */
export interface SeePoint {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** Uniform `wSee`: the points (xyz) and the radius of their circle (w, 0 = off); 0 = the character. */
export interface SeeThrough extends SharedUniform<Vector4[]> {
  /** Whose circle it is, per point (0 = nobody). */
  readonly ids: number[];
  /** The camera of the player. */
  readonly eye: SharedUniform<Vector3>;
  /** Uniform `wSeeMotion`: 0 = character and camera are at rest, 1 = on the way (`SEE_REST`). */
  readonly motion: SharedUniform<number>;
  /** Where character and camera were when time last went on. */
  readonly last: { readonly focus: Vector3; readonly camera: Vector3; known: boolean };
}

export const createSeeThrough = (): SeeThrough => ({
  value: Array.from({ length: SEE_POINTS }, () => new Vector4(0, 0, 0, 0)),
  ids: Array.from({ length: SEE_POINTS }, () => 0),
  eye: { value: new Vector3() },
  motion: { value: 0 },
  last: { focus: new Vector3(), camera: new Vector3(), known: false },
});

function feelMotion(see: SeeThrough, camera: Vector3, focus: Vector3, dtS: number): void {
  if (dtS <= 0) return;
  const { last, motion } = see;
  const way = Math.max(last.focus.distanceTo(focus), last.camera.distanceTo(camera));
  if (!last.known || way > JOURNEY_M) motion.value = 0;
  else {
    const step = dtS / SETTLE_S;
    motion.value = Math.min(1, Math.max(0, motion.value + (way > MOVING_MPS * dtS ? step : -step)));
  }
  last.focus.copy(focus);
  last.camera.copy(camera);
  last.known = true;
}

const NOBODY: readonly SeePoint[] = [];

/** Once per frame: `focus` = the character's feet, `others` = target and attackers (their feet). */
export function lookThrough(
  see: SeeThrough,
  camera: Vector3,
  focus: Vector3,
  others: readonly SeePoint[] = NOBODY,
  dtS = 1,
): void {
  see.eye.value.copy(camera);
  feelMotion(see, camera, focus, dtS);
  const y = focus.y + SEE_THROUGH_LIFT_M;
  const d2 = (camera.x - focus.x) ** 2 + (camera.y - y) ** 2 + (camera.z - focus.z) ** 2;
  const on = d2 <= CAMERA_MAX_M * CAMERA_MAX_M;
  see.value[0]?.set(focus.x, y, focus.z, on ? SEE_THROUGH_M : 0);
  const open = smoothingFactor(dtS, OPEN_RATE);
  for (let i = 1; i < SEE_POINTS; i++) {
    const slot = see.value[i] as Vector4;
    const owner = on ? find(others, see.ids[i] as number) : null;
    if (owner) {
      slot.set(owner.x, owner.y + SEE_THROUGH_LIFT_M, owner.z, slot.w);
      slot.w += (SEE_OTHERS_M - slot.w) * open;
      continue;
    }
    slot.w = on ? slot.w * (1 - open) : 0;
    if (slot.w < 0.05) {
      slot.w = 0;
      see.ids[i] = 0;
    }
  }
  if (!on) return;
  for (const point of others) {
    if (see.ids.includes(point.id)) continue;
    const free = see.ids.indexOf(0, 1);
    if (free < 0) return;
    see.ids[free] = point.id;
    see.value[free]?.set(point.x, point.y + SEE_THROUGH_LIFT_M, point.z, SEE_OTHERS_M * open);
  }
}

function find(points: readonly SeePoint[], id: number): SeePoint | null {
  if (id === 0) return null;
  for (const point of points) if (point.id === id) return point;
  return null;
}

const smooth = (a: number, b: number, x: number) => {
  const k = Math.min(1, Math.max(0, (x - a) / Math.max(b - a, 1e-4)));
  return k * k * (3 - 2 * k);
};

/** The same without the slow ends: a tree that goes evenly has no step where half of it goes at once. */
const even = (a: number, b: number, x: number) => Math.min(1, Math.max(0, (x - a) / (b - a)));
type Ends = readonly [number, number];
/** From the short, soft way at rest to the long, even one on the move; the ends lie at `base` ± theirs. */
function span(ramp: Ends, rest: Ends, motion: number, x: number, sign = 1, base = 0): number {
  const from = base + sign * (rest[0] + (ramp[0] - rest[0]) * motion);
  const to = base + sign * (rest[1] + (ramp[1] - rest[1]) * motion);
  const k = even(from, to, x);
  const soft = k * k * (3 - 2 * k);
  return soft + (k - soft) * motion;
}

/** Where `point` lies on the line camera → target: metres along it, metres beside it, its length. */
function onAxis(camera: Vector3, target: Vector3, point: Vector3) {
  const axis = target.clone().sub(camera);
  const length = Math.max(axis.length(), 0.001);
  axis.divideScalar(length);
  const p = point.clone().sub(camera);
  const t = p.dot(axis);
  return { t, off: p.addScaledVector(axis, -t).length(), length };
}

/**
 * How much of a point the circle of radius `radiusM` takes away, 0–1 (the shader's formula, for tests):
 * inside the cone camera → character and in front of the character.
 */
export function seeThroughShare(
  camera: Vector3,
  target: Vector3,
  point: Vector3,
  radiusM = SEE_THROUGH_M,
): number {
  const { t, off, length } = onAxis(camera, target, point);
  const radius = (radiusM * Math.max(t, 0)) / length;
  return (
    (1 - smooth(radius * 0.6, radius, off)) *
    (1 - smooth(length - BEFORE_M[0], length - BEFORE_M[1], t))
  );
}

/** All parts of a tree lie this near to the point `TREE_MIDDLE_M` above its foot, and none reaches farther sideways (m). */
const PART_HEIGHTS = [...TREE_REACH, ...BOUGHS].map(([height]) => height);
const TREE_MIDDLE_M = (Math.min(...PART_HEIGHTS) + Math.max(...PART_HEIGHTS)) / 2;
const TREE_HALF_M = (Math.max(...PART_HEIGHTS) - Math.min(...PART_HEIGHTS)) / 2;
const WIDEST_M = Math.max(...[...TREE_REACH, ...BOUGHS].map(([, reach]) => reach));

/** What `treeGone` found: how far the tree is gone and how far its shadow is, 0–1. */
export interface TreeGone {
  crown: number;
  shadow: number;
}

/**
 * How far the tree with its foot at (x, y, z) is gone: the twin of `seeTreeShare`, for the near trees once a frame, so it makes no
 * objects. `points` = `SeeThrough.value`, `motion` 0 = at rest.
 */
export function treeGone(
  eye: Vector3,
  points: readonly Vector4[],
  motion: number,
  x: number,
  y: number,
  z: number,
  out: TreeGone,
): TreeGone {
  out.crown = 0;
  out.shadow = 0;
  const px = x - eye.x;
  const pz = z - eye.z;
  const flat = px * px + pz * pz;
  const middle = y + TREE_MIDDLE_M - eye.y;
  for (let i = 0; i < points.length; i++) {
    const point = points[i] as Vector4;
    if (point.w <= 0) continue;
    let ax = point.x - eye.x;
    let ay = point.y - eye.y;
    let az = point.z - eye.z;
    const length = Math.max(Math.sqrt(ax * ax + ay * ay + az * az), 0.001);
    ax /= length;
    ay /= length;
    az /= length;
    // Most trees of a wood hide nobody: they are done with one look at their middle, past the longest ramps.
    const way = px * ax + middle * ay + pz * az;
    if (way - TREE_HALF_M - WIDEST_M >= length - SEE_SHADOW.before[1]) continue;
    const far2 = flat + middle * middle;
    const wide =
      (Math.max(point.w, BOUGH_CONE_M) * Math.max(way + TREE_HALF_M, 0)) / length +
      WIDEST_M +
      SEE_SHADOW.cone[1] +
      TREE_HALF_M;
    const close = SEE_SHADOW.near[1] + TREE_HALF_M;
    if (far2 - way * way >= wide * wide && (i > 0 || far2 >= close * close)) continue;
    const open = Math.min(point.w / SEE_OTHERS_M, 1);
    const parts = TREE_REACH.length + BOUGHS.length;
    for (let k = 0; k < parts; k++) {
      const bough = k >= TREE_REACH.length;
      const [height, reach] = (bough ? BOUGHS[k - TREE_REACH.length] : TREE_REACH[k]) as readonly [
        number,
        number,
      ];
      const py = y + height - eye.y;
      const t = px * ax + py * ay + pz * az;
      // Past the longest ramp nothing is asked: most of the trees around stand behind the character.
      if (t - (bough ? reach : 0) >= length - SEE_SHADOW.before[1]) continue;
      const off = Math.sqrt((px - ax * t) ** 2 + (py - ay * t) ** 2 + (pz - az * t) ** 2);
      const cone = ((bough ? BOUGH_CONE_M : point.w) * Math.max(t, 0)) / length + reach;
      const away = !bough && i === 0 ? Math.sqrt(flat + py * py) : Infinity;
      if (off >= cone + SEE_SHADOW.cone[1] && away >= SEE_SHADOW.near[1]) continue;
      for (let r = 0; r < 2; r++) {
        const ramp = r === 0 ? SEE_CROWN : SEE_SHADOW;
        let share = open * (1 - span(ramp.cone, SEE_REST.cone, motion, off, 1, cone));
        if (bough) {
          share *= Math.min(1, Math.max(0, t));
          share *= 1 - span(ramp.before, SEE_REST.before, motion, t - reach, -1, length);
        } else {
          if (away < Infinity)
            share = Math.max(share, open * (1 - span(ramp.near, SEE_REST.near, motion, away)));
          share *= 1 - span(ramp.before, SEE_REST.before, motion, t, -1, length);
          share *= 1 - span(ramp.behind, SEE_REST.behind, motion, -reach - t);
        }
        if (r === 0) out.crown = Math.max(out.crown, share);
        else out.shadow = Math.max(out.shadow, share);
      }
    }
  }
  return out;
}

/** Size of the shadow a tree throws (the twin of `seeShadowSize`), 1 = whole, 0 = only its stump. */
export const shadowSize = (gone: TreeGone, motion: number): number => {
  const rest = smooth(REST_SHADOW[0], REST_SHADOW[1], gone.shadow);
  return 1 - (rest + (gone.shadow - rest) * motion);
};

/** The plain formula of `treeGone` for one point to keep visible, without its short cuts (for tests); `ramp` = crown or shadow. */
export function treeShare(
  camera: Vector3,
  target: Vector3,
  foot: Vector3,
  radiusM = SEE_THROUGH_M,
  ramp = SEE_CROWN,
  motion = 1,
): number {
  const open = Math.min(radiusM / SEE_OTHERS_M, 1);
  let share = 0;
  for (const [height, reach] of TREE_REACH) {
    const { t, off, length } = onAxis(camera, target, foot.clone().setY(foot.y + height));
    const radius = (radiusM * Math.max(t, 0)) / length + reach;
    const before = 1 - span(ramp.before, SEE_REST.before, motion, t, -1, length);
    const inCone = 1 - span(ramp.cone, SEE_REST.cone, motion, off, 1, radius);
    const near = 1 - span(ramp.near, SEE_REST.near, motion, Math.hypot(t, off));
    const ahead = 1 - span(ramp.behind, SEE_REST.behind, motion, -reach - t);
    share = Math.max(share, open * ahead * before * Math.max(inCone, near));
  }
  for (const [height, reach] of BOUGHS) {
    const { t, off, length } = onAxis(camera, target, foot.clone().setY(foot.y + height));
    const before = 1 - span(ramp.before, SEE_REST.before, motion, t - reach, -1, length);
    const cone = (BOUGH_CONE_M * Math.max(t, 0)) / length + reach;
    const over = 1 - span(ramp.cone, SEE_REST.cone, motion, off, 1, cone);
    share = Math.max(share, open * even(0, 1, t) * before * over);
  }
  return share;
}

/** How far a boulder of `radiusM` with its middle at `middle` is gone, 0–1 (the shader's formula, for tests). */
export function rockShare(
  camera: Vector3,
  target: Vector3,
  middle: Vector3,
  radiusM: number,
): number {
  const { t, off, length } = onAxis(camera, target, middle);
  return (
    (radiusM * ROCK_HEIGHT > SEE_LOW_M ? 1 : 0) *
    smooth(0, 1, t) *
    (1 - smooth(length + ROCK_BEFORE_M[0], length + ROCK_BEFORE_M[1], t)) *
    (1 - smooth(radiusM + ROCK_ROOM_M[0], radiusM + ROCK_ROOM_M[1], off))
  );
}

const f = (value: number) => value.toFixed(3);

const RAMPS = [SEE_CROWN, SEE_SHADOW] as const;
/** One end of a ramp for the crown and the shadow at once, `sign` = which way the shader counts. */
const both = (part: keyof Ramp, end: 0 | 1, sign = 1) =>
  `vec2( ${RAMPS.map((ramp) => f(sign * ramp[part][end])).join(', ')} )`;
/** `seeEven` over the ramp of `part` (GLSL): the ends on the move and at rest. */
const along = (part: keyof Ramp, x: string, sign = 1) =>
  `seeEven( ${both(part, 0, sign)}, ${both(part, 1, sign)}, ${f(sign * SEE_REST[part][0])}, ${f(sign * SEE_REST[part][1])}, ${x} )`;

/** How far a merged tree is gone, at every corner (the twin of `treeGone`). */
const SHARE_PARS = /* glsl */ `
uniform vec4 wSee[ ${SEE_POINTS} ];
uniform float wSeeMotion;
const vec2 SEE_REACH[ ${TREE_REACH.length} ] = vec2[ ${TREE_REACH.length} ]( ${TREE_REACH.map(([h, r]) => `vec2( ${f(h)}, ${f(r)} )`).join(', ')} );
const vec2 SEE_BOUGHS[ ${BOUGHS.length} ] = vec2[ ${BOUGHS.length} ]( ${BOUGHS.map(([h, r]) => `vec2( ${f(h)}, ${f(r)} )`).join(', ')} );
// From the short, soft way at rest (restA to restB) to the long, even one on the move.
vec2 seeEven( vec2 a, vec2 b, float restA, float restB, float x ) {
  vec2 from = mix( vec2( restA ), a, wSeeMotion );
  vec2 k = clamp( ( x - from ) / ( mix( vec2( restB ), b, wSeeMotion ) - from ), 0.0, 1.0 );
  return mix( k * k * ( 3.0 - 2.0 * k ), k, wSeeMotion );
}
// How far the tree is gone (x) and how far its shadow is (y).
vec2 seeTreeShare( vec3 foot, vec3 eye ) {
  vec2 share = vec2( 0.0 );
  for ( int i = 0; i < ${SEE_POINTS}; i ++ ) {
    if ( wSee[ i ].w <= 0.0 ) continue;
    vec3 seeAxis = wSee[ i ].xyz - eye;
    float seeLength = max( length( seeAxis ), 0.001 );
    seeAxis /= seeLength;
    // The circle of a new target opens softly.
    float open = min( wSee[ i ].w / ${f(SEE_OTHERS_M)}, 1.0 );
    for ( int k = 0; k < ${TREE_REACH.length}; k ++ ) {
      vec2 part = SEE_REACH[ k ];
      vec3 p = foot + vec3( 0.0, part.x, 0.0 ) - eye;
      float t = dot( p, seeAxis );
      vec2 before = 1.0 - ${along('before', 't - seeLength', -1)};
      // Behind the eye nothing is hidden: the shadow such a tree throws into the picture stays whole.
      before *= 1.0 - ${along('behind', '- t - part.y')};
      if ( before.y <= 0.0 ) continue;
      float reach = wSee[ i ].w * max( t, 0.0 ) / seeLength + part.y;
      vec2 gone = 1.0 - ${along('cone', 'length( p - seeAxis * t ) - reach')};
      if ( i == 0 ) gone = max( gone, 1.0 - ${along('near', 'length( p )')} );
      share = max( share, open * before * gone );
    }
    for ( int k = 0; k < ${BOUGHS.length}; k ++ ) {
      vec2 part = SEE_BOUGHS[ k ];
      vec3 p = foot + vec3( 0.0, part.x, 0.0 ) - eye;
      float t = dot( p, seeAxis );
      vec2 before = 1.0 - ${along('before', 't - part.y - seeLength', -1)};
      float cone = ${f(BOUGH_CONE_M)} * max( t, 0.0 ) / seeLength + part.y;
      vec2 over = 1.0 - ${along('cone', 'length( p - seeAxis * t ) - cone')};
      share = max( share, open * clamp( t, 0.0, 1.0 ) * before * over );
    }
  }
  return share;
}
// Size of the shadow a tree throws, 1 = whole, 0 = only its stump: every reason to have less of it is one more factor here.
float seeShadowSize( vec2 share ) {
  return 1.0 - mix( smoothstep( ${REST_SHADOW.map(f).join(', ')}, share.y ), share.y, wSeeMotion );
}`;

const LIGHT_PARS = /* glsl */ `
// Where a point of the tree is for the light: drawn in towards \`heart\`, the cut of the stem. (Towards the middle of the crown the last bit of
// shadow lay on the grass beside no tree.) What throws the shadow and what receives it move alike, so a crown keeps its own shades.
// \`stump\` = radius of the stem at the cut (m), −1 = not a stem: the stem sinks to the rim, not to the middle, or its lower part would end
// as a cone and the stump would lie in a shade of its own.
vec3 seeLightPlace( vec3 place, vec3 heart, float stump, float size ) {
  if ( stump < 0.0 ) return mix( heart, place, size );
  if ( place.y < heart.y + 0.01 ) return place;
  vec2 side = place.xz - heart.xz;
  side *= min( 1.0, stump / max( length( side ), 0.0001 ) );
  return mix( heart + vec3( side.x, 0.0, side.y ), place, size );
}
// \`stem\` = \`PlantForm.stem\`, \`cut\` = height of the cut (m).
float seeStump( float stem, float cut ) {
  return stem > 0.5 ? ( stem - 1.0 ) * cut : -1.0;
}`;
/**
 * What a plant is for the view through the crowns. Each has a program of its own, which asks and hands over only what it needs:
 * `leaves` and `stem` of a near tree (`NEAR_SEE_COLOR` tells them how far the tree is gone) and `merged` = the trees of `low`, stems and
 * crowns in one mesh that finds everything out by itself.
 */
export type SeePart = 'leaves' | 'stem' | 'merged';

/**
 * Handed from the corners to the points: `vSeeTree` = x how far the tree is gone (−1 = no tree), y height above its foot as a share of the
 * stump, z distance from its axis, w = 1 on its stem.
 */
const HANDED: Readonly<Record<SeePart, string>> = {
  leaves: `
flat varying float vSeeGone;
varying vec3 vSeeWorld;
// Above 0 where a circle may reach this leaf: only there the points are asked one by one.
varying float vSeeReach;`,
  stem: `
varying vec4 vSeeTree;`,
  merged: `
varying vec3 vSeeWorld;
varying vec4 vSeeTree;`,
};
/** Some corner of a leaf is nearer than this to every one of its points: its longest edge over √3 (in the space of `geometry`). */
export function leafReach(geometry: BufferGeometry): number {
  const at = geometry.getAttribute('position');
  const index = geometry.getIndex();
  const corner = (i: number, out: Vector3) =>
    out.fromBufferAttribute(at, index ? index.getX(i) : i);
  const [a, b, c] = [new Vector3(), new Vector3(), new Vector3()];
  let longest = 0;
  for (let i = 0; i + 2 < (index ? index.count : at.count); i += 3) {
    corner(i, a);
    corner(i + 1, b);
    corner(i + 2, c);
    longest = Math.max(longest, a.distanceTo(b), b.distanceTo(c), c.distanceTo(a));
  }
  return longest / Math.sqrt(3);
}
/** The wind bends a leaf a little (m). */
const LEAF_BEND_M = 0.1;

const REACH_PARS = /* glsl */ `
uniform vec4 wSee[ ${SEE_POINTS} ];
// Can a circle take a point away that is at most \`leaf\` metres from \`place\`?
float seeReach( vec3 place, float leaf ) {
  for ( int i = 0; i < ${SEE_POINTS}; i ++ ) {
    if ( wSee[ i ].w <= 0.0 ) continue;
    vec3 seeAxis = wSee[ i ].xyz - cameraPosition;
    float seeLength = max( length( seeAxis ), 0.001 );
    seeAxis /= seeLength;
    vec3 p = place - cameraPosition;
    float t = dot( p, seeAxis );
    if ( t < seeLength - ${f(BEFORE_M[1])} + leaf && length( p - seeAxis * t ) < wSee[ i ].w * max( t + leaf, 0.0 ) / seeLength + leaf ) return 1.0;
  }
  return 0.0;
}`;
const VERTEX_PARS: Readonly<Record<SeePart, string>> = {
  leaves: `${HANDED.leaves}
uniform float wSeeLeaf;${REACH_PARS}${LIGHT_PARS}`,
  stem: `${HANDED.stem}${LIGHT_PARS}`,
  merged: `${HANDED.merged}${SHARE_PARS}`,
};

/**
 * The colour of a near tree is a shade of grey, so one number of it is enough: the others say how far the tree is gone (y) and the size of
 * its shadow (z), counted once for the whole tree (`treeGone`, `scatter-layer.ts`). Vertex shader, instead of `color_vertex`.
 */
export const NEAR_SEE_COLOR = ShaderChunk.color_vertex.replace(
  'instanceColor.rgb',
  'instanceColor.r',
);

/** For the vertex shader of a near tree, after `mvPosition` is the world position: `seeFoot` = its foot, `seeCutM` = height of the stump (m). */
export const seeNearVertex = (part: 'leaves' | 'stem'): string =>
  part === 'leaves'
    ? /* glsl */ `
vSeeWorld = mvPosition.xyz;
vSeeGone = instanceColor.y;
vSeeReach = vSeeGone < 1.0 ? seeReach( mvPosition.xyz, wSeeLeaf * length( instanceMatrix[ 0 ].xyz ) + ${f(LEAF_BEND_M)} ) : 0.0;`
    : /* glsl */ `
vSeeTree = vec4( instanceColor.y, ( mvPosition.y - seeFoot.y ) / max( seeCutM, 0.001 ), distance( mvPosition.xz, seeFoot.xz ), 1.0 );`;

/**
 * For the vertex shader of merged trees, after `mvPosition` is the world position: `foot` = world point of the plant's
 * foot, `tree` = condition „is a tree“, `stem` = „this vertex belongs to its stem“, `cut` = height of the stump
 * (m). The stem has no lid at the cut: its upper end comes down to it instead.
 */
export const seeVertex = (
  foot: string,
  tree: string,
  stem: string,
  cut: string,
): string => /* glsl */ `
vSeeWorld = mvPosition.xyz;
vSeeTree = vec4( -1.0, 0.0, 0.0, 0.0 );
if ( ${tree} ) {
  float seeCut = max( ${cut}, 0.001 );
  vec2 seeGone = seeTreeShare( ${foot}, cameraPosition );
  vSeeTree = vec4( seeGone.x, ( mvPosition.y - ${foot}.y ) / seeCut, distance( mvPosition.xz, ${foot}.xz ), 0.0 );
  if ( ${stem} ) {
    vSeeTree.w = 1.0;
    if ( vSeeTree.y > 1.0 ) {
      mvPosition.y = mix( mvPosition.y, ${foot}.y + seeCut, smoothstep( 0.3, 0.7, vSeeTree.x ) );
      vSeeTree.y = ( mvPosition.y - ${foot}.y ) / seeCut;
      vSeeWorld = mvPosition.xyz;
    }
  }
}`;

/** The cut through the stem: pale wood, lit from above. */
const CUT_COLOR = /* glsl */ `#include <color_fragment>
if ( SEE_CUT ) {
  // Bark as long as the stem above still stands: a disc of pale wood through a whole trunk looked sawn.
  // Year rings, closer together outwards, and a few cracks from the heart.
  float seeRing = 0.5 + 0.5 * sin( vSeeTree.z * ( 58.0 + 40.0 * vSeeTree.z ) );
  vec3 seeWood = mix( vec3( 0.62, 0.43, 0.22 ), vec3( 0.4, 0.25, 0.115 ), 0.75 * seeRing * seeRing );
  diffuseColor.rgb = mix( diffuseColor.rgb, seeWood * mix( 0.72, 1.0, smoothstep( 0.0, 0.07, vSeeTree.z ) ), SEE_PALE );
}`;
const CUT_NORMAL = /* glsl */ `#include <normal_fragment_maps>
if ( SEE_CUT ) normal = normalize( mix( normal, ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz, SEE_PALE ) );`;

/** Which points of a leaf lie in a circle, one by one. */
const LEAF_SHARE = /* glsl */ `for ( int i = 0; i < ${SEE_POINTS}; i ++ ) {
    if ( wSee[ i ].w <= 0.0 ) continue;
    vec3 seeAxis = wSee[ i ].xyz - cameraPosition;
    float seeLength = max( length( seeAxis ), 0.001 );
    seeAxis /= seeLength;
    vec3 seePoint = vSeeWorld - cameraPosition;
    float seeT = dot( seePoint, seeAxis );
    float seeRadius = max( wSee[ i ].w * seeT / seeLength, 0.001 );
    seeShare = max( seeShare, ( 1.0 - smoothstep( seeRadius * 0.6, seeRadius, length( seePoint - seeAxis * seeT ) ) )
      * ( 1.0 - smoothstep( seeLength - ${f(BEFORE_M[0])}, seeLength - ${f(BEFORE_M[1])}, seeT ) ) );
  }`;
/** Interleaved gradient noise, as the dissolving houses. */
const DISSOLVE = /* glsl */ `if ( fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) ) < seeShare * seeKeep ) discard;`;
const LEAF_KEEP = f(1 - SEE_THROUGH_KEEP);
// A stem goes above the cut, completely; below it nothing of it does.
const STEM = /* glsl */ `seeShare = vSeeTree.y > 1.006 ? vSeeTree.x : 0.0;
    seeKeep = 1.01;`;

/**
 * The leaves lie in many layers over each other, so this is the dearest question of a frame: no point asks it for nothing (`seeReach`).
 */
const FRAGMENT: Readonly<Record<SeePart, string>> = {
  leaves: /* glsl */ `#include <clipping_planes_fragment>
if ( vSeeGone > 0.0 || vSeeReach > 0.0 ) {
  float seeShare = vSeeGone;
  float seeKeep = ${LEAF_KEEP};
  if ( vSeeReach > 0.0 ) ${LEAF_SHARE}
  ${DISSOLVE}
}`,
  stem: /* glsl */ `#include <clipping_planes_fragment>
{
    float seeShare;
    float seeKeep;
    ${STEM}
    ${DISSOLVE}
}`,
  // Bushes, reeds and stones (−1) are low and stay.
  merged: /* glsl */ `#include <clipping_planes_fragment>
if ( vSeeTree.x >= 0.0 ) {
  float seeShare = 0.0;
  float seeKeep = ${LEAF_KEEP};
  if ( vSeeTree.w < 0.5 ) {
    if ( vSeeTree.x < 1.0 ) ${LEAF_SHARE}
    seeShare = max( seeShare, vSeeTree.x );
  } else {
    ${STEM}
  }
  ${DISSOLVE}
}
// A merged low plant or stone whose near model is taking over (\`WIND_MERGED_PROJECT_VERTEX\`).
else ${dropFar('vSeeTree.y')}`,
};

/**
 * A boulder that covers a figure gives way as a whole (see the head of this file). The shipped stones are centred on
 * their origin with a radius of 1, so `placed` = matrix that places the stone gives its middle and its size.
 */
export function dissolveRock(
  shader: WebGLProgramParametersWithUniforms,
  see: SharedUniform<unknown>,
): void {
  shader.uniforms.wSee = see;
  shader.vertexShader = shader.vertexShader
    .replace(
      '#include <common>',
      /* glsl */ `#include <common>
uniform vec4 wSee[ ${SEE_POINTS} ];
flat varying float vRockGone;
float seeRockShare( mat4 placed ) {
  float size = length( placed[ 0 ].xyz );
  float share = 0.0;
  for ( int i = 0; i < ${SEE_POINTS}; i ++ ) {
    if ( wSee[ i ].w <= 0.0 ) continue;
    vec3 seeAxis = wSee[ i ].xyz - cameraPosition;
    float seeLength = max( length( seeAxis ), 0.001 );
    seeAxis /= seeLength;
    vec3 p = placed[ 3 ].xyz - cameraPosition;
    float t = dot( p, seeAxis );
    // The circle of a new target opens softly.
    share = max( share, min( wSee[ i ].w / ${f(SEE_OTHERS_M)}, 1.0 ) * smoothstep( 0.0, 1.0, t )
      * ( 1.0 - smoothstep( seeLength + ${f(ROCK_BEFORE_M[0])}, seeLength + ${f(ROCK_BEFORE_M[1])}, t ) )
      * ( 1.0 - smoothstep( size + ${f(ROCK_ROOM_M[0])}, size + ${f(ROCK_ROOM_M[1])}, length( p - seeAxis * t ) ) ) );
  }
  return length( placed[ 1 ].xyz ) * ${f(ROCK_HEIGHT)} > ${f(SEE_LOW_M)} ? share : 0.0;
}`,
    )
    .replace(
      '#include <project_vertex>',
      /* glsl */ `#include <project_vertex>
#ifdef USE_INSTANCING
  vRockGone = seeRockShare( modelMatrix * instanceMatrix );
#else
  vRockGone = seeRockShare( modelMatrix );
#endif`,
    );
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nflat varying float vRockGone;')
    .replace(
      '#include <clipping_planes_fragment>',
      /* glsl */ `#include <clipping_planes_fragment>
if ( vRockGone > 0.0 ) {
  // Interleaved gradient noise, as the trees; nobody looks at the inside of the hollow shell.
  float seeDither = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
  if ( ! gl_FrontFacing || seeDither < vRockGone * ${f(1 - SEE_ROCK_KEEP)} ) discard;
}`,
    );
}

/** The vertex shader has to write what it hands over itself (`seeNearVertex`, `seeVertex`). */
export function dissolveInFront(
  shader: WebGLProgramParametersWithUniforms,
  see: SeeThrough,
  part: SeePart,
): void {
  shader.uniforms.wSee = see;
  shader.uniforms.wSeeMotion = see.motion;
  shader.vertexShader = shader.vertexShader.replace(
    '#include <common>',
    `#include <common>${VERTEX_PARS[part]}`,
  );
  shader.fragmentShader = shader.fragmentShader
    .replace(
      '#include <common>',
      `#include <common>${HANDED[part]}\nuniform vec4 wSee[ ${SEE_POINTS} ];`,
    )
    .replace('#include <clipping_planes_fragment>', FRAGMENT[part]);
  if (part === 'leaves') return;
  // The stump and its rings.
  shader.fragmentShader = shader.fragmentShader
    .replace(
      '#include <common>',
      `#include <common>\n#define SEE_PALE smoothstep( 0.55, 1.0, vSeeTree.x )\n#define SEE_CUT ( vSeeTree.w > 0.5 && vSeeTree.x > 0.55 && abs( vSeeTree.y - 0.9955 ) < 0.0105 )`,
    )
    .replace('#include <color_fragment>', CUT_COLOR)
    .replace('#include <normal_fragment_maps>', CUT_NORMAL);
}

/** No tree is higher than this (m). */
const TREE_TOP_M = 24;

/**
 * After `seeNearVertex`: a tree of the near set takes its shade where its drawn-in shadow is (`seeLightPlace`). While it takes the place of its far
 * form the shadow grows out of its foot, and the tree looks for its shade in there too: so it has its own shades from the first point on.
 */
export const SEE_SHADOWMAP_VERTEX = /* glsl */ `
#if defined( USE_SHADOWMAP ) && defined( USE_INSTANCING )
  vec3 seeDrawn = worldPosition.xyz;
  float seeSize = instanceColor.z;
  if ( seeSize < 1.0 ) {
    vec3 seeHeart = ( instanceMatrix * vec4( wSeeFoot + wSeeCut, 1.0 ) ).xyz;
    worldPosition.xyz = seeLightPlace( seeDrawn, seeHeart, seeStump( wSeeStem, seeCutM ), seeSize );
    // The lid asks from above what is left of its own tree: in the shade of that it was dark to the end and then bright in one frame.
    if ( wSeeStem > 0.5 && abs( seeDrawn.y - seeHeart.y ) < 0.01 ) worldPosition.y += ${f(TREE_TOP_M)} * seeSize;
  }
  if ( vPlantNear < 1.0 ) worldPosition.xyz = mix( seeFoot, worldPosition.xyz, vPlantNear );
#endif
#include <shadowmap_vertex>
#if defined( USE_SHADOWMAP ) && defined( USE_INSTANCING )
  worldPosition.xyz = seeDrawn;
#endif`;

const shadows = new WeakMap<Material, MeshDepthMaterial>();

/**
 * Depth material of a tree for the shadow map (`customDepthMaterial`), one per drawn `material`: the shadow of a tree that gives way
 * draws in, the one of the stump stays. Never a pattern, it lay on the ground like a net. `foot` and `cut` = foot of the stem and the way
 * up to the cut in the space of the geometry; a stone never gives way. `form`: the shadow grows out of the foot
 * while the near form takes the place of the far one, which throws none. The size of the shadow is counted from the eye of the player
 * (`NEAR_SEE_COLOR`): here `cameraPosition` is the sun.
 */
export function treeShadowMaterial(
  material: Material,
  foot: Vector3,
  cut: Vector3,
  form: PlantForm,
): MeshDepthMaterial {
  const cached = shadows.get(material);
  if (cached) return cached;
  const depth = new MeshDepthMaterial({ name: 'tree-shadow' });
  depth.customProgramCacheKey = () => 'tree-shadow';
  depth.onBeforeCompile = (shader) => {
    shader.uniforms.wSeeFoot = { value: foot };
    shader.uniforms.wSeeCut = { value: cut };
    shader.uniforms.wSeeStem = { value: form.stem };
    shader.uniforms.wNearAt = form.circles.at;
    shader.uniforms.wNearReach = form.circles.reach;
    shader.uniforms.wPlantAt = { value: form.at };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>\nuniform vec3 wSeeFoot;\nuniform vec3 wSeeCut;\nuniform float wSeeStem;\nuniform vec3 wPlantAt;${LIGHT_PARS}${PLANT_NEAR_PARS}`,
      )
      .replace(
        '#include <project_vertex>',
        `#ifdef USE_INSTANCING
  vec3 seeFoot = ( instanceMatrix * vec4( wSeeFoot, 1.0 ) ).xyz;
  float seeSize = wSeeStem < - 0.5 ? 1.0 : instanceColor.z;
  vec4 mvPosition = instanceMatrix * vec4( transformed, 1.0 );
  vec3 seeHeart = ( instanceMatrix * vec4( wSeeFoot + wSeeCut, 1.0 ) ).xyz;
  if ( seeSize < 1.0 ) mvPosition.xyz = seeLightPlace( mvPosition.xyz, seeHeart, seeStump( wSeeStem, seeHeart.y - seeFoot.y ), seeSize );
  mvPosition.xyz = mix( seeFoot, mvPosition.xyz, plantNear( ( instanceMatrix * vec4( wPlantAt, 1.0 ) ).xz, 0.0 ) );
  mvPosition = modelViewMatrix * mvPosition;
  gl_Position = projectionMatrix * mvPosition;
#else
#include <project_vertex>
#endif`,
      );
  };
  shadows.set(material, depth);
  return depth;
}
