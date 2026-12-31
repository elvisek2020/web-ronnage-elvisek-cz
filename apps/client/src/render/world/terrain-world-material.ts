/**
 * M6.2 terrain materials (docs/milestones/M6.2.md §10.2): Lambert materials patched in
 * `onBeforeCompile`, so three's lights, shadows and W4's global fog chunk keep working.
 *
 * Near tiles (`createTileMaterial`):
 * - up to 8 texture channels (`TerrainChannelPlan`), each sampled at its own tile and at a rotated
 *   blurred macro scale (the M4.3.1 detail look), blended by noisy, sharpened height weights;
 * - each channel is drawn in its base ground colour; where the vertex colour (the cell's real
 *   ground colour) differs from it, the vertex colour takes over and the texture only adds its
 *   light/dark grain: that is how sand, mud, heath, ash and snow tint the shared pebbles, dirt,
 *   forest and rock textures (ADR 0039 §6);
 * - steep faces turn to rock (side-projected), snow above the snow line and on `snow`, glowing
 *   ember cracks (emissive, for the bloom of `high`), wet darkening with a sun sheen
 *   (`uWetness` + wet ground); cloud shadows come from W4's fog chunk (`shader-chunks.ts`);
 * - channels without a loaded texture draw their flat colour with soft noise (also the look
 *   while textures load).
 * Far mesh (`createFarMaterial`): vertex colours with the same slope rock, snow, ember glow and
 * wetness, discarded where a near tile is built (tile mask texture).
 * `low` (`createFlatTileMaterial`): flat-shaded vertex colours, the look before M4.3.
 */
import type { TerrainDetail } from '@ronnage/content-schema';
import {
  Color,
  DataTexture,
  LinearMipmapLinearFilter,
  MeshLambertMaterial,
  NearestFilter,
  RedFormat,
  UnsignedByteType,
  type Texture,
} from 'three';
import { cloudShadowPerVertex, type AtmosphereUniforms } from '../atmosphere';
import {
  CROP_ACROSS,
  CROP_BALK_M,
  CROP_CYCLE,
  CROP_FURLONG_M,
  CROP_SHIFT_M,
  CROP_STRIP_M,
  CRATER,
  VOLCANO_LOOK,
  type CropKind,
} from '@ronnage/shared';
import { COAST_BEDS_GLSL, coastGroundGlsl, coastRockGlsl, type WetFall } from './coast-ground';
import {
  CRACK_PARS_GLSL,
  TERRAIN_CRACKS,
  TERRAIN_CRACKS_BOX,
  crackFieldGlsl,
  crackGlowGlsl,
} from './crack-field';
import {
  CRATER_PARS_GLSL,
  TERRAIN_CRATER,
  TERRAIN_CRATER_NET,
  TERRAIN_VOLCANO,
  craterNetGlsl,
  volcanoColorGlsl,
  volcanoGlowGlsl,
} from './crater-net';
import { CROP_ROW_M } from './crop-model';
import { GROUND_COLORS } from './ground-palette';
import {
  ATMOSPHERE_UNIFORMS_GLSL,
  GROUND_NOISE_GLSL,
  bindAtmosphereUniforms,
  bindNoise,
  codeHash,
  glslFloat as f,
  glslVec3,
  shadeLiftGlsl,
  zoomNoiseGlsl,
  WORLD_NOISE_GLSL,
} from './shader-chunks';
import {
  REGION_FIELD_GLSL,
  REGION_FILM_GLSL,
  REGION_FAR_GLSL,
  regionGroundGlsl,
  type SaltWorks,
} from './region-ground';
import { darkenPlainGreen, fadeIntoSky, southAt } from './south-look';
import {
  TERRAIN_TILE_M,
  TILE_ATTRIBUTES,
  hasFieldShare,
  type TerrainChannelPlan,
} from './terrain-tiles';
import { luminance } from './terrain-material';
import { smoothShadows } from '../soft-shadows';
import { TOWN_SETT_SCALE, pavingColorGlsl, pavingHeadGlsl, type TownPaving } from './town-paving';
import { TOWN_GROUND_UNIFORM, townGroundGlsl, type TownGroundMask } from './town-ground';

/** Snow line (m): above it flat ground turns white (M6.2 §3.3: snow above ~90 m). */
export const SNOW_LINE_M = 105;
/**
 * Emissive strength of the ember cracks (> 1 so the `high` bloom catches them). Round 3: 3.4 (was
 * 2.4, the cracks barely bloomed).
 */
export const EMBER_GLOW = 3.4;
/** Strength of the warm light on the floor of the cauldron, and what is left of the pale ash in its middle. */
const CRATER_LIGHT = 0.085;
const CRATER_CHAR = 0.3;
/** Usual brightness of rock and ash (linear): what is lighter or darker stays so on the volcano. */
const ROCK_LIGHT = 0.2;
/** The painted crack of `low` (linear). */
const LOW_CRACK: readonly [number, number, number] = [0.72, 0.14, 0.012];
/** Colour of the glowing cracks (linear). */
const EMBER_COLOR = new Color(1, 0.33, 0.07);
/** Round 2: share of a terrain texture's own saturation that survives (palette = hue). */
const TEXTURE_SATURATION = 0.4;
/** Round 2 macro hue multipliers of green ground (linear; dry crests, lush hollows). */
const GRASS_DRY: readonly [number, number, number] = [1.38, 1.1, 1.3];
const GRASS_LUSH: readonly [number, number, number] = [0.7, 0.88, 0.82];
/** Round 4: strength of the distance-stable grass tufts on far green ground. */
const GRASS_TUFT = 0.3;
/** Linear heath colour (GROUND_COLORS.heath) and the heather fleck colour. */
const HEATH_LINEAR = ((c) => [c.r, c.g, c.b] as const)(new Color(GROUND_COLORS.heath));
const HEATH_FLECK: readonly [number, number, number] = [0.42, 0.16, 0.3];
/**
 * Height of one rock stratum (m) and strength of the rock facet bump (round 2). Round 4: 7.5 (was
 * 4.7, ≈ 1.6×), its spacing jittered ±25 % over ~60 m in `wRockFormQ`.
 */
export const ROCK_STRATA_M = 7.5;
const ROCK_BUMP = 0.55;
/** Round 4: share of the flat triangle normal on steep rock (chunky facets). */
const ROCK_FACET_MIX = 0.6;
/** Round 3: moss on up-facing rock (linear). */
const MOSS_LINEAR = ((c) => [c.r, c.g, c.b] as const)(new Color(0x56693a));
/** Snow albedo. */
const SNOW_COLOR = new Color(0.86, 0.9, 0.95);
/** Rotation of the macro sampling (degrees), so its repeats never line up with the detail grid. */
const MACRO_ROTATION_DEG = 37;
/** The macro sample is read this many times blurrier than its own scale. */
const MACRO_BLUR = 6;
/** Flatter ground than this has neither rock nor less snow, whatever the ledge noise says. */
const FLAT_GROUND_Y = 0.935;
/** Below this height (m) the snow line never comes: its noise is ±6 m, its lower edge 4 m. */
const SNOW_FROM_M = SNOW_LINE_M - 10;
/** Metres per pixel where texture detail fades to the macro tap and the palette (round 1). */
const FAR_DETAIL_PX: readonly [number, number] = [0.1, 0.17];
/** Stochastic tiling: rotation of the second detail tap and the size of its blobs (m). */
const BOMB_ROTATION_DEG = 71;
const BOMB_COS = Math.cos((BOMB_ROTATION_DEG * Math.PI) / 180).toFixed(5);
const BOMB_SIN = Math.sin((BOMB_ROTATION_DEG * Math.PI) / 180).toFixed(5);
const BOMB_CELL_M = 11;
/** Border noise amplitude and texture-grain pull on the blend weights. */
const BORDER_NOISE = 0.9;
const BORDER_GRAIN = 0.18;
const MIN_WEIGHT = 0.004;
/** Mean luminance assumed when a texture's image cannot be read. */
const FALLBACK_MEAN = 0.2;
/** Fallback detail settings (no environment.yaml): the M4.3.1 values. */
export const DEFAULT_TERRAIN_DETAIL: TerrainDetail = {
  layer_tile_m: {},
  macro_tile_m: 37,
  macro_strength: 0.28,
  blend_noise_m: 2.5,
  blend_sharpness: 8,
  palette_mix: 0.25,
  smooth_normals: true,
};

/** M6.3: the far mesh draws rock fractures south of this ramp (z, m). */
const FAR_CREVICE_Z: readonly [number, number] = [1000, 1024];

const LUMA = 'vec3(0.2126, 0.7152, 0.0722)';

/** One channel of the tile shader. */
export interface TileChannel {
  /** Loaded texture, null = flat colour. */
  readonly texture: Texture | null;
  /** Metres per repeat. */
  readonly tileM: number;
  /** Mean linear luminance of the texture image. */
  readonly mean: number;
  /** Linear base colour (the channel's own ground colour). */
  readonly base: readonly [number, number, number];
}

