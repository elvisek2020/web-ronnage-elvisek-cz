/**
 * M4.17 (docs/milestones/M4.17.md §2 W6): what says „here you can cross“: flat stones on every ford, close
 * enough to step from one to the next, their tops just over the water. Made from the ford cells alone, so
 * the same on every device; the ford is walkable everywhere, the stones collide with nothing.
 */
import type { MapProp } from '@ronnage/content-schema';
import {
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshLambertMaterial,
} from 'three';
import { groundTypeAt } from '../terrain';
import { hash01 } from './ground-palette';
import { WORLD_NOISE_GLSL } from './shader-chunks';
import type { TerrainHeights } from './terrain-heights';

/** Distance of the stones (m), how far each may leave its place, radius, height of the top over the water. */
const LATTICE_M = 1.6;
const JITTER_M = 0.26;
const RADIUS_M: readonly [number, number] = [0.58, 0.84];
const TOP_M: readonly [number, number] = [0.05, 0.09];
/** The stones of one ford share a mesh (one draw call); fords in different squares of this size (m) are culled apart. */
const BLOCK_M = 128;
const SALT = 417;

export interface FordSlab {
  readonly x: number;
  readonly z: number;
  /** Height of the top. */
  readonly top: number;
  readonly radius: number;
  readonly yaw: number;
}

/** Every stone of the fords of a zone. Pure. */
export function fordSlabs(heights: TerrainHeights): FordSlab[] {
  const { ground } = heights;
  const ford = ground.palette.indexOf('ford');
  const slabs: FordSlab[] = [];
  if (ford < 0) return slabs;
  const { cols, rows, cells, cellSize } = ground;
  const lattice = new Set<string>();
  for (let i = 0; i < cells.length; i++) {
    if (cells[i] !== ford) continue;
    const col = i % cols;
    const row = (i - col) / cols;
    const a = Math.floor(((col + 0.5) * cellSize) / LATTICE_M);
    const b = Math.floor(((row + 0.5) * cellSize) / LATTICE_M);
    for (let v = b - 1; v <= b + 1; v++)
      for (let u = a - 1; u <= a + 1; u++) lattice.add(`${u},${v}`);
  }
  for (const key of lattice) {
    const [u, v] = key.split(',').map(Number) as [number, number];
    const h = (salt: number) => hash01(u, v, SALT + salt);
    // Every other row is shifted by half a step, as somebody would lay them.
    const shift = (v & 1) * 0.5;
    const x = (u + 0.5 + shift) * LATTICE_M + (h(0) * 2 - 1) * JITTER_M;
    const z = (v + 0.5) * LATTICE_M + (h(1) * 2 - 1) * JITTER_M;
    const col = Math.floor(x / cellSize);
    const row = Math.floor(z / cellSize);
    if (col < 0 || row < 0 || col >= cols || row >= rows) continue;
    if (groundTypeAt(ground, col, row) !== 'ford') continue;
    const level = heights.waterLevelAt(x, z);
    if (!Number.isFinite(level)) continue;
    slabs.push({
      x,
      z,
      top: level + TOP_M[0] + (TOP_M[1] - TOP_M[0]) * h(2),
      radius: RADIUS_M[0] + (RADIUS_M[1] - RADIUS_M[0]) * h(3),
      yaw: h(4) * Math.PI * 2,
    });
  }
  return slabs;
}

const SKIRT_M = 0.5;
/** Largest tilt of a stone (rise per metre). */
const TILT = 0.045;
const STONE = new Color(0xc4bca8);
const STONE_DARK = new Color(0x8f8b80);
const MOSS = new Color(0x6d7a43);

/** Triangles with a colour per corner. */
interface Pieces {
  readonly positions: number[];
  readonly colors: number[];
}
type Corner = readonly [x: number, y: number, z: number, color: Color];
function triangle(out: Pieces, ...corners: readonly [Corner, Corner, Corner]): void {
  for (const [x, y, z, color] of corners) {
    out.positions.push(x, y, z);
    out.colors.push(color.r, color.g, color.b);
  }
}
function quad(out: Pieces, a: Corner, b: Corner, c: Corner, d: Corner): void {
  triangle(out, a, b, c);
  triangle(out, a, c, d);
}

