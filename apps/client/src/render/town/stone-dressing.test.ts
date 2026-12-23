import type { MapProp } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import { FOUNTAIN_WATER_M, dressInStone } from './stone-dressing';
import { fountainWaterGeometry } from './fountain-water';
import { KitWriter } from './kit-writer';

const prop = (model: 'planter' | 'fountain', x: number, z: number): MapProp => ({
  model,
  x,
  z,
  rot: 0.3,
  scale: 1,
});
const draw = (p: MapProp, far = false) => {
  const w = new KitWriter();
  dressInStone(w, p, 5, far);
  return w;
};

describe('stone and leaves of the small props (M6.3)', () => {
  it('writes them into the kit without a building, so they never fade', () => {
    for (const model of ['planter', 'fountain'] as const) {
      for (const far of [false, true]) {
        const w = draw(prop(model, 512, 1300), far);
        expect(w.position.every(Number.isFinite)).toBe(true);
        for (let i = 2; i < w.data.length; i += 4) expect(w.data[i]).toBe(0);
        expect(w.triangles).toBeLessThanOrEqual(model === 'fountain' ? 800 : 48);
      }
    }
  });

  it('plants no two neighbours alike', () => {
    const looks = new Set<string>();
    for (let i = 0; i < 12; i++) looks.add(draw(prop('planter', 500 + i * 3.1, 1290)).tint.join());
    expect(looks.size).toBeGreaterThan(6);
  });

  it('keeps the pool level inside the basin and lets the jets fall into it', () => {
    const geometry = fountainWaterGeometry(2.6);
    const position = geometry.getAttribute('position');
    const jet = geometry.getAttribute('aJet');
    const landed = new Set<number>();
    for (let i = 0; i < position.count; i++) {
      const [x, y, z] = [position.getX(i), position.getY(i), position.getZ(i)];
      expect(Math.hypot(x, z)).toBeLessThan(2.6 * 0.8);
      expect(y).toBeGreaterThan(FOUNTAIN_WATER_M - 0.08);
      expect(y).toBeLessThan(1.3);
      if (jet.getX(i) === 0) expect(y).toBeCloseTo(FOUNTAIN_WATER_M, 5);
      if (jet.getX(i) === 2) landed.add(Math.round(y * 10));
    }
    expect([...landed].every((y) => Math.abs(y / 10 - FOUNTAIN_WATER_M) < 0.12)).toBe(true);
  });
});
