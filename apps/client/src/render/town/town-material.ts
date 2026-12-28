/**
 * M6.3 town kit (docs/milestones/M6.3.md §6.1, ADR 0053): the one material of all buildings, walls
 * and the quay. A `MeshLambertMaterial` patched through `onBeforeCompile`, so fog, shadows, cloud
 * shadows, night lights and tone mapping are the scene's own. The fragment shader
 *
 * - multiplies the tint of the face with the grain of its texture layer (`town-textures.ts`);
 * - weathers it: dirt and moss up from the ground, rain streaks, aged roofs, plaster that has come
 *   off and shows the bricks (`high`), wet surfaces;
 * - paints window panes with muntins and their evening light, leaded glass, the clock, cloth stripes,
 *   leaves and embers, which would cost thousands of triangles as geometry;
 * - keeps flag poles visible from afar;
 * - dithers away everything above the foot of the buildings that hide the character
 *   (`building-fade.ts`);
 * - in the rooms of a castle (`TownMaterialOptions.room`, a program of its own) adds the light of hearths, torches and windows that
 *   `castle-light.ts` baked into `townInside`, by day and on every preset.
 *
 * `low` compiles without the texture array and with flat colours. The levels are `defines` on one
 * material, so a quality change recompiles it in place.
 */
import { MeshLambertMaterial, Vector3, type DataArrayTexture, type Color } from 'three';
import type { AtmosphereUniforms } from '../atmosphere';
import { smoothShadows } from '../soft-shadows';
import { FADES_WHOLE, TOWN_LAYERS, TOWN_LAYER_REPEAT_M, TOWN_SURFACES } from './kit-writer';
import { TOWN_CUT_M, type TownDetail, type TownFade } from './types';

/** At most this many buildings of Kotvín fade at once; the castle has slots of its own (`castle-cut.ts`). */
export const TOWN_FADE_SLOTS = 6;
/** The foot of a faded building stays whole up to this height above the ground (m). */
export const TOWN_FADE_FLOOR_M = TOWN_CUT_M;
/** Share of the pixels a faded wall keeps. */
export const TOWN_FADE_KEEP = 0.14;
/** The rest of a faded building goes too this near to the camera: whole and beginning (m). */
export const TOWN_FADE_NEAR_M: readonly [number, number] = [2.6, 4.6];

/** Share of the sun a cut surface gets on top of the shade it lies in. */
const CUT_LIGHT = 0.1;

export interface TownUniforms {
  readonly townLayers: { value: DataArrayTexture | null };
  readonly townFade: TownFade;
  /** 0 = nightfall, 0.5 = midnight, 1 = dawn: windows go dark one after another. */
  readonly townNight: { value: number };
}

/** All slots free. */
export const createTownFade = (slots = TOWN_FADE_SLOTS): TownFade => ({
  value: Array.from({ length: slots }, () => new Vector3()),
});

export function createTownUniforms(
  fade: TownFade = createTownFade(),
  layers: TownUniforms['townLayers'] = { value: null },
): TownUniforms {
  return {
    townLayers: layers,
    townFade: fade,
    townNight: { value: 0 },
  };
}

/** How far the night has gone (0–1), read from the key light: the moon crosses the sky from +x. */
export function nightProgress(direction: Vector3, light: Color): number {
  // The key light is the moon when it is blue; a low sun means dusk in the west, dawn in the east.
  if (light.b <= light.r) return direction.x < 0 ? 0 : 1;
  return Math.min(
    Math.max(Math.atan2(direction.y / Math.sin(Math.PI / 3), direction.x) / Math.PI, 0),
    1,
  );
}

const f = (value: number): string => value.toFixed(3);
const kind = (name: (typeof TOWN_SURFACES)[number]): string => f(TOWN_SURFACES.indexOf(name));
const layer = (name: (typeof TOWN_LAYERS)[number]): string => f(TOWN_LAYERS.indexOf(name));

const VERTEX_PARS = /* glsl */ `
attribute vec4 townTint;
attribute vec4 townData;
uniform vec3 townFade[ TOWN_SLOTS ];
varying vec2 vTownUv;
varying vec4 vTownTint;
varying vec4 vTownPos;
flat varying vec4 vTownCode;
flat varying vec2 vTownFade;
#ifdef TOWN_ROOM
attribute vec2 townInside;
varying vec2 vTownInside;
#endif`;

/** The programs differ in the number of slots (`TOWN_SLOTS`), so what the castle needs costs Kotvín nothing. */
const vertexPars = (slots: number, room: boolean): string =>
  `#define TOWN_SLOTS ${slots}\n${room ? '#define TOWN_ROOM\n' : ''}${VERTEX_PARS}`;

/** Flag poles grow with the distance (along their round normals): never thinner than ~1.5 pixels. */
const VERTEX_POLE = /* glsl */ `
vTownFade = vec2( 0.0, ${f(TOWN_CUT_M)} );
for ( int i = 0; i < TOWN_SLOTS; i ++ ) {
  if ( abs( townFade[ i ].x - townData.z ) < 0.5 ) vTownFade = townFade[ i ].yz;
}
// The cap on the cut (parameter 1) lies at the height of the cut.
float townLift = abs( floor( townData.x / 16.0 + 0.01 ) - ${kind('cut')} ) < 0.5 && townData.y > 900.0
  ? vTownFade.y - ${f(TOWN_CUT_M)} : 0.0;
transformed.y += townLift;
if ( abs( floor( townData.x / 16.0 + 0.01 ) - ${kind('pole')} ) < 0.5 ) {
  float townFar = distance( cameraPosition, ( modelMatrix * vec4( transformed, 1.0 ) ).xyz );
  transformed += normal * max( townFar * 0.0006 - 0.05, 0.0 );
}`;

