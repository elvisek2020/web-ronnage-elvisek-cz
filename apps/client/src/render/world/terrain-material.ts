/**
 * Textured terrain (M4.3, docs/milestones/M4.3.md §7.8): per-vertex splat weights of the map's
 * ground types and a `MeshLambertMaterial` that blends one texture per ground type in the
 * fragment shader (`onBeforeCompile`), with world-space UVs (`xz / tile_m`).
 *
 * Every texture is rescaled to the brightness of today's flat ground colour of its layer
 * (`GROUND_COLORS`): the texture's mean colour is read from its smallest mipmap level, so dark
 * watercolour albedo keeps the scene's tonal balance while the texture brings hue and grain.
 * A layer whose texture failed to load is drawn in its flat colour; the per-vertex brightness
 * jitter of the flat look (`terrainShade`) is multiplied in on top.
 *
 * The weight maths is pure and unit-tested; the shader glue only runs in the browser.
 */
import { GROUND_TYPES, type GroundType, type TerrainDetail } from '@ronnage/content-schema';
import {
  Color,
  Float32BufferAttribute,
  LinearMipmapLinearFilter,
  MeshLambertMaterial,
  SRGBColorSpace,
  type BufferGeometry,
  type Texture,
  type WebGLProgramParametersWithUniforms,
} from 'three';

/**
 * The decoded ground grid (`GroundField` of `terrain.ts`, structurally; no import, so the terrain
 * module can build on this one without a cycle).
 */
export interface SplatField {
  readonly cols: number;
  readonly rows: number;
  readonly palette: readonly GroundType[];
  readonly cells: Uint8Array;
}

/**
 * Ground types with their own splat layer (two vec4 attributes carry up to 8 weights): the M4
 * types. M6.2 (designer interim, W3 replaces it with tinted layers, docs/milestones/M6.2.md §11.1)
 * draws every later type with the layer of a related M4 type (`SPLAT_LAYER_OF`).
 */
export const SPLAT_GROUND_TYPES = GROUND_TYPES.slice(0, 8) as readonly GroundType[];
export const SPLAT_LAYERS = SPLAT_GROUND_TYPES.length;

/** Splat layer of every ground type (M4 types: their own index). */
export const SPLAT_LAYER_OF: Readonly<Record<GroundType, number>> = {
  ...(Object.fromEntries(SPLAT_GROUND_TYPES.map((type, index) => [type, index])) as Record<
    GroundType,
    number
  >),
  sand: 7,
  mud: 2,
  heath: 1,
  boardwalk: 6,
  ash: 5,
  ember: 5,
  snow: 5,
  field: 2,
  salt: 7,
};

/** Attribute names on the terrain geometry (textured material only). */
export const SPLAT_ATTRIBUTES = ['splatA', 'splatB'] as const;
export const SHADE_ATTRIBUTE = 'terrainShade';

/** Overall brightness factor of the textured terrain (tuning; 1 = flat-colour brightness). */
export const TERRAIN_TEXTURE_BRIGHTNESS = 1;
/**
 * Share of the flat palette hue mixed into each layer (0 = the texture's own colours, 1 = the
 * flat colour with only the texture's light/dark grain). Keeps grass, stone and dirt in the
 * scene's palette whatever the source textures' tint.
 */
export const TERRAIN_PALETTE_MIX = 0.35;

const GROUND_INDEX = SPLAT_LAYER_OF;

/**
 * Weights of every `GROUND_TYPES` entry at vertex (ix, iz): the share of each type among the (up
 * to four) cells sharing the vertex. Sums to 1; a vertex without cells (never on a valid grid)
 * is all grass. Interpolated across the triangles this gives a soft 1-cell blend between grounds.
 */
