/**
 * M6.3 town kit (docs/milestones/M6.3.md §6.1, ADR 0053): the one geometry writer of every building,
 * wall and quay. Parts are written in nested local frames (x along a face, y up, z out of it) into
 * plain number arrays; `toGeometry` packs them for the town material. Pure, no GPU, deterministic.
 *
 * Vertex layout (32 bytes): position (world, m), normal, uv (texture repeats), `townTint` (sRGB
 * colour, a = baked occlusion) and `townData` (surface code, parameter, building id, height above
 * the building's ground in cm). One quad = 4 vertices, so flat faces keep hard edges.
 */
import { BufferAttribute, BufferGeometry } from 'three';
import { TOWN_MOTION_KINDS, type TownMotionKind } from './town-animation';

export type V2 = readonly [number, number];
export type V3 = readonly [number, number, number];

/** Layers of the town texture array (`town-textures.ts` builds them in this order). */
export const TOWN_LAYERS = [
  'plaster',
  'beam',
  'planks',
  'tiles',
  'slate',
  'stone',
  'brick',
  'rubble',
] as const;
export type TownLayerName = (typeof TOWN_LAYERS)[number];
/** Metres per repeat of a layer (u and v). */
export const TOWN_LAYER_REPEAT_M: Readonly<Record<TownLayerName, number>> = {
  plaster: 3.2,
  beam: 1.8,
  planks: 1.5,
  tiles: 1.7,
  slate: 1.5,
  stone: 2.4,
  brick: 1.05,
  rubble: 2.1,
};

/**
 * What the fragment shader makes of a surface: `solid` = texture × tint, `glass` = window pane with
 * painted muntins (param = switch-off time of its light), `ember` = fire, `vine` = leaves cut out by
 * noise, `cloth` = striped (param = stripes), `metal` = polished, `clock` = clock face, `rose` =
 * stained glass, `lamp` = lantern glass, `pole` = solid, but never thinner than a pixel or two from
 * afar (flag poles; needs the round normals of `revolve`), `cut` = the inside of a dissolved building
 * (`cutaway.ts`), drawn only while it fades.
 */
export const TOWN_SURFACES = [
  'solid',
  'glass',
  'ember',
  'vine',
  'cloth',
  'metal',
  'clock',
  'rose',
  'lamp',
  'pole',
  'cut',
] as const;
export type TownSurfaceKind = (typeof TOWN_SURFACES)[number];

/** Look of one face. */
export interface Paint {
  readonly layer: TownLayerName;
  /** sRGB colour of the face; the texture only adds its grain (see `town-material.ts`). */
  readonly tint: number;
  readonly kind?: TownSurfaceKind;
  /** 0–1, meaning per `kind`. */
  readonly param?: number;
}

/** Which faces of a box are written: letters of `rltbfk` = right, left, top, bottom, front, back. */
export type BoxFaces = string;

/** Added to the surface code (16 × kind + layer, layers < 8) of parts that fade with their feet. */
export const FADES_WHOLE = 8;

/** So far under the way on a wall its parapet begins (m). */
const RIM_FOOT_M = 0.25;

const LAYER_INDEX = new Map(TOWN_LAYERS.map((name, i) => [name, i] as const));
const KIND_INDEX = new Map(TOWN_SURFACES.map((name, i) => [name, i] as const));

/** Row-major 3 × 4 affine matrix. */
type Affine = Float64Array;

function multiply(a: Affine, b: Affine): Affine {
  const out = new Float64Array(12);
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 4; c++) {
      let sum = c === 3 ? (a[r * 4 + 3] as number) : 0;
      for (let k = 0; k < 3; k++) sum += (a[r * 4 + k] as number) * (b[k * 4 + c] as number);
      out[r * 4 + c] = sum;
    }
  }
  return out;
}