/** Channels of a plan with their textures (null while loading or failed), pure. */
export function tileChannels(
  plan: TerrainChannelPlan,
  textures: readonly (Texture | null)[],
  detail: TerrainDetail,
  defaultTileM: number,
  meanOf: (texture: Texture) => number | null,
): TileChannel[] {
  const color = new Color();
  return plan.textures.map((_, c) => {
    const type = plan.baseType[c] ?? 'grass';
    color.setHex(GROUND_COLORS[type]);
    const texture = textures[c] ?? null;
    return {
      texture,
      tileM: detail.layer_tile_m[type] ?? defaultTileM,
      mean: texture ? (meanOf(texture) ?? FALLBACK_MEAN) : FALLBACK_MEAN,
      base: [color.r, color.g, color.b],
    };
  });
}

const COMPONENTS = ['x', 'y', 'z', 'w'] as const;
const weightOf = (c: number) => `${c < 4 ? 'vSplatA' : 'vSplatB'}.${COMPONENTS[c % 4] ?? 'x'}`;

/** Where anything of a tile reads `terrainFine` (GLSL condition). */
const fineGlsl = (has: { regions: boolean; crops: boolean; paved: boolean }): string =>
  [
    `terrainPx < 0.09 || vMisc.x > 0.0 || vTerrainWorld.y > ${f(SNOW_FROM_M)}`,
    ...(has.regions ? ['vRegion.x + vRegion.y > 0.0'] : []),
    ...(has.crops ? ['vSplatB.w > 0.01'] : []),
    ...(has.paved ? ['terrainTown > 0.5'] : []),
  ].join(' || ');

/** M4.17: the floor of the cauldron is charred, the more the nearer to its middle (`TERRAIN_CRATER`), and the volcano around it is dark. */
const FIRE_COLOR: readonly string[] = [
  'if (distance(terrainWp, uCrater.xy) < uCrater.z * 1.12 + 4.5 && uCrater.z > 0.0) {',
  '  float craterD = distance(terrainWp, uCrater.xy) + (wNoise(terrainWp / 9.0) - 0.5) * 9.0;',
  '  float craterChar = (1.0 - smoothstep(uCrater.z * 0.35, uCrater.z * 1.12, craterD)) * smoothstep(0.75, 0.92, terrainN.y);',
  `  terrainAlbedo *= mix(vec3(1.0), ${glslVec3(CRATER_CHAR * 1.08, CRATER_CHAR, CRATER_CHAR * 0.95)} * (0.75 + 0.5 * wNoise(terrainWp / 2.7)), craterChar);`,
  '}',
  volcanoColorGlsl('terrainAlbedo', 'vTerrainWorld', 'wNoise', ROCK_LIGHT),
  'terrainSnow *= 1.0 - cone.w * step(cone.z, 75.0);',
];

