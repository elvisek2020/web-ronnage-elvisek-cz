import { join } from 'node:path';
import { Document, type Primitive } from '@gltf-transform/core';
import { describe, expect, it } from 'vitest';
import { browSheet, type FaceRecipe, lashSheet, openLids, replaceWith, trianglesOf } from './face';
import { createIO } from './gltf-io';
import { PUBLIC_DIR } from './paths';

const FACE: FaceRecipe = {
  lid_up_m: 0.002,
  lower_up_m: 0.0005,
  lash: { high_m: 0.0012, wing_m: 0.002, wing_up_m: 0.001, paint: 0.3 },
  brow: { high_m: 0.006, up_m: 0, inner_up_m: 0.001 },
};
/** Middle of the left eye and its radius (m). */
const [X, Y, Z, R] = [0.034, 1.66, 0.06, 0.016];

function primOf(doc: Document, at: (u: number, v: number) => number[], steps: number): Primitive {
  const buffer = doc.getRoot().listBuffers()[0] ?? doc.createBuffer();
  const position: number[] = [];
  const index: number[] = [];
  for (let j = 0; j <= steps; j += 1)
    for (let i = 0; i <= steps; i += 1) {
      position.push(...at(i / steps, j / steps));
      if (i === steps || j === steps) continue;
      const k = j * (steps + 1) + i;
      index.push(k, k + 1, k + steps + 2, k, k + steps + 2, k + steps + 1);
    }
  const count = position.length / 3;
  const accessor = (
    type: 'VEC3' | 'VEC4' | 'SCALAR',
    array: Float32Array<ArrayBuffer> | Uint16Array<ArrayBuffer>,
  ) => doc.createAccessor().setType(type).setArray(array).setBuffer(buffer);
  return doc
    .createPrimitive()
    .setIndices(accessor('SCALAR', Uint16Array.from(index)))
    .setAttribute('POSITION', accessor('VEC3', Float32Array.from(position)))
    .setAttribute(
      'JOINTS_0',
      accessor(
        'VEC4',
        Uint16Array.from({ length: count * 4 }, (_, i) => (i % 4 ? 0 : 5)),
      ),
    )
    .setAttribute(
      'WEIGHTS_0',
      accessor(
        'VEC4',
        Float32Array.from({ length: count * 4 }, (_, i) => (i % 4 ? 0 : 1)),
      ),
    );
}

/** Two balls behind a flat face with an almond cut out over each. */
function head() {
  const doc = new Document();
  const eyes = primOf(
    doc,
    (u, v) => {
      const side = u < 0.5 ? 1 : -1;
      const a = ((u * 2) % 1.0001) * 2 * Math.PI;
      const e = v * Math.PI;
      return [
        side * X + R * Math.sin(e) * Math.sin(a),
        Y + R * Math.cos(e),
        Z + R * Math.sin(e) * Math.cos(a),
      ];
    },
    40,
  );
  const skin = primOf(doc, (u, v) => [(u - 0.5) * 0.16, Y - 0.04 + v * 0.1, Z + 0.0165], 160);
  // The opening: nothing of the face in front of the eye.
  const index = skin.getIndices()!;
  const all = trianglesOf(skin);
  index.setArray(
    Uint16Array.from(
      all.flatMap((triangle, t) => {
        const [x, y] = [0, 1].map((k) => triangle.reduce((sum, p) => sum + p[k]!, 0) / 3) as [
          number,
          number,
        ];
        const open = ((Math.abs(x) - X) / 0.013) ** 2 + ((y - Y) / 0.005) ** 2 < 1;
        return open ? [] : [0, 1, 2].map((k) => index.getScalar(t * 3 + k));
      }),
    ),
  );
  const brows = primOf(
    doc,
    (u, v) => [
      u < 0.5 ? 0.014 + u * 0.08 : -0.014 - (u - 0.5) * 0.08,
      Y + 0.018 + v * 0.01,
      Z + 0.02,
    ],
    20,
  );
  return { doc, eyes, skin, brows };
}

const rowsOf = (values: readonly number[], size: number) =>
  Array.from({ length: values.length / size }, (_, i) => values.slice(i * size, i * size + size));

