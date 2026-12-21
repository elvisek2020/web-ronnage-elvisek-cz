/**
 * Shader water (M4.3.1, docs/milestones/M4.3.1.md §4.7, quality `waterDetail`): the stream gets a
 * per-vertex depth (`waterDepth`, 0 at the shore → 1 in the middle) that tints it from shallow to
 * deep and drives a foam line along the shore; two scrolling noise layers bend the lighting normal
 * (ripples flowing along +z) and add a small sun sparkle and a sky sheen at grazing angles. The
 * ford gets the same ripples at half strength in its own pale, see-through colour (it must read as
 * shallow: the sandy bed and the stepping stones stay visible).
 *
 * The geometry and depth maths are pure and unit-tested; the shader glue runs in the browser.
 */
import type { GroundType, WaterDetail } from '@ronnage/content-schema';
import {
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  MeshLambertMaterial,
  Uint32BufferAttribute,
} from 'three';

/** The ground grid subset this module reads (`GroundField` of `terrain.ts`, structurally). */
export interface WaterField {
  readonly cols: number;
  readonly rows: number;
  readonly cellSize: number;
  readonly palette: readonly GroundType[];
  readonly cells: Uint8Array;
}

/** Distance from the shore (m) at which the stream counts as fully deep (`waterDepth` 1). */
export const WATER_FULL_DEPTH_M = 2.5;
/**
 * `waterDepth` of the shore bed vertices (they touch land). Land vertices get a negative depth in
 * proportion to how far their terrain rises above the water surface, so the depth crosses 0
 * exactly at the visible waterline (the surface is linear between the vertices, like the terrain).
 */
export const WATER_SHORE_DEPTH = 0.25;
/** Horizontal run (m) of the shore band between the waterline and the first bed vertex. */
const SHORE_RUN_M = 0.75;
/** Attribute name of the per-vertex depth on the detail water geometry. */
export const WATER_DEPTH_ATTRIBUTE = 'waterDepth';
/** Ripple strength factor of the ford (it is calm and shallow). */
export const FORD_RIPPLE_FACTOR = 0.5;
/** Strength of the sun sparkle (multiplies the sun colour). */
const SPARKLE = 0.9;
/** Strength of the sky sheen at grazing angles. */
const SHEEN = 0.35;

const isWater = (field: WaterField, col: number, row: number): boolean => {
  // Outside the grid counts as water: the stream leaves the map without a shore.
  if (col < 0 || row < 0 || col >= field.cols || row >= field.rows) return true;
  return field.palette[field.cells[row * field.cols + col] as number] === 'water';
};

/**
 * Depth of every grid vertex (`(cols + 1) * (rows + 1)`, row-major from the NW corner): shore bed
 * vertices (touching water and land) `WATER_SHORE_DEPTH`, growing with the chamfer distance (1, √2
 * cells) from them to 1 at `fullDepthM`; vertices touching no water are ≤ 0 by how far their
 * terrain height (`heights`, `terrainHeights`) rises above `surfaceY` relative to `bedY`. So the
 * depth is 0 exactly at the waterline, which drives the shore foam. Pure.
 */