/** Fragment code replacing `#include <map_fragment>` of the tile material (exported for tests). */
export function tileFragmentCode(
  channels: readonly TileChannel[],
  detail: TerrainDetail,
  rockChannel: number,
  paving: { readonly layout: TownPaving; readonly channel: number } | null = null,
  /** M6.3: falls of the southern coast; null = a zone without one (no coast code at all). */
  coast: readonly WetFall[] | null = null,
  /** M6.3: what the paving of the town is used for (`town-ground.ts`). */
  town: TownGroundMask | null = null,
  /** M6.4: the salt pans of the coast. */
  works: SaltWorks | null = null,
  /** False = no crops anywhere on it (`tileLand`). */
  fields = true,
  /** False = neither the volcano nor the burning cracks. */
  fire = true,
  /** False = a coast without Slaniska and Vraní útesy. */
  regions = true,
): string {
  const angle = (MACRO_ROTATION_DEG * Math.PI) / 180;
  const cos = Math.cos(angle).toFixed(5);
  const sin = Math.sin(angle).toFixed(5);
  const macro = detail.macro_tile_m;
  const crops = fields && hasFieldShare({ textures: channels });
  const lines = [
    'vec2 terrainWp = vTerrainWorld.xz;',
    // Derivatives before any branch; everything that needs one is a multiple of these two.
    'vec3 terrainWorldDx = dFdx(vTerrainWorld);',
    'vec3 terrainWorldDy = dFdy(vTerrainWorld);',
    'vec2 terrainDx = terrainWorldDx.xz;',
    'vec2 terrainDy = terrainWorldDy.xz;',
    'vec3 terrainN = normalize(vTerrainNormal);',
    `vec2 terrainMacroUv = mat2(${cos}, ${sin}, -${sin}, ${cos}) * terrainWp / ${f(macro)};`,
    `vec2 terrainMacroDx = terrainDx * ${f(MACRO_BLUR / macro)};`,
    `vec2 terrainMacroDy = terrainDy * ${f(MACRO_BLUR / macro)};`,
    'float terrainMacroNoise = vTerrainBroad.x;',
    `float terrainMacroMix = clamp(${f(detail.macro_strength)} * (0.4 + 1.2 * terrainMacroNoise), 0.0, 1.0);`,
    // Round 1: metres per pixel decide how much texture detail is worth sampling. Beyond ~130 m
    // (terrainPx > 0.1) the rotated second tap stops and the colour leans on the palette.
    'float terrainPx = max(length(terrainDx), length(terrainDy));',
    `float terrainFar = smoothstep(${f(FAR_DETAIL_PX[0])}, ${f(FAR_DETAIL_PX[1])}, terrainPx);`,
    'float terrainGrainFade = 0.6 * smoothstep(0.035, 0.12, terrainPx);',
    // Stochastic tiling: a second detail tap, rotated and offset, takes over in ~7 m blobs, so the
    // grid of repeats never lines up (cheap texture bombing, one extra tap per near channel).
    `vec2 terrainRotWp = mat2(${BOMB_COS}, ${BOMB_SIN}, -${BOMB_SIN}, ${BOMB_COS}) * terrainWp + vec2(13.7, 41.3);`,
    `vec2 terrainRotDx = mat2(${BOMB_COS}, ${BOMB_SIN}, -${BOMB_SIN}, ${BOMB_COS}) * terrainDx;`,
    `vec2 terrainRotDy = mat2(${BOMB_COS}, ${BOMB_SIN}, -${BOMB_SIN}, ${BOMB_COS}) * terrainDy;`,
    '#ifndef TERRAIN_LITE',
    'float terrainBomb = 0.0;',
    `if (terrainFar < 0.999) terrainBomb = smoothstep(0.38, 0.62, wNoise(terrainWp / ${f(BOMB_CELL_M)} + 5.3));`,
    '#endif',
    // Most of the land is one channel alone: there is no border to blend, so nothing asks for its noise.
    `bool terrainWhole = max(max(max(vSplatA.x, vSplatA.y), max(vSplatA.z, vSplatA.w)), max(max(vSplatB.x, vSplatB.y), max(vSplatB.z, vSplatB.w))) > ${f(1 - MIN_WEIGHT)};`,
    // Round 2: one fine fray noise shared by every channel border (near only) and by the drawings of the coast.
    'float terrainFray = 0.5;',
    `if (terrainPx < 0.08${coast || paving || fields ? '' : ' && !terrainWhole'}) terrainFray = wNoise(terrainWp / 0.7);`,
    'vec3 terrainBase = vec3(0.0);',
    'vec3 terrainAcc = vec3(0.0);',
    'float terrainWsum = 0.0;',
    ...(paving && town ? ['float terrainPuddle = 0.0;'] : []),
    ...(paving ? [pavingHeadGlsl(paving.layout)] : []),
  ];
  channels.forEach((channel, c) => {
    const [r, g, b] = channel.base;
    lines.push(`terrainBase += ${glslVec3(r, g, b)} * ${weightOf(c)};`);
  });
  channels.forEach((channel, c) => {
    const w = weightOf(c);
    const [r, g, b] = channel.base;
    const base = glslVec3(r, g, b);
    const target = luminance(new Color(r, g, b));
    // Round 2: a fine second octave (~0.7 m) frays the borders (no hard road/grass edge).
    const noise = `(wNoise(terrainWp / ${f(detail.blend_noise_m)} + vec2(${f(c * 13.1)}, ${f(c * 7.7)})) * 0.72 + ${c % 2 === 0 ? 'terrainFray' : '(1.0 - terrainFray)'} * 0.28)`;
    lines.push(`if (${w} > ${f(MIN_WEIGHT)}) {`);
    // M6.3: the borders of a walled town are cut by the stones (sharper blend, more grain).
    const sharpness = paving
      ? `mix(${f(detail.blend_sharpness)}, 22.0, terrainTown)`
      : f(detail.blend_sharpness);
    const grainPull = paving ? `mix(${f(BORDER_GRAIN)}, 0.3, terrainTown)` : f(BORDER_GRAIN);
    const paved = paving?.channel === c;
    if (channel.texture) {
      const plainTile = f(channel.tileM);
      const tile = paved ? 'terrainSett' : plainTile;
      if (paved) {
        lines.push(
          `  float terrainSett = ${plainTile} * mix(1.0, ${f(TOWN_SETT_SCALE)}, terrainTown);`,
        );
      }
      const mean = f(Number(channel.mean.toFixed(5)));
      lines.push(
        `  vec3 tex = textureGrad(uTerrainTex${c}, terrainWp / ${tile}, terrainDx / ${tile}, terrainDy / ${tile}).rgb;`,
        `  vec3 mac = textureGrad(uTerrainTex${c}, terrainMacroUv, terrainMacroDx, terrainMacroDy).rgb;`,
        // Near only: the rotated second tap (the mip chain already averages far texels).
        '#ifndef TERRAIN_LITE',
        '  if (terrainBomb > 0.001) {',
        `    vec3 texB = textureGrad(uTerrainTex${c}, terrainRotWp / ${tile}, terrainRotDx / ${tile}, terrainRotDy / ${tile}).rgb;`,
        '    tex = mix(tex, texB, terrainBomb * (1.0 - terrainFar));',
        '  }',
        '#endif',
        // Round 2: the texture's own hue is halved (the watercolour textures are lime green and
        // red-brown); the palette carries the colour, the texture the light/dark grain.
        `  tex = mix(vec3(dot(tex, ${LUMA})), tex, ${f(TEXTURE_SATURATION)});`,
        // The texture's own light/dark pattern fades with distance (its repeat shows most at
        // 60–150 m); macro layer and hue jitter carry the variation there.
        `  float grain = mix(dot(tex, ${LUMA}) / ${mean}, 1.0, terrainGrainFade);`,
        // Far away the colour leans on the palette (no texture-tinted mud at 100 m+).
        `  vec3 albedo = mix(tex * (${f(Number(target.toFixed(5)))} / ${mean}), ${base} * grain, max(${f(detail.palette_mix)}, terrainGrainFade));`,
        `  albedo *= mix(1.0, dot(mac, ${LUMA}) / ${mean}, terrainMacroMix);`,
        '  float blend = 1.0;',
        '  if (!terrainWhole) {',
        `    float height = ${w} * (${f(1 - BORDER_NOISE / 2)} + ${f(BORDER_NOISE)} * ${noise}) + (grain - 1.0) * ${grainPull};`,
      );
    } else {
      lines.push(
        `  vec3 albedo = ${base} * (0.9 + 0.2 * terrainMacroNoise);`,
        '  float blend = 1.0;',
        '  if (!terrainWhole) {',
        `    float height = ${w} * (${f(1 - BORDER_NOISE / 2)} + ${f(BORDER_NOISE)} * ${noise});`,
      );
    }
    lines.push(
      paving
        ? `    blend = pow(max(height, 0.0001) * mix(1.0, 2.4, terrainTown), ${sharpness});`
        : `    blend = pow(max(height, 0.0001), ${sharpness});`,
      '  }',
      ...(paved ? ['  terrainPave = blend;'] : []),
      '  terrainAcc += albedo * blend;',
      '  terrainWsum += blend;',
      '}',
    );
  });
  lines.push(
    // The vertex colour carries the cell's real ground colour. Where it matches the channel's base
    // colour (the M4 types) it only passes the brightness jitter on; where it differs (sand, mud,
    // heath, ash, snow on a shared texture) the colour comes from the vertex and the texture
    // gives only its light/dark grain, so a green forest texture never turns heath pink.
    `vec3 terrainRaw = terrainAcc / max(terrainWsum, ${paving ? 'mix(0.00001, 1e-18, terrainTown)' : '0.00001'});`,
    ...(paving ? ['terrainPave /= max(terrainWsum, 1e-18);'] : []),
    'vec3 terrainShift = clamp(vColor.rgb / max(terrainBase, vec3(0.004)), vec3(0.0), vec3(1.6));',
    `float terrainTint = clamp(length(vColor.rgb - terrainBase) / max(length(terrainBase), 0.01) * 2.5 - 0.35, 0.0, 1.0);`,
    `vec3 terrainTinted = vColor.rgb * (dot(terrainRaw, ${LUMA}) / max(dot(terrainBase, ${LUMA}), 0.004));`,
    'vec3 terrainAlbedo = mix(terrainRaw * terrainShift, terrainTinted, terrainTint);',
    // Fine grain: far from the camera only snow, crops, stones and the regions of the coast ask for it.
    'float terrainFine = 0.5;',
    `if (${fineGlsl({ regions: coast !== null && regions, crops, paved: paving !== null })}) terrainFine = wNoise(terrainWp * 7.0) * 0.6 + wNoise(terrainWp * 17.0 + 3.1) * 0.4;`,
    'terrainAlbedo *= 1.0 + (terrainFine - 0.5) * 0.22 * (1.0 - smoothstep(0.015, 0.09, terrainPx));',
    // Mid-distance hue jitter (±6 %, 40–150 m): broad meadows never read as one flat colour.
    'if (terrainPx > 0.03) {',
    '  float terrainHue = (vTerrainBroad.y - 0.5) * 0.12 * smoothstep(0.03, 0.1, terrainPx);',
    '  terrainAlbedo *= vec3(1.0 + terrainHue, 1.0 + terrainHue * 0.35, 1.0 - terrainHue * 0.6);',
    '}',
    // Round 2: three-tone macro hue of green ground (60–120 m noise plus the vertex lushness in
    // the colour alpha: hollows lush, crests dry), so meadows are never one lime colour.
    'float terrainGreen = clamp((terrainAlbedo.g - max(terrainAlbedo.r, terrainAlbedo.b)) / max(terrainAlbedo.g, 0.01) * 3.0, 0.0, 1.0);',
    'if (terrainGreen > 0.0) {',
    '  float terrainLush = vTerrainBroad.z * 0.85 + (vColor.a - 0.5) * 1.1 + 0.075;',
    `  vec3 terrainTone = mix(mix(${glslVec3(...GRASS_DRY)}, vec3(1.0), smoothstep(0.15, 0.5, terrainLush)), ${glslVec3(...GRASS_LUSH)}, smoothstep(0.5, 0.85, terrainLush));`,
    '  terrainAlbedo *= mix(vec3(1.0), terrainTone, terrainGreen);',
    // Round 4: distance-stable grass tufts and streaks past the ground cover: noise whose cell
    // follows the pixel footprint (two octaves cross-faded by log2 of metres per pixel), squashed
    // along x, so far meadows show clumps instead of felt.
    '  if (terrainPx > 0.02) {',
    '    float terrainTuftL = log2(terrainPx * 9.0);',
    '    float terrainTuftI = floor(terrainTuftL);',
    '    float terrainTuftF = terrainTuftL - terrainTuftI;',
    '    vec2 terrainTuftP = terrainWp * vec2(0.55, 1.0);',
    `    float terrainTuft = ${zoomNoiseGlsl('terrainTuftP', 'terrainTuftI', 'terrainTuftF')};`,
    `    terrainAlbedo *= 1.0 + (terrainTuft - 0.5) * ${f(GRASS_TUFT)} * terrainGreen * smoothstep(0.02, 0.06, terrainPx);`,
    '  }',
    '}',
    // Heather flecks on the muted heath (pink sprigs, never a solid magenta field).
    `float terrainHeath = 1.0 - smoothstep(0.012, 0.03, distance(vColor.rgb, ${glslVec3(...HEATH_LINEAR)})) - 8.0 * vMisc.y;`,
    'if (terrainHeath > 0.01 && terrainPx < 0.08) {',
    // M4.17: sprigs a hand wide in loose patches (one noise of half a metre painted pink puddles).
    '  float terrainFleck = smoothstep(0.5, 0.85, wNoise(terrainWp * 7.3 + 9.0)) * smoothstep(0.4, 0.75, wNoise(terrainWp * 19.0 + 2.0)) * smoothstep(0.42, 0.72, wNoise(terrainWp * 0.42 + 4.0)) * (1.0 - smoothstep(0.02, 0.07, terrainPx));',
    `  terrainAlbedo = mix(terrainAlbedo, ${glslVec3(...HEATH_FLECK)}, terrainHeath * terrainFleck * 0.6);`,
    '}',
  );
  if (crops) lines.push(FIELD_GLSL);
  if (paving) lines.push(pavingColorGlsl(paving.layout));
  if (paving && town) lines.push(townGroundGlsl(town));
  if (coast) lines.push(coastGroundGlsl(paving !== null));
  if (coast && regions) lines.push(regionGroundGlsl(works));
  // Slope rock (round 1): true triplanar mapping (weights |N|^4; faces with a tiny weight are
  // skipped, so most pixels take 1–2 taps), warped faint strata, grass/scree on ledges and dark
  // crevices where the normal bends quickly.
  const rock = channels[rockChannel];
  const rockTile = f((rock?.tileM ?? 6) * 1.6);
  const rockBaseGlsl = glslVec3(...(rock?.base ?? [0.26, 0.26, 0.24]));
  lines.push(
    // It frays the edge of rock and snow by ±0.07 of the normal: on ground flatter than that nobody asks for it.
    'float terrainLedgeNoise = 0.5;',
    `if (terrainN.y < ${f(FLAT_GROUND_Y)}) terrainLedgeNoise = wNoise(terrainWp / 3.7 + 2.9);`,
    // Round 3: a walkway cell only suppresses rock on gentle slopes (steep faces above a path
    // stay rock instead of a pale dirt smear).
    'float terrainRock = (1.0 - smoothstep(0.7, 0.86, terrainN.y + (terrainLedgeNoise - 0.5) * 0.14)) * (1.0 - vMisc.w * smoothstep(0.45, 0.7, terrainN.y));',
    // M6.3: the cut bank of a river is earth and gravel, not a strip of cliff.
    ...(coast ? ['terrainRock *= 1.0 - 0.92 * terrainBank;'] : []),
    'vec3 terrainBend = fwidth(terrainN);',
    // Round 2: metres per pixel on any face (steep faces have tiny xz derivatives).
    'float terrainWorldPx = max(length(abs(terrainWorldDx) + abs(terrainWorldDy)), terrainPx);',
    'if (terrainRock > 0.01) {',
    '  float terrainCurv = length(terrainBend) / max(terrainPx, 0.002);',
    // Round 4: the flat normal of the drawn triangle: steep rock leans towards it, so cliffs break
    // into chunky lit/shadowed facets instead of smooth clay.
    '  vec3 terrainFacetN = normalize(cross(terrainWorldDx, terrainWorldDy));',
    '  terrainFacetN *= dot(terrainFacetN, terrainN) < 0.0 ? -1.0 : 1.0;',
    '  vec3 terrainTriW = terrainN * terrainN;',
    '  terrainTriW *= terrainTriW;',
    '  terrainTriW /= dot(terrainTriW, vec3(1.0));',
    `  vec3 terrainRp = vTerrainWorld / ${rockTile};`,
    `  vec3 terrainRdx = terrainWorldDx / ${rockTile};`,
    `  vec3 terrainRdy = terrainWorldDy / ${rockTile};`,
  );
  if (rock?.texture) {
    const mean = f(Number(rock.mean.toFixed(5)));
    const [r, g, b] = rock.base;
    const tap = (axis: 'x' | 'y' | 'z', uv: string) =>
      `  if (terrainTriW.${axis} > 0.03) { rockLum += terrainTriW.${axis} * dot(textureGrad(uTerrainTex${rockChannel}, terrainRp.${uv}, terrainRdx.${uv}, terrainRdy.${uv}).rgb, ${LUMA}); rockWs += terrainTriW.${axis}; }`;
    lines.push(
      '  float rockLum = 0.0;',
      '  float rockWs = 0.0;',
      tap('x', 'zy'),
      tap('y', 'xz'),
      tap('z', 'xy'),
      `  float rockGrain = rockLum / max(rockWs, 0.001) / ${mean};`,
      // Broad variation from noise, not from a magnified texture (that read as giant pebbles).
      `  vec3 rockAlbedo = ${glslVec3(r, g, b)} * mix(1.0, rockGrain, 0.5) * (0.82 + 0.36 * wNoise(terrainWp / 31.0 + vTerrainWorld.y / 23.0));`,
    );
  } else {
    const [r, g, b] = rock?.base ?? [0.26, 0.26, 0.24];
    lines.push(`  vec3 rockAlbedo = ${glslVec3(r, g, b)};`);
  }
  lines.push(
    // Triplanar value noise for broad weathering (no side-projection seam at 45°).
    '  float rockTri = 0.0;',
    '  if (terrainTriW.x > 0.05) rockTri += terrainTriW.x * wNoise(vTerrainWorld.zy * 0.21);',
    '  if (terrainTriW.y > 0.05) rockTri += terrainTriW.y * wNoise(vTerrainWorld.xz * 0.21);',
    '  if (terrainTriW.z > 0.05) rockTri += terrainTriW.z * wNoise(vTerrainWorld.xy * 0.21);',
    // Faint strata, warped so cones never show record grooves.
    '  float rockStrataY = vTerrainWorld.y + 6.0 * wNoise(terrainWp / 20.0);',
    '  float rockStrata = wNoise(vec2(rockStrataY * 0.9, 0.5)) * 0.6 + wNoise(vec2(rockStrataY * 3.1, 7.5)) * 0.4;',
    '  rockAlbedo *= (0.86 + 0.28 * rockTri) * (0.95 + 0.1 * rockStrata);',
    // Rain-washed vertical streaks along the face's own horizontal direction (continuous with the
    // normal: no projection seam), strongest on the steepest faces.
    // Round 2: side-projected (zy / xy) instead of a frame from the normal, which compressed the
    // streaks into scribbles on cones far from the world origin.
    '  vec2 rockSw = vec2(terrainN.x * terrainN.x, terrainN.z * terrainN.z) + 1e-4;',
    '  rockSw /= rockSw.x + rockSw.y;',
    '  float rockStreak = wSideNoise(vTerrainWorld * vec3(1.0 / 1.6, 1.0 / 9.0, 1.0 / 1.6), rockSw);',
    '  rockAlbedo *= mix(1.0, 0.9 + 0.18 * rockStreak, smoothstep(0.85, 0.4, terrainN.y));',
    // Warm/cool mineral variation over tens of metres.
    '  rockAlbedo *= mix(vec3(1.07, 1.0, 0.9), vec3(0.84, 0.88, 0.95), wNoise(terrainWp / 55.0 + vTerrainWorld.y / 40.0));',
    // Crevices: where the normal bends fast the rock darkens.
    '  rockAlbedo *= 1.0 - 0.22 * smoothstep(0.12, 0.55, terrainCurv);',
    // Round 2: strata bands with dark partings, chipped facets and band lips (normal bump).
    '  vec3 rockBump;',
    '#ifdef TERRAIN_LITE',
    `  rockAlbedo *= wRockFormQ(vTerrainWorld, terrainN, ${f(ROCK_STRATA_M)}, terrainWorldPx, 0.0, rockBump);`,
    '#else',
    `  rockAlbedo *= wRockForm(vTerrainWorld, terrainN, ${f(ROCK_STRATA_M)}, terrainWorldPx, rockBump);`,
    '#endif',
    '  rockAlbedo *= vec3(0.95, 0.97, 1.03);',
    // Round 3: one rock palette for every region (sandstone low, grey high); the texture, strata
    // and noise only modulate its brightness, so cliffs never shift hue between biomes.
    `  float rockLuma = dot(rockAlbedo, ${LUMA}) / max(dot(${rockBaseGlsl}, ${LUMA}), 0.01);`,
    '  float rockPalN = wNoise(terrainWp / 41.0 + 5.3);',
    '  rockAlbedo = wRockPalette(vTerrainWorld, rockPalN) * rockLuma;',
    ...(coast && regions
      ? [
          '  rockAlbedo = wRegionRock(rockAlbedo, vRegion.xy, vTerrainWorld, terrainN, terrainWorldPx);',
        ]
      : []),
    // Round 3: vertical fractures (dark crevice lines down the steep faces) and moss on up-facing
    // rock in green regions; not on the lite terrain of medium (fill rate).
    // Round 4: the fractures dominate the strata (0.7) and the lite terrain draws them too (one
    // noise tap, `wCreviceQ`).
    '  float rockSteep = smoothstep(0.85, 0.45, terrainN.y);',
    '#ifdef TERRAIN_LITE',
    '  rockAlbedo *= 1.0 - 0.6 * wCreviceQ(vTerrainWorld, terrainN, terrainWorldPx) * rockSteep;',
    '#else',
    '  rockAlbedo *= 1.0 - 0.7 * wCrevice(vTerrainWorld, terrainN, terrainWorldPx) * rockSteep;',
    '  float rockMoss = smoothstep(0.62, 0.8, normalize(terrainN + rockBump * 0.4).y) * terrainGreen * smoothstep(0.35, 0.6, wNoise(terrainWp / 7.0 + 1.3));',
    `  rockAlbedo = mix(rockAlbedo, ${glslVec3(...MOSS_LINEAR)} * (0.8 + 0.4 * rockTri), rockMoss * 0.75);`,
    '#endif',
    `  terrainBump = rockBump * ${f(ROCK_BUMP)} * smoothstep(0.2, 0.8, terrainRock);`,
    `  terrainBump += (terrainFacetN - terrainN) * ${f(ROCK_FACET_MIX)} * rockSteep * smoothstep(0.2, 0.8, terrainRock);`,
    // Scree on the transition band between ledge and face.
    '  float rockScree = terrainRock * (1.0 - terrainRock) * 4.0;',
    '  vec3 rockBlend = mix(terrainAlbedo, mix(terrainAlbedo, rockAlbedo, 0.6) * 1.08, rockScree);',
    '  terrainAlbedo = mix(rockBlend, rockAlbedo, smoothstep(0.25, 1.0, terrainRock));',
    '}',
    ...(coast ? [coastRockGlsl(coast)] : []),
    // Snow: above the snow line on flat enough ground, and on `snow` cells.
    // Round 3: `snow` cells only whiten gentle ground (a vertical face above a snow cell stays
    // rock: no white smears down the pillar tops).
    'terrainSnow = vMisc.x * smoothstep(0.4, 0.65, terrainN.y);',
    `if (vTerrainWorld.y > ${f(SNOW_FROM_M)}) {`,
    `  float terrainSnowLine = ${f(SNOW_LINE_M)} + (wNoise(terrainWp / 23.0) - 0.5) * 12.0;`,
    // Higher up, snow clings to ever steeper faces.
    '  float terrainSnowHigh = smoothstep(terrainSnowLine - 4.0, terrainSnowLine + 6.0, vTerrainWorld.y);',
    // Round 2: snow settles on ledges and gentle faces, never as streaks down vertical walls.
    // Round 3: the raw normal (no bump), stricter: no white smears on pillar tops and walls.
    '  float terrainSnowSlope = smoothstep(0.7, 0.86, terrainN.y + (terrainLedgeNoise - 0.5) * 0.1 + 0.1 * smoothstep(terrainSnowLine, terrainSnowLine + 40.0, vTerrainWorld.y));',
    '  terrainSnow = max(terrainSnow, terrainSnowHigh * terrainSnowSlope);',
    '}',
    `terrainAlbedo = mix(terrainAlbedo, ${glslVec3(SNOW_COLOR.r, SNOW_COLOR.g, SNOW_COLOR.b)} * (0.92 + 0.12 * terrainFine), terrainSnow);`,
    // Wet ground (rain, mud, shores) darkens; the sheen follows after the lights.
    // Round 4: 0.65 (was 0.5): the wet shore band (terrain-tiles `shoreWetness`) reads at
    // gameplay distance.
    // M6.4: a crust of salt lies dry on wet mud.
    'terrainGloss = vMisc.z * 0.65 * (1.0 - terrainDry);',
    'terrainWet = clamp(max(terrainGloss, wWetness * (1.0 - terrainSnow)), 0.0, 1.0);',
    'terrainAlbedo *= mix(1.0, 0.58, terrainWet);',
    ...(fire ? FIRE_COLOR : []),
    // M6.3: a puddle is dark, smooth and shows the sky.
    ...(paving && town
      ? [
          'terrainAlbedo = mix(terrainAlbedo, vec3(0.1, 0.125, 0.15), terrainPuddle * 0.88);',
          'terrainWet = max(terrainWet, terrainPuddle);',
          'terrainMirror = terrainPuddle;',
        ]
      : []),
    'diffuseColor.rgb *= terrainAlbedo;',
  );
  return lines.join('\n');
}

