import { afterEach, describe, expect, it } from 'vitest';
import {
  clearNightLightsForTests,
  createNightLightPool,
  nearestSources,
  nightLightSources,
  registerNightLight,
} from './night-lights';
import type { PointLight } from 'three';

describe('night lights (M6.2 §11.6)', () => {
  afterEach(() => clearNightLightsForTests());

  it('registers and unregisters sources', () => {
    const off = registerNightLight(1, 2, 3, '#ffaa55', 6);
    expect(nightLightSources().size).toBe(1);
    off();
    off();
    expect(nightLightSources().size).toBe(0);
  });

  it('picks the nearest sources', () => {
    for (let i = 0; i < 10; i++) registerNightLight(i * 10, 1, 0, 0xffffff, 5);
    const out = nearestSources(nightLightSources(), 42, 0, 3, []);
    expect(out.map((s) => s.x).sort((a, b) => a - b)).toEqual([30, 40, 50]);
    expect(nearestSources(nightLightSources(), 0, 0, 0, [])).toEqual([]);
  });

  it('moves a fixed pool of point lights and dims it by day', () => {
    const pool = createNightLightPool();
    pool.setPoolSize(2);
    registerNightLight(5, 2, 5, '#ffaa55', 8);
    registerNightLight(500, 2, 500, '#ffaa55', 8);
    pool.update(1, 0, 0, 0, 1);
    const lights = pool.group.children.filter((c): c is PointLight => c.type === 'PointLight');
    expect(lights).toHaveLength(2);
    expect(lights[0]!.position.x).toBe(5);
    expect(lights[0]!.intensity).toBeGreaterThan(0);
    pool.update(0, 0, 0, 1, 1);
    expect(lights.every((l) => l.intensity === 0)).toBe(true);
    pool.setPoolSize(0);
    expect(pool.group.children.filter((c) => c.type === 'PointLight')).toHaveLength(0);
    pool.dispose();
  });
});
