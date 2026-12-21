import { Group, type Sphere, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { setCullingSphere } from './culling';
import { riggedModel } from './rig-fixture';

describe('setCullingSphere', () => {
  it('gives every skinned mesh the same world sphere, whatever its local transform', () => {
    const model = riggedModel('asset.body_sturdy', [
      ['Head_Mesh', 'skin'],
      ['Hair', 'hair'],
    ]);
    const frame = new Group();
    frame.add(model.scene);
    // A mesh with its own offset and scale inside the frame.
    const hair = model.scene.getObjectByName('Hair')!;
    hair.position.set(0.5, 1, 0);
    hair.scale.setScalar(2);
    const root = new Group();
    root.position.set(10, 0, 5);
    root.scale.setScalar(1.5);
    root.add(frame);
    expect(setCullingSphere(frame, 0.9, 2)).toBe(2);
    root.updateMatrixWorld(true);
    for (const name of ['Head_Mesh', 'Hair']) {
      const mesh = model.scene.getObjectByName(name) as unknown as {
        boundingSphere: Sphere;
        matrixWorld: never;
        frustumCulled: boolean;
      };
      expect(mesh.frustumCulled).toBe(true);
      const world = mesh.boundingSphere.clone().applyMatrix4(mesh.matrixWorld);
      expect(world.center.distanceTo(new Vector3(10, 0.9 * 1.5, 5))).toBeCloseTo(0, 5);
      expect(world.radius).toBeCloseTo(3, 5);
    }
  });
});
