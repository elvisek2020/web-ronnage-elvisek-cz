/**
 * M6.3 standing crops of the `field` ground (docs/milestones/M6.3.md §3.1, medium and high): long rows
 * of wheat with a ragged top and rows of cabbage heads, so the fields have relief from the pass and from
 * the walls, and a scarecrow in some of them. The layout is `cropAt` of `@ronnage/shared` (the ground
 * under them is painted by the terrain shader); the dense tufts right at the camera belong to the ground
 * cover. One mesh per 128 m block (≈ 25 k triangles for the whole coast), visual only: no collision, and
 * nothing without `field` ground. Geometry is pure and deterministic (tested).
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
import { CROP_ACROSS, cropAt, type CropKind } from '@ronnage/shared';
import type { AtmosphereUniforms } from '../atmosphere';
import type { TownPart } from '../town/types';
import { hash01, valueNoise, type GroundField } from './ground-palette';

/** Edge of one block of rows (m). */
export const CROP_BLOCK_M = 128;
/** Distance of the wheat rows and of the samples along them (m). */
const WHEAT_ROW_M = 0.95;
const WHEAT_STEP_M = 0.75;
const WHEAT_M = 0.78;
/** Rows and spacing of the cabbage heads (m). */
const CABBAGE_ROW_M = 1.2;
const CABBAGE_STEP_M = 0.85;
/** Rows keep this far from the border of their furlong and from other ground (m). */
const INSET_M = 0.6;
/** The rows are not drawn beyond this distance from the camera (m). */
export const CROP_VIEW_M = 520;
/** One scarecrow candidate per cell of this size (m). */
const SCARECROW_CELL_M = 40;

export interface CropArrays {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly colors: Float32Array;
  /** Height above the ground (m): what the wind may move. */
  readonly sway: Float32Array;
}

type HeightAt = (x: number, z: number) => number;

