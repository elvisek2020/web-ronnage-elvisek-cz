/**
 * M6.3 (docs/modules/client-town.md): the water of the fountain: a dark pool that mirrors the sky of the hour
 * in two sets of ripples, foam where the four jets fall, the warm streaks of the lamps around it at night.
 * One mesh, one draw call; a Lambert material, so shadows, fog and night are the scene's own. Hidden from
 * afar, where the bottom of the basin (`stone-dressing.ts`) stands for it.
 */
import {
  BufferGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Mesh,
  MeshLambertMaterial,
  Vector4,
  type Vector3,
} from 'three';
import type { MapProp } from '@ronnage/content-schema';
import type { AtmosphereUniforms } from '../atmosphere';
import { propSize } from '../props';
import { FOUNTAIN_WATER_M, FOUNTAIN_WATER_SHARE } from './stone-dressing';

/** The jets leave the rock and fall at these shares of the basin radius. */
export const JET_FROM = 0.3;
export const JET_TO = 0.6;
/** Height of the spouts and of the top of the arc above the foot of the fountain (m). */
const JET_Y = 0.98;
const JET_RISE_M = 0.34;
/** Lamps farther than this do not reach the water (m); at most `LAMPS` of them do. */
const LAMP_REACH_M = 14;
const LAMPS = 4;
/** Beyond this the pool is not drawn (m). */
export const FOUNTAIN_VIEW_M = 90;

const RINGS = 5;
const SEGMENTS = 28;
const JET_STEPS = 9;

