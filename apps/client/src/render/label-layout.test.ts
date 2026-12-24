import { describe, expect, it } from 'vitest';
import {
  easeShift,
  LABEL_GAP_PX,
  LABEL_MAX_SHIFT_PX,
  LABEL_NO_ROOM,
  LABEL_PRIORITY,
  LABEL_SNAP_PX,
  LABEL_STICKY_PX,
  labelSortBias,
  layoutLabels,
  type LabelRect,
} from './label-layout';

/** A box `w × h` whose bottom centre is at `(x, y)`. */
function box(id: number, x: number, y: number, w = 80, h = 30, priority = 0): LabelRect {
  return { id, left: x - w / 2, right: x + w / 2, top: y - h, bottom: y, priority };
}

function placed(rect: LabelRect, shifts: Map<number, number>) {
  const shift = shifts.get(rect.id) ?? 0;
  return { left: rect.left, right: rect.right, top: rect.top - shift, bottom: rect.bottom - shift };
}

/** No two laid-out boxes overlap (with the gap) unless one hit the shift cap. */
function expectNoOverlap(rects: readonly LabelRect[], shifts: Map<number, number>, gap: number) {
  for (let i = 0; i < rects.length; i++) {
    for (let j = i + 1; j < rects.length; j++) {
      const a = placed(rects[i] as LabelRect, shifts);
      const b = placed(rects[j] as LabelRect, shifts);
      const horizontal = a.left < b.right && a.right > b.left;
      const vertical = a.top < b.bottom + gap && b.top < a.bottom + gap;
      expect(horizontal && vertical, `boxes ${i} and ${j} overlap`).toBe(false);
    }
  }
}

