/** The build of the bodies as a map of space: smooth, the same on both sides, and nothing ever goes through anything. */
import type { BodyFigure } from '@ronnage/content-schema';
import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { hasContent, shippedCatalogs } from '../wardrobe/shipped-fixture';
import { curveOf, figureField } from './figure-field';

describe('a curve of the build', () => {
  it('goes through its points and never leaves the span between two of them', () => {
    const points: [number, number][] = [
      [0, 1],
      [0.3, 0.8],
      [0.5, 0.8],
      [0.9, 1.1],
    ];
    const curve = curveOf(points);
    for (const [at, value] of points) expect(curve(at)).toBeCloseTo(value, 3);
    for (let at = 0; at <= 0.9; at += 0.01) {
      const next = points.findIndex(([x]) => x >= at - 1e-9) || 1;
      const [low, high] = [points[next - 1]![1], points[next]![1]].sort((a, b) => a - b);
      expect(curve(at)).toBeGreaterThan(low! - 2e-3);
      expect(curve(at)).toBeLessThan(high! + 2e-3);
    }
    expect(curve(-5)).toBe(1);
    expect(curve(5)).toBeCloseTo(1.1);
  });
});

const figures: [string, BodyFigure][] = hasContent
  ? Object.entries(shippedCatalogs().render.visuals.figure!.bodies).flatMap(([body, figure]) => {
      const { outfits, ...trunk } = figure.trunk;
      const { trousers } = figure.legs;
      const old = { ...figure, trunk: { ...trunk, ...outfits } };
      return [
        [body, figure],
        ...(outfits ? [[`${body} in old clothes`, old] as [string, BodyFigure]] : []),
        ...(trousers
          ? [[`${body}, trousers`, { ...figure, legs: { ...figure.legs, girth: trousers } }]]
          : []),
      ] as [string, BodyFigure][];
    })
  : [];

describe.skipIf(!hasContent).each(figures)('the build of %s', (name, figure) => {
  const { height, move } = figureField(figure);
  const at = (x: number, y: number, z: number) => move(new Vector3(x, y, z));

  it('leaves head, hands and soles where they are', () => {
    for (const [x, y, z] of [
      [0, 1.6, 0],
      [0.09, 1.7, 0.06],
      [0.12, 1.5, -0.16],
      [0.72, figure.arms.height_m + 0.03, figure.arms.z_m],
      [-0.85, figure.arms.height_m, figure.arms.z_m + 0.05],
    ] as const) {
      expect(at(x, y, z).distanceTo(new Vector3(x, y, z)), `${x} ${y} ${z}`).toBeLessThan(5e-4);
    }
    expect(at(figure.legs.apart_m, 0, 0.1).y).toBe(0);
  });

  it('is the same on both sides', () => {
    for (let i = 0; i < 200; i += 1) {
      const [x, y, z] = [(i % 20) * 0.045, (i % 17) * 0.11, ((i % 13) - 6) * 0.05];
      const [left, right] = [at(x, y, z), at(-x, y, z)];
      expect(right.x).toBeCloseTo(-left.x, 9);
      expect(right.y).toBeCloseTo(left.y, 9);
      expect(right.z).toBeCloseTo(left.z, 9);
    }
  });

  it('never turns space inside out: what lies over something else still does', () => {
    const STEP = 0.004;
    for (let x = 0.002; x < 0.95; x += 0.031) {
      for (let y = 0.01; y < 1.85; y += 0.037) {
        for (let z = -0.42; z < 0.42; z += 0.047) {
          const from = at(x, y, z);
          const [a, b, c] = [at(x + STEP, y, z), at(x, y + STEP, z), at(x, y, z + STEP)].map((to) =>
            to.sub(from).divideScalar(STEP),
          ) as [Vector3, Vector3, Vector3];
          expect(a.dot(b.cross(c)), `${x} ${y} ${z}`).toBeGreaterThan(0.2);
        }
      }
    }
  });

  it('is slimmer in waist, thigh and upper arm, with the hips higher and the shoulders as they were', () => {
    const waist = figure.trunk.middle.find(([y]) => y === 1.15)![1];
    // The waist of the old clothes of the woman was slim already.
    expect(at(0.15, 1.12, waist).x).toBeLessThan(0.15 * (name.includes('old') ? 0.96 : 0.88));
    expect(at(figure.legs.apart_m + 0.09, 0.75, -0.04).x).toBeLessThan(0.18);
    const arm = at(0.35, figure.arms.height_m + 0.06, figure.arms.z_m);
    expect(arm.y - figure.arms.height_m).toBeLessThan(0.055);
    expect(height(0.95)).toBeGreaterThan(0.98);
    expect(height(1.42)).toBeCloseTo(1.42, 3);
  });
});
