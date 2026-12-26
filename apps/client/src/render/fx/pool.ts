/**
 * Places for the instances of one kind (motes, marks, ribbons): one buffer made once, written when something begins and moved by
 * the shader from then on. A place is free again when its time is over; when all are taken the one that ends first gives way.
 */
import {
  InstancedBufferGeometry,
  InstancedInterleavedBuffer,
  InterleavedBufferAttribute,
  Mesh,
  type BufferGeometry,
  type ShaderMaterial,
} from 'three';
import { drawOnceCovered } from '../warm-draw';

export class FxPool {
  readonly mesh: Mesh;
  private readonly data: Float32Array;
  private readonly buffer: InstancedInterleavedBuffer;
  private readonly geometry = new InstancedBufferGeometry();
  /** When the place is free again (s); 0 = free. */
  private readonly ends: Float64Array;
  /** Places in use lie below this. */
  private used = 0;
  private next = 0;
  private nowS = 0;
  /** Floats written since the card got them last. */
  private dirtyFrom = Infinity;
  private dirtyTo = 0;
  /** The one range of the buffer, always the same object. */
  private readonly range = { start: 0, count: 0 };

  constructor(
    readonly capacity: number,
    /** vec4 attributes of one instance: `i0`, `i1`, … */
    private readonly vectors: number,
    shape: BufferGeometry,
    material: ShaderMaterial,
    renderOrder: number,
  ) {
    const stride = vectors * 4;
    this.data = new Float32Array(capacity * stride);
    this.ends = new Float64Array(capacity);
    this.buffer = new InstancedInterleavedBuffer(this.data, stride, 1);
    this.buffer.onUpload(() => {
      this.dirtyFrom = Infinity;
      this.dirtyTo = 0;
    });
    this.geometry.index = shape.index;
    this.geometry.setAttribute('position', shape.getAttribute('position'));
    for (let i = 0; i < vectors; i += 1) {
      this.geometry.setAttribute(`i${i}`, new InterleavedBufferAttribute(this.buffer, 4, i * 4));
    }
    this.geometry.instanceCount = 0;
    this.mesh = new Mesh(this.geometry, material);
    this.mesh.name = material.name;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = renderOrder;
    this.mesh.visible = false;
    drawOnceCovered(this.mesh);
  }

  /** Something is drawn (or will be, its time has not come yet). */
  get busy(): boolean {
    return this.used > 0;
  }

  /** Places taken at the last `take` or `update` (tests, debug). */
  get count(): number {
    let count = 0;
    for (let i = 0; i < this.used; i += 1) if (this.ends[i]! > this.nowS) count += 1;
    return count;
  }

  /** A place until `endS`; its numbers are written with `set`. */
  take(nowS: number, endS: number): number {
    this.nowS = nowS;
    let place = -1;
    let soonest = Infinity;
    for (let i = 0; i < this.capacity; i += 1) {
      const at = (this.next + i) % this.capacity;
      const end = this.ends[at]!;
      if (end <= nowS) {
        place = at;
        break;
      }
      if (end < soonest) {
        soonest = end;
        place = at;
      }
    }
    this.next = (place + 1) % this.capacity;
    this.ends[place] = endS;
    this.used = Math.max(this.used, place + 1);
    return place;
  }

  set(place: number, vector: number, x: number, y: number, z: number, w: number): void {
    const at = (place * this.vectors + vector) * 4;
    this.data[at] = x;
    this.data[at + 1] = y;
    this.data[at + 2] = z;
    this.data[at + 3] = w;
    this.dirtyFrom = Math.min(this.dirtyFrom, at);
    this.dirtyTo = Math.max(this.dirtyTo, at + 4);
  }

  get(place: number, vector: number, part: number): number {
    return this.data[(place * this.vectors + vector) * 4 + part]!;
  }

  /** The place of something that lasts ends now at `endS`. */
  end(place: number, endS: number): void {
    this.ends[place] = endS;
  }

  /** Once a frame. When nothing is left the mesh costs nothing and the next one begins at the first place again. */
  update(nowS: number): void {
    this.nowS = nowS;
    if (this.used === 0) return;
    while (this.used > 0 && this.ends[this.used - 1]! <= nowS) {
      this.used -= 1;
      this.ends[this.used] = 0;
    }
    if (this.used === 0) this.next = 0;
    this.mesh.visible = this.used > 0;
    this.geometry.instanceCount = this.used;
    if (this.dirtyTo > 0) {
      this.range.start = this.dirtyFrom;
      this.range.count = this.dirtyTo - this.dirtyFrom;
      this.buffer.updateRanges.length = 0;
      this.buffer.updateRanges.push(this.range);
      this.buffer.needsUpdate = true;
    }
  }

  clear(): void {
    this.ends.fill(0);
    this.used = 0;
    this.next = 0;
    this.geometry.instanceCount = 0;
    this.mesh.visible = false;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.geometry.dispose();
    (this.mesh.material as ShaderMaterial).dispose();
  }
}
