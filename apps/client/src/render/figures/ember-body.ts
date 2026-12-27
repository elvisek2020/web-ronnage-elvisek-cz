/**
 * R2.4 (docs/modules/client-encounters.md): the body of somebody who is only a fire that remembers. The materials of an ordinary figure get
 * veins of ember that breathe, hotter with every phase, and an edge below which he is not there yet or not any more: he comes out of the
 * fire and goes out from the feet up, with a burning hem. Its own uniforms, so nobody else in the same clothes changes.
 */
import { Color, type Material, MeshLambertMaterial } from 'three';

export interface EmberUniforms {
  /** World height of the feet (m) and the height of the figure (m). */
  readonly uEmberFoot: { value: number };
  readonly uEmberTall: { value: number };
  /** 0 = all of him is there, 1 = nothing: everything below that share of his height is gone. */
  readonly uEmberGone: { value: number };
  /** 1 = the part above is gone instead: he is still coming out of the fire. */
  readonly uEmberRises: { value: number };
  readonly uEmberHeat: { value: number };
  readonly uEmberTime: { value: number };
  readonly uEmberVein: { value: Color };
  readonly uEmberHem: { value: Color };
  /** R3: 1 = no fire but a shadow: dark all over, `uEmberVein` only along its outline. */
  readonly uEmberShade: { value: number };
  /** V1: size of the shape: its places at rest count so many times (1 = a grown person in metres). */
  readonly uEmberGrain: { value: number };
}

export const emberUniforms = (): EmberUniforms => ({
  uEmberFoot: { value: 0 },
  uEmberTall: { value: 1.8 },
  uEmberGone: { value: 0 },
  uEmberRises: { value: 0 },
  uEmberHeat: { value: 0 },
  uEmberTime: { value: 0 },
  uEmberVein: { value: new Color() },
  uEmberHem: { value: new Color() },
  uEmberShade: { value: 0 },
  uEmberGrain: { value: 1 },
});

const COMMON = '#include <common>';
const PROJECT = '#include <project_vertex>';
const EMISSIVE = '#include <emissivemap_fragment>';

