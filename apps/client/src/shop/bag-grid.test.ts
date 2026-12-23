import { describe, expect, it } from 'vitest';
import { nextCell } from './bag-grid';

/** Eight columns: 0 1 2 . 4 . . 7 / . . . . . . . . / 16 . . . . 21 */
const BAG = [0, 1, 2, 4, 7, 16, 21];

describe('arrow keys in the bag', () => {
  it('walks from thing to thing over the holes', () => {
    expect(nextCell(BAG, 2, 'ArrowRight', 8)).toBe(4);
    expect(nextCell(BAG, 7, 'ArrowRight', 8)).toBe(16);
    expect(nextCell(BAG, 21, 'ArrowRight', 8)).toBeNull();
    expect(nextCell(BAG, 4, 'ArrowLeft', 8)).toBe(2);
    expect(nextCell(BAG, 0, 'Home', 8)).toBe(0);
    expect(nextCell(BAG, 0, 'End', 8)).toBe(21);
  });

  it('goes to the nearest thing of the next row that has one', () => {
    expect(nextCell(BAG, 4, 'ArrowDown', 8)).toBe(21);
    expect(nextCell(BAG, 1, 'ArrowDown', 8)).toBe(16);
    expect(nextCell(BAG, 21, 'ArrowUp', 8)).toBe(4);
    expect(nextCell(BAG, 1, 'ArrowUp', 8)).toBeNull();
  });

  it('leaves to the goods from the first thing of a row and from an empty bag', () => {
    expect(nextCell(BAG, 0, 'ArrowLeft', 8)).toBe('leave');
    expect(nextCell(BAG, 16, 'ArrowLeft', 8)).toBe('leave');
    expect(nextCell([], 0, 'ArrowLeft', 8)).toBe('leave');
    expect(nextCell([], 0, 'ArrowDown', 8)).toBeNull();
  });
});