describe('a face for a close look', () => {
  it('draws the lashes along the edge of the lid and lets them end in the skin', () => {
    const { eyes, skin } = head();
    const sheet = lashSheet(trianglesOf(skin), trianglesOf(eyes), FACE);
    const points = rowsOf(sheet.position, 3);
    const colours = rowsOf(sheet.colour, 4);
    for (const [i, [x, y, z]] of points.entries()) {
      expect(x!).toBeGreaterThan(X - 0.015);
      expect(x!).toBeLessThan(X + 0.018);
      // On the upper half of the opening, just ahead of the skin.
      expect(y!).toBeGreaterThan(Y - 0.002);
      expect(y!).toBeLessThan(Y + 0.009);
      expect(z! - (Z + 0.0165)).toBeCloseTo(0.0004, 4);
      expect(colours[i]![0]).toBe(0.3);
    }
    const wide = points.length / 4;
    // Dark over the middle, all skin in the last row.
    expect(colours[wide + Math.floor(wide / 2)]![3]).toBeGreaterThan(0.9);
    expect(Math.max(...colours.slice(3 * wide).map(([, , , hair]) => hair!))).toBe(0);
  });

  it('draws a brow of the wished height that thins out to both ends', () => {
    const { brows, eyes, skin } = head();
    const sheet = browSheet(trianglesOf(skin), trianglesOf(brows), trianglesOf(eyes), FACE);
    const points = rowsOf(sheet.position, 3);
    const wide = points.length / 5;
    const high = (column: number) => points[4 * wide + column]![1]! - points[column]![1]!;
    const heights = Array.from({ length: wide }, (_, i) => high(i));
    expect(Math.max(...heights)).toBeLessThanOrEqual(FACE.brow.high_m + 1e-6);
    expect(Math.max(...heights)).toBeGreaterThan(FACE.brow.high_m * 0.8);
    expect(heights.at(-1)).toBeLessThan(FACE.brow.high_m * 0.3);
    const hair = rowsOf(sheet.colour, 4).map(([, , , value]) => value!);
    expect(hair[2 * wide + Math.floor(wide / 2)]).toBe(1);
    expect(hair[2 * wide + wide - 1]).toBe(0);
  });

  it('opens the lids and leaves everything else in its place', () => {
    const { eyes, skin } = head();
    const before = trianglesOf(skin).flat();
    openLids(skin, eyes, FACE);
    const moved = trianglesOf(skin)
      .flat()
      .map((p, i) => [p[0], before[i]![1], p[1] - before[i]![1]] as const);
    expect(moved.some(([, , up]) => up > FACE.lid_up_m * 0.8)).toBe(true);
    const wrong = moved.filter(([x, y, up]) => {
      const far = Math.abs(Math.abs(x) - X) > R * 1.2 || Math.abs(y - Y) > R * 1.4;
      return up < 0 || up > FACE.lid_up_m + 1e-6 || (far && up !== 0);
    });
    expect(wrong).toEqual([]);
  });

  it('puts both sides on the joint of the old brows', () => {
    const { doc, brows, eyes, skin } = head();
    const [surface, eye] = [trianglesOf(skin), trianglesOf(eyes)];
    replaceWith(doc, brows, [
      browSheet(surface, trianglesOf(brows), eye, FACE),
      lashSheet(surface, eye, FACE),
    ]);
    const position = brows.getAttribute('POSITION')!;
    expect(brows.getAttribute('JOINTS_0')!.getElement(0, [])).toEqual([5, 0, 0, 0]);
    expect(brows.getAttribute('COLOR_0')!.getElementSize()).toBe(4);
    const xs = Array.from(
      { length: position.getCount() },
      (_, i) => position.getElement(i, [])[0]!,
    );
    expect(xs.filter((x) => x > 0)).toHaveLength(position.getCount() / 2);
    // Every triangle looks ahead.
    for (const [a, b, c] of trianglesOf(brows)) {
      const z = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      expect(z).toBeGreaterThan(-1e-10);
    }
  });

  it.each([
    'body_sturdy',
    'body_slender',
    'beard_full',
    'hair_short_sturdy',
    'hair_short_slender',
    'hair_parted',
  ])('ships %s with hair that ends in skin', async (name) => {
    const doc = await createIO().read(join(PUBLIC_DIR, 'game/characters', `${name}.glb`));
    const hair = doc
      .getRoot()
      .listNodes()
      .filter((node) => (node.getExtras() as { role?: string }).role === 'hair')
      .flatMap((node) => node.getMesh()?.listPrimitives() ?? []);
    expect(hair).toHaveLength(1);
    const colour = hair[0]!.getAttribute('COLOR_0')!;
    const shares = Array.from(
      { length: colour.getCount() },
      (_, i) => colour.getElement(i, [])[3]!,
    );
    expect(Math.min(...shares)).toBe(0);
    expect(Math.max(...shares)).toBe(1);
    expect(shares.filter((share) => share > 0.02 && share < 0.98).length).toBeGreaterThan(20);
  });
});
