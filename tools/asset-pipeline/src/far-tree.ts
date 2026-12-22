/**
 * Far tree variants (M4.3.1, docs/milestones/M4.3.1.md §3.3.8, docs/assets.md): the near tree's
 * leaves become a few lumpy ellipsoid "crown blobs" fitted to k-means clusters of the leaf
 * vertices, the bark is clustered down to a faceted trunk, colours become vertex colours (mean
 * opaque texel of each texture, undersides darker). Same coordinates as the near tree (origin,
 * scale, footprint), so the client swaps them in place. Deterministic: fixed initialisation, no
 * randomness, rounded output.
 */
import type { Document, Primitive } from '@gltf-transform/core';
import { toRgba } from './image';

export type Vec3 = [number, number, number];

/**
 * Deterministic k-means: the first centre is the point nearest to the centroid, every next one
 * the point farthest from the chosen centres (ties → lower index), then `iterations` Lloyd steps.
 * Returns the centres and each point's cluster.
 */
export function kmeans(
  points: readonly Vec3[],
  k: number,
  iterations = 12,
): { centers: Vec3[]; assignment: number[] } {
  const n = points.length;
  if (n === 0) return { centers: [], assignment: [] };
  const count = Math.min(k, n);
  const dist2 = (a: Vec3, b: Vec3): number =>
    (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
  const centroid: Vec3 = [0, 0, 0];
  for (const p of points) {
    centroid[0] += p[0] / n;
    centroid[1] += p[1] / n;
    centroid[2] += p[2] / n;
  }
  let first = 0;
  for (let i = 1; i < n; i++) {
    if (dist2(points[i] as Vec3, centroid) < dist2(points[first] as Vec3, centroid)) first = i;
  }
  const centers: Vec3[] = [[...(points[first] as Vec3)]];
  const nearest = points.map((p) => dist2(p, centers[0] as Vec3));
  while (centers.length < count) {
    let far = 0;
    for (let i = 1; i < n; i++) if ((nearest[i] ?? 0) > (nearest[far] ?? 0)) far = i;
    const c: Vec3 = [...(points[far] as Vec3)];
    centers.push(c);
    for (let i = 0; i < n; i++) nearest[i] = Math.min(nearest[i] ?? 0, dist2(points[i] as Vec3, c));
  }
  const assignment = new Array<number>(n).fill(0);
  for (let it = 0; it < iterations; it++) {
    for (let i = 0; i < n; i++) {
      let best = 0;
      for (let c = 1; c < centers.length; c++) {
        if (
          dist2(points[i] as Vec3, centers[c] as Vec3) <
          dist2(points[i] as Vec3, centers[best] as Vec3)
        ) {
          best = c;
        }
      }
      assignment[i] = best;
    }
    const sums = centers.map(() => [0, 0, 0, 0]);
    for (let i = 0; i < n; i++) {
      const s = sums[assignment[i] ?? 0] as number[];
      const p = points[i] as Vec3;
      s[0] = (s[0] ?? 0) + p[0];
      s[1] = (s[1] ?? 0) + p[1];
      s[2] = (s[2] ?? 0) + p[2];
      s[3] = (s[3] ?? 0) + 1;
    }
    sums.forEach((s, c) => {
      if ((s[3] ?? 0) > 0) {
        centers[c] = [
          (s[0] ?? 0) / (s[3] ?? 1),
          (s[1] ?? 0) / (s[3] ?? 1),
          (s[2] ?? 0) / (s[3] ?? 1),
        ];
      }
    });
  }
  return { centers, assignment };
}

/** Unit icosphere (`detail` subdivisions: 0 → 20, 1 → 80, 2 → 320 triangles). */
export function icosphere(detail: number): { positions: Vec3[]; indices: number[] } {
  const t = (1 + Math.sqrt(5)) / 2;
  let positions: Vec3[] = [
    [-1, t, 0],
    [1, t, 0],
    [-1, -t, 0],
    [1, -t, 0],
    [0, -1, t],
    [0, 1, t],
    [0, -1, -t],
    [0, 1, -t],
    [t, 0, -1],
    [t, 0, 1],
    [-t, 0, -1],
    [-t, 0, 1],
  ].map((p) => normalize(p as Vec3));
  let indices = [
    0, 11, 5, 0, 5, 1, 0, 1, 7, 0, 7, 10, 0, 10, 11, 1, 5, 9, 5, 11, 4, 11, 10, 2, 10, 7, 6, 7, 1,
    8, 3, 9, 4, 3, 4, 2, 3, 2, 6, 3, 6, 8, 3, 8, 9, 4, 9, 5, 2, 4, 11, 6, 2, 10, 8, 6, 7, 9, 8, 1,
  ];
  for (let d = 0; d < detail; d++) {
    const cache = new Map<string, number>();
    const next: number[] = [];
    const mid = (a: number, b: number): number => {
      const key = a < b ? `${a}_${b}` : `${b}_${a}`;
      const hit = cache.get(key);
      if (hit !== undefined) return hit;
      const pa = positions[a] as Vec3;
      const pb = positions[b] as Vec3;
      positions = [...positions, normalize([pa[0] + pb[0], pa[1] + pb[1], pa[2] + pb[2]])];
      cache.set(key, positions.length - 1);
      return positions.length - 1;
    };
    for (let i = 0; i < indices.length; i += 3) {
      const a = indices[i] ?? 0;
      const b = indices[i + 1] ?? 0;
      const c = indices[i + 2] ?? 0;
      const ab = mid(a, b);
      const bc = mid(b, c);
      const ca = mid(c, a);
      next.push(a, ab, ca, b, bc, ab, c, ca, bc, ab, bc, ca);
    }
    indices = next;
  }
  return { positions, indices };
}

function normalize(p: Vec3): Vec3 {
  const l = Math.hypot(p[0], p[1], p[2]) || 1;
  return [p[0] / l, p[1] / l, p[2] / l];
}

/** Hash of three integers → [0, 1) (deterministic lumpiness). */
function hash01(a: number, b: number, c: number): number {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x632be5ab, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 13) ^ Math.imul(c + 0x27d4eb2f, 0x165667b1), 0x27d4eb2d);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

