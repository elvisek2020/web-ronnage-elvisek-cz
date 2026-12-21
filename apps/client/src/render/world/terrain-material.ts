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
import { GROUND_TYPES, type GroundType } from '@ronnage/content-schema';
import {
  Color,
  Float32BufferAttribute,
  MeshLambertMaterial,
  type BufferGeometry,
  type Texture,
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

/** Number of ground types (two vec4 attributes carry up to 8 weights). */
export const SPLAT_LAYERS = GROUND_TYPES.length;
if (SPLAT_LAYERS > 8) throw new Error('terrain splatting supports at most 8 ground types');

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

const GROUND_INDEX: Readonly<Record<GroundType, number>> = Object.fromEntries(
  GROUND_TYPES.map((type, index) => [type, index]),
) as Record<GroundType, number>;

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
  const layers = GROUND_TYPES.map((type): TerrainLayerPlan => {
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
    plan.textures.forEach((texture, slot) => {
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
        ].join('\n'),
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        [
          '#include <common>',
          ...plan.textures.map((_, slot) => `uniform sampler2D uTerrainTex${slot};`),
          'varying vec4 vSplatA;',
          'varying vec4 vSplatB;',
          'varying float vTerrainShade;',
          'varying vec2 vTerrainUv;',
        ].join('\n'),
      )
      .replace('#include <map_fragment>', terrainFragmentCode(plan));
  };
  return material;
}