export interface BuildingFrame {
  readonly id: number;
  readonly x: number;
  /** World height of the ground line (local y = 0). */
  readonly y: number;
  readonly z: number;
  /** Turn about +y (rad, `MapProp.rot`). */
  readonly rot: number;
  /** Lean of the whole building: metres of sideways drift per metre of height. */
  readonly leanX?: number;
  readonly leanZ?: number;
  /** Rise along local x (m per m): walls on a slope. */
  readonly slope?: number;
  /**
   * H1: a wall one walks on: faces that stand over the way at this height belong to a building of their own, so its parapet can
   * dissolve while the way stays.
   */
  readonly rim?: { readonly id: number; readonly from: number };
}

export interface KitMotion {
  readonly kind: TownMotionKind;
  readonly phase?: number;
  readonly speed?: number;
  /** One value or per vertex (current local frame). */
  readonly amount?: number | ((p: V3) => number);
  /** Pivot and axis in the frame `animate` is called in. */
  readonly pivot?: V3;
  readonly axis?: V3;
}

/** A motion with its pivot and axis already in world space (nested frames share it). */
interface ResolvedMotion {
  readonly head: readonly number[];
  readonly speed: number;
  readonly amount: number | ((p: V3) => number);
  readonly tail: readonly number[];
}
const STILL: ResolvedMotion = {
  head: [TOWN_MOTION_KINDS.none, 0],
  speed: 1,
  amount: 0,
  tail: [0, 0, 0, 0, 1, 0],
};