export function waterDepthField(
  field: WaterField,
  heights: Float32Array,
  surfaceY: number,
  bedY: number,
  fullDepthM = WATER_FULL_DEPTH_M,
): Float32Array {
  const stride = field.cols + 1;
  const count = stride * (field.rows + 1);
  const distance = new Float32Array(count);
  for (let iz = 0; iz <= field.rows; iz++) {
    for (let ix = 0; ix <= field.cols; ix++) {
      const wet =
        isWater(field, ix - 1, iz - 1) &&
        isWater(field, ix, iz - 1) &&
        isWater(field, ix - 1, iz) &&
        isWater(field, ix, iz);
      distance[iz * stride + ix] = wet ? Number.POSITIVE_INFINITY : 0;
    }
  }
  const diagonal = Math.SQRT2;
  const relax = (index: number, other: number, step: number) => {
    const candidate = (distance[other] as number) + step;
    if (candidate < (distance[index] as number)) distance[index] = candidate;
  };
  // Two-pass chamfer distance transform.
  for (let iz = 0; iz <= field.rows; iz++) {
    for (let ix = 0; ix <= field.cols; ix++) {
      const i = iz * stride + ix;
      if (ix > 0) relax(i, i - 1, 1);
      if (iz > 0) {
        relax(i, i - stride, 1);
        if (ix > 0) relax(i, i - stride - 1, diagonal);
        if (ix < field.cols) relax(i, i - stride + 1, diagonal);
      }
    }
  }
  for (let iz = field.rows; iz >= 0; iz--) {
    for (let ix = field.cols; ix >= 0; ix--) {
      const i = iz * stride + ix;
      if (ix < field.cols) relax(i, i + 1, 1);
      if (iz < field.rows) {
        relax(i, i + stride, 1);
        if (ix < field.cols) relax(i, i + stride + 1, diagonal);
        if (ix > 0) relax(i, i + stride - 1, diagonal);
      }
    }
  }
  const depths = new Float32Array(count);
  const scale = field.cellSize / Math.max(fullDepthM, 1e-6);
  const range = Math.max(surfaceY - bedY, 1e-6);
  for (let iz = 0; iz <= field.rows; iz++) {
    for (let ix = 0; ix <= field.cols; ix++) {
      const i = iz * stride + ix;
      const touchesWater =
        isWater(field, ix - 1, iz - 1) ||
        isWater(field, ix, iz - 1) ||
        isWater(field, ix - 1, iz) ||
        isWater(field, ix, iz);
      if (!touchesWater) {
        // Land: negative in proportion to the height above the water surface.
        const above = ((heights[i] ?? 0) - surfaceY) / range;
        depths[i] = Math.max(-above * WATER_SHORE_DEPTH, -1);
        continue;
      }
      const d = distance[i] as number;
      // A map that is all water has no shore at all: fully deep.
      depths[i] = Number.isFinite(d)
        ? Math.min(WATER_SHORE_DEPTH + (1 - WATER_SHORE_DEPTH) * d * scale, 1)
        : 1;
    }
  }
  return depths;
}

/**
 * Indexed surface over the masked cells at height `y`: one vertex per used grid corner (so the
 * depth interpolates per cell, unlike the row-run quads of the M4.3 surface), world-space UVs in
 * metres and the `waterDepth` attribute from `depths` (`waterDepthField`). Null without cells. Pure.
 */