const cropIs = (kind: CropKind): string =>
  CROP_CYCLE.flatMap((entry, k) =>
    entry === kind ? [`step(abs(fieldCrop - ${f(k)}), 0.5)`] : [],
  ).join(' + ');

/**
 * M6.3 fields (`field` ground, share in `vSplatB.w`): wheat, cabbage, ploughed land and stubble in the
 * strips of `cropAt` (`@ronnage/shared`, the same arithmetic), drilled rows near the camera, clumps and
 * slow wind waves over the wheat, furrows that bend the light. `crop-rows.ts` stands on it.
 */
const FIELD_GLSL = [
  'if (vSplatB.w > 0.01) {',
  `  float fieldV = dot(terrainWp, vec2(${f(CROP_ACROSS[0])}, ${f(CROP_ACROSS[1])}));`,
  `  float fieldU = dot(terrainWp, vec2(${f(CROP_ACROSS[1])}, ${f(-CROP_ACROSS[0])}));`,
  `  float fieldStrip = floor(fieldV / ${f(CROP_STRIP_M)});`,
  `  float fieldAlong = fieldU + fieldStrip * ${f(CROP_SHIFT_M)};`,
  `  float fieldFurlong = floor(fieldAlong / ${f(CROP_FURLONG_M)});`,
  `  float fieldCrop = mod(2.0 * fieldStrip + 3.0 * fieldFurlong, ${f(CROP_CYCLE.length)});`,
  `  float fieldWheat = ${cropIs('wheat')};`,
  `  float fieldCabbage = ${cropIs('cabbage')};`,
  `  float fieldPlough = ${cropIs('plough')};`,
  `  float fieldInV = fieldV - fieldStrip * ${f(CROP_STRIP_M)};`,
  `  float fieldInU = fieldAlong - fieldFurlong * ${f(CROP_FURLONG_M)};`,
  `  float fieldInset = min(min(fieldInV, ${f(CROP_STRIP_M)} - fieldInV), min(fieldInU, ${f(CROP_FURLONG_M)} - fieldInU));`,
  `  float fieldBalk = 1.0 - smoothstep(${f(CROP_BALK_M * 0.6)}, ${f(CROP_BALK_M * 1.9)}, fieldInset + (terrainFray - 0.5) * 0.4);`,
  '  float fieldWob = wNoise(terrainWp / 4.0) * 1.6;',
  `  float fieldRows = 0.5 + 0.5 * sin(fieldV * ${f(Number(((Math.PI * 2) / CROP_ROW_M).toFixed(4)))} + fieldWob);`,
  '  fieldRows = mix(0.5, fieldRows, 1.0 - smoothstep(0.05, 0.2, terrainPx));',
  // Furrows and cabbage rows are wider: they stay visible from the pass.
  '  float fieldRidgeA = fieldV * 5.236 + fieldWob * 0.35;',
  '  float fieldRidgeW = 1.0 - smoothstep(0.12, 0.5, terrainPx);',
  '  float fieldRidge = 0.5 + 0.5 * sin(fieldRidgeA) * fieldRidgeW;',
  '  float fieldClump = wNoise(terrainWp * vec2(0.9, 2.1)) * 0.6 + wNoise(terrainWp / 6.5 + 4.0) * 0.4;',
  '  float fieldPatch = wNoise(terrainWp / 13.0 + 21.0);',
  '  float fieldWave = smoothstep(0.25, 0.8, wNoise(vec2(fieldU * 0.05 - wTime * 0.4, fieldV * 0.1)));',
  '  vec3 fieldRipe = mix(vec3(0.27, 0.17, 0.045), vec3(0.72, 0.5, 0.15), clamp(fieldRows * 0.3 + fieldClump * 0.45 + fieldWave * 0.4 - 0.1, 0.0, 1.0));',
  '  vec3 fieldStubble = mix(vec3(0.3, 0.235, 0.115), vec3(0.6, 0.5, 0.29), clamp(fieldRows * 0.45 + fieldClump * 0.55, 0.0, 1.0));',
  '  vec3 fieldSoil = mix(vec3(0.075, 0.042, 0.022), vec3(0.24, 0.145, 0.08), clamp(fieldRidge * 0.7 + fieldClump * 0.4 - 0.05, 0.0, 1.0));',
  '  vec3 fieldLeaf = mix(fieldSoil * 0.85, mix(vec3(0.075, 0.16, 0.045), vec3(0.2, 0.36, 0.11), fieldClump), smoothstep(0.3, 0.62, fieldRidge + (fieldClump - 0.5) * 0.35));',
  // Near the camera the tufts of the ground cover stand on it: shaded soil between the stalks.
  '  fieldRipe *= mix(0.6, 1.0, smoothstep(0.012, 0.04, terrainPx));',
  '  vec3 fieldColor = mix(mix(mix(fieldStubble, fieldSoil, fieldPlough), fieldLeaf, fieldCabbage), fieldRipe, fieldWheat);',
  '  fieldColor *= 0.86 + 0.3 * fieldPatch;',
  '  fieldColor = mix(fieldColor, vec3(0.13, 0.19, 0.05) * (0.8 + 0.5 * fieldClump), fieldBalk * 0.85);',
  '  float fieldMix = smoothstep(0.05, 0.32, vSplatB.w + (terrainFray - 0.5) * 0.12);',
  '  terrainAlbedo = mix(terrainAlbedo, fieldColor * (0.94 + 0.12 * terrainFine), fieldMix);',
  `  terrainBump += vec3(${f(CROP_ACROSS[0])}, 0.0, ${f(CROP_ACROSS[1])}) * (-cos(fieldRidgeA)) * 0.55 * fieldRidgeW * max(fieldPlough, fieldCabbage * 0.6) * fieldMix;`,
  '}',
].join('\n');

