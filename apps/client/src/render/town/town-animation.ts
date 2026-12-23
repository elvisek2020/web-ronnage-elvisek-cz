/**
 * M6.3 (docs/milestones/M6.3.md §6.1, §10.2): one vertex-shader animation for everything that moves in
 * the town: boats, banners, clothes, swinging signs, mill sails, the lighthouse beam. FIXED CONTRACT of
 * step C0, owner W3; W4 uses it for the small props.
 *
 * `registerTownAnimation(material, uniforms)` patches a material once; geometries say per vertex what
 * moves (`addTownMotion`), so moving and still parts merge into one draw call:
 *
 * | kind    | movement                                             | `amount`      | `axis`             |
 * | ------- | ---------------------------------------------------- | ------------- | ------------------ |
 * | `none`  | still                                                | –             | –                  |
 * | `bob`   | up and down plus a small roll about `axis` in `pivot` | metres        | roll axis (keel)   |
 * | `wave`  | ripple along `axis` (cloth); 0 at the seam            | metres        | normal of the cloth |
 * | `swing` | pendulum about `axis` through `pivot`                 | radians       | hinge              |
 * | `spin`  | steady turn about `axis` through `pivot`              | –             | shaft              |
 *
 * `speed` is rad/s, `phase` radians. Wind (`uWind.y`) makes `wave` and `swing` stronger. Positions,
 * pivots and axes are in the geometry's own space (world space for merged sectors, model space for
 * instanced meshes). A geometry without the attributes must not use a patched material.
 */
import { Float32BufferAttribute, type BufferGeometry, type Material } from 'three';
import type { AtmosphereUniforms } from '../atmosphere';

export const TOWN_MOTION_KINDS = { none: 0, bob: 1, wave: 2, swing: 3, spin: 4 } as const;
export type TownMotionKind = keyof typeof TOWN_MOTION_KINDS;

export interface TownMotion {
  readonly kind: TownMotionKind;
  readonly phase?: number;
  readonly speed?: number;
  /** One value, or per vertex (e.g. 0 at the pole of a banner and 0.25 at its tip). */
  readonly amount?: number | ((x: number, y: number, z: number) => number);
  readonly pivot?: readonly [number, number, number];
  /** Unit vector. */
  readonly axis?: readonly [number, number, number];
}

const STILL: TownMotion = { kind: 'none' };

/**
 * Writes the motion attributes (`townMotion` = kind, phase, amount, speed; `townPivot`; `townAxis`)
 * for every vertex. Call it on EVERY part before merging parts into one geometry (`none` for still
 * ones), otherwise the attributes do not match.
 */
export function addTownMotion(geometry: BufferGeometry, motion: TownMotion = STILL): void {
  const position = geometry.getAttribute('position');
  const count = position.count;
  const values = new Float32Array(count * 4);
  const pivots = new Float32Array(count * 3);
  const axes = new Float32Array(count * 3);
  const { kind, phase = 0, speed = 1, amount = 0, pivot = [0, 0, 0], axis = [0, 1, 0] } = motion;
  for (let i = 0; i < count; i++) {
    values[i * 4] = TOWN_MOTION_KINDS[kind];
    values[i * 4 + 1] = phase;
    values[i * 4 + 2] =
      typeof amount === 'number'
        ? amount
        : amount(position.getX(i), position.getY(i), position.getZ(i));
    values[i * 4 + 3] = speed;
    pivots.set(pivot, i * 3);
    axes.set(axis, i * 3);
  }
  geometry.setAttribute('townMotion', new Float32BufferAttribute(values, 4));
  geometry.setAttribute('townPivot', new Float32BufferAttribute(pivots, 3));
  geometry.setAttribute('townAxis', new Float32BufferAttribute(axes, 3));
}

const DECLARATIONS = /* glsl */ `
attribute vec4 townMotion;
attribute vec3 townPivot;
attribute vec3 townAxis;
uniform float townTime;
uniform vec3 townWind;
vec3 townRotate( vec3 v, vec3 axis, float angle ) {
  float c = cos( angle );
  float s = sin( angle );
  return v * c + cross( axis, v ) * s + axis * dot( axis, v ) * ( 1.0 - c );
}
float townAngle() {
  float t = townTime * townMotion.w + townMotion.y;
  if ( townMotion.x > 3.5 ) return mod( t, 6.2831853 );
  if ( townMotion.x > 2.5 ) return townMotion.z * sin( t ) * ( 0.35 + townWind.y );
  if ( townMotion.x > 0.5 && townMotion.x < 1.5 ) return 0.12 * townMotion.z * sin( t * 0.7 + 1.3 );
  return 0.0;
}`;

/** After `#include <beginnormal_vertex>`: turns the normal with the part. */
const NORMAL = /* glsl */ `
float townTurn = townAngle();
if ( townTurn != 0.0 ) objectNormal = townRotate( objectNormal, townAxis, townTurn );`;

/** After `#include <begin_vertex>` (`townTurn` again: unlit materials have no normal chunk). */
const POSITION = /* glsl */ `
if ( townMotion.x > 0.5 ) {
  float townTurnP = townAngle();
  if ( townTurnP != 0.0 ) transformed = townPivot + townRotate( transformed - townPivot, townAxis, townTurnP );
  float townT = townTime * townMotion.w + townMotion.y;
  if ( townMotion.x < 1.5 ) transformed.y += townMotion.z * sin( townT );
  else if ( townMotion.x < 2.5 )
    transformed += townAxis * townMotion.z * ( 0.3 + townWind.y ) * sin( townT - distance( position, townPivot ) * 2.2 );
}`;

const patched = new WeakSet<Material>();

/**
 * Patches `material` (keeps its own `onBeforeCompile`) so it plays the motion attributes with the
 * atmosphere's time and wind. Idempotent; returns the same material. Call it before the first render.
 */
export function registerTownAnimation<T extends Material>(
  material: T,
  uniforms: Pick<AtmosphereUniforms, 'uTime' | 'uWind'>,
): T {
  if (patched.has(material)) return material;
  patched.add(material);
  const previous = material.onBeforeCompile.bind(material);
  const previousKey = material.customProgramCacheKey.bind(material);
  material.onBeforeCompile = (shader, renderer) => {
    previous(shader, renderer);
    shader.uniforms.townTime = uniforms.uTime;
    shader.uniforms.townWind = uniforms.uWind;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${DECLARATIONS}`)
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>\n${NORMAL}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${POSITION}`);
  };
  material.customProgramCacheKey = () => `${previousKey()}|town-animation`;
  return material;
}