export function vertexSplatWeights(
  field: SplatField,
  ix: number,
  iz: number,
  out = new Float32Array(SPLAT_LAYERS),
): Float32Array {
  out.fill(0);
  let count = 0;
  for (let dz = -1; dz <= 0; dz++) {
    for (let dx = -1; dx <= 0; dx++) {
      const col = ix + dx;
      const row = iz + dz;
      if (col < 0 || row < 0 || col >= field.cols || row >= field.rows) continue;
      const type = field.palette[field.cells[row * field.cols + col] as number];
      if (type === undefined) continue;
      out[GROUND_INDEX[type]] = (out[GROUND_INDEX[type]] as number) + 1;
      count++;
    }
  }
  if (count === 0) {
    out[0] = 1;
    return out;
  }
  for (let i = 0; i < out.length; i++) out[i] = (out[i] as number) / count;
  return out;
}

/**
 * Packs the weights of every grid vertex (`(cols + 1) * (rows + 1)`, row-major from the NW
 * corner like `terrainHeights`) into two vec4 arrays: A = types 0–3, B = types 4–7.
 */
export function splatArrays(field: SplatField): { a: Float32Array; b: Float32Array } {
  const stride = field.cols + 1;
  const count = stride * (field.rows + 1);
  const a = new Float32Array(count * 4);
  const b = new Float32Array(count * 4);
  const weights = new Float32Array(SPLAT_LAYERS);
  for (let iz = 0; iz <= field.rows; iz++) {
    for (let ix = 0; ix <= field.cols; ix++) {
      const index = iz * stride + ix;
      vertexSplatWeights(field, ix, iz, weights);
      for (let k = 0; k < 4; k++) {
        a[index * 4 + k] = weights[k] ?? 0;
        b[index * 4 + k] = weights[k + 4] ?? 0;
      }
    }
  }
  return { a, b };
}

/** Adds the splat and shade attributes to a terrain geometry (idempotent). */
export function addSplatAttributes(
  geometry: BufferGeometry,
  field: SplatField,
  shade: Float32Array,
): void {
  if (geometry.getAttribute(SPLAT_ATTRIBUTES[0])) return;
  const { a, b } = splatArrays(field);
  geometry.setAttribute(SPLAT_ATTRIBUTES[0], new Float32BufferAttribute(a, 4));
  geometry.setAttribute(SPLAT_ATTRIBUTES[1], new Float32BufferAttribute(b, 4));
  geometry.setAttribute(SHADE_ATTRIBUTE, new Float32BufferAttribute(shade, 1));
}

/** Relative luminance (Rec. 709) of a linear colour. */
export function luminance(color: Color): number {
  return 0.2126 * color.r + 0.7152 * color.g + 0.0722 * color.b;
}

/** One layer of the shader: which texture slot it samples (or none) and its flat colour. */
export interface TerrainLayerPlan {
  /** Index into `textures`, or -1 when the layer is drawn in its flat colour. */
  readonly texture: number;
  /** Linear flat colour (fallback) and the brightness the texture is scaled to. */
  readonly color: readonly [number, number, number];
  readonly targetLuminance: number;
}

export interface TerrainShaderPlan {
  /** Unique textures in slot order. */
  readonly textures: readonly Texture[];
  /** One entry per `GROUND_TYPES` index. */
  readonly layers: readonly TerrainLayerPlan[];
}

/**
 * Deduplicates the layer textures (several ground types may share one) and records each layer's
 * flat colour. `textures[type]` null/absent = drawn flat. Pure (no GPU), tested.
 */
export function planTerrainShader(
  textures: Partial<Record<GroundType, Texture | null>>,
  colors: Readonly<Record<GroundType, number>>,
): TerrainShaderPlan {
  const unique: Texture[] = [];
  const color = new Color();
  const layers = SPLAT_GROUND_TYPES.map((type): TerrainLayerPlan => {
    const texture = textures[type] ?? null;
    let slot = -1;
    if (texture) {
      slot = unique.indexOf(texture);
      if (slot < 0) slot = unique.push(texture) - 1;
    }
    color.setHex(colors[type]);
    return {
      texture: slot,
      color: [color.r, color.g, color.b],
      targetLuminance: luminance(color),
    };
  });
  return { textures: unique, layers };
}

const f = (value: number) => (Number.isInteger(value) ? `${value}.0` : String(value));
const COMPONENTS = ['x', 'y', 'z', 'w'] as const;