describe('layoutLabels', () => {
  it('leaves boxes that overlap nothing in place', () => {
    const shifts = layoutLabels([box(1, 100, 200), box(2, 300, 200), box(3, 100, 120)]);
    expect([...shifts.values()]).toEqual([0, 0, 0]);
  });

  it('lifts the higher box of an overlapping pair above the lower one, keeping the gap', () => {
    // Mob right next to the player: box 2 is 4 px higher on the screen.
    const shifts = layoutLabels([box(1, 400, 300), box(2, 420, 296)]);
    expect(shifts.get(1)).toBe(0);
    // Its bottom moves to 270 - gap (the top of box 1 minus the gap).
    expect(shifts.get(2)).toBe(296 - (270 - LABEL_GAP_PX));
  });

  it('keeps the own nameplate, then the target, in place regardless of screen position', () => {
    const self = box(1, 400, 280, 80, 30, LABEL_PRIORITY.self);
    const target = box(2, 410, 300, 80, 30, LABEL_PRIORITY.target);
    const other = box(3, 390, 310);
    const shifts = layoutLabels([other, target, self]);
    expect(shifts.get(1)).toBe(0);
    // The target (lower on screen) climbs above the own nameplate (top 250).
    expect(shifts.get(2)).toBe(300 - (250 - LABEL_GAP_PX));
    // The rest stacks above both.
    const targetTop = 270 - (shifts.get(2) ?? 0);
    expect(shifts.get(3)).toBe(310 - (targetTop - LABEL_GAP_PX));
    expectNoOverlap([self, target, other], shifts, LABEL_GAP_PX);
  });

  it('stacks a whole group without overlaps', () => {
    const rects = [box(1, 500, 400), box(2, 510, 398), box(3, 490, 401), box(4, 505, 395)];
    const shifts = layoutLabels(rects);
    expectNoOverlap(rects, shifts, LABEL_GAP_PX);
    // The lowest box keeps its place.
    expect(shifts.get(3)).toBe(0);
  });

  it('uses a free slot between two placed boxes when it fits', () => {
    const low = box(1, 300, 400, 80, 20);
    const high = box(2, 300, 330, 80, 20, LABEL_PRIORITY.target);
    const mid = box(3, 300, 395, 80, 20);
    const shifts = layoutLabels([low, high, mid]);
    expect(shifts.get(1)).toBe(0);
    expect(shifts.get(2)).toBe(0);
    // Above `low` (top 380) the slot 380-2 .. 350+2 is 26 px high: room for 20 px.
    expect(shifts.get(3)).toBe(395 - 378);
    expectNoOverlap([low, high, mid], shifts, LABEL_GAP_PX);
  });

  it('jumps over a placed box when the slot below it is too small', () => {
    const low = box(1, 300, 400, 80, 20);
    const high = box(2, 300, 365, 80, 20, LABEL_PRIORITY.target);
    const mid = box(3, 300, 398, 80, 20);
    const shifts = layoutLabels([low, high, mid]);
    // Slot 378 .. 367 is too small, so the box goes above `high` (top 345).
    expect(shifts.get(3)).toBe(398 - 343);
  });

  it('caps the shift (a dense crowd overlaps instead of flying off)', () => {
    const rects = Array.from({ length: 20 }, (_, i) => box(i + 1, 200, 600 - i * 0.1));
    const shifts = layoutLabels(rects, { maxShiftPx: 100 });
    for (const shift of shifts.values()) expect(shift).toBeLessThanOrEqual(100);
    expect(Math.max(...shifts.values())).toBe(100);
    expect(LABEL_MAX_SHIFT_PX).toBeGreaterThan(100);
  });

  it('hides what finds no place within its climb in a crowd, and never lays one name over another', () => {
    // The report of 24 December: fifty names in one meadow.
    const rects = Array.from({ length: 50 }, (_, i) => ({
      ...box(i + 1, 300 + ((i * 37) % 240), 400 + ((i * 53) % 120), 80, 34),
      yieldPx: 72,
    }));
    const creature = box(99, 380, 440);
    const shifts = layoutLabels([...rects, { ...creature, priority: 1 }]);
    const shown = rects.filter(({ id }) => shifts.get(id) !== LABEL_NO_ROOM);
    expect(shown.length).toBeGreaterThan(8);
    expect(shown.length).toBeLessThan(40);
    for (const { id } of shown) expect(shifts.get(id)).toBeLessThanOrEqual(72);
    expectNoOverlap([...shown, creature], shifts, LABEL_GAP_PX);
    expect(shifts.get(99)).toBe(0);
  });

  it('does not depend on the input order', () => {
    const rects = [box(1, 400, 300), box(2, 420, 300), box(3, 250, 302), box(4, 600, 310)];
    const a = layoutLabels(rects);
    const b = layoutLabels([...rects].reverse());
    const c = layoutLabels([rects[2], rects[0], rects[3], rects[1]] as LabelRect[]);
    for (const rect of rects) {
      expect(b.get(rect.id)).toBe(a.get(rect.id));
      expect(c.get(rect.id)).toBe(a.get(rect.id));
    }
    // Equal height: the smaller id stays.
    expect(a.get(1)).toBe(0);
    expect(a.get(2)).toBeGreaterThan(0);
  });

  it('keeps the previous order of two boxes at almost the same height (sort bias)', () => {
    // Box 2 is 3 px lower, but box 1 was not shifted last frame and gets the bias.
    const one = { ...box(1, 400, 300), sortBias: labelSortBias(0) };
    const two = { ...box(2, 410, 303), sortBias: labelSortBias(32) };
    const shifts = layoutLabels([one, two]);
    expect(shifts.get(1)).toBe(0);
    expect(shifts.get(2)).toBeGreaterThan(0);
  });

  it('derives the sort bias from the previous shift', () => {
    expect(labelSortBias(undefined)).toBe(LABEL_STICKY_PX);
    expect(labelSortBias(0)).toBe(LABEL_STICKY_PX);
    expect(labelSortBias(27)).toBe(-27);
  });

  it('does not swap two boxes stacked above the own nameplate while their heights wobble', () => {
    // Melee: two mobs at the same depth over the own nameplate, ±1 px of noise on their bottoms
    // every frame. Both are shifted; ordering by last frame's placement keeps their roles.
    let seed = 7;
    const noise = () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return (seed / 0x7fffffff - 0.5) * 2;
    };
    const self = box(1, 430, 305, 80, 30, LABEL_PRIORITY.self);
    let previous = new Map<number, number>();
    let upper: number | null = null;
    let swaps = 0;
    for (let frame = 0; frame < 600; frame++) {
      const rects = [self, box(2, 420, 300 + noise()), box(3, 440, 300 + noise())].map((rect) => ({
        ...rect,
        sortBias: labelSortBias(previous.get(rect.id)),
      }));
      const shifts = layoutLabels(rects);
      expectNoOverlap(rects, shifts, LABEL_GAP_PX);
      const top = (shifts.get(2) ?? 0) > (shifts.get(3) ?? 0) ? 2 : 3;
      if (upper !== null && top !== upper) swaps++;
      upper = top;
      previous = shifts;
    }
    expect(swaps).toBe(0);
  });

  it('lets two stacked boxes trade places once the upper one clears the lower one', () => {
    // Box 2 sat above box 1 (shift 34); it moved 40 px down the screen: it no longer overlaps
    // box 1, so it stays put and next frame it sorts first.
    const one = { ...box(1, 400, 300), sortBias: labelSortBias(0) };
    const two = { ...box(2, 410, 340), sortBias: labelSortBias(34) };
    const shifts = layoutLabels([one, two]);
    expect(shifts.get(1)).toBe(0);
    expect(shifts.get(2)).toBe(0);
    expect(labelSortBias(shifts.get(2))).toBe(LABEL_STICKY_PX);
  });

  it('never lifts a box above the top edge (minTopPx), it overlaps there instead', () => {
    // Box 2 would climb 30 px above box 1, but its top is only 28 px below the edge.
    const rects = [box(1, 400, 60), box(2, 410, 58)];
    const free = layoutLabels(rects);
    expect(free.get(2)).toBe(58 - (30 - LABEL_GAP_PX));
    const clamped = layoutLabels(rects, { minTopPx: 0 });
    expect(clamped.get(1)).toBe(0);
    expect(clamped.get(2)).toBe(28);
    // A box already above the edge is not moved at all.
    const above = layoutLabels([box(1, 400, 40), box(2, 410, 20)], { minTopPx: 0 });
    expect(above.get(2)).toBe(0);
  });

  it('reuses the given result map', () => {
    const out = new Map<number, number>([[99, 5]]);
    const shifts = layoutLabels([box(1, 400, 300), box(2, 420, 296)], {}, out);
    expect(shifts).toBe(out);
    expect([...out.keys()]).toEqual([1, 2]);
    expect(out.get(2)).toBe(296 - (270 - LABEL_GAP_PX));
  });

  it('ignores invalid boxes and does not use them as obstacles', () => {
    const shifts = layoutLabels([
      box(1, 400, 300),
      { id: 2, left: Number.NaN, right: 10, top: 0, bottom: 10, priority: 0 },
      { id: 3, left: 380, right: 380, top: 270, bottom: 300, priority: 9 },
      box(4, 700, 300),
    ]);
    expect([...shifts.entries()]).toEqual([
      [1, 0],
      [2, 0],
      [3, 0],
      [4, 0],
    ]);
  });

  it('respects a custom gap', () => {
    const shifts = layoutLabels([box(1, 400, 300), box(2, 400, 290)], { gapPx: 10 });
    expect(shifts.get(2)).toBe(290 - (270 - 10));
  });
});

describe('easeShift', () => {
  it('moves towards the target, faster up than down, and snaps at the end', () => {
    const up = easeShift(0, 40, 1 / 60);
    const down = easeShift(40, 0, 1 / 60);
    expect(up).toBeGreaterThan(0);
    expect(up).toBeLessThan(40);
    expect(40 - down).toBeLessThan(up);
    let value = 0;
    for (let i = 0; i < 60; i++) value = easeShift(value, 40, 1 / 60);
    expect(value).toBe(40);
  });

  it('snaps small differences and holds without time', () => {
    expect(easeShift(10, 10 + LABEL_SNAP_PX / 2, 0)).toBe(10 + LABEL_SNAP_PX / 2);
    expect(easeShift(10, 30, 0)).toBe(10);
    expect(easeShift(Number.NaN, 12, 0.016)).toBe(12);
  });

  it('is frame-rate independent', () => {
    let fine = 0;
    for (let i = 0; i < 4; i++) fine = easeShift(fine, 50, 0.01);
    const coarse = easeShift(0, 50, 0.04);
    expect(fine).toBeCloseTo(coarse, 6);
  });
});