const VERTEX_MAIN = /* glsl */ `
vTownUv = uv;
vTownTint = townTint;
#ifdef TOWN_ROOM
vTownInside = townInside;
#endif
float townKind = floor( townData.x / 16.0 + 0.01 );
float townLayer = townData.x - townKind * 16.0;
float townWhole = step( ${f(FADES_WHOLE - 0.5)}, townLayer );
vTownCode = vec4( townKind, townLayer - ${f(FADES_WHOLE)} * townWhole, townData.y * 0.001, townData.z );
// The inside of a building nobody looks into: no triangle at all.
if ( abs( townKind - ${kind('cut')} ) < 0.5 && vTownFade.x <= 0.0 ) gl_Position = vec4( 2.0, 2.0, 2.0, 1.0 );
// Negative = goes completely, foot and all (lamps too: no floating sparks at night).
if ( townWhole > 0.5 || ( abs( townKind - ${kind('lamp')} ) < 0.5 && townData.w * 0.01 > vTownFade.y - 0.4 ) )
  vTownFade.x = - vTownFade.x;`;

const FRAGMENT_PARS = /* glsl */ `
#ifdef TOWN_TEXTURED
precision highp sampler2DArray;
uniform sampler2DArray townLayers;
#ifdef TOWN_RICH
#define TOWN_BLUR_LOD 6.5
#else
#define TOWN_BLUR_LOD 5.5
#endif
#endif
uniform float townNight;
uniform float townLights;
uniform float townWet;
uniform float townClock;
uniform vec3 townSun;
const vec3 townBounce = vec3( 0.075, 0.068, 0.06 );
varying vec2 vTownUv;
varying vec4 vTownTint;
varying vec4 vTownPos;
flat varying vec4 vTownCode;
flat varying vec2 vTownFade;
#ifdef TOWN_ROOM
varying vec2 vTownInside;
// Neither moss nor splashed dirt under a roof.
#define TOWN_OUTSIDE ( 1.0 - step( 0.004, vTownInside.x + vTownInside.y ) )
// What the sky sends through a window: the brightness of the key light, a little bluer than the sun.
#define TOWN_SKY ( vec3( 0.82, 0.94, 1.16 ) * dot( townSun, vec3( 0.32, 0.5, 0.18 ) ) )
#else
#define TOWN_OUTSIDE 1.0
#endif
float townHash( vec2 p ) {
  vec3 p3 = fract( vec3( p.xyx ) * 0.1031 );
  p3 += dot( p3, p3.yzx + 33.33 );
  return fract( ( p3.x + p3.y ) * p3.z );
}
float townNoise( vec2 p ) {
  vec2 i = floor( p );
  vec2 q = fract( p );
  vec2 u = q * q * ( 3.0 - 2.0 * q );
  return mix( mix( townHash( i ), townHash( i + vec2( 1.0, 0.0 ) ), u.x ),
    mix( townHash( i + vec2( 0.0, 1.0 ) ), townHash( i + vec2( 1.0, 1.0 ) ), u.x ), u.y );
}
bool townIs( float k ) { return abs( vTownCode.x - k ) < 0.5; }
bool townLayerIs( float l ) { return abs( vTownCode.y - l ) < 0.5; }
// Coverage of lines of half width w around the integers of x.
float townGrid( float x, float w ) {
  float d = abs( fract( x + 0.5 ) - 0.5 );
  float aa = min( fwidth( x ), 0.5 );
  // Finer than the pixels: the share the lines really cover, or far lattices turn into plain frames.
  return mix( 1.0 - smoothstep( w, w + aa + 1e-4, d ), 2.0 * w, smoothstep( 0.3, 0.5, aa ) );
}
const float TOWN_REPEAT[ ${TOWN_LAYERS.length} ] = float[ ${TOWN_LAYERS.length} ]( ${TOWN_LAYERS.map((name) => f(TOWN_LAYER_REPEAT_M[name])).join(', ')} );`;

