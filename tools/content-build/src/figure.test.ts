import { FigureVisualsSchema } from '@ronnage/content-schema';
import { expect, it } from 'vitest';
import { checkFigure } from './figure';

const share = [
  [0, 0.9],
  [1.4, 1],
];
const body = (heights: number[][]) => ({
  heights,
  trunk: { width: share, depth: share, middle: share },
  legs: { apart_m: 0.11, line: share, girth: share, reach_m: 0.1 },
  arms: {
    ...{ height_m: 1.4, z_m: 0, from_m: [0.2, 0.3], above_m: [1, 1.2] },
    ...{ girth: share, reach_m: 0.1 },
  },
});
const HEIGHTS = [
  [0, 0],
  [0.95, 1],
  [1.4, 1.4],
];

it('knows only bodies somebody can choose', () => {
  const value = FigureVisualsSchema.parse({
    bodies: { sturdy: body(HEIGHTS), giant: body(HEIGHTS) },
  });
  const source = { file: 'visuals/figure.yaml', data: value, lineOf: () => 7 };
  expect(checkFigure({ value, source }, new Set(['sturdy', 'slender']))).toEqual([
    { file: 'visuals/figure.yaml', line: 7, path: 'bodies.giant', message: 'unknown body giant' },
  ]);
});

it('refuses heights that fold the body or move its ends', () => {
  const parses = (heights: number[][]) =>
    FigureVisualsSchema.safeParse({ bodies: { sturdy: body(heights) } }).success;
  expect(parses(HEIGHTS)).toBe(true);
  expect(parses([[0, 0], [0.95, 1.4], [1.4, 1.4]])).toBe(false); // prettier-ignore
  expect(parses([[0, 0.02], [1.4, 1.4]])).toBe(false); // prettier-ignore
  expect(parses([[0, 0], [1.4, 1.45]])).toBe(false); // prettier-ignore
  expect(parses([[0, 0], [0, 0.1], [1.4, 1.4]])).toBe(false); // prettier-ignore
});