export interface FarTreeMesh {
  readonly positions: number[];
  readonly normals: number[];
  readonly colors: number[];
  readonly indices: number[];
}

export interface CrownOptions {
  readonly crowns: number;
  readonly detail: number;
  /** Ellipsoid radius = standard deviation per axis × this. */
  readonly radiusScale: number;
  /** Vertex jitter of the radius (± fraction). */
  readonly lumpiness: number;
  /** Linear RGB of the leaves (mean texel). */
  readonly color: Vec3;
  /** Undersides darker by this fraction. */
  readonly undersideDarken: number;
  /**
   * M6.2 round 3: extra small sub-lobes per crown blob (0 = none; detail-0 icospheres pushed out
   * of the blob along hashed directions), so far crowns read as leaf clumps, not smooth balls.
   */
  readonly subLobes?: number;
  /** Round 3: smooth low-frequency lobe noise of the blob radius (± fraction; 0 = none). */
  readonly lobeNoise?: number;
  /** Round 3: sunlit tops lighter by this fraction (0 = none). */
  readonly topLight?: number;
  /** Round 3 cones: every other rim vertex pulled in to this share of the radius (1 = smooth). */
  readonly star?: number;
}

/**
 * Conifer crown: `crowns` stacked cone tiers over the leaf vertices (tier base radius = 85th
 * percentile of the leaves' distance from the crown axis in that height band), `sides` segments,
 * closed with a darker downward disc (pure; tested).
 */
