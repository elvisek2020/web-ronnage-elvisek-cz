import { describe, expect, it } from 'vitest';
import { TAP_MAX_TRAVEL_PX, TouchGestures } from './touch-gestures';

describe('TouchGestures', () => {
  it('a resting finger taps when it is lifted, a trembling one too', () => {
    const touch = new TouchGestures();
    touch.down(1, 100, 100);
    expect(touch.move(1, 104, 103)).toBeNull();
    expect(touch.up(1)).toBe(true);
    expect(touch.up(1)).toBe(false);
  });

  it('one dragged finger neither moves the camera nor taps', () => {
    const touch = new TouchGestures();
    touch.down(1, 100, 100);
    expect(touch.move(1, 100 + TAP_MAX_TRAVEL_PX, 100)).toBeNull();
    expect(touch.turning).toBe(false);
    expect(touch.up(1)).toBe(false);
    // The next touch starts anew.
    touch.down(2, 50, 50);
    expect(touch.up(2)).toBe(true);
  });

  it('two fingers turn and tilt the camera by the way of their middle', () => {
    const touch = new TouchGestures();
    touch.down(1, 100, 100);
    touch.down(2, 200, 100);
    expect(touch.turning).toBe(true);
    const a = touch.move(1, 110, 80);
    const b = touch.move(2, 210, 80);
    expect(a!.dx + b!.dx).toBe(10);
    expect(a!.dy + b!.dy).toBe(-20);
    // Fingers going apart leave the view where it is.
    expect(touch.move(1, 90, 80)!.dx + touch.move(2, 230, 80)!.dx).toBe(0);
  });

  it('lifting two fingers is no tap, whichever goes first', () => {
    const touch = new TouchGestures();
    touch.down(1, 100, 100);
    touch.down(2, 300, 100);
    expect(touch.up(1)).toBe(false);
    expect(touch.turning).toBe(false);
    expect(touch.move(2, 301, 100)).toBeNull();
    expect(touch.up(2)).toBe(false);
  });

  it('a cancelled touch and an unknown finger do nothing', () => {
    const touch = new TouchGestures();
    expect(touch.move(5, 1, 1)).toBeNull();
    touch.down(1, 100, 100);
    expect(touch.up(1, true)).toBe(false);
    touch.down(1, 100, 100);
    touch.clear();
    expect(touch.up(1)).toBe(false);
  });
});
