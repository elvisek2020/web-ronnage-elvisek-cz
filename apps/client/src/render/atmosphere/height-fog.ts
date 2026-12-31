/**
 * M6.2 exponential height fog and cloud shadows (docs/milestones/M6.2.md §11.4, ADR 0041).
 *
 * ONE global patch of three's `fog_*` shader chunks (installed once when this module loads, before
 * any program compiles). With `scene.fog` a `FogExp2` (`fogMode: 'height'`) every fogged material
 * gets:
 *
 * - exponential height fog: density × exp(−(y − base) / falloff) integrated along the view ray
 *   (closed form), plus a thin distance haze so far ridges keep some aerial perspective; the haze
 *   thins with the target's altitude (`HAZE_ALTITUDE_M`), so the fog is ordered by distance and
 *   height for EVERY material (terrain, mountain ring, waterfalls, props; no per-material caps);
 * - in-scattering towards the sun (`sun_scatter`): the fog brightens towards the sun's glow colour;
 * - a smooth fade to the fog colour before the camera's far plane (no popping at the far end);
 * - cloud shadows on the sun light (directional light 0, the shadow caster) of every lit material.
 *
 * `scene.fog` as a linear `Fog` (`low`) keeps three's cheap linear fog unchanged.
 *
 * The extra parameters are `Float32Array` uniforms added to `UniformsLib.fog` and to every
 * `ShaderLib` entry that has fog. three's `cloneUniforms` copies typed arrays by reference, so all
 * materials share them and the atmosphere updates them once per frame without recompiles. A
 * material without these uniforms reads zeros, which turns every extra off (plain exp fog).
 *
 * W3's custom ShaderMaterials: merge `UniformsLib.fog`, set `fog: true` and include the four fog
 * chunks as usual; `CLOUD_SHADOW_GLSL` / `ronnageCloudShadow(xz)` is available in their fragment
 * shader after `#include <fog_pars_fragment>` when fog is on.
 */
import { ShaderChunk, ShaderLib, UniformsLib } from 'three';

/**
 * Shared fog parameters (read by every fogged shader):
 * - `params`: x = 1 / height falloff (1/m), y = base height (m), z = sun scatter (0–1),
 *   w = distance haze floor (share of the ground density applied at any height);
 * - `sun`: xyz = unit vector towards the sun, w = far fade end (m; 0 = no far fade);
 * - `scatter`: rgb = in-scattering colour (already in the output space of the current pass),
 *   w = cloud coverage 0–1;
 * - `clouds`: xy = cloud offset (m), z = 1 / cloud cell size (1/m), w = cloud shadow strength.
 */
export interface HeightFogUniforms {
  readonly params: Float32Array;
  readonly sun: Float32Array;
  readonly scatter: Float32Array;
  readonly clouds: Float32Array;
  /** x = fog start distance (m; the near scene stays crisp), yzw reserved. */
  readonly extra: Float32Array;
  /**
   * Round 2 aerial perspective: rgb = sky horizon colour (output space of the pass, like
   * `scatter`), w = aerial perspective floor (least fog share at `AERIAL_FAR_M`; 0 = off).
   */
  readonly horizon: Float32Array;
}

const shared: HeightFogUniforms = {
  params: new Float32Array(4),
  sun: new Float32Array(4),
  scatter: new Float32Array(4),
  clouds: new Float32Array(4),
  extra: new Float32Array(4),
  horizon: new Float32Array(4),
};

/** Height of the cloud layer above the ground (m): sky clouds and ground shadows use one plane. */
export const CLOUD_LAYER_HEIGHT_M = 620;

/**
 * Value-noise fbm of the cloud layer and the cloud shadow factor. Shared by the fog chunk (sun
 * shadows on lit materials), the sky dome (the clouds themselves) and W3's terrain/water shaders.
 * Uses `ronnageFogScatter.w` (coverage) and `ronnageFogClouds` (offset, 1/scale, strength).
 */
