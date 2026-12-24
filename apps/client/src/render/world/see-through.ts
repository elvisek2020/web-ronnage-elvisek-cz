/**
 * M6.3 (docs/milestones/M6.3.md §17.4, §17.5): nobody loses the own character, the target or an attacker
 * under a tree. Three rules, all only a pattern of discarded pixels (no sorting, no second pass, no state
 * per tree); houses do the same with `building-fade.ts`:
 *
 * - **a tree goes as a whole**: when its stem or crown reaches into the cone from the camera to one of the
 *   points to keep visible, or when it stands right in front of the camera, the crown keeps
 *   `SEE_THROUGH_KEEP` of its pixels. The stem is cut off level: a stump with its roots and the rings of the
 *   wood (`tree-stump.ts`) that still says what blocks the way. Its shadow goes with it (M4.17: whole or
 *   not at all, a thinned one lay on the ground like a net);
 * - **a boulder goes as a whole too** (`dissolveRock`): the same even screen over all of it, never a hole, because the
 *   models are hollow shells and a hole showed their inside;
 * - **a far-reaching branch** of a tree dissolves pixel by pixel inside the same cone, softly towards its edge;
 * - **what is low** (`SEE_LOW_M`: bushes, reeds, common stones) always stays as it is.
 */
import {
  MeshDepthMaterial,
  Vector3,
  Vector4,
  type Material,
  type WebGLProgramParametersWithUniforms,
} from 'three';
import type { SharedUniform } from '../atmosphere/types';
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
/** A tree gone by more than this share throws no shadow. */
export const SEE_SHADOW = 0.5;
/** Height of the stump of a merged tree, whose own size the shader does not know (m). */
export const SEE_STUMP_M = 0.7;
/** A tree this near to the camera fades, whatever it hides (m, whole and gone). */
export const SEE_NEAR_CAMERA_M: readonly [number, number] = [12, 16];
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

/** A part of a tree this far behind its reach at the eye hides nothing: it stays, and so does its shadow (m). */
const BEHIND_M = 2;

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
  /** The camera of the player; the shadow pass has another one. */
  readonly eye: SharedUniform<Vector3>;
}

export const createSeeThrough = (): SeeThrough => ({
  value: Array.from({ length: SEE_POINTS }, () => new Vector4(0, 0, 0, 0)),
  ids: Array.from({ length: SEE_POINTS }, () => 0),
  eye: { value: new Vector3() },
});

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

