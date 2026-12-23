/**
 * M6.3 tall grass and flowers of the coast (docs/modules/client-render-world.md, "Pobřeží"; medium and
 * high): tufts gathered in the swathes of `meadowAt` (the ground shader paints the same field), denser
 * along the river and at the edges of the groves, with open pasture between them. One merged mesh per
 * 64 m block, blocks near the camera only; the short grass at the character stays with the ground cover.
 * Visual only. Geometry is pure and deterministic (tested).
 */
import {
  BufferGeometry,
  Color,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshLambertMaterial,
} from 'three';
import type { MapProp } from '@ronnage/content-schema';
import { SCATTER_SEED, groveCore, groveDensity } from '@ronnage/shared';
import type { AtmosphereUniforms } from '../atmosphere';
import type { TownPart } from '../town/types';
import { MEADOW_FLOWERS, flowerOf, meadowAt } from './coast-ground';
import { hash01 } from './ground-palette';
import { SOUTH_TREES_Z } from './south-look';
import type { TerrainHeights } from './terrain-heights';
import { coverObstacles, insideObstacle } from './ground-cover';
import { insidePaving, type TownPaving } from './town-paving';

/** Edge of one block of tufts (m). */
export const MEADOW_BLOCK_M = 64;
/** Lattice of the tufts (m); each cell of a swathe holds at most one. */
const STEP_M = 0.88;
/** Blocks are drawn this far from the camera (m): high, medium. */
export const MEADOW_VIEW_M: readonly [number, number] = [190, 120];
/** Tufts keep this far from roads, paving, fields and water (m). */
const CLEAR_M = 0.7;
const BLADES = 5;
/** Buckets of the props no tuft grows through (m; the cells of `coverObstacles`). */
const OBSTACLE_CELL_M = 8;

export interface MeadowArrays {
  readonly positions: Float32Array;
  readonly colors: Float32Array;
  /** Height above the ground (m): what the wind may move. */
  readonly sway: Float32Array;
}

/** Chance of a tuft at a point of open grass, 0–1. */
export function tuftChance(heights: TerrainHeights, x: number, z: number): number {
  const { tall } = meadowAt(x, z);
  let chance = tall * 0.9;
  // The rim of a grove and the banks keep their long grass.
  const core = groveCore(groveDensity(SCATTER_SEED, x, z));
  if (core > 0.02 && core < 0.5) chance = Math.max(chance, 0.34);
  for (const [dx, dz] of [
    [3, 0],
    [-3, 0],
    [0, 3],
    [0, -3],
  ] as const) {
    if (Number.isFinite(heights.waterLevelAt(x + dx, z + dz))) chance = Math.max(chance, 0.6);
  }
  return chance;
}

