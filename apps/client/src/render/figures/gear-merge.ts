/**
 * Draw-call saver for static gear (M4.3 §7.3, ≤ 8 meshes per character): a weapon made of several
 * flat-coloured primitives (one material per colour, no textures – e.g. the cudgel: steel, light
 * wood, dark wood, light steel) becomes one mesh with the colours baked into vertex colours and a
 * single material. Textured gear stays as it is. Done once per template (cached), clones share
 * the merged geometry like any other template geometry.
 */
import type { BufferAttribute } from 'three';
import {
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  Group,
  type Material,
  Matrix4,
  Mesh,
  MeshLambertMaterial,
  Vector3,
} from 'three';
import type { LoadedModel } from '../assets/asset-registry';

const cache = new WeakMap<LoadedModel, LoadedModel>();

function flatColor(material: Material): Color | null {
  const candidate = material as { color?: unknown; map?: unknown; vertexColors?: unknown };
  if (candidate.map) return null;
  if (candidate.vertexColors === true) return null;
  return candidate.color instanceof Color ? candidate.color : null;
}

/** Float copy of an attribute (de-quantises normalised integer data), transformed when asked. */
function floatAttribute(
  attribute: BufferAttribute,
  matrix: Matrix4 | null,
  normal: boolean,
): Float32BufferAttribute {
  const out = new Float32Array(attribute.count * 3);
  const v = new Vector3();
  const normalMatrix = matrix && normal ? new Matrix4().copy(matrix).invert().transpose() : null;
  for (let i = 0; i < attribute.count; i += 1) {
    v.fromBufferAttribute(attribute, i);
    if (matrix && !normal) v.applyMatrix4(matrix);
    if (normalMatrix) v.transformDirection(normalMatrix);
    out[i * 3] = v.x;
    out[i * 3 + 1] = v.y;
    out[i * 3 + 2] = v.z;
  }
  return new Float32BufferAttribute(out, 3);
}

/**
 * The gear model with its flat-coloured primitives merged into one vertex-coloured mesh, or the
 * model itself when it has textures, a skin or nothing to merge.
 */
export function mergedGear(model: LoadedModel): LoadedModel {
  const cached = cache.get(model);
  if (cached) return cached;
  model.scene.updateMatrixWorld(true);
  const toScene = new Matrix4().copy(model.scene.matrixWorld).invert();
  const parts: { geometry: BufferGeometry; matrix: Matrix4; color: Color }[] = [];
  let mergeable = true;
  let role: unknown;
  model.scene.traverse((node) => {
    if (!mergeable || !(node instanceof Mesh)) return;
    const mesh = node as Mesh;
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const color = materials.length === 1 && materials[0] ? flatColor(materials[0]) : null;
    if (!color || (mesh as { isSkinnedMesh?: boolean }).isSkinnedMesh) {
      mergeable = false;
      return;
    }
    role ??= mesh.userData.role;
    parts.push({
      geometry: mesh.geometry,
      matrix: new Matrix4().multiplyMatrices(toScene, mesh.matrixWorld),
      color,
    });
  });
  if (!mergeable || parts.length < 2) {
    cache.set(model, model);
    return model;
  }

  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  for (const part of parts) {
    const source = part.geometry.index ? part.geometry.toNonIndexed() : part.geometry;
    const position = floatAttribute(
      source.getAttribute('position') as BufferAttribute,
      part.matrix,
      false,
    );
    const normalAttribute = source.getAttribute('normal') as BufferAttribute | undefined;
    const normal = normalAttribute ? floatAttribute(normalAttribute, part.matrix, true) : null;
    for (let i = 0; i < position.count; i += 1) {
      positions.push(position.getX(i), position.getY(i), position.getZ(i));
      if (normal) normals.push(normal.getX(i), normal.getY(i), normal.getZ(i));
      else normals.push(0, 1, 0);
      colors.push(part.color.r, part.color.g, part.color.b);
    }
    if (source !== part.geometry) source.dispose();
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new Float32BufferAttribute(normals, 3));
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
  geometry.computeBoundingSphere();
  const material = new MeshLambertMaterial({ vertexColors: true, name: 'gear_merged' });
  material.userData.baseColor = '#ffffff';
  const mesh = new Mesh(geometry, material);
  mesh.name = 'gear_merged';
  mesh.userData.role = typeof role === 'string' ? role : 'gear';
  const scene = new Group();
  scene.add(mesh);
  const merged: LoadedModel = { assetId: model.assetId, scene, animations: model.animations };
  cache.set(model, merged);
  return merged;
}
