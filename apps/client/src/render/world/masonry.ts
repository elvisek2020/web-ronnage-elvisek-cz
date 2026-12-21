/**
 * Textured procedural masonry of the M4.3.1 prop look (docs/milestones/M4.3.1.md §5.1, §5.2):
 * town walls and the gate are boxes sized from the map props (the collision footprint) with
 * world-space UVs, a protruding plinth, an overhanging cap course and battlements; the gate gets
 * two towers with pyramid roofs, a lintel with an arch band and battlements over the walkable
 * opening, a raised portcullis and banners. Every part of every wall (and of the gate) is merged
 * into one geometry per material, so the whole town wall costs two draw calls (`wall`, `cap`) and
 * the gate three (+ `roof`). Pure geometry; materials and textures come from the caller.
 *
 * UVs: `tile` parts repeat the texture every `MASONRY_REPEAT_M[key]` metres in world space (u along
 * the face, v = world height), so long walls never stretch and adjacent segments line up; `band`
 * parts map one horizontal band of the trim sheet (`asset.tex_stone_trim`) over the part's height
 * (cap course, arch band); roof slopes are mapped along the slope.
 */
import type { MapProp, PropVisual } from '@ronnage/content-schema';
import { BufferGeometry, Float32BufferAttribute, Matrix4, Vector3 } from 'three';
import { propSize } from '../props';

/** Material slots of the masonry look (`PropVisual.textures` keys + the procedural `iron`). */
export const MASONRY_TEXTURE_KEYS = ['wall', 'cap', 'roof'] as const;
export type MasonryTextureKey = (typeof MASONRY_TEXTURE_KEYS)[number];
/**
 * `iron` = flat dark material of the procedural portcullis (only when its model is missing) and of
 * the water in the fallback well; `timber` = wooden posts of the fallback well.
 */
export type MasonryKey = MasonryTextureKey | 'iron' | 'timber';

/** Metres per texture repeat (world-space UVs). */
export const MASONRY_REPEAT_M: Readonly<Record<MasonryKey, number>> = {
  wall: 2.5,
  cap: 1.6,
  roof: 2.2,
  iron: 1,
  timber: 1.6,
};

/** Flat colours when a slot's texture did not load (warm grey stone, roof tiles, iron). */
export const MASONRY_COLORS: Readonly<Record<MasonryKey, number>> = {
  wall: 0xb9b3a6,
  cap: 0xa8a294,
  roof: 0x9c4a32,
  iron: 0x38383a,
  timber: 0x6d4c33,
};

/**
 * Bands of the stone trim sheet (`asset.tex_stone_trim`, 512 px: rubble on top, a plain slab in
 * the middle, bricks at the bottom) as v ranges in UV space (v = 0 is the image bottom).
 */
export const TRIM_BANDS = {
  rubble: [0.72, 0.98],
  slab: [0.43, 0.67],
  bricks: [0.03, 0.39],
} as const satisfies Record<string, readonly [number, number]>;

/** Height of the cap course on top of walls and towers (m). */
export const CAP_M = 0.28;
/** Cap course overhang beyond the wall faces (m, each side). */
export const CAP_OVERHANG_M = 0.08;
/** Height of the darker plinth above the local ground (m). */
export const PLINTH_M = 0.5;
/** Plinth protrusion beyond the wall faces (m, each side). */
export const PLINTH_OUT_M = 0.07;
/** Brightness of the plinth (vertex colour factor). */
export const PLINTH_SHADE = 0.82;
/** Merlon depth across the wall (m), at most this share of the wall depth. */
export const MERLON_DEPTH_M = 0.32;
const MERLON_DEPTH_SHARE = 0.35;
/** The body is sunk at least this far into the ground (m). */
export const FOUNDATION_M = 0.3;

export type Battlements = NonNullable<PropVisual['battlements']>;

