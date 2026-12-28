/** H1 (docs/modules/client-castle-life.md): what the things of the castle are written with: coloured pieces with a light of their own, all in one geometry. */
import {
  BufferGeometry,
  Color,
  CylinderGeometry,
  Euler,
  Float32BufferAttribute,
  LatheGeometry,
  Matrix4,
  Quaternion,
  Vector2,
  Vector3,
} from 'three';

/** What fires and windows of a room give to the things in it, where neither sun nor sky comes (GLSL). */
export const HEARTH_LIGHT = 'vec3( 0.34, 0.235, 0.15 )';

export type Three = readonly [x: number, y: number, z: number];

export interface PieceLook {
  readonly at?: Three;
  /** Radians round x, y, z. */
  readonly turn?: Three;
  readonly scale?: Three | number;
  /** Own light, 1 = as bright as its colour in full daylight. */
  readonly glow?: number;
  /** Uneven brightness of the faces (weathered). */
  readonly grain?: number;
}

export const matrixOf = ({
  at = [0, 0, 0],
  turn = [0, 0, 0],
  scale = 1,
}: Pick<PieceLook, 'at' | 'turn' | 'scale'>): Matrix4 =>
  new Matrix4().compose(
    new Vector3(...at),
    new Quaternion().setFromEuler(new Euler(...turn)),
    typeof scale === 'number' ? new Vector3(scale, scale, scale) : new Vector3(...scale),
  );

const jitter = (n: number): number => {
  const value = Math.sin(n * 127.1) * 43758.5453;
  return value - Math.floor(value) - 0.5;
};

/** Collects pieces; `frame` = where the thing they belong to stands now. */
export class Pieces {
  readonly position: number[] = [];
  readonly normal: number[] = [];
  readonly color: number[] = [];
  readonly glow: number[] = [];
  private frames: Matrix4[] = [new Matrix4()];

  get count(): number {
    return this.position.length / 3;
  }

  /** Everything `write` adds stands in this frame, on top of the ones around it. */
  within(place: Pick<PieceLook, 'at' | 'turn' | 'scale'>, write: () => void): void {
    this.frames.push(this.frames.at(-1)!.clone().multiply(matrixOf(place)));
    write();
    this.frames.pop();
  }

  add(geometry: BufferGeometry, color: string, look: PieceLook = {}): void {
    const { glow = 0, grain = 0 } = look;
    const matrix = this.frames.at(-1)!.clone().multiply(matrixOf(look));
    const flat = geometry.index ? geometry.toNonIndexed() : geometry;
    const [at, out] = [flat.getAttribute('position'), flat.getAttribute('normal')];
    const [point, tone, own] = [new Vector3(), new Color(), new Color(color)];
    for (let i = 0; i < at.count; i += 1) {
      point.fromBufferAttribute(at, i).applyMatrix4(matrix);
      this.position.push(point.x, point.y, point.z);
      point.fromBufferAttribute(out, i).transformDirection(matrix);
      this.normal.push(point.x, point.y, point.z);
      tone.copy(own);
      if (grain > 0) tone.multiplyScalar(1 + 2 * grain * jitter(this.count + Math.floor(i / 3)));
      this.color.push(tone.r, tone.g, tone.b);
      this.glow.push(glow);
    }
    if (flat !== geometry) flat.dispose();
    geometry.dispose();
  }

  /** With the attributes of `questObjectMaterial`. */
  build(): BufferGeometry {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(this.position, 3));
    geometry.setAttribute('normal', new Float32BufferAttribute(this.normal, 3));
    geometry.setAttribute('color', new Float32BufferAttribute(this.color, 3));
    geometry.setAttribute('questGlow', new Float32BufferAttribute(this.glow, 1));
    geometry.setAttribute(
      'questMove',
      new Float32BufferAttribute(new Float32Array(2 * this.count), 2),
    );
    geometry.computeBoundingSphere();
    return geometry;
  }
}

export const lathe = (profile: readonly (readonly [r: number, y: number])[], sides: number) =>
  new LatheGeometry(
    profile.map(([r, y]) => new Vector2(r, y)),
    sides,
  );
/** Upright, its middle in the middle. */
export const rod = (top: number, bottom: number, high: number, sides = 8) =>
  new CylinderGeometry(top, bottom, high, sides, 1);
