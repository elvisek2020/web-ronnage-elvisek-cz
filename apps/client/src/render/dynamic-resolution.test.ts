import { describe, expect, it } from 'vitest';
import {
  DYNAMIC_RESOLUTION_MIN_SCALE,
  DynamicResolution,
  QUIET_S,
  SHARP_AGAIN_S,
  STRAINED_S,
} from './dynamic-resolution';

const run = (controller: DynamicResolution, fps: number, seconds: number): number | null => {
  let last: number | null = null;
  for (let i = 0; i < Math.round(fps * seconds); i++) {
    const next = controller.push(1 / fps);
    if (next !== null) last = next;
  }
  return last;
};

describe('DynamicResolution (M6.2 round 1)', () => {
  it('lowers the scale while the frame rate is below the target, never under the floor', () => {
    const controller = new DynamicResolution(55);
    expect(run(controller, 30, 1.05)).toBeCloseTo(0.92);
    run(controller, 30, 10);
    expect(controller.scale).toBe(DYNAMIC_RESOLUTION_MIN_SCALE);
  });

  it('rises again in smaller steps once there is headroom', () => {
    const controller = new DynamicResolution(55);
    run(controller, 30, 2.5);
    const low = controller.scale;
    expect(low).toBeCloseTo(0.84);
    // The first window still holds the slow tail; afterwards +0.04 per window.
    run(controller, 60, 3.6);
    expect(controller.scale).toBeGreaterThan(low);
    expect(controller.scale).toBeLessThanOrEqual(low + 0.08 + 1e-9);
    run(controller, 60, 20);
    expect(controller.scale).toBe(1);
  });

  it('holds inside the dead band and skips windows with a stall', () => {
    const controller = new DynamicResolution(55);
    expect(run(controller, 54, 3)).toBeNull();
    controller.push(0.5);
    expect(run(controller, 30, 0.6)).toBeNull();
    expect(controller.scale).toBe(1);
    controller.reset();
    expect(controller.scale).toBe(1);
  });
});