/** One box part in the prop's local frame: centre x/z, bottom y, size. */
export interface MasonryBox {
  readonly key: MasonryKey;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly width: number;
  readonly height: number;
  readonly depth: number;
  /** Trim-sheet band mapped over the height (absent = world-space tiling). */
  readonly band?: readonly [number, number];
  /** Vertex colour factor (1 = texture as is). */
  readonly shade?: number;
  /** Turn about +Y around the box centre (rad; ring pieces of the well). */
  readonly yaw?: number;
}

/** A four-sided pyramid roof: square `base` centred at x/z, bottom at y. */
export interface MasonryPyramid {
  readonly key: 'roof';
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly base: number;
  readonly height: number;
}

export interface MasonryShape {
  readonly boxes: MasonryBox[];
  readonly pyramids: MasonryPyramid[];
}

/**
 * Merlons along a top of `length` m: equal periods close to `merlon_m + gap_m`, each period a
 * merlon with half a gap on both sides (so neighbouring walls keep the rhythm at their joint).
 * Returns the fitted merlon width and the merlon centres along local x.
 */
export function merlonLayout(
  length: number,
  battlements: Battlements,
): { width: number; centers: number[] } {
  const period = battlements.merlon_m + battlements.gap_m;
  if (!(length > 0) || !(period > 0)) return { width: 0, centers: [] };
  const count = Math.max(1, Math.round(length / period));
  const fitted = length / count;
  const width = (fitted * battlements.merlon_m) / period;
  return {
    width,
    centers: Array.from({ length: count }, (_, i) => -length / 2 + fitted * (i + 0.5)),
  };
}

/** Two rows of merlons (front and back edge of the top) over a top centred at x, at height y. */
function merlonRows(
  centerX: number,
  length: number,
  depth: number,
  y: number,
  battlements: Battlements,
  shade: number,
): MasonryBox[] {
  const { width, centers } = merlonLayout(length, battlements);
  const merlonDepth = Math.min(MERLON_DEPTH_M, depth * MERLON_DEPTH_SHARE);
  const boxes: MasonryBox[] = [];
  for (const side of [-1, 1]) {
    for (const center of centers) {
      boxes.push({
        key: 'wall',
        x: centerX + center,
        y,
        z: side * (depth / 2 - merlonDepth / 2),
        width,
        height: battlements.height_m,
        depth: merlonDepth,
        shade,
      });
    }
  }
  return boxes;
}

/**
 * One town wall prop (local frame: length along x, origin on the ground at its centre):
 * a body sunk `foundation` m into the ground, a darker protruding plinth, an overhanging cap course
 * and (optionally) merlons on both long edges.
 */
export function wallShape(
  prop: MapProp,
  battlements: Battlements | undefined,
  foundation = FOUNDATION_M,
  shade = 1,
): MasonryShape {
  const { width: length, depth, height } = propSize(prop);
  const bottom = -Math.max(foundation, 0);
  const capBottom = Math.max(height - CAP_M, PLINTH_M + 0.1);
  const boxes: MasonryBox[] = [
    {
      key: 'wall',
      x: 0,
      y: PLINTH_M - 0.01,
      z: 0,
      width: length,
      height: capBottom - PLINTH_M + 0.01,
      depth,
      shade,
    },
    {
      key: 'wall',
      x: 0,
      y: bottom,
      z: 0,
      width: length,
      height: PLINTH_M - bottom,
      depth: depth + PLINTH_OUT_M * 2,
      shade: shade * PLINTH_SHADE,
    },
    {
      key: 'cap',
      x: 0,
      y: capBottom,
      z: 0,
      width: length,
      height: CAP_M,
      depth: depth + CAP_OVERHANG_M * 2,
      band: TRIM_BANDS.slab,
      shade,
    },
  ];
  if (battlements) {
    boxes.push(...merlonRows(0, length, depth, capBottom + CAP_M, battlements, shade));
  }
  return { boxes, pyramids: [] };
}

// --- gate -------------------------------------------------------------------------------------