export class KitWriter {
  readonly position: number[] = [];
  readonly normal: number[] = [];
  readonly uv: number[] = [];
  readonly tint: number[] = [];
  readonly data: number[] = [];
  /** Triangles of the solid parts, then (`detail`) of trim that throws no shadow. */
  private readonly solid: number[] = [];
  private readonly trim: number[] = [];
  private index: number[] = this.solid;
  private loose = 0;
  /** kind, phase, amount, speed · pivot · axis; only written by a moving writer. */
  readonly motion: number[] = [];
  private frame: Affine = new Float64Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]);
  private id = 0;
  private baseY = 0;
  private rim: BuildingFrame['rim'];
  private move: ResolvedMotion | null = null;

  /** `moving` writers carry the attributes of `town-animation.ts` on every vertex. */
  constructor(readonly moving = false) {}

  get triangles(): number {
    return (this.solid.length + this.trim.length) / 3;
  }

  /** Indices of the solid parts: the first ones of `indices()`. */
  get solidIndices(): number {
    return this.solid.length;
  }

  indices(): number[] {
    return [...this.solid, ...this.trim];
  }

  /** Everything `draw` writes is trim: drawn, but left out of the shadow pass. */
  detail(draw: () => void): void {
    const saved = this.index;
    this.index = this.trim;
    draw();
    this.index = saved;
  }

  /**
   * Everything `draw` writes belongs to the wall that dissolves, also below the cut: steps nobody can
   * climb any more, ivy (`FADES_WHOLE` in the surface code).
   */
  fadesWhole(draw: () => void): void {
    const saved = this.loose;
    this.loose = FADES_WHOLE;
    draw();
    this.loose = saved;
  }

  /** Starts a building: everything until the next call is written in its frame. */
  begin(b: BuildingFrame): void {
    const cos = Math.cos(b.rot);
    const sin = Math.sin(b.rot);
    const lx = b.leanX ?? 0;
    const lz = b.leanZ ?? 0;
    // World = translate · turn · lean.
    this.frame = new Float64Array([
      cos,
      cos * lx + sin * lz,
      sin,
      b.x,
      b.slope ?? 0,
      1,
      0,
      b.y,
      -sin,
      -sin * lx + cos * lz,
      cos,
      b.z,
    ]);
    this.id = b.id;
    this.baseY = b.y;
    this.rim = b.rim;
  }

  /** Runs `draw` in a frame at (x, y, z) turned by `yaw` about +y (yaw π/2: local z → parent x). */
  at(x: number, y: number, z: number, yaw: number, draw: () => void): void {
    const saved = this.frame;
    const cos = Math.cos(yaw);
    const sin = Math.sin(yaw);
    this.frame = multiply(saved, new Float64Array([cos, 0, sin, x, 0, 1, 0, y, -sin, 0, cos, z]));
    draw();
    this.frame = saved;
  }

  /** Runs `draw` in a frame at (x, y, z) rolled by `angle` about local z (sails, hands, braces). */
  roll(x: number, y: number, z: number, angle: number, draw: () => void): void {
    const saved = this.frame;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    this.frame = multiply(saved, new Float64Array([cos, -sin, 0, x, sin, cos, 0, y, 0, 0, 1, z]));
    draw();
    this.frame = saved;
  }

  /** Everything `draw` writes moves as one part (moving writers only). */
  animate(motion: KitMotion, draw: () => void): void {
    const saved = this.move;
    this.move = {
      head: [TOWN_MOTION_KINDS[motion.kind], motion.phase ?? 0],
      speed: motion.speed ?? 1,
      amount: motion.amount ?? 0,
      tail: [...this.world(motion.pivot ?? [0, 0, 0]), ...this.direction(motion.axis ?? [0, 1, 0])],
    };
    draw();
    this.move = saved;
  }

  /** World position of a local point (light sources, tests). */
  world(p: V3): [number, number, number] {
    const m = this.frame as unknown as number[] as [
      number,
      number,
      number,
      number,
      number,
      number,
      number,
      number,
      number,
      number,
      number,
      number,
    ];
    return [
      m[0] * p[0] + m[1] * p[1] + m[2] * p[2] + m[3],
      m[4] * p[0] + m[5] * p[1] + m[6] * p[2] + m[7],
      m[8] * p[0] + m[9] * p[1] + m[10] * p[2] + m[11],
    ];
  }

  private direction(d: V3): [number, number, number] {
    const o = this.world([0, 0, 0]);
    const p = this.world(d);
    const v: [number, number, number] = [p[0] - o[0], p[1] - o[1], p[2] - o[2]];
    const length = Math.hypot(...v) || 1;
    return [v[0] / length, v[1] / length, v[2] / length];
  }

  private vertex(p: V3, w: V3, n: V3, u: number, v: number, paint: Paint, ao: number): number {
    const at = this.position.length / 3;
    this.position.push(w[0], w[1], w[2]);
    this.normal.push(n[0], n[1], n[2]);
    this.uv.push(u, v);
    this.tint.push(
      (paint.tint >> 16) & 255,
      (paint.tint >> 8) & 255,
      paint.tint & 255,
      Math.round(Math.min(Math.max(ao, 0), 1) * 255),
    );
    this.data.push(
      (KIND_INDEX.get(paint.kind ?? 'solid') ?? 0) * 16 +
        this.loose +
        (LAYER_INDEX.get(paint.layer) ?? 0),
      Math.round(Math.min(Math.max(paint.param ?? 0, 0), 1) * 1000),
      this.id,
      Math.round(Math.min(Math.max(w[1] - this.baseY, 0), 600) * 100),
    );
    if (this.moving) {
      const m = this.move ?? STILL;
      const amount = typeof m.amount === 'number' ? m.amount : m.amount(p);
      this.motion.push(...m.head, amount, m.speed, ...m.tail);
    }
    return at;
  }

  /**
   * One convex polygon, counter-clockwise from outside, flat normal. UVs: `uvs` (texture repeats) or
   * planar in metres of the local frame (u level, v up the slope) divided by the layer's repeat.
   * `ao` = one value or one per corner.
   */
  poly(
    points: readonly V3[],
    paint: Paint,
    ao: number | readonly number[] = 1,
    uvs?: readonly V2[],
  ): void {
    const world = points.map((p) => this.world(p));
    const n = newell(world);
    if (!n) return; // degenerate
    const local = newell(points) ?? [0, 1, 0];
    const repeat = 1 / TOWN_LAYER_REPEAT_M[paint.layer];
    let tx = local[2];
    let tz = -local[0];
    const tl = Math.hypot(tx, tz);
    if (tl < 0.05) {
      tx = 1;
      tz = 0;
    } else {
      tx /= tl;
      tz /= tl;
    }
    // B = n × T (T is level).
    const bx = local[1] * tz;
    const by = local[2] * tx - local[0] * tz;
    const bz = -local[1] * tx;
    const first = this.position.length / 3;
    const own = this.id;
    if (this.rim && this.standsOver(world, this.rim.from)) this.id = this.rim.id;
    points.forEach((p, i) => {
      const uv = uvs?.[i];
      this.vertex(
        p,
        world[i] as V3,
        n,
        uv ? uv[0] : (p[0] * tx + p[2] * tz) * repeat,
        uv ? uv[1] : (p[0] * bx + p[1] * by + p[2] * bz) * repeat,
        paint,
        typeof ao === 'number' ? ao : (ao[i] ?? 1),
      );
    });
    this.id = own;
    for (let i = 2; i < points.length; i++) this.index.push(first, first + i - 1, first + i);
  }

  /** The foot of a parapet reaches a little under the way (`BuildingFrame.rim`). */
  private standsOver(points: readonly V3[], from: number): boolean {
    let [low, high] = [Infinity, -Infinity];
    for (const [, y] of points) [low, high] = [Math.min(low, y), Math.max(high, y)];
    return low > this.baseY + from - RIM_FOOT_M && high > this.baseY + from + 0.05;
  }

  quad(
    a: V3,
    b: V3,
    c: V3,
    d: V3,
    paint: Paint,
    ao: number | readonly number[] = 1,
    uvs?: readonly V2[],
  ): void {
    this.poly([a, b, c, d], paint, ao, uvs);
  }

  /** Upright rectangle in the plane z, facing +z. `aoTop` darkens its upper edge. */
  panel(
    x0: number,
    x1: number,
    y0: number,
    y1: number,
    z: number,
    paint: Paint,
    aoBottom = 1,
    aoTop = aoBottom,
  ): void {
    this.poly(
      [
        [x0, y0, z],
        [x1, y0, z],
        [x1, y1, z],
        [x0, y1, z],
      ],
      paint,
      [aoBottom, aoBottom, aoTop, aoTop],
    );
  }

  /** Rectangle in the plane z with UVs 0–1 (panes, clock, cloth). */
  decal(x0: number, x1: number, y0: number, y1: number, z: number, paint: Paint, ao = 1): void {
    this.poly(
      [
        [x0, y0, z],
        [x1, y0, z],
        [x1, y1, z],
        [x0, y1, z],
      ],
      paint,
      ao,
      [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
      ],
    );
  }

  /** Axis-aligned box in the local frame; `faces` picks the written ones. */
  box(
    x0: number,
    x1: number,
    y0: number,
    y1: number,
    z0: number,
    z1: number,
    paint: Paint,
    faces: BoxFaces = 'rltbfk',
    ao = 1,
  ): void {
    const has = (f: string) => faces.includes(f);
    // Beams: the grain follows the longest edge.
    const grain = paint.layer === 'beam' || paint.layer === 'planks';
    const lx = x1 - x0;
    const ly = y1 - y0;
    const lz = z1 - z0;
    const face = (points: readonly V3[], w: number, h: number) => {
      this.poly(points, paint, ao, grain ? grainUvs(paint.layer, w, h) : undefined);
    };
    if (has('f'))
      face(
        [
          [x0, y0, z1],
          [x1, y0, z1],
          [x1, y1, z1],
          [x0, y1, z1],
        ],
        lx,
        ly,
      );
    if (has('k'))
      face(
        [
          [x1, y0, z0],
          [x0, y0, z0],
          [x0, y1, z0],
          [x1, y1, z0],
        ],
        lx,
        ly,
      );
    if (has('r'))
      face(
        [
          [x1, y0, z1],
          [x1, y0, z0],
          [x1, y1, z0],
          [x1, y1, z1],
        ],
        lz,
        ly,
      );
    if (has('l'))
      face(
        [
          [x0, y0, z0],
          [x0, y0, z1],
          [x0, y1, z1],
          [x0, y1, z0],
        ],
        lz,
        ly,
      );
    if (has('t'))
      face(
        [
          [x0, y1, z1],
          [x1, y1, z1],
          [x1, y1, z0],
          [x0, y1, z0],
        ],
        lx,
        lz,
      );
    if (has('b'))
      face(
        [
          [x0, y0, z0],
          [x1, y0, z0],
          [x1, y0, z1],
          [x0, y0, z1],
        ],
        lx,
        lz,
      );
  }

  /**
   * A straight beam lying flat on the plane z from (x0, y0) to (x1, y1), `width` wide, standing
   * `out` proud of it; `sides` adds its two long edges.
   */
  strut(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    width: number,
    z: number,
    out: number,
    paint: Paint,
    sides = false,
    ao = 1,
  ): void {
    const length = Math.hypot(x1 - x0, y1 - y0);
    if (length < 1e-3) return;
    const nx = (-(y1 - y0) / length) * (width / 2);
    const ny = ((x1 - x0) / length) * (width / 2);
    const f = z + out;
    const a: V3 = [x0 - nx, y0 - ny, f];
    const b: V3 = [x1 - nx, y1 - ny, f];
    const c: V3 = [x1 + nx, y1 + ny, f];
    const d: V3 = [x0 + nx, y0 + ny, f];
    const uvs = grainUvs(paint.layer, length, width);
    this.poly([a, b, c, d], paint, ao, uvs);
    if (!sides) return;
    const back = (p: V3): V3 => [p[0], p[1], z];
    this.poly([back(a), back(b), b, a], paint, ao * 0.7, uvs);
    this.poly([d, c, back(c), back(d)], paint, ao, uvs);
  }

  /**
   * Surface of revolution about local y: `profile` = [radius, y] from bottom to top, smooth around,
   * hard edges between profile steps. `arc` = [from, to] angle (0 = +z, π/2 = +x).
   */
  revolve(
    profile: readonly V2[],
    segments: number,
    paint: Paint | ((step: number) => Paint),
    options: { arc?: V2; ao?: (step: number, top: boolean) => number; facets?: boolean } = {},
  ): void {
    const [from, to] = options.arc ?? [0, Math.PI * 2];
    for (let k = 0; k + 1 < profile.length; k++) {
      const [r0, y0] = profile[k] as V2;
      const [r1, y1] = profile[k + 1] as V2;
      const surface = typeof paint === 'function' ? paint(k) : paint;
      const repeat = 1 / TOWN_LAYER_REPEAT_M[surface.layer];
      const rise = Math.hypot(r1 - r0, y1 - y0);
      if (rise < 1e-6) continue;
      const slope = (r0 - r1) / rise;
      const flat = (y1 - y0) / rise;
      const around = Math.max(r0, r1);
      // Whole repeats around a full ring: no seam.
      const wraps = Math.max(1, Math.round(around * (to - from) * repeat));
      const v0 = y0 * repeat;
      const v1 = v0 + rise * repeat;
      const aoAt = options.ao ?? (() => 1);
      const first = this.position.length / 3;
      if (options.facets) {
        for (let i = 0; i < segments; i++) {
          const a = from + ((to - from) * i) / segments;
          const b = from + ((to - from) * (i + 1)) / segments;
          const p = (r: number, y: number, t: number): V3 => [Math.sin(t) * r, y, Math.cos(t) * r];
          this.poly(
            r1 < 1e-4
              ? [p(r0, y0, a), p(r0, y0, b), p(r1, y1, a)]
              : [p(r0, y0, a), p(r0, y0, b), p(r1, y1, b), p(r1, y1, a)],
            surface,
            [aoAt(k, false), aoAt(k, false), aoAt(k, true), aoAt(k, true)],
          );
        }
        continue;
      }
      for (let i = 0; i <= segments; i++) {
        const t = from + ((to - from) * i) / segments;
        const sin = Math.sin(t);
        const cos = Math.cos(t);
        const n = this.direction([sin * flat, slope, cos * flat]);
        const u = (i / segments) * wraps;
        const p0: V3 = [sin * r0, y0, cos * r0];
        const p1: V3 = [sin * r1, y1, cos * r1];
        this.vertex(p0, this.world(p0), n, u, v0, surface, aoAt(k, false));
        this.vertex(p1, this.world(p1), n, u, v1, surface, aoAt(k, true));
      }
      for (let i = 0; i < segments; i++) {
        const a = first + i * 2;
        if (r0 > 1e-4) this.index.push(a, a + 2, a + 1);
        if (r1 > 1e-4) this.index.push(a + 1, a + 2, a + 3);
      }
    }
  }
}