/** GLSL weight expression of layer `index` (`vSplatA.x` … `vSplatB.w`). */
function weightOf(index: number): string {
  return `${index < 4 ? 'vSplatA' : 'vSplatB'}.${COMPONENTS[index % 4] ?? 'x'}`;
}

/** Fragment code replacing `#include <map_fragment>` (exported for a shape test). */
export function terrainFragmentCode(plan: TerrainShaderPlan): string {
  const lines = ['{', '  vec2 terrainUv = vTerrainUv;', '  vec3 terrainAlbedo = vec3(0.0);'];
  plan.textures.forEach((_, slot) => {
    lines.push(`  vec3 terrainTex${slot} = texture2D(uTerrainTex${slot}, terrainUv).rgb;`);
    // Smallest mip level = the texture's mean colour (mipmaps are generated on upload).
    lines.push(
      `  float terrainMean${slot} = max(dot(textureLod(uTerrainTex${slot}, vec2(0.5), 16.0).rgb, vec3(0.2126, 0.7152, 0.0722)), 0.02);`,
    );
    lines.push(
      `  float terrainGrain${slot} = dot(terrainTex${slot}, vec3(0.2126, 0.7152, 0.0722)) / terrainMean${slot};`,
    );
  });
  plan.layers.forEach((layer, index) => {
    const weight = weightOf(index);
    const [r, g, b] = layer.color;
    const flat = `vec3(${f(r)}, ${f(g)}, ${f(b)})`;
    if (layer.texture >= 0) {
      const t = layer.texture;
      lines.push(
        `  terrainAlbedo += mix(terrainTex${t} * (${f(layer.targetLuminance)} / terrainMean${t}), ${flat} * terrainGrain${t}, ${f(TERRAIN_PALETTE_MIX)}) * ${weight};`,
      );
    } else {
      lines.push(`  terrainAlbedo += ${flat} * ${weight};`);
    }
  });
  lines.push(
    `  diffuseColor.rgb *= terrainAlbedo * vTerrainShade * ${f(TERRAIN_TEXTURE_BRIGHTNESS)};`,
  );
  lines.push('}');
  return lines.join('\n');
}

/**
 * Lambert terrain material blending the planned textures. Same flat shading and lighting as the
 * flat material; vertex colours are not used (the shade attribute carries the jitter).
 */
export function createTerrainMaterial(plan: TerrainShaderPlan, tileM: number): MeshLambertMaterial {
  const material = new MeshLambertMaterial({ color: 0xffffff, flatShading: true });
  material.name = 'terrain:textured';
  const key = plan.layers.map((layer) => layer.texture).join(',');
  material.customProgramCacheKey = () => `terrain-splat:${plan.textures.length}:${key}`;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTerrainTile = { value: tileM };
    patchTerrainShader(shader, plan.textures, terrainFragmentCode(plan));
  };
  return material;
}

// --- M4.3.1 terrain detail (docs/milestones/M4.3.1.md §4.4) ---------------------------------------

/** Most texture samples one terrain fragment may take (two per textured layer: tile + macro). */
export const MAX_TERRAIN_SAMPLES = 16;
/** Rotation of the macro sampling (degrees), so its repeats never line up with the detail grid. */
export const MACRO_ROTATION_DEG = 37;
/**
 * The macro sample is read this many times blurrier than its own scale (mip bias via the
 * gradients): it adds large soft light/dark patches, never magnified ghost copies of the pattern.
 */
const MACRO_BLUR = 6;
/** How much the per-vertex brightness jitter of the flat look survives with detail (0–1). */
const DETAIL_SHADE_KEEP = 0.45;
/** Amplitude of the border noise on a layer weight (±half of it). */
const BORDER_NOISE = 0.9;
/** Pull of a texture's light/dark grain on the border (stones poke through grass). */
const BORDER_GRAIN = 0.18;
/** Weights at or below this are skipped (no samples taken for the layer). */
const MIN_WEIGHT = 0.0005;
/**
 * Procedural micro grain (±half of it) over every layer: the soft watercolour textures get some
 * crisp detail up close; it fades out once a pixel covers more than a few centimetres (no shimmer).
 */