export function crownCones(
  leaves: readonly Vec3[],
  options: CrownOptions & { readonly sides?: number },
): FarTreeMesh {
  const out: FarTreeMesh = { positions: [], normals: [], colors: [], indices: [] };
  if (leaves.length === 0) return out;
  const sides = options.sides ?? 8;
  let ax = 0;
  let az = 0;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (const p of leaves) {
    ax += p[0] / leaves.length;
    az += p[2] / leaves.length;
    y0 = Math.min(y0, p[1]);
    y1 = Math.max(y1, p[1]);
  }
  const tiers = Math.max(1, options.crowns);
  const band = (y1 - y0) / tiers;
  const push = (p: Vec3, n: Vec3, shade: number): number => {
    out.positions.push(...p);
    out.normals.push(...n);
    out.colors.push(...options.color.map((x) => x * shade));
    return out.positions.length / 3 - 1;
  };
  for (let tier = 0; tier < tiers; tier++) {
    const bottom = y0 + band * tier;
    const top = tier === tiers - 1 ? y1 : Math.min(y1, bottom + band * 1.7);
    const distances = leaves
      .filter((p) => p[1] >= bottom && p[1] <= bottom + band)
      .map((p) => Math.hypot(p[0] - ax, p[2] - az))
      .sort((a, b) => a - b);
    const radius =
      Math.max(0.2, distances[Math.floor(distances.length * 0.85)] ?? 0.2) *
      (options.radiusScale / 1.7);
    const height = top - bottom;
    const slope = radius / (height || 1);
    const ring: number[] = [];
    const star = options.star ?? 1;
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2 + tier * 0.4;
      const r =
        radius * (1 + (hash01(tier, i, 3) * 2 - 1) * options.lumpiness) * (i % 2 === 1 ? star : 1);
      const n = normalize([Math.cos(a), slope, Math.sin(a)]);
      ring.push(
        push(
          [ax + Math.cos(a) * r, bottom, az + Math.sin(a) * r],
          n,
          (1 - options.undersideDarken * 0.5) * (i % 2 === 1 && star < 1 ? 0.88 : 1),
        ),
      );
    }
    const apex: number[] = [];
    for (let i = 0; i < sides; i++) {
      const a = ((i + 0.5) / sides) * Math.PI * 2 + tier * 0.4;
      apex.push(
        push(
          [ax, top, az],
          normalize([Math.cos(a), slope, Math.sin(a)]),
          1 + (options.topLight ?? 0),
        ),
      );
    }
    const down = push([ax, bottom + height * 0.12, az], [0, -1, 0], 1 - options.undersideDarken);
    for (let i = 0; i < sides; i++) {
      const a = ring[i] ?? 0;
      const b = ring[(i + 1) % sides] ?? 0;
      out.indices.push(a, apex[i] ?? 0, b);
      out.indices.push(a, b, down);
    }
  }
  return out;
}

