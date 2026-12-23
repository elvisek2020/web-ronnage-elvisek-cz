/**
 * M6.3 (docs/milestones/M6.3.md §6.3): collects the primitives of the small town props into ONE
 * indexed geometry with vertex colours, the town motion attributes (`town-animation.ts`) and a glow
 * value. Parts are written in the prop's local space (x = width, z = depth, base at y = 0, +z =
 * front); `place` sets the world transform, so a whole sector ends in one draw. Pure (no material,
 * no scene), deterministic.
 */
import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  CylinderGeometry,
  Euler,
  Float32BufferAttribute,
  IcosahedronGeometry,
  LatheGeometry,
  Matrix4,
  OctahedronGeometry,
  Quaternion,
  Uint32BufferAttribute,
  Vector2,
  Vector3,
} from 'three';
import { hash01 } from '../world/ground-palette';
import { TOWN_MOTION_KINDS, type TownMotion } from './town-animation';

export type Point = readonly [x: number, y: number, z: number];
/** A fixed colour, one per vertex by local position, or a list in vertex order. */
export type Paint = number | readonly number[] | ((x: number, y: number, z: number) => number);

export interface PartOptions {
  /** Emission: > 0 = `colour × glow` × night lights, < 0 = flickering fire at any hour. */
  readonly glow?: number;
  readonly motion?: TownMotion;
  /** Rotation about the part's own centre (Euler XYZ, radians). */
  readonly rot?: Point;
  /** Brightness factor of the whole part (default 1). */
  readonly shade?: number;
  /** No darkening towards the ground (hanging parts, things on a table). */
  readonly noAo?: boolean;
}

/** Darkest factor of the contact shading at the ground, and the height where it ends (m). */
const AO_FLOOR = 0.62;
const AO_HEIGHT_M = 0.55;
/** ± brightness jitter per part, so planks and fruit never look stamped. */
const PART_JITTER = 0.07;

/** Attribute names of the small props (three's built-ins plus the glow). */
export const TOWN_GLOW_ATTRIBUTE = 'townGlow';
/** Id of the building a part hangs on (0 = stands for itself): it fades with that building. */
export const TOWN_OWNER_ATTRIBUTE = 'townOwner';

const ORIGIN: Point = [0, 0, 0];
const UP: Point = [0, 1, 0];
const scratchV = new Vector3();
const scratchN = new Vector3();
const scratchC = new Color();

export class PropSink {
  private readonly positions: number[] = [];
  private readonly normals: number[] = [];
  private readonly colors: number[] = [];
  private readonly glows: number[] = [];
  private readonly owners: number[] = [];
  private owner = 0;
  private readonly motions: number[] = [];
  private readonly pivots: number[] = [];
  private readonly axes: number[] = [];
  private readonly index: number[] = [];
  private readonly world = new Matrix4();
  private readonly turn = new Quaternion();
  private rootMotion: TownMotion | null = null;
  private seed = 0;
  private parts = 0;

  get vertexCount(): number {
    return this.positions.length / 3;
  }

  get triangleCount(): number {
    return this.index.length / 3;
  }

  /**
   * Starts a prop at a world point, turned by `yaw`. `motion` (local space) moves the whole prop
   * (boats): parts without their own motion take it. `seed` drives the brightness jitter, `owner` = the
   * building it hangs on.
   */
  place(
    x: number,
    y: number,
    z: number,
    yaw: number,
    seed: number,
    motion?: TownMotion,
    owner = 0,
  ): void {
    this.owner = owner;
    this.turn.setFromEuler(new Euler(0, yaw, 0));
    this.world.compose(new Vector3(x, y, z), this.turn, new Vector3(1, 1, 1));
    this.rootMotion = motion ?? null;
    this.seed = Math.floor(seed * 1e6);
    this.parts = 0;
  }

  /** Adds a geometry in the prop's local space and disposes it. */
  add(geometry: BufferGeometry, paint: Paint, options: PartOptions = {}): void {
    const position = geometry.getAttribute('position');
    const normal = geometry.getAttribute('normal');
    const first = this.vertexCount;
    const { glow = 0, shade = 1, noAo = false } = options;
    const motion = options.motion ?? this.rootMotion;
    const jitter =
      shade * (1 + (hash01(this.seed, this.parts++, 77) * 2 - 1) * (glow === 0 ? PART_JITTER : 0));
    const pivot = scratchV
      .set(...(motion?.pivot ?? ORIGIN))
      .applyMatrix4(this.world)
      .clone();
    const axis = scratchV
      .set(...(motion?.axis ?? UP))
      .applyQuaternion(this.turn)
      .clone();
    const kind = TOWN_MOTION_KINDS[motion?.kind ?? 'none'];
    const amount = motion?.amount ?? 0;
    for (let i = 0; i < position.count; i++) {
      const x = position.getX(i);
      const y = position.getY(i);
      const z = position.getZ(i);
      scratchV.set(x, y, z).applyMatrix4(this.world);
      this.positions.push(scratchV.x, scratchV.y, scratchV.z);
      scratchN.set(normal.getX(i), normal.getY(i), normal.getZ(i)).applyQuaternion(this.turn);
      this.normals.push(scratchN.x, scratchN.y, scratchN.z);
      const ao = noAo
        ? 1
        : AO_FLOOR + (1 - AO_FLOOR) * Math.min(Math.max(y, 0) / AO_HEIGHT_M, 1) ** 0.7;
      const hex =
        typeof paint === 'number'
          ? paint
          : typeof paint === 'function'
            ? paint(x, y, z)
            : (paint[i] ?? 0xffffff);
      scratchC.set(hex).multiplyScalar(jitter * ao);
      this.colors.push(scratchC.r, scratchC.g, scratchC.b);
      this.glows.push(glow);
      this.owners.push(this.owner);
      this.motions.push(
        kind,
        motion?.phase ?? 0,
        typeof amount === 'number' ? amount : amount(x, y, z),
        motion?.speed ?? 1,
      );
      this.pivots.push(pivot.x, pivot.y, pivot.z);
      this.axes.push(axis.x, axis.y, axis.z);
    }
    const index = geometry.getIndex();
    if (index) for (let i = 0; i < index.count; i++) this.index.push(first + index.getX(i));
    else for (let i = 0; i < position.count; i++) this.index.push(first + i);
    geometry.dispose();
  }

