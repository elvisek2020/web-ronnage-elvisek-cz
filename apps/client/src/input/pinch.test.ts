import { describe, expect, it } from 'vitest';
import { PINCH_START_PX, type CameraMove } from './pinch';
import { TouchGestures } from './touch-gestures';

type At = readonly [x: number, y: number];

/** What the camera got from fingers on their ways: one event for each finger in every frame, as browsers send them. */
function drag(touch: TouchGestures, frames: readonly (readonly (At | null)[])[]) {
  const sum = { dx: 0, dy: 0, zoom: 1, zooms: [] as number[], steps: [] as number[] };
  for (const frame of frames)
    frame.forEach((at, id) => {
      const move = at && (touch.move(id, ...at) as CameraMove | null);
      if (!move) return;
      sum.dx += move.dx;
      sum.dy += move.dy;
      sum.zoom *= move.zoom ?? 1;
      if (move.zoom !== undefined && move.zoom !== 1) sum.zooms.push(move.zoom);
      sum.steps.push(Math.hypot(move.dx, move.dy));
    });
  return sum;
}
const down = (...fingers: At[]) => {
  const touch = new TouchGestures();
  fingers.forEach(([x, y], id) => touch.down(id, x, y, 0));
  return touch;
};
const frames = (count: number, at: (n: number) => (At | null)[]) =>
  Array.from({ length: count }, (_, n) => at(n + 1));

