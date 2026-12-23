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
import type { AtmosphereUniforms } from '../atmosphere';
import { GROUND_COLORS } from './ground-palette';
import {
  ATMOSPHERE_UNIFORMS_GLSL,
  WORLD_NOISE_GLSL,
  bindAtmosphereUniforms,
  codeHash,
  glslFloat as f,
  glslVec3,
  shadeLiftGlsl,
} from './shader-chunks';
import { TERRAIN_TILE_M, TILE_ATTRIBUTES, type TerrainChannelPlan } from './terrain-tiles';
import { luminance } from './terrain-material';

/** Snow line (m): above it flat ground turns white (M6.2 §3.3: snow above ~90 m). */
export const SNOW_LINE_M = 105;
/**
 * Emissive strength of the ember cracks (> 1 so the `high` bloom catches them). Round 3: 3.4 (was
 * 2.4, the cracks barely bloomed) plus a wide low-frequency halo (`EMBER_HALO`).
 */
export const EMBER_GLOW = 3.4;
const EMBER_HALO = 0.15;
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

/** Fragment code replacing `#include <map_fragment>` of the tile material (exported for tests). */
export function tileFragmentCode(
  channels: readonly TileChannel[],
  detail: TerrainDetail,
  rockChannel: number,
): string {
  const angle = (MACRO_ROTATION_DEG * Math.PI) / 180;
  const cos = Math.cos(angle).toFixed(5);
  const sin = Math.sin(angle).toFixed(5);
  const macro = detail.macro_tile_m;
  const lines = [
    'vec2 terrainWp = vTerrainWorld.xz;',
    'vec2 terrainDx = dFdx(terrainWp);',
    'vec2 terrainDy = dFdy(terrainWp);',
    'vec3 terrainN = normalize(vTerrainNormal);',
    // Round 4: the flat normal of the drawn triangle (derivatives before any branch): steep rock
    // leans towards it, so cliffs break into chunky lit/shadowed facets instead of smooth clay.
    'vec3 terrainFacetN = normalize(cross(dFdx(vTerrainWorld), dFdy(vTerrainWorld)));',
    'terrainFacetN *= dot(terrainFacetN, terrainN) < 0.0 ? -1.0 : 1.0;',
    `vec2 terrainMacroUv = mat2(${cos}, ${sin}, -${sin}, ${cos}) * terrainWp / ${f(macro)};`,
    `vec2 terrainMacroDx = terrainDx * ${f(MACRO_BLUR / macro)};`,
    `vec2 terrainMacroDy = terrainDy * ${f(MACRO_BLUR / macro)};`,
    `float terrainMacroNoise = wNoise(terrainWp / ${f(macro * 0.6)} + 17.3) * 0.65 + wNoise(terrainWp / ${f(macro * 0.29)} + 3.7) * 0.35;`,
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
    `float terrainBomb = smoothstep(0.38, 0.62, wNoise(terrainWp / ${f(BOMB_CELL_M)} + 5.3));`,
    // Round 2: one fine fray noise shared by every channel border (near only).
    'float terrainFray = terrainPx < 0.08 ? wNoise(terrainWp / 0.7) : 0.5;',
    'vec3 terrainBase = vec3(0.0);',
    'vec3 terrainAcc = vec3(0.0);',
    'float terrainWsum = 0.0;',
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
    if (channel.texture) {
      const tile = f(channel.tileM);
      const mean = f(Number(channel.mean.toFixed(5)));
      lines.push(
        `  vec3 tex = textureGrad(uTerrainTex${c}, terrainWp / ${tile}, terrainDx / ${tile}, terrainDy / ${tile}).rgb;`,
        `  vec3 mac = textureGrad(uTerrainTex${c}, terrainMacroUv, terrainMacroDx, terrainMacroDy).rgb;`,
        // Near only: the rotated second tap (the mip chain already averages far texels).
        '#ifndef TERRAIN_LITE',
        '  if (terrainFar < 0.999 && terrainBomb > 0.001) {',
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
        `  float height = ${w} * (${f(1 - BORDER_NOISE / 2)} + ${f(BORDER_NOISE)} * ${noise}) + (grain - 1.0) * ${f(BORDER_GRAIN)};`,
      );
    } else {
      lines.push(
        `  vec3 albedo = ${base} * (0.9 + 0.2 * terrainMacroNoise);`,
        `  float height = ${w} * (${f(1 - BORDER_NOISE / 2)} + ${f(BORDER_NOISE)} * ${noise});`,
      );
    }
    lines.push(
      `  float blend = pow(max(height, 0.0001), ${f(detail.blend_sharpness)});`,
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
    'vec3 terrainRaw = terrainAcc / max(terrainWsum, 0.00001);',
    'vec3 terrainShift = clamp(vColor.rgb / max(terrainBase, vec3(0.004)), vec3(0.0), vec3(1.6));',
    `float terrainTint = clamp(length(vColor.rgb - terrainBase) / max(length(terrainBase), 0.01) * 2.5 - 0.35, 0.0, 1.0);`,
    `vec3 terrainTinted = vColor.rgb * (dot(terrainRaw, ${LUMA}) / max(dot(terrainBase, ${LUMA}), 0.004));`,
    'vec3 terrainAlbedo = mix(terrainRaw * terrainShift, terrainTinted, terrainTint);',
    'float terrainFine = wNoise(terrainWp * 7.0) * 0.6 + wNoise(terrainWp * 17.0 + 3.1) * 0.4;',
    'terrainAlbedo *= 1.0 + (terrainFine - 0.5) * 0.22 * (1.0 - smoothstep(0.015, 0.09, terrainPx));',
    // Mid-distance hue jitter (±6 %, 40–150 m): broad meadows never read as one flat colour.
    'float terrainHue = (wNoise(terrainWp / 29.0 + 11.0) - 0.5) * 0.12 * smoothstep(0.03, 0.1, terrainPx);',
    'terrainAlbedo *= vec3(1.0 + terrainHue, 1.0 + terrainHue * 0.35, 1.0 - terrainHue * 0.6);',
    // Round 2: three-tone macro hue of green ground (60–120 m noise plus the vertex lushness in
    // the colour alpha: hollows lush, crests dry), so meadows are never one lime colour.
    'float terrainGreen = clamp((terrainAlbedo.g - max(terrainAlbedo.r, terrainAlbedo.b)) / max(terrainAlbedo.g, 0.01) * 3.0, 0.0, 1.0);',
    'float terrainLush = wNoise(terrainWp / 85.0) * 0.85 + (vColor.a - 0.5) * 1.1 + 0.075;',
    `vec3 terrainTone = mix(mix(${glslVec3(...GRASS_DRY)}, vec3(1.0), smoothstep(0.15, 0.5, terrainLush)), ${glslVec3(...GRASS_LUSH)}, smoothstep(0.5, 0.85, terrainLush));`,
    'terrainAlbedo *= mix(vec3(1.0), terrainTone, terrainGreen);',
    // Round 4: distance-stable grass tufts and streaks past the ground cover: noise whose cell
    // follows the pixel footprint (two octaves cross-faded by log2 of metres per pixel), squashed
    // along x, so far meadows show clumps instead of felt.
    'float terrainTuftL = log2(max(terrainPx, 0.004) * 9.0);',
    'float terrainTuftI = floor(terrainTuftL);',
    'float terrainTuftF = terrainTuftL - terrainTuftI;',
    'vec2 terrainTuftP = terrainWp * vec2(0.55, 1.0);',
    'float terrainTuft = mix(wNoise(terrainTuftP * exp2(-terrainTuftI) + 3.3), wNoise(terrainTuftP * exp2(-terrainTuftI - 1.0) + 7.9), terrainTuftF);',
    `terrainAlbedo *= 1.0 + (terrainTuft - 0.5) * ${f(GRASS_TUFT)} * terrainGreen * smoothstep(0.02, 0.06, terrainPx);`,
    // Heather flecks on the muted heath (pink sprigs, never a solid magenta field).
    `float terrainHeath = 1.0 - smoothstep(0.012, 0.03, distance(vColor.rgb, ${glslVec3(...HEATH_LINEAR)}));`,
    'if (terrainHeath > 0.01 && terrainPx < 0.08) {',
    '  float terrainFleck = smoothstep(0.72, 0.8, wNoise(terrainWp * 1.7 + 9.0)) * (1.0 - smoothstep(0.03, 0.08, terrainPx));',
    `  terrainAlbedo = mix(terrainAlbedo, ${glslVec3(...HEATH_FLECK)}, terrainHeath * terrainFleck * 0.65);`,
    '}',
  );
  // Slope rock (round 1): true triplanar mapping (weights |N|^4; faces with a tiny weight are
  // skipped, so most pixels take 1–2 taps), warped faint strata, grass/scree on ledges and dark
  // crevices where the normal bends quickly. Derivatives are taken before any branch.
  const rock = channels[rockChannel];
  const rockTile = f((rock?.tileM ?? 6) * 1.6);
  const rockBaseGlsl = glslVec3(...(rock?.base ?? [0.26, 0.26, 0.24]));
  lines.push(
    'float terrainLedgeNoise = wNoise(terrainWp / 3.7 + 2.9);',
    // Round 3: a walkway cell only suppresses rock on gentle slopes (steep faces above a path
    // stay rock instead of a pale dirt smear).
    'float terrainRock = (1.0 - smoothstep(0.7, 0.86, terrainN.y + (terrainLedgeNoise - 0.5) * 0.14)) * (1.0 - vMisc.w * smoothstep(0.45, 0.7, terrainN.y));',
    'vec3 terrainTriW = pow(abs(terrainN), vec3(4.0));',
    'terrainTriW /= dot(terrainTriW, vec3(1.0));',
    `vec3 terrainRp = vTerrainWorld / ${rockTile};`,
    'vec3 terrainRdx = dFdx(terrainRp);',
    'vec3 terrainRdy = dFdy(terrainRp);',
    'float terrainCurv = length(fwidth(terrainN)) / max(terrainPx, 0.002);',
    // Round 2: metres per pixel on any face (steep faces have tiny xz derivatives).
    'float terrainWorldPx = max(length(fwidth(vTerrainWorld)), terrainPx);',
    'if (terrainRock > 0.01) {',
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
    // Snow: above the snow line on flat enough ground, and on `snow` cells.
    `float terrainSnowLine = ${f(SNOW_LINE_M)} + (wNoise(terrainWp / 23.0) - 0.5) * 12.0;`,
    // Higher up, snow clings to ever steeper faces.
    'float terrainSnowHigh = smoothstep(terrainSnowLine - 4.0, terrainSnowLine + 6.0, vTerrainWorld.y);',
    // Round 2: snow settles on ledges and gentle faces, never as streaks down vertical walls.
    // Round 3: the raw normal (no bump), stricter: no white smears on pillar tops and walls.
    'float terrainSnowSlope = smoothstep(0.7, 0.86, terrainN.y + (terrainLedgeNoise - 0.5) * 0.1 + 0.1 * smoothstep(terrainSnowLine, terrainSnowLine + 40.0, vTerrainWorld.y));',
    // Round 3: `snow` cells only whiten gentle ground (a vertical face above a snow cell stays
    // rock: no white smears down the pillar tops).
    'terrainSnow = max(vMisc.x * smoothstep(0.4, 0.65, terrainN.y), terrainSnowHigh * terrainSnowSlope);',
    `terrainAlbedo = mix(terrainAlbedo, ${glslVec3(SNOW_COLOR.r, SNOW_COLOR.g, SNOW_COLOR.b)} * (0.92 + 0.12 * terrainFine), terrainSnow);`,
    // Wet ground (rain, mud, shores) darkens; the sheen follows after the lights.
    // Round 4: 0.65 (was 0.5): the wet shore band (terrain-tiles `shoreWetness`) reads at
    // gameplay distance.
    'terrainWet = clamp(max(vMisc.z * 0.65, wWetness * (1.0 - terrainSnow)), 0.0, 1.0);',
    'terrainAlbedo *= mix(1.0, 0.58, terrainWet);',
    'diffuseColor.rgb *= terrainAlbedo;',
  );
  return lines.join('\n');
}

/** Emissive ember cracks (after `#include <emissivemap_fragment>`). */
const EMBER_GLSL = [
  'if (vMisc.y > 0.01) {',
  '  vec2 emberP = vTerrainWorld.xz * 0.45;',
  '  float emberRidge = 1.0 - abs(wNoise(emberP) * 2.0 - 1.0);',
  '  float emberRidge2 = 1.0 - abs(wNoise(emberP * 2.3 + 11.0) * 2.0 - 1.0);',
  '  float emberCrack = pow(emberRidge, 10.0) + 0.6 * pow(emberRidge2, 14.0);',
  // Round 3: a soft halo around the cracks (glowing ground, not a flat squiggle decal).
  `  emberCrack += pow(emberRidge, 3.0) * ${f(EMBER_HALO)};`,
  '  float emberPulse = 0.72 + 0.28 * sin(wTime * 1.3 + wNoise(emberP * 0.3) * 6.2831);',
  `  totalEmissiveRadiance += ${glslVec3(EMBER_COLOR.r, EMBER_COLOR.g, EMBER_COLOR.b)} * (emberCrack * ${f(EMBER_GLOW)} + 0.08) * vMisc.y * emberPulse;`,
  '}',
].join('\n');

/** Cloud shadows and the wet / snow sun sheen (after `#include <lights_fragment_end>`). */
const LIGHTS_GLSL = [
  // The sun's diffuse light is already cloud-shadowed by W4's fog chunk; the sheen follows it.
  'float terrainCloud = W_CLOUD(vTerrainWorld.xz);',
  'if (terrainWet + terrainSnow > 0.01) {',
  '  vec3 terrainV = normalize(cameraPosition - vTerrainWorld);',
  '  vec3 terrainH = normalize(wSunDirection + terrainV);',
  '  float terrainSpec = pow(max(dot(normalize(vTerrainNormal), terrainH), 0.0), 64.0);',
  '  reflectedLight.directDiffuse += wSunColor * terrainSpec * (terrainWet * 0.5 + terrainSnow * 0.18) * terrainCloud;',
  '}',
].join('\n');

/** M4.14: the shaded side of far cliffs (`shader-chunks.ts`, shared with the mountain ring). */
const SHADE = shadeLiftGlsl('vTerrainWorld', 'vTerrainNormal');

const VERTEX_HEAD = [
  `attribute vec4 ${TILE_ATTRIBUTES.splatA};`,
  `attribute vec4 ${TILE_ATTRIBUTES.splatB};`,
  `attribute vec4 ${TILE_ATTRIBUTES.misc};`,
  'varying vec4 vSplatA;',
  'varying vec4 vSplatB;',
  'varying vec4 vMisc;',
  'varying vec3 vTerrainWorld;',
  'varying vec3 vTerrainNormal;',
].join('\n');

const VERTEX_BODY = [
  `vSplatA = ${TILE_ATTRIBUTES.splatA};`,
  `vSplatB = ${TILE_ATTRIBUTES.splatB};`,
  `vMisc = ${TILE_ATTRIBUTES.misc};`,
  // Terrain meshes are not transformed: model space = world space.
  'vTerrainWorld = position;',
  'vTerrainNormal = normal;',
].join('\n');

const FRAGMENT_HEAD = [
  'varying vec4 vSplatA;',
  'varying vec4 vSplatB;',
  'varying vec4 vMisc;',
  'varying vec3 vTerrainWorld;',
  'varying vec3 vTerrainNormal;',
  ATMOSPHERE_UNIFORMS_GLSL,
  WORLD_NOISE_GLSL,
].join('\n');

/** Options shared by the terrain materials. */
export interface TerrainMaterialOptions {
  readonly uniforms: AtmosphereUniforms;
  /** Linear filtering level for the layer textures. */
  readonly anisotropy?: number;
}

/**
 * Near tile material (medium/high): channels with or without textures, smooth normals. One
 * material for every tile (one shader program).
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
  const code = tileFragmentCode(channels, detail, rockChannel);
  const key = `terrain-world:${codeHash(code)}`;
  material.customProgramCacheKey = () =>
    material.defines?.TERRAIN_LITE !== undefined ? `${key}:lite` : key;
  material.onBeforeCompile = (shader) => {
    bindAtmosphereUniforms(shader, options.uniforms);
    channels.forEach((channel, c) => {
      if (channel.texture) shader.uniforms[`uTerrainTex${c}`] = { value: channel.texture };
    });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERTEX_HEAD}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${VERTEX_BODY}`);
    const samplers = channels
      .map((channel, c) => (channel.texture ? `uniform sampler2D uTerrainTex${c};` : ''))
      .join('\n');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAGMENT_HEAD}\n${samplers}`)
      .replace(
        '#include <map_fragment>',
        `float terrainSnow = 0.0;\nfloat terrainWet = 0.0;\nvec3 terrainBump = vec3(0.0);\n{\n${code}\n}`,
      )
      // Round 2: the rock bump bends the shading normal (view space).
      .replace(
        '#include <normal_fragment_maps>',
        '#include <normal_fragment_maps>\nnormal = normalize(normal + (viewMatrix * vec4(terrainBump, 0.0)).xyz);',
      )
      // The vertex colour is consumed by the channel shift above.
      .replace('#include <color_fragment>', '')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${EMBER_GLSL}`)
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>\n${LIGHTS_GLSL}\n${SHADE.ambient}`,
      )
      .replace('#include <fog_fragment>', SHADE.fog);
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

/** `low` near tiles: flat-shaded vertex colours (the look before M4.3). */
export function createFlatTileMaterial(): MeshLambertMaterial {
  const material = new MeshLambertMaterial({ vertexColors: true, flatShading: true });
  material.name = 'terrain:flat';
  return material;
}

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
    shader.uniforms.uTileMask = { value: mask.texture };
    shader.uniforms.uTileGrid = { value: [mask.cols, mask.rows] };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        [
          '#include <common>',
          `attribute vec4 ${TILE_ATTRIBUTES.misc};`,
          'varying vec4 vMisc;',
          'varying vec3 vTerrainWorld;',
          'varying vec3 vTerrainNormal;',
        ].join('\n'),
      )
      .replace(
        '#include <begin_vertex>',
        [
          '#include <begin_vertex>',
          `vMisc = ${TILE_ATTRIBUTES.misc};`,
          'vTerrainWorld = position;',
          'vTerrainNormal = normal;',
        ].join('\n'),
      );
    const fragmentHead = [
      'uniform sampler2D uTileMask;',
      'uniform vec2 uTileGrid;',
      'varying vec4 vMisc;',
      'varying vec3 vTerrainWorld;',
      'varying vec3 vTerrainNormal;',
      ATMOSPHERE_UNIFORMS_GLSL,
      WORLD_NOISE_GLSL,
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
          'float farRock = (1.0 - smoothstep(0.74, 0.92, farN.y)) * (1.0 - vMisc.w * smoothstep(0.45, 0.7, farN.y));',
          // Round 3: the shared rock palette (as the near cliffs and the ring).
          'diffuseColor.rgb = mix(diffuseColor.rgb, wRockPalette(vTerrainWorld, farNoise) * (0.8 + 0.35 * farNoise), farRock);',
          `float farSnowLine = ${f(SNOW_LINE_M)} + (farNoise - 0.5) * 14.0;`,
          'float farSnow = max(vMisc.x * smoothstep(0.4, 0.65, farN.y), smoothstep(farSnowLine - 4.0, farSnowLine + 6.0, vTerrainWorld.y) * smoothstep(0.5, 0.8, farN.y + 0.08));',
          `diffuseColor.rgb = mix(diffuseColor.rgb, ${glslVec3(SNOW_COLOR.r, SNOW_COLOR.g, SNOW_COLOR.b)}, farSnow);`,
          'diffuseColor.rgb *= mix(1.0, 0.6, clamp(max(vMisc.z * 0.5, wWetness * (1.0 - farSnow)), 0.0, 1.0));',
        ].join('\n')
      : '#include <color_fragment>';
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${fragmentHead}`)
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>\n${cut}`)
      .replace('#include <color_fragment>', shading);
    if (shaded) {
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <emissivemap_fragment>',
          [
            '#include <emissivemap_fragment>',
            `totalEmissiveRadiance += ${glslVec3(EMBER_COLOR.r, EMBER_COLOR.g, EMBER_COLOR.b)} * vMisc.y * ${f(EMBER_GLOW * 0.35)};`,
          ].join('\n'),
        )
        .replace(
          '#include <lights_fragment_end>',
          `#include <lights_fragment_end>\n${SHADE.ambient}`,
        )
        .replace('#include <fog_fragment>', SHADE.fog);
    }
  };
  return material;
}
