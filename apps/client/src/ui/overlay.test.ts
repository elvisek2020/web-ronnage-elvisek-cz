import { describe, expect, it } from 'vitest';
import { nextIndex } from './overlay';

describe('nextIndex', () => {
  it('moves and wraps around', () => {
    expect(nextIndex(0, 1, 3)).toBe(1);
    expect(nextIndex(2, 1, 3)).toBe(0);
    expect(nextIndex(0, -1, 3)).toBe(2);
    expect(nextIndex(1, -1, 3)).toBe(0);
    expect(nextIndex(1, 5, 3)).toBe(0);
  });

  it('starts at the first (down) or last (up) item when nothing is focused', () => {
    expect(nextIndex(-1, 1, 4)).toBe(0);
    expect(nextIndex(-1, -1, 4)).toBe(3);
    expect(nextIndex(7, 1, 4)).toBe(0);
  });

  it('returns -1 for an empty list', () => {
    expect(nextIndex(0, 1, 0)).toBe(-1);
  });
});
