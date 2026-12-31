/**
 * M6.2 GLSL shared by the world shaders of W3 (terrain, far terrain, water, vegetation, mountain
 * ring, docs/milestones/M6.2.md §10): hash noise, fbm, the cloud-shadow pattern and the uniform
 * declarations of the atmosphere contract (`render/atmosphere/types.ts`). The uniform OBJECTS are
 * the atmosphere's (`bindAtmosphereUniforms`), so the day cycle, clouds, wind and rain reach every
 * material without copies.
 *
 * Cloud shadows: W4's global fog chunk (`atmosphere/height-fog.ts`) already darkens the sun light
 * of EVERY lit material under its clouds (height fog only), so the world shaders never multiply
 * their diffuse light again; extra sun terms (wet sheen, water glitter) use `W_CLOUD(xz)`, which
 * is W4's `ronnageCloudShadow` with height fog and 1 otherwise (a macro: the fog pars that define
 * it come after `#include <common>`, where these chunks are inserted).
 */
import type { WebGLProgramParametersWithUniforms } from 'three';
import type { AtmosphereUniforms } from '../atmosphere';
import { NOISE_CELLS, noiseTexture } from './noise-texture';

/**
 * Uniform declarations of the atmosphere contract (fragment and vertex safe). Declared with a `w`
 * prefix (`wSunDirection` ← `uSunDirection`) so they never clash with declarations W4's global
 * fog chunk may add for the same atmosphere uniforms; `bindAtmosphereUniforms` maps the names.
 */
export const ATMOSPHERE_UNIFORMS_GLSL = `
uniform vec3 wSunDirection;
uniform vec3 wSunColor;
uniform vec2 wCloudOffset;
uniform float wCloudScale;
uniform float wCloudCoverage;
uniform float wCloudShadow;
uniform float wTime;
uniform vec3 wWind;
uniform float wNightLights;
uniform float wWetness;
`;

/** sRGB channel (0–255) to linear. */
const toLinear = (c: number): number => {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};
const hexLinear = (hex: number): readonly [number, number, number] => [
  toLinear((hex >> 16) & 255),
  toLinear((hex >> 8) & 255),
  toLinear(hex & 255),
];
const vec3Of = (c: readonly [number, number, number]): string =>
  `vec3(${c.map((v) => v.toFixed(4)).join(', ')})`;
/** Round 3 rock palette: sandstone base, grey top (sRGB #8a7058 → #9a9aa2), and its height span. */
export const ROCK_SAND_LINEAR = hexLinear(0x8a7058);
// The grey is a little darker than the art direction's #9a9aa2 (albedo, not the final pixel): under
// the noon sun the summits otherwise bleached to paper white.
export const ROCK_GREY_LINEAR = hexLinear(0x86878f);
export const ROCK_PALETTE_Y: readonly [number, number] = [10, 150];
/** Round 4: grey granite of broad rock regions (sRGB #7d7a76) and the cool blue-grey of the peaks. */
export const ROCK_GRANITE_LINEAR = hexLinear(0x7d7a76);
export const ROCK_COOL_LINEAR = hexLinear(0x7c8494);
export const ROCK_COOL_Y: readonly [number, number] = [55, 120];

/**
 * Noise whose cell follows the pixel: the lattices of level `i` and `i + 1` cross-faded by `f` (floor and
 * fraction of a log2 of metres per pixel). Both taps share ONE offset: the coarse lattice of a level is
 * the fine one of the next, otherwise the pattern jumps on circles around the camera. Needs `WORLD_NOISE_GLSL`.
 */
export const zoomNoiseGlsl = (at: string, i: string, f: string): string =>
  `mix(wNoise(${at} * exp2(-${i}) + 3.3), wNoise(${at} * exp2(-${i} - 1.0) + 3.3), ${f})`;

/**
 * The four corners of a cell worked out in the shader. `wHash4` is `wHash` of the corners (x.x, y.x), (x.y, y.x), (x.x, y.y), (x.y, y.y): they share
 * their columns and rows, which saves half of the work. The sum stays a `dot`: added in another order a corner right where `fract` jumps would move.
 */
const COMPUTED_NOISE_GLSL = `
vec4 wHash4(vec4 a, vec4 b) {
  vec4 za = a + 33.33;
  vec4 zb = b + 33.33;
  vec4 s = vec4(dot(vec3(a.x, b.x, a.x), vec3(zb.x, za.xx)), dot(vec3(a.y, b.y, a.y), vec3(zb.y, za.yy)),
                dot(vec3(a.z, b.z, a.z), vec3(zb.z, za.zz)), dot(vec3(a.w, b.w, a.w), vec3(zb.w, za.ww)));
  vec4 as = a + s;
  return fract((as + (b + s)) * as);
}
float wNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  vec4 c = fract(vec4(i, i + 1.0) * 0.1031);
  vec4 h = wHash4(c.xzxz, c.yyww);
  vec2 m = mix(h.xz, h.yw, u.x);
  return mix(m.x, m.y, u.y);
}`;