/** Crown blobs for leaf vertices (pure; tested). */
export function crownBlobs(leaves: readonly Vec3[], options: CrownOptions): FarTreeMesh {
  const { centers, assignment } = kmeans(leaves, options.crowns);
  const sphere = icosphere(options.detail);
  const out: FarTreeMesh = { positions: [], normals: [], colors: [], indices: [] };
  centers.forEach((center, c) => {
    const members = leaves.filter((_, i) => assignment[i] === c);
    if (members.length === 0) return;
    const variance: Vec3 = [0, 0, 0];
    for (const p of members) {
      variance[0] += (p[0] - center[0]) ** 2 / members.length;
      variance[1] += (p[1] - center[1]) ** 2 / members.length;
      variance[2] += (p[2] - center[2]) ** 2 / members.length;
    }
    const radius = variance.map((v) => Math.max(0.15, Math.sqrt(v) * options.radiusScale)) as Vec3;
    const base = out.positions.length / 3;
    // Round 3: smooth lobes (three hashed waves over the unit sphere) on top of the jitter.
    const lobeNoise = options.lobeNoise ?? 0;
    const waves = [0, 1, 2].map((j) => ({
      dir: normalize([
        hash01(c, j, 21) * 2 - 1,
        hash01(c, j, 22) * 2 - 1,
        hash01(c, j, 23) * 2 - 1,
      ]),
      phase: hash01(c, j, 24) * Math.PI * 2,
    }));
    const lobe = (unit: Vec3): number =>
      lobeNoise === 0
        ? 0
        : (waves.reduce(
            (sum, w) =>
              sum +
              Math.sin(
                3.1 * (unit[0] * w.dir[0] + unit[1] * w.dir[1] + unit[2] * w.dir[2]) + w.phase,
              ),
            0,
          ) /
            3) *
          lobeNoise;
    const topLight = options.topLight ?? 0;
    // Clusters low in the crown are darker (self shadowing), high ones lighter.
    const clusterShade = 0.92 + 0.16 * hash01(c, 0, 25);
    sphere.positions.forEach((unit, v) => {
      const jitter = 1 + (hash01(c, v, 7) * 2 - 1) * options.lumpiness + lobe(unit);
      const p: Vec3 = [
        center[0] + unit[0] * radius[0] * jitter,
        center[1] + unit[1] * radius[1] * jitter,
        center[2] + unit[2] * radius[2] * jitter,
      ];
      // Ellipsoid normal: gradient of the implicit surface.
      const n = normalize([unit[0] / radius[0], unit[1] / radius[1], unit[2] / radius[2]]);
      const shade =
        (1 - options.undersideDarken * (0.5 - n[1] * 0.5)) *
        (1 + topLight * Math.max(n[1], 0)) *
        (topLight > 0 ? clusterShade : 1);
      out.positions.push(...p);
      out.normals.push(...n);
      out.colors.push(...options.color.map((x) => x * shade));
    });
    for (const index of sphere.indices) out.indices.push(base + index);
    // Round 3: sub-lobes: small clumps pushed out of the blob (upper hemisphere mostly).
    const subLobes = options.subLobes ?? 0;
    if (subLobes > 0) {
      const small = icosphere(0);
      for (let s = 0; s < subLobes; s++) {
        const d = normalize([
          hash01(c, s, 31) * 2 - 1,
          hash01(c, s, 32) * 1.4 - 0.4,
          hash01(c, s, 33) * 2 - 1,
        ]);
        const k = 0.42 + 0.18 * hash01(c, s, 34);
        const centre: Vec3 = [
          center[0] + d[0] * radius[0] * 0.78,
          center[1] + d[1] * radius[1] * 0.78,
          center[2] + d[2] * radius[2] * 0.78,
        ];
        const r: Vec3 = [radius[0] * k, radius[1] * k, radius[2] * k];
        const start = out.positions.length / 3;
        small.positions.forEach((unit, v) => {
          const jitter = 1 + (hash01(c * 7 + s, v, 35) * 2 - 1) * options.lumpiness;
          out.positions.push(
            centre[0] + unit[0] * r[0] * jitter,
            centre[1] + unit[1] * r[1] * jitter,
            centre[2] + unit[2] * r[2] * jitter,
          );
          const n = normalize([unit[0] / r[0], unit[1] / r[1], unit[2] / r[2]]);
          out.normals.push(...n);
          const shade =
            (1 - options.undersideDarken * (0.5 - n[1] * 0.5)) *
            (1 + topLight * Math.max(n[1], 0)) *
            clusterShade *
            1.04;
          out.colors.push(...options.color.map((x) => x * shade));
        });
        for (const index of small.indices) out.indices.push(start + index);
      }
    }
  });
  return out;
}

