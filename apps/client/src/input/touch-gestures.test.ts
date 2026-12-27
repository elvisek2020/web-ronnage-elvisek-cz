import { describe, expect, it } from 'vitest';
import { HOLD_MS, HOLD_TRAVEL_PX } from '../ui/drag/contracts';
import type { CameraMove } from './pinch';
import { holdRule, TAP_MAX_TRAVEL_PX, TouchGestures } from './touch-gestures';

describe('TouchGestures', () => {
  it('a resting finger taps when it is lifted, a trembling one too', () => {
    const touch = new TouchGestures();
    touch.down(1, 100, 100, 0);
    expect(touch.move(1, 104, 103)).toBeNull();
    expect(touch.up(1, 80)).toBe('tap');
    expect(touch.up(1, 80)).toBeNull();
  });

  it('one dragged finger neither moves the camera nor taps', () => {
    const touch = new TouchGestures();
    touch.down(1, 100, 100, 0);
    expect(touch.move(1, 100 + TAP_MAX_TRAVEL_PX, 100)).toBeNull();
    expect(touch.turning).toBe(false);
    expect(touch.up(1, 80)).toBeNull();
    // The next touch starts anew.
    touch.down(2, 50, 50, 0);
    expect(touch.up(2, 80)).toBe('tap');
  });

  it('two fingers turn and tilt the camera by the way of their middle', () => {
    const touch = new TouchGestures();
    touch.down(1, 100, 100, 0);
    touch.down(2, 200, 100, 0);
    expect(touch.turning).toBe(true);
    const camera = (id: number, x: number) => touch.move(id, x, 80) as CameraMove;
    const [a, b] = [camera(1, 110), camera(2, 210)];
    expect(a.dx + b.dx).toBe(10);
    expect(a.dy + b.dy).toBe(-20);
    // Fingers going apart leave the view where it is.
    expect(camera(1, 90).dx + camera(2, 230).dx).toBe(0);
  });

  it('lifting two fingers is no tap, whichever goes first', () => {
    const touch = new TouchGestures();
    touch.down(1, 100, 100, 0);
    touch.down(2, 300, 100, 0);
    expect(touch.up(1, 80)).toBeNull();
    expect(touch.turning).toBe(false);
    expect(touch.move(2, 301, 100)).toBeNull();
    expect(touch.up(2, 80)).toBeNull();
  });

  it('a cancelled touch and an unknown finger do nothing', () => {
    const touch = new TouchGestures();
    expect(touch.move(5, 1, 1)).toBeNull();
    touch.down(1, 100, 100, 0);
    expect(touch.up(1, 80, true)).toBeNull();
    touch.down(1, 100, 100, 0);
    touch.clear();
    expect(touch.up(1, 80)).toBeNull();
  });

  it('a finger that rests holds once, and is no tap when that did something', () => {
    const touch = new TouchGestures();
    touch.down(1, 100, 100, 1000);
    touch.move(1, 100, 100 + HOLD_TRAVEL_PX - 1);
    expect(touch.due(1000 + HOLD_MS - 1)).toBeNull();
    expect(touch.due(1000 + HOLD_MS)).toBe('hold');
    expect(touch.due(1000 + HOLD_MS * 2)).toBeNull();
    touch.answer();
    expect(touch.up(1, 2000)).toBe('told');
    // The next one begins anew.
    touch.down(1, 100, 100, 3000);
    expect(touch.up(1, 3080)).toBe('tap');
  });

  it('a hold with nothing under it stays a slow tap', () => {
    const touch = new TouchGestures();
    touch.down(1, 100, 100, 0);
    expect(touch.due(HOLD_MS)).toBe('hold');
    expect(touch.up(1, 900)).toBe('tap');
  });

  it('a finger that has moved, a second one and none at all never hold', () => {
    const touch = new TouchGestures();
    expect(touch.due(9999)).toBeNull();
    touch.down(1, 100, 100, 0);
    touch.move(1, 100 + HOLD_TRAVEL_PX, 100);
    touch.move(1, 100, 100);
    expect(touch.due(HOLD_MS)).toBeNull();
    // It trembled a little: still a tap.
    expect(touch.up(1, 500)).toBe('tap');
    touch.down(1, 100, 100, 0);
    touch.down(2, 200, 100, 10);
    expect(touch.due(HOLD_MS)).toBeNull();
    touch.up(2, 100);
    expect(touch.due(HOLD_MS)).toBeNull();
  });

  it('a finger that only rested while another one pressed a button neither taps nor holds', () => {
    const touch = new TouchGestures();
    touch.down(1, 100, 100, 0);
    touch.otherFinger();
    expect(touch.due(HOLD_MS)).toBeNull();
    expect(touch.up(1, 200)).toBeNull();
    touch.down(1, 100, 100, 300);
    expect(touch.up(1, 380)).toBe('tap');
  });

  it('a finger lifted in time is a tap, although the page stood still and the timer came first', () => {
    const touch = new TouchGestures();
    touch.down(1, 100, 100, 0);
    expect(touch.due(700)).toBe('hold');
    touch.answer();
    expect(touch.up(1, 120)).toBe('tap');
  });
});