export const CLOUD_SHADOW_GLSL = /* glsl */ `
#ifndef RONNAGE_CLOUD_GLSL
#define RONNAGE_CLOUD_GLSL
// In-scattering lobe towards the sun (fog and sky share it): broad warm haze + tight glow.
float ronnageScatterLobe( float mu ) {
  float m = max( mu, 0.0 );
  // Round 4: a tighter lobe (the warm tint only blooms towards the sun).
  float m2 = m * m;
  return 0.35 * m2 * m2 * m + 0.65 * pow( m, 18.0 );
}
float ronnageHash12( vec2 p ) {
  vec3 p3 = fract( vec3( p.xyx ) * 0.1031 );
  p3 += dot( p3, p3.yzx + 33.33 );
  return fract( ( p3.x + p3.y ) * p3.z );
}
float ronnageValueNoise( vec2 p ) {
  vec2 i = floor( p );
  vec2 f = fract( p );
  vec2 u = f * f * ( 3.0 - 2.0 * f );
  float a = ronnageHash12( i );
  float b = ronnageHash12( i + vec2( 1.0, 0.0 ) );
  float c = ronnageHash12( i + vec2( 0.0, 1.0 ) );
  float d = ronnageHash12( i + vec2( 1.0, 1.0 ) );
  return mix( mix( a, b, u.x ), mix( c, d, u.x ), u.y );
}
// Cloud density 0-1 of the cloud layer above world point xz (octaves: 2 for shadows, 4 for the sky).
float ronnageCloudDensity( vec2 xz, vec2 offset, float invScale, float coverage, int octaves ) {
  vec2 p = ( xz + offset ) * invScale;
  // Domain warp: billowing shapes instead of plain value-noise blobs. Round 2: the ground shadows
  // (2 octaves, every lit pixel of every material) warp with ONE noise along a fixed diagonal,
  // the sky (4 octaves) keeps the full warp.
  if ( octaves > 2 ) {
    p += vec2( ronnageValueNoise( p * 0.7 + 3.1 ), ronnageValueNoise( p * 0.7 - 5.7 ) ) * 0.9;
  } else {
    p += vec2( 0.8, -0.6 ) * ( ronnageValueNoise( p * 0.7 + 3.1 ) - 0.5 ) * 1.8;
  }
  float sum = 0.0;
  float amp = 0.55;
  float norm = 0.0;
  for ( int i = 0; i < 5; i ++ ) {
    if ( i >= octaves ) break;
    sum += ronnageValueNoise( p ) * amp;
    norm += amp;
    p = mat2( 1.6, 1.2, -1.2, 1.6 ) * p + vec2( 17.3, 9.1 );
    amp *= 0.5;
  }
  float n = sum / norm;
  // fbm values cluster around 0.5: map the coverage to a threshold near that quantile.
  float lo = 0.5 + ( 0.5 - coverage ) * 0.55;
  return smoothstep( lo, lo + 0.16, n );
}
#endif
`;

/** The cloud shadow helper inside the patched fog pars (only with height fog). */
const CLOUD_SHADOW_FN = /* glsl */ `
// Round 1: the shadow ray starts at the point's own height, so steep faces get sheared shadows
// instead of vertical stripes (one xz per pixel column), and low suns soften the shadows.
float ronnageCloudShadowAt( vec3 p ) {
  if ( ronnageFogClouds.w <= 0.0 || ronnageFogClouds.z <= 0.0 ) return 1.0;
  float sunY = max( ronnageFogSun.y, 0.05 );
  vec2 along = ronnageFogSun.xz / sunY * max( ${CLOUD_LAYER_HEIGHT_M.toFixed(1)} - p.y, 0.0 );
  float c = ronnageCloudDensity( p.xz + along, ronnageFogClouds.xy, ronnageFogClouds.z, ronnageFogScatter.w, 2 );
  return 1.0 - c * ronnageFogClouds.w * smoothstep( 0.05, 0.3, ronnageFogSun.y );
}
float ronnageCloudShadow( vec2 xz ) {
  return ronnageCloudShadowAt( vec3( xz.x, 0.0, xz.y ) );
}
`;

