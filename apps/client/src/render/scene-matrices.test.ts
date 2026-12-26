import { Bone, Group, Mesh, Object3D, Scene, SkinnedMesh, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { skipHiddenMatrices, standStill, wakeMatrix } from './scene-matrices';

const xOf = (object: Object3D) => new Vector3().setFromMatrixPosition(object.matrixWorld).x;

function setup() {
  const scene = new Scene();
  skipHiddenMatrices(scene);
  const root = new Group();
  const child = new Object3D();
  child.position.x = 1;
  root.add(child);
  scene.add(root);
  return { scene, root, child };
}

describe('the matrices of a picture', () => {
  it('are the same as those of three for whatever shows', () => {
    const build = (scene: Scene) => {
      const group = new Group();
      group.position.set(3, 1, 2);
      group.rotation.y = 0.4;
      const skinned = new SkinnedMesh();
      const bone = new Bone();
      bone.position.y = 1;
      skinned.add(bone);
      const mesh = new Mesh();
      mesh.scale.setScalar(2);
      group.add(skinned, mesh);
      scene.add(group);
      return () => {
        group.position.x += 1;
        bone.rotation.x += 0.1;
        scene.updateMatrixWorld();
        const all: number[] = [];
        scene.traverse((node) => all.push(...node.matrixWorld.elements));
        return [...all, ...skinned.bindMatrixInverse.elements];
      };
    };
    const ours = new Scene();
    skipHiddenMatrices(ours);
    const [a, b] = [build(ours), build(new Scene())];
    for (let i = 0; i < 3; i++) expect(a()).toEqual(b());
  });

  it('leaves out what hides, and has all of it right in the picture where it shows', () => {
    const { scene, root, child } = setup();
    const still = new Object3D();
    still.position.x = 2;
    standStill(still);
    root.add(still);
    scene.updateMatrixWorld();
    root.visible = false;
    root.position.x = 10;
    scene.updateMatrixWorld();
    expect([xOf(root), xOf(child), xOf(still)]).toEqual([0, 1, 2]);
    root.visible = true;
    scene.updateMatrixWorld();
    expect([xOf(root), xOf(child), xOf(still)]).toEqual([10, 11, 12]);
  });

  it('can be asked for just before that picture, and nothing below is forgotten', () => {
    const { scene, root, child } = setup();
    const still = new Object3D();
    standStill(still);
    root.add(still);
    root.visible = false;
    root.position.x = 5;
    scene.updateMatrixWorld();
    root.visible = true;
    wakeMatrix(child);
    expect(xOf(child)).toBe(6);
    scene.updateMatrixWorld();
    expect(xOf(still)).toBe(5);
  });
});
