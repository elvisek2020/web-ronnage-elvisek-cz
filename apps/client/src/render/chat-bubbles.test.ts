import { describe, expect, it } from 'vitest';
import {
  BUBBLE_FADE_S,
  BUBBLE_MAX_S,
  BUBBLE_MIN_S,
  bubbleDurationS,
  bubbleState,
} from './chat-bubbles';

describe('bubble timing', () => {
  it('stays clamp(4 + 0.06 × code points, 4, 10) seconds', () => {
    expect(bubbleDurationS('')).toBe(BUBBLE_MIN_S);
    expect(bubbleDurationS('a'.repeat(50))).toBeCloseTo(7);
    expect(bubbleDurationS('a'.repeat(200))).toBe(BUBBLE_MAX_S);
    // Code points, not UTF-16 units: 10 emoji count as 10.
    expect(bubbleDurationS('😀'.repeat(10))).toBeCloseTo(4.6);
  });

  it('is fully visible, then fades out and dies', () => {
    expect(bubbleState(0, 5)).toEqual({ alive: true, opacity: 1 });
    expect(bubbleState(4.99, 5)).toEqual({ alive: true, opacity: 1 });
    const mid = bubbleState(5 + BUBBLE_FADE_S / 2, 5);
    expect(mid.alive).toBe(true);
    expect(mid.opacity).toBeCloseTo(0.5);
    expect(bubbleState(5 + BUBBLE_FADE_S, 5)).toEqual({ alive: false, opacity: 0 });
  });
});