/** Replaces the texture lookup: `townColor` (perceptual) and `townGlow` (linear, emissive). */
const FRAGMENT_COLOR = /* glsl */ `
if ( vTownFade.x != 0.0 ) {
  float townGone = - vTownFade.x;
  if ( vTownFade.x > 0.0 ) {
    bool inner = abs( vTownCode.x - ${kind('cut')} ) < 0.5;
    // A building the camera stands in keeps no ghost of its walls either, and no room under them.
    float open = 1.0 - smoothstep( 0.0, 0.4, vTownFade.y );
    #ifdef TOWN_ROOM
    // Of the wall before a room no ghost stays either: its windows would hang in the air.
    open = 1.0;
    #endif
    townGone = vTownPos.w > vTownFade.y + 0.005 && ( ! inner || vTownCode.z < 0.9 ) ? vTownFade.x * mix( ${f(1 - TOWN_FADE_KEEP)}, 1.0, inner ? 1.0 : open ) : 0.0;
    if ( inner ) townGone = max( townGone, 1.0 - smoothstep( 0.0, 0.4, vTownFade.y ) );
    // What is left of it never lies across the lens.
    townGone = max( townGone, vTownFade.x * ( 1.0 - smoothstep( ${f(TOWN_FADE_NEAR_M[0])}, ${f(TOWN_FADE_NEAR_M[1])}, distance( cameraPosition, vTownPos.xyz ) ) ) );
  }
  // Interleaved gradient noise: an even screen without a visible pattern.
  float townDither = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
  if ( townDither < townGone * 1.01 ) discard;
}
vec3 townTintC = vTownTint.rgb;
vec3 townColor = townTintC;
vec3 townGlow = vec3( 0.0 );
float townAo = vTownTint.a;
float townSeed = vTownCode.w;
float townLumi = 0.5;
vec3 townView = normalize( cameraPosition - vTownPos.xyz );
if ( townIs( ${kind('solid')} ) || townIs( ${kind('pole')} ) ) {
  vec2 q = vTownUv * TOWN_REPEAT[ int( vTownCode.y + 0.5 ) ] + townSeed * vec2( 3.17, 1.31 );
  bool roof = townLayerIs( ${layer('tiles')} ) || townLayerIs( ${layer('slate')} );
  bool wood = townLayerIs( ${layer('beam')} ) || townLayerIs( ${layer('planks')} );
  bool plaster = townLayerIs( ${layer('plaster')} );
  if ( wood && vTownCode.z > 0.2 ) {
    // The gaps of a planked deck close with the distance: thinner than a pixel they turned into black
    // teeth under the edge smoothing. Parameter 0.5 = the dark below, 0.3 = the side of a board.
    float shut = smoothstep( 9.0, 30.0, distance( cameraPosition, vTownPos.xyz ) );
    townAo = mix( townAo, 0.92, shut );
    townTintC = mix( townTintC, vec3( 0.56, 0.475, 0.39 ), shut * step( 0.4, vTownCode.z ) );
    townColor = townTintC;
  }
  #ifdef TOWN_TEXTURED
  vec3 grain = texture( townLayers, vec3( vTownUv, vTownCode.y ) ).rgb * 2.0;
  if ( townLayerIs( ${layer('brick')} ) ) {
    // The sheet has only four courses: its own blotches would repeat every metre. They are taken out
    // (divided by the blurred sheet) and broad drifts of tone are laid over the wall instead.
    vec3 blur = textureLod( townLayers, vec3( vTownUv, vTownCode.y ), TOWN_BLUR_LOD ).rgb * 2.0;
    grain = mix( vec3( 1.0 ), grain / max( blur, 0.2 ), 0.72 );
    float drift = townNoise( q * 0.22 + 3.0 ) * 0.6 + townNoise( q * vec2( 0.9, 0.5 ) + 21.0 ) * 0.4;
    grain *= mix( vec3( 0.8, 0.79, 0.82 ), vec3( 1.16, 1.12, 1.06 ), drift );
    // Single bricks fired darker or paler, by their place in the bond.
    vec2 bond = vec2( vTownUv.x * 4.0, vTownUv.y * 8.0 );
    bond.x += 0.5 * mod( floor( bond.y ), 2.0 );
    grain *= 0.92 + 0.16 * townHash( floor( bond ) + 7.0 );
  }
  townLumi = grain.g * 0.5;
  townColor = townTintC * grain;
  float broad = townNoise( q * 0.31 );
  float fine = townNoise( q * 1.7 + 11.0 );
  #ifdef TOWN_RICH
  if ( plaster && vTownCode.z > 0.5 ) {
    // The lime has come off in a few places and shows the bricks.
    float worn = 0.62 * townNoise( q * 0.5 + 40.0 ) + 0.25 * townNoise( q * 2.3 + 17.0 ) + 0.13 * townNoise( q * 6.5 );
    worn += 0.05 * smoothstep( 1.8, 0.5, vTownPos.w );
    if ( worn > 0.745 ) {
      float bare = smoothstep( 0.8, 0.81, worn );
      float rim = smoothstep( 0.745, 0.8, worn ) * ( 1.0 - bare );
      vec3 brick = texture( townLayers, vec3( q / TOWN_REPEAT[ ${TOWN_LAYERS.indexOf('brick')} ], ${layer('brick')} ) ).rgb * 2.0 * vec3( 0.62, 0.5, 0.42 );
      townColor = mix( townColor * ( 1.0 - 0.14 * rim ), brick * ( 0.8 + 0.2 * smoothstep( 0.81, 0.835, worn ) ), bare );
    }
  }
  #endif
  townColor *= 0.9 + 0.2 * broad;
  if ( roof ) {
    // Clay fires and weathers unevenly; moss gathers in the lee.
    townColor *= 0.94 + 0.12 * fine;
    float moss = smoothstep( 0.62, 0.86, broad * 0.7 + fine * 0.4 );
    // Some roofs were cleaned last spring, some never.
    townColor = mix( townColor, vec3( 0.36, 0.4, 0.2 ) * ( 0.55 + townLumi ), moss * ( 0.12 + 0.42 * townHash( vec2( townSeed, 7.0 ) ) ) );
  } else {
    float streak = townNoise( vec2( q.x * 2.7, q.y * 0.23 ) + 5.0 );
    townColor *= 1.0 - ( wood ? 0.07 : 0.055 ) * smoothstep( 0.52, 0.85, streak );
    // Splashed dirt and moss at the foot of the wall.
    float foot = smoothstep( 1.25, 0.0, vTownPos.w + ( fine - 0.5 ) * 0.9 ) * TOWN_OUTSIDE;
    townColor = mix( townColor, townColor * vec3( 0.7, 0.68, 0.62 ), foot * 0.65 );
    if ( ! wood && ! plaster ) {
      float green = smoothstep( 0.5, 0.8, broad * 0.6 + fine * 0.35 + foot * 0.3 );
      townColor = mix( townColor, vec3( 0.4, 0.43, 0.27 ) * ( 0.45 + townLumi ), green * 0.22 * TOWN_OUTSIDE );
    }
  }
  #endif
} else if ( townIs( ${kind('cut')} ) ) {
  // The room under the walls lies in the shadow of the house that is not drawn: worn boards and plain
  // walls keep enough light of the day to read as what they are, never as a black hole.
  if ( vTownCode.z < 0.25 ) {
    vec2 side = min( vTownUv, 1.0 - vTownUv );
    float depth = smoothstep( 0.0, 0.3, side.x ) * smoothstep( 0.0, 0.3, side.y );
    float board = vTownPos.x * 3.4 + 0.15 * vTownPos.z;
    float seam = smoothstep( 0.0, 0.07, min( fract( board ), 1.0 - fract( board ) ) );
    townColor = townTintC * ( 0.88 + 0.24 * townHash( vec2( floor( board ), townSeed ) ) ) * mix( 0.68, 1.0, seam );
    townColor *= mix( 0.7, 1.0, depth );
  } else if ( vTownCode.z < 0.9 ) {
    townColor = townTintC * mix( 0.72, 1.0, smoothstep( 0.2, 0.75, vTownPos.w ) );
  } else {
    // The cut through the masonry: rubble in mortar.
    townColor = townTintC * ( 0.86 + 0.28 * townNoise( vTownPos.xz * 2.3 ) );
    #ifdef TOWN_TEXTURED
    townColor *= mix( vec3( 1.0 ), texture( townLayers, vec3( vTownPos.xz / TOWN_REPEAT[ ${TOWN_LAYERS.indexOf('rubble')} ], ${layer('rubble')} ) ).rgb * 2.0, 0.7 );
    #endif
  }
  townGlow = pow( townColor, vec3( 2.2 ) ) * townSun * ${f(CUT_LIGHT)} * step( vTownCode.z, 0.9 );
} else if ( townIs( ${kind('glass')} ) ) {
  vec2 p = vTownUv;
  bool lattice = townLayerIs( ${layer('slate')} );
  float border = max( step( p.x, 0.06 ) + step( 0.94, p.x ), step( p.y, 0.045 ) + step( 0.955, p.y ) );
  float bars;
  if ( lattice ) {
    vec2 d = vec2( p.x * 2.5 + p.y * 3.0, p.x * 2.5 - p.y * 3.0 );
    bars = max( townGrid( d.x, 0.07 ), townGrid( d.y, 0.07 ) );
    bars = max( bars, townGrid( p.x * 2.0, 0.035 ) * step( 0.2, p.x ) * step( p.x, 0.8 ) );
  } else {
    bars = max( townGrid( p.x * 2.0, 0.045 ), townGrid( p.y * 3.0, 0.05 ) );
  }
  border = min( border, 1.0 );
  bars = clamp( max( bars, border ), 0.0, 1.0 );
  vec2 pane = floor( p * vec2( 2.0, 3.0 ) );
  float tilt = townHash( pane + townSeed + floor( vTownPos.xz ) );
  float fres = pow( 1.0 - clamp( abs( dot( townView, normalize( vNormal * mat3( viewMatrix ) ) ) ), 0.0, 1.0 ), 2.0 );
  float day = 1.0 - townLights;
  float own = townHash( vec2( townSeed + 3.0, floor( vTownCode.z * 1000.0 ) ) );
  // The room behind: dark, with curtains in every other window.
  vec3 room3 = vec3( 0.12, 0.15, 0.18 );
  if ( own < 0.55 ) {
    float side = abs( p.x - 0.5 );
    float drape = smoothstep( 0.2 + 0.16 * p.y, 0.24 + 0.16 * p.y, side + 0.02 * sin( p.y * 30.0 + own * 40.0 ) );
    drape = max( drape, smoothstep( 0.8, 0.83, p.y + 0.015 * sin( p.x * 40.0 ) ) );
    vec3 linen = own < 0.3 ? vec3( 0.62, 0.6, 0.55 ) : own < 0.42 ? vec3( 0.56, 0.36, 0.32 ) : vec3( 0.36, 0.45, 0.55 );
    room3 = mix( room3, linen * ( 0.7 + 0.2 * sin( p.x * 46.0 ) ), drape * 0.85 );
  }
  // Sky mirrored in old uneven panes: brighter towards the top and at a grazing look.
  vec3 mirrored = mix( vec3( 0.62, 0.71, 0.78 ), vec3( 0.36, 0.53, 0.72 ), clamp( p.y * 0.8 + tilt * 0.3, 0.0, 1.0 ) );
  float shine = clamp( 0.16 + 0.3 * p.y * ( 0.5 + tilt ) + 0.6 * fres, 0.0, 0.85 ) * ( 0.25 + 0.75 * day );
  vec3 glass = mix( room3, mirrored, shine );
  // Reveal: the lintel and the left jamb throw their shade on the pane.
  glass *= 0.62 + 0.38 * smoothstep( 0.0, 0.16, min( p.x, 1.0 - p.y ) );
  // Leaded lattices are dark lines in a painted frame.
  vec3 cames = lattice ? mix( townTintC * 0.42, townTintC, border ) : townTintC;
  townColor = mix( glass, cames, bars );
  float on = smoothstep( vTownCode.z * 0.5, vTownCode.z * 0.5 + 0.12, townLights ) * step( vTownCode.z, 0.72 );
  on *= vTownCode.z < 0.06 ? 1.0 : 1.0 - smoothstep( 0.0, 0.015, townNight - ( 0.42 + vTownCode.z * 1.15 ) );
  float hue = townHash( vec2( townSeed, floor( vTownCode.z * 1000.0 ) ) );
  vec3 warm = mix( vec3( 1.0, 0.36, 0.07 ), vec3( 1.0, 0.52, 0.17 ), hue );
  float room = 0.45 + 0.75 * smoothstep( 1.1, 0.1, distance( p, vec2( 0.35 + 0.3 * hue, 0.38 ) ) );
  // The first lamps burn at full strength against the evening sun: a room is lit or it is not.
  float lamp = max( townLights, 0.85 * smoothstep( 0.03, 0.2, townLights ) );
  townGlow = warm * room * on * lamp * mix( 0.8, 0.03, bars );
  #ifdef TOWN_ROOM
  if ( vTownCode.z > 0.95 ) {
    // Seen from the room: the sky behind old panes, brighter towards the top.
    vec3 sky = mix( vec3( 0.95, 0.97, 0.9 ), vec3( 0.8, 0.93, 1.12 ), p.y ) * ( 0.8 + 0.3 * tilt );
    townColor = mix( vec3( 0.2, 0.24, 0.28 ), townTintC * 0.3, bars );
    townGlow = sky * TOWN_SKY * 0.34 * mix( 1.0, 0.05, bars );
  }
  #endif
} else if ( townIs( ${kind('vine')} ) && vTownCode.z > 0.5 ) {
  // Blossoms of a flower box.
  vec2 p = vec2( vTownPos.x + vTownPos.z, vTownPos.y ) * 10.0;
  float rim = min( min( vTownUv.x, 1.0 - vTownUv.x ) * 3.4, ( 1.0 - vTownUv.y ) * 3.0 );
  float dense = townNoise( p * 0.33 + townSeed ) * 0.8 + rim - 0.35;
  float leaf = 0.0;
  float tone = 0.5;
  for ( int k = 0; k < 2; k ++ ) {
    vec2 s = p * ( 1.0 + 0.45 * float( k ) ) + float( k ) * 7.3;
    vec2 cell = floor( s );
    vec2 o = fract( s ) - 0.5 - ( vec2( townHash( cell ), townHash( cell + 9.1 ) ) - 0.5 ) * 0.5;
    float size = 0.47 * smoothstep( 0.1, 0.75, dense + 0.35 * townHash( cell + 3.7 ) );
    o = mat2( 0.8, 0.6, -0.6, 0.8 ) * o * vec2( 1.0, 1.45 );
    if ( dot( o, o ) < size * size ) { leaf = 1.0; tone = townHash( cell + 1.9 ); }
  }
  if ( leaf < 0.5 ) discard;
  townColor = vec3( 0.34, 0.47, 0.2 ) * ( 0.62 + 0.65 * tone );
  if ( tone > 0.55 ) townColor = townTintC * ( 0.8 + 0.4 * tone );
} else if ( townIs( ${kind('vine')} ) ) {
  // Ivy: lobed leaves in overlapping layers, thick at the foot, thin and ragged at the top and the sides.
  vec3 lie = cross( dFdx( vTownPos.xyz ), dFdy( vTownPos.xyz ) );
  vec2 q = abs( lie.y ) > 0.7 * length( lie ) ? vTownPos.xz : vec2( vTownPos.x + vTownPos.z, vTownPos.y );
  float front = step( 0.2, vTownCode.z );
  float clump = 0.62 * townNoise( q * 1.7 + townSeed ) + 0.38 * townNoise( q * 4.3 + 9.0 );
  float side = min( vTownUv.x, 1.0 - vTownUv.x );
  float dense = 0.3 + clump * 0.95 - 0.5 * vTownUv.y;
  dense -= 0.9 * ( 1.0 - smoothstep( 0.0, 0.3, side + 0.22 * ( townNoise( q * vec2( 1.0, 2.1 ) + 3.0 ) - 0.4 ) ) );
  dense -= 0.9 * smoothstep( 0.55, 1.0, vTownUv.y + 0.5 * ( townNoise( vec2( q.x * 1.9, townSeed ) ) - 0.5 ) );
  dense -= 0.26 * front;
  float px = max( length( dFdx( q ) ), length( dFdy( q ) ) );
  float leaf = 0.0;
  vec3 green = townTintC;
  for ( int k = 0; k < 3; k ++ ) {
    float turn = float( k ) * 1.9 + front * 0.8;
    vec2 s = mat2( cos( turn ), sin( turn ), -sin( turn ), cos( turn ) ) * q * ( 6.2 + 0.9 * float( k ) ) + float( k ) * 7.3;
    vec2 cell = floor( s );
    vec4 roll = vec4( townHash( cell ), townHash( cell + 9.1 ), townHash( cell + 3.7 ), townHash( cell + 1.9 ) );
    if ( dense + 0.3 * roll.z < 0.42 ) continue;
    vec2 o = fract( s ) - 0.5 - ( roll.xy - 0.5 ) * 0.22;
    // Into the frame of the leaf: its tip hangs down, a little to one side.
    float a = turn + ( roll.w - 0.5 ) * 1.7;
    o = mat2( cos( a ), sin( a ), -sin( a ), cos( a ) ) * o;
    float r = length( o );
    float lobe = 0.68 + 0.32 * cos( 3.0 * atan( o.x, -o.y ) );
    float size = 0.52 * ( 0.72 + 0.28 * roll.z );
    if ( r > size * lobe ) continue;
    leaf = 1.0;
    float vein = 1.0 - smoothstep( 0.0, 0.035 + px * 4.0, abs( o.x ) );
    green = townTintC * ( 0.62 + 0.5 * roll.w - 0.13 * float( k ) ) * ( 0.86 + 0.5 * ( r / size ) );
    green = mix( green, townTintC * vec3( 1.35, 1.25, 1.1 ), 0.35 * vein * ( 1.0 - smoothstep( 0.004, 0.012, px ) ) );
    // Young leaves at the top are lighter and yellower.
    green *= mix( vec3( 1.0 ), vec3( 1.22, 1.16, 0.8 ), smoothstep( 0.35, 0.95, vTownUv.y + 0.4 * ( roll.x - 0.5 ) ) );
    break;
  }
  if ( leaf < 0.5 ) {
    // Woody stems between the leaves, only on the sheet that lies on the wall.
    float stem = abs( fract( q.x * 1.6 + 0.16 * sin( q.y * 2.6 + townSeed * 40.0 ) + 0.07 * sin( q.y * 6.1 ) ) - 0.5 ) / 1.6;
    if ( front > 0.5 || dense < 0.12 || stem > 0.014 * ( 1.25 - vTownUv.y ) + px * 0.4 ) discard;
    green = vec3( 0.34, 0.27, 0.2 );
  }
  townColor = green * mix( 0.72, 1.06, front );
} else if ( townIs( ${kind('cloth')} ) ) {
  if ( vTownCode.z > 0.0 ) {
    float stripe = step( 0.5, fract( vTownUv.x * vTownCode.z * 50.0 ) );
    townColor = mix( townTintC, vec3( 0.9, 0.85, 0.74 ), stripe );
  }
  townColor *= 0.9 + 0.2 * townNoise( vTownPos.xy * vec2( 5.0, 1.4 ) + vTownPos.z * 5.0 );
} else if ( townIs( ${kind('metal')} ) ) {
  float sheen = pow( 1.0 - abs( dot( townView, normalize( vNormal * mat3( viewMatrix ) ) ) ), 2.0 );
  townColor = townTintC * ( 0.85 + 0.6 * sheen ) + 0.08;
} else if ( townIs( ${kind('ember')} ) ) {
  float t = townClock;
  float flicker = 0.86 + 0.14 * sin( t * 9.0 ) * sin( t * 13.7 + 1.0 );
  if ( vTownCode.z > 0.9 ) {
    // Coals: dark lumps with the glow between them, white hot in the middle of the bed.
    vec2 p = vTownPos.xz * 6.5;
    vec2 cell = floor( p );
    float near = 9.0;
    float next = 9.0;
    float lump = 0.0;
    for ( int i = -1; i <= 1; i ++ ) for ( int j = -1; j <= 1; j ++ ) {
      vec2 g = cell + vec2( float( i ), float( j ) );
      float d = distance( p, g + 0.2 + 0.6 * vec2( townHash( g ), townHash( g + 5.3 ) ) );
      if ( d < near ) { next = near; near = d; lump = townHash( g + 2.2 ); } else if ( d < next ) next = d;
    }
    float gap = 1.0 - smoothstep( 0.05, 0.32, next - near );
    float bed = 1.0 - smoothstep( 0.15, 0.55, length( ( vTownUv - vec2( 0.5, 0.62 ) ) * vec2( 1.0, 0.8 ) ) );
    float breath = 0.75 + 0.25 * townNoise( p * 0.4 + vec2( t * 0.6, -t * 0.4 ) );
    townColor = vec3( 0.13, 0.11, 0.1 ) * ( 0.7 + 0.6 * lump );
    float heat = clamp( gap * ( 0.45 + bed ) + bed * lump * 0.55, 0.0, 1.0 ) * breath;
    townGlow = mix( vec3( 0.55, 0.05, 0.005 ), vec3( 2.2, 0.95, 0.22 ), heat * heat ) * heat;
  } else if ( vTownCode.z > 0.3 ) {
    // Tongues of flame: a card cut out by rising noise.
    vec2 p = vTownUv;
    float seed = floor( vTownPos.x * 2.0 ) * 3.1;
    float sway = townNoise( vec2( p.x * 3.0 + seed, p.y * 2.2 - t * 1.9 ) ) - 0.5;
    float lick = townNoise( vec2( p.x * 7.0 + seed, p.y * 3.0 - t * 3.1 ) );
    float tongues = 0.55 + 0.45 * sin( p.x * 13.0 + sway * 5.0 + seed );
    float reach = ( 1.0 - pow( abs( p.x - 0.5 + sway * 0.35 * p.y ) * 2.0, 1.8 ) ) * ( 0.55 + 0.45 * tongues ) * ( 0.7 + 0.5 * lick );
    float body = reach - p.y;
    if ( body < 0.02 ) discard;
    float core = smoothstep( 0.02, 0.5, body );
    townColor = vec3( 0.0 );
    townGlow = mix( vec3( 1.0, 0.12, 0.01 ), vec3( 2.6, 1.35, 0.4 ), core ) * ( 0.7 + 0.6 * core ) * flicker;
  } else {
    // Sooty stones lit by the fire, brightest just above the coals.
    vec2 p = vec2( vTownPos.x + vTownPos.z, vTownPos.y ) * vec2( 2.6, 5.2 );
    p.x += 0.5 * mod( floor( p.y ), 2.0 );
    vec2 joint = min( fract( p ), 1.0 - fract( p ) );
    float stone = smoothstep( 0.02, 0.09, min( joint.x * 1.9, joint.y ) ) * ( 0.75 + 0.5 * townHash( floor( p ) ) );
    townColor = townTintC * 0.34 * ( 0.35 + 0.65 * stone );
    float lit = ( 1.0 - smoothstep( 0.05, 0.95, vTownUv.y ) ) * ( 1.0 - 0.5 * abs( vTownUv.x - 0.5 ) * 2.0 );
    townGlow = vec3( 1.0, 0.33, 0.07 ) * lit * ( 0.25 + 0.75 * stone ) * flicker * 0.85;
  }
} else if ( townIs( ${kind('lamp')} ) ) {
  townGlow = pow( townTintC, vec3( 2.2 ) ) * vec3( 1.0, 0.72, 0.42 ) * townLights * ( 1.6 + 1.6 * vTownCode.z );
  townColor = mix( townTintC * 0.75, townTintC, vTownCode.z );
  if ( vTownCode.z < 0.01 ) {
    // A pane by day: dull amber around the dark of the cage, the sky in its upper corner.
    vec2 p = vTownUv - vec2( 0.5, 0.42 );
    float core = 1.0 - smoothstep( 0.12, 0.46, length( p * vec2( 1.0, 0.8 ) ) );
    townColor = mix( vec3( 0.6, 0.45, 0.24 ), vec3( 0.2, 0.15, 0.1 ), core );
    townColor += vec3( 0.14, 0.17, 0.19 ) * smoothstep( 0.55, 1.1, vTownUv.y + 0.5 * vTownUv.x );
    townGlow *= 0.6 + 0.9 * core;
  }
} else if ( townIs( ${kind('clock')} ) ) {
  vec2 p = ( vTownUv - 0.5 ) * 2.0;
  float r = length( p );
  if ( r > 1.0 ) discard;
  float a = atan( p.x, p.y );
  float ring = step( 0.9, r ) + step( 0.62, r ) * step( r, 0.66 );
  float hour = townGrid( a * 12.0 / 6.2831853, 0.1 ) * step( 0.69, r ) * step( r, 0.87 );
  vec2 h1 = vec2( sin( 5.1 ), cos( 5.1 ) );
  vec2 h2 = vec2( sin( 0.9 ), cos( 0.9 ) );
  float hands = step( abs( p.x * h1.y - p.y * h1.x ), 0.05 ) * step( -0.1, dot( p, h1 ) ) * step( dot( p, h1 ), 0.5 )
    + step( abs( p.x * h2.y - p.y * h2.x ), 0.035 ) * step( -0.12, dot( p, h2 ) ) * step( dot( p, h2 ), 0.8 );
  vec3 face = mix( townTintC, vec3( 0.14, 0.32, 0.48 ), step( 0.66, r ) * step( r, 0.9 ) );
  vec3 gilt = vec3( 0.9, 0.7, 0.3 );
  townColor = mix( face, gilt, clamp( ring + hour, 0.0, 1.0 ) );
  townColor = mix( townColor, vec3( 0.1, 0.1, 0.12 ), clamp( hands, 0.0, 1.0 ) );
  townGlow = pow( townColor, vec3( 2.2 ) ) * vec3( 1.0, 0.75, 0.45 ) * townLights * 0.55;
} else {
  // Stained glass: a rose of twelve petals, or leaded rows in the lancet windows.
  vec2 p = vTownUv;
  float lead;
  float cell;
  if ( vTownCode.z > 0.99 ) {
    p = ( p - 0.5 ) * 2.0;
    float r = length( p );
    float a = atan( p.x, p.y ) * 12.0 / 6.2831853;
    float inner = step( r, 0.52 );
    a = mix( a, a * 0.5, inner );
    lead = max( townGrid( a, 0.07 / max( r, 0.25 ) ), max( townGrid( r * 1.9, 0.06 ), step( 0.94, r ) ) );
    cell = floor( a + 0.5 - 0.5 ) + 17.0 * floor( r * 1.9 );
    if ( r < 0.18 ) { lead = step( 0.14, r ); cell = 3.0; }
  } else {
    lead = max( max( townGrid( p.x * 2.0, 0.05 ), townGrid( p.y * 5.0, 0.06 ) ), max( step( p.x, 0.07 ), step( 0.93, p.x ) ) );
    cell = floor( p.x * 2.0 ) + 2.0 * floor( p.y * 5.0 ) + floor( vTownCode.z * 37.0 );
  }
  float roll = townHash( vec2( cell, 4.0 ) );
  vec3 stain = roll < 0.34 ? vec3( 0.16, 0.38, 0.66 ) : roll < 0.6 ? vec3( 0.9, 0.62, 0.2 ) : roll < 0.8 ? vec3( 0.2, 0.52, 0.46 ) : vec3( 0.68, 0.2, 0.2 );
  townColor = mix( stain * 0.62 + 0.05, townTintC * 0.8, clamp( lead, 0.0, 1.0 ) );
  townGlow = pow( stain, vec3( 1.7 ) ) * townLights * 1.5 * ( 1.0 - clamp( lead, 0.0, 1.0 ) );
}
// A low orange sun multiplies clay, brick and oak into one hot red: they give up some of their own colour.
float townHot = clamp( 1.0 - 1.6 * townSun.b / max( townSun.r, 0.001 ), 0.0, 1.0 ) * step( vTownCode.x, 0.5 );
townColor = mix( townColor, vec3( dot( townColor, vec3( 0.32, 0.5, 0.18 ) ) ), 0.42 * townHot );
#ifdef TOWN_TEXTURED
townColor *= 1.0 - 0.3 * townWet * step( vTownCode.x, 0.5 );
#endif
diffuseColor.rgb = pow( clamp( townColor, 0.0, 1.0 ), vec3( 2.2 ) ) * townAo;`;

