import { Mesh, SkinnedMesh, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { buildCreature, poseLegs } from '../creatures';
import { joinCreature } from './joined-creature';

describe('a procedural crab in two draw calls', () => {
  it('is drawn where its loose parts were, also in the middle of a step and of a fall', () => {
    const [loose, joined] = [0, 1].map(() => buildCreature('beetle', '#c96a4a'));
    const dispose = joinCreature(joined!, 'beetle');
    const cornersOf = ({ body }: NonNullable<typeof loose>): string[] => {
      body.updateMatrixWorld(true);
      const seen: string[] = [];
      const at = new Vector3();
      body.traverse((node) => {
        if (!(node instanceof Mesh)) return;
        const { count } = (node as Mesh).geometry.getAttribute('position');
        if (node instanceof SkinnedMesh) node.skeleton.update();
        for (let i = 0; i < count; i++) {
          (node as Mesh).getVertexPosition(i, at).applyMatrix4(node.matrixWorld);
          seen.push(
            at
              .toArray()
              .map((m) => (Math.round(m * 1000) / 1000 + 0).toFixed(3))
              .join(),
          );
        }
      });
      return [...new Set(seen)].sort();
    };
    for (const figure of [loose!, joined!]) {
      poseLegs(figure.legs, 1.1, 1);
      figure.body.position.set(3, 0.1, -2);
      figure.body.rotation.z = 0.7;
    }
    const [was, is] = [cornersOf(loose!), cornersOf(joined!)];
    expect(is.length).toBe(was.length);
    expect(is).toEqual(was);
    const meshes: Mesh[] = [];
    joined!.body.traverse((node) => {
      if (node instanceof Mesh) meshes.push(node as Mesh);
    });
    expect(meshes.map(({ material }) => material)).toEqual(joined!.materials);
    dispose();
  });
});
