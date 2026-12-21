import { describe, expect, it } from 'vitest';
import { Box3, InstancedMesh, Matrix4, Mesh, Vector3 } from 'three';
import {
  DEFAULT_PROP_SIZE,
  buildProps,
  densityThreshold,
  groupProps,
  instanceMatrix,
  instancedPlacement,
  isInstancedModel,
  keptCount,
  prismGeometry,
  propPrimitives,
  propScale,
  propSize,
  thinningOrder,
} from './props';
import { tinyScene } from './scene-fixture';

const scene = tinyScene();

describe('groupProps', () => {
  it('splits props into instanced groups per model and merged single props', () => {
    const { instanced, single } = groupProps(scene.props);
    expect(Object.fromEntries(instanced)).toEqual({
      tree_pine: [0, 2],
      rock_large: [3],
      tree_oak: [4],
      bush: [5, 14],
      rock_small: [6],
    });
    expect(single).toEqual([1, 7, 8, 9, 10, 11, 12, 13]);
    expect(isInstancedModel('house')).toBe(false);
    expect(isInstancedModel('bush')).toBe(true);
  });
});

describe('buildProps', () => {
  it('draws every instanced model part as one InstancedMesh and one merged mesh per model', () => {
    const props = buildProps(scene, () => 0.1);
    const instanced = props.group.children.filter((child) => child instanceof InstancedMesh);
    const counts = Object.fromEntries(instanced.map((mesh) => [mesh.name, mesh.count]));
    expect(counts).toEqual({
      'props:tree_pine:0': 2,
      'props:tree_pine:1': 2,
      'props:tree_pine:2': 2,
      'props:tree_oak:0': 1,
      'props:tree_oak:1': 1,
      'props:bush:0': 2,
      'props:rock_small:0': 1,
      'props:rock_large:0': 1,
    });
    for (const mesh of instanced) expect(mesh.instanceColor).not.toBeNull();
    const merged = props.group.children.filter(
      (child) => child instanceof Mesh && !(child instanceof InstancedMesh),
    );
    expect(merged.map((mesh) => mesh.name).sort()).toEqual([
      'props:bridge',
      'props:fence',
      'props:gate',
      'props:house',
      'props:ruin_tower',
      'props:stall',
      'props:wall',
      'props:well',
    ]);
    for (const mesh of merged) {
      const geometry = (mesh as Mesh).geometry;
      expect(geometry.getAttribute('color').count).toBe(geometry.getAttribute('position').count);
    }
    expect([...props.byModel.keys()].sort()).toContain('ruin_tower');
    props.dispose();
    expect(props.group.parent).toBeNull();
  });

  it('is deterministic', () => {
    const a = buildProps(scene).group.children[0] as InstancedMesh;
    const b = buildProps(scene).group.children[0] as InstancedMesh;
    expect(Array.from(a.instanceMatrix.array)).toEqual(Array.from(b.instanceMatrix.array));
  });

  it('hides and shows whole models and thins bushes by density', () => {
    const props = buildProps(scene);
    props.setModelVisible('house', false);
    expect(props.byModel.get('house')?.every((object) => !object.visible)).toBe(true);
    expect(props.byModel.get('well')?.every((object) => object.visible)).toBe(true);
    props.setModelVisible('house', true);
    expect(props.byModel.get('house')?.every((object) => object.visible)).toBe(true);
    const bush = props.byModel.get('bush')?.[0] as InstancedMesh;
    props.setDensity(0);
    expect(bush.count).toBe(0);
    props.setDensity(1);
    expect(bush.count).toBe(2);
    const trees = props.byModel.get('tree_pine')?.[0] as InstancedMesh;
    props.setDensity(0);
    expect(trees.count).toBe(2);
  });

  it('handles a scene without props', () => {
    const props = buildProps({ ...scene, props: [] });
    expect(props.group.children).toHaveLength(0);
  });
});