/** Triangles of the standing crops in [x0, x0 + size) × [z0, z0 + size); null without a field. Pure. */
export function buildCropArrays(
  ground: GroundField,
  heightAt: HeightAt,
  x0: number,
  z0: number,
  size = CROP_BLOCK_M,
): CropArrays | null {
  const { cols, rows, cellSize, palette, cells } = ground;
  const fieldType = palette.indexOf('field');
  if (fieldType < 0) return null;
  const isField = (x: number, z: number): boolean => {
    const col = Math.floor(x / cellSize);
    const row = Math.floor(z / cellSize);
    return (
      col >= 0 && row >= 0 && col < cols && row < rows && cells[row * cols + col] === fieldType
    );
  };
  // Bounds of the field cells in the block (most blocks have none).
  let found = false;
  for (let z = z0 + 1; z < z0 + size && !found; z += 2) {
    for (let x = x0 + 1; x < x0 + size && !found; x += 2) found = isField(x, z);
  }
  if (!found) return null;
  const inBlock = (x: number, z: number) => x >= x0 && z >= z0 && x < x0 + size && z < z0 + size;
  const stands = (x: number, z: number, kind: CropKind): boolean => {
    if (!inBlock(x, z)) return false;
    const crop = cropAt(x, z);
    return (
      crop.kind === kind &&
      crop.inset > INSET_M &&
      isField(x, z) &&
      isField(x + 0.8, z) &&
      isField(x - 0.8, z) &&
      isField(x, z + 0.8) &&
      isField(x, z - 0.8)
    );
  };
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const sway: number[] = [];
  const put = (
    x: number,
    y: number,
    z: number,
    lift: number,
    color: Color,
    shade: number,
    nx = 0,
    nz = 0,
  ) => {
    positions.push(x, y + lift, z);
    const length = Math.hypot(nx, 1, nz);
    normals.push(nx / length, 1 / length, nz / length);
    colors.push(color.r * shade, color.g * shade, color.b * shade);
    sway.push(lift);
  };
  const foot = new Color(0x8a6a30);
  const straw = new Color(0xcda650);
  const ear = new Color(0xecd08a);
  const leafDark = new Color(0x3f6330);
  const leaf = new Color(0x86ab55);
  const [ax, az] = CROP_ACROSS;
  // Row coordinates: v across, u along (x = u·az + v·ax, z = v·az − u·ax).
  const corners = [
    [x0, z0],
    [x0 + size, z0],
    [x0, z0 + size],
    [x0 + size, z0 + size],
  ] as const;
  const v = corners.map(([x, z]) => x * ax + z * az);
  const u = corners.map(([x, z]) => x * az - z * ax);
  const range = (values: readonly number[], step: number) =>
    [Math.floor(Math.min(...values) / step), Math.ceil(Math.max(...values) / step)] as const;
  const at = (uu: number, vv: number) => [uu * az + vv * ax, vv * az - uu * ax] as const;

  const [wr0, wr1] = range(v, WHEAT_ROW_M);
  const [ws0, ws1] = range(u, WHEAT_STEP_M);
  for (let r = wr0; r <= wr1; r++) {
    for (let k = ws0; k < ws1; k++) {
      const across = (r + 0.35 * (hash01(r, k >> 3, 821) - 0.5)) * WHEAT_ROW_M;
      const [xa, za] = at(k * WHEAT_STEP_M, across);
      const [xb, zb] = at((k + 1) * WHEAT_STEP_M, across);
      if (!stands(xa, za, 'wheat') || !stands(xb, zb, 'wheat')) continue;
      const ya = heightAt(xa, za);
      const yb = heightAt(xb, zb);
      // A ragged ribbon: the ears nod in clumps, the crown of each step leans its own way.
      const top = (i: number, x: number, z: number) =>
        WHEAT_M * (0.72 + 0.34 * hash01(r, i, 822) + 0.24 * valueNoise(x / 5, z / 5, 823));
      const ta = top(k, xa, za);
      const tb = top(k + 1, xb, zb);
      const lean = 0.16 * (hash01(r, k, 824) - 0.5);
      const shade = 0.82 + 0.3 * valueNoise(xa / 7, za / 7, 825);
      const mx = (xa + xb) / 2 + ax * lean;
      const mz = (za + zb) / 2 + az * lean;
      put(xa, ya, za, 0, foot, shade);
      put(xb, yb, zb, 0, foot, shade);
      put(xb, yb, zb, tb * 0.82, straw, shade, ax * 0.3, az * 0.3);
      put(xa, ya, za, 0, foot, shade);
      put(xb, yb, zb, tb * 0.82, straw, shade, ax * 0.3, az * 0.3);
      put(xa, ya, za, ta * 0.82, straw, shade, -ax * 0.3, -az * 0.3);
      put(xa, ya, za, ta * 0.82, straw, shade);
      put(xb, yb, zb, tb * 0.82, straw, shade);
      put(mx, (ya + yb) / 2, mz, (ta + tb) / 2 + 0.05, ear, shade);
    }
  }

  const [cr0, cr1] = range(v, CABBAGE_ROW_M);
  const [cs0, cs1] = range(u, CABBAGE_STEP_M);
  for (let r = cr0; r <= cr1; r++) {
    for (let k = cs0; k <= cs1; k++) {
      if (hash01(r, k, 831) < 0.06) continue; // a gap
      const [x, z] = at(
        (k + 0.3 * (hash01(r, k, 832) - 0.5)) * CABBAGE_STEP_M,
        (r + 0.12 * (hash01(r, k, 833) - 0.5)) * CABBAGE_ROW_M,
      );
      if (!stands(x, z, 'cabbage')) continue;
      const y = heightAt(x, z);
      const radius = 0.32 + 0.12 * hash01(r, k, 834);
      const height = 0.24 + 0.1 * hash01(r, k, 835);
      const turn = hash01(r, k, 836) * Math.PI;
      const shade = 0.8 + 0.4 * hash01(r, k, 837);
      for (let i = 0; i < 5; i++) {
        const a = turn + (i / 5) * Math.PI * 2;
        const b = turn + ((i + 1) / 5) * Math.PI * 2;
        const [ca, sa, cb, sb] = [Math.cos(a), Math.sin(a), Math.cos(b), Math.sin(b)];
        put(x + cb * radius, y, z + sb * radius, 0.05, leafDark, shade, cb, sb);
        put(x + ca * radius, y, z + sa * radius, 0.05, leafDark, shade, ca, sa);
        put(x, y, z, height, leaf, shade);
      }
    }
  }

  for (let cz = Math.floor(z0 / SCARECROW_CELL_M); cz * SCARECROW_CELL_M < z0 + size; cz++) {
    for (let cx = Math.floor(x0 / SCARECROW_CELL_M); cx * SCARECROW_CELL_M < x0 + size; cx++) {
      for (let k = 0; k < 12; k++) {
        const x = (cx + hash01(cx * 16 + k, cz, 841)) * SCARECROW_CELL_M;
        const z = (cz + hash01(cx * 16 + k, cz, 842)) * SCARECROW_CELL_M;
        if (!stands(x, z, 'wheat') && !stands(x, z, 'cabbage')) continue;
        pushScarecrow(put, x, heightAt(x, z), z, 0.35 * (hash01(cx, cz, 843) - 0.5));
        break;
      }
    }
  }
  if (positions.length === 0) return null;
  return {
    positions: Float32Array.from(positions),
    normals: Float32Array.from(normals),
    colors: Float32Array.from(colors),
    sway: Float32Array.from(sway),
  };
}