/** Emissive ember cracks and the floor of the cauldron (after `#include <emissivemap_fragment>`). */
const EMBER_GLSL = [
  volcanoGlowGlsl('totalEmissiveRadiance', 'vTerrainWorld', 'wNoise'),
  'if (uCrater.z > 0.0 && distance(vTerrainWorld.xz, uCrater.xy) < uCrater.z) {',
  '  float craterIn = 1.0 - smoothstep(uCrater.z * 0.1, uCrater.z, distance(vTerrainWorld.xz, uCrater.xy));',
  '  craterIn *= 0.6 + 0.8 * wNoise(vTerrainWorld.xz / 6.0 + 4.0);',
  `  totalEmissiveRadiance += ${glslVec3(EMBER_COLOR.r, EMBER_COLOR.g * 0.62, EMBER_COLOR.b * 0.6)} * craterIn * (0.9 + 0.1 * sin(wTime * 0.9)) * mix(${f(CRATER_LIGHT)}, ${f(CRATER_LIGHT * 0.55)}, wNightLights);`,
  '}',
  'if (craterNet.y > 0.0) {',
  // A frayed thin line, hotter in the middle, with a glow of about a metre on the crust beside it.
  '  float craterFray = (wNoise(vTerrainWorld.xz * 1.7) - 0.5) * 0.34 + (wNoise(vTerrainWorld.xz * 5.1 + 7.0) - 0.5) * 0.2;',
  '  float craterD = max(craterNet.x + craterFray, 0.0);',
  // M4.18: the map paints a crack from half of it on; below that the crust is closed and dark.
  '  float craterAlive = smoothstep(0.44, 0.6, craterNet.y);',
  '  float craterLine = (1.0 - smoothstep(0.05, 0.27, craterD)) * craterAlive;',
  '  float craterGlow = exp(-craterD * 1.7) * craterNet.y;',
  '  float craterPulse = 0.78 + 0.22 * sin(wTime * 1.3 + wNoise(vTerrainWorld.xz * 0.13) * 6.2831);',
  `  totalEmissiveRadiance += ${glslVec3(EMBER_COLOR.r, EMBER_COLOR.g, EMBER_COLOR.b)} * (craterLine * ${f(EMBER_GLOW * 0.8)} + craterGlow * 0.42) * craterPulse;`,
  '}',
  // M4.18: in the waste exactly the cells that burn (`crack-field.ts`).
  crackFieldGlsl('vTerrainWorld.xz'),
  'if (crackD < 2.5 && craterOwn < 1.0) {',
  crackGlowGlsl(
    '(wNoise(vTerrainWorld.xz * 1.7) * 0.62 + wNoise(vTerrainWorld.xz * 5.1 + 7.0) * 0.38)',
    '(1.0 - craterOwn)',
  ),
  '  diffuseColor.rgb *= 1.0 - 0.78 * crackChar;',
  '  float crackPulse = (0.78 + 0.22 * sin(wTime * 1.3 + wNoise(vTerrainWorld.xz * 0.13) * 6.2831)) * (0.72 + 0.5 * wNoise(vTerrainWorld.xz * 0.9 + 3.0));',
  `  totalEmissiveRadiance += ${glslVec3(EMBER_COLOR.r, EMBER_COLOR.g, EMBER_COLOR.b)} * crackLight * ${f(EMBER_GLOW * 0.8)} * crackPulse;`,
  '}',
].join('\n');

