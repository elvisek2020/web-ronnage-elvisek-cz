/**
 * M6.2 procedural vegetation of the scatter (docs/milestones/M6.2.md §10.6): one merged,
 * vertex-coloured geometry per scatter kind in two levels of detail — `detail` (the stand-in until
 * the GLB variants of the `region` group load, and the whole look of `low`) and `blob` (≤ 30
 * triangles, drawn between the GLB far variants and the crown shells). Base at y = 0, sized like
 * `DEFAULT_PROP_SIZE` at scale 1. Shared module-wide (never disposed: a few small buffers).
 */
import type { ScatterKind } from '@ronnage/shared';
import {
  Color,
  ConeGeometry,
  CylinderGeometry,
  DodecahedronGeometry,
  Float32BufferAttribute,
  IcosahedronGeometry,
  OctahedronGeometry,
  type BufferGeometry,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const SCATTER_KINDS = [
  'tree_pine',
  'tree_oak',
  'tree_birch',
  'tree_dead',
  'tree_twisted',
  'bush',
  'rock_small',
  'rock_large',
  'reeds',
] as const satisfies readonly ScatterKind[];

/** Kinds that are trees (wind, crown shells, shadows). */
export const TREE_KINDS: ReadonlySet<ScatterKind> = new Set([
  'tree_pine',
  'tree_oak',
  'tree_birch',
  'tree_dead',
  'tree_twisted',
]);

// Round 4: bark albedo of every kind within 0.15–0.45 linear (birch 0xa9a292, was 0xe8e2d4, and
// grey bark 0x5e5952, was 0x7d776d): pale trunks clipped to white by day and glowed at night.
const C = {
  bark: 0x6b4a2f,
  barkDark: 0x4a3626,
  barkGrey: 0x5e5952,
  birch: 0xa9a292,
  pine: 0x2f5e34,
  pineLight: 0x3c7040,
  oak: 0x4f7f36,
  oakLight: 0x6a9440,
  birchLeaf: 0x8fb04a,
  twisted: 0x4b6b3c,
  twistedDark: 0x3a5532,
  bush: 0x527f3a,
  rock: 0x8a8b88,
  rockDark: 0x74746f,
  reed: 0x9a9a52,
  reedTip: 0x6b4f2e,
  reedFar: 0x7d7d45,
} as const;

/** Paints every vertex of a geometry one colour (non-indexed copy). */
function painted(geometry: BufferGeometry, color: number, shadeJitter = 0): BufferGeometry {
  const source = geometry.index ? geometry.toNonIndexed() : geometry;
  if (source !== geometry) geometry.dispose();
  source.deleteAttribute('uv');
  const count = source.getAttribute('position').count;
  const colors = new Float32Array(count * 3);
  const base = new Color(color);
  const tmp = new Color();
  for (let i = 0; i < count; i++) {
    // Flat-ish facets: every triangle a touch lighter or darker (watercolour patches).
    const tri = Math.floor(i / 3);
    const k = 1 + (((tri * 2654435761) >>> 0) / 4_294_967_296 - 0.5) * 2 * shadeJitter;
    tmp
      .copy(base)
      .multiplyScalar(k)
      .toArray(colors, i * 3);
  }
  source.setAttribute('color', new Float32BufferAttribute(colors, 3));
  return source;
}

const at = (geometry: BufferGeometry, x: number, y: number, z: number, sy = 1) =>
  geometry.scale(1, sy, 1).translate(x, y, z);

/**
 * Round 2: crown normals from the crown centre (ellipsoid-aware), so procedural crowns read as soft
 * clumps instead of faceted gems. Mutates and returns the (painted, non-indexed) geometry.
 */
export function softNormals(geometry: BufferGeometry): BufferGeometry {
  geometry.computeBoundingBox();
  const box = geometry.boundingBox;
  if (!box) return geometry;
  const cx = (box.min.x + box.max.x) / 2;
  const cy = box.min.y + (box.max.y - box.min.y) * 0.42;
  const cz = (box.min.z + box.max.z) / 2;
  const rx = Math.max((box.max.x - box.min.x) / 2, 1e-3);
  const ry = Math.max((box.max.y - box.min.y) / 2, 1e-3);
  const rz = Math.max((box.max.z - box.min.z) / 2, 1e-3);
  const position = geometry.getAttribute('position');
  const normals = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i++) {
    const nx = (position.getX(i) - cx) / (rx * rx);
    const ny = (position.getY(i) - cy) / (ry * ry);
    const nz = (position.getZ(i) - cz) / (rz * rz);
    const length = Math.hypot(nx, ny, nz) || 1;
    normals[i * 3] = nx / length;
    normals[i * 3 + 1] = ny / length;
    normals[i * 3 + 2] = nz / length;
  }
  geometry.setAttribute('normal', new Float32BufferAttribute(normals, 3));
  return geometry;
}