/** Injects the embers into Lambert sources. Pure; throws when three moved a chunk. */
export function emberShader(source: {
  readonly vertexShader: string;
  readonly fragmentShader: string;
}): { vertexShader: string; fragmentShader: string } {
  for (const [shader, chunk] of [
    [source.vertexShader, COMMON],
    [source.vertexShader, PROJECT],
    [source.fragmentShader, COMMON],
    [source.fragmentShader, EMISSIVE],
  ] as const) {
    if (!shader.includes(chunk)) throw new Error(`ember body: shader chunk ${chunk} missing`);
  }
  return {
    vertexShader: source.vertexShader
      .replace(
        COMMON,
        `${COMMON}\nuniform float uEmberGrain;\nvarying vec3 vEmberRest;\nvarying float vEmberUp;`,
      )
      .replace(
        PROJECT,
        // The veins belong to the clothes (their place at rest), the edge to the world.
        `${PROJECT}\nvEmberRest = position * uEmberGrain;\nvEmberUp = ( modelMatrix * vec4( transformed, 1.0 ) ).y;`,
      ),
    fragmentShader: source.fragmentShader
      .replace(
        COMMON,
        `${COMMON}
varying vec3 vEmberRest;
varying float vEmberUp;
uniform float uEmberFoot;
uniform float uEmberTall;
uniform float uEmberGone;
uniform float uEmberRises;
uniform float uEmberHeat;
uniform float uEmberTime;
uniform vec3 uEmberVein;
uniform vec3 uEmberHem;
uniform float uEmberShade;
float emberHash( vec3 p ) { p = fract( p * vec3( 0.1031, 0.1130, 0.0973 ) ); p += dot( p, p.yzx + 33.33 ); return fract( ( p.x + p.y ) * p.z ); }
float emberNoise( vec3 p ) {
  vec3 i = floor( p );
  vec3 f = fract( p );
  f = f * f * ( 3.0 - 2.0 * f );
  return mix(
    mix( mix( emberHash( i ), emberHash( i + vec3( 1.0, 0.0, 0.0 ) ), f.x ), mix( emberHash( i + vec3( 0.0, 1.0, 0.0 ) ), emberHash( i + vec3( 1.0, 1.0, 0.0 ) ), f.x ), f.y ),
    mix( mix( emberHash( i + vec3( 0.0, 0.0, 1.0 ) ), emberHash( i + vec3( 1.0, 0.0, 1.0 ) ), f.x ), mix( emberHash( i + vec3( 0.0, 1.0, 1.0 ) ), emberHash( i + vec3( 1.0 ) ), f.x ), f.y ), f.z );
}`,
      )
      .replace(
        EMISSIVE,
        `${EMISSIVE}
{
  float emberUp = ( vEmberUp - uEmberFoot ) / uEmberTall;
  float emberRag = ( emberNoise( vEmberRest * 9.0 ) - 0.5 ) * 0.16;
  // The edge travels from under the feet to over the head.
  float emberEdge = emberUp + emberRag - ( uEmberGone * 1.3 - 0.15 );
  if ( uEmberRises > 0.5 ) emberEdge = - emberEdge;
  if ( ( uEmberGone > 0.0 || uEmberRises > 0.5 ) && emberEdge < 0.0 ) discard;
  float emberHem = ( uEmberGone > 0.0 || uEmberRises > 0.5 ) ? exp( - emberEdge * 22.0 ) : 0.0;
  // Thin cracks where two folds of noise meet, a slow breath runs up through them.
  float emberFold = abs( emberNoise( vEmberRest * vec3( 7.0, 5.0, 7.0 ) + 3.0 ) - 0.5 ) * 2.0;
  float emberFine = abs( emberNoise( vEmberRest * 15.0 - 5.0 ) - 0.5 ) * 2.0;
  float emberWide = mix( 0.05, 0.12, uEmberHeat );
  float emberVein = smoothstep( emberWide, 0.0, emberFold ) + 0.55 * smoothstep( emberWide * 0.9, 0.0, emberFine ) * uEmberHeat;
  float emberBreath = 0.62 + 0.38 * sin( uEmberTime * ( 1.6 + uEmberHeat * 2.4 ) - emberUp * 5.0 );
  // He burns from inside: the glow is where the body is, not at its outline.
  float emberIn = 0.35 + 0.65 * clamp( dot( normalize( vViewPosition ), normal ), 0.0, 1.0 );
  float emberFire = 1.0 - uEmberShade;
  totalEmissiveRadiance += uEmberVein * emberVein * emberBreath * emberIn * ( 0.85 + 0.95 * uEmberHeat ) * emberFire;
  totalEmissiveRadiance += uEmberVein * 0.05 * uEmberHeat * emberBreath * emberFire;
  // White only at the very edge, then the colour of the embers.
  totalEmissiveRadiance += mix( uEmberVein, uEmberHem, emberHem * emberHem ) * emberHem * 1.15;
  diffuseColor.rgb *= 1.0 - 0.75 * min( emberHem, 1.0 );
  if ( uEmberShade > 0.5 ) {
    float emberRim = pow( 1.0 - clamp( dot( normalize( vViewPosition ), normal ), 0.0, 1.0 ), 2.4 );
    diffuseColor.rgb = vec3( dot( diffuseColor.rgb, vec3( 0.3, 0.59, 0.11 ) ) ) * vec3( 0.035, 0.05, 0.06 );
    totalEmissiveRadiance += uEmberVein * emberRim * ( 0.55 + 0.25 * emberBreath );
  }
}`,
      ),
  };
}

/** Patches every material once, on top of the patches it has (`patchShadeFill`); others than Lambert stay as they are. */
export function patchEmberBody(materials: readonly Material[], uniforms: EmberUniforms): void {
  for (const material of materials) {
    if (!(material instanceof MeshLambertMaterial) || material.userData.ember === true) continue;
    material.userData.ember = true;
    const before = material.onBeforeCompile.bind(material);
    const key = material.customProgramCacheKey();
    material.onBeforeCompile = (shader, renderer) => {
      before(shader, renderer);
      Object.assign(shader, emberShader(shader));
      Object.assign(shader.uniforms, uniforms);
    };
    material.customProgramCacheKey = () => `${key}|ember`;
    material.needsUpdate = true;
  }
}