/** Pool and jets around (0, 0, 0) = the foot of the fountain. `aJet`: 0 = pool, else 1 + share of the way. */
export function fountainWaterGeometry(radius: number): BufferGeometry {
  const position: number[] = [];
  const normal: number[] = [];
  const jet: number[] = [];
  const across: number[] = [];
  const index: number[] = [];
  const add = (
    x: number,
    y: number,
    z: number,
    n: readonly number[],
    way: number,
    side = 0,
  ): number => {
    across.push(side);
    position.push(x, y, z);
    normal.push(n[0] ?? 0, n[1] ?? 1, n[2] ?? 0);
    jet.push(way);
    return position.length / 3 - 1;
  };
  const up = [0, 1, 0] as const;
  const pool = radius * FOUNTAIN_WATER_SHARE + 0.02;
  const centre = add(0, FOUNTAIN_WATER_M, 0, up, 0);
  for (let k = 1; k <= RINGS; k++) {
    for (let i = 0; i < SEGMENTS; i++) {
      const a = (i / SEGMENTS) * Math.PI * 2;
      const r = (k / RINGS) * pool;
      add(Math.sin(a) * r, FOUNTAIN_WATER_M, Math.cos(a) * r, up, 0);
    }
  }
  const at = (k: number, i: number) =>
    k === 0 ? centre : centre + 1 + (k - 1) * SEGMENTS + (i % SEGMENTS);
  for (let k = 0; k < RINGS; k++) {
    for (let i = 0; i < SEGMENTS; i++) {
      if (k > 0) index.push(at(k, i), at(k + 1, i), at(k, i + 1));
      index.push(at(k, i + 1), at(k + 1, i), at(k + 1, i + 1));
    }
  }
  // A jet is two crossed ribbons along a falling arc that spread a little.
  for (let j = 0; j < 4; j++) {
    const a = Math.PI / 4 + (j * Math.PI) / 2;
    const [dx, dz] = [Math.sin(a), Math.cos(a)];
    for (const flat of [true, false]) {
      for (let s = 0; s <= JET_STEPS; s++) {
        const t = s / JET_STEPS;
        const r = radius * (JET_FROM + (JET_TO - JET_FROM) * t);
        const y =
          JET_Y +
          4 * JET_RISE_M * t * (0.55 - t) -
          (JET_Y - 0.55 * JET_RISE_M - FOUNTAIN_WATER_M) * t ** 3;
        const half = 0.02 + 0.022 * t;
        for (const side of [-1, 1]) {
          const [ox, oy, oz] = flat
            ? [dz * side * half, 0, -dx * side * half]
            : [0, side * half, 0];
          add(dx * r + ox, Math.max(y, FOUNTAIN_WATER_M) + oy, dz * r + oz, up, 1 + t, side);
        }
      }
      const first = position.length / 3 - (JET_STEPS + 1) * 2;
      for (let s = 0; s < JET_STEPS; s++) {
        const k = first + s * 2;
        index.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
      }
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new Float32BufferAttribute(normal, 3));
  geometry.setAttribute('aJet', new Float32BufferAttribute(jet, 1));
  geometry.setAttribute('aSide', new Float32BufferAttribute(across, 1));
  geometry.setIndex(index);
  return geometry;
}

const f = (value: number) => value.toFixed(3);

const FRAGMENT_COLOR = /* glsl */ `#include <color_fragment>
vec3 poolP = vPoolWorld - uPool.xyz;
float poolSky = clamp( 1.0 - 0.82 * uNight, 0.0, 1.0 );
vec3 poolN = vec3( 0.0, 1.0, 0.0 );
vec3 poolShine = vec3( 0.0 );
if ( vJet < 0.5 ) {
  // Two sets of ripples: rings running out from the four falls, a slow swell across.
  vec2 slope = vec2( 0.0 );
  float foam = 0.0;
  for ( int j = 0; j < 4; j ++ ) {
    float a = 0.785398 + float( j ) * 1.570796;
    vec2 o = poolP.xz - vec2( sin( a ), cos( a ) ) * uPool.w * ${f(JET_TO)};
    float d = length( o ) + 1e-3;
    slope += o / d * sin( d * 21.0 - uTime * 7.0 + float( j ) ) * 0.2 * exp( - d * 1.9 );
    float churn = 0.5 + 0.5 * sin( atan( o.x, o.y ) * 5.0 + uTime * 3.0 + float( j ) * 2.0 );
    foam = max( foam, ( 1.0 - smoothstep( 0.07, 0.17 + 0.07 * churn, d ) ) );
    float ring = fract( uTime * 0.7 + float( j ) * 0.27 );
    foam = max( foam, 0.45 * ( 1.0 - ring ) * ( 1.0 - smoothstep( 0.0, 0.03, abs( d - 0.12 - ring * 0.5 ) ) ) );
  }
  slope += 0.045 * vec2( sin( poolP.x * 9.0 + uTime * 1.7 ) + sin( poolP.z * 13.0 - uTime * 2.3 ), cos( poolP.z * 8.0 - uTime * 1.4 ) + sin( poolP.x * 15.0 + uTime * 2.0 ) );
  poolN = normalize( vec3( - slope.x, 1.0, - slope.y ) );
  vec3 look = normalize( vPoolWorld - cameraPosition );
  vec3 back = reflect( look, poolN );
  float fres = 0.05 + 0.95 * pow( 1.0 - clamp( dot( - look, poolN ), 0.0, 1.0 ), 4.0 );
  vec3 sky = mix( uHorizon, uZenith, clamp( back.y * 1.3, 0.0, 1.0 ) );
  // Shallow over pale stone at the rim, deep green around the rock.
  float rim = smoothstep( 0.45, 1.0, length( poolP.xz ) / ( uPool.w * ${f(FOUNTAIN_WATER_SHARE)} ) );
  diffuseColor.rgb = mix( vec3( 0.03, 0.075, 0.08 ), vec3( 0.1, 0.17, 0.16 ), rim );
  poolShine = sky * ( 0.03 + 0.8 * fres ) * ( 0.1 + 0.45 * poolSky );
  poolShine += uSun * pow( max( dot( back, uSunDir ), 0.0 ), 180.0 ) * 0.5;
  for ( int i = 0; i < ${LAMPS}; i ++ ) {
    if ( uLamps[ i ].w <= 0.0 ) continue;
    vec3 to = normalize( uLamps[ i ].xyz - vPoolWorld );
    poolShine += vec3( 1.0, 0.5, 0.16 ) * pow( max( dot( back, to ), 0.0 ), 46.0 ) * uNight * 1.5;
  }
  diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.5, 0.58, 0.58 ), foam * ( 0.75 - 0.3 * uNight ) );
  poolShine *= 1.0 - foam * 0.8;
} else {
  // A string of drops that tears apart on its way down, not a wire.
  float way = vJet - 1.0;
  float cell = way * 11.0 - uTime * 4.6;
  float drop = ( fract( cell ) - 0.5 ) * mix( 1.0, 3.2, way );
  float thin = vSide * ( 1.3 - 0.35 * way + 0.3 * sin( floor( cell ) * 2.4 ) );
  if ( drop * drop + thin * thin > 0.8 ) discard;
  diffuseColor.rgb = vec3( 0.36, 0.5, 0.54 );
}`;

const PARS = /* glsl */ `#include <common>
varying vec3 vPoolWorld;
varying float vJet;
varying float vSide;
uniform vec4 uPool;
uniform vec4 uLamps[ ${LAMPS} ];
uniform float uTime;
uniform float uNight;
uniform vec3 uHorizon;
uniform vec3 uZenith;
uniform vec3 uSun;
uniform vec3 uSunDir;`;

export interface FountainWater {
  readonly mesh: Mesh;
  update(camera: Vector3): void;
  dispose(): void;
}

/** `foot` = world height of the ground the fountain stands on. */
export function createFountainWater(
  prop: MapProp,
  foot: number,
  lamps: readonly { readonly x: number; readonly y: number; readonly z: number }[],
  uniforms: AtmosphereUniforms,
): FountainWater {
  const radius = propSize(prop).width / 2;
  const geometry = fountainWaterGeometry(radius);
  const near = lamps
    .filter(({ x, z }) => {
      // Not the lanterns of the anchor itself.
      const distance = Math.hypot(x - prop.x, z - prop.z);
      return distance > radius && distance < LAMP_REACH_M;
    })
    .sort((a, b) => Math.hypot(a.x - prop.x, a.z - prop.z) - Math.hypot(b.x - prop.x, b.z - prop.z))
    .slice(0, LAMPS);
  const material = new MeshLambertMaterial({ name: 'town:fountain', side: DoubleSide });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uPool = { value: new Vector4(prop.x, foot, prop.z, radius) };
    shader.uniforms.uLamps = {
      value: Array.from({ length: LAMPS }, (_, i) => {
        const lamp = near[i];
        return lamp ? new Vector4(lamp.x, lamp.y, lamp.z, 1) : new Vector4();
      }),
    };
    shader.uniforms.uTime = uniforms.uTime;
    shader.uniforms.uNight = uniforms.uNightLights;
    shader.uniforms.uHorizon = uniforms.uSkyHorizon;
    shader.uniforms.uZenith = uniforms.uSkyZenith;
    shader.uniforms.uSun = uniforms.uSunColor;
    shader.uniforms.uSunDir = uniforms.uSunDirection;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute float aJet;\nattribute float aSide;\nvarying vec3 vPoolWorld;\nvarying float vJet;\nvarying float vSide;',
      )
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvPoolWorld = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;\nvJet = aJet;\nvSide = aSide;',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', PARS)
      .replace('#include <color_fragment>', FRAGMENT_COLOR)
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\ntotalEmissiveRadiance += poolShine;',
      );
  };
  material.customProgramCacheKey = () => 'town-fountain';
  const mesh = new Mesh(geometry, material);
  mesh.name = 'town:fountain';
  mesh.position.set(prop.x, foot, prop.z);
  mesh.receiveShadow = true;
  mesh.updateMatrixWorld();
  mesh.matrixAutoUpdate = false;
  return {
    mesh,
    update(camera) {
      mesh.visible = Math.hypot(camera.x - prop.x, camera.z - prop.z) < FOUNTAIN_VIEW_M;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      mesh.removeFromParent();
    },
  };
}