/** Side of the square gate towers (m). */
export const GATE_TOWER_M = 2.2;
/** Towers rise this far above the gate height (m). */
export const GATE_TOWER_EXTRA_M = 1.2;
/** Share of the gate height taken by the lintel over the opening (as the M4.3 archway). */
export const GATE_LINTEL_SHARE = 0.28;
/** The lintel reaches this far into each tower (m). */
const LINTEL_EMBED_M = 0.2 + PLINTH_OUT_M;
/** Height of the arch band under the lintel (m). */
export const ARCH_BAND_M = 0.3;
/** Pyramid roof: overhang (m) and height as a share of the tower side. */
export const TOWER_ROOF_OVERHANG_M = 0.25;
export const TOWER_ROOF_SHARE = 0.95;
/** Bottom of the raised portcullis above the ground (m). */
export const PORTCULLIS_RAISED_M = 2.6;
/** Thickness of the portcullis (m). */
export const PORTCULLIS_DEPTH_M = 0.12;
/** Banner height (m, uniform fit) and its gap under the tower cap (m). */
export const BANNER_HEIGHT_M = 2.2;
const BANNER_TOP_GAP_M = 0.45;

/** Placement of the gate parts in the gate's local frame (opening width along x). */
export interface GateLayout {
  /** Walkable opening (= the prop width, never narrower). */
  readonly opening: number;
  readonly depth: number;
  /** Tower centres along x (left, right), side and top of the tower body (below its roof). */
  readonly towerX: readonly [number, number];
  readonly towerSize: number;
  readonly towerTop: number;
  /** Lintel bottom (top of the clear opening) and top. */
  readonly lintelBottom: number;
  readonly lintelTop: number;
  /** Raised portcullis box (bottom y, height, width = opening). */
  readonly portcullis: { readonly y: number; readonly height: number; readonly width: number };
}

export function gateLayout(prop: MapProp): GateLayout {
  const { width, depth, height } = propSize(prop);
  const towerSize = Math.max(GATE_TOWER_M, depth + 0.6);
  // The protruding plinth must not reach into the opening either.
  const x = width / 2 + PLINTH_OUT_M + towerSize / 2;
  const lintelBottom = height * (1 - GATE_LINTEL_SHARE);
  const portcullisY = Math.min(PORTCULLIS_RAISED_M, lintelBottom - 0.6);
  return {
    opening: width,
    depth,
    towerX: [-x, x],
    towerSize,
    towerTop: height + GATE_TOWER_EXTRA_M,
    lintelBottom,
    lintelTop: height,
    portcullis: {
      y: portcullisY,
      // Up into the lintel, never through its top.
      height: Math.max(0.2, height - CAP_M - 0.05 - portcullisY),
      width,
    },
  };
}

/**
 * The gate (local frame): two towers (body, plinth, cap, pyramid roof) beside the opening, a
 * lintel with cap course, arch band and merlons over it. Nothing reaches into the opening below
 * `lintelBottom` (the navigation grid is unchanged).
 */
export function gateShape(
  prop: MapProp,
  battlements: Battlements | undefined,
  foundation = FOUNDATION_M,
): MasonryShape {
  const layout = gateLayout(prop);
  const { opening, depth, towerSize, towerTop, lintelBottom, lintelTop } = layout;
  const bottom = -Math.max(foundation, 0);
  const boxes: MasonryBox[] = [];
  const pyramids: MasonryPyramid[] = [];
  layout.towerX.forEach((x, i) => {
    const shade = i === 0 ? 1 : 0.96;
    boxes.push(
      {
        key: 'wall',
        x,
        y: PLINTH_M - 0.01,
        z: 0,
        width: towerSize,
        height: towerTop - CAP_M - PLINTH_M + 0.01,
        depth: towerSize,
        shade,
      },
      {
        key: 'wall',
        x,
        y: bottom,
        z: 0,
        width: towerSize + PLINTH_OUT_M * 2,
        height: PLINTH_M - bottom,
        depth: towerSize + PLINTH_OUT_M * 2,
        shade: shade * PLINTH_SHADE,
      },
      {
        key: 'cap',
        x,
        y: towerTop - CAP_M,
        z: 0,
        width: towerSize + CAP_OVERHANG_M * 2,
        height: CAP_M,
        depth: towerSize + CAP_OVERHANG_M * 2,
        band: TRIM_BANDS.slab,
        shade,
      },
    );
    pyramids.push({
      key: 'roof',
      x,
      y: towerTop,
      z: 0,
      base: towerSize + TOWER_ROOF_OVERHANG_M * 2,
      height: towerSize * TOWER_ROOF_SHARE,
    });
  });
  const lintelWidth = opening + LINTEL_EMBED_M * 2;
  boxes.push(
    {
      key: 'wall',
      x: 0,
      y: lintelBottom + ARCH_BAND_M - 0.01,
      z: 0,
      width: lintelWidth,
      height: lintelTop - CAP_M - lintelBottom - ARCH_BAND_M + 0.01,
      depth,
    },
    {
      key: 'cap',
      x: 0,
      y: lintelBottom,
      z: 0,
      width: opening,
      height: ARCH_BAND_M,
      depth: depth + CAP_OVERHANG_M * 2,
      band: TRIM_BANDS.slab,
    },
    {
      key: 'cap',
      x: 0,
      y: lintelTop - CAP_M,
      z: 0,
      width: opening,
      height: CAP_M,
      depth: depth + CAP_OVERHANG_M * 2,
      band: TRIM_BANDS.slab,
    },
  );
  if (battlements) boxes.push(...merlonRows(0, opening, depth, lintelTop, battlements, 1));
  return { boxes, pyramids };
}

