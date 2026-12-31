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
import {
  MeshLambertMaterial,
  Vector4,
  type BufferGeometry,
  type Material,
  type Vector3,
} from 'three';
import type { AtmosphereUniforms } from '../atmosphere';
import type { SharedUniform } from '../atmosphere/types';
import {
  createSeeThrough,
  dissolveInFront,
  leafReach,
  NEAR_SEE_COLOR,
  SEE_SHADOWMAP_VERTEX,
  SEE_STUMP_M,
  seeNearVertex,
  seeVertex,
  type SeeThrough,
} from './see-through';
import {
  GREEN_BUSH_M,
  PLANT_NEAR_PARS,
  dropNear,
  greenLeaves,
  type NearCircles,
  type PlantForm,
} from './plant-forms';
import { darkenPlainGreen, softenFoliage } from './south-look';

/** Breeze strength added to `uWind.y` (0–1) so trees never stand frozen. */
export const BASE_BREEZE = 0.22;
/**
 * Added to `windAnchor.w` of merged plants whose kind has no near look: they are never hidden by
 * the near circle (the near set does not draw them).
 */
export const NO_NEAR_FLAG = 100;
/**
 * Round 2: added to `windAnchor.w` of low plants (bushes, reeds), which the near set draws only
 * within `LOW_NEAR_M` (`plant-forms.ts`).
 */
export const LOW_PLANT_FLAG = 10;

/** What the wind moves: the crown or the stem of a tree, or a bush, reeds and flowers, which never give way to anybody. */
export type WindPart = 'leaves' | 'stem' | 'low';

/** The replacement of `#include <project_vertex>` with the sway (exported for a shape test). */
export const windProjectVertex = (part: WindPart): string => /* glsl */ `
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
vPlantNear = 1.0;
#ifdef USE_INSTANCING
  vPlantNear = plantNear( ( instanceMatrix * vec4( wPlantAt.xyz, 1.0 ) ).xz, step( 1.5, wWindScale ) );
#endif
if ( wWindOn > 0.5 ) {
  float windH = max( mvPosition.y - windOrigin.y, 0.0 );
  float windStrength = clamp( wWind.y + ${BASE_BREEZE.toFixed(2)}, 0.0, 1.4 );
  vec2 windDir = length( wWind.xz ) > 0.01 ? normalize( wWind.xz ) : vec2( 1.0, 0.0 );
  float windPhase = dot( windOrigin.xz, vec2( 0.071, 0.053 ) );
  float windGust = sin( wTime * 0.9 + windPhase ) * 0.6 + sin( wTime * 1.7 + windPhase * 1.9 ) * 0.4;
  float windFlutter = sin( wTime * 7.3 + windPhase * 13.0 + mvPosition.y * 2.1 ) * 0.25;
  float windBend = pow( windH * wWindScale, 1.5 ) * windStrength * 0.03 * ( 0.55 + windGust * 0.45 );
  // A painted tree stands still: the near one begins to sway as it takes its place.
  windBend *= mix( 1.0, vPlantNear, wPlantAt.w );
  mvPosition.xz += windDir * windBend + vec2( windDir.y, -windDir.x ) * windFlutter * windBend * 0.35;
  mvPosition.y -= windBend * windBend * 0.08;
}
${
  part === 'low'
    ? `vPlantGreen = wPlantGreens * smoothstep( ${GREEN_BUSH_M.map((m) => m.toFixed(1)).join(', ')}, distance( windOrigin.xz, wNearAt.zw ) );`
    : `vec3 seeFoot = ( instanceMatrix * vec4( wSeeFoot, 1.0 ) ).xyz;
float seeCutM = ( instanceMatrix * vec4( wSeeCut, 0.0 ) ).y;${seeNearVertex(part)}`
}
// Not here yet: the far form stands there, this one folds up.
if ( vPlantNear <= 0.0 ) mvPosition.xyz = windOrigin;
mvPosition = modelViewMatrix * mvPosition;
gl_Position = projectionMatrix * mvPosition;
`;