/** Share of the sun or the moon a pool of rain gives back; the rest of the ground is only darker. */
const RAIN_GLINT = 0.12;
/** The same for wet mud and the band of a shore: its ground and the small pools on it. */
const MUD_SHINE = { ground: 0.05, pool: 0.14 } as const;

/** Cloud shadows and the wet / snow sun sheen (after `#include <lights_fragment_end>`). */
const LIGHTS_GLSL = [
  // The sun's diffuse light is already cloud-shadowed by W4's fog chunk; the sheen follows it.
  'if (terrainWet + terrainSnow > 0.01) {',
  '  float terrainCloud = W_CLOUD(vTerrainWorld.xz);',
  '  vec3 terrainV = normalize(cameraPosition - vTerrainWorld);',
  '  vec3 terrainH = normalize(wSunDirection + terrainV);',
  '  float terrainSpec = pow(max(dot(normalize(vTerrainNormal), terrainH), 0.0), 64.0);',
  // M6.3: wet rock is rough: no milky streaks of the low sun or moon on the cliffs of the coast.
  `  terrainSpec *= mix(1.0, 0.45 * smoothstep(0.8, 0.97, normalize(vTerrainNormal).y), ${southAt('vTerrainWorld.z')});`,
  // M6.4: down to the coast one looks into the sun: the mud of the alder wood lay there like patches of cream.
  `  terrainSpec *= mix(1.0, 0.14, ${southAt('vTerrainWorld.z + 190.0')});`,
  // Grass, earth and mud drink the water up; only small flat pools between them glint, in the rain and on the mud of a marsh or
  // a shore. One mirror over the whole meadow showed the net of the terrain and a white field under the moon.
  '  float pools = 0.0;',
  '  if (wWetness + terrainGloss > 0.01) {',
  '    pools = wNoise(vTerrainWorld.xz * 0.6) * 0.55 + wNoise(vTerrainWorld.xz * 2.3 + 5.0) * 0.3 + wNoise(vTerrainWorld.xz * 9.0) * 0.15;',
  '    pools = smoothstep(0.58, 0.8, pools) * smoothstep(0.94, 0.99, normalize(vTerrainNormal).y);',
  '  }',
  `  float mudShine = terrainGloss * mix(${f(MUD_SHINE.ground)}, ${f(MUD_SHINE.pool)}, pools);`,
  '  reflectedLight.directDiffuse += wSunColor * terrainSpec * (terrainMirror * 0.5 + mudShine + terrainSnow * 0.18) * terrainCloud;',
  '  float rainSpec = pow(max(terrainH.y, 0.0), 160.0) * pools * wWetness * (1.0 - terrainSnow);',
  // The coast has puddles of its own on the paving (M6.3); there the pools are only a hint.
  `  rainSpec *= mix(1.0, 0.35, ${southAt('vTerrainWorld.z')});`,
  `  reflectedLight.directDiffuse += wSunColor * rainSpec * ${f(RAIN_GLINT)} * terrainCloud;`,
  '}',
].join('\n');

/** M4.14: the shaded side of far cliffs (`shader-chunks.ts`, shared with the mountain ring). */
const SHADE = shadeLiftGlsl('vTerrainWorld', 'vTerrainNormal');
const FAR_SHADE = shadeLiftGlsl('vTerrainWorld', 'farSlope');

const VERTEX_HEAD = [
  `attribute vec4 ${TILE_ATTRIBUTES.splatA};`,
  `attribute vec4 ${TILE_ATTRIBUTES.splatB};`,
  `attribute vec4 ${TILE_ATTRIBUTES.misc};`,
  `attribute vec4 ${TILE_ATTRIBUTES.region};`,
  'varying vec4 vSplatA;',
  'varying vec4 vSplatB;',
  'varying vec4 vMisc;',
  'varying vec3 vRegion;',
  'varying vec3 vTerrainWorld;',
  'varying vec3 vTerrainNormal;',
  'varying vec3 vTerrainBroad;',
  GROUND_NOISE_GLSL,
].join('\n');

const VERTEX_BODY = [
  `vSplatA = ${TILE_ATTRIBUTES.splatA};`,
  `vSplatB = ${TILE_ATTRIBUTES.splatB};`,
  `vMisc = ${TILE_ATTRIBUTES.misc};`,
  `vRegion = ${TILE_ATTRIBUTES.region}.xyz;`,
  // Terrain meshes are not transformed: model space = world space.
  'vTerrainWorld = position;',
  'vTerrainNormal = normal;',
  // Noise tens of metres wide is a straight line between two vertices: they ask for it, not every pixel.
  'vec2 broadP = position.xz;',
  'vTerrainBroad = vec3(wNoise(broadP / terrainMacroM.x + 17.3) * 0.65 + wNoise(broadP / terrainMacroM.y + 3.7) * 0.35, wNoise(broadP / 29.0 + 11.0), wNoise(broadP / 85.0));',
].join('\n');

const FRAGMENT_HEAD = [
  'varying vec4 vSplatA;',
  'varying vec4 vSplatB;',
  'varying vec4 vMisc;',
  'varying vec3 vRegion;',
  'varying vec3 vTerrainWorld;',
  'varying vec3 vTerrainNormal;',
  // x = macro noise, y = noise of the hue, z = dry crests and lush hollows.
  'varying vec3 vTerrainBroad;',
  ATMOSPHERE_UNIFORMS_GLSL,
  GROUND_NOISE_GLSL,
  COAST_BEDS_GLSL,
  REGION_FIELD_GLSL,
].join('\n');