/** The same corners read from `noiseTexture()` in one tap: the filter of the card mixes them. */
const bakedNoise = (name: string): string => `
uniform sampler2D wNoiseMap;
float ${name}(vec2 p) {
  vec2 i = floor(p);
  vec2 f = p - i;
  return textureLod(wNoiseMap, (i + 0.5 + f * f * (3.0 - 2.0 * f)) / ${NOISE_CELLS}.0, 0.0).r;
}`;

const noiseChunk = (noise: string): string => `
float wHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}${noise}
float wFbm(vec2 p) {
  float sum = 0.0;
  float amp = 0.5;
  for (int i = 0; i < 4; i++) {
    sum += amp * wNoise(p);
    p = mat2(1.6, 1.2, -1.2, 1.6) * p + 7.13;
    amp *= 0.5;
  }
  return sum / 0.9375;
}
// Round 2 rock forms (terrain cliffs and the mountain ring): strata bands with thin dark partings
// every \`period\` metres (warped, each band its own tone), chipped facets from a value-noise
// gradient on the face plane and rounded band lips. Returns the albedo factor; \`bump\` is a
// world-space vector to add to the normal (the caller scales and fades it). \`px\` = metres per
// pixel (derivatives taken by the caller outside any branch).
// Side-projected value noise of a steep face: the zy and xy planes blended by the normal (no
// rotating face frame: a frame from the normal compresses noise on cones far from the origin).
float wSideNoise(vec3 p, vec2 w) {
  // Faces mostly along one axis take one tap (most rock pixels); only diagonals blend two.
  if (w.x > 0.88) return wNoise(p.zy);
  if (w.y > 0.88) return wNoise(p.xy);
  return w.x * wNoise(p.zy) + w.y * wNoise(p.xy);
}
// \`facets\` 0 = strata and band tones only (cheap: the lite terrain of medium).
float wRockFormQ(vec3 p, vec3 N, float period, float px, float facets, out vec3 bump) {
  vec2 t2 = vec2(-N.z, N.x);
  float tl = length(t2);
  vec3 T = tl > 1e-3 ? vec3(t2.x, 0.0, t2.y) / tl : vec3(1.0, 0.0, 0.0);
  vec3 B = cross(N, T);
  B = B.y < 0.0 ? -B : B;
  vec2 sw = vec2(N.x * N.x, N.z * N.z) + 1e-4;
  sw /= sw.x + sw.y;
  // Round 4: the bands dip (±8 m over ~90 m) and their spacing varies ±25 % over ~60 m, so they
  // never run parallel across a whole face (no layer cake / topographic model look).
  // The small 9 m warp is gone (it bent the partings into worm-like squiggles on smooth walls).
  float sY = p.y + 2.5 * wNoise(p.xz / 23.0) + 16.0 * (wNoise(p.xz / 90.0 + 4.1) - 0.5);
  period *= 0.75 + 0.5 * wNoise(p.xz / 60.0 + 8.3);
  float s = sY / period;
  float band = floor(s);
  float f = s - band;
  float fw = px / period;
  float d = min(f, 1.0 - f);
  float parting = (1.0 - smoothstep(0.02, 0.02 + 1.5 * fw, d)) * (1.0 - smoothstep(0.12, 0.3, fw));
  // Round 4: softer band tones (0.9–1.08, was 0.8–1.14): the fractures carry the structure.
  float tone = 0.9 + 0.18 * wHash(vec2(band, 3.7));
  // Partings: not every band, broken along their length, some thicker.
  if (parting > 0.001) parting *= step(0.3, wHash(vec2(band, 9.1))) * smoothstep(0.35, 0.6, wSideNoise(vec3(p.x / 9.0, band * 2.3, p.z / 9.0), sw));
  // Blocky facets: big joints (~7 m) plus small chips (~2 m), squashed along the strata.
  float detail = (1.0 - smoothstep(0.25, 0.9, px)) * facets;
  float chips = (1.0 - smoothstep(0.08, 0.3, px)) * facets;
  float n0 = 0.5;
  float nu = 0.5;
  float nv = 0.5;
  if (detail > 0.01) {
    vec3 q = vec3(p.x / 7.0 + band * 1.73, sY / 3.2, p.z / 7.0 - band * 0.91);
    float e = 0.3;
    n0 = wSideNoise(q, sw);
    nu = wSideNoise(q + T * e, sw);
    nv = wSideNoise(q + vec3(0.0, e, 0.0), sw);
  }
  float c0 = 0.5;
  float cu = 0.5;
  if (chips > 0.01) {
    vec3 c = vec3(p.x / 2.2, sY / 1.4, p.z / 2.2) + 5.1;
    c0 = wSideNoise(c, sw);
    cu = wSideNoise(c + T * 0.35, sw);
  }
  float lip = smoothstep(0.8, 1.0, f) - 0.7 * (1.0 - smoothstep(0.0, 0.12, f));
  bump = (T * ((n0 - nu) * 2.4 + (c0 - cu) * 0.9 * chips) + B * (n0 - nv) * 2.0) * detail
    + B * lip * 0.15 * (1.0 - smoothstep(0.1, 0.35, fw));
  float joints = 1.0 - 0.35 * smoothstep(0.6, 0.78, n0) * detail;
  // Round 4: partings at a third of their round 2 darkness (0.11, was 0.34).
  return tone * joints * (1.0 - 0.11 * parting) * (0.8 + 0.4 * n0 + 0.16 * (c0 - 0.5) * chips);
}
float wRockForm(vec3 p, vec3 N, float period, float px, out vec3 bump) {
  return wRockFormQ(p, N, period, px, 1.0, bump);
}
// Round 3 unified rock palette of every region (linear): warm sandstone low, cool grey high
// (in-zone cliffs, far mesh and the mountain ring share it). \`n\` (0–1 noise) wobbles the border.
// Round 4: \`p\` is the world position. Broad regions (~260 m) of grey granite break the one
// red-brown sandstone, and above ~55 m the rock cools to blue-grey, so far peaks
// separate from the near sandstone.
vec3 wRockPalette(vec3 p, float n) {
  float y = p.y;
  float t = smoothstep(${ROCK_PALETTE_Y[0].toFixed(1)}, ${ROCK_PALETTE_Y[1].toFixed(1)}, y + (n - 0.5) * 34.0);
  vec3 low = mix(${vec3Of(ROCK_SAND_LINEAR)}, ${vec3Of(ROCK_GRANITE_LINEAR)}, smoothstep(0.42, 0.7, wNoise(p.xz / 260.0 + 2.7)) * 0.85);
  vec3 c = mix(low, ${vec3Of(ROCK_GREY_LINEAR)}, t);
  return mix(c, ${vec3Of(ROCK_COOL_LINEAR)}, smoothstep(${ROCK_COOL_Y[0].toFixed(1)}, ${ROCK_COOL_Y[1].toFixed(1)}, y + (n - 0.5) * 30.0) * 0.8);
}
// Round 3 vertical fractures: ridged value noise in world xz, so the lines run straight down steep
// faces (no layered-cake look); 0–1, faded out where a line gets thinner than a pixel (\`px\` m).
// Round 4: the fractures dominate the strata (two octaves warped by height, wider lines);
// \`wCreviceQ\` is the one-tap version of the lite terrain (medium).
// Side-projected (the face's own horizontal axis, \`wSideNoise\`) and stretched 16× vertically,
// so the lines run straight down the faces instead of meandering iso-lines (worm squiggles).
float wCrevice(vec3 p, vec3 N, float px) {
  vec2 sw = vec2(N.x * N.x, N.z * N.z) + 1e-4;
  sw /= sw.x + sw.y;
  vec3 q = vec3(p.x * 0.08, p.y * 0.005, p.z * 0.08);
  float r = 1.0 - abs(wSideNoise(q, sw) * 2.0 - 1.0);
  float r2 = 1.0 - abs(wSideNoise(q * vec3(2.7, 1.9, 2.7) + 5.3, sw) * 2.0 - 1.0);
  return min(pow(r, 3.0) + 0.7 * pow(r2, 5.0), 1.0) * (1.0 - smoothstep(0.8, 3.0, px));
}
float wCreviceQ(vec3 p, vec3 N, float px) {
  vec2 sw = vec2(N.x * N.x, N.z * N.z) + 1e-4;
  sw /= sw.x + sw.y;
  float r = 1.0 - abs(wSideNoise(vec3(p.x * 0.08, p.y * 0.005, p.z * 0.08), sw) * 2.0 - 1.0);
  return pow(r, 3.0) * (1.0 - smoothstep(0.8, 3.0, px));
}
#if defined( USE_FOG ) && defined( FOG_EXP2 )
#define W_CLOUD(xz) ronnageCloudShadow(xz)
#else
#define W_CLOUD(xz) 1.0
#endif
`;