const FINE_GRAIN = 0.22;
const FINE_GRAIN_FADE_M: readonly [number, number] = [0.015, 0.09];
/** Mean luminance assumed when a texture's image cannot be read (node tests). */
const FALLBACK_MEAN_LUMINANCE = 0.2;
/** Edge of the canvas the mean colour is read from (browser only). */
const MEAN_SAMPLE_PX = 16;

/** sRGB channel (0–1) to linear. */
function srgbToLinear(value: number): number {
  return value <= 0.04045 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
}

/**
 * Mean linear luminance of a texture's image, read once on the CPU (a small canvas copy) so the
 * shader needs no extra sample for it. Null when the image cannot be drawn (no DOM, no image).
 */
export function textureMeanLuminance(texture: Texture): number | null {
  const image = texture.image as CanvasImageSource | null | undefined;
  if (!image || typeof document === 'undefined') return null;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = MEAN_SAMPLE_PX;
    canvas.height = MEAN_SAMPLE_PX;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return null;
    context.drawImage(image, 0, 0, MEAN_SAMPLE_PX, MEAN_SAMPLE_PX);
    const { data } = context.getImageData(0, 0, MEAN_SAMPLE_PX, MEAN_SAMPLE_PX);
    let sum = 0;
    for (let i = 0; i < data.length; i += 4) {
      const linear = (channel: number) => srgbToLinear((data[i + channel] as number) / 255);
      const isSrgb = texture.colorSpace === SRGBColorSpace;
      const [r, g, b] = isSrgb
        ? [linear(0), linear(1), linear(2)]
        : [(data[i] as number) / 255, (data[i + 1] as number) / 255, (data[i + 2] as number) / 255];
      sum += 0.2126 * r + 0.7152 * g + 0.0722 * b;
    }
    return Math.max(sum / (data.length / 4), 0.02);
  } catch {
    return null;
  }
}

/** Everything the detail shader bakes in besides the textures. */
export interface TerrainDetailPlan {
  readonly shader: TerrainShaderPlan;
  /** Metres per repeat per `GROUND_TYPES` index. */
  readonly layerTiles: readonly number[];
  /** Mean linear luminance per texture slot. */
  readonly means: readonly number[];
  readonly detail: TerrainDetail;
}

/**
 * Detail plan: per-layer tile size (`layer_tile_m[type] ?? tileM`) and the texture means (read
 * from the images, `FALLBACK_MEAN_LUMINANCE` when they cannot be read). Pure except the optional
 * image read.
 */
export function planTerrainDetail(
  shader: TerrainShaderPlan,
  detail: TerrainDetail,
  tileM: number,
  meanOf: (texture: Texture) => number | null = textureMeanLuminance,
): TerrainDetailPlan {
  return {
    shader,
    layerTiles: SPLAT_GROUND_TYPES.map((type) => detail.layer_tile_m[type] ?? tileM),
    means: shader.textures.map((texture) => meanOf(texture) ?? FALLBACK_MEAN_LUMINANCE),
    detail,
  };
}

/** Texture samples one fragment can take at most (every textured layer active at once). */
export function terrainDetailSampleCount(plan: TerrainDetailPlan): number {
  return plan.shader.layers.filter((layer) => layer.texture >= 0).length * 2;
}

/** GLSL helpers of the detail shader: hash-based 2D value noise, two octaves, no texture. */
const NOISE_GLSL = `
float terrainHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float terrainValueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(terrainHash(i), terrainHash(i + vec2(1.0, 0.0)), u.x),
             mix(terrainHash(i + vec2(0.0, 1.0)), terrainHash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float terrainNoise(vec2 p) {
  return terrainValueNoise(p) * 0.65 + terrainValueNoise(p * 2.13 + 5.7) * 0.35;
}`;

/**
 * Fragment code of the detail material (replaces `#include <map_fragment>`, exported for shape
 * tests): every layer with a weight is sampled at its own tile and at the rotated macro scale,
 * its weight is perturbed by noise and the texture grain and sharpened (`blend_sharpness`), the
 * result is renormalised. Layers with zero weight take no samples.
 */
