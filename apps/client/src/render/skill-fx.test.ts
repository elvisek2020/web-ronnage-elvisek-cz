import { describe, expect, it } from 'vitest';
import { SKILL_VFX } from '@ronnage/content-schema';
import {
  IMPACT_RING_MAX_SCALE,
  IMPACT_S,
  VFX_COLORS,
  castGlowOpacity,
  impactFxState,
  vfxColor,
} from './skill-fx';

describe('skill VFX timing (M7)', () => {
  it('has a colour for every VFX family, physical for unknown ones', () => {
    for (const vfx of SKILL_VFX) expect(VFX_COLORS[vfx]).toBeTypeOf('number');
    expect(vfxColor('nope')).toBe(VFX_COLORS.physical);
    expect(vfxColor('frost')).toBe(VFX_COLORS.frost);
  });

  it('impact burst grows, rises and fades within its lifetime', () => {
    const start = impactFxState(0);
    expect(start).toMatchObject({ alive: true, ringScale: 0.6, rise: 0, sparkOpacity: 1 });
    const mid = impactFxState(IMPACT_S / 2);
    expect(mid.ringScale).toBeGreaterThan(start.ringScale);
    expect(mid.ringScale).toBeLessThan(IMPACT_RING_MAX_SCALE);
    expect(mid.ringOpacity).toBeLessThan(start.ringOpacity);
    expect(impactFxState(IMPACT_S).alive).toBe(false);
    expect(impactFxState(-1).alive).toBe(false);
    expect(impactFxState(Number.NaN).alive).toBe(false);
  });

  it('cast glow pulses between 0.35 and 0.85', () => {
    for (let t = 0; t < 2; t += 0.05) {
      const opacity = castGlowOpacity(t);
      expect(opacity).toBeGreaterThanOrEqual(0.35 - 1e-9);
      expect(opacity).toBeLessThanOrEqual(0.85 + 1e-9);
    }
    expect(castGlowOpacity(Number.POSITIVE_INFINITY)).toBe(0.6);
  });
});