async function meanTexelLinear(image: Uint8Array): Promise<Vec3> {
  const { data } = await toRgba(image, 256);
  const sum = [0, 0, 0];
  let n = 0;
  for (let i = 0; i < data.length; i += 4) {
    if ((data[i + 3] ?? 0) < 128) continue;
    sum[0] = (sum[0] ?? 0) + (data[i] ?? 0);
    sum[1] = (sum[1] ?? 0) + (data[i + 1] ?? 0);
    sum[2] = (sum[2] ?? 0) + (data[i + 2] ?? 0);
    n++;
  }
  return sum.map((s) => {
    const v = n > 0 ? s / n / 255 : 0.5;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  }) as Vec3;
}

function primPositions(prim: Primitive): Vec3[] {
  const position = prim.getAttribute('POSITION');
  const out: Vec3[] = [];
  const el: number[] = [];
  for (let i = 0; i < (position?.getCount() ?? 0); i++) {
    position?.getElement(i, el);
    out.push([el[0] ?? 0, el[1] ?? 0, el[2] ?? 0]);
  }
  return out;
}

/**
 * Trunk: a tapered `sides`-gon tube through the bark's centre line (mean x/z of the bark vertices
 * in three height bands from the ground to `topY`), flat-shaded, one colour (pure; tested).
 */
export function trunkTube(
  bark: readonly Vec3[],
  topY: number,
  sides: number,
  color: Vec3,
): FarTreeMesh {
  const out: FarTreeMesh = { positions: [], normals: [], colors: [], indices: [] };
  if (bark.length === 0) return out;
  const y0 = Math.min(...bark.map((p) => p[1]));
  const top = Math.max(y0 + 0.5, topY);
  const levels = [y0, y0 + (top - y0) * 0.5, top];
  const rings = levels.map((y, level) => {
    const span = Math.max(0.3, (top - y0) * 0.15);
    const near = bark.filter((p) => Math.abs(p[1] - y) <= span);
    const pool = near.length > 0 ? near : bark;
    const cx = pool.reduce((sum, p) => sum + p[0], 0) / pool.length;
    const cz = pool.reduce((sum, p) => sum + p[2], 0) / pool.length;
    const d = pool.map((p) => Math.hypot(p[0] - cx, p[2] - cz)).sort((m, n) => m - n);
    const base = Math.max(0.08, d[Math.floor(d.length * 0.6)] ?? 0.1);
    const radius = (level === 0 ? base : Math.min(base, 0.35)) * (1 - level * 0.25);
    return { cx, cz, y, radius };
  });
  const point = (ring: (typeof rings)[number], i: number): Vec3 => {
    const a = (i / sides) * Math.PI * 2;
    return [ring.cx + Math.cos(a) * ring.radius, ring.y, ring.cz + Math.sin(a) * ring.radius];
  };
  for (let r = 0; r + 1 < rings.length; r++) {
    const lo = rings[r];
    const hi = rings[r + 1];
    if (!lo || !hi) continue;
    for (let i = 0; i < sides; i++) {
      const quad = [point(lo, i), point(lo, i + 1), point(hi, i + 1), point(hi, i)];
      const [a, b, c] = quad as [Vec3, Vec3, Vec3, Vec3];
      const n = normalize([
        (c[1] - a[1]) * (b[2] - a[2]) - (c[2] - a[2]) * (b[1] - a[1]),
        (c[2] - a[2]) * (b[0] - a[0]) - (c[0] - a[0]) * (b[2] - a[2]),
        (c[0] - a[0]) * (b[1] - a[1]) - (c[1] - a[1]) * (b[0] - a[0]),
      ]);
      const base = out.positions.length / 3;
      for (const p of quad) {
        out.positions.push(...p);
        out.normals.push(...n);
        out.colors.push(...color);
      }
      out.indices.push(base, base + 2, base + 1, base, base + 3, base + 2);
    }
  }
  return out;
}

export interface FarTreeOptions extends Omit<CrownOptions, 'color'> {
  /** Material-name regex of the leaves (the rest is bark). */
  readonly leafMaterial: RegExp;
  readonly trunkSides: number;
  /** Broadleaf blobs or conifer cone tiers. */
  readonly shape: 'blobs' | 'cones';
  /** Multiplier of the mean leaf / bark texel colour (the texture's own shading is lost). */
  readonly leafTone: number;
  readonly barkTone: number;
  /** Linear colours replacing the mean texel colours (round 2), before the tones. */
  readonly leafColor?: Vec3;
  readonly barkColor?: Vec3;
}

