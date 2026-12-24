import { Scene } from 'three';
import { describe, expect, it } from 'vitest';
import { BURN_S, BURN_SPARKS, BurnEffects, burnPuff, burnSpark } from './burn-fx';

const at = () => ({ x: 10, y: 2, z: 20, top: 1.8, radius: 0.4 });
const meshes = (scene: Scene) => scene.children.map(({ visible }) => visible);

describe('burn on hot ground (M4.18)', () => {
  it('sparks stay around the feet, go out and never come from under the ground', () => {
    for (let i = 0; i < BURN_SPARKS; i += 1) {
      for (let s = 0; s < BURN_S; s += 0.05) {
        const { x, y, z, scale, light } = burnSpark(i, s, 0.4);
        if (scale === 0) continue;
        expect(Math.hypot(x, z)).toBeLessThan(1);
        expect(y).toBeGreaterThan(0);
        expect(y).toBeLessThan(1.8);
        expect(light).toBeGreaterThan(0);
      }
      expect(burnSpark(i, BURN_S, 0.4).scale).toBe(0);
    }
    expect(burnPuff(0, BURN_S, 0.4).scale).toBe(0);
    expect(burnPuff(0, BURN_S / 3, 0.4).scale).toBeGreaterThan(0.5);
  });

  it('draws two meshes while something burns, none otherwise and none on low', () => {
    const scene = new Scene();
    const fx = new BurnEffects(scene);
    fx.update(0, at);
    expect(meshes(scene)).toEqual([false, false]);
    fx.spawn(1, 0);
    fx.spawn(2, 0);
    fx.update(100, at);
    expect(meshes(scene)).toEqual([true, true]);
    fx.update(100, () => null);
    expect(meshes(scene)).toEqual([false, false]);
    fx.update(BURN_S * 1000 + 1, at);
    expect(fx.count).toBe(0);
    fx.setMinimal(true);
    fx.spawn(1, 0);
    expect(fx.count).toBe(0);
  });

  it('a crowd never draws more than the pool holds', () => {
    const fx = new BurnEffects(new Scene());
    for (let i = 0; i < 40; i += 1) fx.spawn(i, i);
    fx.update(50, at);
    expect(fx.count).toBe(12);
  });
});