/** UVs of a grained face: u along the longer edge in metres, v across it. */
function grainUvs(layer: TownLayerName, w: number, h: number): V2[] {
  const repeat = 1 / TOWN_LAYER_REPEAT_M[layer];
  if (layer === 'planks') {
    // Boards run along the texture's v.
    return [
      [0, 0],
      [w * repeat, 0],
      [w * repeat, h * repeat],
      [0, h * repeat],
    ];
  }
  const [long, across] = w >= h ? [w, h] : [h, w];
  // Never more than one texture height across; slim beams show a slice of it.
  const share = Math.min(1, Math.max(across * repeat * 1.6, 0.18));
  const v0 = (long * 7.13) % (1 - share + 1e-6);
  const u0 = (long * 3.7) % 1;
  return w >= h
    ? [
        [u0, v0],
        [u0 + long * repeat, v0],
        [u0 + long * repeat, v0 + share],
        [u0, v0 + share],
      ]
    : [
        [u0, v0 + share],
        [u0, v0],
        [u0 + long * repeat, v0],
        [u0 + long * repeat, v0 + share],
      ];
}

/** Unit normal of a polygon (Newell), null when it has no area. */
export function newell(points: readonly V3[]): [number, number, number] | null {
  let nx = 0;
  let ny = 0;
  let nz = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i] as V3;
    const b = points[(i + 1) % points.length] as V3;
    nx += (a[1] - b[1]) * (a[2] + b[2]);
    ny += (a[2] - b[2]) * (a[0] + b[0]);
    nz += (a[0] - b[0]) * (a[1] + b[1]);
  }
  const length = Math.hypot(nx, ny, nz);
  return length < 1e-7 ? null : [nx / length, ny / length, nz / length];
}

