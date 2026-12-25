import { expect, it } from 'vitest';
import { gridStep } from './chest-keys';

it('arrows go from thing to thing and over to the other side at the edge between the two', () => {
  // Four in a row: 0 1 . 3 / . 5 . . / 8
  const things = [0, 1, 3, 5, 8];
  const chest = (at: number, key: Parameters<typeof gridStep>[2]) =>
    gridStep(things, at, key, 4, 'chest');
  const bag = (at: number, key: Parameters<typeof gridStep>[2]) =>
    gridStep(things, at, key, 4, 'bag');
  expect([chest(1, 'ArrowRight'), chest(3, 'ArrowRight'), chest(5, 'ArrowRight')]).toEqual([
    3,
    'over',
    'over',
  ]);
  expect([chest(5, 'ArrowLeft'), chest(0, 'ArrowLeft')]).toEqual([3, null]);
  expect([bag(5, 'ArrowLeft'), bag(3, 'ArrowLeft'), bag(3, 'ArrowRight')]).toEqual(['over', 1, 5]);
  expect([chest(1, 'ArrowDown'), chest(8, 'ArrowUp'), chest(5, 'Home'), chest(0, 'End')]).toEqual([
    5, 5, 0, 8,
  ]);
  expect(gridStep([], 0, 'ArrowRight', 4, 'chest')).toBe('over');
  expect(gridStep([], 0, 'ArrowLeft', 4, 'bag')).toBe('over');
});