const FOG_PARS_VERTEX = /* glsl */ `
#ifdef USE_FOG
	varying float vFogDepth;
	#ifdef FOG_EXP2
		varying vec3 vFogWorldPosition;
	#endif
#endif
`;

const FOG_VERTEX = /* glsl */ `
#ifdef USE_FOG
	vFogDepth = - mvPosition.z;
	#ifdef FOG_EXP2
		// World position from the view-space one (the view matrix is rigid: R^T (v - t)).
		vFogWorldPosition = ( mvPosition.xyz - viewMatrix[ 3 ].xyz ) * mat3( viewMatrix );
	#endif
#endif
`;

/**
 * The distance haze falls to 1/e every HAZE_ALTITUDE_M metres above the fog base (m). Round 2:
 * 450 (was 160), so summits pick up haze like their feet instead of floating crisp above a band.
 */
export const HAZE_ALTITUDE_M = 450;
/**
 * Round 2 aerial perspective: from `AERIAL_NEAR_M` the fog share never drops below the floor
 * (`horizon.w`) ramped up to `AERIAL_FAR_M`; far points also take the sky's horizon colour instead
 * of the (greyer) fog colour between `HORIZON_BLEND_M`.
 */
export const AERIAL_NEAR_M = 140;
export const AERIAL_FAR_M = 1000;
export const HORIZON_BLEND_M: readonly [number, number] = [400, 1200];
/**
 * Round 3: terrain this high above the fog base (m) keeps at least `1 − SUMMIT_FOG_CAP` of its
 * own colour (the far fade at the view distance still applies).
 */
export const SUMMIT_FOG_CAP = 0.72;
/**
 * Round 4: the cap ramps in over 50–210 m (was 120–190 m): foothills in front of the massif no
 * longer drown in fog while the summits behind them stay clear (the hard "skirt" at the feet).
 */
export const SUMMIT_CAP_Y: readonly [number, number] = [50, 210];
/** Round 4: near-field chroma boost and the distance band (m) where it fades out. */
export const NEAR_CHROMA_BOOST = 0.1;
export const NEAR_CHROMA_M: readonly [number, number] = [150, 260];
/** Round 4: share of the (cooler) horizon colour in the fog looking away from the sun. */
export const FOG_COOL_AWAY = 0.45;
/** Largest share of the horizon colour in the far fog. */
export const HORIZON_BLEND_MAX = 0.65;