export function terrainDetailFragmentCode(plan: TerrainDetailPlan): string {
  const { detail } = plan;
  const angle = (MACRO_ROTATION_DEG * Math.PI) / 180;
  const cos = Math.cos(angle).toFixed(5);
  const sin = Math.sin(angle).toFixed(5);
  const luma = 'vec3(0.2126, 0.7152, 0.0722)';
  const lines = [
    '{',
    '  vec2 terrainWp = vTerrainWorld;',
    '  vec2 terrainDx = dFdx(terrainWp);',
    '  vec2 terrainDy = dFdy(terrainWp);',
    `  vec2 terrainMacroUv = mat2(${cos}, ${sin}, -${sin}, ${cos}) * terrainWp / ${f(detail.macro_tile_m)};`,
    `  vec2 terrainMacroDx = terrainDx * ${f(MACRO_BLUR / detail.macro_tile_m)};`,
    `  vec2 terrainMacroDy = terrainDy * ${f(MACRO_BLUR / detail.macro_tile_m)};`,
    `  float terrainMacroNoise = terrainNoise(terrainWp / ${f(detail.macro_tile_m * 0.6)} + 17.3);`,
    `  float terrainMacroMix = clamp(${f(detail.macro_strength)} * (0.4 + 1.2 * terrainMacroNoise), 0.0, 1.0);`,
    '  vec3 terrainAcc = vec3(0.0);',
    '  float terrainWsum = 0.0;',
  ];
  plan.shader.layers.forEach((layer, index) => {
    const weight = weightOf(index);
    const [r, g, b] = layer.color;
    const flat = `vec3(${f(r)}, ${f(g)}, ${f(b)})`;
    const noise = `terrainNoise(terrainWp / ${f(detail.blend_noise_m)} + vec2(${f(index * 13.1)}, ${f(index * 7.7)}))`;
    lines.push(`  if (${weight} > ${f(MIN_WEIGHT)}) {`);
    if (layer.texture >= 0) {
      const t = layer.texture;
      const tile = plan.layerTiles[index] as number;
      const mean = f(plan.means[t] as number);
      lines.push(
        `    vec3 tex = textureGrad(uTerrainTex${t}, terrainWp / ${f(tile)}, terrainDx / ${f(tile)}, terrainDy / ${f(tile)}).rgb;`,
        `    vec3 macro = textureGrad(uTerrainTex${t}, terrainMacroUv, terrainMacroDx, terrainMacroDy).rgb;`,
        `    float grain = dot(tex, ${luma}) / ${mean};`,
        `    float macroGrain = dot(macro, ${luma}) / ${mean};`,
        `    vec3 albedo = mix(tex * (${f(layer.targetLuminance)} / ${mean}), ${flat} * grain, ${f(detail.palette_mix)});`,
        '    albedo *= mix(1.0, macroGrain, terrainMacroMix);',
        `    float height = ${weight} * (${f(1 - BORDER_NOISE / 2)} + ${f(BORDER_NOISE)} * ${noise}) + (grain - 1.0) * ${f(BORDER_GRAIN)};`,
      );
    } else {
      lines.push(
        `    vec3 albedo = ${flat} * (0.92 + 0.16 * terrainMacroNoise);`,
        `    float height = ${weight} * (${f(1 - BORDER_NOISE / 2)} + ${f(BORDER_NOISE)} * ${noise});`,
      );
    }
    lines.push(
      `    float blend = pow(max(height, 0.0001), ${f(detail.blend_sharpness)});`,
      '    terrainAcc += albedo * blend;',
      '    terrainWsum += blend;',
      '  }',
    );
  });
  lines.push(
    '  vec3 terrainAlbedo = terrainAcc / max(terrainWsum, 0.00001);',
    '  float terrainPx = max(length(terrainDx), length(terrainDy));',
    `  float terrainFineAmp = (1.0 - smoothstep(${f(FINE_GRAIN_FADE_M[0])}, ${f(FINE_GRAIN_FADE_M[1])}, terrainPx)) * ${f(FINE_GRAIN)};`,
    '  float terrainFine = terrainValueNoise(terrainWp * 7.0) * 0.6 + terrainValueNoise(terrainWp * 17.0 + 3.1) * 0.4;',
    '  terrainAlbedo *= 1.0 + (terrainFine - 0.5) * terrainFineAmp;',
    `  float terrainShade = mix(1.0, vTerrainShade, ${f(DETAIL_SHADE_KEEP)});`,
    `  diffuseColor.rgb *= terrainAlbedo * terrainShade * ${f(TERRAIN_TEXTURE_BRIGHTNESS)};`,
    '}',
  );
  return lines.join('\n');
}