/** Hash, value noise, fbm and the cloud shadow (no textures). */
export const WORLD_NOISE_GLSL = noiseChunk(COMPUTED_NOISE_GLSL);
/**
 * The same for the solid ground (near tiles, far mesh, mountain ring), which asks for noise a dozen times a point: from a small texture. Needs
 * `bindNoise`. Water keeps the computed one for its waves, which would show the coarser steps of the filter, and reads only broad patches from
 * the texture (`SLOW_NOISE_GLSL`).
 */
export const GROUND_NOISE_GLSL = noiseChunk(bakedNoise('wNoise'));

/** The same read as `wNoiseSlow`, beside the computed one. Needs `bindNoise`. Never for a value that ends in a hard edge (`floor`, `step`). */
export const SLOW_NOISE_GLSL = bakedNoise('wNoiseSlow');

/** Names of the atmosphere uniforms the world shaders read. */
const ATMOSPHERE_UNIFORM_NAMES = [
  'uSunDirection',
  'uSunColor',
  'uCloudOffset',
  'uCloudScale',
  'uCloudCoverage',
  'uCloudShadow',
  'uTime',
  'uWind',
  'uNightLights',
  'uWetness',
] as const satisfies readonly (keyof AtmosphereUniforms)[];

/** Puts the atmosphere's uniform objects (by reference) into a compiling shader (`w` names). */
export function bindAtmosphereUniforms(
  shader: WebGLProgramParametersWithUniforms,
  uniforms: AtmosphereUniforms,
): void {
  for (const name of ATMOSPHERE_UNIFORM_NAMES) {
    shader.uniforms[`w${name.slice(1)}`] = uniforms[name] as { value: unknown };
  }
}

