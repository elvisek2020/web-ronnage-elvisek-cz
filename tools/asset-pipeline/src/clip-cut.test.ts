/** R2.2: only a part of a clip ships (`cut` of a recipe). */
import { Document } from '@gltf-transform/core';
import { expect, it } from 'vitest';
import { cutAnimation } from './processors';

const quarter = Math.SQRT1_2;

function clip() {
  const doc = new Document();
  const buffer = doc.createBuffer();
  const node = doc.createNode('hand_r');
  const animation = doc.createAnimation('Blow');
  const track = (
    path: 'translation' | 'rotation',
    type: 'VEC3' | 'VEC4',
    times: number[],
    values: number[],
  ) => {
    const accessor = (kind: 'SCALAR' | 'VEC3' | 'VEC4', array: number[]) =>
      doc.createAccessor().setType(kind).setArray(new Float32Array(array)).setBuffer(buffer);
    const sampler = doc
      .createAnimationSampler()
      .setInterpolation('LINEAR')
      .setInput(accessor('SCALAR', times))
      .setOutput(accessor(type, values));
    const channel = doc.createAnimationChannel().setTargetNode(node).setTargetPath(path);
    animation.addSampler(sampler).addChannel(channel.setSampler(sampler));
    return sampler;
  };
  return {
    doc,
    animation,
    way: track('translation', 'VEC3', [0, 1, 2, 3], [0, 0, 0, 1, 0, 0, 2, 0, 0, 3, 0, 0]),
    // A quarter turn, written the long way round.
    turn: track('rotation', 'VEC4', [0, 2], [0, 0, 0, 1, 0, -quarter, 0, -quarter]),
  };
}

const read = (sampler: ReturnType<typeof clip>['way']) => ({
  times: [...sampler.getInput()!.getArray()!].map((v) => +v.toFixed(3)),
  values: [...sampler.getOutput()!.getArray()!].map((v) => +v.toFixed(3)),
});

it('begins at 0 with the pose of that moment and ends with the pose of the last one', () => {
  const { doc, animation, way, turn } = clip();
  cutAnimation(doc, animation, [0.5, 2.25]);
  expect(read(way)).toEqual({
    times: [0, 0.5, 1.5, 1.75],
    values: [0.5, 0, 0, 1, 0, 0, 2, 0, 0, 2.25, 0, 0],
  });
  const { times, values } = read(turn);
  expect(times).toEqual([0, 1.5, 1.75]);
  // Between both ends the short way, always of length one.
  expect(values[1]! / values[3]!).toBeCloseTo(0.189, 1);
  expect(Math.hypot(...values.slice(0, 4))).toBeCloseTo(1);
  expect(values.slice(4, 8).map(Math.abs)).toEqual([0, 0.707, 0, 0.707]);
});

it('refuses an empty part and tracks it cannot cut', () => {
  const { doc, animation, way } = clip();
  expect(() => cutAnimation(doc, animation, [2, 2])).toThrow('Blow');
  way.setInterpolation('CUBICSPLINE');
  expect(() => cutAnimation(doc, animation, [0, 1])).toThrow('linear');
});