const FOG_PARS_FRAGMENT = /* glsl */ `
#ifdef USE_FOG
	uniform vec3 fogColor;
	varying float vFogDepth;
	#ifdef FOG_EXP2
		uniform float fogDensity;
		uniform vec4 ronnageFogParams;
		uniform vec4 ronnageFogSun;
		uniform vec4 ronnageFogScatter;
		uniform vec4 ronnageFogClouds;
		uniform vec4 ronnageFogExtra;
		uniform vec4 ronnageFogHorizon;
		varying vec3 vFogWorldPosition;
		${CLOUD_SHADOW_GLSL}
		${CLOUD_SHADOW_FN}
		// Fog amount 0-1 along the ray camera -> worldPos; sunAmount = in-scattering weight.
		float ronnageHeightFog( vec3 worldPos, out float sunAmount ) {
			vec3 ray = worldPos - cameraPosition;
			float dist = length( ray );
			float b = ronnageFogParams.x;
			float camH = max( cameraPosition.y - ronnageFogParams.y, -40.0 );
			float k = b * ray.y;
			float shape = abs( k ) > 1e-4 ? ( 1.0 - exp( - k ) ) / k : 1.0 - 0.5 * k;
			// Round 1: the distance haze thins with the altitude of the target too (thin mountain air),
			// so summits clear by themselves and the fog stays ordered by distance (no per-material caps).
			float pointH = max( worldPos.y - ronnageFogParams.y, 0.0 );
			float haze = ronnageFogParams.w * exp( - pointH * ${(1 / HAZE_ALTITUDE_M).toFixed(5)} );
			float od = fogDensity * max( dist - ronnageFogExtra.x, 0.0 ) * ( exp( - b * camH ) * shape + haze );
			float fog = 1.0 - exp( - od );
			// Round 2: aerial perspective floor (far ridges are always partly hazed).
			fog = max( fog, ronnageFogHorizon.w * smoothstep( ${AERIAL_NEAR_M.toFixed(1)}, ${AERIAL_FAR_M.toFixed(1)}, dist ) );
			// Round 3: summits keep at least ${Math.round((1 - SUMMIT_FOG_CAP) * 100)} % of their own colour (no bleached paper ridges).
			fog = min( fog, 1.0 - ${(1 - SUMMIT_FOG_CAP).toFixed(2)} * smoothstep( ${SUMMIT_CAP_Y[0].toFixed(1)}, ${SUMMIT_CAP_Y[1].toFixed(1)}, pointH ) );
			if ( ronnageFogSun.w > 0.0 ) fog = max( fog, smoothstep( ronnageFogSun.w * 0.72, ronnageFogSun.w, dist ) );
			vec3 dir = ray / max( dist, 1e-3 );
			sunAmount = ronnageScatterLobe( dot( dir, ronnageFogSun.xyz ) ) * ronnageFogParams.z;
			return fog;
		}
	#else
		uniform float fogNear;
		uniform float fogFar;
	#endif
#endif
`;

const FOG_FRAGMENT = /* glsl */ `
#ifdef USE_FOG
	#ifdef FOG_EXP2
		float fogSunAmount = 0.0;
		float fogFactor = ronnageHeightFog( vFogWorldPosition, fogSunAmount );
		// Round 2: far fog leans towards the sky's horizon colour (peaks take the sky, not grey).
		float fogDist = length( vFogWorldPosition - cameraPosition );
		float fogHorizon = ronnageFogHorizon.w > 0.0 ? ${HORIZON_BLEND_MAX.toFixed(2)} * smoothstep( ${HORIZON_BLEND_M[0].toFixed(1)}, ${HORIZON_BLEND_M[1].toFixed(1)}, fogDist ) : 0.0;
		vec3 fogBase = mix( fogColor, ronnageFogHorizon.rgb, fogHorizon );
		// Round 4: away from the sun the haze takes the cooler sky horizon colour (warm/cool
		// separation instead of one wash per scene).
		float fogAway = 1.0 - smoothstep( -0.25, 0.65, dot( ( vFogWorldPosition - cameraPosition ) / max( fogDist, 1e-3 ), ronnageFogSun.xyz ) );
		fogBase = mix( fogBase, ronnageFogHorizon.rgb * vec3( 0.94, 0.98, 1.06 ), ${FOG_COOL_AWAY.toFixed(2)} * fogAway * step( 0.0001, ronnageFogHorizon.w ) );
		vec3 fogTarget = mix( fogBase, ronnageFogScatter.rgb, clamp( fogSunAmount, 0.0, 1.0 ) );
		// Round 4: depth-based saturation retention: the first ~${NEAR_CHROMA_M[0]} m keep (slightly
		// boosted) chroma, so the grade's haze never flattens the foreground.
		float fogLuma = dot( gl_FragColor.rgb, vec3( 0.2126, 0.7152, 0.0722 ) );
		gl_FragColor.rgb = max( mix( vec3( fogLuma ), gl_FragColor.rgb, 1.0 + ${NEAR_CHROMA_BOOST.toFixed(2)} * ( 1.0 - smoothstep( ${NEAR_CHROMA_M[0].toFixed(1)}, ${NEAR_CHROMA_M[1].toFixed(1)}, fogDist ) ) ), 0.0 );
		gl_FragColor.rgb = mix( gl_FragColor.rgb, fogTarget, fogFactor );
	#else
		float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
		gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );
	#endif
#endif
`;

