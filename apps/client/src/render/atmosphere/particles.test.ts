import { Color, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { createAtmosphereParticles, cumulativeShares } from './particles';

describe('ambient particles (M6.2 §11.5)', () => {
  it('accumulates shares capped at 1', () => {
    const out = cumulativeShares([0.2, 0.5, 0.6, -1], new Float32Array(4));
    expect(Array.from(out).map((v) => Math.round(v * 100) / 100)).toEqual([0.2, 0.7, 1, 1]);
  });

  it('sizes the buffers from the budget and hides without particles', () => {
    const particles = createAtmosphereParticles();
    particles.setBudget(0, false);
    expect(particles.points.visible).toBe(false);
    expect(particles.quads.visible).toBe(false);
    particles.setBudget(1000, true);
    expect(particles.points.geometry.drawRange.count).toBe(500);
    const frame = {
      timeS: 1,
      camera: new Vector3(0, 10, 10),
      focus: new Vector3(),
      sunDir: new Vector3(0, 1, 0),
      wind: new Vector3(1, 0.4, 0),
      shares: [0, 0.3, 0, 0, 0, 0, 0],
      visibility: [1, 1, 1, 1, 1, 1, 1],
      rain: 0,
      shafts: 0,
      rainColor: new Color(),
      shaftColor: new Color(),
      ambient: new Color(1, 1, 1),
      mist: new Color(1, 1, 1),
    };
    particles.update(frame);
    expect(particles.points.visible).toBe(true);
    expect(particles.quads.visible).toBe(false);
    particles.update({ ...frame, rain: 1 });
    expect(particles.quads.visible).toBe(true);
    particles.dispose();
  });
});
