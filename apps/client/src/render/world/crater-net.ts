/**
 * M4.17: the cracks of the ash cauldron as a small distance texture (`craterCrack` of @ronnage/shared, the lines the
 * map paints as `ember` cells): linear filtering of a distance keeps them thin and unbroken at any zoom, where
 * the share of 1 m cells smeared them into blots. Read by the terrain materials of every quality.
 */
import { CRATER, craterCrack } from '@ronnage/shared';
import {
  ClampToEdgeWrapping,
  DataTexture,
  LinearFilter,
  RGFormat,
  UnsignedByteType,
  Vector3,
  type Texture,
} from 'three';
import { glslFloat as f } from './shader-chunks';

/**
 * Centre x, z and radius (m, 0 = none) of the warm floor, and the texture of its cracks. Set by `landmarks.ts`. It
 * lights the ground only, so figures, mobs and walls keep their colours (a billboard in the middle painted the
 * whole picture red and ended in a straight line on the ground).
 */
export const TERRAIN_CRATER = { value: new Vector3() };
export const TERRAIN_CRATER_NET: { value: Texture | null } = { value: null };

/** Texels per side, edge of the square it covers (m), distance at 255 (m). */
const SIZE = 288;
const SPAN_M = 2 * CRATER.reach;
const FAR_M = 3;

/** Red = distance from the nearest crack, green = how much of it is there. */
export function bakeCraterNet(): DataTexture {
  const data = new Uint8Array(SIZE * SIZE * 2);
  for (let row = 0; row < SIZE; row++) {
    for (let col = 0; col < SIZE; col++) {
      const { distance, alive } = craterCrack(
        CRATER.x - CRATER.reach + ((col + 0.5) * SPAN_M) / SIZE,
        CRATER.z - CRATER.reach + ((row + 0.5) * SPAN_M) / SIZE,
      );
      const i = (row * SIZE + col) * 2;
      data[i] = Math.round(255 * Math.min(distance / FAR_M, 1));
      data[i + 1] = Math.round(255 * alive);
    }
  }
  const texture = new DataTexture(data, SIZE, SIZE, RGFormat, UnsignedByteType);
  texture.name = 'terrain:crater-net';
  texture.minFilter = LinearFilter;
  texture.magFilter = LinearFilter;
  texture.wrapS = ClampToEdgeWrapping;
  texture.wrapT = ClampToEdgeWrapping;
  texture.needsUpdate = true;
  return texture;
}

export const CRATER_PARS_GLSL = 'uniform vec3 uCrater;\nuniform sampler2D uCraterNet;';

/**
 * Declares `craterNet` (x = distance from the crack in m, y = how much of it is there) and `craterOwn` (1 = the net
 * draws this place, not the `ember` cells) at the world point `at` (vec2). Only while `uCrater.z > 0`.
 */
export const craterNetGlsl = (at: string): string =>
  [
    'vec2 craterNet = vec2( 9.0, 0.0 );',
    'float craterOwn = 0.0;',
    'if ( uCrater.z > 0.0 ) {',
    `  vec2 craterP = ${at} - uCrater.xy;`,
    `  if ( max( abs( craterP.x ), abs( craterP.y ) ) < ${f(CRATER.reach)} ) {`,
    `    craterNet = texture2D( uCraterNet, craterP / ${f(SPAN_M)} + 0.5 ).rg * vec2( ${f(FAR_M)}, 1.0 );`,
    `    craterOwn = max( step( length( craterP ), ${f(CRATER.floorRadius)} ), smoothstep( 0.0, 0.3, craterNet.y ) );`,
    '  }',
    '}',
  ].join('\n');