/**
 * Replace the (transform-baked, flat) tree in `doc` by its far variant: one mesh node named like
 * the near tree's first mesh node, one vertex-colour material.
 */
export async function buildFarTree(doc: Document, options: FarTreeOptions): Promise<void> {
  const root = doc.getRoot();
  const meshNodes = root.listNodes().filter((node) => node.getMesh());
  const name = meshNodes[0]?.getName() ?? 'tree';
  const leaves: Vec3[] = [];
  const bark: Vec3[] = [];
  let leafColor: Vec3 = [0.1, 0.2, 0.03];
  let barkColor: Vec3 = [0.12, 0.07, 0.04];
  for (const node of meshNodes) {
    for (const prim of node.getMesh()?.listPrimitives() ?? []) {
      const material = prim.getMaterial();
      const image = material?.getBaseColorTexture()?.getImage();
      if (options.leafMaterial.test(material?.getName() ?? '')) {
        leaves.push(...primPositions(prim));
        if (image) leafColor = await meanTexelLinear(image);
      } else {
        bark.push(...primPositions(prim));
        if (image) barkColor = await meanTexelLinear(image);
      }
    }
  }
  if (leaves.length === 0) throw new Error('far tree: no leaf vertices');
  if (options.leafColor) leafColor = options.leafColor;
  if (options.barkColor) barkColor = options.barkColor;
  const parts = [
    (options.shape === 'cones' ? crownCones : crownBlobs)(leaves, {
      ...options,
      color: leafColor.map((c) => c * options.leafTone) as Vec3,
    }),
  ];
  // The trunk reaches into the crown: up to the lower third of the leaves.
  const leafY = leaves.map((p) => p[1]).sort((m, n) => m - n);
  const topY = leafY[Math.floor(leafY.length * 0.3)] ?? 0;
  parts.unshift(
    trunkTube(bark, topY, options.trunkSides, barkColor.map((c) => c * options.barkTone) as Vec3),
  );
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  for (const part of parts) {
    const base = positions.length / 3;
    positions.push(...part.positions);
    normals.push(...part.normals);
    colors.push(...part.colors);
    indices.push(...part.indices.map((i) => i + base));
  }
  const round = (values: number[]): Float32Array<ArrayBuffer> =>
    new Float32Array(values.map((v) => Math.round(v * 1e5) / 1e5));
  // Remove the near tree.
  for (const node of meshNodes) {
    const mesh = node.getMesh();
    node.dispose();
    mesh?.dispose();
  }
  const buffer = root.listBuffers()[0] ?? doc.createBuffer();
  const material = doc
    .createMaterial('vertex_color')
    .setBaseColorFactor([1, 1, 1, 1])
    .setMetallicFactor(0)
    .setRoughnessFactor(1);
  const prim = doc
    .createPrimitive()
    .setAttribute(
      'POSITION',
      doc.createAccessor().setType('VEC3').setArray(round(positions)).setBuffer(buffer),
    )
    .setAttribute(
      'NORMAL',
      doc.createAccessor().setType('VEC3').setArray(round(normals)).setBuffer(buffer),
    )
    .setAttribute(
      'COLOR_0',
      doc.createAccessor().setType('VEC3').setArray(round(colors)).setBuffer(buffer),
    )
    .setIndices(doc.createAccessor().setArray(new Uint16Array(indices)).setBuffer(buffer))
    .setMaterial(material);
  const mesh = doc.createMesh(name).addPrimitive(prim);
  const node = doc.createNode(name).setMesh(mesh);
  const scene = root.listScenes()[0] ?? doc.createScene();
  scene.addChild(node);
}
