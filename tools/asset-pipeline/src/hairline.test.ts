import { Document, type Primitive } from '@gltf-transform/core';
import { describe, expect, it } from 'vitest';
import { trianglesOf } from './face';
import { layHair, nearestShares } from './hairline';

const STEPS = 20;

/** A square sheet of 10 cm seen from above (x, z), `high(x, z)` = y. */
function sheet(doc: Document, high: (x: number, z: number) => number): Primitive {
  const buffer = doc.getRoot().listBuffers()[0] ?? doc.createBuffer();
  const position: number[] = [];
  const index: number[] = [];
  for (let j = 0; j <= STEPS; j += 1)
    for (let i = 0; i <= STEPS; i += 1) {
      const [x, z] = [(i / STEPS - 0.5) * 0.1, (j / STEPS - 0.5) * 0.1];
      position.push(x, high(x, z), z);
      if (i === STEPS || j === STEPS) continue;
      const k = j * (STEPS + 1) + i;
      index.push(k, k + STEPS + 2, k + 1, k, k + STEPS + 1, k + STEPS + 2);
    }
  const accessor = (
    type: 'VEC3' | 'SCALAR',
    array: Float32Array<ArrayBuffer> | Uint16Array<ArrayBuffer>,
  ) => doc.createAccessor().setType(type).setArray(array).setBuffer(buffer);
  const up = Float32Array.from({ length: position.length }, (_, i) => (i % 3 === 1 ? 1 : 0));
  return doc
    .createPrimitive()
    .setIndices(accessor('SCALAR', Uint16Array.from(index)))
    .setAttribute('POSITION', accessor('VEC3', Float32Array.from(position)))
    .setAttribute('NORMAL', accessor('VEC3', up));
}

describe('nearestShares', () => {
  it('finds corners, edges and the inside', () => {
    const [a, b, c] = [
      [0, 0, 0],
      [1, 0, 0],
      [0, 1, 0],
    ] as const;
    expect(nearestShares([-1, -1, 3], a, b, c)).toEqual([1, 0, 0]);
    expect(nearestShares([0.5, -2, 1], a, b, c)).toEqual([0.5, 0.5, 0]);
    const inside = nearestShares([0.25, 0.5, 9], a, b, c);
    [0.25, 0.25, 0.5].forEach((share, i) => expect(inside[i]).toBeCloseTo(share));
  });
});

describe('layHair', () => {
  /** A cap of hair 6 mm high in the middle whose edge dives 9 mm under the skin. */
  const laid = () => {
    const doc = new Document();
    const skin = sheet(doc, () => 0);
    const hair = sheet(doc, (x, z) => 0.006 - 6 * (x * x + z * z));
    const recipe = { full_m: 0.012, keep: 0.8, even: 1, straight: 4, free_m: 0.03 };
    layHair(hair, [skin], recipe, (colours) =>
      doc.createAccessor().setType('VEC4').setArray(colours).setNormalized(true),
    );
    return hair;
  };

  it('ends on the skin where it was seen to end, not under it', () => {
    const points = trianglesOf(laid()).flat();
    for (const [x, y, z] of points) {
      expect(y).toBeGreaterThan(0);
      // The two crossed 3.2 cm from the middle.
      expect(Math.hypot(x, z)).toBeLessThan(0.04);
    }
    expect(Math.max(...points.map(([, y]) => y))).toBeGreaterThan(0.004);
    expect(Math.max(...points.map(([x]) => x))).toBeGreaterThan(0.028);
  });

  it('is skin at its end and all hair farther in', () => {
    const hair = laid();
    const [position, colour, indices] = [
      hair.getAttribute('POSITION')!,
      hair.getAttribute('COLOR_0')!,
      hair.getIndices()!,
    ];
    const used = new Set(
      Array.from({ length: indices.getCount() }, (_, i) => indices.getScalar(i)),
    );
    for (const i of used) {
      const [x = 0, , z = 0] = position.getElement(i, [0, 0, 0]);
      const share = colour.getElement(i, [])[3]!;
      if (Math.hypot(x, z) < 0.012) expect(share).toBe(1);
      if (Math.hypot(x, z) > 0.036) expect(share).toBeLessThan(0.35);
    }
  });

  it('hangs on the joints of the skin under it, so the nape stays covered when the head bends', () => {
    const doc = new Document();
    const [skin, hair] = [sheet(doc, () => 0), sheet(doc, () => 0.004)];
    /** The neck (joint 5) on one side, the head (6) on the other; all of the hair on the head. */
    const hang = (prim: Primitive, jointAt: (x: number) => number) => {
      const position = prim.getAttribute('POSITION')!;
      const count = position.getCount();
      const joints = new Uint16Array(count * 4);
      const weights = new Float32Array(count * 4);
      for (let i = 0; i < count; i += 1) {
        joints[i * 4] = jointAt(position.getElement(i, [0, 0, 0])[0]!);
        weights[i * 4] = 1;
      }
      const accessor = (array: Uint16Array<ArrayBuffer> | Float32Array<ArrayBuffer>) =>
        doc.createAccessor().setType('VEC4').setArray(array);
      prim.setAttribute('JOINTS_0', accessor(joints)).setAttribute('WEIGHTS_0', accessor(weights));
    };
    hang(skin, (x) => (x < 0 ? 5 : 6));
    hang(hair, () => 6);
    const recipe = { full_m: 0.012, keep: 1, even: 0, straight: 0, free_m: 0.03 };
    layHair(hair, [skin], recipe, (colours) =>
      doc.createAccessor().setType('VEC4').setArray(colours).setNormalized(true),
    );
    const position = hair.getAttribute('POSITION')!;
    for (let i = 0; i < position.getCount(); i += 1) {
      const x = position.getElement(i, [0, 0, 0])[0]!;
      if (Math.abs(x) < 0.006) continue;
      expect(hair.getAttribute('JOINTS_0')!.getElement(i, [])[0]).toBe(x < 0 ? 5 : 6);
      expect(hair.getAttribute('WEIGHTS_0')!.getElement(i, [])[0]).toBeCloseTo(1);
    }
  });
});
