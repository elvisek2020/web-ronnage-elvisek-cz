import { Group } from 'three';
import { describe, expect, it } from 'vitest';
import { FADE_IN_S, FADE_IN_SCALE, FADE_IN_SINK_M, FadeIns, fadeInProgress } from './fade-in';

describe('entity fade-in (M6.2 §10.6)', () => {
  it('eases from 0 to 1 over the fade time', () => {
    expect(fadeInProgress(0)).toBe(0);
    expect(fadeInProgress(-1)).toBe(0);
    expect(fadeInProgress(FADE_IN_S / 2)).toBeGreaterThan(0.5);
    expect(fadeInProgress(FADE_IN_S)).toBe(1);
    expect(fadeInProgress(10)).toBe(1);
  });

  it('grows and raises a figure, then leaves it untouched', () => {
    const fades = new FadeIns();
    const root = new Group();
    const plate = { style: { opacity: '' } } as unknown as HTMLElement;
    fades.begin(7, 1000);
    root.position.y = 2;
    expect(fades.apply(7, root, plate, 1000)).toBe(true);
    expect(root.scale.x).toBeCloseTo(FADE_IN_SCALE);
    expect(root.position.y).toBeCloseTo(2 - FADE_IN_SINK_M);
    expect(plate.style.opacity).toBe('0.000');
    root.position.y = 2;
    expect(fades.apply(7, root, plate, 1000 + FADE_IN_S * 1000)).toBe(false);
    expect(root.scale.x).toBe(1);
    expect(root.position.y).toBe(2);
    expect(plate.style.opacity).toBe('');
    expect(fades.apply(7, root, plate, 5000)).toBe(false);
  });
});