/** Packs a writer into a geometry (null when it is empty). */
export function toGeometry(writer: KitWriter): BufferGeometry | null {
  const count = writer.position.length / 3;
  if (count === 0) return null;
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(writer.position), 3));
  const normals = new Int8Array(count * 4);
  for (let i = 0; i < count; i++) {
    for (let k = 0; k < 3; k++) {
      normals[i * 4 + k] = Math.round((writer.normal[i * 3 + k] as number) * 127);
    }
  }
  geometry.setAttribute('normal', new BufferAttribute(normals, 4, true));
  geometry.setAttribute('uv', new BufferAttribute(new Float32Array(writer.uv), 2));
  geometry.setAttribute('townTint', new BufferAttribute(new Uint8Array(writer.tint), 4, true));
  geometry.setAttribute('townData', new BufferAttribute(new Uint16Array(writer.data), 4));
  if (writer.moving) {
    const motion = new Float32Array(count * 4);
    const pivot = new Float32Array(count * 3);
    const axis = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      for (let k = 0; k < 4; k++) motion[i * 4 + k] = writer.motion[i * 10 + k] as number;
      for (let k = 0; k < 3; k++) {
        pivot[i * 3 + k] = writer.motion[i * 10 + 4 + k] as number;
        axis[i * 3 + k] = writer.motion[i * 10 + 7 + k] as number;
      }
    }
    geometry.setAttribute('townMotion', new BufferAttribute(motion, 4));
    geometry.setAttribute('townPivot', new BufferAttribute(pivot, 3));
    geometry.setAttribute('townAxis', new BufferAttribute(axis, 3));
  }
  const index = writer.indices();
  geometry.setIndex(
    new BufferAttribute(count > 65535 ? new Uint32Array(index) : new Uint16Array(index), 1),
  );
  geometry.computeBoundingSphere();
  return geometry;
}
