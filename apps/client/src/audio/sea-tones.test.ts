import { expect, it } from 'vitest';
import { SEA_TONE_REACH, SEA_TONES, seaTone } from './sea-tones';

it.each(SEA_TONES)(
  'the tone %s is the same every time, never too loud, and ends in silence',
  (tone) => {
    const samples = seaTone(tone, 22_050);
    expect(samples).toEqual(seaTone(tone, 22_050));
    expect(samples.every(Number.isFinite)).toBe(true);
    expect(samples.reduce((most, value) => Math.max(most, Math.abs(value)), 0)).toBeCloseTo(0.9);
    expect(Math.abs(samples.at(-1)!)).toBe(0);
    // As long at any rate of the computer.
    expect(seaTone(tone, 44_100).length / 44_100).toBeCloseTo(samples.length / 22_050, 3);
    const { farM, nearM, volume } = SEA_TONE_REACH[tone];
    expect(nearM < farM && volume <= 1).toBe(true);
  },
);