/** The texture `GROUND_NOISE_GLSL` reads. */
export function bindNoise(shader: WebGLProgramParametersWithUniforms): void {
  shader.uniforms.wNoiseMap = { value: noiseTexture() };
}

/** GLSL float literal. */
export const glslFloat = (value: number): string =>
  Number.isInteger(value) ? `${value}.0` : String(value);

/** GLSL vec3 literal of a linear colour. */
export const glslVec3 = (r: number, g: number, b: number): string =>
  `vec3(${glslFloat(r)}, ${glslFloat(g)}, ${glslFloat(b)})`;

/** Stable short hash of shader code (program cache keys). */
export function codeHash(code: string): number {
  let hash = 0;
  for (let i = 0; i < code.length; i++) hash = (Math.imul(hash, 31) + code.charCodeAt(i)) | 0;
  return hash;
}

/**
 * M4.14: the low tilt (10°) looks at the shaded side of steep rock a hundred metres away all the
 * time, where it had the hue and the brightness of the sky beside it (blue sky ambient, blue rock
 * palette of the heights, blue fog over a dark face). On steep faces:
 * - the light in the shade keeps the stone's own hue: the blue of the sky ambient and of the
 *   palette goes (`SHADE_ROCK_HUE`) and light bounced from the ground is added
 *   (`SHADE_LIFT_BOUNCE` times the sky ambient), with `SHADE_CONTRAST` for ledges and cracks;
 * - within `SHADE_FOG_M` the fog covers at most `SHADE_FOG_CAP` of the face and leans to a grey-brown
 *   dust of the same brightness (`SHADE_FOG_DUST`); behind that band it is the common fog again.
 * All of it scales with the light of the hour, so a night stays dark. Lit faces only get the fog
 * cap; `low` (linear fog) is untouched.
 */
export const SHADE_LIFT_BOUNCE = 3;
/** Share of the neutral rock hue in the shade (0 = the sky's blue, 1 = none of it). */
export const SHADE_ROCK_HUE = 0.85;
/** How much of that hue goes at night: the moonlit scene is blue as a whole. */
export const SHADE_NIGHT_HUE = 0.75;
/** Colour of the bounced light on the rock (linear, luma about 1). */
const SHADE_WARM: readonly [number, number, number] = [1.2, 0.98, 0.7];
/** Extra albedo contrast of a shaded face (power of the albedo over its mean). */
export const SHADE_CONTRAST = 0.5;
/** Distance band (m) over which the shade comes in. */
export const SHADE_BOUNCE_M: readonly [number, number] = [45, 130];
/**
 * M4.17: share of that lift right in front of the camera. By day a wall in its own shade was a black hole there and
 * one could not tell where the rock began; at night the near rock stays as dark as it was.
 */
