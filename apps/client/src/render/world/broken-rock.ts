/**
 * Broken rock (docs/modules/client-castle.md „Skála“, client-render-world.md „Vodopády“): how far the blocks of a cliff stand out of it and the
 * material they are drawn with, in the stone of the mountains around. Shared by the rock under the castle (`town/castle-crag.ts`) and the rock
 * the waterfalls pour over (`cliff-fall.ts`). Pure but for the material.
 */
import { MeshLambertMaterial } from 'three';
import type { AtmosphereUniforms } from '../atmosphere';
import { hash01, valueNoise } from './ground-palette';
import {
  ATMOSPHERE_UNIFORMS_GLSL,
  WORLD_NOISE_GLSL,
  bindAtmosphereUniforms,
  shadeLiftGlsl,
} from './shader-chunks';

/** Size of the blocks: width, height (m). */
const BLOCK_M = 2.9;
const COURSE_M = 2.4;

const smooth = (a: number, b: number, t: number) => {
  const s = Math.min(Math.max((t - a) / (b - a), 0), 1);
  return s * s * (3 - 2 * s);
};

/**
 * How far the rock stands out at a point of the drop: a share of the room it has there, always between 0 and 1 and never cut off, so no
 * stretch of a cliff is ever flat; and how light its block is.
 */
export function broken(s: number, y: number): { readonly share: number; readonly tone: number } {
  // Buttresses and gullies over the whole height, running a little askew.
  const along = s + 0.3 * y;
  const buttress = valueNoise(along / 6.5, y / 30, 915) - 0.5;
  const gully = 1 - smooth(0, 0.4, Math.abs(valueNoise(along / 5.3 + 7.7, y / 40, 917) - 0.5) * 2);
  // Columns of blocks, each broken off at heights of its own, so no course runs on.
  const askew = along + 1.1 * (valueNoise(s / 3.3, y / 4.1, 913) - 0.5);
  const column = Math.floor(askew / BLOCK_M);
  const tall = COURSE_M * (0.7 + 0.8 * hash01(column, 5, 912));
  const lifted = y / tall + hash01(column, 3, 912);
  const course = Math.floor(lifted);
  const own = hash01(column, course, 914);
  // A block leans back towards its upper edge and overhangs a little at the lower one.
  const lean = 0.5 - (lifted - course);
  // Smaller ones broken out of them, so no big one is a plain slab.
  const small = hash01(Math.floor(askew / 1.45), Math.floor(y / 1.3 + 0.5 * column), 916) - 0.5;
  const chips = valueNoise(s / 1.6, y / 1.3, 916) - 0.5;
  const out =
    2.4 * buttress - 0.8 * gully + 3 * (own - 0.5) + 0.5 * lean + 1.8 * small + 0.6 * chips;
  return { share: 0.5 + 0.5 * Math.tanh(1.25 * out + 0.1), tone: own };
}

const colorGlsl = (wetGlsl: string, paleGlsl: string, merges: boolean): string =>
  [
    '#include <color_fragment>',
    'vec3 cragBump = vec3(0.0);',
    'vec3 cragN = normalize(cross(dFdx(vCragAt), dFdy(vCragAt)));',
    'cragN *= sign(dot(cragN, cameraPosition - vCragAt));',
    // At its rim the rock is lit like the land it sinks into, not block by block.
    merges ? 'cragN = normalize(mix(cragN, normalize(vCragLand.xyz), vCragLand.w));' : '',
    '{',
    '  float cragPx = length(fwidth(vCragAt));',
    '  float cragNear = 1.0 - smoothstep(0.2, 1.0, cragPx);',
    '  float cragSteep = smoothstep(0.85, 0.45, cragN.y);',
    // The stone of the mountains around it, streaked and cracked like theirs (`terrain-world-material.ts`).
    '  float cragForm = wRockFormQ(vCragAt, cragN, 7.5, cragPx, 1.0, cragBump);',
    // Always along the plane a face lies in: noise of an axis it hardly has is drawn out into stripes.
    '  vec2 cragSide = vec2(cragN.x * cragN.x, cragN.z * cragN.z) + 1e-4;',
    '  cragSide /= cragSide.x + cragSide.y;',
    '  float cragFlat = smoothstep(0.55, 0.85, cragN.y);',
    // Two sizes of grain, the finer one askew, or one sees the squares of the noise.
    '  vec3 cragAskew = vec3(0.8 * vCragAt.x + 0.6 * vCragAt.y, 0.8 * vCragAt.y - 0.6 * (vCragAt.x + vCragAt.z), 0.8 * vCragAt.z + 0.6 * vCragAt.y);',
    '  float cragGrain = mix(wSideNoise(vCragAt * 1.3, cragSide), wNoise(vCragAt.xz * 1.3), cragFlat) * 0.6',
    '    + mix(wSideNoise(cragAskew * 3.1 + 2.7, cragSide), wNoise(cragAskew.xz * 3.1 + 2.7), cragFlat) * 0.4;',
    '  float cragStreak = wSideNoise(vCragAt * vec3(1.0 / 1.6, 1.0 / 9.0, 1.0 / 1.6), cragSide);',
    '  vec3 cragStone = wRockPalette(vCragAt, wNoise(vCragAt.xz / 41.0 + 5.3));',
    '  cragStone *= cragForm * vCragShade * mix(1.0, 0.8 + 0.4 * cragGrain, cragNear);',
    '  cragStone *= mix(1.0, 0.82 + 0.34 * cragStreak, cragSteep);',
    '  cragStone *= mix(vec3(1.05, 1.0, 0.92), vec3(0.84, 0.88, 0.95), wNoise(vCragAt.xz / 17.0 + vCragAt.y / 13.0));',
    '  cragStone *= 1.0 - 0.65 * wCrevice(vCragAt * vec3(1.7, 1.0, 1.7), cragN, cragPx) * cragSteep;',
    // … and is the stone of the cliffs around it (`ringColorCode`, `terrain-world-material.ts`), without blocks and grain.
    merges
      ? '  vec3 cragCliff = wRockPalette(vCragAt, wNoise(vCragAt.xz / 70.0)) * cragForm * (0.92 + 0.12 * cragGrain) * (1.0 - 0.7 * wCrevice(vCragAt, cragN, cragPx) * cragSteep);\n  cragStone = mix(cragStone, cragCliff, vCragLand.w);\n  float cragLight = mix(vCragShade, 1.0, max(vCragLand.w, 0.5));'
      : '  float cragLight = vCragShade;',
    // Grass on the ledges, hanging over their edges in tongues.
    '  float cragTuft = wNoise(vCragAt.xz / 1.7 + 4.0) * 0.6 + cragGrain * 0.4;',
    '  float cragGreen = smoothstep(0.78, 0.98, cragN.y * 0.8 + 0.5 * cragTuft);',
    '  cragStone = mix(cragStone, vec3(0.1, 0.15, 0.042) * (0.65 + 0.7 * cragGrain), cragGreen * 0.85);',
    // Wet and dark where water laps at it.
    wetGlsl,
    '  cragStone *= mix(vec3(1.0), vec3(0.42, 0.47, 0.45), cragWet);',
    // The mountains of `low` are a plain pale grey.
    '#if !( defined( USE_FOG ) && defined( FOG_EXP2 ) )',
    `  cragStone = mix(cragStone, ${merges ? 'vec3(0.415, 0.4, 0.34)' : 'vec3(0.42, 0.405, 0.37)'} * (0.55 + 0.45 * cragForm) * cragLight * mix(1.0, 0.6, cragWet), ${paleGlsl} * (1.0 - cragGreen));`,
    '#endif',
    '  diffuseColor.rgb *= cragStone;',
    '}',
  ].join('\n');