  // --- primitives (centre at x, y, z) ---------------------------------------------------------------

  box(w: number, h: number, d: number, at: Point, paint: Paint, options: PartOptions = {}): void {
    this.add(placed(new BoxGeometry(w, h, d), at, options.rot), paint, options);
  }

  /** Cylinder or cone along y (`open` = no caps: posts, bands). */
  cyl(
    top: number,
    bottom: number,
    h: number,
    at: Point,
    paint: Paint,
    options: PartOptions & { segments?: number; open?: boolean } = {},
  ): void {
    const geometry = new CylinderGeometry(
      top,
      bottom,
      h,
      options.segments ?? 6,
      1,
      options.open ?? false,
    );
    this.add(placed(geometry, at, options.rot), paint, options);
  }

  /** A straight bar between two points (`sides` 4 = square timber, 3 = rope). */
  bar(
    a: Point,
    b: Point,
    radius: number,
    paint: Paint,
    options: PartOptions = {},
    sides = 4,
  ): void {
    const from = new Vector3(...a);
    const to = new Vector3(...b);
    const length = from.distanceTo(to);
    if (length < 1e-4) return;
    const geometry = new CylinderGeometry(radius, radius, length, sides, 1, sides < 4);
    if (sides === 4) geometry.rotateY(Math.PI / 4);
    const dir = to.clone().sub(from).normalize();
    geometry.applyMatrix4(
      new Matrix4().compose(
        from.add(to).multiplyScalar(0.5),
        new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), dir),
        new Vector3(1, 1, 1),
      ),
    );
    this.add(geometry, paint, options);
  }

  /**
   * A soft lump (fruit, sacks, leaves) with smooth normals, scaled per axis: an icosahedron, or with
   * `detail` −1 an octahedron (8 triangles: things there are hundreds of).
   */
  blob(
    size: Point,
    at: Point,
    paint: Paint,
    options: PartOptions & { detail?: number; lumpy?: number } = {},
  ): void {
    const { directions, index } = ballTemplate(options.detail ?? 0);
    const lumpy = options.lumpy ?? 0;
    const positions = new Float32Array(directions);
    if (lumpy > 0) {
      const salt = Math.round(at[0] * 100) + Math.round(at[2] * 90) * 7;
      for (let i = 0; i < positions.length; i += 3) {
        const k = 1 + (hash01(i, salt, 5) * 2 - 1) * lumpy;
        for (let c = 0; c < 3; c++) positions[i + c] = (positions[i + c] as number) * k;
      }
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(positions, 3));
    geometry.setAttribute('normal', new BufferAttribute(new Float32Array(directions), 3));
    geometry.setIndex(index);
    geometry.applyMatrix4(new Matrix4().makeScale(...size));
    this.add(placed(geometry, at, options.rot), paint, options);
  }

  /** Body of revolution: `profile` = [radius, height] from bottom to top. */
  lathe(
    profile: ReadonlyArray<readonly [r: number, y: number]>,
    at: Point,
    paint: Paint,
    options: PartOptions & { segments?: number } = {},
  ): void {
    const geometry = new LatheGeometry(
      profile.map(([r, y]) => new Vector2(r, y)),
      options.segments ?? 8,
    );
    this.add(placed(geometry, at, options.rot), paint, options);
  }

  /** A closed polygon in the xy plane extruded along z by ± half `depth` (signs, anchors). */
  plate(
    outline: ReadonlyArray<readonly [x: number, y: number]>,
    depth: number,
    at: Point,
    paint: Paint,
    options: PartOptions = {},
  ): void {
    this.add(placed(plateGeometry(outline, depth), at, options.rot), paint, options);
  }

  /**
   * A grid patch from a point function over (u, v) in 0–1 (cloth, hulls, sails). Cells do not share
   * corners, so `paint` (at the cell centre) keeps stripes crisp; the normals are smooth.
   */
  patch(
    columns: number,
    rows: number,
    point: (u: number, v: number) => Point,
    paint: (u: number, v: number) => number,
    options: PartOptions = {},
  ): void {
    const positions: number[] = [];
    const normals: number[] = [];
    const colors: number[] = [];
    const index: number[] = [];
    for (let c = 0; c < columns; c++) {
      for (let r = 0; r < rows; r++) {
        const base = positions.length / 3;
        const color = paint((c + 0.5) / columns, (r + 0.5) / rows);
        for (const v of [r / rows, (r + 1) / rows]) {
          for (const u of [c / columns, (c + 1) / columns]) {
            positions.push(...point(u, v));
            normals.push(...patchNormal(point, u, v));
            colors.push(color);
          }
        }
        index.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
      }
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
    geometry.setAttribute('normal', new Float32BufferAttribute(normals, 3));
    geometry.setIndex(index);
    this.add(geometry, colors, options);
  }

  /** The collected geometry (null = nothing was added). */
  build(): BufferGeometry | null {
    if (this.index.length === 0) return null;
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('normal', new Float32BufferAttribute(this.normals, 3));
    geometry.setAttribute('color', new Float32BufferAttribute(this.colors, 3));
    geometry.setAttribute(TOWN_GLOW_ATTRIBUTE, new Float32BufferAttribute(this.glows, 1));
    geometry.setAttribute(TOWN_OWNER_ATTRIBUTE, new Float32BufferAttribute(this.owners, 1));
    geometry.setAttribute('townMotion', new Float32BufferAttribute(this.motions, 4));
    geometry.setAttribute('townPivot', new Float32BufferAttribute(this.pivots, 3));
    geometry.setAttribute('townAxis', new Float32BufferAttribute(this.axes, 3));
    geometry.setIndex(new Uint32BufferAttribute(this.index, 1));
    return geometry;
  }
}