/** Vertex/fragment declarations shared by the M4.3 splat and the detail material. */
function patchTerrainShader(
  shader: WebGLProgramParametersWithUniforms,
  textures: readonly Texture[],
  fragmentCode: string,
  extraFragmentHead = '',
): void {
  textures.forEach((texture, slot) => {
    shader.uniforms[`uTerrainTex${slot}`] = { value: texture };
  });
  shader.vertexShader = shader.vertexShader
    .replace(
      '#include <common>',
      [
        '#include <common>',
        'attribute vec4 splatA;',
        'attribute vec4 splatB;',
        `attribute float ${SHADE_ATTRIBUTE};`,
        'uniform float uTerrainTile;',
        'varying vec4 vSplatA;',
        'varying vec4 vSplatB;',
        'varying float vTerrainShade;',
        'varying vec2 vTerrainUv;',
        'varying vec2 vTerrainWorld;',
      ].join('\n'),
    )
    .replace(
      '#include <begin_vertex>',
      [
        '#include <begin_vertex>',
        'vSplatA = splatA;',
        'vSplatB = splatB;',
        `vTerrainShade = ${SHADE_ATTRIBUTE};`,
        // The terrain mesh is not transformed: model space = world space.
        'vTerrainUv = position.xz / uTerrainTile;',
        'vTerrainWorld = position.xz;',
      ].join('\n'),
    );
  shader.fragmentShader = shader.fragmentShader
    .replace(
      '#include <common>',
      [
        '#include <common>',
        ...textures.map((_, slot) => `uniform sampler2D uTerrainTex${slot};`),
        'varying vec4 vSplatA;',
        'varying vec4 vSplatB;',
        'varying float vTerrainShade;',
        'varying vec2 vTerrainUv;',
        'varying vec2 vTerrainWorld;',
        extraFragmentHead,
      ].join('\n'),
    )
    .replace('#include <map_fragment>', fragmentCode);
}

/**
 * Detail terrain material (quality `terrainDetail`): Lambert with smooth or flat shading
 * (`smooth_normals`), crisp filtering on the layer textures (trilinear + `anisotropy`).
 */
export function createTerrainDetailMaterial(
  plan: TerrainDetailPlan,
  tileM: number,
  anisotropy = 1,
): MeshLambertMaterial {
  const material = new MeshLambertMaterial({
    color: 0xffffff,
    flatShading: !plan.detail.smooth_normals,
  });
  material.name = 'terrain:detail';
  for (const texture of plan.shader.textures) {
    // Shared registry textures: better filtering helps every user of them.
    if (texture.anisotropy < anisotropy || texture.minFilter !== LinearMipmapLinearFilter) {
      texture.anisotropy = Math.max(texture.anisotropy, anisotropy);
      texture.minFilter = LinearMipmapLinearFilter;
      texture.needsUpdate = true;
    }
  }
  const code = terrainDetailFragmentCode(plan);
  let hash = 0;
  for (let i = 0; i < code.length; i++) hash = (Math.imul(hash, 31) + code.charCodeAt(i)) | 0;
  material.customProgramCacheKey = () => `terrain-detail:${plan.shader.textures.length}:${hash}`;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTerrainTile = { value: tileM };
    patchTerrainShader(shader, plan.shader.textures, code, NOISE_GLSL);
  };
  return material;
}