type Put = (
  x: number,
  y: number,
  z: number,
  lift: number,
  color: Color,
  shade: number,
  nx?: number,
  nz?: number,
) => void;

/** A scarecrow facing south: pole, arms, a patched coat, a straw head and a pointed hat (56 triangles). */
function pushScarecrow(put: Put, x: number, y: number, z: number, yaw: number): void {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  /** Box around (bx, by) with half sizes; a taper narrows its top. */
  const box = (bx: number, by: number, w: number, h: number, d: number, hex: number, taper = 1) => {
    const color = new Color(hex);
    const corner = (i: number, j: number, k: number) =>
      [
        bx + (i ? w : -w) * (j ? taper : 1),
        by + (j ? h : -h),
        (k ? d : -d) * (j ? taper : 1),
      ] as const;
    for (const [nx, ny, nz] of [
      [1, 0, 0],
      [-1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
      [0, 0, -1],
    ] as const) {
      const quad: Array<readonly [number, number, number]> = nx
        ? [
            corner(+(nx > 0), 0, 0),
            corner(+(nx > 0), 1, 0),
            corner(+(nx > 0), 1, 1),
            corner(+(nx > 0), 0, 1),
          ]
        : ny
          ? [corner(0, 1, 0), corner(0, 1, 1), corner(1, 1, 1), corner(1, 1, 0)]
          : [
              corner(0, 0, +(nz > 0)),
              corner(1, 0, +(nz > 0)),
              corner(1, 1, +(nz > 0)),
              corner(0, 1, +(nz > 0)),
            ];
      const shade = ny ? 1.1 : nz ? 0.95 : 0.75;
      for (const i of [0, 1, 2, 0, 2, 3]) {
        const [px, py, pz] = quad[i] as readonly [number, number, number];
        put(
          x + px * c + pz * s,
          y,
          z - px * s + pz * c,
          py,
          color,
          shade,
          nx * c + nz * s,
          nz * c - nx * s,
        );
      }
    }
  };
  box(0, 0.75, 0.05, 0.75, 0.05, 0x6a4a2c);
  box(0, 1.62, 0.92, 0.05, 0.05, 0x6a4a2c);
  box(0, 1.35, 0.3, 0.42, 0.17, 0x8c3f34, 0.8);
  box(-0.56, 1.58, 0.26, 0.13, 0.11, 0x9a4a3c);
  box(0.56, 1.58, 0.26, 0.13, 0.11, 0x9a4a3c);
  box(0, 2.0, 0.17, 0.19, 0.17, 0xd9bd72);
  box(0, 2.2, 0.36, 0.035, 0.36, 0x54422c);
  box(0, 2.42, 0.19, 0.2, 0.19, 0x54422c, 0.25);
}

/**
 * The standing crops of a zone as a part of its scene (at most one block is built per frame, blocks
 * beyond `CROP_VIEW_M` are hidden); empty without `field` ground.
 */
export function createCropRows(
  ground: GroundField,
  heightAt: HeightAt,
  uniforms: AtmosphereUniforms,
): TownPart {
  const fieldType = ground.palette.indexOf('field');
  const group = new Group();
  group.name = 'crops';
  const across = Math.ceil((ground.cols * ground.cellSize) / CROP_BLOCK_M);
  const blocks = new Map<number, Mesh | null>();
  for (let i = 0; i < ground.cells.length; i++) {
    if (ground.cells[i] !== fieldType) continue;
    const col = i % ground.cols;
    const row = (i - col) / ground.cols;
    const per = CROP_BLOCK_M / ground.cellSize;
    blocks.set(Math.floor(row / per) * across + Math.floor(col / per), null);
  }
  const material = new MeshLambertMaterial({ vertexColors: true, side: DoubleSide });
  material.name = 'crops:rows';
  const wind = { value: 0 };
  material.customProgramCacheKey = () => 'crop-rows';
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uCropTime = uniforms.uTime;
    shader.uniforms.uCropWind = wind;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute float cropSway;\nuniform float uCropTime;\nuniform float uCropWind;',
      )
      .replace(
        '#include <begin_vertex>',
        [
          '#include <begin_vertex>',
          'float cropGust = sin(uCropTime * 1.1 - position.x * 0.12 + position.z * 0.05) * 0.65 + sin(uCropTime * 2.3 + position.x * 0.31 + position.z * 0.27) * 0.35;',
          'transformed.xz += vec2(0.88, 0.47) * (cropGust * 0.6 + 0.4) * 0.1 * min(cropSway, 0.95) * uCropWind;',
        ].join('\n'),
      );
    // Thin leaves take the light of the field on both sides.
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <normal_fragment_begin>',
      '#include <normal_fragment_begin>\nnormal = normalize(vNormal);',
    );
  };
  let enabled = false;
  let pending = 0;
  const distanceTo = (key: number, x: number, z: number): number => {
    const x0 = (key % across) * CROP_BLOCK_M;
    const z0 = Math.floor(key / across) * CROP_BLOCK_M;
    return Math.hypot(
      Math.max(x0 - x, 0, x - x0 - CROP_BLOCK_M),
      Math.max(z0 - z, 0, z - z0 - CROP_BLOCK_M),
    );
  };
  return {
    group,
    setQuality(quality) {
      enabled = quality.propModels;
      wind.value = quality.vegetationWind ? 1 : 0;
      group.visible = enabled;
    },
    updateView({ x: cameraX, z: cameraZ }) {
      pending = 0;
      if (!enabled) return;
      let built = false;
      for (const [key, mesh] of blocks) {
        const near = distanceTo(key, cameraX, cameraZ) < CROP_VIEW_M;
        if (mesh) {
          mesh.visible = near;
          continue;
        }
        if (!near) continue;
        if (built) {
          pending++;
          continue;
        }
        built = true;
        const arrays = buildCropArrays(
          ground,
          heightAt,
          (key % across) * CROP_BLOCK_M,
          Math.floor(key / across) * CROP_BLOCK_M,
        );
        if (!arrays) {
          blocks.delete(key);
          continue;
        }
        const geometry = new BufferGeometry();
        geometry.setAttribute('position', new Float32BufferAttribute(arrays.positions, 3));
        geometry.setAttribute('normal', new Float32BufferAttribute(arrays.normals, 3));
        geometry.setAttribute('color', new Float32BufferAttribute(arrays.colors, 3));
        geometry.setAttribute('cropSway', new Float32BufferAttribute(arrays.sway, 1));
        geometry.computeBoundingSphere();
        const next = new Mesh(geometry, material);
        next.name = 'crops:block';
        next.receiveShadow = true;
        blocks.set(key, next);
        group.add(next);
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