/**
 * One flat stone: an outline of its own with 6 to 9 corners, a little askew, worn hollow in the middle, some with
 * moss on one side, dark and wet where it goes into the water.
 */
function pushSlab(out: Pieces, slab: FordSlab): void {
  const h = (salt: number) =>
    hash01(Math.round(slab.x * 16), Math.round(slab.z * 16), SALT + 10 + salt);
  const sides = 6 + Math.floor(h(0) * 4);
  const [tiltX, tiltZ] = [(h(1) * 2 - 1) * TILT, (h(2) * 2 - 1) * TILT];
  const tone = STONE.clone()
    .lerp(STONE_DARK, 0.55 * h(3))
    .multiplyScalar(0.9 + 0.2 * h(4));
  const mossy = h(5) < 0.45 ? h(6) * Math.PI * 2 : null;
  const rim = Array.from({ length: sides }, (_, k) => {
    const angle = slab.yaw + ((k + 0.55 * (h(20 + k) - 0.5)) / sides) * Math.PI * 2;
    return [angle, slab.radius * (0.8 + 0.24 * h(40 + k))] as const;
  });
  const corner = (k: number, share: number, y: number, light: number): Corner => {
    const [angle, r] = rim[k % sides] as readonly [number, number];
    const x = Math.cos(angle) * r * share;
    const z = Math.sin(angle) * r * share;
    const color = tone.clone();
    if (mossy !== null && share > 0.4 && share < 0.95)
      color.lerp(MOSS, 0.75 * Math.max(0, Math.cos(angle - mossy)));
    const tilt = y > -0.2 ? x * tiltX + z * tiltZ : 0;
    return [slab.x + x, slab.top + y + tilt, slab.z + z, color.multiplyScalar(light)];
  };
  const middle: Corner = [slab.x, slab.top - 0.012, slab.z, tone.clone().multiplyScalar(0.93)];
  for (let k = 0; k < sides; k++) {
    triangle(out, middle, corner(k + 1, 0.55, 0.004, 1), corner(k, 0.55, 0.004, 1));
    quad(
      out,
      corner(k, 0.55, 0.004, 1),
      corner(k + 1, 0.55, 0.004, 1),
      corner(k + 1, 0.9, -0.004, 0.94),
      corner(k, 0.9, -0.004, 0.94),
    );
    quad(
      out,
      corner(k, 0.9, -0.004, 0.86),
      corner(k + 1, 0.9, -0.004, 0.86),
      corner(k + 1, 1, -0.06, 0.5),
      corner(k, 1, -0.06, 0.5),
    );
    quad(
      out,
      corner(k, 1, -0.06, 0.4),
      corner(k + 1, 1, -0.06, 0.4),
      corner(k + 1, 1.06, -SKIRT_M, 0.24),
      corner(k, 1.06, -SKIRT_M, 0.24),
    );
  }
}

/** Reach (m) within which a standing stone marks the end of a ford. */
const GATE_M = 6;
const CLOTH = new Color(0xb5402a);
const CLOTH_DARK = new Color(0x7c2a1f);

