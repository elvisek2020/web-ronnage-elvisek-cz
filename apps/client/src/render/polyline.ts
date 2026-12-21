/** Arc-length parametrised 2D polyline on the ground (x, z) for walking along server paths. */

export interface GroundPoint {
  x: number;
  z: number;
}

export interface Projection {
  /** Arc length of the nearest point. */
  s: number;
  /** Distance from the query point to the polyline. */
  distance: number;
}

export class Polyline {
  readonly points: readonly GroundPoint[];
  /** `cumulative[i]` = arc length at `points[i]`. */
  private readonly cumulative: number[];

  /** Needs at least one point. */
  constructor(points: readonly GroundPoint[]) {
    if (points.length === 0) throw new RangeError('polyline needs at least one point');
    this.points = points.map(({ x, z }) => ({ x, z }));
    this.cumulative = [0];
    for (let i = 1; i < this.points.length; i++) {
      const a = this.points[i - 1] as GroundPoint;
      const b = this.points[i] as GroundPoint;
      this.cumulative.push((this.cumulative[i - 1] as number) + Math.sqrt(dist2(a, b)));
    }
  }

  /** `[x0, z0, x1, z1, ...]` (the wire format of `PathMessage.points`); null if malformed. */
  static fromFlat(flat: readonly number[]): Polyline | null {
    if (flat.length < 2 || flat.length % 2 !== 0) return null;
    const points: GroundPoint[] = [];
    for (let i = 0; i < flat.length; i += 2) {
      const x = flat[i] as number;
      const z = flat[i + 1] as number;
      if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
      points.push({ x, z });
    }
    return new Polyline(points);
  }

  get length(): number {
    return this.cumulative.at(-1) as number;
  }

  get end(): GroundPoint {
    return this.points.at(-1) as GroundPoint;
  }

  /** Index of the segment containing arc length `s` (clamped to the polyline). */
  private segmentAt(s: number): number {
    const last = this.points.length - 2;
    for (let i = 0; i <= last; i++) {
      if (s <= (this.cumulative[i + 1] as number)) return i;
    }
    return Math.max(last, 0);
  }

  /** Point at arc length `s` (clamped to [0, length]). */
  pointAt(s: number, out: GroundPoint = { x: 0, z: 0 }): GroundPoint {
    if (this.points.length === 1 || s <= 0) return copy(this.points[0] as GroundPoint, out);
    if (s >= this.length) return copy(this.end, out);
    const i = this.segmentAt(s);
    const a = this.points[i] as GroundPoint;
    const b = this.points[i + 1] as GroundPoint;
    const len = (this.cumulative[i + 1] as number) - (this.cumulative[i] as number);
    const t = len > 0 ? (s - (this.cumulative[i] as number)) / len : 0;
    out.x = a.x + (b.x - a.x) * t;
    out.z = a.z + (b.z - a.z) * t;
    return out;
  }

  /**
   * Heading (three.js convention `atan2(dx, dz)`) of the walking direction at arc length `s`;
   * null on a polyline without length.
   */
  headingAt(s: number): number | null {
    if (this.length <= 0) return null;
    let i = this.segmentAt(Math.min(Math.max(s, 0), this.length));
    // Skip zero-length segments forward (duplicate points).
    while (i < this.points.length - 2 && this.segmentLength(i) <= 0) i++;
    const a = this.points[i] as GroundPoint;
    const b = this.points[i + 1] as GroundPoint;
    if (this.segmentLength(i) <= 0) return null;
    return Math.atan2(b.x - a.x, b.z - a.z);
  }

  /**
   * Nearest point of the polyline to (x, z) among arc lengths `<= maxS` (ties: the smaller
   * arc length, so a path that doubles back is entered at its first pass).
   */
  project(x: number, z: number, maxS = Number.POSITIVE_INFINITY): Projection {
    const first = this.points[0] as GroundPoint;
    let best: Projection = { s: 0, distance: Math.sqrt(dist2(first, { x, z })) };
    for (let i = 0; i < this.points.length - 1; i++) {
      const start = this.cumulative[i] as number;
      if (start > maxS) break;
      const a = this.points[i] as GroundPoint;
      const b = this.points[i + 1] as GroundPoint;
      const len = this.segmentLength(i);
      if (len <= 0) continue;
      let t = ((x - a.x) * (b.x - a.x) + (z - a.z) * (b.z - a.z)) / (len * len);
      t = Math.min(Math.max(t, 0), 1, (maxS - start) / len);
      const px = a.x + (b.x - a.x) * t;
      const pz = a.z + (b.z - a.z) * t;
      const distance = Math.sqrt((x - px) * (x - px) + (z - pz) * (z - pz));
      if (distance < best.distance - 1e-9) best = { s: start + t * len, distance };
    }
    return best;
  }

  private segmentLength(i: number): number {
    return (this.cumulative[i + 1] as number) - (this.cumulative[i] as number);
  }
}

function dist2(a: GroundPoint, b: GroundPoint): number {
  return (a.x - b.x) * (a.x - b.x) + (a.z - b.z) * (a.z - b.z);
}

function copy(from: GroundPoint, out: GroundPoint): GroundPoint {
  out.x = from.x;
  out.z = from.z;
  return out;
}