/** Turns the wind of every patched material on or off (no recompile). */
export interface WindSwitch {
  readonly on: SharedUniform<number>;
  /** M6.3: what stands between the camera and the character dissolves (`see-through.ts`). */
  readonly see: SeeThrough;
}

export function createWindSwitch(): WindSwitch {
  return { on: { value: 1 }, see: createSeeThrough() };
}

/** Stem materials of the shipped trees. */
const BARK = /bark/i;
export const isBark = (material: Pick<Material, 'name'>): boolean => BARK.test(material.name);

/**
 * A wind-patched clone of `source` (they share textures, and a program with its `WindPart`; the scatter layer keeps it). `scale` = 1 for
 * trees; larger for low plants (reeds sway more per metre). `foot` = where the plant stands in the space of
 * the drawn geometry: the origin of a shipped model may lie in the middle of the tree. `Bark` materials
 * are stems: cut off to a stump when the tree gives way (`see-through.ts`), `cut` = the way up from the foot to
 * that cut in the same space. `form` = whose place it takes, and where (`plant-forms.ts`). `geometry` = what it is drawn on.
 */
export function windMaterial<T extends Material>(
  source: T,
  uniforms: AtmosphereUniforms,
  windSwitch: WindSwitch,
  scale: number,
  foot: Vector3,
  cut: Vector3,
  form: PlantForm,
  geometry: BufferGeometry,
): T {
  const material = source.clone();
  const part: WindPart = scale >= 1.5 ? 'low' : form.stem > 0.5 ? 'stem' : 'leaves';
  const leaf = part === 'leaves' ? leafReach(geometry) : 0;
  material.name = `${source.name}:wind`;
  const previous = source.onBeforeCompile.bind(source);
  material.onBeforeCompile = (shader, renderer) => {
    previous(shader, renderer);
    shader.uniforms.wWind = uniforms.uWind;
    shader.uniforms.wTime = uniforms.uTime;
    shader.uniforms.wWindOn = windSwitch.on;
    shader.uniforms.wWindScale = { value: scale };
    shader.uniforms.wSeeFoot = { value: foot };
    shader.uniforms.wSeeCut = { value: cut };
    shader.uniforms.wSeeStem = { value: form.stem };
    shader.uniforms.wPlantGreens = { value: form.greens ? 1 : 0 };
    shader.uniforms.wNearAt = form.circles.at;
    shader.uniforms.wNearReach = form.circles.reach;
    shader.uniforms.wPlantAt = {
      value: new Vector4(form.at.x, form.at.y, form.at.z, form.still ? 1 : 0),
    };
    softenFoliage(shader, uniforms);
    if (part !== 'low') {
      shader.uniforms.wSeeLeaf = { value: leaf };
      dissolveInFront(shader, windSwitch.see, part);
      shader.vertexShader = shader.vertexShader
        .replace('#include <color_vertex>', NEAR_SEE_COLOR)
        .replace('#include <shadowmap_vertex>', SEE_SHADOWMAP_VERTEX);
    }
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>\nuniform vec3 wWind;\nuniform float wTime;\nuniform float wWindOn;\nuniform float wWindScale;\nuniform vec3 wSeeFoot;\nuniform vec3 wSeeCut;\nuniform float wSeeStem;\nuniform vec4 wPlantAt;\nflat varying float vPlantNear;${PLANT_NEAR_PARS}`,
      )
      .replace('#include <project_vertex>', windProjectVertex(part));
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nflat varying float vPlantNear;')
      .replace(
        '#include <clipping_planes_fragment>',
        `#include <clipping_planes_fragment>\n${dropNear('vPlantNear')}`,
      );
    if (part !== 'low') return;
    const green = '\nflat varying float vPlantGreen;';
    shader.vertexShader = shader.vertexShader.replace(
      '#include <common>',
      `#include <common>${green}\nuniform float wPlantGreens;`,
    );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>${green}`)
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>${greenLeaves('diffuseColor', 'vPlantGreen', 1)}`,
      )
      // A low shrub takes the light of the sky as the meadow around it, as its picture does.
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>\nif ( vPlantGreen > 0.0 ) normal = normalize( normal + 1.1 * vPlantGreen * ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz );`,
      );
  };
  const baseKey = source.customProgramCacheKey.bind(source);
  material.customProgramCacheKey = () => `${baseKey()}|wind:${part}`;
  return material;
}

/**
 * `#include <project_vertex>` replacement of the MERGED vegetation sectors (`scatter-layer.ts`):
 * every vertex carries its plant's anchor (`windAnchor.xyz`, world space) and sway scale
 * (`windAnchor.w`, 0 = still; + `NO_NEAR_FLAG` = never hidden). Plants whose near model is there (`plantNear`) are
 * collapsed onto their anchor (degenerate, not drawn); on the way there low plants and stones go point by point.
 */
