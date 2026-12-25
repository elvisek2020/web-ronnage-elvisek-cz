/** What the three shaders of the effects share: the clock, the light of the day, and how light lies over the picture. */
import {
  CustomBlending,
  OneFactor,
  OneMinusSrcAlphaFactor,
  type DataTexture,
  type IUniform,
  type Vector3,
} from 'three';

export interface FxUniforms {
  /** Seconds of the effects (it starts again whenever nothing plays). */
  readonly uTime: IUniform<number>;
  /** Strength of light: more behind the post chain, which has room above white. */
  readonly uGain: IUniform<number>;
  /** How bright dust and stone are: 1 = day. */
  readonly uDay: IUniform<number>;
  readonly uRunes: IUniform<DataTexture>;
  /** How far those moved since who carry something; the first one stays zero. */
  readonly uCarried: IUniform<Vector3[]>;
}

/** Bodies that can carry motes and ribbons at once, with the zero in front. */
export const FX_CARRIERS = 16;

/**
 * Colours are premultiplied: light is added, and `solid` takes away what lies behind. One draw call can so hold sparks and dust,
 * and light keeps its colour on bright grass.
 */
export const FX_BLENDING = {
  transparent: true,
  depthWrite: false,
  blending: CustomBlending,
  blendSrc: OneFactor,
  blendDst: OneMinusSrcAlphaFactor,
  fog: false,
} as const;

export const FX_HEAD = /* glsl */ `
uniform float uTime;
uniform float uGain;
uniform float uDay;
float fxPick( float seed, float salt ) { return fract( sin( seed * 127.1 + salt * 311.7 ) * 43758.5453 ); }
float fxHash( vec2 p ) { p = fract( p * vec2( 123.34, 456.21 ) ); p += dot( p, p + 45.32 ); return fract( p.x * p.y ); }
float fxNoise( vec2 p ) {
  vec2 cell = floor( p );
  vec2 f = fract( p );
  f = f * f * ( 3.0 - 2.0 * f );
  return mix( mix( fxHash( cell ), fxHash( cell + vec2( 1.0, 0.0 ) ), f.x ),
    mix( fxHash( cell + vec2( 0.0, 1.0 ) ), fxHash( cell + vec2( 1.0, 1.0 ) ), f.x ), f.y );
}
// Straight pieces between random heights; \`own\` = whose line it is.
float fxJag( float at, float own ) { return mix( fxHash( vec2( floor( at ), own ) ), fxHash( vec2( floor( at ) + 1.0, own ) ), fract( at ) ); }
float fxBand( float at, float middle, float width ) { float d = ( at - middle ) / width; return exp( - d * d ); }
`;

export const FX_CARRIED = /* glsl */ `
uniform vec3 uCarried[ ${FX_CARRIERS} ];
`;

/** Signs of `runes.ts`. */
export const FX_RUNE = /* glsl */ `
uniform sampler2D uRunes;
// Sign number 0-15 at \`at\` (0-1 inside of it): x = the stroke, y = the light around it.
vec2 fxRune( float number, vec2 at ) {
  vec2 inside = step( vec2( 0.0 ), at ) * step( at, vec2( 1.0 ) );
  vec2 cell = vec2( mod( number, 4.0 ), floor( number / 4.0 ) );
  float field = texture2D( uRunes, ( cell + clamp( at, 0.02, 0.98 ) ) / 4.0 ).r * inside.x * inside.y;
  return vec2( smoothstep( 0.42, 0.58, field ), field * field );
}
`;