describe('for fingers (M6.7)', () => {
  /** A tablet whose frame needs `fixed` ms and `perSize` ms for a picture at scale 1 (its pixels go with the square). */
  const tablet = (fixed: number, perSize: number, held = 60) => {
    const controller = new DynamicResolution(55, () => true);
    const sizes: number[] = [];
    const load = { fixed, perSize, held };
    const play = (seconds: number) => {
      for (let left = seconds; left > 0;) {
        const { scale } = controller;
        const ms = Math.max(load.fixed + load.perSize * scale * scale, 1000 / load.held);
        const next = controller.push(ms / 1000);
        if (next !== null) sizes.push(next);
        left -= ms / 1000;
      }
      return controller.scale;
    };
    return { controller, sizes, load, play };
  };

  it('30 frames held from outside: two steps, back again, and quiet', () => {
    const { controller, sizes, play } = tablet(2, 8, 30);
    play(4.2);
    expect(sizes).toEqual([0.92, 0.84, 1]);
    play(QUIET_S - 1);
    expect(sizes).toHaveLength(3);
    play(4);
    expect(sizes.slice(3)).toEqual([0.92, 0.84, 1]);
    play(600);
    expect(controller.strained).toBe(false);
  });

  it('a smaller picture that helps stays, down to the smallest one', () => {
    const helped = tablet(4, 18);
    expect(helped.play(12)).toBeGreaterThan(0.75);
    expect(helped.sizes).not.toContain(1);
    // 40 frames at the smallest size, as „Vysoká“ on the tablet of the owner.
    const heavy = tablet(10, 27);
    expect(heavy.play(8)).toBe(DYNAMIC_RESOLUTION_MIN_SCALE);
    expect(heavy.sizes).toEqual([0.92, 0.84, 0.75]);
  });

  it('a herd that comes during the trial does not leave the picture big and slow', () => {
    const { controller, sizes, load, play } = tablet(8, 15);
    play(3.2);
    expect(sizes).toEqual([0.92, 0.84]);
    // More to draw: 41 frames at 0.84, no more than before the trial, but 32 at 1.
    load.perSize = 23;
    play(4.4);
    expect(sizes.slice(0, 4)).toEqual([0.92, 0.84, 1, 0.84]);
    play(20);
    expect(controller.scale).toBeLessThanOrEqual(0.84);
  });

  it('starting over also gives the picture its full size back (a jump on the map)', () => {
    const { controller, play } = tablet(10, 27);
    expect(play(8)).toBe(0.75);
    controller.reset();
    expect(controller.push(1 / 60)).toBe(1);
    expect(controller.push(1 / 60)).toBeNull();
    const mouse = new DynamicResolution(55, () => false);
    run(mouse, 30, 10);
    mouse.reset();
    expect(mouse.push(1 / 60)).toBeNull();
  });

  it('is strained after a while of a slow smallest picture, and no more once it is faster', () => {
    const { controller, load, play } = tablet(10, 27);
    play(STRAINED_S);
    expect(controller.strained).toBe(false);
    play(8);
    expect([controller.scale, controller.strained]).toEqual([0.75, true]);
    load.fixed = 1;
    play(2.2);
    expect(controller.strained).toBe(false);
    load.fixed = 10;
    play(STRAINED_S + 12);
    expect(controller.strained).toBe(true);
    controller.reset();
    expect(controller.strained).toBe(false);
  });

  it('one lost frame before the trial does not make a held picture small for good', () => {
    for (const lostAtS of [0.5, 1.5]) {
      const { controller, sizes, play } = tablet(2, 8, 30);
      play(lostAtS);
      controller.push(0.1);
      play(5);
      expect(sizes).toEqual([0.92, 0.84, 1]);
    }
  });

  it('a stall says nothing about the size', () => {
    const { controller, sizes, play } = tablet(2, 8, 30);
    play(3.2);
    controller.push(0.5);
    play(1);
    expect(sizes).toEqual([0.92, 0.84]);
    play(1.1);
    expect(sizes).toEqual([0.92, 0.84, 1]);
  });

  it('„Střední“ gets sharper while there is room, „Vysoká“ and a plain screen do not', () => {
    const fast = tablet(2, 6);
    fast.controller.fit(1, 2);
    expect(fast.play(10)).toBe(1.25);
    expect(fast.sizes).toEqual([1.125, 1.25]);
    for (const [cap, ratio] of [
      [1.5, 2],
      [1, 1],
    ] as const) {
      const other = tablet(2, 6);
      other.controller.fit(cap, ratio);
      expect(other.play(10)).toBe(1);
    }
    const mouse = new DynamicResolution(55, () => false);
    mouse.fit(1, 2);
    run(mouse, 60, 20);
    expect(mouse.scale).toBe(1);
  });

  it('takes a sharp picture back when it is too much, and does not try it again at once', () => {
    // 60 frames at 1, 52 at 1.25.
    const { controller, sizes, play } = tablet(3, 10.4);
    controller.fit(1, 2);
    play(60);
    expect(sizes).toEqual([1.125, 1.25, 1.125]);
    // A new place (a jump, the atlas) measures from the start and still knows it.
    controller.reset();
    play(60);
    expect(sizes.slice(3)).toEqual([1, 1.125]);
    play(SHARP_AGAIN_S);
    expect(sizes.slice(5)).toEqual([1.25, 1.125]);
  });
});

describe('„Šetřit baterii“: 30 pictures a second are what the player wants', () => {
  const saving = (fingers: boolean) => {
    const controller = new DynamicResolution(undefined, () => fingers);
    controller.fit(1, 2, 30);
    return controller;
  };

  it('30 are no reason for a smaller picture, and no room for a finer one', () => {
    for (const fingers of [false, true]) {
      const controller = saving(fingers);
      run(controller, 30, 60);
      expect(controller.scale).toBe(1);
      expect(controller.strained).toBe(false);
    }
  });

  it('less than that is: the picture gets smaller, comes back, and at the smallest size a lower quality is offered', () => {
    const controller = saving(false);
    run(controller, 22, 3);
    expect(controller.scale).toBeLessThan(1);
    run(controller, 30, 20);
    expect(controller.scale).toBe(1);
    const tablet = saving(true);
    let scale = 1;
    // Every step helps a little, and it is never enough.
    for (let s = 0; s < STRAINED_S + 20; s += 1) {
      run(tablet, 14 + 30 * (1 - scale), 1);
      ({ scale } = tablet);
    }
    expect(scale).toBe(DYNAMIC_RESOLUTION_MIN_SCALE);
    expect(tablet.strained).toBe(true);
  });

  it('without the switch a tablet gets its finer picture again', () => {
    const controller = saving(true);
    run(controller, 30, 5);
    controller.fit(1, 2);
    run(controller, 60, 12);
    expect(controller.scale).toBeGreaterThan(1);
  });
});