/** Light of flames on a wall (linear). */
const FIRE_LIGHT = 'vec3( 1.0, 0.43, 0.13 )';
/** After the emissive light: flames breathe slowly, daylight stands still. Both were stored as square roots. */
const FRAGMENT_ROOM = /* glsl */ `
float townBreath = 0.94 + 0.06 * sin( townClock * 5.3 + vTownPos.x * 0.4 ) * sin( townClock * 2.1 + vTownPos.z * 0.3 );
totalEmissiveRadiance += diffuseColor.rgb * ( ${FIRE_LIGHT} * ( 5.6 * vTownInside.x * vTownInside.x * townBreath )
  + TOWN_SKY * ( 1.1 * vTownInside.y * vTownInside.y ) );`;

/** `high`: the grain also tilts the normal (tiles, stones and boards catch the light). */
const FRAGMENT_NORMAL = /* glsl */ `
#ifdef TOWN_RICH
if ( townIs( ${kind('solid')} ) ) {
  float texel = max( length( dFdx( vTownUv ) ), length( dFdy( vTownUv ) ) );
  float relief = ( 1.0 - smoothstep( 0.004, 0.016, texel ) ) * ( townLayerIs( ${layer('plaster')} ) ? 0.012 : 0.03 );
  if ( relief > 0.0 ) {
    vec3 dpx = dFdx( vViewPosition );
    vec3 dpy = dFdy( vViewPosition );
    float hx = dFdx( townLumi ) * relief;
    float hy = dFdy( townLumi ) * relief;
    vec3 r1 = cross( - dpy, normal );
    vec3 r2 = cross( normal, - dpx );
    float det = dot( - dpx, r1 );
    vec3 grad = sign( det ) * ( hx * r1 + hy * r2 );
    normal = normalize( abs( det ) * normal - grad );
  }
}
#endif`;