export const SHADE_NEAR = 1;
/** … and the bounced light added there (times the sky ambient): a near wall fills a third of the picture. */
export const SHADE_NEAR_BOUNCE = 4;
/** Largest share of fog on a steep face, and the band (m) where the common fog takes over. */
export const SHADE_FOG_CAP = 0.2;
export const SHADE_FOG_M: readonly [number, number] = [300, 520];
/** Share of the grey-brown dust in the fog of such a face, and its tint (linear, luma about 1). */
export const SHADE_FOG_DUST = 0.7;
const SHADE_DUST: readonly [number, number, number] = [1.12, 0.98, 0.84];

/**
 * Fragment code of the lift for a material with the varyings `world` (world position) and `normal`
 * (world normal): `ambient` goes after `<lights_fragment_end>`, `fog` replaces `<fog_fragment>`.
 */
export function shadeLiftGlsl(world: string, normal: string): { ambient: string; fog: string } {
  const luma = 'vec3(0.2126, 0.7152, 0.0722)';
  const steep = `(1.0 - smoothstep(0.6, 0.88, normalize(${normal}).y))`;
  // Flat ground, which is most of the picture, has nothing to lift.
  const ifSteep = `if (normalize(${normal}).y < 0.88) {`;
  const band = ([from, to]: readonly [number, number]) =>
    `smoothstep(${glslFloat(from)}, ${glslFloat(to)}, length(cameraPosition - ${world}))`;
  const onlyHeightFog = (lines: readonly string[]) =>
    ['#if defined( USE_FOG ) && defined( FOG_EXP2 )', ...lines, '#endif'].join('\n');
  return {
    ambient: onlyHeightFog([
      ifSteep,
      `  float shadeSky = dot(reflectedLight.indirectDiffuse, ${luma});`,
      `  float shadeShadow = shadeSky / max(shadeSky + 2.0 * dot(reflectedLight.directDiffuse, ${luma}), 1e-5);`,
      `  float shadeAlbedo = dot(diffuseColor.rgb, ${luma});`,
      // The rock's own colour, without the blue of the high palette.
      `  vec3 shadeRock = mix(diffuseColor.rgb / max(shadeAlbedo, 1e-4), vec3(1.0), 0.5);`,
      `  float shadeDay = 1.0 - ${glslFloat(SHADE_NIGHT_HUE)} * clamp(wNightLights, 0.0, 1.0);`,
      '  float shadeClearDay = 1.0 - clamp(wNightLights, 0.0, 1.0);',
      `  float shadeFar = ${band(SHADE_BOUNCE_M)};`,
      `  vec3 shadeSkyHue = reflectedLight.indirectDiffuse / max(shadeSky, 1e-5);`,
      `  vec3 shadeHue = mix(shadeSkyHue, shadeRock * ${glslVec3(...SHADE_WARM)}, ${glslFloat(SHADE_ROCK_HUE)} * shadeDay);`,
      `  float shadeForm = clamp(pow(shadeAlbedo / 0.15, ${glslFloat(SHADE_CONTRAST)}), 0.35, 1.6);`,
      `  float shadeShare = shadeShadow * ${steep} * mix(${glslFloat(SHADE_NEAR)} * shadeClearDay, 1.0, shadeFar);`,
      `  reflectedLight.indirectDiffuse = mix(reflectedLight.indirectDiffuse, shadeHue * shadeSky * (1.0 + (${glslFloat(SHADE_LIFT_BOUNCE)} * (0.5 + 0.5 * shadeDay) + ${glslFloat(SHADE_NEAR_BOUNCE)} * shadeClearDay * (1.0 - shadeFar)) * shadeForm), shadeShare);`,
      '}',
    ]),
    fog: [
      onlyHeightFog(['vec3 shadeClear = gl_FragColor.rgb;']),
      '#include <fog_fragment>',
      onlyHeightFog([
        ifSteep,
        `  vec3 shadeDust = mix(fogTarget, dot(fogTarget, ${luma}) * ${glslVec3(...SHADE_DUST)}, ${glslFloat(SHADE_FOG_DUST)} * (1.0 - ${glslFloat(SHADE_NIGHT_HUE)} * clamp(wNightLights, 0.0, 1.0)));`,
        `  float shadeNear = ${steep} * (1.0 - ${band(SHADE_FOG_M)});`,
        `  gl_FragColor.rgb = mix(gl_FragColor.rgb, mix(shadeClear, shadeDust, min(fogFactor, ${glslFloat(SHADE_FOG_CAP)})), shadeNear);`,
        '}',
      ]),
    ].join('\n'),
  };
}