/** Inserted before `RE_Direct` of the directional light loop: cloud shadows on light 0 (the sun). */
const CLOUD_LIGHT_HOOK = /* glsl */ `
		#if defined( USE_FOG ) && defined( FOG_EXP2 )
		if ( UNROLLED_LOOP_INDEX == 0 ) directLight.color *= ronnageCloudShadowAt( vFogWorldPosition );
		#endif
`;

/**
 * Fog of a material whose vertices lie close together (the land tiles: 1 to 2 m, a cloud is hundreds of metres wide): the vertices
 * work out the shadow of the clouds and the pixels only read it, instead of twelve hashes for every pixel of the ground. `point` =
 * world position in the vertex shader. Without the patched light chunk or without height fog nothing changes.
 */
export function cloudShadowPerVertex(
  shader: { vertexShader: string; fragmentShader: string },
  point: string,
): void {
  const lights = ShaderChunk.lights_fragment_begin;
  const perPixel = 'ronnageCloudShadowAt( vFogWorldPosition )';
  if (!lights.includes(perPixel)) return;
  const onlyHeightFog = (code: string) =>
    `#if defined( USE_FOG ) && defined( FOG_EXP2 )\n${code}\n#endif`;
  shader.vertexShader = shader.vertexShader
    .replace(
      '#include <common>',
      () =>
        `#include <common>\n${onlyHeightFog(`uniform vec4 ronnageFogSun;\nuniform vec4 ronnageFogScatter;\nuniform vec4 ronnageFogClouds;\nvarying float vCloudShadow;\n${CLOUD_SHADOW_GLSL}\n${CLOUD_SHADOW_FN}`)}`,
    )
    .replace(
      '#include <fog_vertex>',
      () =>
        `#include <fog_vertex>\n${onlyHeightFog(`vCloudShadow = ronnageCloudShadowAt( ${point} );`)}`,
    );
  shader.fragmentShader = shader.fragmentShader
    .replace(
      '#include <common>',
      () => `#include <common>\n${onlyHeightFog('varying float vCloudShadow;')}`,
    )
    .replace('#include <lights_fragment_begin>', () => lights.replace(perPixel, 'vCloudShadow'));
}

/** Anchor of the directional light loop's direct lighting call in `lights_fragment_begin`. */
const DIRECTIONAL_ANCHOR =
  'RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );';

/** Marker so the patch is idempotent (HMR, tests). */
const PATCH_MARKER = '// ronnage-height-fog';

let installed = false;

/** Adds the shared typed-array uniforms to a uniforms object that has three's fog uniforms. */
function addFogUniforms(uniforms: Record<string, { value: unknown }>): void {
  uniforms.ronnageFogParams = { value: shared.params };
  uniforms.ronnageFogSun = { value: shared.sun };
  uniforms.ronnageFogScatter = { value: shared.scatter };
  uniforms.ronnageFogClouds = { value: shared.clouds };
  uniforms.ronnageFogExtra = { value: shared.extra };
  uniforms.ronnageFogHorizon = { value: shared.horizon };
}

/**
 * Patches the fog and light chunks and registers the shared uniforms (idempotent). Returns the
 * shared uniform arrays. Called on import of the atmosphere module.
 */