const normalGlsl = (merges: boolean): string =>
  [
    '#include <normal_fragment_maps>',
    merges ? 'normal = normalize(mat3(viewMatrix) * cragN);' : '',
    'normal = normalize(normal + (viewMatrix * vec4(cragBump * 0.9, 0.0)).xyz);',
  ].join('\n');

/** A wall in its own shade is no black hole (M4.14, M4.17). */
const SHADE = shadeLiftGlsl('vCragAt', 'cragN');
/** `low` has no such lift: the northern cliff, which the sun never reaches, was blue black there. The same amount of sky, in the colour of the stone. */
const LOW_SHADE = [
  '#if !( defined( USE_FOG ) && defined( FOG_EXP2 ) )',
  '  reflectedLight.indirectDiffuse = mix(reflectedLight.indirectDiffuse, dot(reflectedLight.indirectDiffuse, vec3(0.2126, 0.7152, 0.0722)) * vec3(1.06, 1.0, 0.9), 0.7) * 2.6;',
  '#endif',
].join('\n');

/** How wet a rock is whose geometry says so itself (attribute `cragWetness`). */
export const WET_BY_VERTEX =
  '  float cragWet = smoothstep(0.25, 0.75, vCragWetness + 0.5 * (cragGrain - 0.5));';

/**
 * The material of such rock. `wetGlsl` sets `float cragWet` (0 dry … 1 wet) from `vCragAt` and `cragGrain`, or it is `WET_BY_VERTEX`;
 * `paleGlsl` = how much of the plain pale grey of `low` it takes. The geometry carries `cragShade`, how light a point is, and with `merges`
 * `cragLand`: the normal of the land under it and how far it already looks like that land.
 */
export function brokenRockMaterial(
  uniforms: AtmosphereUniforms,
  name: string,
  wetGlsl: string,
  paleGlsl = '0.85',
  merges = false,
): MeshLambertMaterial {
  const varyings = [
    'float cragShade',
    ...(wetGlsl === WET_BY_VERTEX ? ['float cragWetness'] : []),
    ...(merges ? ['vec4 cragLand'] : []),
  ];
  const named = varyings.map((name) => name.replace(' crag', ' vCrag'));
  const declared = named.map((name) => `varying ${name};\n`).join('');
  const material = new MeshLambertMaterial({ flatShading: true });
  material.name = name;
  material.customProgramCacheKey = () => name;
  material.onBeforeCompile = (shader) => {
    bindAtmosphereUniforms(shader, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>\n${varyings.map((name) => `attribute ${name};\n`).join('')}${declared}varying vec3 vCragAt;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>\nvCragAt = position;\n${varyings
          .map((name) => name.split(' ')[1]!)
          .map((name) => `vC${name.slice(1)} = ${name};\n`)
          .join('')}`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>\n${declared}varying vec3 vCragAt;\n${ATMOSPHERE_UNIFORMS_GLSL}\n${WORLD_NOISE_GLSL}`,
      )
      .replace('#include <color_fragment>', colorGlsl(wetGlsl, paleGlsl, merges))
      .replace('#include <normal_fragment_maps>', normalGlsl(merges))
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>\n${SHADE.ambient}\n${LOW_SHADE}`,
      )
      .replace('#include <fog_fragment>', SHADE.fog);
  };
  return material;
}
