import { Scene } from 'three';
import { describe, expect, it } from 'vitest';
import { LEVEL_UP_RING_MAX_SCALE, LEVEL_UP_S, LevelUpEffects, levelUpFxState } from './level-up-fx';

describe('levelUpFxState', () => {
  it('expands the ring and lifts the particles over the lifetime', () => {
    const start = levelUpFxState(0);
    expect(start.alive).toBe(true);
    expect(start.ringScale).toBe(1);
    const mid = levelUpFxState(LEVEL_UP_S / 2);
    expect(mid.ringScale).toBeGreaterThan(1);
    expect(mid.ringScale).toBeLessThan(LEVEL_UP_RING_MAX_SCALE);
    expect(mid.rise).toBeGreaterThan(start.rise);
    expect(mid.ringOpacity).toBeLessThan(start.ringOpacity);
  });

  it('ends after the lifetime and for invalid times', () => {
    expect(levelUpFxState(LEVEL_UP_S).alive).toBe(false);
    expect(levelUpFxState(-0.1).alive).toBe(false);
    expect(levelUpFxState(Number.NaN).alive).toBe(false);
  });
});

describe('LevelUpEffects', () => {
  it('removes finished effects from the scene', () => {
    const scene = new Scene();
    const effects = new LevelUpEffects(scene);
    effects.spawn(1, 0, 2, 1_000);
    effects.update(1_500);
    expect(effects.count).toBe(1);
    effects.update(1_000 + LEVEL_UP_S * 1000 + 1);
    expect(effects.count).toBe(0);
    const group = scene.getObjectByName('level-up-fx');
    expect(group?.children).toHaveLength(0);
  });

  it('caps the number of simultaneous effects', () => {
    const effects = new LevelUpEffects(new Scene());
    for (let i = 0; i < 20; i++) effects.spawn(0, 0, 0, 0);
    expect(effects.count).toBeLessThanOrEqual(8);
    effects.clear();
    expect(effects.count).toBe(0);
  });
});
