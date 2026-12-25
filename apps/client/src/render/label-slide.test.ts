import { describe, expect, it } from 'vitest';
import { freePlace, MAX_SLIDE_PX, overlaps, type Rect } from './label-slide';

const SCREEN = { width: 1920, height: 1080 };
/** A person whose head top is at (x, y): 28 × 75 px, the plate 110 × 36 px above it. */
const at = (x: number, y: number) => ({
  body: { left: x - 14, right: x + 14, top: y, bottom: y + 75 },
  plate: { left: x - 55, right: x + 55, top: y - 42, bottom: y - 6 },
});
const place = (x: number, y: number, taken: Rect[]) => {
  const { body, plate } = at(x, y);
  const offset = freePlace(plate, body, SCREEN, taken);
  if (!offset) return null;
  const box = {
    left: plate.left + offset.x,
    right: plate.right + offset.x,
    top: plate.top + offset.y,
    bottom: plate.bottom + offset.y,
  };
  return { offset, box, body };
};

describe('freePlace', () => {
  it('stays above the head where nothing is in the way', () => {
    expect(place(900, 400, [])?.offset).toEqual({ x: 0, y: 0 });
  });

  it('moves out from behind the chat to the nearest side', () => {
    const chat = { left: 12, top: 550, right: 641, bottom: 1030 };
    const found = place(660, 630, [chat]);
    expect(found?.offset.x).toBeCloseTo(41);
    expect(found?.offset.y).toBe(0);
  });

  it('a tall post keeps its plate beside its top, not on the player at its feet (ADR 0065)', () => {
    const post = { left: 1034, right: 1106, top: 185, bottom: 580 };
    const plate = { left: 1000, right: 1140, top: 119, bottom: 185 };
    // The banner of an event and the target frame end right over the leaf; the player stands before the post.
    const frame = { left: 955, top: 52, right: 1195, bottom: 190 };
    const player = { left: 1030, top: 480, right: 1120, bottom: 700 };
    const sideways = 70 + 72 + 8;
    const found = freePlace(plate, post, SCREEN, [frame, player], null, sideways);
    expect(Math.abs(found?.x ?? 0)).toBe(70 + 36 + 5);
    expect(plate.top + (found?.y ?? 0)).toBe(frame.bottom + 5);
    // Never farther to a side than allowed.
    expect(freePlace(plate, post, SCREEN, [frame, player], null, 60)).toBeNull();
  });

  it('keeps the whole plate on the screen and off the figure at the upper edge', () => {
    const compass = { left: 780, top: 8, right: 1140, bottom: 56 };
    for (const [x, y] of [
      [1230, 20],
      [1105, 60],
      [6, 500],
    ] as const) {
      const found = place(x, y, [compass]);
      expect(found, `${x},${y}`).not.toBeNull();
      const { box, body } = found!;
      expect(box.left).toBeGreaterThanOrEqual(12);
      expect(box.top).toBeGreaterThanOrEqual(12);
      expect(overlaps(box, compass)).toBe(false);
      expect(overlaps(box, body)).toBe(false);
    }
  });

  it('goes below the feet between two pieces, and gives up when everything is taken', () => {
    const wall = (left: number, right: number, top: number, bottom: number) => ({
      left,
      right,
      top,
      bottom,
    });
    const roof = wall(0, 1920, 0, 395);
    const sides = [wall(0, 885, 0, 480), wall(915, 1920, 0, 480)];
    const found = place(900, 400, [roof, ...sides]);
    expect(found?.box.top).toBeGreaterThanOrEqual(480);
    expect(place(900, 400, [wall(0, 1920, 0, 1080)])).toBeNull();
    const far = place(300, 630, [wall(12, 641, 550, 1030)]);
    expect(far === null || Math.hypot(far.offset.x, far.offset.y) <= MAX_SLIDE_PX).toBe(true);
  });

  it('never leaves its thing: beside the figure or the post, or nowhere', () => {
    // Lipovec from above at 1440 × 900 with the skill book open.
    const size = { width: 1440, height: 900 };
    const book = { left: 556, top: 200, right: 1236, bottom: 710 };
    const chat = { left: 12, top: 370, right: 412, bottom: 850 };
    const bars = { left: 436, top: 757, right: 1264, bottom: 860 };
    const gap = (a: Rect, b: Rect) =>
      Math.hypot(
        Math.max(0, a.left - b.right, b.left - a.right),
        Math.max(0, a.top - b.bottom, b.top - a.bottom),
      );
    for (const [height, sideways] of [
      [45, 70 + 10 + 8],
      [160, 70 + 35 + 8],
      [75, Infinity],
    ] as const) {
      const half = sideways === Infinity ? 14 : height * 0.11;
      for (let x = 20; x < size.width; x += 20) {
        for (let y = 60; y < 860; y += 10) {
          const body = { left: x - half, right: x + half, top: y, bottom: y + height };
          const plate = { left: x - 70, right: x + 70, top: y - 46, bottom: y - 6 };
          const move = freePlace(plate, body, size, [book, chat, bars], null, sideways);
          if (!move) continue;
          const box = {
            left: plate.left + move.x,
            right: plate.right + move.x,
            top: plate.top + move.y,
            bottom: plate.bottom + move.y,
          };
          // The plate stands 6 px over the head to begin with.
          expect(gap(box, body), `${height} px at ${x},${y}`).toBeLessThanOrEqual(MAX_SLIDE_PX + 6);
        }
      }
    }
  });
});