/** Bars of the procedural portcullis (`iron`), drawn only when its model is missing. */
export function portcullisBars(layout: GateLayout): MasonryBox[] {
  const { y, height, width } = layout.portcullis;
  const bar = 0.08;
  const count = Math.max(2, Math.round(width / 0.42) + 1);
  const boxes: MasonryBox[] = [];
  for (let i = 0; i < count; i++) {
    const x = -width / 2 + bar / 2 + ((width - bar) * i) / (count - 1);
    // Bars stick out 0.18 m below the frame (spikes of the raised grid).
    boxes.push({ key: 'iron', x, y, z: 0, width: bar, height, depth: PORTCULLIS_DEPTH_M });
  }
  for (const at of [0.18, 0.55, 0.9]) {
    boxes.push({
      key: 'iron',
      x: 0,
      y: y + height * at,
      z: 0,
      width,
      height: bar,
      depth: PORTCULLIS_DEPTH_M * 0.8,
    });
  }
  return boxes;
}

/** A banner on a tower face (local frame): back on the face, bottom at y, facing `yaw`. */
export interface BannerSpot {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yaw: number;
  readonly height: number;
}

/** One banner on both faces (outside and town side) of each tower. */
export function gateBanners(layout: GateLayout): BannerSpot[] {
  const height = Math.min(BANNER_HEIGHT_M, layout.towerTop * 0.4);
  const y = Math.max(0.8, layout.towerTop - CAP_M - BANNER_TOP_GAP_M - height);
  const spots: BannerSpot[] = [];
  for (const x of layout.towerX) {
    for (const side of [1, -1]) {
      spots.push({
        x,
        y,
        z: (side * layout.towerSize) / 2,
        yaw: side > 0 ? 0 : Math.PI,
        height,
      });
    }
  }
  return spots;
}

// --- fallback well ------------------------------------------------------------------------------

/** Ring pieces of the fallback well. */
export const WELL_RING_PIECES = 8;
/** Ring wall height and thickness (m). */
export const WELL_RING_M = 0.85;
export const WELL_RING_THICKNESS_M = 0.28;
/** Pyramid roof height (m). */
export const WELL_ROOF_M = 0.6;

/**
 * Masonry well (the fallback while the assembled well model is missing): an octagonal stone ring
 * with a rim, dark water inside, four timber posts on the ring and a tiled pyramid roof; sized to
 * the prop footprint (local frame, origin on the ground at the centre).
 */
