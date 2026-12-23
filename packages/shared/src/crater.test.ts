import { describe, expect, it } from 'vitest';
import { CRATER, craterCrack } from './crater';

describe('cracks of Popelný kotel (M4.17)', () => {
  it('are the same every time and only on the floor and in its gap', () => {
    expect(craterCrack(905.25, 897.5)).toEqual(craterCrack(905.25, 897.5));
    expect(craterCrack(900 + CRATER.reach + 1, 900).alive).toBe(0);
    expect(craterCrack(945, 900).alive).toBe(0); // the wall in the east
    expect(craterCrack(900 + CRATER.gap.x * 55, 900 + CRATER.gap.z * 55).distance).toBeLessThan(9);
  });

  it('form a net in the middle: from everywhere a crack is near, most of them whole', () => {
    let far = 0;
    let whole = 0;
    let n = 0;
    for (let z = 880; z <= 920; z += 0.5) {
      for (let x = 880; x <= 920; x += 0.5) {
        const { distance, alive } = craterCrack(x, z);
        far = Math.max(far, distance);
        if (distance > 0.5) continue;
        n++;
        if (alive >= 0.5) whole++;
      }
    }
    expect(far).toBeLessThan(8);
    expect(n).toBeGreaterThan(800);
    expect(whole / n).toBeGreaterThan(0.75);
  });
});
