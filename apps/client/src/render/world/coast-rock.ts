/**
 * M6.3 (docs/modules/client-render-world.md, „Pobřeží“): boulders of the coast say „stone, walk around“. The
 * shipped texture carries olive blotches all over, so a boulder in a meadow was a green hump. South of the old
 * zone its sides are plain grey, moss lies only where rain stays (on top, in patches) and the foot is dark
 * where it goes into the ground. The old regions keep their stones.
 */
import type { Material } from 'three';
import { PLANT_NEAR_PARS, dropNear, type PlantForm } from './plant-forms';
import { dissolveRock, type SeeThrough } from './see-through';
import { glslFloat as f } from './shader-chunks';
import { southAt } from './south-look';

/** Height above the foot of the stone over which it gets its own colour (m). */
const FOOT_M = 0.4;
/** Moss begins on faces that look this far up (normal y) and is whole from there. */
const MOSS_UP: readonly [number, number] = [0.72, 0.93];

const COLOR = /* glsl */ `#include <map_fragment>
{
  float rockSouth = ${southAt('vRockAt.z')};
  if ( rockSouth > 0.0 ) {
    float rockL = dot( diffuseColor.rgb, vec3( 0.2126, 0.7152, 0.0722 ) );
    // The grain of the texture without its colour; its dark blotches stay as cracks and hollows.
    vec3 rockGrey = vec3( 0.83, 0.79, 0.72 ) * mix( 0.21, rockL, 0.75 );
    vec2 rockP = vRockAt.xz * 2.3;
    float rockN = 0.5 + 0.25 * sin( rockP.x * 1.7 + 1.3 * sin( rockP.y ) ) + 0.25 * sin( rockP.y * 2.1 + 1.7 * sin( rockP.x * 0.8 + 2.0 ) );
    float rockUp = smoothstep( ${f(MOSS_UP[0])}, ${f(MOSS_UP[1])}, normalize( vRockUp ).y );
    float rockMoss = rockUp * smoothstep( 0.42, 0.68, rockN );
    rockGrey = mix( rockGrey, vec3( 0.13, 0.165, 0.05 ) * ( 0.6 + 2.2 * rockL ), 0.8 * rockMoss );
    rockGrey *= mix( 0.5, 1.0, smoothstep( 0.0, ${f(FOOT_M)}, vRockAt.y ) );
    diffuseColor.rgb = mix( diffuseColor.rgb, rockGrey, rockSouth );
  }
}`;

/**
 * The material of a shipped stone with the look of the coast (shared textures; the scatter layer keeps it). It gives way
 * where it covers the character, its target or an attacker (M4.17, `see-through.ts`), and takes the place of its far form
 * (`plant-forms.ts`).
 */
export function coastRock<T extends Material>(source: T, see: SeeThrough, form: PlantForm): T {
  const material = source.clone();
  material.name = `${source.name}:coast`;
  const previous = source.onBeforeCompile.bind(source);
  material.onBeforeCompile = (shader, renderer) => {
    previous(shader, renderer);
    const pars =
      '#include <common>\n// xz = place, y = height above the foot of the stone.\nvarying vec3 vRockAt;\nvarying vec3 vRockUp;\nflat varying float vPlantNear;';
    shader.uniforms.wNearAt = form.circles.at;
    shader.uniforms.wNearReach = form.circles.reach;
    shader.uniforms.wPlantAt = { value: form.at };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `${pars}\nuniform vec3 wPlantAt;${PLANT_NEAR_PARS}`)
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
#ifdef USE_INSTANCING
  vec3 rockAt = ( instanceMatrix * vec4( transformed, 1.0 ) ).xyz;
  vRockAt = vec3( rockAt.x, rockAt.y - ( instanceMatrix * vec4( position.x, 0.0, position.z, 1.0 ) ).y + length( instanceMatrix[ 1 ].xyz ) * 0.7, rockAt.z );
  vRockUp = mat3( instanceMatrix ) * normal;
  vPlantNear = plantNear( ( instanceMatrix * vec4( wPlantAt, 1.0 ) ).xz, 0.0 );
  if ( vPlantNear <= 0.0 ) gl_Position = vec4( 0.0, 0.0, 2.0, 1.0 );
#else
  vRockAt = vec3( transformed.x, 1.0, transformed.z );
  vRockUp = normal;
  vPlantNear = 1.0;
#endif`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', pars)
      .replace('#include <map_fragment>', COLOR)
      .replace(
        '#include <clipping_planes_fragment>',
        `#include <clipping_planes_fragment>\n${dropNear('vPlantNear')}`,
      );
    dissolveRock(shader, see);
  };
  const baseKey = source.customProgramCacheKey.bind(source);
  material.customProgramCacheKey = () => `${baseKey()}|coast-rock`;
  return material;
}