export function wellShape(prop: MapProp): MasonryShape {
  const { width, depth, height } = propSize(prop);
  const radius = (Math.min(width, depth) / 2) * 0.72;
  const apothem = radius * Math.cos(Math.PI / WELL_RING_PIECES);
  const piece = 2 * radius * Math.sin(Math.PI / WELL_RING_PIECES) + 0.06;
  const boxes: MasonryBox[] = [];
  for (let i = 0; i < WELL_RING_PIECES; i++) {
    const angle = (i / WELL_RING_PIECES) * Math.PI * 2;
    // Piece i faces outwards along (sin a, cos a): its local +z turned by yaw a.
    const x = Math.sin(angle) * (apothem - WELL_RING_THICKNESS_M / 2);
    const z = Math.cos(angle) * (apothem - WELL_RING_THICKNESS_M / 2);
    boxes.push(
      {
        key: 'wall',
        x,
        y: -FOUNDATION_M,
        z,
        width: piece,
        height: WELL_RING_M + FOUNDATION_M,
        depth: WELL_RING_THICKNESS_M,
        yaw: angle,
      },
      {
        key: 'cap',
        x,
        y: WELL_RING_M,
        z,
        width: piece + 0.04,
        height: 0.12,
        depth: WELL_RING_THICKNESS_M + 0.1,
        band: TRIM_BANDS.slab,
        yaw: angle,
      },
    );
  }
  const inner = apothem - WELL_RING_THICKNESS_M;
  boxes.push({
    key: 'iron',
    x: 0,
    y: WELL_RING_M - 0.3,
    z: 0,
    width: inner * 2,
    height: 0.05,
    depth: inner * 2,
    shade: 1.6,
  });
  const roofBase = Math.max(WELL_RING_M + 0.95, height - WELL_ROOF_M);
  const post = apothem * Math.SQRT1_2 - WELL_RING_THICKNESS_M / 2;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      boxes.push({
        key: 'timber',
        x: sx * post,
        y: WELL_RING_M,
        z: sz * post,
        width: 0.12,
        height: roofBase - WELL_RING_M + 0.05,
        depth: 0.12,
      });
    }
  }
  // Crossbar (the windlass) between the two posts on the +x/-x sides.
  boxes.push({
    key: 'timber',
    x: 0,
    y: roofBase - 0.45,
    z: 0,
    width: post * 2,
    height: 0.1,
    depth: 0.1,
  });
  return {
    boxes,
    pyramids: [
      { key: 'roof', x: 0, y: roofBase, z: 0, base: radius * 2 + 0.4, height: WELL_ROOF_M },
    ],
  };
}

// --- geometry -----------------------------------------------------------------------------------

/** One prop's shape with its world transform. */
export interface MasonryItem {
  readonly shape: MasonryShape;
  /** Local → world (position on the ground, yaw; no scale). */
  readonly world: Matrix4;
}

interface Buffers {
  position: number[];
  normal: number[];
  uv: number[];
  color: number[];
}

const UP = new Vector3(0, 1, 0);

/** Local corners of a box, faces as two triangles each (outward winding). */
const BOX_FACES: ReadonlyArray<readonly [number, number, number, number]> = [
  // +x, -x, +y, -y, +z, -z: corner indices into the 8 corners (bit 0 = x, bit 1 = y, bit 2 = z),
  // counter-clockwise seen from outside.
  [1, 3, 7, 5],
  [0, 4, 6, 2],
  [2, 6, 7, 3],
  [0, 1, 5, 4],
  [4, 5, 7, 6],
  [0, 2, 3, 1],
];

class MasonryWriter {
  readonly buffers = new Map<MasonryKey, Buffers>();
  private readonly a = new Vector3();
  private readonly b = new Vector3();
  private readonly c = new Vector3();
  private readonly n = new Vector3();
  private readonly u = new Vector3();
  private readonly v = new Vector3();
  private readonly t = new Vector3();
  private readonly boxAlong = new Vector3();
  private readonly world = new Matrix4();
  private readonly corners = Array.from({ length: 8 }, () => new Vector3());
  private readonly local = Array.from({ length: 8 }, () => new Vector3());

  private target(key: MasonryKey): Buffers {
    let buffers = this.buffers.get(key);
    if (!buffers) {
      buffers = { position: [], normal: [], uv: [], color: [] };
      this.buffers.set(key, buffers);
    }
    return buffers;
  }

