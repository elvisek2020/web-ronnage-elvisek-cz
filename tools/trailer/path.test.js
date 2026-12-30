import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fullKeys, poseAt, progress } from './path.mjs';

const KEY = { x: 0, y: 10, z: 0, look: 350, tilt: 8, dist: 100, fov: 45 };

describe('the way of the camera', () => {
  it('starts and stops gently and runs evenly between', () => {
    expect(progress(0, 0.2)).toBe(0);
    expect(progress(1, 0.2)).toBe(1);
    expect(progress(0.5, 0.2)).toBeCloseTo(0.5);
    const steps = Array.from(
      { length: 300 },
      (_, n) => progress((n + 1) / 300, 0.2) - progress(n / 300, 0.2),
    );
    expect(Math.min(...steps)).toBeGreaterThan(0);
    expect(steps[0]).toBeLessThan(steps[150] / 50);
    for (const step of steps.slice(62, 238)) expect(step).toBeCloseTo(steps[150], 10);
    // No jerk where the start ends.
    const jumps = steps.slice(1).map((step, n) => Math.abs(step - steps[n]));
    expect(Math.max(...jumps)).toBeLessThan(steps[150] / 20);
  });

  it('goes through every key and takes the short way round', () => {
    const keys = fullKeys([KEY, { x: 10, look: 10 }, { x: 30 }]);
    expect(poseAt(keys, 0, 0.1).look).toBe(350);
    expect(poseAt(keys, 0.5, 0.1)).toMatchObject({ x: 10, look: 370, dist: 100 });
    expect(poseAt(keys, 1, 0.1)).toMatchObject({ x: 30, look: 370 });
  });

  it('says what is missing', () => {
    expect(() => fullKeys([{ ...KEY, dist: undefined }])).toThrow('dist');
    expect(() => fullKeys([])).toThrow('without a key');
  });

  it('has only whole paths in the list of shots', () => {
    const shots = JSON.parse(readFileSync(new URL('shots.json', import.meta.url), 'utf8'));
    for (const { id, seconds, keys } of shots) {
      expect(id, 'the number of the shot').toMatch(/^\d+$/u);
      expect(seconds, id).toBeGreaterThan(0);
      // The height comes from the land unless a key says it.
      expect(() => fullKeys(keys.map((key) => ({ y: 0, ...key }))), id).not.toThrow();
    }
  });
});