/** A red ribbon tied round a stone that marks a crossing, two ends hanging down to the water side. */
function pushRibbon(out: Pieces, stone: MapProp, y: number, towards: number): void {
  const scale = stone.scale;
  const band = (height: number, grow: number) => {
    // The stone is 1.2 × 0.8 m wide at its foot and 3.4 m high; it tapers (`region-props.ts`).
    const t = height / (3.4 * scale);
    const half = (0.5 + (0.28 - 0.5) * t) * 1.2 * scale * 0.86 + grow;
    return [half, half * 0.72 + grow] as const;
  };
  const [cos, sin] = [Math.cos(stone.rot), Math.sin(stone.rot)];
  const at = (u: number, v: number, height: number, color: Color): Corner => [
    stone.x + u * cos + v * sin,
    y + height,
    stone.z - u * sin + v * cos,
    color,
  ];
  const base = 1.95 * scale;
  for (let ring = 0; ring < 2; ring++) {
    const low = base + ring * 0.17 * scale;
    const high = low + 0.13 * scale;
    const [wl, dl] = band(low, 0.05);
    const [wh, dh] = band(high, 0.05);
    const corners = [
      [-1, 1],
      [1, 1],
      [1, -1],
      [-1, -1],
    ] as const;
    corners.forEach(([u, v], k) => {
      const [u2, v2] = corners[(k + 1) % 4] as readonly [number, number];
      quad(
        out,
        at(u * wh, v * dh, high, CLOTH),
        at(u * wl, v * dl, low, CLOTH_DARK),
        at(u2 * wl, v2 * dl, low, CLOTH_DARK),
        at(u2 * wh, v2 * dh, high, CLOTH),
      );
    });
  }
  // The side that looks along the ford, in the frame of the stone.
  const front = Math.cos(towards) * sin + Math.sin(towards) * cos >= 0 ? 1 : -1;
  const [, depth] = band(base, 0.07);
  for (const [u, length] of [
    [-0.12, 0.75],
    [0.1, 0.55],
  ] as const) {
    const [l, r] = [(u - 0.07) * scale, (u + 0.07) * scale];
    const low = base - length * scale;
    const [, foot] = band(low, 0.12);
    const [a, b, c, d] = [
      at(l, front * depth, base + 0.05, CLOTH),
      at(l - 0.03, front * foot, low, CLOTH_DARK),
      at(r - 0.03, front * foot, low + 0.06, CLOTH_DARK),
      at(r, front * depth, base + 0.05, CLOTH),
    ];
    quad(out, a, b, c, d);
    quad(out, d, c, b, a);
  }
}

export interface FordSlabs {
  readonly group: Group;
  dispose(): void;
}

/** Grain and cracks of the stone, in world space so no two stones look alike. */
const GRAIN = `#include <color_fragment>
{
  float slabFine = wNoise(vSlabAt * 9.0) * 0.6 + wNoise(vSlabAt * 23.0 + 3.0) * 0.4;
  float slabCrack = 1.0 - abs(wNoise(vSlabAt * 2.6 + 9.0) * 2.0 - 1.0);
  diffuseColor.rgb *= (0.72 + 0.5 * slabFine) * (1.0 - 0.45 * smoothstep(0.93, 0.99, slabCrack));
}`;

/** The stones (and the ribbons of the standing stones beside them), null on a map without a ford. */
export function createFordSlabs(
  heights: TerrainHeights,
  props: readonly MapProp[] = [],
): FordSlabs | null {
  const slabs = fordSlabs(heights);
  if (slabs.length === 0) return null;
  const blocks = new Map<string, Pieces>();
  const blockAt = (x: number, z: number): Pieces => {
    const key = `${Math.floor(x / BLOCK_M)},${Math.floor(z / BLOCK_M)}`;
    let block = blocks.get(key);
    if (!block) blocks.set(key, (block = { positions: [], colors: [] }));
    return block;
  };
  for (const slab of slabs) pushSlab(blockAt(slab.x, slab.z), slab);
  for (const stone of props) {
    if (stone.model !== 'standing_stone') continue;
    const near = slabs.filter((s) => Math.hypot(s.x - stone.x, s.z - stone.z) < GATE_M);
    if (near.length === 0) continue;
    const dx = near.reduce((sum, s) => sum + s.x - stone.x, 0);
    const dz = near.reduce((sum, s) => sum + s.z - stone.z, 0);
    const y = heights.surfaceAt(stone.x, stone.z);
    pushRibbon(blockAt(stone.x, stone.z), stone, y, Math.atan2(dz, dx));
  }
  const group = new Group();
  group.name = 'water:ford_slabs';
  const material = new MeshLambertMaterial({ vertexColors: true });
  material.name = 'water:ford_slabs';
  material.customProgramCacheKey = () => 'ford-slabs';
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vSlabAt;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSlabAt = position.xz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec2 vSlabAt;\n${WORLD_NOISE_GLSL}`)
      .replace('#include <color_fragment>', GRAIN);
  };
  const geometries: BufferGeometry[] = [];
  for (const { positions, colors } of blocks.values()) {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
    geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
    geometries.push(geometry);
    const mesh = new Mesh(geometry, material);
    mesh.name = 'water:ford_slabs';
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  return {
    group,
    dispose() {
      for (const geometry of geometries) geometry.dispose();
      material.dispose();
    },
  };
}
