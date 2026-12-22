/**
 * M6.2 vegetation wind (docs/milestones/M6.2.md §10.6, quality `vegetationWind`): a vertex-shader
 * sway for instanced (and batched) trees, bushes and reeds. The displacement is applied in world
 * space AFTER the instance matrix (so every tree leans the same way whatever its yaw), grows with
 * the height above the instance origin (`h^1.5`: trunks stay put, crowns swing) and has a slow
 * gust plus a fast leaf flutter, phase-shifted by the instance position. Direction and strength
 * come from the atmosphere's `uWind` (xz = direction, y = strength 0–1) plus a gentle base breeze,
 * so the forest always breathes a little. Shadows keep the still shape (the depth material is not
 * patched): invisible at the shadow resolution.
 */
import { MeshLambertMaterial, type Material } from 'three';
import type { AtmosphereUniforms } from '../atmosphere';
import type { SharedUniform } from '../atmosphere/types';

/** Breeze strength added to `uWind.y` (0–1) so trees never stand frozen. */
export const BASE_BREEZE = 0.22;
/**
 * Added to `windAnchor.w` of merged plants whose kind has no near look: they are never hidden by
 * the near circle (the near set does not draw them).
 */
export const NO_NEAR_FLAG = 100;
/**
 * Round 2: added to `windAnchor.w` of low plants (bushes, reeds), which the near set draws only
 * within `LOW_NEAR_M` (alpha-tested leaves turn to black specks farther out).
 */
export const LOW_PLANT_FLAG = 10;
export const LOW_NEAR_M = 22;

/** The replacement of `#include <project_vertex>` with the sway (exported for a shape test). */
export const WIND_PROJECT_VERTEX = /* glsl */ `
vec4 mvPosition = vec4( transformed, 1.0 );
#ifdef USE_BATCHING
  mvPosition = batchingMatrix * mvPosition;
  vec3 windOrigin = ( batchingMatrix * vec4( 0.0, 0.0, 0.0, 1.0 ) ).xyz;
#endif
#ifdef USE_INSTANCING
  mvPosition = instanceMatrix * mvPosition;
  vec3 windOrigin = ( instanceMatrix * vec4( 0.0, 0.0, 0.0, 1.0 ) ).xyz;
#endif
#if !defined( USE_INSTANCING ) && !defined( USE_BATCHING )
  vec3 windOrigin = vec3( 0.0 );
#endif
if ( wWindOn > 0.5 ) {
  float windH = max( mvPosition.y - windOrigin.y, 0.0 );
  float windStrength = clamp( wWind.y + ${BASE_BREEZE.toFixed(2)}, 0.0, 1.4 );
  vec2 windDir = length( wWind.xz ) > 0.01 ? normalize( wWind.xz ) : vec2( 1.0, 0.0 );
  float windPhase = dot( windOrigin.xz, vec2( 0.071, 0.053 ) );
  float windGust = sin( wTime * 0.9 + windPhase ) * 0.6 + sin( wTime * 1.7 + windPhase * 1.9 ) * 0.4;
  float windFlutter = sin( wTime * 7.3 + windPhase * 13.0 + mvPosition.y * 2.1 ) * 0.25;
  float windBend = pow( windH * wWindScale, 1.5 ) * windStrength * 0.03 * ( 0.55 + windGust * 0.45 );
  mvPosition.xz += windDir * windBend + vec2( windDir.y, -windDir.x ) * windFlutter * windBend * 0.35;
  mvPosition.y -= windBend * windBend * 0.08;
}
mvPosition = modelViewMatrix * mvPosition;
gl_Position = projectionMatrix * mvPosition;
`;

/** Turns the wind of every patched material on or off (no recompile). */
export interface WindSwitch {
  readonly on: SharedUniform<number>;
}

export function createWindSwitch(): WindSwitch {
  return { on: { value: 1 } };
}

const patched = new WeakMap<Material, { material: Material; scale: number }>();

/**
 * A wind-patched clone of `source` (cached per source material and switch, so instanced meshes of
 * one template share one program). `scale` = 1 for trees; larger for low plants (reeds sway more
 * per metre). The clone shares textures with the source.
 */
export function windMaterial<T extends Material>(
  source: T,
  uniforms: AtmosphereUniforms,
  windSwitch: WindSwitch,
  scale = 1,
): T {
  const cached = patched.get(source);
  if (cached && cached.scale === scale) return cached.material as T;
  const material = source.clone();
  material.name = `${source.name}:wind`;
  const previous = source.onBeforeCompile.bind(source);
  material.onBeforeCompile = (shader, renderer) => {
    previous(shader, renderer);
    shader.uniforms.wWind = uniforms.uWind;
    shader.uniforms.wTime = uniforms.uTime;
    shader.uniforms.wWindOn = windSwitch.on;
    shader.uniforms.wWindScale = { value: scale };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nuniform vec3 wWind;\nuniform float wTime;\nuniform float wWindOn;\nuniform float wWindScale;',
      )
      .replace('#include <project_vertex>', WIND_PROJECT_VERTEX);
  };
  const baseKey = source.customProgramCacheKey.bind(source);
  material.customProgramCacheKey = () => `${baseKey()}|wind`;
  patched.set(source, { material, scale });
  return material;
}