  setWorld(world: Matrix4): void {
    this.world.copy(world);
  }

  /**
   * Stone courses (`MasonryOptions.wallCourses`): untextured-band `wall` boxes are cut at world
   * heights that are multiples of the course height and every slice shows the band.
   */
  courses: MasonryCourses | null = null;

  box(box: MasonryBox): void {
    const courses = this.courses;
    if (!courses || box.key !== 'wall' || box.band) {
      this.emit(box, box.band, box.y, box.height, 1 / MASONRY_REPEAT_M[box.key], true, true);
      return;
    }
    const originY = this.world.elements[13];
    const h = courses.height;
    const y0 = box.y + originY;
    const y1 = y0 + box.height;
    // One texture width spans as many metres as the band's full texture height (square texels).
    const repeat = (courses.band[1] - courses.band[0]) / h;
    for (let k = Math.floor(y0 / h); k * h < y1 - 1e-6; k++) {
      const s0 = Math.max(y0, k * h);
      const s1 = Math.min(y1, (k + 1) * h);
      if (s1 - s0 < 1e-4) continue;
      this.emit(
        { ...box, y: s0 - originY, height: s1 - s0 },
        courses.band,
        k * h - originY,
        h,
        repeat,
        s0 <= y0 + 1e-6,
        s1 >= y1 - 1e-6,
      );
    }
  }

  /**
   * Writes one box. With `band`, vertical faces map `band` over [bandBase, bandBase + bandHeight]
   * (local y) and horizontal faces map it across the depth; without, world-space tiling.
   */
  private emit(
    box: MasonryBox,
    band: readonly [number, number] | undefined,
    bandBase: number,
    bandHeight: number,
    repeat: number,
    bottomFace: boolean,
    topFace: boolean,
  ): void {
    const hw = box.width / 2;
    const hd = box.depth / 2;
    const cos = Math.cos(box.yaw ?? 0);
    const sin = Math.sin(box.yaw ?? 0);
    for (let i = 0; i < 8; i++) {
      const ox = i & 1 ? hw : -hw;
      const oz = i & 4 ? hd : -hd;
      // `local` keeps the unturned offsets (band mapping), `corners` the world position.
      const local = (this.local[i] as Vector3).set(ox, box.y + (i & 2 ? box.height : 0), oz);
      (this.corners[i] as Vector3)
        .set(box.x + ox * cos + oz * sin, local.y, box.z - ox * sin + oz * cos)
        .applyMatrix4(this.world);
    }
    this.boxAlong.set(cos, 0, -sin).transformDirection(this.world);
    const out = this.target(box.key);
    const shade = box.shade ?? 1;
    BOX_FACES.forEach((face, faceIndex) => {
      if ((faceIndex === 2 && !topFace) || (faceIndex === 3 && !bottomFace)) return;
      for (const tri of [
        [face[0], face[1], face[2]],
        [face[0], face[2], face[3]],
      ] as const) {
        this.a.copy(this.corners[tri[0]] as Vector3);
        this.b.copy(this.corners[tri[1]] as Vector3);
        this.c.copy(this.corners[tri[2]] as Vector3);
        this.n.subVectors(this.c, this.b).cross(this.t.subVectors(this.a, this.b)).normalize();
        const horizontal = Math.abs(this.n.y) > 0.99;
        if (!horizontal) this.u.crossVectors(UP, this.n).normalize();
        for (const corner of tri) {
          const p = this.corners[corner] as Vector3;
          const l = this.local[corner] as Vector3;
          let u: number;
          let v: number;
          if (band) {
            const [v0, v1] = band;
            if (horizontal) {
              u = p.dot(this.boxAlong) * repeat;
              v = v0 + ((l.z + hd) / Math.max(box.depth, 1e-6)) * (v1 - v0);
            } else {
              u = p.dot(this.u) * repeat;
              v = v0 + ((l.y - bandBase) / Math.max(bandHeight, 1e-6)) * (v1 - v0);
            }
          } else if (horizontal) {
            u = p.x * repeat;
            v = -p.z * repeat;
          } else {
            u = p.dot(this.u) * repeat;
            v = p.y * repeat;
          }
          out.position.push(p.x, p.y, p.z);
          out.normal.push(this.n.x, this.n.y, this.n.z);
          out.uv.push(u, v);
          out.color.push(shade, shade, shade);
        }
      }
    });
  }