export function waterDetailGeometry(
  field: WaterField,
  mask: Uint8Array,
  y: number,
  depths: Float32Array,
): BufferGeometry | null {
  const stride = field.cols + 1;
  const vertexOf = new Map<number, number>();
  const positions: number[] = [];
  const uvs: number[] = [];
  const depthValues: number[] = [];
  const indices: number[] = [];
  const size = field.cellSize;
  const vertex = (ix: number, iz: number): number => {
    const key = iz * stride + ix;
    let index = vertexOf.get(key);
    if (index === undefined) {
      index = positions.length / 3;
      vertexOf.set(key, index);
      positions.push(ix * size, y, iz * size);
      uvs.push(ix * size, iz * size);
      depthValues.push(depths[key] ?? 0);
    }
    return index;
  };
  for (let row = 0; row < field.rows; row++) {
    for (let col = 0; col < field.cols; col++) {
      if (!mask[row * field.cols + col]) continue;
      const nw = vertex(col, row);
      const sw = vertex(col, row + 1);
      const se = vertex(col + 1, row + 1);
      const ne = vertex(col + 1, row);
      // Counter-clockwise seen from above (normal +Y), like the M4.3 surface.
      indices.push(nw, sw, se, nw, se, ne);
    }
  }
  if (indices.length === 0) return null;
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geometry.setAttribute(WATER_DEPTH_ATTRIBUTE, new Float32BufferAttribute(depthValues, 1));
  geometry.setIndex(new Uint32BufferAttribute(indices, 1));
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

/** Uniform values of the water shader (linear colours). Pure. */
export interface WaterLook {
  readonly shallow: Color;
  readonly deep: Color;
  readonly shallowOpacity: number;
  readonly deepOpacity: number;
  readonly foam: Color;
  /** Foam band in depth units (from `foam_width_m`), 0 = no foam. */
  readonly foamWidth: number;
  readonly rippleM: number;
  readonly rippleStrength: number;
}

/** The look of the stream (`ford` false) or of the ford surface (`ford` true). Pure. */
export function waterLook(detail: WaterDetail, ford: boolean): WaterLook {
  if (ford) {
    const color = new Color(detail.ford_color);
    return {
      shallow: color,
      deep: color.clone(),
      shallowOpacity: detail.ford_opacity,
      deepOpacity: detail.ford_opacity,
      foam: new Color(detail.foam_color),
      foamWidth: 0,
      rippleM: detail.ripple_m,
      rippleStrength: detail.ripple_strength * FORD_RIPPLE_FACTOR,
    };
  }
  return {
    shallow: new Color(detail.shallow_color),
    deep: new Color(detail.deep_color),
    shallowOpacity: detail.shallow_opacity,
    deepOpacity: detail.deep_opacity,
    foam: new Color(detail.foam_color),
    // Foam band in depth units: the shore band runs `WATER_SHORE_DEPTH` over `SHORE_RUN_M`.
    foamWidth: Math.min((detail.foam_width_m / SHORE_RUN_M) * WATER_SHORE_DEPTH, 1),
    rippleM: detail.ripple_m,
    rippleStrength: detail.ripple_strength,
  };
}

const NOISE_GLSL = `
float waterHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float waterNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(waterHash(i), waterHash(i + vec2(1.0, 0.0)), u.x),
             mix(waterHash(i + vec2(0.0, 1.0)), waterHash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float waterHeight(vec2 p, vec2 flow) {
  return waterNoise(p + flow) * 0.6 + waterNoise(p * 1.9 - flow * 1.4 + 3.1) * 0.4;
}`;

export interface WaterMaterial {
  readonly material: MeshLambertMaterial;
  /** Animation time in seconds (frozen ripples when not called). */
  setTime(seconds: number): void;
  dispose(): void;
}

export interface WaterMaterialOptions {
  /** Flow speed along +z (m/s, `world.water.flow_mps`). */
  readonly flowMps: number;
  /** Ford surface: no depth attribute, no foam, calmer ripples, its own colour. */
  readonly ford: boolean;
  /** Colour reflected at grazing angles (the sky horizon). */
  readonly sheen: Color;
}

/** Shader water material of the stream or the ford (transparent Lambert, no depth writes). */
export function createWaterMaterial(
  detail: WaterDetail,
  options: WaterMaterialOptions,
): WaterMaterial {
  const look = waterLook(detail, options.ford);
  const material = new MeshLambertMaterial({
    color: 0xffffff,
    transparent: true,
    depthWrite: false,
  });
  material.name = options.ford ? 'water:ford_detail' : 'water:detail';
  const time = { value: 0 };
  const uniforms = {
    uWaterTime: time,
    uWaterShallow: { value: look.shallow },
    uWaterDeep: { value: look.deep },
    uWaterOpacity: { value: [look.shallowOpacity, look.deepOpacity] },
    uWaterFoam: { value: look.foam },
    uWaterFoamWidth: { value: look.foamWidth },
    uWaterRipple: { value: [look.rippleM, look.rippleStrength] },
    uWaterFlow: { value: options.flowMps },
    uWaterSheen: { value: options.sheen },
  };
  material.customProgramCacheKey = () => (options.ford ? 'water-detail:ford' : 'water-detail');
  material.onBeforeCompile = (shader) => {
    for (const [name, uniform] of Object.entries(uniforms)) {
      shader.uniforms[name] = uniform as { value: unknown };
    }
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        [
          '#include <common>',
          options.ford ? '' : `attribute float ${WATER_DEPTH_ATTRIBUTE};`,
          'varying float vWaterDepth;',
          'varying vec2 vWaterWorld;',
        ].join('\n'),
      )
      .replace(
        '#include <begin_vertex>',
        [
          '#include <begin_vertex>',
          `vWaterDepth = ${options.ford ? '0.0' : WATER_DEPTH_ATTRIBUTE};`,
          // The water mesh is not transformed: model space = world space.
          'vWaterWorld = position.xz;',
        ].join('\n'),
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        [
          '#include <common>',
          'uniform float uWaterTime;',
          'uniform vec3 uWaterShallow;',
          'uniform vec3 uWaterDeep;',
          'uniform vec2 uWaterOpacity;',
          'uniform vec3 uWaterFoam;',
          'uniform float uWaterFoamWidth;',
          'uniform vec2 uWaterRipple;',
          'uniform float uWaterFlow;',
          'uniform vec3 uWaterSheen;',
          'varying float vWaterDepth;',
          'varying vec2 vWaterWorld;',
          NOISE_GLSL,
        ].join('\n'),
      )
      .replace(
        '#include <color_fragment>',
        [
          '#include <color_fragment>',
          'vec2 waterP = vWaterWorld / uWaterRipple.x;',
          'vec2 waterFlow = vec2(0.0, -uWaterTime * uWaterFlow / uWaterRipple.x);',
          'float waterDepthT = smoothstep(0.0, 1.0, max(vWaterDepth, 0.0));',
          'vec3 waterColor = mix(uWaterShallow, uWaterDeep, waterDepthT);',
          'float waterAlpha = mix(uWaterOpacity.x, uWaterOpacity.y, waterDepthT);',
          'if (uWaterFoamWidth > 0.0) {',
          '  float foamNoise = waterNoise(vWaterWorld * 1.4 + waterFlow * 1.6);',
          '  float foam = 1.0 - smoothstep(0.0, uWaterFoamWidth, vWaterDepth + (foamNoise - 0.5) * uWaterFoamWidth * 0.9);',
          '  foam *= 0.6 + 0.4 * waterNoise(vWaterWorld * 3.1 - waterFlow * 2.0);',
          '  waterColor = mix(waterColor, uWaterFoam, foam);',
          '  waterAlpha = max(waterAlpha, foam * 0.9);',
          '}',
          'diffuseColor.rgb *= waterColor;',
          // Under the bank (depth < 0) the surface fades out right at the waterline.
          'diffuseColor.a *= waterAlpha * smoothstep(-0.015, 0.01, vWaterDepth);',
        ].join('\n'),
      )
      .replace(
        '#include <normal_fragment_maps>',
        [
          '#include <normal_fragment_maps>',
          'float waterE = 0.12;',
          'float waterH0 = waterHeight(waterP, waterFlow);',
          'float waterHx = waterHeight(waterP + vec2(waterE, 0.0), waterFlow);',
          'float waterHz = waterHeight(waterP + vec2(0.0, waterE), waterFlow);',
          'vec3 waterNormalW = normalize(vec3((waterH0 - waterHx) / waterE * uWaterRipple.y, 1.0, (waterH0 - waterHz) / waterE * uWaterRipple.y));',
          'normal = normalize((viewMatrix * vec4(waterNormalW, 0.0)).xyz);',
        ].join('\n'),
      )
      .replace(
        '#include <lights_fragment_end>',
        [
          '#include <lights_fragment_end>',
          '{',
          '  vec3 waterView = normalize(vViewPosition);',
          `  float waterFresnel = pow(1.0 - saturate(dot(normal, waterView)), 4.0) * ${SHEEN.toFixed(2)};`,
          '  totalEmissiveRadiance += uWaterSheen * waterFresnel;',
          '  diffuseColor.a = min(diffuseColor.a + waterFresnel, 1.0);',
          '  #if NUM_DIR_LIGHTS > 0',
          '    vec3 waterHalf = normalize(directionalLights[0].direction + waterView);',
          '    float waterSpec = pow(saturate(dot(normal, waterHalf)), 120.0);',
          `    totalEmissiveRadiance += directionalLights[0].color * waterSpec * ${SPARKLE.toFixed(2)};`,
          '    diffuseColor.a = min(diffuseColor.a + waterSpec * 0.5, 1.0);',
          '  #endif',
          '}',
        ].join('\n'),
      );
  };
  return {
    material,
    setTime(seconds) {
      time.value = seconds;
    },
    dispose() {
      material.dispose();
    },
  };
}
