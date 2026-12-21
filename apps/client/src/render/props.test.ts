import { describe, expect, it } from 'vitest';
import { Box3, InstancedMesh, Matrix4, Mesh, Vector3 } from 'three';
import {
  DEFAULT_PROP_SIZE,
  buildProps,
  groupProps,
  instanceMatrix,
  isInstancedModel,
  prismGeometry,
  propPrimitives,
  propScale,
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
      bush: [5],
      rock_small: [6],
    });
    expect(single).toEqual([1, 7, 8, 9, 10, 11, 12]);
    expect(isInstancedModel('house')).toBe(false);
    expect(isInstancedModel('bush')).toBe(true);
  });
});

describe('buildProps', () => {
  it('draws every instanced model part as one InstancedMesh and the rest as one mesh', () => {
    const props = buildProps(scene, () => 0.1);
    const instanced = props.group.children.filter((child) => child instanceof InstancedMesh);
    const counts = Object.fromEntries(instanced.map((mesh) => [mesh.name, mesh.count]));
    expect(counts).toEqual({
      'props:tree_pine:0': 2,
      'props:tree_pine:1': 2,
      'props:tree_pine:2': 2,
      'props:tree_oak:0': 1,
      'props:tree_oak:1': 1,
      'props:bush:0': 1,
      'props:rock_small:0': 1,
      'props:rock_large:0': 1,
    });
    for (const mesh of instanced) expect(mesh.instanceColor).not.toBeNull();
    const merged = props.group.children.filter(
      (child) => child instanceof Mesh && !(child instanceof InstancedMesh),
    );
    expect(merged).toHaveLength(1);
    const geometry = (merged[0] as Mesh).geometry;
    expect(geometry.getAttribute('color').count).toBe(geometry.getAttribute('position').count);
    props.dispose();
    expect(props.group.parent).toBeNull();
  });

  it('is deterministic', () => {
    const a = buildProps(scene).group.children[0] as InstancedMesh;
    const b = buildProps(scene).group.children[0] as InstancedMesh;
    expect(Array.from(a.instanceMatrix.array)).toEqual(Array.from(b.instanceMatrix.array));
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
    for (const index of [1, 7, 8, 9, 10, 11, 12]) {
      expect(propPrimitives(scene.props[index]!, index).length).toBeGreaterThan(0);
    }
    expect(propPrimitives(scene.props[0]!, 0)).toEqual([]);
  });
});