export interface TownMaterialOptions {
  readonly uniforms: TownUniforms;
  readonly atmosphere: Pick<
    AtmosphereUniforms,
    'uNightLights' | 'uWetness' | 'uTime' | 'uSunColor'
  >;
  /** H1: the geometry carries `townInside` (`castle-light.ts`). */
  readonly room?: boolean;
}

export function createTownMaterial(options: TownMaterialOptions): MeshLambertMaterial {
  const { uniforms, atmosphere, room = false } = options;
  const material = new MeshLambertMaterial({ name: 'town:kit' });
  material.defines = {};
  const slots = uniforms.townFade.value.length;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.townLayers = uniforms.townLayers;
    shader.uniforms.townFade = uniforms.townFade;
    shader.uniforms.townNight = uniforms.townNight;
    shader.uniforms.townLights = atmosphere.uNightLights;
    shader.uniforms.townWet = atmosphere.uWetness;
    shader.uniforms.townClock = atmosphere.uTime;
    shader.uniforms.townSun = atmosphere.uSunColor;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${vertexPars(slots, room)}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${VERTEX_POLE}`)
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>\n${VERTEX_MAIN}\nvTownPos = vec4( ( modelMatrix * vec4( transformed, 1.0 ) ).xyz, townData.w * 0.01 + townLift );`,
      );
    shader.fragmentShader = smoothShadows(shader.fragmentShader, 'defined( TOWN_RICH )')
      .replace(
        '#include <common>',
        `#include <common>\n${room ? '#define TOWN_ROOM\n' : ''}${FRAGMENT_PARS}`,
      )
      .replace('#include <map_fragment>', FRAGMENT_COLOR)
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>\n${FRAGMENT_NORMAL}`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\n// Light bounced between the pale walls of a street: shaded fronts keep their colour.\ntotalEmissiveRadiance += townGlow + diffuseColor.rgb * townBounce * townSun;' +
          (room ? FRAGMENT_ROOM : ''),
      );
  };
  material.customProgramCacheKey = () => `town-kit:${slots}${room ? ':room' : ''}`;
  return material;
}

/** Sets the shader level of a material; textures need the array to be there. */
export function setTownMaterialDetail(
  material: MeshLambertMaterial,
  detail: TownDetail,
  textured: boolean,
): void {
  const defines: Record<string, number> = {};
  if (textured && detail !== 'low') defines.TOWN_TEXTURED = 1;
  if (textured && detail === 'high') defines.TOWN_RICH = 1;
  const before = Object.keys(material.defines ?? {}).join();
  material.defines = defines;
  if (Object.keys(defines).join() !== before) material.needsUpdate = true;
}
