/**
 * P5 (docs/milestones/T2.md §3.5): „Stopa v písku“. The Bdělí dragged the load of the boat away: a track as wide as a door from where it lay to where they are, so „Jdi po stopě“
 * is something one can do. It lies on the sand and the sheet of the sea lies over it: the water washes it away by itself. One mesh, one draw call, the same on `low`.
 */
import { BufferAttribute, BufferGeometry, Color, Mesh, MeshBasicMaterial } from 'three';
import type { StepNow } from '../../events/step-now';

interface Ground {
  readonly x: number;
  readonly z: number;
}
export interface Track {
  readonly key: string;
  readonly from: Ground;
  readonly to: Ground;
}

/** Across the track (m) and how dark it is there: two furrows of the runners, smoothed sand between them. */
const PROFILE = [
  [-1.15, 0],
  [-0.85, 0.62],
  [-0.55, 0.28],
  [0, 0.2],
  [0.55, 0.28],
  [0.85, 0.62],
  [1.15, 0],
] as const;
const STEP_M = 1;
/** Nobody drags in a straight line (m to the side at most). */
const BEND_M = 5;
const OVER_M = 0.035;
const COLOR = '#2b2118';
/** It begins and ends softly (m). */
const ENDS_M = 3;
/** Under the sheet of the sea (`render/tide/layer.ts`). */
const ORDER = 1.5;
const FADE_S = 2;

/** The track of a step of an event: a hunt the sea ends leads from the place that was held before it. Pure. */
export function trackOf(now: StepNow | null): Track | null {
  if (!now?.open || now.step.kind !== 'hunt' || !now.step.until) return null;
  const from = now.chain.steps.find(({ kind, until }) => kind === 'defend' && until)?.place;
  return from ? { key: `${now.chain.id}:${now.step.id}`, from, to: now.step.place } : null;
}

/** Its middle line, one point a metre. Pure. */
export function trackLine({ from, to }: Pick<Track, 'from' | 'to'>): Ground[] {
  const [dx, dz] = [to.x - from.x, to.z - from.z];
  const metres = Math.max(Math.hypot(dx, dz), 0.01);
  const count = Math.max(Math.round(metres / STEP_M), 2);
  return Array.from({ length: count + 1 }, (_, i) => {
    const u = i / count;
    const aside = BEND_M * Math.sin(u * Math.PI * 3) * Math.sin(u * Math.PI);
    return {
      x: from.x + dx * u - (dz / metres) * aside,
      z: from.z + dz * u + (dx / metres) * aside,
    };
  });
}

function geometryOf(
  line: readonly Ground[],
  heightAt: (x: number, z: number) => number,
): BufferGeometry {
  const across = PROFILE.length;
  const position = new Float32Array(line.length * across * 3);
  const color = new Float32Array(line.length * across * 4);
  const index: number[] = [];
  const dark = new Color(COLOR);
  line.forEach(({ x, z }, i) => {
    const [a, b] = [line[Math.max(i - 1, 0)]!, line[Math.min(i + 1, line.length - 1)]!];
    const long = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    const [sx, sz] = [-(b.z - a.z) / long, (b.x - a.x) / long];
    const ends = Math.min(1, (i * STEP_M) / ENDS_M, ((line.length - 1 - i) * STEP_M) / ENDS_M);
    const uneven = 0.86 + 0.14 * Math.sin(i * 1.7) * Math.sin(i * 0.61);
    PROFILE.forEach(([aside, deep], j) => {
      const n = i * across + j;
      const [px, pz] = [x + sx * aside, z + sz * aside];
      position.set([px, heightAt(px, pz) + OVER_M, pz], n * 3);
      color.set([dark.r, dark.g, dark.b, deep * ends * uneven], n * 4);
      if (i === 0 || j === 0) return;
      index.push(n - across - 1, n - 1, n - across, n - across, n - 1, n);
    });
  });
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(position, 3));
  geometry.setAttribute('color', new BufferAttribute(color, 4));
  geometry.setIndex(index);
  geometry.computeBoundingSphere();
  return geometry;
}

export class DragTrack {
  readonly mesh: Mesh<BufferGeometry, MeshBasicMaterial>;
  private track: Track | null = null;
  private placed = false;

  constructor() {
    const material = new MeshBasicMaterial({
      name: 'drag_track',
      vertexColors: true,
      opacity: 0,
      transparent: true,
      depthWrite: false,
      side: 2,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
    this.mesh = new Mesh(new BufferGeometry(), material);
    this.mesh.name = 'event-track';
    this.mesh.renderOrder = ORDER;
    this.mesh.visible = false;
  }

  /** `now` = it was there before the character came. */
  set(track: Track | null, now: boolean): void {
    if (track && track.key !== this.track?.key) this.placed = false;
    // The old one stays in its place while it fades.
    this.track = track;
    if (now) this.mesh.material.opacity = track ? 1 : 0;
  }

  ground(): void {
    this.placed = false;
  }

  update(dtS: number, heightAt: (x: number, z: number) => number): void {
    const { material } = this.mesh;
    const goal = this.track ? 1 : 0;
    const step = dtS / FADE_S;
    material.opacity += Math.min(Math.max(goal - material.opacity, -step), step);
    this.mesh.visible = material.opacity > 0.01;
    if (!this.track || this.placed) return;
    this.placed = true;
    this.mesh.geometry.dispose();
    this.mesh.geometry = geometryOf(trackLine(this.track), heightAt);
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.mesh.removeFromParent();
  }
}