describe('fingers that go apart or together', () => {
  it('apart brings the camera nearer, together further, by how much the distance of the fingers changed', () => {
    const near = drag(
      down([600, 400], [700, 400]),
      frames(20, (n) => [
        [600 - 5 * n, 400],
        [700 + 5 * n, 400],
      ]),
    );
    // From 124 to 300 px apart; the last event is still waited for.
    expect(near.zoom).toBeGreaterThan(124 / 300 - 0.01);
    expect(near.zoom).toBeLessThan(0.48);
    const far = drag(
      down([500, 400], [800, 400]),
      frames(20, (n) => [
        [500 + 5 * n, 400],
        [800 - 5 * n, 400],
      ]),
    );
    expect(far.zoom).toBeGreaterThan(2.4);
    // Smooth: no step larger than two of the finger's.
    for (const zoom of [...near.zooms, ...far.zooms]) expect(Math.abs(zoom - 1)).toBeLessThan(0.11);
  });

  it('begins without a leap, and not before the fingers mean it', () => {
    const touch = down([600, 400], [700, 400]);
    const way = PINCH_START_PX / 2 - 1;
    expect(
      drag(touch, [[[600 - way, 400], [700 + way, 400]], [[600 - way, 400], [700 + way, 400]]]) // prettier-ignore
      .zooms,
    ).toEqual([]);
    const { zooms } = drag(touch, frames(3, (n) => [[600 - way - 2 * n, 400], [700 + way + 2 * n, 400]])); // prettier-ignore
    expect(zooms.length).toBeGreaterThan(0);
    for (const zoom of zooms) expect(zoom).toBeGreaterThan(0.95);
  });

  it('turning the camera never zooms: quick, in any order of the events, or with fingers that drift apart', () => {
    // Up to 4 200 px a second.
    for (const step of [3, 40, 70])
      for (const drift of [0, 0.3])
        for (const order of ['first', 'second', 'changing']) {
          if (order === 'changing' && drift > 0) continue;
          const touch = down([300, 400], [420, 430]);
          for (let n = 1; n <= 12; n++) {
            const pair: [number, number, number][] = [
              [0, 300 + step * n, 400 + n],
              [1, 420 + (step + step * drift) * n, 430 + n],
            ];
            if (order === 'second' || (order === 'changing' && n % 3 !== 0)) pair.reverse();
            for (const [id, x, y] of pair)
              expect(touch.move(id, x, y), `${step} ${drift} ${order}`).not.toHaveProperty('zoom');
          }
        }
  });

  it('after a long turn the same fingers may pinch at once', () => {
    const touch = down([300, 400], [420, 400]);
    drag(
      touch,
      frames(30, (n) => [
        [300 + 20 * n, 400],
        [420 + 20 * n, 400],
      ]),
    );
    const { zoom } = drag(
      touch,
      frames(15, (n) => [
        [900 - 5 * n, 400],
        [1020 + 5 * n, 400],
      ]),
    );
    expect(zoom).toBeLessThan(0.65);
  });

  it('one finger may rest while the other goes away from it', () => {
    const { zoom } = drag(
      down([600, 400], [700, 400]),
      frames(20, (n) => [null, [700 + 8 * n, 400]]),
    );
    expect(zoom).toBeLessThan(0.6);
  });

  it('turns the camera with the middle meanwhile, and a pinch on the spot leaves the view where it is', () => {
    const spot = drag(
      down([600, 400], [700, 400]),
      frames(20, (n) => [
        [600, 400 - 9 * n],
        [700, 400 + 9 * n],
      ]),
    );
    expect(Math.abs(spot.dy)).toBeLessThan(9.1);
    // At the end of the tilt a trembling view would creep away: only the events before the pinch begins move it.
    expect(spot.steps.slice(12).every((step) => step === 0)).toBe(true);
    const both = drag(
      down([600, 400], [700, 400]),
      frames(20, (n) => [
        [600 + 4 * n, 400],
        [700 + 16 * n, 400],
      ]),
    );
    expect(both.dx).toBeGreaterThan(180);
    expect(both.dx).toBeLessThan(200.1);
    expect(both.zoom).toBeLessThan(0.5);
  });

  it('three fingers zoom like two', () => {
    const { zoom } = drag(
      down([600, 400], [700, 400], [650, 320]),
      frames(20, (n) => [
        [600 - 5 * n, 400 + 2 * n],
        [700 + 5 * n, 400 + 2 * n],
        [650, 320 - 5 * n],
      ]),
    );
    expect(zoom).toBeLessThan(0.5);
  });

  it('a finger that comes or goes leaves the view alone, and the next pinch has to be meant again', () => {
    const touch = down([600, 400], [700, 400]);
    const apart = drag(
      touch,
      frames(10, (n) => [
        [600 - 5 * n, 400],
        [700 + 5 * n, 400],
      ]),
    );
    expect(apart.zoom).toBeLessThan(0.8);
    // The second one goes and comes back far away, the first one trembles.
    expect(touch.up(1, 100)).toBeNull();
    expect(touch.move(0, 552, 401)).toBeNull();
    touch.down(1, 1100, 700, 200);
    expect(drag(touch, [[[551, 400], [1101, 701]], [[552, 401], [1102, 700]]])).toMatchObject({ dx: 1, zoom: 1 }); // prettier-ignore
    // A third one: neither a zoom nor a turn by itself.
    touch.down(2, 200, 100, 300);
    const third = drag(touch, [[[553, 401], [1103, 700], [201, 100]]]); // prettier-ignore
    expect(third.zoom).toBe(1);
    expect(third.dx).toBeCloseTo(1);
    // Lifting both is no tap.
    expect([touch.up(2, 400), touch.up(0, 400), touch.up(1, 400)]).toEqual([null, null, null]);
  });

  it('beside the held stick two fingers of the other hand zoom, one of them only turns', () => {
    const touch = new TouchGestures();
    touch.down(9, 100, 600, 0, true);
    touch.move(9, 160, 600);
    touch.down(0, 700, 300, 10);
    const one = drag(
      touch,
      frames(10, (n) => [[700 + 10 * n, 300]]),
    );
    expect(one.zooms).toEqual([]);
    expect(one.dx).toBe(100);
    touch.down(1, 900, 300, 20);
    const two = drag(
      touch,
      frames(12, (n) => [
        [800 - 6 * n, 300],
        [900 + 6 * n, 300],
      ]),
    );
    expect(two.zoom).toBeLessThan(0.6);
    expect(touch.has(9)).toBe(true);
  });
});
