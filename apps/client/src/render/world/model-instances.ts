/**
 * Drawing many copies of a loaded GLB template with instancing (M4.3 §7.8): every mesh of the
 * template becomes one `InstancedMesh` sharing the template's geometry and material (the
 * registry owns both; never dispose them here), with instance matrix = placement × the mesh's
 * transform inside the template.
 */
import type { Color } from 'three';
import {
  Box3,
  InstancedMesh,
  Matrix4,
  Mesh,
  type BufferGeometry,
  type Material,
  type Object3D,
} from 'three';

/** One mesh of a template with its transform relative to the template root. */
export interface TemplatePart {
  readonly geometry: BufferGeometry;
  readonly material: Material | Material[];
  readonly matrix: Matrix4;
}

/** Meshes of a template (skinned meshes included as static geometry), root-relative transforms. */
export function templateParts(root: Object3D): TemplatePart[] {
  root.updateMatrixWorld(true);
  const toRoot = new Matrix4().copy(root.matrixWorld).invert();
  const parts: TemplatePart[] = [];
  root.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    const mesh = object as Mesh;
    parts.push({
      geometry: mesh.geometry,
      material: mesh.material,
      matrix: new Matrix4().multiplyMatrices(toRoot, mesh.matrixWorld),
    });
  });
  return parts;
}

/** Bounds of the parts in template-root space (empty box without parts). */
export function partsBounds(parts: readonly TemplatePart[]): Box3 {
  const bounds = new Box3();
  const box = new Box3();
  for (const part of parts) {
    if (!part.geometry.boundingBox) part.geometry.computeBoundingBox();
    const local = part.geometry.boundingBox;
    if (!local) continue;
    bounds.union(box.copy(local).applyMatrix4(part.matrix));
  }
  return bounds;
}

export interface InstanceOptions {
  /** Per-instance colour multiplied into the material (tint, brightness jitter). */
  readonly colors?: readonly Color[];
  readonly castShadow?: boolean;
  readonly receiveShadow?: boolean;
}

/** One `InstancedMesh` per template part with the given placements (empty list → none). */
export function buildInstances(
  name: string,
  parts: readonly TemplatePart[],
  placements: readonly Matrix4[],
  options: InstanceOptions = {},
): InstancedMesh[] {
  if (placements.length === 0) return [];
  const matrix = new Matrix4();
  return parts.map((part, partIndex) => {
    const mesh = new InstancedMesh(part.geometry, part.material, placements.length);
    mesh.name = `${name}:${partIndex}`;
    placements.forEach((placement, i) => {
      mesh.setMatrixAt(i, matrix.multiplyMatrices(placement, part.matrix));
      const color = options.colors?.[i];
      if (color) mesh.setColorAt(i, color);
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.castShadow = options.castShadow ?? false;
    mesh.receiveShadow = options.receiveShadow ?? true;
    mesh.computeBoundingBox();
    mesh.computeBoundingSphere();
    return mesh;
  });
}