  pyramid(pyramid: MasonryPyramid): void {
    const h = pyramid.base / 2;
    const apex = this.t
      .set(pyramid.x, pyramid.y + pyramid.height, pyramid.z)
      .applyMatrix4(this.world)
      .clone();
    const corner = (sx: number, sz: number) =>
      new Vector3(pyramid.x + sx * h, pyramid.y, pyramid.z + sz * h).applyMatrix4(this.world);
    const ring = [corner(-1, 1), corner(1, 1), corner(1, -1), corner(-1, -1)];
    const out = this.target(pyramid.key);
    const repeat = 1 / MASONRY_REPEAT_M[pyramid.key];
    for (let i = 0; i < 4; i++) {
      const a = ring[i] as Vector3;
      const b = ring[(i + 1) % 4] as Vector3;
      this.n.subVectors(b, a).cross(this.v.subVectors(apex, a)).normalize();
      // Along the slope: u horizontal across the slope, v up the slope.
      this.u.crossVectors(UP, this.n).normalize();
      this.v.crossVectors(this.n, this.u).normalize();
      for (const p of [a, b, apex]) {
        out.position.push(p.x, p.y, p.z);
        out.normal.push(this.n.x, this.n.y, this.n.z);
        out.uv.push(p.dot(this.u) * repeat, p.dot(this.v) * repeat);
        out.color.push(1, 1, 1);
      }
    }
  }
}

/** Stone courses cut from a trim-sheet band (`wallCourses`). */
export interface MasonryCourses {
  readonly band: readonly [number, number];
  /** World height of one band repeat (m). */
  readonly height: number;
}

export interface MasonryOptions {
  /**
   * Draw the `wall` slot as courses of a trim-sheet band instead of world-space tiling: the
   * fallback while the masonry texture is missing (the `wall` material then uses the trim sheet).
   */
  readonly wallCourses?: MasonryCourses;
}

/** Brick band of the stone trim sheet, four rows per 1.2 m (≈ 0.3 × 0.6 m blocks). */
export const TRIM_BRICK_COURSES: MasonryCourses = { band: TRIM_BANDS.bricks, height: 1.2 };

/**
 * Merged world-space geometry per material slot over `items` (non-indexed, flat normals,
 * `uv` in metres / repeat, `color` = shade). Slots without parts are absent.
 */
export function buildMasonry(
  items: readonly MasonryItem[],
  options: MasonryOptions = {},
): Map<MasonryKey, BufferGeometry> {
  const writer = new MasonryWriter();
  writer.courses = options.wallCourses ?? null;
  for (const item of items) {
    writer.setWorld(item.world);
    for (const box of item.shape.boxes) writer.box(box);
    for (const pyramid of item.shape.pyramids) writer.pyramid(pyramid);
  }
  const geometries = new Map<MasonryKey, BufferGeometry>();
  for (const [key, buffers] of writer.buffers) {
    if (buffers.position.length === 0) continue;
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(buffers.position, 3));
    geometry.setAttribute('normal', new Float32BufferAttribute(buffers.normal, 3));
    geometry.setAttribute('uv', new Float32BufferAttribute(buffers.uv, 2));
    geometry.setAttribute('color', new Float32BufferAttribute(buffers.color, 3));
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    geometries.set(key, geometry);
  }
  return geometries;
}

/**
 * How deep a wall body must reach below its origin so no end floats on sloping ground: the drop
 * from `originY` to the lowest of `groundSamples` plus `FOUNDATION_M`.
 */
export function foundationDepth(originY: number, groundSamples: readonly number[]): number {
  let lowest = originY;
  for (const y of groundSamples) if (Number.isFinite(y)) lowest = Math.min(lowest, y);
  return originY - lowest + FOUNDATION_M;
}