/** Tufts of the block [x0, x0 + size) × [z0, z0 + size); null where no grass grows. Pure. */
export function buildMeadowArrays(
  heights: TerrainHeights,
  x0: number,
  z0: number,
  size = MEADOW_BLOCK_M,
  skip: (x: number, z: number) => boolean = () => false,
): MeadowArrays | null {
  const positions: number[] = [];
  const colors: number[] = [];
  const sway: number[] = [];
  const grass = (x: number, z: number) => heights.groundTypeAt(x, z) === 'grass';
  const root = new Color();
  const tip = new Color();
  const normal = { x: 0, y: 1, z: 0 };
  const put = (x: number, y: number, z: number, lift: number, r: number, g: number, b: number) => {
    positions.push(x, y + lift, z);
    colors.push(r, g, b);
    sway.push(lift);
  };
  for (let iz = Math.ceil(z0 / STEP_M); iz * STEP_M < z0 + size; iz++) {
    for (let ix = Math.ceil(x0 / STEP_M); ix * STEP_M < x0 + size; ix++) {
      const x = (ix + 0.9 * (hash01(ix, iz, 851) - 0.5)) * STEP_M;
      const z = (iz + 0.9 * (hash01(ix, iz, 852) - 0.5)) * STEP_M;
      if (z < SOUTH_TREES_Z + 14 || !grass(x, z)) continue;
      if (hash01(ix, iz, 853) >= tuftChance(heights, x, z)) continue;
      if (
        !grass(x + CLEAR_M, z) ||
        !grass(x - CLEAR_M, z) ||
        !grass(x, z + CLEAR_M) ||
        !grass(x, z - CLEAR_M) ||
        skip(x, z)
      )
        continue;
      heights.normalAt(x, z, normal);
      if (normal.y < 0.8) continue;
      const { tall, flowers, hue } = meadowAt(x, z);
      const y = heights.groundAt(x, z) - 0.03;
      const height = (0.42 + 0.5 * tall) * (0.75 + 0.5 * hash01(ix, iz, 854));
      const spread = 0.24 + 0.2 * height;
      const dry = hash01(ix, iz, 855);
      root.setRGB(0.075, 0.13, 0.03);
      tip.setRGB(0.2 + 0.2 * dry, 0.33 + 0.05 * dry, 0.07 + 0.02 * dry);
      const turn = hash01(ix, iz, 856) * Math.PI * 2;
      const blossom = hash01(ix, iz, 859) < flowers * 0.8;
      const stray = hash01(ix, iz, 860) < 0.14 ? (ix + iz) & 3 : flowerOf(hue);
      const [r, g, b] = MEADOW_FLOWERS[stray] as (typeof MEADOW_FLOWERS)[number];
      for (let i = 0; i < BLADES; i++) {
        const angle = turn + ((i + 0.6 * hash01(ix * 5 + i, iz, 857)) / BLADES) * Math.PI * 2;
        const [c, s] = [Math.cos(angle), Math.sin(angle)];
        const h = height * (0.7 + 0.5 * hash01(ix * 5 + i, iz, 858));
        const w = 0.035 + 0.03 * height;
        // A blade stands across its own lean, so a tuft never vanishes edge-on.
        put(x + c * 0.05 - s * w, y, z + s * 0.05 + c * w, 0, root.r, root.g, root.b);
        put(x + c * 0.05 + s * w, y, z + s * 0.05 - c * w, 0, root.r, root.g, root.b);
        put(x + c * spread, y, z + s * spread, h, tip.r, tip.g, tip.b);
        if (!blossom || i > 2) continue;
        // A blossom on the tip of the blade: a small leaning diamond.
        const k = 0.055 + 0.03 * hash01(ix * 5 + i, iz, 862);
        const [fx, fz] = [x + c * spread, z + s * spread];
        put(fx - k, y, fz, h, r, g, b);
        put(fx, y, fz + k, h + k * 0.7, r, g, b);
        put(fx + k, y, fz, h + k * 0.2, r, g, b);
        put(fx + k, y, fz, h + k * 0.2, r * 0.8, g * 0.8, b * 0.8);
        put(fx, y, fz - k, h + k * 0.7, r * 0.8, g * 0.8, b * 0.8);
        put(fx - k, y, fz, h, r * 0.8, g * 0.8, b * 0.8);
      }
    }
  }
  if (positions.length === 0) return null;
  return {
    positions: Float32Array.from(positions),
    colors: Float32Array.from(colors),
    sway: Float32Array.from(sway),
  };
}

function meadowMaterial(
  uniforms: AtmosphereUniforms,
  view: { value: number },
  wind: { value: number },
): MeshLambertMaterial {
  const material = new MeshLambertMaterial({ vertexColors: true, side: DoubleSide });
  material.name = 'meadow:tufts';
  material.customProgramCacheKey = () => 'meadow-tufts';
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uMeadowTime = uniforms.uTime;
    shader.uniforms.uMeadowView = view;
    shader.uniforms.uMeadowWind = wind;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute float meadowSway;\nuniform float uMeadowTime;\nuniform float uMeadowView;\nuniform float uMeadowWind;',
      )
      .replace(
        '#include <begin_vertex>',
        [
          '#include <begin_vertex>',
          'float meadowGust = sin(uMeadowTime * 1.2 - position.x * 0.11 + position.z * 0.06) * 0.65 + sin(uMeadowTime * 2.6 + position.x * 0.37 + position.z * 0.29) * 0.35;',
          'transformed.xz += vec2(0.88, 0.47) * (meadowGust * 0.6 + 0.4) * 0.13 * meadowSway * uMeadowWind;',
          // The tufts sink into the ground at the edge of the view instead of popping.
          'float meadowFar = distance(cameraPosition.xz, position.xz);',
          'transformed.y -= meadowSway * smoothstep(0.78, 1.0, meadowFar / uMeadowView);',
        ].join('\n'),
      );
    // Thin blades take the light of the meadow on both sides.
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <normal_fragment_begin>',
      '#include <normal_fragment_begin>\nnormal = normalize(vNormal);',
    );
  };
  return material;
}

