/**
 * Puts the build of a body (`figure-field.ts`) on the loaded files: once, when a file comes in, so everything made of it later (dresses,
 * townspeople, seats, stances, clips) finds a body that simply is like that, and no frame costs anything.
 *
 * The joints go through the same map as the skin: longer legs are longer bones, and the clips stand on them because they follow the
 * height of the hips (`clips.ts`). Turns and hands stay as they were.
 */
import type { BodyFigure } from '@ronnage/content-schema';
import type { Matrix4 } from 'three';
import {
  Bone,
  BufferAttribute,
  type BufferGeometry,
  type Group,
  type Object3D,
  SkinnedMesh,
  Vector3,
} from 'three';
import { figureField, type FigureField } from './figure-field';
import { ownGeometry, turned } from '../wardrobe/both-bodies';
import { DRESS_BIND, DRESS_STEPS } from '../wardrobe/dress-space';

/** The rest pose of a body by joint, in the space of its model: as in the files and as it is drawn. */
export interface BodyFit {
  readonly field: FigureField;
  /** The same for the old clothes (`trunk.outfits`). */
  readonly outfits: FigureField;
  /** The same for the trousers of a dressed figure (`legs.trousers`). */
  readonly trousers: FigureField;
  readonly before: ReadonlyMap<string, Matrix4>;
  readonly after: ReadonlyMap<string, Matrix4>;
}

function restOf(scene: Object3D): Map<string, Matrix4> {
  scene.updateMatrixWorld(true);
  const toScene = scene.matrixWorld.clone().invert();
  const rest = new Map<string, Matrix4>();
  scene.traverse((node) => {
    if (node instanceof Bone && !rest.has(node.name)) {
      rest.set(node.name, toScene.clone().multiply(node.matrixWorld));
    }
  });
  return rest;
}

/** Gives the template of a body its build and returns the fit for everything worn on it. */
export function fitBody(scene: Group, figure: BodyFigure): BodyFit {
  const field = figureField(figure);
  const before = restOf(scene);
  const after = new Map(
    [...before].map(([name, matrix]) => {
      const at = field.move(new Vector3().setFromMatrixPosition(matrix));
      return [name, matrix.clone().setPosition(at)] as const;
    }),
  );
  const { outfits } = figure.trunk;
  const old = outfits ? figureField({ ...figure, trunk: { ...figure.trunk, ...outfits } }) : field;
  const { trousers: girth } = figure.legs;
  const trousers = girth ? figureField({ ...figure, legs: { ...figure.legs, girth } }) : field;
  const fit = { field, outfits: old, trousers, before, after };
  fitClothes(scene, fit, field);
  // Parents first; whatever is above the joints has not moved.
  scene.traverse((node) => {
    const target = node instanceof Bone ? after.get(node.name) : undefined;
    if (!target || !node.parent) return;
    const inParent = node.parent.matrixWorld.clone().invert().multiply(scene.matrixWorld);
    node.position.setFromMatrixPosition(target).applyMatrix4(inParent);
    node.updateMatrix();
    node.updateWorldMatrix(false, false);
  });
  scene.updateMatrixWorld(true);
  return fit;
}

/** The skinned meshes of a template that hang on the joints of a body: into its build, and bound in its rest pose. */
export function fitClothes(scene: Group, fit: BodyFit, field = fit.outfits): void {
  scene.traverse((node) => {
    if (!(node instanceof SkinnedMesh)) return;
    const mesh = node as SkinnedMesh;
    const { skeleton } = mesh;
    const joints = skeleton.bones.map(({ name }) => name);
    const places = joints.map((name, i) =>
      fit.before.get(name)?.clone().multiply(skeleton.boneInverses[i]!).multiply(mesh.bindMatrix),
    );
    mesh.geometry = fitted(mesh.geometry, places, field);
    // A skeleton of its own: two meshes of a file may share theirs.
    mesh.skeleton = skeleton.clone();
    mesh.skeleton.boneInverses = inversesOf(joints, fit);
    mesh.bindMatrix.identity();
    mesh.bindMatrixInverse.identity();
  });
}

/** Stored position (`DRESS_BIND`) → space of each joint, in the rest pose of the build. */
export function inversesOf(joints: readonly string[], { after }: BodyFit): Matrix4[] {
  return joints.map((name) => {
    const rest = after.get(name);
    return rest ? rest.clone().invert().multiply(DRESS_BIND) : DRESS_BIND.clone();
  });
}

/**
 * A copy of the geometry in the build. `places` = stored position → rest pose of the body for every joint: old clothes are bound in a
 * pose a little off that of the body, there a vertex stands where its joints together put it.
 */
export function fitted(
  source: BufferGeometry,
  places: readonly (Matrix4 | undefined)[],
  field: FigureField,
): BufferGeometry {
  const geometry = ownGeometry(source);
  const { position, skinIndex, skinWeight } = geometry.attributes;
  const [at, sum] = [new Vector3(), new Vector3()];
  return turned(geometry, () => {
    const stored = new Int16Array(position!.count * 3);
    const to = new BufferAttribute(stored, 3, true);
    for (let i = 0; i < position!.count; i += 1) {
      sum.set(0, 0, 0);
      let whole = 0;
      for (let k = 0; k < 4; k += 1) {
        const weight = skinWeight!.getComponent(i, k);
        const place = weight > 0 ? places[skinIndex!.getComponent(i, k)] : undefined;
        if (!place) continue;
        sum.addScaledVector(at.fromBufferAttribute(position!, i).applyMatrix4(place), weight);
        whole += weight;
      }
      store(field.move(sum.divideScalar(whole || 1)), stored, i);
    }
    geometry.setAttribute('position', to);
  });
}

const toStored = DRESS_BIND.clone().invert();

/** Writes a point of the rest pose (m) as `DRESS_BIND` reads it. */
export function store(point: Vector3, into: Int16Array, vertex: number): void {
  point.applyMatrix4(toStored).multiplyScalar(DRESS_STEPS);
  into[vertex * 3] = Math.round(point.x);
  into[vertex * 3 + 1] = Math.round(point.y);
  into[vertex * 3 + 2] = Math.round(point.z);
}
