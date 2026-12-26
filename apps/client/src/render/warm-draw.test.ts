import { Group, InstancedBufferGeometry, Mesh, Scene } from 'three';
import { describe, expect, it } from 'vitest';
import { drawCovered, drawOnceCovered } from './warm-draw';

describe('drawCovered', () => {
  it('shows what hides for one picture, and everything is as it was', () => {
    const scene = new Scene();
    const group = new Group();
    group.visible = false;
    scene.add(group);
    const spark = drawOnceCovered(new Mesh(new InstancedBufferGeometry()));
    spark.geometry.instanceCount = 0;
    spark.visible = false;
    group.add(spark);
    const elsewhere = drawOnceCovered(new Mesh());
    elsewhere.visible = false;
    const other = new Mesh();
    other.visible = false;
    scene.add(other);
    const now = () => [
      group.visible,
      spark.visible,
      spark.frustumCulled,
      spark.geometry.instanceCount,
      elsewhere.visible,
      other.visible,
    ];
    const before = now();
    let drawn: unknown[] = [];
    drawCovered(scene, () => (drawn = now()));
    expect(drawn).toEqual([true, true, false, 1, false, false]);
    expect(now()).toEqual(before);
    expect(() =>
      drawCovered(scene, () => {
        throw new Error('lost');
      }),
    ).toThrow('lost');
    expect(now()).toEqual(before);
  });
});