/** The tufts of a zone as a part of its scene (≤ 1 block built per frame); empty north of the coast. */
export function createMeadowPatches(
  heights: TerrainHeights,
  uniforms: AtmosphereUniforms,
  paving: TownPaving | null,
  props: readonly MapProp[] = [],
): TownPart {
  const group = new Group();
  group.name = 'meadow';
  const { cols, rows, cellSize } = heights.ground;
  const across = Math.ceil((cols * cellSize) / MEADOW_BLOCK_M);
  const first = Math.floor(SOUTH_TREES_Z / MEADOW_BLOCK_M);
  const last = Math.ceil((rows * cellSize) / MEADOW_BLOCK_M);
  const view = { value: MEADOW_VIEW_M[0] };
  const wind = { value: 0 };
  const material = meadowMaterial(uniforms, view, wind);
  const blocks = new Map<number, Mesh | null>();
  let enabled = false;
  let pending = 0;
  const obstacles = coverObstacles(props, OBSTACLE_CELL_M, 0.25);
  const skip = (x: number, z: number): boolean => {
    if (paving !== null && insidePaving(paving, x, z)) return true;
    const key = Math.floor(z / OBSTACLE_CELL_M) * 4096 + Math.floor(x / OBSTACLE_CELL_M);
    return obstacles.get(key)?.some((obstacle) => insideObstacle(obstacle, x, z)) ?? false;
  };
  const build = (key: number): Mesh | null => {
    const arrays = buildMeadowArrays(
      heights,
      (key % across) * MEADOW_BLOCK_M,
      Math.floor(key / across) * MEADOW_BLOCK_M,
      MEADOW_BLOCK_M,
      skip,
    );
    if (!arrays) return null;
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(arrays.positions, 3));
    geometry.setAttribute('color', new Float32BufferAttribute(arrays.colors, 3));
    geometry.setAttribute('meadowSway', new Float32BufferAttribute(arrays.sway, 1));
    const up = new Float32Array(arrays.positions.length);
    for (let i = 1; i < up.length; i += 3) up[i] = 1;
    geometry.setAttribute('normal', new Float32BufferAttribute(up, 3));
    geometry.computeBoundingSphere();
    const mesh = new Mesh(geometry, material);
    mesh.name = 'meadow:block';
    mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  };
  return {
    group,
    setQuality(quality) {
      enabled = quality.propModels;
      view.value = MEADOW_VIEW_M[quality.postProcessing === 'full' ? 0 : 1];
      wind.value = quality.vegetationWind ? 1 : 0;
      group.visible = enabled;
    },
    updateView({ x, z }) {
      pending = 0;
      if (!enabled || z < first * MEADOW_BLOCK_M - view.value) {
        for (const mesh of blocks.values()) if (mesh) mesh.visible = false;
        return;
      }
      let built = false;
      for (let bz = first; bz < last; bz++) {
        for (let bx = 0; bx < across; bx++) {
          const distance = Math.hypot(
            Math.max(bx * MEADOW_BLOCK_M - x, 0, x - (bx + 1) * MEADOW_BLOCK_M),
            Math.max(bz * MEADOW_BLOCK_M - z, 0, z - (bz + 1) * MEADOW_BLOCK_M),
          );
          const key = bz * across + bx;
          const near = distance < view.value;
          const mesh = blocks.get(key);
          if (mesh) mesh.visible = near;
          if (mesh !== undefined || !near) continue;
          if (built) {
            pending++;
            continue;
          }
          built = true;
          blocks.set(key, build(key));
        }
      }
    },
    pendingWork: () => pending,
    dispose() {
      for (const mesh of blocks.values()) mesh?.geometry.dispose();
      material.dispose();
      group.removeFromParent();
    },
  };
}
