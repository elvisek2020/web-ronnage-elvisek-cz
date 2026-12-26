/**
 * R2.2: the scarf over the mouth of the Popeláři, one small mesh on the bone of the head. Whoever is beaten tears it off: it flies a little
 * aside, turns and lies there until the body of the server is gone.
 */
import {
  BufferGeometry,
  Color,
  DoubleSide,
  Float32BufferAttribute,
  type Group,
  Mesh,
  MeshLambertMaterial,
  type Object3D,
} from 'three';
import { dyed } from './garments';
import { patchShadeFill } from './shade-fill';

export const SCARF_BONE = 'Head';

const COLS = 20;
const ROWS = 5;
const TAU = Math.PI * 2;
/** Of the procedural figure of `low`: its head is a ball of 27 cm. */
const LOW = { y: 1.47, scale: 2.75 } as const;
/** How it falls: up and aside (m/s), then down. It is cloth, no stone. */
const FALL = { up: 1.6, aside: 1.1, gravity: 6.5 } as const;
const LIES_Y = 0.09;

/** Half axes of the head at the height of the mouth, in metres from the bone (measured on both bodies). */
const reach = (angle: number, low: number) => {
  const front = Math.cos(angle);
  const depth = front > 0 ? 0.134 - 0.012 * low : 0.122 - 0.018 * low;
  return Math.hypot(Math.sin(angle) * (0.09 + 0.004 * low), front * depth);
};

/** A band round the head, higher over the nose, with a corner in front and two ends at the nape. */
function buildGeometry(): BufferGeometry {
  const positions: number[] = [];
  const colors: number[] = [];
  const index: number[] = [];
  const add = (x: number, y: number, z: number, light: number) => {
    positions.push(x, y, z);
    colors.push(light, light, light);
    return positions.length / 3 - 1;
  };
  for (let row = 0; row < ROWS; row += 1) {
    const low = row / (ROWS - 1);
    for (let col = 0; col < COLS; col += 1) {
      const angle = (col / COLS) * TAU;
      const front = Math.cos(angle);
      const top = 0.036 + 0.026 * Math.max(front, 0) ** 2;
      const bottom = -0.055 - 0.05 * Math.max(front, 0) ** 6;
      const fold = Math.sin(low * 9 + Math.abs(Math.sin(angle)) * 5);
      const r = reach(angle, low) + 0.004 * fold;
      const y = top + (bottom - top) * low;
      add(Math.sin(angle) * r, y, Math.cos(angle) * r, 0.86 + 0.14 * fold - 0.12 * low);
    }
  }
  for (let row = 0; row < ROWS - 1; row += 1) {
    for (let col = 0; col < COLS; col += 1) {
      const [a, b] = [row * COLS + col, row * COLS + ((col + 1) % COLS)];
      index.push(a, a + COLS, b, b, a + COLS, b + COLS);
    }
  }
  for (const side of [-1, 1]) {
    const [knot, end] = [side * 0.012, side * 0.05];
    const corners = [
      add(knot, 0.02, -0.122, 0.8),
      add(knot + side * 0.035, 0.012, -0.124, 0.95),
      add(end, -0.13 - side * 0.02, -0.16, 0.9),
      add(end + side * 0.04, -0.11 - side * 0.02, -0.158, 1),
    ] as const;
    index.push(corners[0], corners[2], corners[1], corners[1], corners[2], corners[3]);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

/** Shared by all, never disposed of. */
let geometry: BufferGeometry | null = null;

export class Scarf {
  private readonly mesh: Mesh<BufferGeometry, MeshLambertMaterial>;
  /** Off the head since then; null = worn. */
  private torn: { readonly atMs: number; readonly fromY: number } | null = null;
  private scale = 1;

  constructor(color: string) {
    geometry ??= buildGeometry();
    const material = new MeshLambertMaterial({
      color: dyed(color).lerp(new Color(color), 0.4),
      vertexColors: true,
      side: DoubleSide,
    });
    patchShadeFill(material);
    this.mesh = new Mesh(geometry, material);
    this.mesh.name = 'scarf';
  }

  /** On a head: `procedural` = on the figure of `low`. */
  wear(carrier: Object3D, procedural: boolean): void {
    this.torn = null;
    this.scale = procedural ? LOW.scale : 1;
    this.mesh.scale.setScalar(this.scale);
    this.mesh.rotation.set(0, 0, 0);
    this.mesh.position.set(0, procedural ? LOW.y : 0, 0);
    this.mesh.material.opacity = 1;
    this.mesh.visible = true;
    carrier.add(this.mesh);
  }

  get worn(): boolean {
    return this.torn === null;
  }

  /** Off with it: from now on it belongs to `ground`, which stands at the feet and faces like the figure. */
  tear(ground: Group, headY: number, nowMs: number): void {
    this.torn = { atMs: nowMs, fromY: headY };
    this.mesh.material.transparent = true;
    ground.add(this.mesh);
    this.fall(nowMs, Infinity, 1);
  }

  /** Every frame after `tear`: it lies there until `liesS`, `fadeS` of it going out. */
  fall(nowMs: number, liesS: number, fadeS: number): void {
    if (!this.torn) return;
    const { atMs, fromY } = this.torn;
    const s = Math.max((nowMs - atMs) / 1000, 0);
    // When it touches the ground: the root of the parabola.
    const down = fromY - LIES_Y;
    const landS = (FALL.up + Math.sqrt(FALL.up ** 2 + 2 * FALL.gravity * down)) / FALL.gravity;
    const t = Math.min(s, landS);
    const share = t / landS;
    this.mesh.position.set(
      -FALL.aside * t,
      fromY + FALL.up * t - (FALL.gravity * t * t) / 2,
      0.25 * t,
    );
    // Half a turn, so that what is flattened below ends up level.
    this.mesh.rotation.set(-1.35 * share, Math.PI * share * (2 - share), 0.5 * share);
    // It lies flat, not like a ring.
    const flat = Math.max((share - 0.7) / 0.3, 0);
    // The one of the plain figure is as big as its head; on the ground it is a scarf again.
    const size = this.scale + (1 - this.scale) * share;
    this.mesh.scale.set(
      size * (1 + 0.6 * flat),
      size * (1 + 0.35 * flat),
      size * (1 - 0.66 * flat),
    );
    this.mesh.material.opacity = Math.min(Math.max((liesS - s) / fadeS, 0), 1);
    this.mesh.visible = this.mesh.material.opacity > 0;
  }

  hide(): void {
    this.mesh.visible = false;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.material.dispose();
  }
}