export const WIND_MERGED_PROJECT_VERTEX = /* glsl */ `
vec4 mvPosition = vec4( transformed, 1.0 );
vec3 windOrigin = windAnchor.xyz;
float windNoNear = step( ${NO_NEAR_FLAG.toFixed(1)}, windAnchor.w );
float windRest = windAnchor.w - ${NO_NEAR_FLAG.toFixed(1)} * windNoNear;
float windLow = step( ${LOW_PLANT_FLAG.toFixed(1)}, windRest );
float windScaleOf = windRest - ${LOW_PLANT_FLAG.toFixed(1)} * windLow;
float windGone = windNoNear > 0.5 ? 0.0 : plantNear( windOrigin.xz, windLow );
if ( windGone >= 1.0 ) {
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
${seeVertex(
  'windOrigin',
  'windLow < 0.5 && windScaleOf > 0.0',
  // Merged trees have one material: the stem is what stands upright close to the axis, with its flat top.
  '( abs( normal.y ) < 0.2 || normal.y > 0.9999 ) && distance( position.xz, windOrigin.xz ) < 1.1',
  SEE_STUMP_M.toFixed(3),
)}
if ( vSeeTree.x < 0.0 ) vSeeTree.y = windGone;
mvPosition = modelViewMatrix * mvPosition;
gl_Position = projectionMatrix * mvPosition;
`;

/** Attribute of the merged vegetation: plant anchor xyz + sway scale. */
export const WIND_ANCHOR_ATTRIBUTE = 'windAnchor';

/**
 * Material of the merged vegetation sectors: vertex colours, wind from the anchors, near hiding.
 * `circles` = where the near set takes over, shared with the scatter layer.
 */
export function mergedVegetationMaterial(
  uniforms: AtmosphereUniforms,
  windSwitch: WindSwitch,
  circles: NearCircles,
): MeshLambertMaterial {
  const material = new MeshLambertMaterial({ vertexColors: true });
  material.name = 'scatter:merged';
  material.customProgramCacheKey = () => 'scatter-merged';
  material.onBeforeCompile = (shader) => {
    shader.uniforms.wWind = uniforms.uWind;
    shader.uniforms.wTime = uniforms.uTime;
    shader.uniforms.wWindOn = windSwitch.on;
    shader.uniforms.wNearAt = circles.at;
    shader.uniforms.wNearReach = circles.reach;
    softenFoliage(shader, uniforms);
    dissolveInFront(shader, windSwitch.see, 'merged');
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>\nattribute vec4 ${WIND_ANCHOR_ATTRIBUTE};\nuniform vec3 wWind;\nuniform float wTime;\nuniform float wWindOn;${PLANT_NEAR_PARS}`,
      )
      .replace('#include <project_vertex>', WIND_MERGED_PROJECT_VERTEX);
    darkenPlainGreen(shader, uniforms);
  };
  return material;
}
