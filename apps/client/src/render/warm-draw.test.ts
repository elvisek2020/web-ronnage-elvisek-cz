/// <reference types="node" />
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { Group, InstancedBufferGeometry, Mesh, Scene } from 'three';
import { describe, expect, it } from 'vitest';
import { drawCovered, drawOnceCovered } from './warm-draw';

describe('drawCovered', () => {
  it('keeps nothing that its owner has thrown away: every visit of the world makes new things', async () => {
    setFlagsFromString('--expose-gc');
    const gc = runInNewContext('gc') as () => void;
    const visits = Array.from({ length: 20 }, () => new WeakRef(drawOnceCovered(new Mesh())));
    // A thing that was asked for lives until the end of the task.
    await new Promise((resolve) => setTimeout(resolve, 0));
    gc();
    expect(visits.filter((thing) => thing.deref()).length).toBeLessThan(3);
  });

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