/** How far a tree with its foot at `foot` is gone, 0–1 (the shader's formula, for tests). */
export function treeShare(
  camera: Vector3,
  target: Vector3,
  foot: Vector3,
  radiusM = SEE_THROUGH_M,
): number {
  let share = 0;
  for (const [height, reach] of TREE_REACH) {
    const { t, off, length } = onAxis(camera, target, foot.clone().setY(foot.y + height));
    const radius = (radiusM * Math.max(t, 0)) / length + reach;
    const before = 1 - smooth(length - BEFORE_M[0], length - BEFORE_M[1], t);
    const inCone = 1 - smooth(radius - 1, radius, off);
    const near = 1 - smooth(...SEE_NEAR_CAMERA_M, Math.hypot(t, off));
    const ahead = smooth(-reach - BEHIND_M, -reach, t);
    share = Math.max(share, ahead * before * Math.max(inCone, near));
  }
  for (const [height, reach] of BOUGHS) {
    const { t, off, length } = onAxis(camera, target, foot.clone().setY(foot.y + height));
    const before = 1 - smooth(length - BEFORE_M[0], length - BEFORE_M[1], t - reach);
    const cone = (BOUGH_CONE_M * Math.max(t, 0)) / length + reach;
    share = Math.max(share, smooth(0, 1, t) * before * (1 - smooth(cone - 1, cone, off)));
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

const SHARE_PARS = /* glsl */ `
uniform vec4 wSee[ ${SEE_POINTS} ];
const vec2 SEE_REACH[ ${TREE_REACH.length} ] = vec2[ ${TREE_REACH.length} ]( ${TREE_REACH.map(([h, r]) => `vec2( ${f(h)}, ${f(r)} )`).join(', ')} );
const vec2 SEE_BOUGHS[ ${BOUGHS.length} ] = vec2[ ${BOUGHS.length} ]( ${BOUGHS.map(([h, r]) => `vec2( ${f(h)}, ${f(r)} )`).join(', ')} );
float seeTreeShare( vec3 foot, vec3 eye ) {
  float share = 0.0;
  for ( int i = 0; i < ${SEE_POINTS}; i ++ ) {
    if ( wSee[ i ].w <= 0.0 ) continue;
    vec3 seeAxis = wSee[ i ].xyz - eye;
    float seeLength = max( length( seeAxis ), 0.001 );
    seeAxis /= seeLength;
    for ( int k = 0; k < ${TREE_REACH.length}; k ++ ) {
      vec2 part = SEE_REACH[ k ];
      vec3 p = foot + vec3( 0.0, part.x, 0.0 ) - eye;
      float t = dot( p, seeAxis );
      float before = 1.0 - smoothstep( seeLength - ${f(BEFORE_M[0])}, seeLength - ${f(BEFORE_M[1])}, t );
      // Behind the eye nothing is hidden: the shadow such a tree throws into the picture stays whole.
      before *= smoothstep( - part.y - ${f(BEHIND_M)}, - part.y, t );
      if ( before <= 0.0 ) continue;
      float reach = wSee[ i ].w * max( t, 0.0 ) / seeLength + part.y;
      float inCone = 1.0 - smoothstep( reach - 1.0, reach, length( p - seeAxis * t ) );
      float near = i == 0 ? 1.0 - smoothstep( ${f(SEE_NEAR_CAMERA_M[0])}, ${f(SEE_NEAR_CAMERA_M[1])}, length( p ) ) : 0.0;
      share = max( share, before * max( inCone, near ) );
    }
    for ( int k = 0; k < ${BOUGHS.length}; k ++ ) {
      vec2 part = SEE_BOUGHS[ k ];
      vec3 p = foot + vec3( 0.0, part.x, 0.0 ) - eye;
      float t = dot( p, seeAxis );
      float before = 1.0 - smoothstep( seeLength - ${f(BEFORE_M[0])}, seeLength - ${f(BEFORE_M[1])}, t - part.y );
      float cone = ${f(BOUGH_CONE_M)} * max( t, 0.0 ) / seeLength + part.y;
      share = max( share, smoothstep( 0.0, 1.0, t ) * before * ( 1.0 - smoothstep( cone - 1.0, cone, length( p - seeAxis * t ) ) ) );
    }
  }
  return share;
}`;
const VERTEX_PARS = /* glsl */ `#include <common>
varying vec3 vSeeWorld;
// x = how far the tree is gone (−1 = no tree), y = height above its foot as a share of the stump, z = distance
// from its axis, w = 1 on its stem.
varying vec4 vSeeTree;${SHARE_PARS}`;

/**
 * For the vertex shader, after `mvPosition` is the world position: `foot` = world point of the plant's
 * foot, `tree` = condition „is a tree“, `stem` = „this vertex belongs to its stem“, `cut` = height of the stump
 * (m). `sinks` = the stem has no lid at the cut (merged trees): its upper end comes down to it instead.
 */
export const seeVertex = (
  foot: string,
  tree: string,
  stem: string,
  cut: string,
  sinks = false,
): string => /* glsl */ `
vSeeWorld = mvPosition.xyz;
vSeeTree = vec4( -1.0, 0.0, 0.0, 0.0 );
if ( ${tree} ) {
  float seeCut = max( ${cut}, 0.001 );
  vSeeTree = vec4( seeTreeShare( ${foot}, cameraPosition ), ( mvPosition.y - ${foot}.y ) / seeCut, distance( mvPosition.xz, ${foot}.xz ), 0.0 );
  if ( ${stem} ) {
    vSeeTree.w = 1.0;${
      sinks
        ? `
    if ( vSeeTree.y > 1.0 ) {
      mvPosition.y = mix( mvPosition.y, ${foot}.y + seeCut, smoothstep( 0.3, 0.7, vSeeTree.x ) );
      vSeeTree.y = ( mvPosition.y - ${foot}.y ) / seeCut;
      vSeeWorld = mvPosition.xyz;
    }`
        : ''
    }
  }
}`;

/** The cut through the stem: pale wood, lit from above. */
const CUT_COLOR = /* glsl */ `#include <color_fragment>
if ( SEE_CUT ) {
  // Year rings, closer together outwards, and a few cracks from the heart.
  float seeRing = 0.5 + 0.5 * sin( vSeeTree.z * ( 58.0 + 40.0 * vSeeTree.z ) );
  diffuseColor.rgb = mix( vec3( 0.62, 0.43, 0.22 ), vec3( 0.4, 0.25, 0.115 ), 0.75 * seeRing * seeRing );
  diffuseColor.rgb *= mix( 0.72, 1.0, smoothstep( 0.0, 0.07, vSeeTree.z ) );
}`;
const CUT_NORMAL = /* glsl */ `#include <normal_fragment_maps>
if ( SEE_CUT ) normal = normalize( ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz );`;

const FRAGMENT = /* glsl */ `#include <clipping_planes_fragment>
// Only trees: bushes, reeds and stones are low and stay.
if ( vSeeTree.x >= 0.0 ) {
  float seeShare = 0.0;
  for ( int i = 0; i < ${SEE_POINTS}; i ++ ) {
    if ( wSee[ i ].w <= 0.0 ) continue;
    vec3 seeAxis = wSee[ i ].xyz - cameraPosition;
    float seeLength = max( length( seeAxis ), 0.001 );
    seeAxis /= seeLength;
    vec3 seePoint = vSeeWorld - cameraPosition;
    float seeT = dot( seePoint, seeAxis );
    float seeRadius = max( wSee[ i ].w * seeT / seeLength, 0.001 );
    seeShare = max( seeShare, ( 1.0 - smoothstep( seeRadius * 0.6, seeRadius, length( seePoint - seeAxis * seeT ) ) )
      * ( 1.0 - smoothstep( seeLength - ${f(BEFORE_M[0])}, seeLength - ${f(BEFORE_M[1])}, seeT ) ) );
  }
  float seeKeep = ${f(1 - SEE_THROUGH_KEEP)};
  // A stem goes above the cut, completely; below it nothing of it does.
  if ( vSeeTree.w < 0.5 ) seeShare = max( seeShare, vSeeTree.x );
  else {
    seeShare = vSeeTree.y > 1.006 ? vSeeTree.x : 0.0;
    seeKeep = 1.01;
  }
  // Interleaved gradient noise, as the dissolving houses.
  float seeDither = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
  if ( seeDither < seeShare * seeKeep ) discard;
}`;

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

/** The vertex shader has to write the varyings itself (`seeVertex`). */
export function dissolveInFront(
  shader: WebGLProgramParametersWithUniforms,
  see: SharedUniform<unknown>,
): void {
  shader.uniforms.wSee = see;
  shader.vertexShader = shader.vertexShader.replace('#include <common>', VERTEX_PARS);
  shader.fragmentShader = shader.fragmentShader
    .replace(
      '#include <common>',
      `#include <common>\nvarying vec3 vSeeWorld;\nvarying vec4 vSeeTree;\nuniform vec4 wSee[ ${SEE_POINTS} ];\n#define SEE_CUT ( vSeeTree.w > 0.5 && vSeeTree.x > 0.4 && vSeeTree.y > 0.985 )`,
    )
    .replace('#include <clipping_planes_fragment>', FRAGMENT)
    .replace('#include <color_fragment>', CUT_COLOR)
    .replace('#include <normal_fragment_maps>', CUT_NORMAL);
}

const shadows = new WeakMap<Material, MeshDepthMaterial>();

/** The whole tree has one share, so its shadow is there or not. */
const SHADOW_FRAGMENT = /* glsl */ `#include <clipping_planes_fragment>
if ( vSeeShade > ${f(SEE_SHADOW)} ) discard;`;

/**
 * Depth material of a tree for the shadow map (`customDepthMaterial`), one per drawn `material`: the shadow
 * goes with the tree that gives way; the stump keeps its own. `foot` and `cut` = foot of the stem and
 * the way up to the cut in the space of the geometry, `stem` = this mesh is the stem.
 */
export function treeShadowMaterial(
  material: Material,
  see: SeeThrough,
  foot: Vector3,
  cut: Vector3,
  stem: boolean,
): MeshDepthMaterial {
  const cached = shadows.get(material);
  if (cached) return cached;
  const depth = new MeshDepthMaterial({ name: 'tree-shadow' });
  depth.customProgramCacheKey = () => 'tree-shadow';
  depth.onBeforeCompile = (shader) => {
    shader.uniforms.wSee = see;
    shader.uniforms.wSeeEye = see.eye;
    shader.uniforms.wSeeFoot = { value: foot };
    shader.uniforms.wSeeCut = { value: cut };
    shader.uniforms.wSeeStem = { value: stem ? 1 : 0 };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>\nvarying float vSeeShade;\nuniform vec3 wSeeEye;\nuniform vec3 wSeeFoot;\nuniform vec3 wSeeCut;\nuniform float wSeeStem;${SHARE_PARS}`,
      )
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
vSeeShade = 0.0;
#ifdef USE_INSTANCING
  vec3 seeFoot = ( instanceMatrix * vec4( wSeeFoot, 1.0 ) ).xyz;
  float seeCut = ( instanceMatrix * vec4( wSeeCut, 0.0 ) ).y;
  if ( wSeeStem < 0.5 || ( instanceMatrix * vec4( transformed, 1.0 ) ).y > seeFoot.y + seeCut )
    vSeeShade = seeTreeShare( seeFoot, wSeeEye );
#endif`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vSeeShade;')
      .replace('#include <clipping_planes_fragment>', SHADOW_FRAGMENT);
  };
  shadows.set(material, depth);
  return depth;
}