/**
 * `#include <project_vertex>` replacement of the MERGED vegetation sectors (`scatter-layer.ts`):
 * every vertex carries its plant's anchor (`windAnchor.xyz`, world space) and sway scale
 * (`windAnchor.w`, 0 = still; + `NO_NEAR_FLAG` = never hidden). Plants inside the near circle (`wNearHide`: centre xz, radius²) are
 * collapsed onto their anchor (degenerate, not drawn) while the GLB near set draws them.
 */
export const WIND_MERGED_PROJECT_VERTEX = /* glsl */ `
vec4 mvPosition = vec4( transformed, 1.0 );
vec3 windOrigin = windAnchor.xyz;
vec2 nearOffset = windOrigin.xz - wNearHide.xy;
float windNoNear = step( ${NO_NEAR_FLAG.toFixed(1)}, windAnchor.w );
float windRest = windAnchor.w - ${NO_NEAR_FLAG.toFixed(1)} * windNoNear;
float windLow = step( ${LOW_PLANT_FLAG.toFixed(1)}, windRest );
float windScaleOf = windRest - ${LOW_PLANT_FLAG.toFixed(1)} * windLow;
// Low plants: their own circle around the camera (wNearHideLow), inside the near circle.
vec2 lowOffset = windOrigin.xz - wNearHideLow.xy;
// Round 4: trees also in the second near circle around the camera (wNearHideCam).
vec2 camOffset = windOrigin.xz - wNearHideCam.xy;
bool windHidden = windLow > 0.5
  ? dot( lowOffset, lowOffset ) < wNearHideLow.z && dot( nearOffset, nearOffset ) < wNearHide.z
  : dot( nearOffset, nearOffset ) < wNearHide.z || dot( camOffset, camOffset ) < wNearHideCam.z;
if ( windNoNear < 0.5 && windHidden ) {
  mvPosition.xyz = windOrigin;
} else if ( wWindOn > 0.5 && windScaleOf > 0.0 ) {
  float windH = max( mvPosition.y - windOrigin.y, 0.0 );
  float windStrength = clamp( wWind.y + ${BASE_BREEZE.toFixed(2)}, 0.0, 1.4 );
  vec2 windDir = length( wWind.xz ) > 0.01 ? normalize( wWind.xz ) : vec2( 1.0, 0.0 );
  float windPhase = dot( windOrigin.xz, vec2( 0.071, 0.053 ) );
  float windGust = sin( wTime * 0.9 + windPhase ) * 0.6 + sin( wTime * 1.7 + windPhase * 1.9 ) * 0.4;
  float windFlutter = sin( wTime * 7.3 + windPhase * 13.0 + mvPosition.y * 2.1 ) * 0.25;
  float windBend = pow( windH * windScaleOf, 1.5 ) * windStrength * 0.03 * ( 0.55 + windGust * 0.45 );
  mvPosition.xz += windDir * windBend + vec2( windDir.y, -windDir.x ) * windFlutter * windBend * 0.35;
  mvPosition.y -= windBend * windBend * 0.08;
}
mvPosition = modelViewMatrix * mvPosition;
gl_Position = projectionMatrix * mvPosition;
`;

/** Attribute of the merged vegetation: plant anchor xyz + sway scale. */
export const WIND_ANCHOR_ATTRIBUTE = 'windAnchor';

/**
 * Material of the merged vegetation sectors: vertex colours, wind from the anchors, near hiding.
 * `nearHide` = { value: Vector3(centre x, centre z, radius²) } shared with the scatter layer;
 * `nearHideLow` the same for low plants around the camera (round 2).
 */
export function mergedVegetationMaterial(
  uniforms: AtmosphereUniforms,
  windSwitch: WindSwitch,
  nearHide: SharedUniform<unknown>,
  nearHideLow: SharedUniform<unknown> = { value: null },
  nearHideCam: SharedUniform<unknown> = { value: null },
): MeshLambertMaterial {
  const material = new MeshLambertMaterial({ vertexColors: true });
  material.name = 'scatter:merged';
  material.customProgramCacheKey = () => 'scatter-merged';
  material.onBeforeCompile = (shader) => {
    shader.uniforms.wWind = uniforms.uWind;
    shader.uniforms.wTime = uniforms.uTime;
    shader.uniforms.wWindOn = windSwitch.on;
    shader.uniforms.wNearHide = nearHide;
    shader.uniforms.wNearHideLow = nearHideLow;
    shader.uniforms.wNearHideCam = nearHideCam;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>\nattribute vec4 ${WIND_ANCHOR_ATTRIBUTE};\nuniform vec3 wWind;\nuniform float wTime;\nuniform float wWindOn;\nuniform vec3 wNearHide;\nuniform vec3 wNearHideLow;\nuniform vec3 wNearHideCam;`,
      )
      .replace('#include <project_vertex>', WIND_MERGED_PROJECT_VERTEX);
  };
  return material;
}