interface BallTemplate {
  /** Unit directions = positions = normals, every corner once. */
  readonly directions: readonly number[];
  readonly index: number[];
}
const balls = new Map<number, BallTemplate>();

/** Welded unit ball: icosahedron of `detail`, −1 = octahedron. */
function ballTemplate(detail: number): BallTemplate {
  const cached = balls.get(detail);
  if (cached) return cached;
  const source = detail < 0 ? new OctahedronGeometry(1, 0) : new IcosahedronGeometry(1, detail);
  const position = source.getAttribute('position');
  const ids = new Map<string, number>();
  const directions: number[] = [];
  const index: number[] = [];
  for (let i = 0; i < position.count; i++) {
    const v = [position.getX(i), position.getY(i), position.getZ(i)];
    const key = v.map((c) => Math.round(c * 1000)).join(',');
    let id = ids.get(key);
    if (id === undefined) {
      id = directions.length / 3;
      ids.set(key, id);
      directions.push(...v);
    }
    index.push(id);
  }
  source.dispose();
  const template = { directions, index };
  balls.set(detail, template);
  return template;
}

function placed(geometry: BufferGeometry, at: Point, rot?: Point): BufferGeometry {
  if (rot) geometry.applyMatrix4(new Matrix4().makeRotationFromEuler(new Euler(...rot)));
  return geometry.translate(...at);
}

/** Normal of a point function by finite differences (up where it degenerates). */
function patchNormal(point: (u: number, v: number) => Point, u: number, v: number): Point {
  const e = 0.02;
  const du = new Vector3(...point(Math.min(u + e, 1), v)).sub(
    scratchV.set(...point(Math.max(u - e, 0), v)),
  );
  const dv = new Vector3(...point(u, Math.min(v + e, 1))).sub(
    scratchV.set(...point(u, Math.max(v - e, 0))),
  );
  du.cross(dv);
  return du.lengthSq() > 1e-12 ? du.normalize().toArray() : [0, 1, 0];
}

/** Triangulated prism of a simple outline (star-shaped about its centroid), flat normals. */
export function plateGeometry(
  outline: ReadonlyArray<readonly [x: number, y: number]>,
  depth: number,
): BufferGeometry {
  const n = outline.length;
  const cx = outline.reduce((sum, p) => sum + p[0], 0) / n;
  const cy = outline.reduce((sum, p) => sum + p[1], 0) / n;
  // Counter-clockwise outlines give outward sides.
  const area = outline.reduce((sum, p, i) => {
    const q = outline[(i + 1) % n]!;
    return sum + p[0] * q[1] - q[0] * p[1];
  }, 0);
  const ring = area >= 0 ? outline : [...outline].reverse();
  const h = depth / 2;
  const positions: number[] = [];
  for (let i = 0; i < n; i++) {
    const p = ring[i]!;
    const q = ring[(i + 1) % n]!;
    positions.push(cx, cy, h, p[0], p[1], h, q[0], q[1], h);
    positions.push(cx, cy, -h, q[0], q[1], -h, p[0], p[1], -h);
    positions.push(p[0], p[1], h, p[0], p[1], -h, q[0], q[1], -h);
    positions.push(p[0], p[1], h, q[0], q[1], -h, q[0], q[1], h);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  return geometry;
}