/** Options shared by the terrain materials. */
export interface TerrainMaterialOptions {
  readonly uniforms: AtmosphereUniforms;
  /** Linear filtering level for the layer textures. */
  readonly anisotropy?: number;
  /** M6.3: paving of the walled town of the map and the texture channel of `cobble`. */
  readonly paving?: { readonly layout: TownPaving; readonly channel: number } | null;
  /** M6.3: the zone has the southern coast (its falls wet the rock around them). */
  readonly coast?: readonly WetFall[] | null;
  /** M6.4: the salt pans of the coast: their dykes are salt. */
  readonly works?: SaltWorks | null;
  /** M6.3: hierarchy of the town ground: the baked mask and its texture. */
  readonly town?: { readonly mask: TownGroundMask; readonly texture: Texture } | null;
  /** False = tiles without crops. */
  readonly fields?: boolean;
  /** False = tiles of the coast without a share of Slaniska or Vraní útesy. */
  readonly regions?: boolean;
  /** False = tiles the volcano and the burning cracks never reach. */
  readonly fire?: boolean;
}

/**
 * Near tile material (medium/high): channels with or without textures, smooth normals. One material and one shader program for all
 * tiles of the same `TileLand`.
 */
export function createTileMaterial(
  channels: readonly TileChannel[],
  detail: TerrainDetail,
  rockChannel: number,
  options: TerrainMaterialOptions,
): MeshLambertMaterial {
  const material = new MeshLambertMaterial({ color: 0xffffff, vertexColors: true });
  material.name = 'terrain:world';
  const anisotropy = options.anisotropy ?? 1;
  for (const channel of channels) {
    const texture = channel.texture;
    if (!texture) continue;
    if (texture.anisotropy < anisotropy || texture.minFilter !== LinearMipmapLinearFilter) {
      texture.anisotropy = Math.max(texture.anisotropy, anisotropy);
      texture.minFilter = LinearMipmapLinearFilter;
      texture.needsUpdate = true;
    }
  }
  const fire = options.fire ?? true;
  const regions = options.regions ?? true;
  const code = tileFragmentCode(
    channels,
    detail,
    rockChannel,
    options.paving ?? null,
    options.coast ?? null,
    options.town?.mask ?? null,
    options.works ?? null,
    options.fields ?? true,
    fire,
    regions,
  );
  const key = `terrain-world:${codeHash(code)}`;
  material.customProgramCacheKey = () =>
    material.defines?.TERRAIN_LITE !== undefined ? `${key}:lite` : key;
  material.onBeforeCompile = (shader) => {
    bindAtmosphereUniforms(shader, options.uniforms);
    bindNoise(shader);
    channels.forEach((channel, c) => {
      if (channel.texture) shader.uniforms[`uTerrainTex${c}`] = { value: channel.texture };
    });
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>\nconst vec2 terrainMacroM = vec2(${f(detail.macro_tile_m * 0.6)}, ${f(detail.macro_tile_m * 0.29)});\n${VERTEX_HEAD}`,
      )
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${VERTEX_BODY}`);
    if (fire) {
      bindCrater(shader);
      shader.uniforms.uCracksBox = TERRAIN_CRACKS_BOX;
      shader.uniforms.uCracks = TERRAIN_CRACKS;
    }
    if (options.town) shader.uniforms[TOWN_GROUND_UNIFORM] = { value: options.town.texture };
    const samplers = [
      ...channels.map((channel, c) =>
        channel.texture ? `uniform sampler2D uTerrainTex${c};` : '',
      ),
      options.town ? `uniform sampler2D ${TOWN_GROUND_UNIFORM};` : '',
    ].join('\n');
    // M6.3: a finer penumbra on `high` (the dots of three's five samples show on pale paving).
    shader.fragmentShader = smoothShadows(shader.fragmentShader, '!defined( TERRAIN_LITE )')
      .replace(
        '#include <common>',
        `#include <common>\n${FRAGMENT_HEAD}\n${fire ? `${CRATER_PARS_GLSL}\n${CRACK_PARS_GLSL}\n` : ''}${samplers}`,
      )
      .replace(
        '#include <map_fragment>',
        `float terrainSnow = 0.0;\nfloat terrainWet = 0.0;\nfloat terrainDry = 0.0;\nfloat terrainFilm = 0.0;\nfloat terrainGloss = 0.0;\nfloat terrainMirror = 0.0;\nvec3 terrainBump = vec3(0.0);\n${fire ? craterNetGlsl('vTerrainWorld.xz') : ''}\n{\n${code}\n}`,
      )
      // Round 2: the rock bump bends the shading normal (view space).
      .replace(
        '#include <normal_fragment_maps>',
        '#include <normal_fragment_maps>\nnormal = normalize(normal + (viewMatrix * vec4(terrainBump, 0.0)).xyz);',
      )
      // The vertex colour is consumed by the channel shift above.
      .replace('#include <color_fragment>', '')
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>\n${fire ? EMBER_GLSL : ''}`,
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>\n${LIGHTS_GLSL}\n${regions ? REGION_FILM_GLSL : ''}\n${SHADE.ambient}`,
      )
      .replace('#include <fog_fragment>', SHADE.fog);
    cloudShadowPerVertex(shader, 'position');
  };
  return material;
}

/**
 * Round 2: the lite terrain shader (medium): one detail tap per channel (no stochastic second
 * tap) and rock strata without the facet bump. Recompiles once when it changes.
 */
export function setTerrainLite(material: MeshLambertMaterial, lite: boolean): void {
  const has = material.defines?.TERRAIN_LITE !== undefined;
  if (has === lite) return;
  const defines = { ...(material.defines ?? {}) };
  if (lite) defines.TERRAIN_LITE = '';
  else delete defines.TERRAIN_LITE;
  material.defines = defines;
  material.needsUpdate = true;
}

/** M4.17: the volcano and the cracks on `low`: they do not glow there, so they are painted. */
const FLAT_FIRE_GLSL = `#include <emissivemap_fragment>\n${craterNetGlsl('vCraterAt.xz')}\n${crackFieldGlsl('vCraterAt.xz')}\nfloat crackPaint = max((1.0 - smoothstep(0.34, 0.5, crackD)) * (1.0 - craterOwn), (1.0 - smoothstep(0.22, 0.36, craterNet.x)) * smoothstep(0.3, 0.6, craterNet.y));\ndiffuseColor.rgb *= 1.0 - 0.8 * crackPaint;\ntotalEmissiveRadiance += ${glslVec3(...LOW_CRACK)} * crackPaint;\nif (uCrater.z > 0.0) diffuseColor.rgb *= mix(vec3(0.52, 0.42, 0.38), vec3(1.0), smoothstep(uCrater.z * 0.3, uCrater.z * 1.1, distance(vCraterAt.xz, uCrater.xy)));\n${volcanoColorGlsl('diffuseColor.rgb', 'vCraterAt', 'wNoise', ROCK_LIGHT)}\n${volcanoGlowGlsl('totalEmissiveRadiance', 'vCraterAt', 'wNoise')}`;

