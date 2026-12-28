/**
 * M6.3 (docs/modules/client-render-world.md): smoother edges of soft shadows close to the camera. three samples
 * a shadow map five times on a disc turned per pixel by interleaved gradient noise; on pale paving and
 * plaster in half shade that noise is visible as a fine dot screen. A material that passes its fragment
 * shader through `smoothShadows` takes twelve samples instead wherever `condition` (a preprocessor
 * expression over the material's defines) holds. A portrait somebody looks at from close by (`stillShadows`) has no noise at all: the
 * same sixteen places for every pixel. Pure text (tested against the installed three).
 */
import { ShaderChunk } from 'three';

const SAMPLES = 12;
const STILL_SAMPLES = 16;
const INCLUDE = '#include <shadowmap_pars_fragment>';
/** The sum of five taps in the PCF variant of `getShadow` (three r187). */
const FIVE_TAPS = /shadow = \(\s*(?:texture\( shadowMap, vec3\([^;]*?\) \)\s*\+?\s*){5}\) \* 0\.2;/;

/** The patched chunk, or null when three's text no longer matches (then nothing changes). */
export function smoothShadowChunk(
  condition: string,
  samples = SAMPLES,
  angle = 'phi',
): string | null {
  const chunk = ShaderChunk.shadowmap_pars_fragment;
  if (!FIVE_TAPS.test(chunk)) return null;
  return chunk.replace(
    FIVE_TAPS,
    (five) => `
				#if ${condition}
				shadow = 0.0;
				for ( int i = 0; i < ${samples}; i ++ ) {
					shadow += texture( shadowMap, vec3( shadowCoord.xy + vogelDiskSample( i, ${samples}, ${angle} ) * radius, shadowCoord.z ) );
				}
				shadow /= ${samples}.0;
				#else
				${five}
				#endif`,
  );
}

/** Fragment shader with the smoother shadow edges; unchanged without the include. */
export function smoothShadows(fragmentShader: string, condition: string): string {
  const chunk = smoothShadowChunk(condition);
  return chunk ? fragmentShader.replace(INCLUDE, () => chunk) : fragmentShader;
}

/** The same without a grain wherever there is no fog, which is a portrait (`person-material.ts`). */
export function stillShadows(fragmentShader: string): string {
  const chunk = smoothShadowChunk('! defined( USE_FOG )', STILL_SAMPLES, '0.0');
  return chunk ? fragmentShader.replace(INCLUDE, () => chunk) : fragmentShader;
}