describe('prop placement', () => {
  it('scales models to the given footprint and height', () => {
    const rock = scene.props[3]!;
    expect(propScale(rock).toArray()).toEqual([1.4 / DEFAULT_PROP_SIZE.rock_large.width, 1, 1]);
    const tree = scene.props[2]!;
    expect(propScale(tree).toArray()).toEqual([1.2, 1.2, 1.2]);
  });

  it('stands instances on the ground at the prop position', () => {
    const matrix = instanceMatrix(scene.props[0]!, 0, () => 0.3, new Matrix4());
    const position = new Vector3().setFromMatrixPosition(matrix);
    expect(position.x).toBeCloseTo(0.5);
    expect(position.z).toBeCloseTo(0.5);
    expect(position.y).toBeCloseTo(0.25);
  });
});

describe('vegetation density', () => {
  it('orders props by a deterministic threshold and keeps those below the density', () => {
    const indices = Array.from({ length: 200 }, (_, i) => i);
    const sorted = thinningOrder(indices);
    expect([...sorted].sort((a, b) => a - b)).toEqual(indices);
    for (let i = 1; i < sorted.length; i++) {
      expect(densityThreshold(sorted[i]!)).toBeGreaterThanOrEqual(densityThreshold(sorted[i - 1]!));
    }
    expect(keptCount(sorted, 1)).toBe(200);
    expect(keptCount(sorted, 0)).toBe(0);
    const half = keptCount(sorted, 0.5);
    expect(half).toBeGreaterThan(70);
    expect(half).toBeLessThan(130);
    expect(keptCount(sorted, 0.7)).toBeGreaterThanOrEqual(half);
    expect(keptCount(sorted, Number.NaN)).toBe(200);
  });

  it('shares the placement of instanced props with the GLB look', () => {
    const prop = scene.props[2]!;
    const placement = instancedPlacement(prop, 2, () => 0.3);
    expect(placement.position.toArray()).toEqual([1.5, 0.25, 0.5]);
    expect(placement.jitter).toBeGreaterThan(0.8);
    expect(placement.jitter).toBeLessThan(1.2);
    expect(propSize(prop)).toEqual({ width: 2.6 * 1.2, depth: 2.6 * 1.2, height: 4.2 * 1.2 });
  });
});

describe('single prop primitives', () => {
  it('builds a gable prism with the ridge along x', () => {
    const prism = prismGeometry(4, 2, 1);
    expect(prism.getAttribute('position').count).toBe(24);
    const box = new Box3().setFromBufferAttribute(prism.getAttribute('position') as never);
    expect(box.min.toArray()).toEqual([-2, 0, -1]);
    expect(box.max.toArray()).toEqual([2, 1, 1]);
  });

  it('turns the roof along the longer side of a house', () => {
    const parts = propPrimitives(scene.props[1]!, 1);
    expect(parts.length).toBeGreaterThan(1);
    const roof = parts.at(-1)!.geometry;
    roof.computeBoundingBox();
    const size = roof.boundingBox!.getSize(new Vector3());
    // depth 3 > width 2: the ridge runs along z.
    expect(size.z).toBeGreaterThan(size.x);
  });

  it('has primitives for every sized model and none for instanced ones', () => {
    for (const index of [1, 7, 8, 9, 10, 11, 12, 13]) {
      expect(propPrimitives(scene.props[index]!, index).length).toBeGreaterThan(0);
    }
    expect(propPrimitives(scene.props[0]!, 0)).toEqual([]);
  });

  it('builds the fallback ruined tower as a broken ring inside its footprint', () => {
    const parts = propPrimitives(scene.props[13]!, 13);
    expect(parts.length).toBeGreaterThan(6);
    const bounds = new Box3();
    for (const part of parts) {
      part.geometry.computeBoundingBox();
      bounds.union(part.geometry.boundingBox!);
    }
    const { width, height } = propSize(scene.props[13]!);
    expect(bounds.max.x - bounds.min.x).toBeLessThanOrEqual(width + 0.01);
    expect(bounds.max.y).toBeLessThanOrEqual(height + 0.01);
    expect(bounds.min.y).toBeCloseTo(0);
  });
});