/** Hash of a quantised unit direction (shared corners of the non-indexed sphere match). */
function dirHash(x: number, y: number, z: number, seed: number): number {
  const qx = Math.round(x * 997);
  const qy = Math.round(y * 997);
  const qz = Math.round(z * 997);
  let h = Math.imul(qx ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(qy + 0x632be5ab, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 13) ^ Math.imul(qz + seed * 0x27d4eb2f, 0x165667b1), 0x27d4eb2d);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

/** One lobe of a crown: centre and radius (m). */
export type CrownLobe = readonly [x: number, y: number, z: number, radius: number];

/**
 * Round 3 crowns in the GLB leaf style: two to four merged, jittered icospheres with per-vertex lobe
 * noise (no smooth octahedral "lollipops"), vertex colours from the kind's leaf ramp by the
 * normal: darker underside, lighter sunlit top. `sy` squashes the crown vertically.
 */
export function lobedCrown(
  lobes: readonly CrownLobe[],
  color: number,
  light: number,
  options: { readonly sy?: number; readonly detail?: number; readonly seed?: number } = {},
): BufferGeometry {
  const sy = options.sy ?? 1;
  const seed = options.seed ?? 1;
  const parts = lobes.map(([x, y, z, r], index) => {
    const g = new IcosahedronGeometry(1, options.detail ?? 0);
    const position = g.getAttribute('position');
    for (let i = 0; i < position.count; i++) {
      const ux = position.getX(i);
      const uy = position.getY(i);
      const uz = position.getZ(i);
      const k = r * (1 + (dirHash(ux, uy, uz, seed * 7 + index) - 0.5) * 0.46);
      position.setXYZ(i, x + ux * k, y + uy * k * sy, z + uz * k);
    }
    g.deleteAttribute('uv');
    g.deleteAttribute('normal');
    return g;
  });
  const merged = mergeGeometries(parts, false);
  for (const part of parts) part.dispose();
  if (!merged) throw new Error('crown merge failed');
  softNormals(merged);
  const normal = merged.getAttribute('normal');
  const count = normal.count;
  const colors = new Float32Array(count * 3);
  const base = new Color(color);
  const top = new Color(light);
  const tmp = new Color();
  for (let i = 0; i < count; i++) {
    const ny = normal.getY(i);
    const t = Math.min(Math.max((ny + 0.6) / 1.4, 0), 1);
    const ramp = t * t * (3 - 2 * t);
    tmp
      .copy(base)
      .lerp(top, ramp * 0.75)
      .multiplyScalar(0.6 + 0.5 * ramp)
      .toArray(colors, i * 3);
  }
  merged.setAttribute('color', new Float32BufferAttribute(colors, 3));
  return merged;
}

/**
 * Round 3 conifer crown: stacked tiers with a star-shaped (jagged) rim instead of smooth cones,
 * coloured like `lobedCrown` (dark underside, lighter tips). Base of the lowest tier at `bottom`.
 */
export function firCrown(
  tiers: number,
  bottom: number,
  height: number,
  radius: number,
  color: number,
  light: number,
  sides = 7,
): BufferGeometry {
  const parts: BufferGeometry[] = [];
  const band = height / tiers;
  for (let t = 0; t < tiers; t++) {
    const r = radius * (1 - (t / tiers) * 0.72);
    const h = band * (t === tiers - 1 ? 1.5 : 1.75);
    const cone = new ConeGeometry(r, h, sides * 2, 1, false);
    const position = cone.getAttribute('position');
    for (let i = 0; i < position.count; i++) {
      const y = position.getY(i);
      // Rim vertices (bottom ring): every other one pulled in (needle clumps).
      if (y < -h / 2 + 1e-4) {
        const a = Math.atan2(position.getZ(i), position.getX(i));
        const step = Math.round((a / (Math.PI * 2)) * sides * 2);
        const k = step % 2 === 0 ? 1 : 0.62;
        position.setX(i, position.getX(i) * k);
        position.setZ(i, position.getZ(i) * k);
        position.setY(i, y + (k < 1 ? band * 0.18 : 0));
      }
    }
    cone.rotateY(t * 0.9);
    cone.translate(0, bottom + band * t + h / 2, 0);
    cone.deleteAttribute('uv');
    const flat = cone.toNonIndexed();
    cone.dispose();
    flat.computeVertexNormals();
    parts.push(flat);
  }
  const merged = mergeGeometries(parts, false);
  for (const part of parts) part.dispose();
  if (!merged) throw new Error('fir merge failed');
  const normal = merged.getAttribute('normal');
  const colors = new Float32Array(normal.count * 3);
  const base = new Color(color);
  const top = new Color(light);
  const tmp = new Color();
  for (let i = 0; i < normal.count; i++) {
    const ny = normal.getY(i);
    const t = Math.min(Math.max((ny + 0.3) / 1.1, 0), 1);
    tmp
      .copy(base)
      .lerp(top, t * 0.7)
      .multiplyScalar(0.62 + 0.45 * t)
      .toArray(colors, i * 3);
  }
  merged.setAttribute('color', new Float32BufferAttribute(colors, 3));
  return merged;
}

function merge(parts: BufferGeometry[]): BufferGeometry {
  // Round 2: every part keeps its own normals (smooth primitives, soft crowns; rocks faceted).
  for (const part of parts) if (!part.getAttribute('normal')) part.computeVertexNormals();
  const merged = mergeGeometries(parts, false);
  for (const part of parts) part.dispose();
  if (!merged) throw new Error('vegetation geometry merge failed');
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

function detailOf(kind: ScatterKind): BufferGeometry {
  switch (kind) {
    // Round 3: the procedural stand-ins share the lobed GLB-style crowns of the far band.
    case 'tree_pine':
      return merge([
        painted(at(new CylinderGeometry(0.14, 0.24, 1.0, 6), 0, 0.5, 0), C.barkDark),
        firCrown(4, 0.6, 3.7, 1.4, C.pine, C.pineLight, 8),
      ]);
    case 'tree_oak':
      return merge([
        painted(at(new CylinderGeometry(0.2, 0.32, 1.9, 6), 0, 0.95, 0), C.bark),
        lobedCrown(
          [
            [0, 2.9, 0, 1.35],
            [0.8, 3.3, 0.3, 0.9],
            [-0.75, 3.05, -0.35, 0.85],
            [0.1, 3.7, -0.3, 0.75],
          ],
          C.oak,
          C.oakLight,
          { sy: 0.85, seed: 13 },
        ),
      ]);
    case 'tree_birch':
      return merge([
        painted(at(new CylinderGeometry(0.11, 0.16, 3.6, 6), 0, 1.8, 0), C.birch, 0.05),
        lobedCrown(
          [
            [0, 4.3, 0, 0.95],
            [0.35, 3.4, 0.2, 0.62],
            [-0.3, 3.8, -0.25, 0.6],
          ],
          C.birchLeaf,
          0xb6c860,
          { sy: 1.4, seed: 15 },
        ),
      ]);
    case 'tree_dead': {
      const branch = (len: number, y: number, yaw: number, tilt: number) => {
        const g = new CylinderGeometry(0.05, 0.09, len, 5).translate(0, len / 2, 0);
        g.rotateZ(tilt).rotateY(yaw).translate(0, y, 0);
        return painted(g, C.barkGrey);
      };
      return merge([
        painted(at(new CylinderGeometry(0.13, 0.28, 4.2, 6), 0, 2.1, 0), C.barkGrey, 0.06),
        branch(1.6, 2.6, 0.3, 0.9),
        branch(1.3, 3.2, 2.4, 0.8),
        branch(1.1, 3.7, 4.3, 1.0),
        branch(0.9, 1.9, 5.5, 1.1),
      ]);
    }
    case 'tree_twisted': {
      const lower = new CylinderGeometry(0.17, 0.3, 2.2, 6).translate(0, 1.1, 0);
      lower.rotateZ(0.22);
      const upper = new CylinderGeometry(0.11, 0.17, 1.8, 6).translate(0, 0.9, 0);
      upper.rotateZ(-0.35).translate(-0.45, 2.05, 0);
      const limb = new CylinderGeometry(0.06, 0.1, 1.4, 5).translate(0, 0.7, 0);
      limb.rotateZ(1.0).translate(0.1, 2.3, 0.1);
      return merge([
        painted(lower, C.barkDark),
        painted(upper, C.barkDark),
        painted(limb, C.barkDark),
        lobedCrown(
          [
            [-0.6, 3.75, 0.1, 0.95],
            [0.45, 3.45, -0.35, 0.8],
            [0.95, 2.75, 0.35, 0.7],
            [-0.15, 4.25, -0.25, 0.6],
          ],
          C.twisted,
          0x6b8a4a,
          { sy: 0.7, seed: 17 },
        ),
      ]);
    }
    case 'bush':
      return merge([
        lobedCrown(
          [
            [0, 0.45, 0, 0.68],
            [0.42, 0.4, 0.22, 0.45],
            [-0.35, 0.38, -0.25, 0.42],
          ],
          C.bush,
          C.oakLight,
          { sy: 0.72, seed: 19 },
        ),
      ]);
    case 'rock_small':
      return merge([painted(at(new DodecahedronGeometry(0.5, 0), 0, 0.22, 0, 0.7), C.rock, 0.08)]);
    case 'rock_large':
      return merge([
        painted(at(new DodecahedronGeometry(1.4, 1), 0, 0.72, 0, 0.66), C.rockDark, 0.1),
      ]);
    case 'reeds': {
      const parts: BufferGeometry[] = [];
      for (let i = 0; i < 7; i++) {
        const a = i * 2.39996;
        const r = 0.12 + (i % 3) * 0.18;
        const h = 1.1 + (i % 4) * 0.18;
        const blade = new ConeGeometry(0.035, h, 3).translate(0, h / 2, 0);
        blade.rotateZ(0.12 * Math.sin(a)).rotateX(0.12 * Math.cos(a));
        blade.translate(Math.cos(a) * r, 0, Math.sin(a) * r);
        parts.push(painted(blade, C.reed, 0.1));
        if (i % 2 === 0) {
          const tip = new CylinderGeometry(0.045, 0.045, 0.22, 5).translate(
            Math.cos(a) * r,
            h - 0.05,
            Math.sin(a) * r,
          );
          parts.push(painted(tip, C.reedTip));
        }
      }
      return merge(parts);
    }
  }
}

function blobOf(kind: ScatterKind): BufferGeometry {
  switch (kind) {
    // Round 3: far crowns in the GLB leaf style (lobed, jittered, vertex-colour ramp by normal),
    // short dark trunks (~15 % of the height) instead of cones on red stilts.
    case 'tree_pine':
      return merge([
        painted(at(new CylinderGeometry(0.16, 0.26, 0.9, 3), 0, 0.45, 0), C.barkDark),
        firCrown(2, 0.55, 3.75, 1.35, C.pine, C.pineLight, 5),
      ]);
    case 'tree_oak':
      return merge([
        painted(at(new CylinderGeometry(0.26, 0.38, 1.9, 3), 0, 0.95, 0), C.barkDark),
        lobedCrown(
          [
            [0, 2.75, 0, 1.5],
            [0.7, 3.2, 0.35, 1.0],
          ],
          C.oak,
          C.oakLight,
          { sy: 0.86, seed: 3 },
        ),
      ]);
    case 'tree_birch':
      return merge([
        painted(at(new CylinderGeometry(0.14, 0.2, 3, 4), 0, 1.5, 0), C.birch),
        lobedCrown(
          [
            [0, 4.1, 0, 1],
            [0.3, 3.3, 0.2, 0.75],
          ],
          C.birchLeaf,
          0xb6c860,
          { sy: 1.35, seed: 5 },
        ),
      ]);
    case 'tree_dead':
      return merge([painted(at(new ConeGeometry(0.35, 4.6, 4), 0, 2.3, 0), C.barkGrey)]);
    case 'tree_twisted':
      return merge([
        painted(at(new CylinderGeometry(0.22, 0.34, 2.6, 3), 0, 1.3, 0), C.barkDark),
        lobedCrown(
          [
            [-0.4, 3.4, 0.1, 1.2],
            [0.6, 3.0, -0.3, 1.0],
          ],
          C.twisted,
          0x6b8a4a,
          { sy: 0.75, seed: 7 },
        ),
      ]);
    case 'bush':
      return merge([
        lobedCrown(
          [
            [0, 0.42, 0, 0.62],
            [0.38, 0.36, 0.2, 0.42],
          ],
          C.bush,
          C.oakLight,
          { sy: 0.72, seed: 9 },
        ),
      ]);
    case 'rock_small':
      return merge([painted(at(new OctahedronGeometry(0.5, 0), 0, 0.2, 0, 0.6), C.rock)]);
    case 'rock_large':
      return merge([
        painted(at(new DodecahedronGeometry(1.4, 0), 0, 0.72, 0, 0.66), C.rockDark, 0.08),
      ]);
    case 'reeds':
      // M6.4: a few leaning blades. One cone read as a yellow traffic cone on the pale flats.
      return merge(
        Array.from({ length: 5 }, (_, i) => {
          const a = i * 2.39996 + 0.4;
          const h = 1.15 + (i % 3) * 0.22;
          const blade = new ConeGeometry(0.055, h, 3, 1, true).translate(0, h / 2, 0);
          blade.rotateZ(-0.2 * Math.cos(a)).rotateX(0.2 * Math.sin(a));
          blade.translate(0.2 * Math.cos(a), 0, 0.2 * Math.sin(a));
          return painted(blade, i % 2 ? C.reedFar : C.reed, 0.1);
        }),
      );
  }
}

const detailCache = new Map<ScatterKind, BufferGeometry>();
const blobCache = new Map<ScatterKind, BufferGeometry>();

/** Detailed procedural geometry of a kind (shared; do not dispose). */
export function vegetationDetail(kind: ScatterKind): BufferGeometry {
  let geometry = detailCache.get(kind);
  if (!geometry) {
    geometry = detailOf(kind);
    detailCache.set(kind, geometry);
  }
  return geometry;
}

/** Cheap far geometry of a kind (shared; do not dispose). */
export function vegetationBlob(kind: ScatterKind): BufferGeometry {
  let geometry = blobCache.get(kind);
  if (!geometry) {
    geometry = blobOf(kind);
    blobCache.set(kind, geometry);
  }
  return geometry;
}

/** Crown colour of a kind for the crown shells (linear). */
export function crownColor(kind: ScatterKind, out = new Color()): Color {
  const hex: Record<ScatterKind, number> = {
    tree_pine: C.pine,
    tree_oak: C.oak,
    tree_birch: C.birchLeaf,
    tree_dead: C.barkGrey,
    tree_twisted: C.twisted,
    bush: C.bush,
    rock_small: C.rock,
    rock_large: C.rockDark,
    reeds: C.reed,
  };
  return out.setHex(hex[kind]);
}

/** Reference height (m) of a kind at scale 1 (fit target of the GLB variants, crown shells). */
export const KIND_HEIGHT_M: Readonly<Record<ScatterKind, number>> = {
  tree_pine: 4.2,
  tree_oak: 4.2,
  tree_birch: 6,
  tree_dead: 5,
  tree_twisted: 5.5,
  bush: 1,
  rock_small: 0.7,
  rock_large: 1.9,
  reeds: 1.6,
};
