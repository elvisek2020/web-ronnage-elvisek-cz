/**
 * M6.2 vegetation sector merging (docs/milestones/M6.2.md §10.6, §10.7): all plants of one 128 m
 * sector band become ONE indexed, vertex-coloured mesh (one draw call per sector), each vertex
 * tagged with its plant's anchor for the wind and the near-set hiding (`wind.ts`). Reads any
 * source attribute layout (quantised GLB positions and normals, float or normalised colours) via
 * the attribute getters. Pure (tested).
 */
import {
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  Matrix3,
  Uint32BufferAttribute,
  Uint8BufferAttribute,
  Vector3,
  type Matrix4,
} from 'three';
import { WIND_ANCHOR_ATTRIBUTE } from './wind';

/** One plant (or one part of a plant) to merge. */
export interface MergeEntry {
  readonly geometry: BufferGeometry;
  /** Geometry → world. */
  readonly matrix: Matrix4;
  /** Brightness factor multiplied into the vertex colours. */
  readonly shade: number;
  /** Colour multiplied into the vertex colours (the material colour; linear), null = white. */
  readonly color: Color | null;
  /** Plant anchor (world) and sway scale (0 = still). */
  readonly anchor: readonly [number, number, number];
  readonly wind: number;
}

const toByte = (value: number) => Math.round(Math.min(Math.max(value, 0), 1) * 255);

/** Merged geometry of the entries (null when empty). */
export function mergeSector(entries: readonly MergeEntry[]): BufferGeometry | null {
  let vertexCount = 0;
  let indexCount = 0;
  for (const entry of entries) {
    const count = entry.geometry.getAttribute('position').count;
    vertexCount += count;
    indexCount += entry.geometry.index ? entry.geometry.index.count : count;
  }
  if (vertexCount === 0) return null;
  const positions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);
  const colors = new Uint8Array(vertexCount * 4);
  const anchors = new Float32Array(vertexCount * 4);
  const index = new Uint32Array(indexCount);
  const v = new Vector3();
  const normalMatrix = new Matrix3();
  const fallback = new Color(1, 1, 1);
  let base = 0;
  let k = 0;
  for (const entry of entries) {
    const geometry = entry.geometry;
    const position = geometry.getAttribute('position');
    const normal = geometry.getAttribute('normal');
    const color = geometry.getAttribute('color');
    const count = position.count;
    normalMatrix.getNormalMatrix(entry.matrix);
    const tint = entry.color ?? fallback;
    for (let i = 0; i < count; i++) {
      const o = base + i;
      v.fromBufferAttribute(position, i).applyMatrix4(entry.matrix);
      positions[o * 3] = v.x;
      positions[o * 3 + 1] = v.y;
      positions[o * 3 + 2] = v.z;
      if (normal) {
        v.fromBufferAttribute(normal, i).applyMatrix3(normalMatrix).normalize();
      } else {
        v.set(0, 1, 0);
      }
      normals[o * 3] = v.x;
      normals[o * 3 + 1] = v.y;
      normals[o * 3 + 2] = v.z;
      const r = (color ? color.getX(i) : 1) * tint.r;
      const g = (color ? color.getY(i) : 1) * tint.g;
      const b = (color ? color.getZ(i) : 1) * tint.b;
      colors[o * 4] = toByte(r * entry.shade);
      colors[o * 4 + 1] = toByte(g * entry.shade);
      colors[o * 4 + 2] = toByte(b * entry.shade);
      colors[o * 4 + 3] = 255;
      anchors[o * 4] = entry.anchor[0];
      anchors[o * 4 + 1] = entry.anchor[1];
      anchors[o * 4 + 2] = entry.anchor[2];
      anchors[o * 4 + 3] = entry.wind;
    }
    if (geometry.index) {
      const source = geometry.index;
      for (let i = 0; i < source.count; i++) index[k++] = base + source.getX(i);
    } else {
      for (let i = 0; i < count; i++) index[k++] = base + i;
    }
    base += count;
  }
  const merged = new BufferGeometry();
  merged.setAttribute('position', new Float32BufferAttribute(positions, 3));
  merged.setAttribute('normal', new Float32BufferAttribute(normals, 3));
  merged.setAttribute('color', new Uint8BufferAttribute(colors, 4, true));
  merged.setAttribute(WIND_ANCHOR_ATTRIBUTE, new Float32BufferAttribute(anchors, 4));
  merged.setIndex(new Uint32BufferAttribute(index, 1));
  merged.computeBoundingSphere();
  merged.computeBoundingBox();
  return merged;
}