export function installHeightFog(): HeightFogUniforms {
  if (installed) return shared;
  installed = true;
  const chunks = ShaderChunk as unknown as Record<string, string>;
  chunks.fog_pars_vertex = FOG_PARS_VERTEX;
  chunks.fog_vertex = FOG_VERTEX;
  chunks.fog_pars_fragment = `${PATCH_MARKER}\n${FOG_PARS_FRAGMENT}`;
  chunks.fog_fragment = FOG_FRAGMENT;
  const lights = chunks.lights_fragment_begin ?? '';
  const directional = lights.indexOf('directionalLights[ i ]');
  const anchor = directional < 0 ? -1 : lights.indexOf(DIRECTIONAL_ANCHOR, directional);
  if (anchor >= 0 && !lights.includes('ronnageCloudShadow')) {
    chunks.lights_fragment_begin = `${lights.slice(0, anchor)}${CLOUD_LIGHT_HOOK}\t\t${lights.slice(anchor)}`;
  }
  addFogUniforms(UniformsLib.fog);
  for (const shader of Object.values(ShaderLib)) {
    const uniforms = shader.uniforms as Record<string, { value: unknown }>;
    if ('fogDensity' in uniforms) addFogUniforms(uniforms);
  }
  return shared;
}

/** The shared fog uniforms (installs the patch if needed). */
export function heightFogUniforms(): HeightFogUniforms {
  return installHeightFog();
}

/** Whether the chunks are patched (tests). */
export function heightFogInstalled(): boolean {
  const chunk = (ShaderChunk as unknown as Record<string, string | undefined>).fog_pars_fragment;
  return installed && (chunk ?? '').includes(PATCH_MARKER);
}

/** CPU twin of `ronnageScatterLobe` (tests). Pure. */
export function scatterLobe(mu: number): number {
  const m = Math.max(mu, 0);
  return 0.35 * m ** 5 + 0.65 * Math.pow(m, 18);
}

/**
 * CPU twin of the shader's fog amount for a ray from a camera at height `camY` to a point
 * `dist` metres away and `dy` metres higher (tests, tuning). Pure.
 */
export function heightFogAmount(options: {
  density: number;
  falloffM: number;
  baseY: number;
  hazeFloor: number;
  /** Fog start distance (m), default 0. */
  startM?: number;
  camY: number;
  dist: number;
  dy: number;
  fadeEndM?: number;
  /** Aerial perspective floor (round 2), default 0. */
  aerialFloor?: number;
}): number {
  const b = options.falloffM > 0 ? 1 / options.falloffM : 0;
  const camH = Math.max(options.camY - options.baseY, -40);
  const k = b * options.dy;
  const shape = Math.abs(k) > 1e-4 ? (1 - Math.exp(-k)) / k : 1 - 0.5 * k;
  const travelled = Math.max(options.dist - (options.startM ?? 0), 0);
  const pointH = Math.max(options.camY + options.dy - options.baseY, 0);
  const haze = options.hazeFloor * Math.exp(-pointH / HAZE_ALTITUDE_M);
  const od = options.density * travelled * (Math.exp(-b * camH) * shape + haze);
  let fog = 1 - Math.exp(-od);
  const floor = options.aerialFloor ?? 0;
  if (floor > 0) {
    const t = Math.min(
      Math.max((options.dist - AERIAL_NEAR_M) / (AERIAL_FAR_M - AERIAL_NEAR_M), 0),
      1,
    );
    fog = Math.max(fog, floor * t * t * (3 - 2 * t));
  }
  {
    const t = Math.min(
      Math.max((pointH - SUMMIT_CAP_Y[0]) / (SUMMIT_CAP_Y[1] - SUMMIT_CAP_Y[0]), 0),
      1,
    );
    fog = Math.min(fog, 1 - (1 - SUMMIT_FOG_CAP) * t * t * (3 - 2 * t));
  }
  const end = options.fadeEndM ?? 0;
  if (end > 0) {
    const x = Math.min(Math.max((options.dist - end * 0.72) / (end * 0.28), 0), 1);
    fog = Math.max(fog, x * x * (3 - 2 * x));
  }
  return fog;
}

installHeightFog();