describe('the stick and the other finger', () => {
  /** A thumb in the area of the stick. */
  const thumbDown = (touch: TouchGestures, id = 1, atMs = 0) =>
    touch.down(id, 100, 600, atMs, true);
  const START = { from: { x: 100, y: 600 } };

  it('a thumb that moves is the stick; one that does not taps and holds as anywhere', () => {
    const touch = new TouchGestures();
    thumbDown(touch);
    expect(touch.move(1, 100, 600 - HOLD_TRAVEL_PX + 1)).toBeNull();
    expect(touch.move(1, 100, 600 - HOLD_TRAVEL_PX)).toEqual(START);
    expect(touch.move(1, 160, 600)).toBeNull();
    expect(touch.has(1)).toBe(true);
    expect(touch.up(1, 900)).toBeNull();
    expect(touch.has(1)).toBe(false);
    thumbDown(touch);
    expect(touch.up(1, 80)).toBe('tap');
    thumbDown(touch);
    expect(touch.due(HOLD_MS)).toBe('hold');
    touch.answer();
    // It has said its name: moving does nothing any more.
    expect(touch.move(1, 160, 600)).toBeNull();
    expect(touch.up(1, 900)).toBe('told');
  });

  it('a thumb may lie on bare ground as long as it wants before it moves', () => {
    const touch = new TouchGestures();
    thumbDown(touch);
    expect(touch.due(HOLD_MS)).toBe('hold');
    expect(touch.move(1, 130, 600)).toEqual(START);
  });

  it('outside of the area a moving finger still does nothing', () => {
    const touch = new TouchGestures();
    touch.down(1, 700, 300, 0);
    expect(touch.move(1, 760, 300)).toBeNull();
    expect(touch.up(1, 80)).toBeNull();
  });

  it('beside the stick a tap taps and one dragged finger turns the camera until it is lifted', () => {
    const touch = new TouchGestures();
    thumbDown(touch);
    touch.move(1, 160, 600);
    expect(touch.down(2, 700, 300, 100)).toBe(true);
    expect(touch.move(2, 703, 302)).toBeNull();
    expect(touch.turning).toBe(false);
    expect(touch.up(2, 180)).toBe('tap');
    touch.down(2, 700, 300, 200);
    expect(touch.move(2, 715, 300)).toEqual({ dx: 15, dy: 0 });
    expect(touch.turning).toBe(true);
    // The thumb goes up and comes back; the other hand does not notice.
    touch.up(1, 300);
    expect(touch.move(2, 720, 304)).toEqual({ dx: 5, dy: 4 });
    expect(thumbDown(touch, 3, 400)).toBe(false);
    expect(touch.move(2, 725, 304)).toEqual({ dx: 5, dy: 0 });
    expect(touch.move(3, 100, 570)).toEqual(START);
    expect(touch.up(2, 500)).toBeNull();
    expect(touch.turning).toBe(false);
  });

  it('thumb and finger come down together: the thumb walks and the finger taps', () => {
    for (const thumbFirst of [true, false]) {
      const touch = new TouchGestures();
      if (thumbFirst) thumbDown(touch);
      touch.down(2, 700, 300, 10);
      if (!thumbFirst) thumbDown(touch);
      expect(touch.move(2, 702, 300)).toBeNull();
      expect(touch.move(1, 130, 600)).toBeNull();
      expect(touch.move(1, 134, 600)).toEqual(START);
      expect(touch.up(2, 90)).toBe('tap');
    }
  });

  it('a quick turn of the camera with one finger in the area takes no step', () => {
    for (const first of [1, 2]) {
      const touch = new TouchGestures();
      thumbDown(touch);
      touch.down(2, 700, 300, 5);
      const step = (id: number, way: number) =>
        touch.move(id, id === 1 ? 100 + way : 700 + way, id === 1 ? 600 : 300);
      for (const way of [30, 60]) for (const id of [first, 3 - first]) step(id, way);
      expect(step(1, 90)).toEqual({ dx: 15, dy: 0 });
      expect(touch.up(1, 300)).toBeNull();
      expect(touch.up(2, 300)).toBeNull();
    }
  });

  it('a thumb left alone after the tap of another finger may still walk', () => {
    const touch = new TouchGestures();
    touch.down(2, 700, 300, 0);
    thumbDown(touch);
    expect(touch.up(2, 80)).toBe('tap');
    expect(touch.move(1, 130, 600)).toEqual(START);
  });

  it('two fingers that move together are the camera, one of them or both in the area', () => {
    for (const inArea of [true, false]) {
      const touch = new TouchGestures();
      thumbDown(touch);
      touch.down(2, 280, 600, 10, inArea);
      const turns: unknown[] = [];
      for (let way = 4; way <= 24; way += 4)
        for (const [id, x] of [
          [1, 100],
          [2, 280],
        ] as const)
          turns.push(touch.move(id, x + way, 600));
      expect(turns.some((turn) => turn !== null && 'from' in (turn as object))).toBe(false);
      expect(turns.at(-1)).toEqual({ dx: 2, dy: 0 });
      expect([touch.up(1, 300), touch.up(2, 310)]).toEqual([null, null]);
    }
  });

  it('a second finger in the area is no second stick', () => {
    const touch = new TouchGestures();
    thumbDown(touch);
    touch.move(1, 160, 600);
    touch.down(2, 200, 700, 10, true);
    expect(touch.move(2, 240, 700)).toEqual({ dx: 40, dy: 0 });
    touch.clear();
    expect([touch.has(1), touch.has(2), touch.turning]).toEqual([false, false, false]);
  });
});

describe('holdRule', () => {
  const at = (kind: 'mob' | 'player' | 'self' | 'loot' | 'npc', dead = false) =>
    holdRule({ id: 1, kind, dead });

  it('a creature is only selected, a player gets the menu, a thing says its name', () => {
    expect(at('mob')).toEqual({ select: true, tell: false });
    expect(at('player')).toEqual({ select: true, tell: true });
    expect(at('loot')).toEqual({ select: false, tell: true });
    expect(at('npc')).toEqual({ select: false, tell: true });
  });

  it('the ground, a dead creature and the own character have nothing to say', () => {
    expect([holdRule(null), at('mob', true), at('self')]).toEqual([null, null, null]);
  });
});