/** `low` near tiles: flat-shaded vertex colours (the look before M4.3). */
export function createFlatTileMaterial(
  uniforms: AtmosphereUniforms,
  /** False = tiles the volcano and the burning cracks never reach. */
  fire = true,
): MeshLambertMaterial {
  const material = new MeshLambertMaterial({ vertexColors: true, flatShading: true });
  material.name = 'terrain:flat';
  // M6.3: the skirt of a tile takes the light of the ground above it. Flat shading lit the hanging
  // faces from the side, so a seam between two levels of detail showed as a dashed black line.
  material.customProgramCacheKey = () => (fire ? 'terrain-flat:fire' : 'terrain-flat');
  material.onBeforeCompile = (shader) => {
    bindAtmosphereUniforms(shader, uniforms);
    if (fire) {
      bindCrater(shader);
      shader.uniforms.uCracksBox = TERRAIN_CRACKS_BOX;
      shader.uniforms.uCracks = TERRAIN_CRACKS;
    }
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>\nvarying vec3 vSkirtNormal;\nvarying vec3 vCraterAt;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>\nvSkirtNormal = normalMatrix * objectNormal;\nvCraterAt = position;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>\nvarying vec3 vSkirtNormal;\nvarying vec3 vCraterAt;\n${ATMOSPHERE_UNIFORMS_GLSL}\n${WORLD_NOISE_GLSL}\n${fire ? `${CRATER_PARS_GLSL}\n${CRACK_PARS_GLSL}` : ''}`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        fire ? FLAT_FIRE_GLSL : '#include <emissivemap_fragment>',
      )
      .replace(
        '#include <normal_fragment_begin>',
        '#include <normal_fragment_begin>\nif (abs((vec4(normal, 0.0) * viewMatrix).y) < 0.12) normal = normalize(vSkirtNormal);',
      );
    darkenPlainGreen(shader, uniforms);
  };
  return material;
}

/** The floor of the crater and the volcano around it (`crater-net.ts`). */
function bindCrater(shader: { uniforms: Record<string, unknown> }): void {
  shader.uniforms.uCrater = TERRAIN_CRATER;
  shader.uniforms.uCraterNet = TERRAIN_CRATER_NET;
  Object.assign(shader.uniforms, TERRAIN_VOLCANO);
}

/**
 * The wall of the volcano on the far mesh: light of the drawn triangle. Its crest is one sample wide, so the vertices there look
 * up into the sky, and every tooth became a pale icicle.
 */
const CONE_FACETS = [
  'vec3 farSlope = vTerrainNormal;',
  `if ( cone.w > 0.0 && cone.z > ${f(CRATER.floorRadius + 1)} && cone.z < ${f(VOLCANO_LOOK.foot)} ) {`,
  '  vec3 coneFacet = normalize( cross( dFdx( vViewPosition ), dFdy( vViewPosition ) ) );',
  '  if ( dot( coneFacet, vViewPosition ) < 0.0 ) coneFacet = - coneFacet;',
  '  normal = normalize( mix( normal, coneFacet, 0.9 ) );',
  '  farSlope = normalize( cross( dFdx( vTerrainWorld ), dFdy( vTerrainWorld ) ) );',
  '  farSlope = mix( normalize( vTerrainNormal ), vec3( farSlope.x, abs( farSlope.y ), farSlope.z ), 0.9 );',
  '}',
].join('\n');

/** Tile mask of the far mesh: one byte per near tile, 255 = built (the far mesh is cut there). */
export interface TileMask {
  readonly texture: DataTexture;
  readonly cols: number;
  readonly rows: number;
  set(tx: number, tz: number, built: boolean): void;
  dispose(): void;
}

export function createTileMask(cols: number, rows: number): TileMask {
  const data = new Uint8Array(Math.max(1, cols * rows));
  const texture = new DataTexture(
    data,
    Math.max(1, cols),
    Math.max(1, rows),
    RedFormat,
    UnsignedByteType,
  );
  texture.magFilter = NearestFilter;
  texture.minFilter = NearestFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return {
    texture,
    cols,
    rows,
    set(tx, tz, built) {
      if (tx < 0 || tz < 0 || tx >= cols || tz >= rows) return;
      const value = built ? 255 : 0;
      if (data[tz * cols + tx] === value) return;
      data[tz * cols + tx] = value;
      texture.needsUpdate = true;
    },
    dispose() {
      texture.dispose();
    },
  };
}

/**
 * Far mesh material: vertex colours with slope rock, snow, ember glow and wetness (`shaded` = medium/high; `low` only the flat colours), cut out where near tiles are built.
 */
export function createFarMaterial(
  mask: TileMask,
  options: TerrainMaterialOptions & { readonly shaded: boolean },
): MeshLambertMaterial {
  const material = new MeshLambertMaterial({
    vertexColors: true,
    flatShading: !options.shaded,
  });
  material.name = options.shaded ? 'terrain:far' : 'terrain:far_flat';
  const shaded = options.shaded;
  material.customProgramCacheKey = () => (shaded ? 'terrain-far:shaded' : 'terrain-far:flat');
  material.onBeforeCompile = (shader) => {
    bindAtmosphereUniforms(shader, options.uniforms);
    bindNoise(shader);
    bindCrater(shader);
    shader.uniforms.uTileMask = { value: mask.texture };
    shader.uniforms.uTileGrid = { value: [mask.cols, mask.rows] };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        [
          '#include <common>',
          `attribute vec4 ${TILE_ATTRIBUTES.misc};`,
          `attribute vec4 ${TILE_ATTRIBUTES.region};`,
          'varying vec4 vMisc;',
          'varying vec3 vRegion;',
          'varying vec3 vTerrainWorld;',
          'varying vec3 vTerrainNormal;',
        ].join('\n'),
      )
      .replace(
        '#include <begin_vertex>',
        [
          '#include <begin_vertex>',
          `vMisc = ${TILE_ATTRIBUTES.misc};`,
          `vRegion = ${TILE_ATTRIBUTES.region}.xyz;`,
          'vTerrainWorld = position;',
          'vTerrainNormal = normal;',
        ].join('\n'),
      );
    const fragmentHead = [
      'uniform sampler2D uTileMask;',
      'uniform vec2 uTileGrid;',
      'varying vec4 vMisc;',
      'varying vec3 vRegion;',
      'varying vec3 vTerrainWorld;',
      'varying vec3 vTerrainNormal;',
      ATMOSPHERE_UNIFORMS_GLSL,
      GROUND_NOISE_GLSL,
      COAST_BEDS_GLSL,
      REGION_FIELD_GLSL,
      CRATER_PARS_GLSL,
    ].join('\n');
    const cut = [
      `vec2 farTile = floor(vTerrainWorld.xz / ${f(TERRAIN_TILE_M)});`,
      'if (farTile.x >= 0.0 && farTile.y >= 0.0 && farTile.x < uTileGrid.x && farTile.y < uTileGrid.y) {',
      '  if (texture2D(uTileMask, (farTile + 0.5) / uTileGrid).r > 0.5) discard;',
      '}',
    ].join('\n');
    const shading = shaded
      ? [
          '#include <color_fragment>',
          'vec3 farN = normalize(vTerrainNormal);',
          'float farNoise = wNoise(vTerrainWorld.xz / 9.0) * 0.6 + wNoise(vTerrainWorld.xz / 31.0) * 0.4;',
          'diffuseColor.rgb *= 0.88 + 0.24 * farNoise;',
          'vec2 farP = vTerrainWorld.xz;',
          REGION_FAR_GLSL,
          'float farRock = (1.0 - smoothstep(0.74, 0.92, farN.y)) * (1.0 - vMisc.w * smoothstep(0.45, 0.7, farN.y));',
          // Round 3: the shared rock palette (as the near cliffs and the ring).
          'diffuseColor.rgb = mix(diffuseColor.rgb, wRegionRock(wRockPalette(vTerrainWorld, farNoise) * (0.8 + 0.35 * farNoise), vRegion.xy, vTerrainWorld, farN, length(fwidth(vTerrainWorld))), farRock);',
          // M6.3: the fractures of the near cliffs, or the edge of the near tiles shows as a vertical
          // line on the southern face of the rim. Only there: the old regions keep their far look.
          `float farSouth = smoothstep(${f(FAR_CREVICE_Z[0])}, ${f(FAR_CREVICE_Z[1])}, vTerrainWorld.z);`,
          'float farPx = length(fwidth(vTerrainWorld));',
          'if (farSouth * farRock > 0.01) {',
          '  diffuseColor.rgb *= 1.0 - 0.7 * wCrevice(vTerrainWorld, farN, farPx) * smoothstep(0.85, 0.45, farN.y) * farRock * farSouth;',
          '  diffuseColor.rgb *= mix(1.0, coastBeds(vTerrainWorld, farN, farPx), farRock * farSouth);',
          '}',
          `float farSnowLine = ${f(SNOW_LINE_M)} + (farNoise - 0.5) * 14.0;`,
          'float farSnow = max(vMisc.x * smoothstep(0.4, 0.65, farN.y), smoothstep(farSnowLine - 4.0, farSnowLine + 6.0, vTerrainWorld.y) * smoothstep(0.5, 0.8, farN.y + 0.08));',
          `diffuseColor.rgb = mix(diffuseColor.rgb, ${glslVec3(SNOW_COLOR.r, SNOW_COLOR.g, SNOW_COLOR.b)}, farSnow);`,
          craterNetGlsl('vTerrainWorld.xz'),
          volcanoColorGlsl('diffuseColor.rgb', 'vTerrainWorld', 'wNoise', ROCK_LIGHT),
          'diffuseColor.rgb *= mix(1.0, 0.6, clamp(max(vMisc.z * 0.5, wWetness * (1.0 - farSnow)), 0.0, 1.0));',
        ].join('\n')
      : [
          '#include <color_fragment>',
          craterNetGlsl('vTerrainWorld.xz'),
          volcanoColorGlsl('diffuseColor.rgb', 'vTerrainWorld', 'wNoise', ROCK_LIGHT),
        ].join('\n');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${fragmentHead}`)
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>\n${cut}`)
      .replace('#include <color_fragment>', shading)
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>\n${CONE_FACETS}`,
      );
    if (shaded) {
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <emissivemap_fragment>',
          [
            '#include <emissivemap_fragment>',
            `totalEmissiveRadiance += ${glslVec3(EMBER_COLOR.r, EMBER_COLOR.g, EMBER_COLOR.b)} * vMisc.y * ${f(EMBER_GLOW * 0.35)};`,
            volcanoGlowGlsl('totalEmissiveRadiance', 'vTerrainWorld', 'wNoise'),
          ].join('\n'),
        )
        .replace(
          '#include <lights_fragment_end>',
          `#include <lights_fragment_end>\n${FAR_SHADE.ambient}`,
        )
        .replace('#include <fog_fragment>', FAR_SHADE.fog);
      // M6.3: from the coast distant ridges fade into the sky behind them, like the mountain ring.
      fadeIntoSky(shader, options.uniforms);
    } else {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>\n${volcanoGlowGlsl('totalEmissiveRadiance', 'vTerrainWorld', 'wNoise')}`,
      );
      darkenPlainGreen(shader, options.uniforms);
    }
  };
  return material;
}
